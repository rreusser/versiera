/**
 * Whether two texts with numbers in them are the same text, decided when
 * it runs (ticket 1955).
 *
 * `'${a}${b}' == '${c}${d}'` depends on where one number's text ends
 * inside another's, which no condition on the numbers says simply, so both
 * texts are written out and compared. `analysis/string-equality.ts` uses
 * this only for the part of a comparison that needs it.
 *
 * The operation takes numbers only, so the two texts are one list of them:
 * a character is its code point, a number in the text is `HOLE` and then
 * the number, and `BETWEEN` separates the texts. Its name has a `$`, which
 * no name in the language has, so only `elaborate` calls it. There is no
 * shader implementation: a shortest text that reads back as the same
 * number is the text of a 64-bit number, which a shader does not have.
 */

import type { MultiTargetOperation, OperationSignature } from './operation.js';

/** The operation's name, which an expression cannot write. */
export const SAME_TEXT = 'text$same';

const HOLE = -1;
const BETWEEN = -2;

/** One character of a text, or a number written in it. */
export type TextItem<H> = { readonly char: string } | { readonly hole: H };

/**
 * One real, the shortest text that reads back as it. An infinity is spelled
 * as a drawn `text` spells it (ticket 1960).
 */
export function exactRealText(v: number): string {
  if (v === Infinity) return '∞';
  if (v === -Infinity) return '-∞';
  return String(v);
}

/** A real or complex value's text in a string: `a + bi`, nothing rounded. */
export function exactText(re: number, im: number): string {
  const b = exactRealText(im);
  if (b === '0') return exactRealText(re);
  const negative = b.startsWith('-');
  const magnitude = negative ? b.slice(1) : b;
  const unit = magnitude === '1' ? 'i' : `${magnitude}i`;
  const a = exactRealText(re);
  if (a === '0') return negative ? `-${unit}` : unit;
  return `${a} ${negative ? '-' : '+'} ${unit}`;
}

/** The operation's arguments for two texts; `literal` makes one from a number. */
export function sameTextArguments<H>(
  left: readonly TextItem<H>[],
  right: readonly TextItem<H>[],
  literal: (value: number) => H
): H[] {
  const side = (items: readonly TextItem<H>[]) =>
    items.flatMap(i =>
      'hole' in i ? [literal(HOLE), i.hole] : [literal(i.char.codePointAt(0) as number)]
    );
  return [...side(left), literal(BETWEEN), ...side(right)];
}

/** A registered function never throws, whatever numbers it is given (D10). */
const isCodePoint = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0x10ffff;

/** The two texts of the operation's arguments, each number written by `text`. */
export function readSameText<A>(
  args: readonly A[],
  real: (arg: A) => number,
  text: (arg: A) => string
): [string, string] {
  const out: [string, string] = ['', ''];
  let side = 0;
  for (let k = 0; k < args.length; k++) {
    const code = real(args[k]);
    if (code === BETWEEN) side = 1;
    else if (code === HOLE) out[side] += k + 1 < args.length ? text(args[++k]) : '';
    else out[side] += isCodePoint(code) ? String.fromCodePoint(code) : '\uFFFD';
  }
  return out;
}

type Arg = number | { re: number; im: number };

export function createSameTextOperation(): MultiTargetOperation {
  const signature = (argType: 'real' | 'complex'): OperationSignature => ({
    argTypes: [argType],
    variadic: true,
    returnType: 'real',
    targets: {
      'js-runtime': {
        evaluate: (...args: unknown[]) => {
          const [left, right] = readSameText(
            args as Arg[],
            v => (typeof v === 'number' ? v : v.re),
            v => (typeof v === 'number' ? exactText(v, 0) : exactText(v.re, v.im))
          );
          return left === right ? 1 : 0;
        },
      },
    },
  });
  return {
    name: SAME_TEXT,
    fullName: 'Same text',
    documentation: '1 where two texts with numbers in them are the same, else 0.',
    signatures: [signature('real'), signature('complex')],
  };
}
