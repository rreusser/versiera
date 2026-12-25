/*! FreeBSD msun, lib/msun/src/s_ctanh.c (ctanh), as followed by Versiera's
 * ctanh: https://github.com/freebsd/freebsd-src/blob/main/lib/msun/src/s_ctanh.c
 *
 * SPDX-License-Identifier: BSD-2-Clause
 *
 * Copyright (c) 2011 David Schultz
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice unmodified, this list of conditions, and the following
 *    disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY THE AUTHOR ``AS IS'' AND ANY EXPRESS OR
 * IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES
 * OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
 * IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY DIRECT, INDIRECT,
 * INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT
 * NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

/**
 * Complex elementary functions (ticket 0072): `exp`, `log`, `sqrt`,
 * `pow`, `sin`, `cos`, `tan`, `sinh`, `cosh`, `tanh`, `abs`, `arg`,
 * `conj`, `re`, `im`; and their inverses `asin`, `acos`, `atan`,
 * `asinh`, `acosh`, `atanh` (ticket 1098, branch cuts below).
 *
 * Each function has two implementations that must agree:
 *
 * - a JS one (`js-runtime` target, double precision), which handles
 *   signed zeros, infinities and overflow the way C99 Annex G does
 *   (`csqrt`, `clog`, `cexp`, …);
 * - a WGSL helper (`wgsl` target, f32), emitted once per shader the way
 *   `cmul`/`cdiv` are. Shaders may not preserve the sign of zero or
 *   produce infinities reliably, so the helpers follow the same formulas
 *   without the IEEE special cases.
 *
 * ## Branch cuts (principal branches)
 *
 * - `log(z)` = ln|z| + i·arg(z), with arg in (−π, π]. Cut: the negative
 *   real axis. On the cut the sign of the imaginary zero picks the side:
 *   `log(-1 + 0i) = iπ`, `log(-1 - 0i) = -iπ`. A real argument has
 *   imaginary part +0, so `log(-1) = iπ`.
 * - `sqrt(z)` has Re ≥ 0. Cut: the negative real axis, continuous from
 *   above: `sqrt(-4 + 0i) = 2i`, `sqrt(-4 - 0i) = -2i`.
 * - `pow(z, w)` = exp(w · log z), so it inherits log's cut. `pow(z, 0)`
 *   is 1 for every z; `pow(0, w)` is 0 when Re w > 0; small integer
 *   real exponents use repeated multiplication, so `pow(-2, 2)` is
 *   exactly 4.
 * - `arg(z)` = atan2(Im z, Re z), in (−π, π].
 * - `exp`, `sin`, `cos`, `tan`, `sinh`, `cosh`, `tanh`, `abs`, `conj`,
 *   `re`, `im` are entire (or meromorphic) and have no cut.
 * - `asin`, `acos`, `atanh`: cuts on the real axis outside [−1, 1];
 *   `acosh`: on the real axis left of 1; `asinh`, `atan`: on the
 *   imaginary axis outside [−i, i]. The sign of the zero part on the
 *   cut picks the side, as C99 Annex G (Kahan). Their kernels and
 *   WGSL live in `../numerics/complex-inverse-trig.ts`.
 *
 * In WGSL the sign of a zero imaginary part is not reliable, so points
 * exactly on a cut take the upper side (`log(-1) = iπ`).
 *
 * The WGSL helpers call builtin-real's `real_exp`, `real_sinh` and
 * `real_cosh` (`real-shaders.ts`, ticket 0305) instead of the built-ins:
 * a GPU's `exp(x)` may be off by |x| × 6e-8, and its `sinh` cancels near
 * 0. `carg` (and through it `clog`) sets the imaginary axis apart,
 * because Metal's `atan2(y, −0)` is −π/2 for y > 0.
 *
 * Out-of-domain values follow IEEE-754: no function throws (D10).
 *
 * ## Provenance (ticket 1230)
 *
 * `ctanh` and the WGSL `ctanh` follow FreeBSD msun's `s_ctanh.c`
 * (Kahan's formula and its |Re z| ≥ 22 branch,
 * https://github.com/freebsd/freebsd-src/blob/main/lib/msun/src/s_ctanh.c),
 * BSD-2-Clause. Its notice is the `/*!` block at the top of this file,
 * which the build keeps (ticket 1231).
 *
 * The rest (`csqrt`'s sign-aware form, `clog`'s log1p near |z| = 1,
 * the C99 Annex G special values) is written from the published
 * formulas (Kahan, "Branch cuts for complex elementary functions", 1987;
 * ISO C99 Annex G).
 */

