/**
 * When two strings with `${…}` placeholders are the same text (D52 §6,
 * ticket 1373).
 *
 * A placeholder's text in a string value is the shortest text that reads
 * back as the same number, as JavaScript's `String(x)` writes it
 * (owner, 2026-12-14): `1`, `0.1`, `0.3333333333333333`, `1e+21`, `1e-7`.
 * `-0` is `0` and `NaN` is `NaN`. An infinity is `∞` and `-∞` (ASCII minus),
 * exactly as a drawn `text` shows it (owner, 2026-12-14, ticket 1960). A
 * complex value is `a + bi`, `a - bi`, `bi`, with `i` alone for ±1, each
 * part written the same way and nothing rounded. The display
 * property `digits` rounds only what a `text` or `tex` drawing shows.
 *
 * Because that text is a function of the number and reads back as it,
 * comparing two strings becomes a condition on their placeholders' numbers,
 * worked out here once, when the cell is compiled: `'${a}' == '1'` is
 * `a == 1`, and `'${a}' == '${b}'` is `a == b`. The condition is plain
 * arithmetic, so it runs on every target and a slider move builds nothing.
 *
 * The one case left is a placeholder whose text could run on into another
 * placeholder's, as in `'${a}${b}' == '${c}${d}'` (1 and 23 against 12 and
 * 3): which characters belong to which number depends on the digits. What
 * is left of both texts from there on is a `text` condition, which the
 * operation `SAME_TEXT` decides when it runs, on the CPU (ticket 1955).
 */

import { exactText, type TextItem } from '@versiera/mathlib';

export { exactRealText, exactText } from '@versiera/mathlib';

/** One side of a comparison: its literal parts around its holes, as `TemplateNode`. */
export interface TextShape<H> {
  readonly parts: readonly string[];
  readonly holes: readonly H[];
}

/** A number as a hole holds it: a real is `im: 0`. */
export interface Exact {
  readonly re: number;
  readonly im: number;
}

/** The condition two shapes are equal under, over their holes. */
export type TextCondition<H> =
  | { readonly kind: 'true' }
  | { readonly kind: 'false' }
  | { readonly kind: 'and' | 'or'; readonly terms: readonly TextCondition<H>[] }
  /** The two holes hold the same text: the same number, `NaN` matching `NaN`. */
  | { readonly kind: 'same'; readonly left: H; readonly right: H }
  /** The hole's text is the text of `value`. */
  | { readonly kind: 'is'; readonly hole: H; readonly value: Exact }
  /** The two texts are the same, which only writing them out tells. */
  | {
      readonly kind: 'text';
      readonly left: readonly TextItem<H>[];
      readonly right: readonly TextItem<H>[];
    };

