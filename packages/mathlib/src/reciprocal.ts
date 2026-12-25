/**
 * The reciprocal trigonometric and hyperbolic functions and their
 * inverses, `sinc`, `gcd` and `lcm` (ticket 2799, D69 P2), over ℝ and,
 * but for the last two, over ℂ: what `builtin-real` and
 * `builtin-complex` register, and their WGSL.
 *
 * Each is defined by a reciprocal: `sec(x) = 1 / cos(x)`,
 * `acot(x) = atan(1 / x)`. So `acot` is odd, with a jump at 0, and has
 * the range (−π/2, π/2]; `asec` has [0, π]. The code departs from the
 * definition where it would lose digits or overflow.
 */

import type { ComplexValue } from './complex-functions.js';
import {
  cacos,
  cacosh,
  casin,
  casinh,
  catan,
  catanh,
  ccosh,
  cinv,
  csin,
  csinh,
  ctan,
  ctanh,
} from './complex-functions.js';

// ── Real ────────────────────────────────────────────────────────────

export const sec = (x: number): number => 1 / Math.cos(x);
export const csc = (x: number): number => 1 / Math.sin(x);
export const cot = (x: number): number => 1 / Math.tan(x);
export const sech = (x: number): number => 1 / Math.cosh(x);
export const csch = (x: number): number => 1 / Math.sinh(x);
export const coth = (x: number): number => 1 / Math.tanh(x);

/*
 * Near |x| = 1, 1/x rounds next to the branch point of acos, asin,
 * acosh or atanh, and half the digits go. |x| − 1 is exact there.
 */

/** √(x² − 1), exact differences first; `NaN` for |x| < 1. */
const side = (x: number): number => Math.sqrt((Math.abs(x) - 1) * (Math.abs(x) + 1));

export const asec = (x: number): number =>
  Math.abs(x) < 2 ? Math.atan2(side(x), Math.sign(x)) : Math.acos(1 / x);
export const acsc = (x: number): number =>
  Math.abs(x) < 2 ? Math.atan2(Math.sign(x), side(x)) : Math.asin(1 / x);
export const acot = (x: number): number => Math.atan(1 / x);
/** log1p((1 − x + √((1 − x)(1 + x))) / x), which is acosh(1/x). */
export const asech = (x: number): number => Math.log1p((1 - x + Math.sqrt((1 - x) * (1 + x))) / x);
export const acsch = (x: number): number => Math.asinh(1 / x);
/** sign(x) · ½ log1p(2 / (|x| − 1)), which is atanh(1/x). */
export const acoth = (x: number): number => Math.sign(x) * 0.5 * Math.log1p(2 / (Math.abs(x) - 1));

/** sin(πx) / (πx), 1 at 0: exactly 0 at every other integer. */
export function sinc(x: number): number {
  if (x === 0) return 1;
  if (x === Infinity || x === -Infinity) return 0;
  const n = Math.round(x);
  const s = Math.sin(Math.PI * (x - n));
  return (n % 2 === 0 ? s : -s) / (Math.PI * x);
}

/** The greatest common divisor, ≥ 0, of two integers; `NaN` for anything else. */
export function gcd(a: number, b: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return NaN;
  let x = Math.abs(a);
  let y = Math.abs(b);
  // `%` of two doubles is exact, so this is Euclid's algorithm at any size.
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** The least common multiple, ≥ 0, of two integers (0 with 0); `NaN` for anything else. */
export function lcm(a: number, b: number): number {
  const d = gcd(a, b);
  if (d === 0) return 0;
  return (Math.abs(a) / d) * Math.abs(b);
}

// ── Complex ─────────────────────────────────────────────────────────

const c = (re: number, im: number): ComplexValue => ({ re, im });
/** iz */
const timesI = (z: ComplexValue): ComplexValue => c(-z.im, z.re);

/** Past this |Re z|, cosh z and sinh z are e^|Re z| / 2 to double precision. */
const FAR = 22;

/** 1 / cosh z. Poles at i(π/2 + kπ). */
export function csech(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (Math.abs(x) < FAR) return cinv(ccosh(z));
  const e = 2 * Math.exp(-Math.abs(x));
  return c(e * Math.cos(y), -Math.sign(x) * e * Math.sin(y));
}

/** 1 / sinh z. Poles at ikπ. */
export function ccsch(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (Math.abs(x) < FAR) return cinv(csinh(z));
  const e = 2 * Math.exp(-Math.abs(x));
  return c(Math.sign(x) * e * Math.cos(y), -e * Math.sin(y));
}

/** 1 / tanh z. Poles at ikπ. */
export const ccoth = (z: ComplexValue): ComplexValue => cinv(ctanh(z));
/** sec z = sech(iz). Poles at π/2 + kπ. */
export const csec = (z: ComplexValue): ComplexValue => csech(timesI(z));
/** csc z = i csch(iz). Poles at kπ. */
export const ccsc = (z: ComplexValue): ComplexValue => timesI(ccsch(timesI(z)));
/** 1 / tan z. Poles at kπ. */
export const ccot = (z: ComplexValue): ComplexValue => cinv(ctan(z));

const isZero = (z: ComplexValue): boolean => z.re === 0 && z.im === 0;

// The inverses: f(1/z), with the cuts of f mapped by 1/z. On a cut along
// the real axis, z = x + 0i has 1/z = 1/x − 0i, so the value is the one
// below f's cut: asec(0.5) = 1.317i.

/** arccos(1/z): cut on the real axis between −1 and 1. */
export const casec = (z: ComplexValue): ComplexValue => cacos(cinv(z));
/** arcsin(1/z): cut on the real axis between −1 and 1. */
export const cacsc = (z: ComplexValue): ComplexValue => casin(cinv(z));
/** arctan(1/z): cut on the imaginary axis between −i and i; π/2 at 0. */
export const cacot = (z: ComplexValue): ComplexValue =>
  isZero(z) ? c(Math.PI / 2, 0) : catan(cinv(z));
/** arcosh(1/z): cut on the real axis left of 0 and right of 1. */
export const casech = (z: ComplexValue): ComplexValue => cacosh(cinv(z));
/** arsinh(1/z): cut on the imaginary axis between −i and i. */
export const cacsch = (z: ComplexValue): ComplexValue => casinh(cinv(z));
/** artanh(1/z): cut on the real axis between −1 and 1; iπ/2 at 0. */
export const cacoth = (z: ComplexValue): ComplexValue =>
  isZero(z) ? c(0, Math.PI / 2) : catanh(cinv(z));

/** sin(πz) / (πz), 1 at 0. */
export function csinc(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (y === 0) return c(sinc(x), 0);
  const n = Math.round(x);
  const s = csin(c(Math.PI * (x - n), Math.PI * y));
  const q = cinv(z);
  const k = (n % 2 === 0 ? 1 : -1) / Math.PI;
  return c(k * (s.re * q.re - s.im * q.im), k * (s.re * q.im + s.im * q.re));
}
