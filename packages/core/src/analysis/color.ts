/**
 * The color functions (D40 C1–C4, ticket 1311).
 *
 * A color is a value (D40 C1, D52 §1): `color('…')`, the channel
 * functions, the maps and the operations build one, and it can be named,
 * passed, returned and collected. Like the drawing constructors
 * (`drawings.ts`), the color functions are language functions that
 * `elaborate` handles: they share the one namespace with the registry
 * (`composeRegistry` refuses a library operation with one of their
 * names; a definition with one shadows it with an `info`), and they are
 * not operations in `OperationRegistry`, which takes and returns
 * numbers.
 *
 * `elaborate` turns a call into a `ColorTree` whose leaves are scalar IR
 * nodes; every phase after it sees only those leaves. Evaluating a tree
 * is ticket 1974's (`color/`); this file only says what each function
 * takes.
 */

import { PHASE_STYLE_FUNCTIONS, phaseStyleOf, type PhaseStyle } from '../color/arb.js';
import type { ColorTree } from '../color/tree.js';
import {
  COLOR_FUNCTION_NAMES,
  isColorFunctionName,
  type ColorFunctionName,
} from '../registry/color-names.js';
import { limitMessage } from './limits.js';

export type { ColorTree } from '../color/tree.js';
export { mapColorTree, colorLeaves, firstColorLeaf } from '../color/tree.js';
export { COLOR_FUNCTION_NAMES, isColorFunctionName, type ColorFunctionName };

/** What one argument of a color function is. */
export type ColorArgument = 'number' | 'color' | 'string';

export interface ColorFunction {
  name: ColorFunctionName;
  /** Its arguments in order; the last `optional` may be left out. */
  args: readonly ColorArgument[];
  optional?: number;
  /** Its last argument may repeat: `gradient`'s stops. */
  variadic?: boolean;
  /** How the docs and messages write a call, one per arity: `rgb(r, g, b)`. */
  usages: readonly string[];
  /** What it takes, for a message about its arguments: "three channels and an optional alpha". */
  takes: string;
  /** An Arb phase style (ticket 2236), for `phaseChrome` and the rest. */
  style?: PhaseStyle;
}

const channels = (fn: string, names: string): ColorFunction => ({
  name: fn as ColorFunctionName,
  args: ['number', 'number', 'number', 'number'],
  optional: 1,
  usages: [`${fn}(${names})`, `${fn}(${names}, a)`],
  takes: 'three channels and an optional alpha',
});

const mix = (fn: 'interpolateOklab' | 'interpolateSRGB' | 'interpolateLinear'): ColorFunction => ({
  name: fn,
  args: ['color', 'color', 'number'],
  usages: [`${fn}(a, b, t)`],
  takes: 'two colors and a number from 0 to 1',
});

/** Every color function, by name: the sources, `colormap`, the phase styles, the operations. */
export const COLOR_FUNCTIONS: Readonly<Record<ColorFunctionName, ColorFunction>> =
  Object.fromEntries(
    [
      {
        name: 'color',
        args: ['string'],
        usages: ['color(s)'],
        takes: 'a string holding a CSS color',
      } satisfies ColorFunction,
      channels('rgb', 'r, g, b'),
      channels('hsl', 'h, s, l'),
      channels('oklch', 'L, C, h'),
      {
        name: 'themeColor',
        args: ['number'],
        usages: ['themeColor(n)'],
        takes: "a whole number, the color's place in the theme's cycle",
      } satisfies ColorFunction,
      {
        name: 'colormap',
        args: ['number', 'string'],
        optional: 1,
        usages: ['colormap(t)', 'colormap(t, name)'],
        takes: "a number from 0 to 1 and an optional map's name, such as 'viridis'",
      } satisfies ColorFunction,
      ...PHASE_STYLE_FUNCTIONS.map(
        (fn): ColorFunction => ({
          name: fn,
          args: ['number', 'number'],
          optional: 1,
          usages: [`${fn}(w)`, `${fn}(w, l)`],
          takes: 'a complex number and an optional lightness from 0 to 1',
          style: phaseStyleOf(fn)!,
        })
      ),
      mix('interpolateOklab'),
      mix('interpolateSRGB'),
      mix('interpolateLinear'),
      {
        name: 'gradient',
        args: ['string', 'number', 'color', 'color'],
        variadic: true,
        usages: ['gradient(space, t, c0, c1, …)'],
        takes: "a space ('oklab', 'srgb' or 'linear'), a number from 0 to 1 and two or more colors",
      } satisfies ColorFunction,
      {
        name: 'withAlpha',
        args: ['color', 'number'],
        usages: ['withAlpha(c, a)'],
        takes: 'a color and an alpha',
      } satisfies ColorFunction,
      {
        name: 'lighten',
        args: ['color', 'number'],
        usages: ['lighten(c, k)'],
        takes: 'a color and an amount',
      } satisfies ColorFunction,
      {
        name: 'darken',
        args: ['color', 'number'],
        usages: ['darken(c, k)'],
        takes: 'a color and an amount',
      } satisfies ColorFunction,
      {
        name: 'fallback',
        args: ['color', 'color'],
        usages: ['fallback(c, d)'],
        takes: 'two colors',
      } satisfies ColorFunction,
    ].map(f => [f.name, f])
  ) as Record<ColorFunctionName, ColorFunction>;

/**
 * The function each leaf of `tree` is an argument of, in `colorLeaves`
 * order: `colormap` for a map's t, `rgb` for its channels.
 */
