/**
 * Complex values on the stage codegen's JS target as two numbers (ticket
 * 0980): the scalar expressions the `Lowerer` writes in place of calls on
 * boxed `{ re, im }` values, for the operations with an inline form.
 *
 * Each formula is the one the boxed helper computes (`builtin-complex.ts`,
 * `complex-functions.ts`), operation for operation, so the values are the
 * same bit for bit, signed zeros, infinities and `NaN` included. A real
 * operand is the complex value `(x, 0)`, as `asComplex` makes it: its
 * imaginary part is a literal `0` that takes part in the arithmetic
 * (`b * 0` is `NaN` for an infinite `b`, and `-0 + 0` is `+0`).
 *
 * Folding only uses identities that hold for every double: `1 * x`,
 * `x - 0` and `x + -0` are `x`; a literal with a literal is computed.
 * Nothing else is simplified.
 */

import { MODULUS_FAST_MIN, modulus } from '@versiera/mathlib/numerics';

/** A scalar JS operand: its code, and its value when it is a literal. */
export interface Num {
  code: string;
  lit?: number;
}

/** A complex value held as two scalars. */
export interface Pair {
  re: Num;
  im: Num;
}

export function lit(v: number): Num {
  return { code: litCode(v), lit: v };
}

export function name(code: string): Num {
  return { code };
}

export const ZERO: Num = lit(0);
export const ONE: Num = lit(1);

/** A number as JS source; a negative one parenthesized, so it composes. */
export function litCode(v: number): string {
  if (Number.isNaN(v)) return 'NaN';
  if (v === Infinity) return 'Infinity';
  if (v === -Infinity) return '(-Infinity)';
  if (Object.is(v, -0)) return '(-0)';
  return v < 0 ? `(${v})` : String(v);
}

/** The operand as a term of a larger expression. */
export function term(n: Num): string {
  return n.lit !== undefined || /^[\w$]+$/.test(n.code) ? n.code : `(${n.code})`;
}

/** Whether the operand needs no `const` of its own (a name or a literal). */
export function isSimple(n: Num): boolean {
  return n.lit !== undefined || /^[\w$]+$/.test(n.code);
}

export function mul(a: Num, b: Num): Num {
  if (a.lit !== undefined && b.lit !== undefined) return lit(a.lit * b.lit);
  if (a.lit === 1) return b;
  if (b.lit === 1) return a;
  return { code: `${term(a)} * ${term(b)}` };
}

export function add(a: Num, b: Num): Num {
  if (a.lit !== undefined && b.lit !== undefined) return lit(a.lit + b.lit);
  if (Object.is(b.lit, -0)) return a;
  if (Object.is(a.lit, -0)) return b;
  return { code: `${term(a)} + ${term(b)}` };
}

export function sub(a: Num, b: Num): Num {
  if (a.lit !== undefined && b.lit !== undefined) return lit(a.lit - b.lit);
  if (Object.is(b.lit, 0)) return a;
  return { code: `${term(a)} - ${term(b)}` };
}

export function div(a: Num, b: Num): Num {
  if (a.lit !== undefined && b.lit !== undefined) return lit(a.lit / b.lit);
  return { code: `${term(a)} / ${term(b)}` };
}

export function neg(a: Num): Num {
  if (a.lit !== undefined) return lit(-a.lit);
  return { code: `-${term(a)}` };
}

/** `add$complex$complex`: `(a.re + b.re, a.im + b.im)`. */
export function cadd(a: Pair, b: Pair): Pair {
  return { re: add(a.re, b.re), im: add(a.im, b.im) };
}

/** `cmulRuntime` and `complex-functions`' `cmul` (the same formula). */
export function cmul(a: Pair, b: Pair): Pair {
  return {
    re: sub(mul(a.re, b.re), mul(a.im, b.im)),
    im: add(mul(a.re, b.im), mul(a.im, b.re)),
  };
}

/**
 * `cabs`: `modulus(re, im)` (`complex-functions.ts`, ticket 0999), the
 * same operations inline: `s = re * re + im * im`, then `Math.sqrt(s)`
 * where `s` is in range, else `Math.hypot`. `bind` gives an operand a
 * `const` of its own (each part is read twice, `s` three times).
 */
export function cabs(z: Pair, bind: (n: Num) => Num): Num {
  if (z.re.lit !== undefined && z.im.lit !== undefined) return lit(modulus(z.re.lit, z.im.lit));
  const re = bind(z.re);
  const im = bind(z.im);
  const s = bind({ code: `${term(re)} * ${term(re)} + ${term(im)} * ${term(im)}` });
  return {
    code:
      `${s.code} >= ${MODULUS_FAST_MIN} && ${s.code} < Infinity ? ` +
      `Math.sqrt(${s.code}) : Math.hypot(${re.code}, ${im.code})`,
  };
}

/** `carg`: `Math.atan2(im, re)`. */
export function carg(z: Pair): Num {
  if (z.re.lit !== undefined && z.im.lit !== undefined) return lit(Math.atan2(z.im.lit, z.re.lit));
  return { code: `Math.atan2(${z.im.code}, ${z.re.code})` };
}

/** `cconj`: `(re, -im)`. */
export function cconj(z: Pair): Pair {
  return { re: z.re, im: neg(z.im) };
}

/**
 * The object branch of `jsRealSample` (`analysis/realness.ts`) on a pair:
 * the real part where the value is real by the per-sample test, else
 * `NaN`. Only for a pair computed inline, which stands for an object
 * (`jsRealSample` returns a plain number as it is).
 */
export function realSample(z: Pair, tau: number): string {
  const r = term(z.re);
  return `(Number.isFinite(${r}) && Math.abs(${term(z.im)}) <= ${tau} * Math.abs(${r}) ? ${r} : NaN)`;
}

/** The largest integer exponent `cpow` raises by repeated multiplication. */
export const CPOW_MAX_INTEGER = 64;
