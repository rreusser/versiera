/**
 * The text of an interpolated `text` or `tex` drawing (D34 §4, ticket
 * 0469): a placeholder's value formatted to `digits` significant digits.
 *
 * - A real: at most `digits` significant digits, trailing zeros dropped
 *   (`1.5`, `0.3333`, `1235`, `-2`); `-0` is `0`; a magnitude from 1e21
 *   or below 1e-6 in exponent form (`1.235e+21`), as JavaScript writes
 *   it; `NaN`, `∞`, `-∞`.
 * - A complex: `a + bi`, `a - bi`, `bi`, with `i` alone for ±1
 *   (`1 + i`, `-i`). `digits` counts for the value as a whole: a part
 *   smaller than the other by more than `digits` decades is 0, so
 *   `exp(i*pi/2)` prints `i`, not `6.123e-17 + i`.
 *
 * The minus is ASCII `-`, as the slider readout writes it, so the same
 * string serves a label and TeX (where `-` is the math minus).
 */

import { templateText } from '../analysis/ir.js';
import { numberFormat } from '../analysis/number-format.js';
import type { DrawingOutput } from './outputs.js';

/** The `digits` display property's default (D34 §4). */
export const DEFAULT_DIGITS = 4;

/** `digits` clamped to what `toPrecision` takes; anything else is the default. */
function precision(digits: number): number {
  return Number.isFinite(digits) ? Math.min(17, Math.max(1, Math.round(digits))) : DEFAULT_DIGITS;
}

/** One real, to `digits` significant digits. */
export function formatReal(v: number, digits = DEFAULT_DIGITS): string {
  if (Number.isNaN(v)) return 'NaN';
  if (v === Infinity) return '∞';
  if (v === -Infinity) return '-∞';
  const r = Number(v.toPrecision(precision(digits)));
  return Object.is(r, -0) ? '0' : String(r);
}

/** A real or complex value `(re, im)`, to `digits` significant digits per part. */
export function formatValue(re: number, im: number, digits = DEFAULT_DIGITS): string {
  const floor = Math.max(Math.abs(re), Math.abs(im)) * 10 ** -precision(digits);
  if (Math.abs(im) < floor) im = 0;
  if (Math.abs(re) < floor) re = 0;
  const b = formatReal(im, digits);
  if (b === '0') return formatReal(re, digits);
  const magnitude = b.startsWith('-') ? b.slice(1) : b;
  const unit = magnitude === '1' ? 'i' : `${magnitude}i`;
  const a = formatReal(re, digits);
  if (a === '0') return b.startsWith('-') ? `-${unit}` : unit;
  return `${a} ${b.startsWith('-') ? '-' : '+'} ${unit}`;
}

/**
 * Each drawing's text, its placeholders filled in (ticket 0469). A
 * drawing without placeholders is its content as written. The renderer
 * of `text` and of `tex` calls this on every `DrawingOutput` it reads,
 * with the cell's `digits` display property, which a number `format`
 * writes does not read. `written` changes the text of each of those, as
 * TeX needs.
 */
export function drawingTexts(
  out: DrawingOutput,
  digits = DEFAULT_DIGITS,
  written: (text: string) => string = text => text
): string[] {
  return Array.from({ length: out.count }, (_, k) => {
    const parts = out.templates?.[k];
    if (!parts) return out.contents?.[k] ?? '';
    const holes = parts.length - 1;
    const end = out.starts[k + 1];
    const at = (h: number) => end - 2 * (holes - h);
    // A text chosen when it runs; an index that is none of them shows none.
    return templateText(
      parts,
      out.texts?.[k],
      h => out.values[at(h)],
      (h, format) => {
        const [re, im] = [out.values[at(h)], out.values[at(h) + 1]];
        return format === undefined
          ? formatValue(re, im, digits)
          : written(numberFormat(format)(re, im));
      },
      ''
    )!;
  });
}