import { REAL_WGSL_HELPERS, REAL_WGSL_HELPER_DEPENDENCIES } from './real-shaders.js';
import {
  RECIPROCAL_COMPLEX_WGSL,
  RECIPROCAL_COMPLEX_WGSL_DEPENDENCIES,
} from './reciprocal-shaders.js';
import * as inverse from './numerics/complex-inverse-trig.js';

export interface ComplexValue {
  re: number;
  im: number;
}

function c(re: number, im: number): ComplexValue {
  return { re, im };
}

/** `true` for −0 and negative numbers. */
function signbit(x: number): boolean {
  return x < 0 || Object.is(x, -0);
}

function copysign(mag: number, sign: number): number {
  return signbit(sign) ? -Math.abs(mag) : Math.abs(mag);
}

const LN2 = Math.LN2;
/** Above this, |re| + |z| or |z|² may overflow; scale first. */
const LARGE = 2 ** 1000;

// ── Parts ───────────────────────────────────────────────────────────

export function cre(z: ComplexValue): number {
  return z.re;
}

export function cim(z: ComplexValue): number {
  return z.im;
}

export function cconj(z: ComplexValue): ComplexValue {
  return c(z.re, -z.im);
}

/**
 * The smallest `x² + y²` for which `modulus` takes `√(x² + y²)` (ticket
 * 0999): 2^-1000. Above it the larger square is a normal double, so the
 * sum is as accurate as for any other magnitude; below it a square may
 * be subnormal, and `Math.hypot` scales instead.
 */
export const MODULUS_FAST_MIN = 2 ** -1000;

/**
 * `√(x² + y²)` without overflow or underflow (ticket 0999). Where
 * `x² + y²` is at least `MODULUS_FAST_MIN` and finite, `Math.sqrt` of it:
 * within about one unit in the last place of `Math.hypot`, and several
 * times faster in V8. Otherwise (a part above about 1e154 or both below
 * about 1e-150, an infinity, `NaN`) `Math.hypot`, which never overflows
 * or underflows and is `∞` when a part is, even beside `NaN`.
 * `compiler/stage-js-complex.ts` writes the same formula inline.
 */
export function modulus(x: number, y: number): number {
  const s = x * x + y * y;
  return s >= MODULUS_FAST_MIN && s < Infinity ? Math.sqrt(s) : Math.hypot(x, y);
}

/** |z|, without overflow or underflow (`modulus`). */
export function cabs(z: ComplexValue): number {
  return modulus(z.re, z.im);
}

/** Principal argument in (−π, π]; the sign of a zero Im z picks ±π. */
export function carg(z: ComplexValue): number {
  return Math.atan2(z.im, z.re);
}

// ── Arithmetic needed by pow ───────────────────────────────────────

function cmul(a: ComplexValue, b: ComplexValue): ComplexValue {
  return c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}

/**
 * `1 / a`, finite wherever the result is (ticket 2594): `ā / |a|²` where
 * `|a|²` is in range (as `modulus` has it), else `ā` divided by `|a|`
 * twice. Division by zero gives `NaN` parts, as the formula does.
 * `integerPower` in `compiler/stage-codegen.ts` writes the same inline.
 */