function parseReal(t: string): number | undefined {
  if (t === 'NaN') return NaN;
  if (t === '∞') return Infinity;
  if (t === '-∞') return -Infinity;
  if (!/^-?[0-9][0-9.e+-]*$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** The number whose text is exactly `s`, or undefined when no number's is. */
export function parseExactText(s: string): Exact | undefined {
  let value: Exact | undefined;
  if (!s.endsWith('i')) {
    const re = parseReal(s);
    value = re === undefined ? undefined : { re, im: 0 };
  } else {
    const body = s.slice(0, -1);
    const pair = /^(\S+) ([+-]) (\S*)$/.exec(body);
    if (pair) {
      const re = parseReal(pair[1]);
      const magnitude = pair[3] === '' ? 1 : parseReal(pair[3]);
      if (re !== undefined && magnitude !== undefined) {
        value = { re, im: pair[2] === '-' ? -magnitude : magnitude };
      }
    } else {
      const im = body === '' ? 1 : body === '-' ? -1 : parseReal(body);
      value = im === undefined ? undefined : { re: 0, im };
    }
  }
  return value && exactText(value.re, value.im) === s ? value : undefined;
}

/**
 * Every character a number's text can hold, and those that can end what one
 * number's text adds to another's (`1` to `12`, `2` to `21i`): a text that
 * ends in `N` or `∞` is `NaN`, `∞` or `-∞`, which no shorter number begins.
 */
const NUMBER_CHARS = new Set([...'0123456789.e+-Na∞i ']);
const NUMBER_ENDS = new Set([...'0123456789i']);

function items<H>(shape: TextShape<H>): TextItem<H>[] {
  const out: TextItem<H>[] = [];
  shape.parts.forEach((part, k) => {
    for (const char of part) out.push({ char });
    if (k < shape.holes.length) out.push({ hole: shape.holes[k] });
  });
  return out;
}

const TRUE = { kind: 'true' } as const;
const FALSE = { kind: 'false' } as const;

function and<H>(a: TextCondition<H>, b: TextCondition<H>): TextCondition<H> {
  if (a.kind === 'false' || b.kind === 'false') return FALSE;
  if (a.kind === 'true') return b;
  if (b.kind === 'true') return a;
  return { kind: 'and', terms: [a, b] };
}

function or<H>(terms: TextCondition<H>[]): TextCondition<H> {
  const kept = terms.filter(t => t.kind !== 'false');
  if (kept.some(t => t.kind === 'true')) return TRUE;
  if (kept.length === 0) return FALSE;
  return kept.length === 1 ? kept[0] : { kind: 'or', terms: kept };
}

/** The literal characters from `k` up to the next hole, and whether a hole follows. */
function run<H>(side: readonly TextItem<H>[], k: number): { text: string; hole: boolean } {
  let text = '';
  for (; k < side.length && 'char' in side[k]; k++) text += (side[k] as { char: string }).char;
  return { text, hole: k < side.length };
}

/**
 * Could a hole's text end where the side's next characters begin while the
 * other side's hole goes on (one number's text a proper prefix of
 * another's)? Then the hole that goes on holds the first one's text and
 * some of these characters, and perhaps runs into the next hole.
 */
function couldRunOn<H>(side: readonly TextItem<H>[], k: number): boolean {
  const { text, hole } = run(side, k);
  for (let n = 1; n <= text.length; n++) {
    if (!NUMBER_CHARS.has(text[n - 1])) return false;
    if (NUMBER_ENDS.has(text[n - 1])) return true;
  }
  return hole;
}

/**
 * The condition under which the two shapes are the same text: arithmetic
 * on the numbers up to where one number's text could end inside another's,
 * and a `text` condition on what is left from there.
 */
export function textEquality<H>(left: TextShape<H>, right: TextShape<H>): TextCondition<H> {
  const L = items(left);
  const R = items(right);
  const rest = (i: number, j: number): TextCondition<H> => ({
    kind: 'text',
    left: L.slice(i),
    right: R.slice(j),
  });
  const match = (i: number, j: number): TextCondition<H> => {
    if (i === L.length || j === R.length) return i === L.length && j === R.length ? TRUE : FALSE;
    const l = L[i];
    const r = R[j];
    if ('char' in l && 'char' in r) return l.char === r.char ? match(i + 1, j + 1) : FALSE;
    if ('hole' in l && 'hole' in r) {
      if (couldRunOn(L, i + 1) || couldRunOn(R, j + 1)) return rest(i, j);
      return and({ kind: 'same', left: l.hole, right: r.hole }, match(i + 1, j + 1));
    }
    // A hole against characters: the hole's text is some of them.
    const holeOnLeft = 'hole' in l;
    const hole = (holeOnLeft ? l : r) as { hole: H };
    const [side, at] = holeOnLeft ? [R, j] : [L, i];
    const { text, hole: followed } = run(side, at);
    if (followed && [...text].every(c => NUMBER_CHARS.has(c))) return rest(i, j);
    const branches: TextCondition<H>[] = [];
    for (let n = 1; n <= text.length; n++) {
      const value = parseExactText(text.slice(0, n));
      if (!value) continue;
      const after = holeOnLeft ? match(i + 1, j + n) : match(i + n, j + 1);
      branches.push(and({ kind: 'is', hole: hole.hole, value }, after));
    }
    return or(branches);
  };
  return match(0, 0);
}
