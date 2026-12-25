/**
 * `format(v, spec)` (ticket 2862): the text of a number, as d3-format's
 * specifier `spec` writes it (`'.2f'`, `'.1e'`, `'.0%'`, `'+,'`). It is a
 * function of the language, not a registry operation, because it returns
 * a string (`elaborate/strings.ts`), whose placeholder then carries the
 * specifier to where its text is written.
 *
 * As `evaluator/format.ts` writes a number, and unlike d3's own locale, the
 * minus is ASCII, so the text serves a label and TeX, and an infinity is `∞`.
 */

import { formatLocale } from 'd3-format';
import { FORMAT_NAME } from '../registry/drawing-names.js';

export const isFormatName = (name: string): boolean => name === FORMAT_NAME;

/** How the docs and messages write a call. */
export const FORMAT_USAGE = "format(v, '.2f')";

export const FORMAT_MESSAGES = {
  arity: (n: number) =>
    `\`${FORMAT_USAGE}\` takes 2 arguments, a number and how to write it, not ${n}`,
  bare: `\`format\` is a function that returns a string; write \`${FORMAT_USAGE}\``,
  notANumber: (what: string) => `format writes a number or a tuple of numbers, not ${what}`,
  notAString: (what: string) =>
    `format's second argument says how to write the number, a string such as '.2f', not ${what}`,
  notASpecifier: (spec: string) =>
    `'${spec}' is not a number format; write one such as '.2f' (two decimals), '.3g' (three significant digits), '.0%' (a percentage) or ',' (thousands)`,
};

const LOCALE = formatLocale({
  decimal: '.',
  thousands: ',',
  grouping: [3],
  currency: ['$', ''],
  minus: '-',
});

/** d3-format's specifier: `[[fill]align][sign][symbol][0][width][,][.precision][~][type]`. */
const SPECIFIER =
  /^(?:(.)?([<>=^]))?([+\-( ])?([$#])?(0)?(\d+)?(,)?(\.\d+)?(~)?([bcdefgnoprsxX%])?$/su;

/** The widest text a number is padded to, in characters. */
const WIDTH_MAX = 1000;

export function isNumberFormat(spec: string): boolean {
  const m = SPECIFIER.exec(spec);
  return m !== null && Number(m[6] ?? 0) <= WIDTH_MAX;
}

type Write = (re: number, im: number) => string;

const written = new Map<string, Write>();

/** How `spec`, a specifier `isNumberFormat` accepts, writes the number `(re, im)`. */
export function numberFormat(spec: string): Write {
  let write = written.get(spec);
  if (!write) written.set(spec, (write = writerOf(spec)));
  return write;
}

function writerOf(spec: string): Write {
  const finite = LOCALE.format(spec);
  const [, , , sign, , , width] = SPECIFIER.exec(spec) ?? [];
  const real = (v: number): string => {
    if (Number.isFinite(v)) return finite(v);
    const text = Number.isNaN(v) ? 'NaN' : v < 0 ? '-∞' : sign === '+' ? '+∞' : '∞';
    return text.padStart(Number(width ?? 0));
  };
  // The sign of the imaginary part is between the parts.
  const size = LOCALE.format(spec.replace(/^((?:.?[<>=^])?)[+\-( ]/su, '$1'));
  return (re, im) => {
    // A part that is rounding error beside the other is 0, as in `formatValue`.
    const floor = Math.max(Math.abs(re), Math.abs(im)) * 1e-12;
    if (Math.abs(im) < floor) im = 0;
    if (Math.abs(re) < floor) re = 0;
    if (im === 0) return real(re);
    const magnitude = Math.abs(im);
    const text = Number.isFinite(magnitude) ? size(magnitude) : real(magnitude).trim();
    return `${real(re)} ${im < 0 ? '-' : '+'} ${text.replace('+', '')}i`;
  };
}
