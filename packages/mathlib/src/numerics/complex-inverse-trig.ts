/**
 * Complex inverse trigonometric and hyperbolic functions (ticket 1098):
 * asin, acos, atan, asinh, acosh, atanh, as f64 JS kernels on
 * `[re, im]` pairs and as f32 WGSL source. Self-contained: it imports
 * only `./complex.js`.
 *
 * Written from the formulas of W. Kahan, "Branch cuts for complex
 * elementary functions, or much ado about nothing's sign bit" (1987),
 * in "The State of the Art in Numerical Analysis" (eds. Iserles and
 * Powell, Clarendon Press), whose branch cuts and signed-zero
 * conventions C99 Annex G (ISO/IEC 9899) adopts. No code was ported or
 * consulted; `cx_log1p` and `cx_asinh` follow the forms of this repo's
 * `real_log1p` and `real_asinh` (`real-shaders.ts`).
 *
 * ## Branch cuts (principal values)
 *
 * - `asin`, `acos`, `atanh`: the real axis outside [−1, 1].
 * - `acosh`: the real axis left of 1 (Re ≥ 0, Im in [−π, π]).
 * - `asinh`, `atan`: the imaginary axis outside [−i, i].
 *
 * On a cut the sign of the zero part picks the side: asin(2 + 0i) =
 * π/2 + 1.317i, asin(2 − 0i) = π/2 − 1.317i. atanh(±1) and atan(±i)
 * are poles.
 *
 * ## Method
 *
 * Each function satisfies f(z̄) = conj f(z), with signed zeros, so each
 * is computed for Im z ≥ 0 (a −0 imaginary part counts as below the
 * axis) and conjugated back. In the upper half plane Kahan's formulas
 * are sums of non-negative products: nothing cancels, and only √,
 * asinh, atan2 and log1p round. asinh(z) = s(asin(s(z))) and
 * atan(z) = s(atanh(s(z))) with s(x + iy) = y + ix = i·conj(z): C99's
 * casinh(z) = −i casin(iz) and catan(z) = −i catanh(iz) without the
 * sign flips, so they hold with signed zeros too.
 *
 * ## Accuracy
 *
 * JS (f64), against mpmath (`complex-inverse-trig.test.ts`): ≤ 4.5e-16
 * componentwise relative error on and near the cuts, near the branch
 * points, and for |z| from 1e-300 to 1e300.
 *
 * WGSL (f32), on an f32 model with correctly rounded built-ins
 * (mathlib-extended's `test/builtin-complex.test.ts`): |Δ| / |f| ≤ 1.7e-7
 * for |z| from 1e-30 to 1e30. The helpers do not use WGSL's `asinh`,
 * which may be log(x + √(x² + 1)) and cancel near 0, nor its `log` near
 * 1 (bounded only to 2^-21 absolute): `cx_log1p` sums a series there.
 * WGSL has no reliable signed zero, so a point on a cut takes the upper
 * (or, for `asinh` and `atan`, the right) side, as JS does for +0.
 */

import { CX_ABS_WGSL, CX_SQRT_WGSL, csqrt, signbit, type Complex } from './complex.js';

/** The upper-half-plane value f(x, y), y ≥ 0, conjugated back for a y with its sign bit set. */
function conjugateSymmetric(x: number, y: number, f: (x: number, y: number) => Complex): Complex {
  if (!signbit(y)) return f(x, y);
  const [re, im] = f(x, -y);
  return [re, -im];
}

/**
 * asin z: with A = √(1 − z̄) = conj √(1 − z) and B = √(1 + z),
 * Re = atan2(x, Re(conj(A)·B)), Im = asinh(Im(A·B)).
 */
export function casin(x: number, y: number): Complex {
  return conjugateSymmetric(x, y, (x, y) => {
    const [ar, ai] = csqrt(1 - x, y);
    const [br, bi] = csqrt(1 + x, y);
    return [Math.atan2(x, ar * br + ai * bi), Math.asinh(ar * bi + ai * br)];
  });
}

/**
 * acos z: Re = 2 atan2(Re √(1 − z), Re √(1 + z)),
 * Im = asinh(Im(conj(√(1 + z)) · √(1 − z))), the sum of `casin`'s
 * imaginary part with its sign flipped.
 */
