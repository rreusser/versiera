/**
 * Ticket 1974, D40 C4, C7: a color tree's WGSL function
 * (`colorFunctionWgsl`) gives `evaluateColor`'s color, run through the
 * test interpreter with its off-domain rule on (a `pow` or a cube root of
 * a negative number gives a finite garbage value, so an undefined leaf
 * that reached one as the mark would show as a wrong color). Leaves are
 * the function's parameters, constants are literals, and an undefined
 * leaf is the mark the pipeline uses, the largest `f32`.
 */

import test from 'tape';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import { INDETERMINATE, parseWgsl } from '../compiler/wgsl-interpreter.js';
import type { Rgba } from './css.js';
import { parseCssColor } from './css.js';
import { evaluateColor } from './evaluate.js';
import { colorConstantPositions, colorLeaves, mapColorTree, type ColorTree } from './tree.js';
import { colorFunctionWgsl, type ColorWgslInputs } from './tree-wgsl.js';
import { COLOR_WGSL, mapCallWgsl } from './wgsl.js';

const EPS = 1e-9;
const MARK = Number(NOT_DRAWN_WGSL);

/** A leaf: one of the function's parameters, or a constant written as a literal. */
type Leaf = { param: number } | { constant: number };
type Tree = ColorTree<Leaf>;

let next = 0;
const p = (): Leaf => ({ param: next++ });
const k = (constant: number): Leaf => ({ constant });
const css = (s: string): Tree => {
  const c = parseCssColor(s);
  if (!c.ok) throw new Error(s);
  return { op: 'css', rgba: c.rgba, text: s };
};
const map = (name: string, t: Leaf): Tree => ({ op: 'map', map: name, t });

/** The trees, each built with its parameters numbered from 0. */
function trees(): [string, Tree][] {
  const build = (f: () => Tree): Tree => {
    next = 0;
    return f();
  };
  return [
    ['css', build(() => css('rebeccapurple'))],
    ['map', build(() => map('magma', p()))],
    ['map, cyclic', build(() => map('wheel', p()))],
    ['rgb', build(() => ({ op: 'rgb', channels: [p(), p(), p()] }))],
    ['rgb, alpha', build(() => ({ op: 'rgb', channels: [p(), p(), p()], alpha: p() }))],
    ['hsl', build(() => ({ op: 'hsl', channels: [p(), p(), p()], alpha: p() }))],
    ['oklch', build(() => ({ op: 'oklch', channels: [p(), p(), p()] }))],
    ...(['interpolateOklab', 'interpolateSRGB', 'interpolateLinear'] as const).map(
      (op): [string, Tree] => [
        op,
        build(() => ({ op, a: map('viridis', p()), b: css('#00f8'), t: p() })),
      ]
    ),
    ...(['oklab', 'srgb', 'linear'] as const).map((space): [string, Tree] => [
      `gradient ${space}, two stops`,
      build(() => ({ op: 'gradient', space, stops: [map('viridis', p()), css('#00f8')], t: p() })),
    ]),
    [
      'gradient, four stops',
      build(() => ({
        op: 'gradient',
        space: 'oklab',
        stops: [
          css('navy'),
          map('magma', p()),
          { op: 'rgb', channels: [p(), p(), p()] },
          css('tomato'),
        ],
        t: p(),
      })),
    ],
    ['withAlpha', build(() => ({ op: 'withAlpha', color: map('rdbu', p()), alpha: p() }))],
    ['lighten', build(() => ({ op: 'lighten', color: map('inferno', p()), amount: p() }))],
    ['darken', build(() => ({ op: 'darken', color: css('gold'), amount: p() }))],
    [
      'fallback',
      build(() => ({ op: 'fallback', color: map('viridis', p()), otherwise: map('plasma', p()) })),
    ],
    [
      'if',
      build(() => ({ op: 'if', no: map('viridis', p()), yes: css('gold'), t: p(), text: '' })),
    ],
    [
      "interpolateOklab(color('#ff0000'), colormap(l0, 'viridis'), 0.5)",
      build(() => ({
        op: 'interpolateOklab',
        a: css('#ff0000'),
        b: map('viridis', p()),
        t: k(0.5),
      })),
    ],
    [
      "withAlpha(lighten(color('tomato'), l0), l1)",
      build(() => ({
        op: 'withAlpha',
        color: { op: 'lighten', color: css('tomato'), amount: p() },
        alpha: p(),
      })),
    ],
    [
      "fallback(colormap(l0, 'magma'), interpolateSRGB(color('gray'), rgb(l1, l2, l3), l4))",
      build(() => ({
        op: 'fallback',
        color: map('magma', p()),
        otherwise: {
          op: 'interpolateSRGB',
          a: css('gray'),
          b: { op: 'rgb', channels: [p(), p(), p()] },
          t: p(),
        },
      })),
    ],
    ...(['dodge', 'chrome', 'paint', 'ice', 'tomato'] as const).map((style): [string, Tree] => [
      `phaseStyle ${style}`,
      build(() => ({ op: 'phaseStyle', style, t: p(), l: p() })),
    ]),
    ['ember', build(() => map('ember', p()))],
    [
      'oklch(l0, l1, l2, l3)',
      build(() => ({ op: 'oklch', channels: [p(), p(), p()], alpha: p() })),
    ],
  ];
}

