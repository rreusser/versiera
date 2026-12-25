/**
 * WGSL helpers for `builtin-real`'s `exp`, `sinh`, `cosh` and `tanh`
 * (ticket 0290), `pow` and `cbrt` (ticket 0304), and `asinh`, `acosh`
 * and `atanh` (ticket 1151), in place of the
 * WGSL built-ins (or inline forms) of the same names.
 *
 * WGSL bounds `exp(x)` only to 3 + 2|x| ulp, and devices meet that
 * bound literally: Apple's GPU computes exp2(x · log2 e), whose product
 * rounds, so exp(48) is off by 48 × 6e-8 ≈ 3e-6. Its `sinh` is
 * (eˣ − e⁻ˣ)/2, which cancels to 0 near x = 0, and its `tanh(50)` is
 * NaN (inf / inf). These helpers keep within about two f32 roundings:
 *
 * - `real_exp`: exp(x) = 2ⁿ · exp(r), n = round(x / ln 2), with
 *   r = (x − n·ln2_hi) − n·ln2_lo exact (Cody–Waite: ln2_hi has 15
 *   significant bits, so n·ln2_hi is exact for |n| ≤ 256), exp(r) by
 *   its degree-9 Taylor polynomial on |r| ≤ ln2/2 (truncation 7e-12),
 *   and `ldexp`. Past 88.72 the built-in overflows to infinity; below
 *   −87.34 (a subnormal result) it is 0, as a GPU flushes it.
 * - `real_sinh`: its Maclaurin series below 1 (to x¹³, truncation
 *   8e-13), (e − 1/e)/2 above.
 * - `real_cosh`: (e + 1/e)/2.
 * - `real_tanh`: sinh / √(1 + sinh²) below 1, (1 − e⁻²ˣ)/(1 + e⁻²ˣ)
 *   above, ±1 past 9.5.
 *
 * - `real_pow` (ticket 0304): Math.pow's sign rules (a negative base
 *   with an integer exponent is ±|x|^y; with any other exponent NaN),
 *   and exp(y · ln|x|) with y · ln|x| carried in two f32s. The built-in
 *   is exp2(y · log2 x), whose product rounds to |y log2 x| × 6e-8.
 *   Here |x| = 2^e · m with m in [√½, √2), ln m = 2 atanh(s) with
 *   s = (m − 1)/(m + 1) as s_hi + s_lo (the residual by `fma`), and
 *   y · e = K + g and y · 2s_hi − n·ln2_hi each by one `fma`, so the
 *   only roundings left are on terms under 1. 2^(K + n) is applied last
 *   by `ldexp`, as in `real_exp`.
 * - `real_cbrt` (ticket 0304): |x| = 8^k · m with m in [1, 8), the
 *   built-in `pow(m, 1/3)` as the first guess (its error is small on so
 *   short a range) and one Newton step with the residual by `fma`.
 *
 * - `real_asinh`, `real_acosh`, `real_atanh` (ticket 1151, moved here
 *   from mathlib-extended's own copies): written from
 *   `real_log1p` (log(1 + u) by the series 2 atanh(s), s = u / (2 + u),
 *   near 0, which needs no `log`) so they do not cancel near 0 or 1, as
 *   the textbook log forms WGSL's built-ins may take do (ticket 0289).
 *
 * The device check (`#/gpu-check`, `docs/gpu-accuracy.md`) measures them
 * on a real GPU; `mathlib-extended`'s `test/shaders.test.ts` holds them to
 * the f32 model. The helpers keep to the scalar WGSL subset its
 * evaluator reads.
 */

import { RECIPROCAL_REAL_WGSL, RECIPROCAL_REAL_WGSL_DEPENDENCIES } from './reciprocal-shaders.js';
import type { CodeGenResult, ShaderImpl } from './operation.js';

const EXP = `fn real_exp(x: f32) -> f32 {
  if (x > 88.72283) { return exp(x); }
  if (x < -87.33654) { return 0.0; }
  let n = floor(x * 1.4426950408889634 + 0.5);
  let r = (x - n * 0.693145751953125) - n * 1.4286068203094173e-6;
  let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * (0.0000248015873015873 + r * 0.0000027557319223985893))))))));
  return ldexp(p, i32(n));
}`;

