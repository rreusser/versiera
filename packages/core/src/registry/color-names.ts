/**
 * The color functions' names (D40 C1, ticket 1311). The functions
 * themselves are in `analysis/color.ts`, handled by `elaborate` as the
 * drawing constructors are; their names share one namespace with the
 * registry's operations and constants, so `composeRegistry` refuses a
 * library that defines one. A named map is one function, `colormap(t,
 * name)` (D64 M1), whose names come from `COLOR_MAPS`.
 */

import { PHASE_STYLE_FUNCTIONS } from '../color/arb.js';
import { REMOVED_MAP_FUNCTIONS } from '../color/maps.js';

/** The sources that build a color from a string or channels (D40 C2). */
export const COLOR_SOURCE_NAMES = ['color', 'rgb', 'hsl', 'oklch', 'themeColor'] as const;

/** The operations on colors, each saying its space in its name (D40 C4). */
export const COLOR_OPERATION_NAMES = [
  'interpolateOklab',
  'interpolateSRGB',
  'interpolateLinear',
  'gradient',
  'withAlpha',
  'lighten',
  'darken',
  'fallback',
] as const;

/** A color function's name. */
export type ColorFunctionName =
  | (typeof COLOR_SOURCE_NAMES)[number]
  | 'colormap'
  | (typeof COLOR_OPERATION_NAMES)[number]
  | (typeof PHASE_STYLE_FUNCTIONS)[number];

/** Every color function's name: the sources, `colormap`, the phase styles, the operations. */
export const COLOR_FUNCTION_NAMES: readonly ColorFunctionName[] = [
  ...COLOR_SOURCE_NAMES,
  'colormap',
  ...PHASE_STYLE_FUNCTIONS,
  ...COLOR_OPERATION_NAMES,
];

/**
 * A map's function before D64 M5 (`interpolateViridis`), removed: the
 * map's name, for the error that names `colormap(t, 'viridis')`. Never
 * an alias.
 */
export function removedMapFunction(name: string): string | undefined {
  return REMOVED_MAP_FUNCTIONS.find(m => m.fn === name)?.name;
}

const NAMES: ReadonlySet<string> = new Set(COLOR_FUNCTION_NAMES);

export function isColorFunctionName(name: string): name is ColorFunctionName {
  return NAMES.has(name);
}

/**
 * The fitted calls (D40 C11, ticket 1982): `normalize(v)`,
 * `normalize(v, lo, hi)`, `centered(v)`, `centered(v, c)`. Language
 * functions that return a number, reserved like the color functions.
 */
export const FIT_FUNCTION_NAMES = ['normalize', 'centered'] as const;

/** A fitted call's name. */
export type FitFunctionName = (typeof FIT_FUNCTION_NAMES)[number];

export function isFitFunctionName(name: string): name is FitFunctionName {
  return (FIT_FUNCTION_NAMES as readonly string[]).includes(name);
}