export function colorLeafFunctions<L>(tree: ColorTree<L>): string[] {
  const out: string[] = [];
  const walk = (t: ColorTree<L>): void => {
    switch (t.op) {
      case 'css':
        return;
      case 'map':
        out.push('colormap');
        return;
      case 'phaseStyle': {
        const fn = PHASE_STYLE_FUNCTIONS.find(f => phaseStyleOf(f) === t.style)!;
        out.push(fn, fn);
        return;
      }
      case 'rgb':
      case 'hsl':
      case 'oklch':
        out.push(t.op, t.op, t.op);
        if (t.alpha !== undefined) out.push(t.op);
        return;
      case 'interpolateOklab':
      case 'interpolateSRGB':
      case 'interpolateLinear':
        walk(t.a);
        walk(t.b);
        out.push(t.op);
        return;
      case 'gradient':
        t.stops.forEach(walk);
        out.push('gradient');
        return;
      case 'withAlpha':
      case 'lighten':
      case 'darken':
        walk(t.color);
        out.push(t.op);
        return;
      case 'fallback':
        walk(t.color);
        walk(t.otherwise);
        return;
      case 'if':
        walk(t.no);
        walk(t.yes);
        out.push('if');
        return;
    }
  };
  walk(tree);
  return out;
}

/**
 * A real number where a color is required, as a gray (ticket 2476):
 * exactly `colormap(t, 'gray')`, black at 0 and white at 1 in sRGB (0.5 is
 * `#808080`, as CSS's `rgb(50% 50% 50%)`), held at the ends as every map
 * is (D40 C3). The same gray as the gray map, so `@value` and
 * `colormap(@value, 'gray')` never differ.
 */
export function grayTree<L>(t: L): ColorTree<L> {
  return { op: 'map', map: 'gray', t };
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];

/** "`a`" or "`a` or `b`". */
const usageList = (usages: readonly string[]) =>
  usages.map(u => `\`${u}\``).join(usages.length === 2 ? ' or ' : ', ');

/** The messages (D40 C1; ticket 1311's table, `docs/messages.md`). */
export const COLOR_MESSAGES = {
  /** 1: a color where a number is needed. */
  notANumber: (written: string) =>
    `\`${written}\` is a color, where a number is needed; ` +
    'to combine colors use a function, such as `interpolateOklab(a, b, t)`',
  /** 2: a color argument that is not a color. */
  notAColor: (call: string, k: number, written: string, what: string) =>
    `\`${call}\`: its ${ORDINALS[k] ?? `${k + 1}th`} argument is a color, and \`${written}\` ` +
    `is ${what}; write a color such as \`'tomato'\`, \`rgb(r, g, b)\` or \`colormap(t)\``,
  /** 3: a color where a number argument is needed. */
  colorArgument: (fn: ColorFunction, call: string, k: number, written: string) =>
    fn.args.length === 1
      ? `\`${call}\`: ${fn.name} takes ${fn.takes}, and \`${written}\` is a color`
      : `\`${call}\`: its ${ORDINALS[k] ?? `${k + 1}th`} argument is a number, and \`${written}\` is a color`,
  /** 4: the wrong number of arguments. */
  arity: (fn: ColorFunction, call: string) =>
    `\`${call}\`: ${fn.name} takes ${fn.takes}: ${usageList(fn.usages)}`,
  /** `gradient`'s space that is not one of the three. */
  gradientSpace: (call: string, written: string) =>
    `\`${call}\`: gradient's first argument is its space, 'oklab', 'srgb' or 'linear', and ` +
    `\`${written}\` is not one of them`,
  /** `colormap`'s name that is no map (D64 M1). */
  unknownMap: (call: string, written: string, near: string | undefined) =>
    `\`${call}\`: ${written} is not a color map${near ? `; did you mean '${near}'?` : ''}`,
  /** `colormap`'s name that is not a string. */
  mapNotAString: (call: string, written: string) =>
    `\`${call}\`: colormap's second argument is a map's name, such as 'viridis' or @diverging, ` +
    `and \`${written}\` is not a string`,
  /** 5: `color` of something that is not a string. */
  notAString: (call: string) =>
    `\`${call}\`: color takes a string holding a CSS color, such as \`color('tomato')\` or ` +
    "`color('#f80')`; for channels write `rgb(r, g, b)`",
  /** 7: a color string with a placeholder. */
  placeholder: (written: string) => limitMessage('color-string-placeholder', `\`${written}\``),
  /** A color function's bare name, where it is not called. */
  bareName: (fn: ColorFunction) =>
    `${fn.name} is a function that returns a color; write ${usageList(fn.usages)}`,
  /**
   * 8: a color property whose expression is a condition or a complex
   * number (a real number is a gray, ticket 2476).
   */
  notColorProperty: (property: string, written: string, condition: boolean) =>
    condition
      ? `\`${property}\` takes a color, and \`${written}\` is a condition`
      : `\`${property}\` takes a color, or a real number for a gray, and \`${written}\` is complex; ` +
        `try \`phaseChrome(${written})\` or \`colormap(normalize(abs(${written})))\``,
  /** 9: a number property whose expression is a color. */
  colorInNumberProperty: (property: string, written: string) =>
    `\`${property}\` takes a number, and \`${written}\` is a color`,
  /** 9, for a condition (`omit`), in its wording. */
  colorInCondition: (property: string, written: string) =>
    `\`${property}\` takes a condition, such as \`x^2 + y^2 < 1\`, and \`${written}\` is a color`,
  /** 10: a leaf that is complex. */
  complexLeaf: (fn: string, written: string) =>
    `\`${fn}\` takes a real number, and \`${written}\` is complex; try \`abs(${written})\`, ` +
    `\`arg(${written}) / (2 * pi)\` or \`re(${written})\``,
} as const;

/** `describe`'s words for a cell whose value is a color (D40 C1). */
export const COLOR_REASON = 'a color; it is a value to read, and draws nothing';