const SINH = `fn real_sinh(x: f32) -> f32 {
  if (abs(x) < 1.0) {
    let x2 = x * x;
    return x * (1.0 + x2 * (0.16666666666666666 + x2 * (0.008333333333333333 + x2 * (0.0001984126984126984 + x2 * (0.0000027557319223985893 + x2 * (2.505210838544172e-8 + x2 * 1.6059043836821613e-10))))));
  }
  let e = real_exp(abs(x));
  return sign(x) * (0.5 * e - 0.5 / e);
}`;

const COSH = `fn real_cosh(x: f32) -> f32 {
  let e = real_exp(abs(x));
  return 0.5 * e + 0.5 / e;
}`;

const TANH = `fn real_tanh(x: f32) -> f32 {
  let a = abs(x);
  if (a > 9.5) { return sign(x); }
  if (a < 1.0) {
    let s = real_sinh(x);
    return s / sqrt(1.0 + s * s);
  }
  let e = real_exp(-2.0 * a);
  return sign(x) * ((1.0 - e) / (1.0 + e));
}`;

// The exponent of |x| from `log2` (its error only moves m within the
// polynomial's range); the residual of s = f / (2 + f) is
// f − s·(2 + f) = (f − 2s) − s·f, where f − 2s is exact (Sterbenz) and
// `fma` rounds the rest once. g = y·e − K and y·2s − n·ln2_hi are each
// one `fma`, exact or rounded once at a size under 1. Written as a
// product and its error term (`fma(y, e, −y·e)`) they are not: Apple's
// fast math dropped the error term, which left the error of the
// built-in. Overflow returns the built-in `exp` of a large argument
// (∞), as `real_exp` does. The exponents 1, 2 and 0.5 return at once (ticket
// 2651): a slider often rests on one, and the long way costs a field that
// takes many powers most of its frame.
const POW = `fn real_pow(x: f32, y: f32) -> f32 {
  if (y == 0.0) { return 1.0; }
  if (y == 1.0) { return x; }
  if (y == 2.0) { return x * x; }
  if (y == 0.5 && x > 0.0) { return sqrt(x); }
  let a = abs(x);
  var sg = 1.0;
  if (x < 0.0) {
    if (floor(y) != y) { return sqrt(x); }
    if (fract(0.5 * y) != 0.0) { sg = -1.0; }
  }
  if (a == 0.0) {
    if (y > 0.0) { return 0.0; }
    return sg * exp(89.0 + abs(y));
  }
  if (a > 3.4028234663852886e38) {
    if (y > 0.0) { return sg * a; }
    return 0.0;
  }
  let e = floor(log2(a) + 0.5);
  let m = ldexp(a, -i32(e));
  let f = m - 1.0;
  let q = 2.0 + f;
  let s = f / q;
  let slo = fma(-s, f, f - 2.0 * s) / q;
  let z = s * s;
  let tail = s * z * (0.6666666666666666 + z * (0.4 + z * (0.2857142857142857 + z * (0.2222222222222222 + z * (0.18181818181818182 + z * 0.15384615384615385)))));
  let hlo = 2.0 * slo + tail;
  let kk = floor(y * e + 0.5);
  let g = fma(y, e, -kk);
  let gl = g * 0.6931471805599453;
  let n = floor((gl + y * (2.0 * s)) * 1.4426950408889634 + 0.5);
  let k = kk + n;
  if (k > 128.0) { return sg * exp(89.0 + abs(y)); }
  if (k < -150.0) { return 0.0; }
  let r = fma(y, 2.0 * s, -n * 0.693145751953125) + ((gl - n * 1.4286068203094173e-6) + y * hlo);
  let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * (0.0000248015873015873 + r * 0.0000027557319223985893))))))));
  return sg * ldexp(p, i32(k));
}`;

// ±0, ±∞ and NaN return x itself (NaN through the arithmetic).
const CBRT = `fn real_cbrt(x: f32) -> f32 {
  let a = abs(x);
  if (a == 0.0 || a > 3.4028234663852886e38) { return x; }
  let k = floor(log2(a) * 0.3333333333333333);
  let m = ldexp(a, -3 * i32(k));
  var y = pow(m, 0.3333333333333333);
  let y2 = y * y;
  y = y - fma(y2, y, -m) / (3.0 * y2);
  return select(1.0, -1.0, x < 0.0) * ldexp(y, i32(k));
}`;