export function cacos(x: number, y: number): Complex {
  return conjugateSymmetric(x, y, (x, y) => {
    const [ar, ai] = csqrt(1 - x, y);
    const [br, bi] = csqrt(1 + x, y);
    return [2 * Math.atan2(ar, br), -Math.asinh(ar * bi + ai * br)];
  });
}

/** acosh z: with A = √(z − 1), B = √(z + 1), Re = asinh(Re(conj(A)·B)), Im = 2 atan2(Im A, Re B). */
export function cacosh(x: number, y: number): Complex {
  return conjugateSymmetric(x, y, (x, y) => {
    const [ar, ai] = csqrt(x - 1, y);
    const [br, bi] = csqrt(x + 1, y);
    return [Math.asinh(ar * br + ai * bi), 2 * Math.atan2(ai, br)];
  });
}

/** asinh z = s(asin(s(z))). */
export function casinh(x: number, y: number): Complex {
  const [re, im] = casin(y, x);
  return [im, re];
}

/** Past this, (1 − x)² + y² may overflow (at 1.3e154); 1/z instead. */
const ATANH_FAR = 2 ** 500;

/**
 * atanh z, odd and conjugate-symmetric, so computed for x, y ≥ 0 and the
 * signs put back. There Re = ¼ log1p(4x / ((1 − x)² + y²)), which loses
 * nothing near 0, and Im = ½ atan2(2y, (1 − x)(1 + x) − y²), which on
 * the cut (y = +0, x > 1) is π/2. Past 2^500 it is 1/z + iπ/2, whose
 * next term, 1/(3z³), is under 1e-300 relative.
 */
export function catanh(zx: number, zy: number): Complex {
  const x = Math.abs(zx);
  const y = Math.abs(zy);
  let re: number;
  let im: number;
  if (x > ATANH_FAR || y > ATANH_FAR) {
    if (x === Infinity || y === Infinity) {
      re = 0;
      im = Math.PI / 2;
    } else {
      // Re(1/z) = x / |z|² and Im(1/z) = −y / |z|², scaled by a power of two.
      const s = 2 ** Math.floor(Math.log2(Math.max(x, y)));
      const a = x / s;
      const b = y / s;
      const d = a * a + b * b;
      re = a / d / s;
      im = Math.PI / 2 - b / d / s;
    }
  } else {
    const d = (1 - x) * (1 - x) + y * y;
    re = 0.25 * Math.log1p((4 * x) / d);
    im = 0.5 * Math.atan2(2 * y, (1 - x) * (1 + x) - y * y);
  }
  return [signbit(zx) ? -re : re, signbit(zy) ? -im : im];
}

/** atan z = s(atanh(s(z))). */
export function catan(x: number, y: number): Complex {
  const [re, im] = catanh(y, x);
  return [im, re];
}

// ── WGSL (f32) ──────────────────────────────────────────────────────
//
// Scalar style (`.x`/`.y`, f32 built-ins, `vec2<f32>(…)`), so that the
// test can run the same source on the CPU.

/**
 * log(1 + u). Near 0 the series 2 atanh(s) = 2(s + s³/3 + … + s¹⁷/17),
 * s = u / (2 + u), |s| ≤ 0.2 (truncation under 1e-14), with no `log`;
 * elsewhere `log(1 + u)`.
 */
const CX_LOG1P_WGSL = `fn cx_log1p(u: f32) -> f32 {
  if (u > -0.25 && u < 0.5) {
    let s = u / (2.0 + u);
    let w = s * s;
    return 2.0 * s * (1.0 + w * (0.3333333333333333 + w * (0.2 + w * (0.14285714285714285 + w * (0.1111111111111111 + w * (0.09090909090909091 + w * (0.07692307692307693 + w * (0.06666666666666667 + w * 0.058823529411764705))))))));
  }
  return log(1.0 + u);
}`;

/**
 * Real asinh: sign(x) · log1p(|x| + x² / (1 + √(1 + x²))), which does
 * not cancel near 0. Past 1e9, log(2|x|), off by 1/(4x²).
 */