export function cinv(a: ComplexValue): ComplexValue {
  const d = a.re * a.re + a.im * a.im;
  if (d >= MODULUS_FAST_MIN && d < Infinity) return c(a.re / d, -a.im / d);
  const h = Math.hypot(a.re, a.im);
  return c(a.re / h / h, -a.im / h / h);
}

// ── exp / log / sqrt / pow ──────────────────────────────────────────

/** e^z = e^x (cos y + i sin y). No branch cut. */
export function cexp(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  // exp(x + 0i) is real; avoids inf · 0 = NaN for x = +inf.
  if (y === 0) return c(Math.exp(x), y);
  if (x > 709) {
    // e^x overflows before e^x · cos y does; split it in halves.
    const h = Math.exp(x / 2);
    return c(h * Math.cos(y) * h, h * Math.sin(y) * h);
  }
  const ex = Math.exp(x);
  return c(ex * Math.cos(y), ex * Math.sin(y));
}

/**
 * Principal natural log: ln|z| + i·arg(z). Branch cut on the negative
 * real axis; arg in (−π, π]. log(0) = −∞ (+ i·arg).
 */
export function clog(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const big = Math.max(ax, ay);
  const small = Math.min(ax, ay);
  let lnAbs: number;
  if (big > LARGE) {
    // |z| would overflow: ln|z| = ln|z/4| + 2 ln 2.
    lnAbs = Math.log(Math.hypot(x / 4, y / 4)) + 2 * LN2;
  } else if (big > 0.5 && big < 2) {
    // Near |z| = 1, ln(hypot) loses relative accuracy:
    // ln|z| = ½ log1p((big − 1)(big + 1) + small²).
    lnAbs = 0.5 * Math.log1p((big - 1) * (big + 1) + small * small);
  } else {
    lnAbs = Math.log(Math.hypot(x, y));
  }
  return c(lnAbs, Math.atan2(y, x));
}

/**
 * Principal square root, Re ≥ 0. Branch cut on the negative real axis,
 * where the sign of the zero imaginary part picks ±i (C99 `csqrt`).
 * Uses Kahan's sign-aware form: compute t = √((|x| + |z|)/2) and divide
 * into the other part, so neither part cancels.
 */
export function csqrt(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (y === Infinity || y === -Infinity) return c(Infinity, y);
  if (x === 0 && y === 0) return c(0, y);
  const big = Math.max(Math.abs(x), Math.abs(y));
  if (big > LARGE && big < Infinity) {
    // |x| + |z| would overflow: √z = 2 √(z/4). (x = ±∞ needs no
    // scaling: the formula below gives C99's ∞ + 0i and 0 ± i∞.)
    const r = csqrt(c(x / 4, y / 4));
    return c(2 * r.re, 2 * r.im);
  }
  const t = Math.sqrt((Math.abs(x) + Math.hypot(x, y)) / 2);
  if (x >= 0) return c(t, y / (2 * t));
  return c(Math.abs(y) / (2 * t), copysign(t, y));
}

/**
 * Principal power z^w = exp(w · log z); inherits log's branch cut.
 * Special cases: z^0 = 1; 0^w = 0 for Re w > 0 and ∞ for real w < 0;
 * a small integer real w uses repeated multiplication (exact for
 * negative real z).
 */
export function cpow(z: ComplexValue, w: ComplexValue): ComplexValue {
  if (w.re === 0 && w.im === 0) return c(1, 0);
  if (z.re === 0 && z.im === 0) {
    if (w.re > 0) return c(0, 0);
    if (w.im === 0 && w.re < 0) return c(Infinity, 0);
    return c(NaN, NaN);
  }
  if (w.im === 0 && Number.isInteger(w.re) && Math.abs(w.re) <= 64) {
    let n = Math.abs(w.re);
    let base = z;
    let acc = c(1, 0);
    while (n > 0) {
      if (n & 1) acc = cmul(acc, base);
      n >>= 1;
      if (n > 0) base = cmul(base, base);
    }
    return w.re < 0 ? cinv(acc) : acc;
  }
  return cexp(cmul(w, clog(z)));
}

