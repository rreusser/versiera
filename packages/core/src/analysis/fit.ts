/**
 * The range a drawing shows (D65, D40 C11; tickets 1982, 2536):
 * `@min(v)` and `@max(v)`, the least and the greatest `v` over the samples
 * shown, and the calls `normalize` and `centered` that scale by it.
 *
 * `normalize(v, lo, hi)` is `(v - lo) / (hi - lo)`, and `normalize(v)` is
 * `normalize(v, @min(v), @max(v))`; `centered(v, c)` is `1/2 + (v - c) / (2 m)`, with `m` the greatest
 * `|v - c|` there. `elaborate` lowers each call to that arithmetic: a
 * written end is the expression written (in a display cell, a number as
 * written is a *pinned* fit symbol whose slot holds it, ticket 2060),
 * and a fitted one is a *fit symbol*
 * (`symbols.ts`, kind `fit`), a uniform the viewer writes once it has
 * measured the range (`Evaluator.setFit`). No later phase knows the call
 * existed, except through the statement's `fits`, which `drawable`
 * checks and `stage` lists in `Plan.fits`.
 */

import type { FitFunctionName } from '../registry/color-names.js';
import type { AST } from '../parser/ast.js';
import { isProductNode, isValueNode } from '../parser/ast.js';
import { isRealValue } from '../values/base.js';

export { FIT_FUNCTION_NAMES, isFitFunctionName } from '../registry/color-names.js';
export type { FitFunctionName } from '../registry/color-names.js';

/** A value the system measures over a drawing (D65 F1), by the end of the range it is. */
export const MEASURES = { '@min': 'lo', '@max': 'hi' } as const;
export type MeasureName = keyof typeof MEASURES;

export function isMeasureName(name: string): name is MeasureName {
  return Object.hasOwn(MEASURES, name);
}

/** How the docs and messages write each call. */
export const FIT_USAGES: Readonly<Record<FitFunctionName, string>> = {
  normalize: 'normalize(v)',
  centered: 'centered(v)',
};

/** More than this many expressions measured on one drawing is the limit `fit-count`. */
export const MAX_FITS = 4;

/**
 * The fitted numbers a fit starts with, before the viewer fits it. A
 * pinned end (ticket 2060) starts at its own number instead; `c` is
 * `centered`'s default center.
 */
export const FIT_START = { lo: 0, hi: 1, m: 1, c: 0 } as const;

/**
 * A real number as written: `2`, or `-2` (the product of -1 and 2).
 * What `normalize` and `centered` pin to a slot (ticket 2060) and what
 * an editor offers a control for (ticket 1983).
 */
export function writtenNumber(n: AST): number | undefined {
  if (isValueNode(n)) return isRealValue(n.value) ? n.value.value : undefined;
  if (isProductNode(n) && n.factors.length === 2) {
    const [a, b] = n.factors.map(f =>
      isValueNode(f) && isRealValue(f.value) ? f.value.value : undefined
    );
    if (a === -1 && b !== undefined) return -b;
  }
  return undefined;
}

/** The messages (ticket 1982's "Other messages", and `drawable`'s). */
export const FIT_MESSAGES = {
  /** `normalize(v, 0)`: two arguments, or none, or more than three. */
  normalizeArity: (call: string) =>
    `\`${call}\`: normalize takes a value, or a value and both ends: \`normalize(v)\` or ` +
    '`normalize(v, lo, hi)`; to measure one end write `@min(v)` or `@max(v)` for it',
  /** `normalize(v, 0, 'auto')`: the string D65 F2 removed. */
  auto: (call: string, text: string, end: 'lo' | 'hi') =>
    `\`${call}\`: \`'auto'\` was removed; write \`${end === 'lo' ? '@min' : '@max'}(${text})\``,
  /** `normalize(v, 'max', 1)`: any other string end. */
  badEnd: (call: string, written: string) =>
    `\`${call}\`: an end is a number, such as \`@min(v)\`, and \`${written}\` is a string`,
  /** `@max`, `@max()`, `@max(a, b)`. */
  measureArgs: (name: string) =>
    `${name} takes one expression and measures it over the drawing: \`${name}(v)\``,
  /** `@max(v)` in a single expression, which draws nothing. */
  measureOutside: (name: string) =>
    `${name} is not in scope here: it is read in a drawing's display expressions`,
  /** `centered(v, 'auto')`, or the wrong number of arguments. */
  centeredArgs: (call: string) =>
    `\`${call}\`: centered takes a value and an optional center, a number: \`centered(v)\` or ` +
    '`centered(v, c)`',
  /** D40 C11: a fitted call in a property that decides which samples are shown. */
  cycle: (property: string, call: string, text: string) =>
    `\`${property}\` decides which samples are shown, and \`${call}\` is ` +
    `${call.startsWith('@') ? 'measured' : 'fitted'} over the ` +
    `samples shown, so each would need the other first; ` +
    (call.startsWith('@')
      ? 'write a number for it'
      : `give the range: \`normalize(${text}, lo, hi)\``),
  /** D40 C11 "A constant argument". */
  constant: (call: string, text: string) =>
    call.startsWith('@')
      ? `\`${call}\` is measured over the drawing, but \`${text}\` is the same everywhere on ` +
        `it; write \`${text}\``
      : `\`${call}\` scales by the smallest and largest value on the drawing, and \`${text}\` is the ` +
        `same everywhere, so it is always ½; give the range: \`normalize(${text}, lo, hi)\``,
} as const;