const CX_ASINH_WGSL = `fn cx_asinh(x: f32) -> f32 {
  let a = abs(x);
  if (a > 1.0e9) { return sign(x) * (log(a) + 0.6931471805599453); }
  return sign(x) * cx_log1p(a + a * a / (1.0 + sqrt(1.0 + a * a)));
}`;

const CASIN_WGSL = `fn casin(z: vec2<f32>) -> vec2<f32> {
  let y = abs(z.y);
  let a = cx_sqrt(vec2<f32>(1.0 - z.x, y));
  let b = cx_sqrt(vec2<f32>(1.0 + z.x, y));
  let r = a.x * b.x + a.y * b.y;
  let re = select(atan2(z.x, r), sign(z.x) * 1.5707963267948966, r == 0.0);
  let im = cx_asinh(a.x * b.y + a.y * b.x);
  return vec2<f32>(re, select(im, -im, z.y < 0.0));
}`;

const CACOS_WGSL = `fn cacos(z: vec2<f32>) -> vec2<f32> {
  let y = abs(z.y);
  let a = cx_sqrt(vec2<f32>(1.0 - z.x, y));
  let b = cx_sqrt(vec2<f32>(1.0 + z.x, y));
  let im = -cx_asinh(a.x * b.y + a.y * b.x);
  return vec2<f32>(2.0 * atan2(a.x, b.x), select(im, -im, z.y < 0.0));
}`;

const CACOSH_WGSL = `fn cacosh(z: vec2<f32>) -> vec2<f32> {
  let y = abs(z.y);
  let a = cx_sqrt(vec2<f32>(z.x - 1.0, y));
  let b = cx_sqrt(vec2<f32>(z.x + 1.0, y));
  let im = 2.0 * atan2(a.y, b.x);
  return vec2<f32>(cx_asinh(a.x * b.x + a.y * b.y), select(im, -im, z.y < 0.0));
}`;

const CASINH_WGSL = `fn casinh(z: vec2<f32>) -> vec2<f32> {
  let w = casin(vec2<f32>(z.y, z.x));
  return vec2<f32>(w.y, w.x);
}`;

/** First quadrant, signs put back; past 1e18, where (1 - x)² + y² nears f32's overflow, 1/z + i pi/2. */
const CATANH_WGSL = `fn catanh(z: vec2<f32>) -> vec2<f32> {
  let x = abs(z.x);
  let y = abs(z.y);
  let m = max(x, y);
  let d = (1.0 - x) * (1.0 - x) + y * y;
  let p = x / m;
  let q = y / m;
  let far = m > 1.0e18;
  let re = select(0.25 * cx_log1p(4.0 * x / d), p / (p * p + q * q) / m, far);
  let im = select(0.5 * atan2(2.0 * y, (1.0 - x) * (1.0 + x) - y * y), 1.5707963267948966 - q / (p * p + q * q) / m, far);
  return vec2<f32>(select(re, -re, z.x < 0.0), select(im, -im, z.y < 0.0));
}`;

const CATAN_WGSL = `fn catan(z: vec2<f32>) -> vec2<f32> {
  let w = catanh(vec2<f32>(z.y, z.x));
  return vec2<f32>(w.y, w.x);
}`;

/** Every WGSL function this module defines, by name, the shared `cx_abs` and `cx_sqrt` included. */
export const INVERSE_TRIG_WGSL: Readonly<Record<string, string>> = {
  cx_abs: CX_ABS_WGSL,
  cx_sqrt: CX_SQRT_WGSL,
  cx_log1p: CX_LOG1P_WGSL,
  cx_asinh: CX_ASINH_WGSL,
  casin: CASIN_WGSL,
  cacos: CACOS_WGSL,
  cacosh: CACOSH_WGSL,
  casinh: CASINH_WGSL,
  catanh: CATANH_WGSL,
  catan: CATAN_WGSL,
};

/** Which functions each one calls. */
export const INVERSE_TRIG_WGSL_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  cx_sqrt: ['cx_abs'],
  cx_asinh: ['cx_log1p'],
  casin: ['cx_sqrt', 'cx_asinh'],
  cacos: ['cx_sqrt', 'cx_asinh'],
  cacosh: ['cx_sqrt', 'cx_asinh'],
  casinh: ['casin'],
  catanh: ['cx_log1p'],
  catan: ['catanh'],
};