// ── Hyperbolic ──────────────────────────────────────────────────────

/** sinh(x + iy) = sinh x cos y + i cosh x sin y. No branch cut. */
export function csinh(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (y === 0) return c(Math.sinh(x), y);
  if (x === 0) return c(x, Math.sin(y));
  return c(Math.sinh(x) * Math.cos(y), Math.cosh(x) * Math.sin(y));
}

/** cosh(x + iy) = cosh x cos y + i sinh x sin y. No branch cut. */
export function ccosh(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  // Im = sinh x · sin y, with its sign kept and no ∞ · 0 for x = ±∞.
  if (y === 0) return c(Math.cosh(x), Math.sign(x) * y);
  if (x === 0) return c(Math.cos(y), x * Math.sin(y));
  return c(Math.cosh(x) * Math.cos(y), Math.sinh(x) * Math.sin(y));
}

/**
 * tanh(z) by Kahan's formula (as in FreeBSD `ctanh`), which stays finite
 * where sinh/cosh overflow: for |x| ≥ 22, tanh z = ±1 to double
 * precision. Poles at z = i(π/2 + kπ).
 */
export function ctanh(z: ComplexValue): ComplexValue {
  const { re: x, im: y } = z;
  if (y === 0) return c(Math.tanh(x), y);
  if (Math.abs(x) >= 22) {
    const emx = Math.exp(-Math.abs(x));
    return c(copysign(1, x), 4 * Math.sin(y) * Math.cos(y) * emx * emx);
  }
  const t = Math.tan(y);
  const beta = 1 + t * t;
  const s = Math.sinh(x);
  const rho = Math.sqrt(1 + s * s);
  const denom = 1 + beta * s * s;
  return c((beta * rho * s) / denom, t / denom);
}

// ── Trigonometric, through the hyperbolic forms ─────────────────────

/** sin z = −i sinh(iz). No branch cut. */
export function csin(z: ComplexValue): ComplexValue {
  const h = csinh(c(-z.im, z.re));
  return c(h.im, -h.re);
}

/** cos z = cosh(iz). No branch cut. */
export function ccos(z: ComplexValue): ComplexValue {
  return ccosh(c(-z.im, z.re));
}

/** tan z = −i tanh(iz). Poles at π/2 + kπ. */
export function ctan(z: ComplexValue): ComplexValue {
  const h = ctanh(c(-z.im, z.re));
  return c(h.im, -h.re);
}

// ── Inverse trigonometric and hyperbolic (ticket 1098) ──────────────
//
// The kernels live in `numerics/complex-inverse-trig.ts` (Kahan's
// formulas, on `[re, im]` pairs, with their WGSL); these adapt them.

const lift =
  (f: (x: number, y: number) => [number, number]) =>
  (z: ComplexValue): ComplexValue => {
    const [re, im] = f(z.re, z.im);
    return c(re, im);
  };

export const casin = lift(inverse.casin);
export const cacos = lift(inverse.cacos);
export const catan = lift(inverse.catan);
export const casinh = lift(inverse.casinh);
export const cacosh = lift(inverse.cacosh);
export const catanh = lift(inverse.catanh);

// ── WGSL helpers ────────────────────────────────────────────────────
//
// They call `real_exp`, `real_sinh` and `real_cosh` from
// `real-shaders.ts`; `wgslHelperClosure` declares those too.
//
// Written in scalar form — `.x`/`.y` component access, f32 builtins and
// `vec2<f32>(…)` constructors, no vector arithmetic — so that the parity
// test can run the same source on the CPU (complex-functions.test.ts).
// Each comment names the helper's branch cut.

/** Overflow-safe |z| (WGSL `length` squares its components). */
const CABS_WGSL = `fn cabs(z: vec2<f32>) -> f32 {
  let m = max(abs(z.x), abs(z.y));
  if (m == 0.0) { return 0.0; }
  let a = z.x / m;
  let b = z.y / m;
  return m * sqrt(a * a + b * b);
}`;

