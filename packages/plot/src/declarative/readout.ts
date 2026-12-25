/**
 * The readout (D59 P4, ticket 2315): the words of the label a drawing
 * shows under the pointer, from a pick hit's own numbers, and where the
 * label goes. Pure: `readout-layer.ts` draws it, and the plot decides
 * when (`display.readout`).
 */

import type { PickHit } from './pick.js';

/** What the plot knows of the drawing hit, besides the hit. */
export interface ReadoutContext {
  /** One of several drawings or points: the label names its index. */
  collection: boolean;
  /** The name of the curve's parameter, such as `t`, where it has one. */
  parameter?: string;
  /** Data units per CSS pixel along each axis: how finely a coordinate reads. */
  unitsPerPixel: readonly [number, number];
}

/** Significant digits of a value that has no pixel to be rounded to. */
const VALUE_DIGITS = 4;

/** `text` with a minus sign in place of each hyphen. */
const minus = (text: string): string => text.replace(/-/g, '−');

/** `1.2e-7` as it is, and no trailing zeros after a decimal point. */
function trimmed(text: string): string {
  const [mantissa, exponent] = text.split('e');
  const short = mantissa.includes('.') ? mantissa.replace(/\.?0+$/, '') : mantissa;
  return exponent === undefined ? short : `${short}e${exponent.replace('+', '')}`;
}

/** A value to four significant digits; `undefined` where it is not a finite number. */
export function formatValue(v: number): string {
  if (!Number.isFinite(v)) return 'undefined';
  if (v === 0) return '0';
  const a = Math.abs(v);
  const digits = Math.max(VALUE_DIGITS, a >= 1 && a < 1e6 ? Math.floor(Math.log10(a)) + 1 : 0);
  const text = a >= 1e6 || a < 1e-4 ? v.toExponential(VALUE_DIGITS - 1) : v.toPrecision(digits);
  return minus(trimmed(text));
}

/** A coordinate, to the decimal place a pixel resolves (`unit` data units). */
export function formatCoordinate(v: number, unit: number): string {
  if (!Number.isFinite(v)) return 'undefined';
  if (!(unit > 0) || !Number.isFinite(unit)) return formatValue(v);
  const places = Math.max(0, Math.ceil(-Math.log10(unit)));
  // Below a pixel it is zero, and has no sign.
  const rounded = Math.abs(v) < unit / 2 ? 0 : v;
  if (rounded === 0) return '0';
  const a = Math.abs(rounded);
  if (a >= 1e6 || places > 6) {
    const digits = Math.min(15, Math.max(0, Math.floor(Math.log10(a)) + places));
    return minus(trimmed(rounded.toExponential(digits)));
  }
  const text = trimmed(rounded.toFixed(places));
  return minus(text === '-0' ? '0' : text);
}

/** A complex value as `a + b i`. */
function formatComplex([re, im]: readonly [number, number]): string {
  if (!Number.isFinite(re) || !Number.isFinite(im)) return 'undefined';
  return `${formatValue(re)} ${im < 0 ? '−' : '+'} ${formatValue(Math.abs(im))}i`;
}

/**
 * The label's lines: a field's value (a complex one's modulus and
 * argument on a second), or the point's coordinates with a curve's
 * parameter (not a graph's, which is a coordinate already); then the
 * index of one of several.
 */
export function readoutLines(hit: PickHit, context: ReadoutContext): string[] {
  const lines: string[] = [];
  if (Array.isArray(hit.value)) {
    lines.push(formatComplex(hit.value));
    if (Number.isFinite(hit.modulus) && Number.isFinite(hit.argument)) {
      lines.push(`modulus ${formatValue(hit.modulus!)}, argument ${formatValue(hit.argument!)}`);
    }
  } else if (hit.value !== undefined) {
    lines.push(formatValue(hit.value));
  } else {
    const [ux, uy] = context.unitsPerPixel;
    lines.push(`(${formatCoordinate(hit.point[0], ux)}, ${formatCoordinate(hit.point[1], uy)})`);
    const p = hit.parameter;
    if (p !== undefined && p !== hit.point[0] && p !== hit.point[1]) {
      lines.push(`${context.parameter ?? 'parameter'} = ${formatValue(p)}`);
    }
  }
  if (context.collection) lines.push(`index ${hit.member}`);
  return lines;
}

/** Between the pointer and the label's nearest corner, CSS px. */
const POINTER_GAP = 12;

/**
 * The label's top left corner, CSS px: above and to the right of `at`,
 * on the other side where the canvas ends, and always inside it.
 */
export function placeLabel(
  at: readonly [number, number],
  size: readonly [number, number],
  canvas: readonly [number, number]
): [number, number] {
  const right = at[0] + POINTER_GAP;
  const above = at[1] - POINTER_GAP - size[1];
  const x = right + size[0] <= canvas[0] ? right : at[0] - POINTER_GAP - size[0];
  const y = above >= 0 ? above : at[1] + POINTER_GAP;
  const inside = (v: number, length: number, room: number) =>
    Math.max(0, Math.min(v, room - length));
  return [inside(x, size[0], canvas[0]), inside(y, size[1], canvas[1])];
}