const literal = (x: number): string => (Number.isInteger(x) ? `${x}.0` : String(x));

/** The inputs a test gives: parameters `l<k>`, literals for constants, the map's own call. */
function literalInputs(tree: Tree): ColorWgslInputs {
  const leaves = colorLeaves(tree);
  const { values, css: cssAt } = colorConstantPositions(tree, () => undefined);
  return {
    leaf: j => {
      const l = leaves[j];
      return 'param' in l ? `l${l.param}` : literal(l.constant);
    },
    map: (_j, name, t) => mapCallWgsl(name, t)!,
    css: j =>
      `vec4<f32>(${values
        .slice(cssAt[j], cssAt[j] + 4)
        .map(literal)
        .join(', ')})`,
  };
}

/** A seeded generator (mulberry32), so a failure can be repeated. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type V = { x: number; y: number; z: number; w: number };

test('1974: the WGSL function gives evaluateColor’s color, or (0, 0, 0, -1) where it is null', t => {
  const rand = random(1974);
  for (const [name, tree] of trees()) {
    const n = colorLeaves(tree).filter(l => 'param' in l).length;
    const params = Array.from({ length: n }, (_, j) => `l${j}: f32`).join(', ');
    const fn = colorFunctionWgsl('versiera_test_color', params, tree, literalInputs(tree));
    const wgsl = parseWgsl(`${COLOR_WGSL}\n${fn}`);
    /** One run: JS with `NaN` for an undefined leaf, WGSL with the mark. */
    const run = (values: number[]): number => {
      const js = evaluateColor(
        mapColorTree(tree, l => ('param' in l ? values[l.param] : l.constant))
      );
      const expected: Rgba = js ?? [0, 0, 0, -1];
      const got = wgsl.call(
        'versiera_test_color',
        values.map(v => (Number.isFinite(v) ? v : MARK))
      ) as V;
      return Math.max(...[got.x, got.y, got.z, got.w].map((g, i) => Math.abs(g - expected[i])));
    };
    let worst = 0;
    const cases: number[][] = [];
    for (let i = 0; i < 50; i++) cases.push(Array.from({ length: n }, () => -0.5 + 2 * rand()));
    // Hues in degrees, far from [0, 1], for hsl and oklch.
    for (let i = 0; i < 10; i++) cases.push(Array.from({ length: n }, () => 720 * rand() - 360));
    for (const c of cases) worst = Math.max(worst, run(c));
    // Each leaf in turn undefined, as NaN and as an infinity.
    let undefinedWorst = 0;
    for (let j = 0; j < n; j++) {
      for (const bad of [NaN, Infinity, -Infinity]) {
        const c = cases[j].slice();
        c[j] = bad;
        undefinedWorst = Math.max(undefinedWorst, run(c));
      }
    }
    t.ok(worst <= EPS, `${name}: ${cases.length} finite cases, worst ${worst.toExponential(1)}`);
    t.ok(undefinedWorst <= EPS, `${name}: each of ${n} leaves undefined in turn`);
  }
  t.end();
});

test('1974: the off-domain rule is on, and the mark itself would give a wrong color', t => {
  // The modules above are parsed with the default options (not
  // `faithful`): a `pow` of a negative number is a finite garbage value.
  const probe = parseWgsl('fn f(x: f32) -> f32 { return pow(x, 2.0); }');
  t.equal(probe.call('f', [-1]), INDETERMINATE.pow, 'pow(-1, 2) is the garbage value');
  // Fed straight to the library, the mark gives no color: so the
  // agreement above holds because each undefined leaf is replaced by 0
  // before anything reads it.
  const wgsl = parseWgsl(COLOR_WGSL);
  const got = wgsl.call('color_lighten', [{ x: -MARK, y: 0, z: 0, w: 1 }, 0]) as V;
  t.ok(
    ![got.x, got.y, got.z].every(c => Number.isFinite(c) && Math.abs(c) <= 1),
    'color_lighten of the mark is not a color'
  );
  t.end();
});

test('1974: the text does not depend on a map’s name or a css color', t => {
  const shape = (name: string, c: string): Tree => ({
    op: 'interpolateOklab',
    a: map(name, { param: 0 }),
    b: css(c),
    t: { param: 1 },
  });
  const inputs: ColorWgslInputs = {
    leaf: j => `l${j}`,
    map: (j, _name, x) => `pick_map${j}(${x})`,
    css: j => `css${j}`,
  };
  const text = (tree: Tree) => colorFunctionWgsl('f', 'l0: f32, l1: f32', tree, inputs);
  t.equal(text(shape('viridis', 'red')), text(shape('magma', 'red')), 'a map’s name');
  t.equal(text(shape('viridis', 'red')), text(shape('viridis', 'teal')), 'a css color');
  t.end();
});