/**
 * Principal argument in (-pi, pi]; cut on the negative real axis. On the
 * imaginary axis ±pi/2 (0 at 0) without `atan2`: Metal's
 * `atan2(y, -0.0)` is -pi/2 for y > 0 (ticket 0305). On the real axis 0
 * or pi without it: WGSL does not keep the sign of a zero, and
 * SwiftShader's `atan2(-0.0, 1.0)` is pi (ticket 2585).
 */
const CARG_WGSL = `fn carg(z: vec2<f32>) -> f32 {
  if (z.x == 0.0) {
    return select(select(0.0, -1.5707963267948966, z.y < 0.0), 1.5707963267948966, z.y > 0.0);
  }
  if (z.y == 0.0) { return select(0.0, 3.141592653589793, z.x < 0.0); }
  return atan2(z.y, z.x);
}`;

/** e^z. No branch cut. */
const CEXP_WGSL = `fn cexp(z: vec2<f32>) -> vec2<f32> {
  let ex = real_exp(z.x);
  return vec2<f32>(ex * cos(z.y), ex * sin(z.y));
}`;

/** Principal log: ln|z| + i arg z; cut on the negative real axis. */
const CLOG_WGSL = `fn clog(z: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(log(cabs(z)), carg(z));
}`;

/**
 * Principal sqrt, Re >= 0; cut on the negative real axis (the upper
 * side, +i, on the axis itself). Kahan's sign-aware form.
 */
const CSQRT_WGSL = `fn csqrt(z: vec2<f32>) -> vec2<f32> {
  if (z.x == 0.0 && z.y == 0.0) { return vec2<f32>(0.0, 0.0); }
  let t = sqrt(0.5 * abs(z.x) + 0.5 * cabs(z));
  if (z.x >= 0.0) { return vec2<f32>(t, z.y / (2.0 * t)); }
  return vec2<f32>(abs(z.y) / (2.0 * t), select(t, -t, z.y < 0.0));
}`;

/**
 * z^w = exp(w log z); inherits log's cut on the negative real axis.
 * At z = 0 it agrees with the JS `cpow` (ticket 0496): 0 for Re w > 0,
 * ∞ for a negative real w and NaN otherwise. WGSL has neither, so both
 * are the not-drawn marker (f32 max), which the realness test rejects.
 */
const CPOW_WGSL = `fn cpow(z: vec2<f32>, w: vec2<f32>) -> vec2<f32> {
  if (w.x == 0.0 && w.y == 0.0) { return vec2<f32>(1.0, 0.0); }
  if (z.x == 0.0 && z.y == 0.0) {
    if (w.x > 0.0) { return vec2<f32>(0.0, 0.0); }
    if (w.y == 0.0) { return vec2<f32>(3.4028234e38, 0.0); }
    return vec2<f32>(3.4028234e38, 3.4028234e38);
  }
  return cexp(cmul(w, clog(z)));
}`;

/** sinh z. No branch cut. */
const CSINH_WGSL = `fn csinh(z: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(real_sinh(z.x) * cos(z.y), real_cosh(z.x) * sin(z.y));
}`;

/** cosh z. No branch cut. */
const CCOSH_WGSL = `fn ccosh(z: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(real_cosh(z.x) * cos(z.y), real_sinh(z.x) * sin(z.y));
}`;

/** tanh z, Kahan's form (finite for large |Re z|). Poles at i(pi/2 + k pi). */
const CTANH_WGSL = `fn ctanh(z: vec2<f32>) -> vec2<f32> {
  if (abs(z.x) >= 9.0) {
    let emx = real_exp(-abs(z.x));
    return vec2<f32>(sign(z.x), 4.0 * sin(z.y) * cos(z.y) * emx * emx);
  }
  let t = tan(z.y);
  let beta = 1.0 + t * t;
  let s = real_sinh(z.x);
  let rho = sqrt(1.0 + s * s);
  let denom = 1.0 + beta * s * s;
  return vec2<f32>(beta * rho * s / denom, t / denom);
}`;

