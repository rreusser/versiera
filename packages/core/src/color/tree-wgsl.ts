/**
 * A color tree as one WGSL function (D40 C4, C6, C7; ticket 1974): the
 * twin of `evaluateColor` (`evaluate.ts`), with the same meaning table.
 * It knows nothing about plans or uniforms: `inputs` says how to write
 * each leaf, each map and each `css` color.
 *
 * WGSL has no reliable `NaN`, so an undefined number reaches a shader as
 * the largest `f32` (`NOT_DRAWN_WGSL`, `analysis/realness.ts`): a leaf is
 * defined where `abs(x) < 3.0e38`. An undefined leaf is replaced by 0
 * before anything reads it, so no library function computes with the
 * mark. A color and whether it is defined are two variables, never a
 * struct, so that the test interpreter (`compiler/wgsl-interpreter.ts`)
 * runs the function.
 *
 * The function returns the root's color clamped (`color_clamp`), or
 * `vec4<f32>(0.0, 0.0, 0.0, -1.0)` where it is undefined: an alpha of −1
 * is the mark, as in `Evaluator.sampleColors`.
 */

import { phaseStyleCallWgsl } from './arb.js';
import type { ColorTree } from './tree.js';

export interface ColorWgslInputs {
  /** A WGSL expression, an `f32`: leaf `k` in `colorLeaves` order. */
  leaf(k: number): string;
  /**
   * A `vec4<f32>` expression: the tree's `j`-th `map` node, the map
   * called `name`, at the `f32` expression `t`.
   */
  map(j: number, name: string, t: string): string;
  /** A `vec4<f32>` expression: the tree's `j`-th `css` node. */
  css(j: number): string;
}

/** The mark of an undefined color: alpha −1. */
export const UNDEFINED_COLOR_WGSL = 'vec4<f32>(0.0, 0.0, 0.0, -1.0)';

/** `fn <name>(<parameters>) -> vec4<f32> { … }`. The module must hold `COLOR_WGSL`. */
export function colorFunctionWgsl(
  name: string,
  parameters: string,
  tree: ColorTree<unknown>,
  inputs: ColorWgslInputs
): string {
  const lines: string[] = [];
  let leaves = 0;
  let maps = 0;
  let csses = 0;
  let nodes = 0;
  /** Leaf `k`: its value with an undefined one replaced by 0, and whether it is defined. */
  const leaf = (): { value: string; defined: string } => {
    const k = leaves++;
    const x = `versiera_x${k}`;
    const ok = `versiera_ok${k}`;
    const value = `versiera_l${k}`;
    lines.push(
      `let ${x} = ${inputs.leaf(k)};`,
      `let ${ok} = abs(${x}) < 3.0e38;`,
      `let ${value} = select(0.0, ${x}, ${ok});`
    );
    return { value, defined: ok };
  };
  /** One node's color and whether it is defined, as two `let`s. */
  const node = (color: string, defined: string): { color: string; defined: string } => {
    const n = nodes++;
    const c = `versiera_c${n}`;
    const d = `versiera_d${n}`;
    lines.push(`let ${c} = ${color};`, `let ${d} = ${defined};`);
    return { color: c, defined: d };
  };
  const and = (parts: readonly string[]) => parts.join(' && ');
  // The same order as `mapColorTree`: subtrees, then the node's own leaves.
  const walk = (t: ColorTree<unknown>): { color: string; defined: string } => {
    switch (t.op) {
      case 'css':
        return node(inputs.css(csses++), 'true');
      case 'map': {
        const x = leaf();
        return node(inputs.map(maps++, t.map, x.value), x.defined);
      }
      case 'phaseStyle': {
        const x = leaf();
        const y = leaf();
        return node(phaseStyleCallWgsl(t.style, x.value, y.value), and([x.defined, y.defined]));
      }
      case 'rgb':
      case 'hsl':
      case 'oklch': {
        const c = t.channels.map(() => leaf());
        const a = t.alpha === undefined ? undefined : leaf();
        const args = [...c.map(x => x.value), a?.value ?? '1.0'];
        const defined = [...c, ...(a ? [a] : [])].map(x => x.defined);
        return node(`color_${t.op}(${args.join(', ')})`, and(defined));
      }
      case 'interpolateOklab':
      case 'interpolateSRGB':
      case 'interpolateLinear': {
        const a = walk(t.a);
        const b = walk(t.b);
        const x = leaf();
        return node(
          `color_${t.op}(${a.color}, ${b.color}, ${x.value})`,
          and([a.defined, b.defined, x.defined])
        );
      }
      case 'gradient': {
        // `gradient` (`operations.ts`): the segment's two stops chosen by
        // `select`, then the space's mix along it. Every stop is computed.
        const stops = t.stops.map(walk);
        const x = leaf();
        const g = `versiera_g${nodes}`;
        lines.push(`let ${g} = color_gradientSegment(${stops.length}.0, ${x.value});`);
        const pick = (from: number) => {
          let e = stops[from].color;
          for (let j = 1; j + from < stops.length && j <= stops.length - 2; j++)
            e = `select(${e}, ${stops[j + from].color}, ${g}.x > ${j - 0.5})`;
          return e;
        };
        const mix = { oklab: 'Oklab', srgb: 'SRGB', linear: 'Linear' }[t.space];
        return node(
          `color_interpolate${mix}(${pick(0)}, ${pick(1)}, ${g}.y)`,
          and([...stops.map(c => c.defined), x.defined])
        );
      }
      case 'withAlpha': {
        const c = walk(t.color);
        const a = leaf();
        return node(`color_withAlpha(${c.color}, ${a.value})`, and([c.defined, a.defined]));
      }
      case 'lighten':
      case 'darken': {
        const c = walk(t.color);
        const k = leaf();
        return node(`color_${t.op}(${c.color}, ${k.value})`, and([c.defined, k.defined]));
      }
      case 'fallback': {
        const c = walk(t.color);
        const o = walk(t.otherwise);
        return node(`select(${o.color}, ${c.color}, ${c.defined})`, `${c.defined} || ${o.defined}`);
      }
      case 'if': {
        const no = walk(t.no);
        const yes = walk(t.yes);
        const x = leaf();
        const holds = `${x.value} > 0.5`;
        return node(
          `select(${no.color}, ${yes.color}, ${holds})`,
          `${x.defined} && select(${no.defined}, ${yes.defined}, ${holds})`
        );
      }
    }
  };
  const root = walk(tree);
  return (
    `fn ${name}(${parameters}) -> vec4<f32> {\n` +
    lines.map(l => `  ${l}\n`).join('') +
    `  return select(${UNDEFINED_COLOR_WGSL}, color_clamp(${root.color}), ${root.defined});\n}\n`
  );
}