/**
 * log(1 + u), accurate for small u. Near 0 from the series
 * log1p(u) = 2 atanh(s) = 2(s + s³/3 + … + s¹¹/11), s = u / (2 + u)
 * (|s| ≤ 0.2, truncation < 1e-9); elsewhere `log(1 + u)`.
 */
const LOG1P = `fn real_log1p(u: f32) -> f32 {
  if (u > -0.25 && u < 0.5) {
    let s = u / (2.0 + u);
    let w = s * s;
    return 2.0 * s * (1.0 + w * (0.3333333333333333 + w * (0.2 + w * (0.14285714285714285 + w * (0.1111111111111111 + w * 0.09090909090909091)))));
  }
  return log(1.0 + u);
}`;

/**
 * asinh(x) = sign(x) · log1p(|x| + x² / (1 + √(1 + x²))), which does not
 * cancel near 0 as log(x + √(x² + 1)) does. Past 1e4, log(2|x|) (x²
 * would overflow at 1.8e19).
 */
const ASINH = `fn real_asinh(x: f32) -> f32 {
  let a = abs(x);
  if (a > 1.0e4) { return sign(x) * (log(a) + 0.6931471805599453); }
  return sign(x) * real_log1p(a + a * a / (1.0 + sqrt(1.0 + a * a)));
}`;

/** acosh(x) = log1p((x − 1) + √((x − 1)(x + 1))): x − 1 is exact near 1. */
const ACOSH = `fn real_acosh(x: f32) -> f32 {
  if (x > 1.0e4) { return log(x) + 0.6931471805599453; }
  let t = x - 1.0;
  return real_log1p(t + sqrt(t * (x + 1.0)));
}`;

/** atanh(x) = sign(x) · ½ log1p(2|x| / (1 − |x|)). */
const ATANH = `fn real_atanh(x: f32) -> f32 {
  let a = abs(x);
  return sign(x) * 0.5 * real_log1p(2.0 * a / (1.0 - a));
}`;

/** Every helper's WGSL, by name. */
export const REAL_WGSL_HELPERS: Readonly<Record<string, string>> = {
  real_exp: EXP,
  real_sinh: SINH,
  real_cosh: COSH,
  real_tanh: TANH,
  real_pow: POW,
  real_cbrt: CBRT,
  real_log1p: LOG1P,
  real_asinh: ASINH,
  real_acosh: ACOSH,
  real_atanh: ATANH,
  ...RECIPROCAL_REAL_WGSL,
};

/** Which helpers each helper calls. */
export const REAL_WGSL_HELPER_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  real_sinh: ['real_exp'],
  real_cosh: ['real_exp'],
  real_tanh: ['real_sinh', 'real_exp'],
  real_asinh: ['real_log1p'],
  real_acosh: ['real_log1p'],
  real_atanh: ['real_log1p'],
  ...RECIPROCAL_REAL_WGSL_DEPENDENCIES,
};

/** `name` and the helpers it calls, dependencies first. */
export function realWgslHelperClosure(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (n: string): void => {
    if (n in out) return;
    for (const d of REAL_WGSL_HELPER_DEPENDENCIES[n] ?? []) visit(d);
    out[n] = REAL_WGSL_HELPERS[n];
  };
  visit(name);
  return out;
}

/** A WGSL target calling helper `name` (a `{ code }` emit: ticket 0288). */
export function realWgslHelperTarget(name: string): ShaderImpl {
  const helpers = realWgslHelperClosure(name);
  const helperDependencies: Record<string, string[]> = {};
  for (const n of Object.keys(helpers)) {
    const deps = REAL_WGSL_HELPER_DEPENDENCIES[n];
    if (deps) helperDependencies[n] = [...deps];
  }
  return {
    codegen: (...args: string[]): CodeGenResult => ({ code: `${name}(${args.join(', ')})` }),
    helpers,
    helperDependencies,
  };
}