/** sin z = -i sinh(iz). No branch cut. */
const CSIN_WGSL = `fn csin(z: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(sin(z.x) * real_cosh(z.y), cos(z.x) * real_sinh(z.y));
}`;

/** cos z = cosh(iz). No branch cut. */
const CCOS_WGSL = `fn ccos(z: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(cos(z.x) * real_cosh(z.y), -sin(z.x) * real_sinh(z.y));
}`;

/** tan z = -i tanh(iz). Poles at pi/2 + k pi. */
const CTAN_WGSL = `fn ctan(z: vec2<f32>) -> vec2<f32> {
  let h = ctanh(vec2<f32>(-z.y, z.x));
  return vec2<f32>(h.y, -h.x);
}`;

/** Same body as builtin-complex's `cmul`; needed by `cpow`. */
export const CMUL_WGSL =
  'fn cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n' +
  '  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);\n' +
  '}';

/** Every WGSL helper source, by name. */
export const COMPLEX_WGSL_HELPERS: Readonly<Record<string, string>> = {
  cmul: CMUL_WGSL,
  cabs: CABS_WGSL,
  carg: CARG_WGSL,
  cexp: CEXP_WGSL,
  clog: CLOG_WGSL,
  csqrt: CSQRT_WGSL,
  cpow: CPOW_WGSL,
  csinh: CSINH_WGSL,
  ccosh: CCOSH_WGSL,
  ctanh: CTANH_WGSL,
  csin: CSIN_WGSL,
  ccos: CCOS_WGSL,
  ctan: CTAN_WGSL,
};

/** Which helpers each helper calls (builtin-real's `real_*` included). */
export const COMPLEX_WGSL_HELPER_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  cexp: ['real_exp'],
  clog: ['cabs', 'carg'],
  csqrt: ['cabs'],
  cpow: ['cexp', 'clog', 'cmul'],
  csinh: ['real_sinh', 'real_cosh'],
  ccosh: ['real_cosh', 'real_sinh'],
  ctanh: ['real_exp', 'real_sinh'],
  csin: ['real_cosh', 'real_sinh'],
  ccos: ['real_cosh', 'real_sinh'],
  ctan: ['ctanh'],
};

/** This module's helpers and the `real_*` ones they call, by name. */
const ALL_WGSL_HELPERS: Readonly<Record<string, string>> = {
  ...REAL_WGSL_HELPERS,
  ...COMPLEX_WGSL_HELPERS,
  ...inverse.INVERSE_TRIG_WGSL,
  ...RECIPROCAL_COMPLEX_WGSL,
};
const ALL_WGSL_HELPER_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  ...REAL_WGSL_HELPER_DEPENDENCIES,
  ...COMPLEX_WGSL_HELPER_DEPENDENCIES,
  ...inverse.INVERSE_TRIG_WGSL_DEPENDENCIES,
  ...RECIPROCAL_COMPLEX_WGSL_DEPENDENCIES,
};

/**
 * The helper `name` plus everything it transitively calls, dependencies
 * first — the `helpers` map a signature declares, so that codegen
 * (which collects only a signature's own map) gets them all.
 */
export function wgslHelperClosure(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (n: string): void => {
    if (n in out) return;
    for (const dep of ALL_WGSL_HELPER_DEPENDENCIES[n] ?? []) visit(dep);
    out[n] = ALL_WGSL_HELPERS[n];
  };
  visit(name);
  return out;
}

/** `helperDependencies` restricted to the helpers in `helpers`. */
export function wgslHelperDependencies(helpers: Record<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const n of Object.keys(helpers)) {
    const deps = ALL_WGSL_HELPER_DEPENDENCIES[n];
    if (deps) out[n] = [...deps];
  }
  return out;
}
