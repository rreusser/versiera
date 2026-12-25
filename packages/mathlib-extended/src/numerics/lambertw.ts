/*! mpmath 1.4.1, mpmath/functions/functions.py (_lambertw_approx_hybrid,
 * ported as Versiera's complexGuess and lambertw_cguess):
 * https://github.com/mpmath/mpmath (license text from LICENSE, checked 2026-12-13)
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Copyright (c) 2005-2026 Fredrik Johansson and mpmath contributors
 *
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 *   a. Redistributions of source code must retain the above copyright notice,
 *      this list of conditions and the following disclaimer.
 *   b. Redistributions in binary form must reproduce the above copyright
 *      notice, this list of conditions and the following disclaimer in the
 *      documentation and/or other materials provided with the distribution.
 *   c. Neither the name of the copyright holder nor the names of its
 *      contributors may be used to endorse or promote products derived
 *      from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE FOR
 * ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
 * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
 * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
 * LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
 * OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH
 * DAMAGE.
 */

/**
 * The Lambert W function: the solutions w of w e^w = z.
 *
 * Two branches. W₀, the principal branch, is real on [−1/e, ∞) and has
 * its cut on (−∞, −1/e]. W₋₁ is real on [−1/e, 0), tends to −∞ at 0, and
 * has its cut on (−∞, 0). The two meet at the branch point z = −1/e,
 * where W = −1. On a cut the value is the one approached from above
 * (Im z → 0⁺), the convention of Corless et al. (1996), mpmath and SciPy;
 * an imaginary part of −0 counts as +0.
 *
 * Each branch is written four times from one algorithm: a real kernel and
 * a complex kernel, each in JavaScript (f64, the reference) and in WGSL
 * (f32, for the GPU). The real kernels are the cheap path for a real
 * argument; they return NaN where W is not real.
 *
 * This file stands alone: it imports nothing, and its WGSL is plain text
 * with its own helpers (all prefixed `lambertw_`). It can be lifted out
 * as it is.
 *
 * ## The algorithm
 *
 * 1. **Near the branch point**, W is a series in p = √(2(ez + 1)):
 *    W = −1 + p − p²/3 + 11p³/72 − … (Corless et al. 1996, eq. 4.22), with
 *    −p in place of p for W₋₁ on the upper side. ez + 1 cancels there, so
 *    it is computed as e((z + hi) + lo) with 1/e = hi + lo split exactly,
 *    and z + hi is exact (Sterbenz). Within |p| < 0.05 (f64; 0.2 in f32)
 *    the series is the answer, since iterating on w e^w − z would only
 *    amplify its rounding by 1/|1 + w|.
 * 2. **Elsewhere**, a starting guess (below) and then iteration:
 *    - real: Fritsch's iteration (Fritsch, Shafer and Crowley 1973), on
 *      f(w) = ln w + w − ln x, which converges at fourth order and works
 *      on logarithms, so neither e^w nor w e^w can overflow;
 *    - complex: Halley's iteration on g(w) = w − z e^(−w), which is
 *      (w e^w − z) e^(−w): its terms are the size of w, so nothing
 *      overflows for large |z|, in f64 or f32.
 *    Real W₀ near 0 is its Taylor series z − z² + 3z³/2 − …, so that w
 *    never divides by itself.
 *
 * Starting guesses. Real: for x < −0.25, the first five terms of the
 * branch-point series; for W₀ elsewhere Winitzki's
 * ln(1+x)(1 − ln(1 + ln(1+x)) / (2 + ln(1+x))); for W₋₁ elsewhere the
 * asymptotic L₁ − L₂ + L₂/L₁ + L₂(L₂ − 2)/(2L₁²), L₁ = ln(−x),
 * L₂ = ln(−L₁). Complex: mpmath's `_lambertw_approx_hybrid`, ported
 * below with its license: piecewise linear guesses near the origin and
 * the branch point, and the asymptotic series
 * L₁ = ln z + 2πik, L₂ = ln L₁ elsewhere, chosen so that Halley's
 * iteration lands on branch k.
 *
 * ## Accuracy (measured by `lambertw.test.ts` and `test/lambertw-wgsl.test.ts`)
 *
 * The JS kernels agree with mpmath (40 digits) to a few units in the last
 * place; the bounds are in the tests and ticket 1104. The WGSL kernels,
 * run in an f32 model with correctly rounded built-ins, agree with the JS
 * to about 1e-6 relative; real GPUs' `exp`, `log`, `sin`, `cos` are only
 * bounded by WGSL, so a device can do somewhat worse. Near the branch
 * point W is a square root of z + 1/e, and an f32 input is itself only
 * that accurate: z rounded by 2^-24 moves W by up to √(2e · 2^-24 |z|).
 *
 * Out of the real domain the real WGSL kernels take `sqrt` or `log` of a
 * negative number, which WGSL leaves indeterminate (most GPUs give NaN),
 * as builtin-real's `sqrt(-1)` does.
 *
 * ## License of the ported guess
 *
 * `complexGuess` and `lambertw_cguess` are a port of
 * `_lambertw_approx_hybrid` from mpmath 1.4.1
 * (mpmath/functions/functions.py), under mpmath's BSD-3-Clause license,
 * whose notice is the `/*!` block at the top of this file (ticket 1231).
 *
 * Everything else here is written for this file from the references:
 * R. M. Corless, G. H. Gonnet, D. E. G. Hare, D. J. Jeffrey and D. E. Knuth,
 * "On the Lambert W function", Adv. Comput. Math. 5 (1996) 329–359;
 * F. N. Fritsch, R. E. Shafer and W. P. Crowley, "Algorithm 443: Solution
 * of the transcendental equation w e^w = x", Comm. ACM 16 (1973) 123–124;
 * S. Winitzki, "Uniform approximations for transcendental functions",
 * ICCSA 2003, LNCS 2667, 780–789.
 */

/** A complex number as `[re, im]`. */
export type Complex = [number, number];

/** The branches implemented: 0 (principal) and −1. */
export type Branch = 0 | -1;

// ── Constants shared by every implementation ───────────────────────

/** 1/e = EINV_HI + EINV_LO; EINV_HI is the f64 nearest 1/e, just above it. */
export const EINV_HI = 0.36787944117144233;
const EINV_LO = -1.2428753672788363e-17;
/** The same split with an f32 head, for the WGSL. */
const EINV_HI_F32 = Math.fround(EINV_HI);
const EINV_LO_F32 = Math.fround(EINV_HI - EINV_HI_F32 + EINV_LO);
const TWO_E = 5.43656365691809;
const TWO_PI = 6.283185307179586;

/**
 * W₀ = Σ μ_l p^l about the branch point, p = √(2(ez + 1)) (Corless et al.
 * 1996, eq. 4.22 and its recurrence): −1, 1, −1/3, 11/72, −43/540, ….
 */
const BRANCH_SERIES = [
  -1,
  1,
  -1 / 3,
  11 / 72,
  -43 / 540,
  769 / 17280,
  -221 / 8505,
  680863 / 43545600,
  -1963 / 204120,
  226287557 / 37623398400,
  -5776369 / 1515591000,
  169709463197 / 69528040243200,
  -1118511313 / 709296588000,
];

/** W₀ = Σ (−n)^(n−1)/n! x^n about 0, n = 1 … 7. */
const ORIGIN_SERIES = [1, -1, 3 / 2, -8 / 3, 125 / 24, -54 / 5, 16807 / 720];

/** Where the branch-point series is the answer (|p| below this). */
const SERIES_P_F64 = 0.05;
const SERIES_P_F32 = 0.2;
/** Terms of the branch-point series used there. */
const SERIES_TERMS_F64 = 13;
const SERIES_TERMS_F32 = 10;
/** Where real W₀ is its Taylor series at 0 (|x| below this). */
const ORIGIN_X_F64 = 1e-3;
const ORIGIN_X_F32 = 0.03;
/** Below this x, the real guess is the branch-point series. */
const REAL_SERIES_SWITCH = -0.25;
/** Terms of the branch-point series used as a guess. */
const GUESS_TERMS = 5;
/** Iteration limits: the CPU stops on convergence; the GPU runs at most this many. */
const MAX_STEPS_F64 = 40;
const REAL_STEPS_F32 = 2;
const COMPLEX_STEPS_F32 = 8;

// ── JS (f64): real ──────────────────────────────────────────────────

function horner(coeffs: readonly number[], n: number, p: number): number {
  let s = coeffs[n - 1];
  for (let i = n - 2; i >= 0; i--) s = s * p + coeffs[i];
  return s;
}

/** p = √(2(ex + 1)), from the split 1/e; 0 at (and just below) −1/e in f64. */
function branchP(x: number): number {
  const t = x + EINV_HI + EINV_LO;
  return Math.sqrt(TWO_E * Math.max(t, 0));
}

/** One step of Fritsch's iteration for w e^w = x (x/w > 0). */
function fritschStep(x: number, w: number): number {
  const z = Math.log(x / w) - w;
  const w1 = 1 + w;
  const q = 2 * w1 * (w1 + (2 / 3) * z);
  return w * (1 + (z / w1) * ((q - z) / (q - 2 * z)));
}

function fritsch(x: number, w: number): number {
  for (let i = 0; i < MAX_STEPS_F64; i++) {
    const next = fritschStep(x, w);
    if (Math.abs(next - w) <= 4e-16 * Math.abs(next) || !Number.isFinite(next)) return next;
    w = next;
  }
  return w;
}

/**
 * W₀(x) for real x: real on [−1/e, ∞), NaN below. The f64 nearest −1/e
 * lies a little below it and gives −1.
 */
export function lambertW0(x: number): number {
  if (!(x >= -EINV_HI)) return NaN;
  if (x === Infinity) return Infinity;
  if (Math.abs(x) < ORIGIN_X_F64) return x * horner(ORIGIN_SERIES, ORIGIN_SERIES.length, x);
  const p = branchP(x);
  if (p < SERIES_P_F64) return horner(BRANCH_SERIES, SERIES_TERMS_F64, p);
  let w: number;
  if (x < REAL_SERIES_SWITCH) {
    w = horner(BRANCH_SERIES, GUESS_TERMS, p);
  } else {
    const l = Math.log1p(x);
    w = l * (1 - Math.log1p(l) / (2 + l));
  }
  return fritsch(x, w);
}

/**
 * W₋₁(x) for real x: real on [−1/e, 0), −∞ at 0, NaN elsewhere (where it
 * is not real).
 */
export function lambertWm1(x: number): number {
  if (x === 0) return -Infinity;
  if (!(x >= -EINV_HI) || x > 0) return NaN;
  const p = branchP(x);
  if (p < SERIES_P_F64) return horner(BRANCH_SERIES, SERIES_TERMS_F64, -p);
  let w: number;
  if (x < REAL_SERIES_SWITCH) {
    w = horner(BRANCH_SERIES, GUESS_TERMS, -p);
  } else {
    const l1 = Math.log(-x);
    const l2 = Math.log(-l1);
    w = l1 - l2 + l2 / l1 + (l2 * (l2 - 2)) / (2 * l1 * l1);
  }
  return fritsch(x, w);
}

// ── JS (f64): complex ───────────────────────────────────────────────

function add(a: Complex, b: Complex): Complex {
  return [a[0] + b[0], a[1] + b[1]];
}

function sub(a: Complex, b: Complex): Complex {
  return [a[0] - b[0], a[1] - b[1]];
}

function mul(a: Complex, b: Complex): Complex {
  return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
}

function scale(a: Complex, s: number): Complex {
  return [a[0] * s, a[1] * s];
}

/** a / b, scaled so that |b|² cannot overflow. */
function div(a: Complex, b: Complex): Complex {
  const s = Math.max(Math.abs(b[0]), Math.abs(b[1]));
  const br = b[0] / s;
  const bi = b[1] / s;
  const d = (br * br + bi * bi) * s;
  return [(a[0] * br + a[1] * bi) / d, (a[1] * br - a[0] * bi) / d];
}

/** Principal ln z; an imaginary part of −0 counts as +0, so ln(−1) = iπ. */
function log(z: Complex): Complex {
  return [Math.log(Math.hypot(z[0], z[1])), Math.atan2(z[1] + 0, z[0])];
}

/** Principal √z; on the negative real axis (±0 imaginary) the upper root. */
function sqrt(z: Complex): Complex {
  const [a, b] = z;
  const m = Math.hypot(a, b);
  if (m === 0) return [0, 0];
  const s = Math.sqrt((m + Math.abs(a)) / 2);
  if (a >= 0) return [s, b / (2 * s)];
  return [Math.abs(b) / (2 * s), b < 0 ? -s : s];
}

function hornerC(coeffs: readonly number[], n: number, p: Complex): Complex {
  let s: Complex = [coeffs[n - 1], 0];
  for (let i = n - 2; i >= 0; i--) s = add(mul(s, p), [coeffs[i], 0]);
  return s;
}

/** L₁ − L₂ + L₂/L₁ + L₂(L₂ − 2)/(2L₁²). */
function asymptotic(l1: Complex, l2: Complex): Complex {
  const t = div(mul(l2, [l2[0] - 2, l2[1]]), scale(mul(l1, l1), 2));
  return add(add(sub(l1, l2), div(l2, l1)), t);
}

const R_BRANCH = -0.367879441171442;

/**
 * A starting point for Halley's iteration from which it converges to
 * W_k(z): mpmath's `_lambertw_approx_hybrid` (license in the header).
 * `y` is Im z with −0 already made +0.
 */
function complexGuess(x: number, y: number, k: Branch): Complex {
  const z: Complex = [x, y];
  if (k === 0) {
    if (y > -4 && y < 4 && x > -1 && x < 2.5) {
      if (y !== 0) {
        if (y > 1) return add([0.876, 0.645], mul([0.118, -0.174], sub(z, [0.75, 2.5])));
        if (y > 0.25) return add([0.505, 0.204], mul([0.375, -0.132], sub(z, [0.75, 0.5])));
        if (y < -1) return add([0.876, -0.645], mul([0.118, 0.174], sub(z, [0.75, -2.5])));
        if (y < -0.25) return add([0.505, -0.204], mul([0.375, 0.132], sub(z, [0.75, -0.5])));
      }
      if (x < -0.5) {
        return y >= 0
          ? add([-0.318, 1.34], mul([-0.697, -0.593], [x + 1, y]))
          : add([-0.318, -1.34], mul([-0.697, 0.593], [x + 1, y]));
      }
      if (x < -0.2) {
        const d: Complex = [x - R_BRANCH, y];
        return add(add([-1, 0], scale(sqrt(d), 2.33164398159712)), scale(d, -1.81218788563936));
      }
      if (x < 0.5) return z;
      return [0.2 + 0.3 * x, 0.3 * y];
    }
    const l1 = log(z);
    return asymptotic(l1, log(l1));
  }
  if (y >= 0 && y < 0.1 && x > -0.6 && x < -0.2) {
    const d: Complex = [x - R_BRANCH, y];
    return add(add([-1, 0], scale(sqrt(d), -2.33164398159712)), scale(d, -1.81218788563936));
  }
  if (y === 0 && x >= -0.2 && x < 0) {
    const l1 = Math.log(-x);
    return [l1 - Math.log(-l1), 0];
  }
  const lz = log(z);
  const l1: Complex = [lz[0], lz[1] - TWO_PI];
  return asymptotic(l1, log(l1));
}

/**
 * W_k(z) for complex z, k = 0 or −1, as `[re, im]`. W₀(0) = 0 and
 * W₋₁(0) = −∞.
 */
export function lambertWComplex(re: number, im: number, k: Branch): Complex {
  if (Number.isNaN(re) || Number.isNaN(im)) return [NaN, NaN];
  if (re === 0 && im === 0) return k === 0 ? [0, 0] : [-Infinity, 0];
  const y = im + 0;
  if (k === 0 || y >= 0) {
    const p = sqrt(scale([re + EINV_HI + EINV_LO, y], TWO_E));
    if (Math.hypot(p[0], p[1]) < SERIES_P_F64) {
      return hornerC(BRANCH_SERIES, SERIES_TERMS_F64, k === 0 ? p : scale(p, -1));
    }
  }
  const z: Complex = [re, y];
  let w = complexGuess(re, y, k);
  for (let i = 0; i < MAX_STEPS_F64; i++) {
    // g = w − z e^(−w); Halley: w −= g / ((w + 1) − (w + 2) g / (2(w + 1))).
    const e = Math.exp(-w[0]);
    const zew = mul(z, [e * Math.cos(w[1]), -e * Math.sin(w[1])]);
    const g = sub(w, zew);
    const w1: Complex = [w[0] + 1, w[1]];
    const den = sub(w1, div(mul([w[0] + 2, w[1]], g), scale(w1, 2)));
    const d = div(g, den);
    w = sub(w, d);
    const size = Math.hypot(w[0], w[1]);
    if (!(Math.hypot(d[0], d[1]) > 4e-16 * size)) break;
  }
  return w;
}

// ── WGSL (f32) ──────────────────────────────────────────────────────

/** A WGSL helper function: its name, its text, and the helpers it calls. */
export interface WgslHelper {
  name: string;
  wgsl: string;
  deps: WgslHelper[];
}

/** A WGSL f32 literal: always with a decimal point or exponent. */
function lit(v: number): string {
  const s = String(v);
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

/** `s * p + c` Horner steps, highest term first, for `n` coefficients. */
function hornerWgsl(n: number, p: string, complex: boolean): string[] {
  const lines = [
    `  var s = ${complex ? `vec2<f32>(${lit(BRANCH_SERIES[n - 1])}, 0.0)` : lit(BRANCH_SERIES[n - 1])};`,
  ];
  for (let i = n - 2; i >= 0; i--) {
    lines.push(
      complex
        ? `  s = lambertw_cmul(s, ${p}) + vec2<f32>(${lit(BRANCH_SERIES[i])}, 0.0);`
        : `  s = s * ${p} + ${lit(BRANCH_SERIES[i])};`
    );
  }
  lines.push('  return s;');
  return lines;
}

/** p = √(2(ex + 1)) in f32, from the split 1/e; negative under the root below −1/e. */
const BRANCH_T_WGSL = `(x + ${lit(EINV_HI_F32)}) + ${lit(EINV_LO_F32)}`;

const SERIES_R: WgslHelper = {
  name: 'lambertw_series',
  deps: [],
  wgsl: [
    'fn lambertw_series(p: f32) -> f32 {',
    ...hornerWgsl(SERIES_TERMS_F32, 'p', false),
    '}',
  ].join('\n'),
};

const GUESS_SERIES_R: WgslHelper = {
  name: 'lambertw_series5',
  deps: [],
  wgsl: ['fn lambertw_series5(p: f32) -> f32 {', ...hornerWgsl(GUESS_TERMS, 'p', false), '}'].join(
    '\n'
  ),
};

const FRITSCH: WgslHelper = {
  name: 'lambertw_fritsch',
  deps: [],
  wgsl: `fn lambertw_fritsch(x: f32, w: f32) -> f32 {
  let z = log(x / w) - w;
  let w1 = 1.0 + w;
  let q = 2.0 * w1 * (w1 + ${lit(2 / 3)} * z);
  return w * (1.0 + (z / w1) * ((q - z) / (q - 2.0 * z)));
}`,
};

const fritschSteps = (guess: string): string[] => [
  `  var w = ${guess};`,
  ...Array.from({ length: REAL_STEPS_F32 }, () => '  w = lambertw_fritsch(x, w);'),
  '  return w;',
];

/** Real W₀ in f32. Below −1/e, `sqrt` of a negative number (indeterminate). */
export const LAMBERTW_W0_WGSL: WgslHelper = {
  name: 'lambertw_w0',
  deps: [SERIES_R, GUESS_SERIES_R, FRITSCH],
  wgsl: [
    'fn lambertw_w0(x: f32) -> f32 {',
    `  if (abs(x) < ${lit(ORIGIN_X_F32)}) {`,
    `    return x * (${ORIGIN_SERIES.map(lit)
      .reverse()
      .reduce((acc, c) => (acc ? `${c} + x * (${acc})` : c), '')});`,
    '  }',
    `  let t = ${BRANCH_T_WGSL};`,
    `  let p = sqrt(${lit(TWO_E)} * t);`,
    `  if (p < ${lit(SERIES_P_F32)}) { return lambertw_series(p); }`,
    `  if (x < ${lit(REAL_SERIES_SWITCH)}) {`,
    ...fritschSteps('lambertw_series5(p)').map(l => `  ${l}`),
    '  }',
    '  let l = log(1.0 + x);',
    ...fritschSteps('l * (1.0 - log(1.0 + l) / (2.0 + l))'),
    '}',
  ].join('\n'),
};

/** Real W₋₁ in f32. Off [−1/e, 0), `sqrt` or `log` of a negative number. */
export const LAMBERTW_WM1_WGSL: WgslHelper = {
  name: 'lambertw_wm1',
  deps: [SERIES_R, GUESS_SERIES_R, FRITSCH],
  wgsl: [
    'fn lambertw_wm1(x: f32) -> f32 {',
    `  let t = ${BRANCH_T_WGSL};`,
    `  let p = sqrt(${lit(TWO_E)} * t);`,
    `  if (p < ${lit(SERIES_P_F32)}) { return lambertw_series(-p); }`,
    `  if (x < ${lit(REAL_SERIES_SWITCH)}) {`,
    ...fritschSteps('lambertw_series5(-p)').map(l => `  ${l}`),
    '  }',
    '  let l1 = log(-x);',
    '  let l2 = log(-l1);',
    ...fritschSteps('l1 - l2 + l2 / l1 + l2 * (l2 - 2.0) / (2.0 * l1 * l1)'),
    '}',
  ].join('\n'),
};

const CMUL: WgslHelper = {
  name: 'lambertw_cmul',
  deps: [],
  wgsl: `fn lambertw_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}`,
};

const CDIV: WgslHelper = {
  name: 'lambertw_cdiv',
  deps: [],
  wgsl: `fn lambertw_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let s = max(abs(b.x), abs(b.y));
  let br = b.x / s;
  let bi = b.y / s;
  let d = (br * br + bi * bi) * s;
  return vec2<f32>(a.x * br + a.y * bi, a.y * br - a.x * bi) / d;
}`,
};

/**
 * Principal ln z. The imaginary axis is set apart: WGSL leaves
 * `atan2(y, 0)` loose (on Apple's GPU `atan2(y, −0.0)` is −π/2 for y > 0,
 * ticket 0297); and Im z = ±0 on the negative axis gives +π.
 */
const CLOG: WgslHelper = {
  name: 'lambertw_clog',
  deps: [],
  wgsl: `fn lambertw_clog(z: vec2<f32>) -> vec2<f32> {
  let m = max(abs(z.x), abs(z.y));
  let a = z.x / m;
  let b = z.y / m;
  var t = atan2(z.y, z.x);
  if (z.x == 0.0) { t = select(-1.5707963267948966, 1.5707963267948966, z.y > 0.0); }
  if (z.y == 0.0) { t = select(0.0, 3.141592653589793, z.x < 0.0); }
  return vec2<f32>(log(m) + 0.5 * log(a * a + b * b), t);
}`,
};

/** Principal √z; on the negative real axis (±0 imaginary) the upper root. */
const CSQRT: WgslHelper = {
  name: 'lambertw_csqrt',
  deps: [],
  wgsl: `fn lambertw_csqrt(z: vec2<f32>) -> vec2<f32> {
  let m = max(abs(z.x), abs(z.y));
  if (m == 0.0) { return vec2<f32>(0.0, 0.0); }
  let a = z.x / m;
  let b = z.y / m;
  let s = sqrt(m) * sqrt(0.5 * (sqrt(a * a + b * b) + abs(a)));
  if (z.x >= 0.0) { return vec2<f32>(s, z.y / (2.0 * s)); }
  return vec2<f32>(abs(z.y) / (2.0 * s), select(s, -s, z.y < 0.0));
}`,
};

const SERIES_C: WgslHelper = {
  name: 'lambertw_cseries',
  deps: [CMUL],
  wgsl: [
    'fn lambertw_cseries(p: vec2<f32>) -> vec2<f32> {',
    ...hornerWgsl(SERIES_TERMS_F32, 'p', true),
    '}',
  ].join('\n'),
};

const ASYMPTOTIC: WgslHelper = {
  name: 'lambertw_casymptotic',
  deps: [CMUL, CDIV, CLOG],
  wgsl: `fn lambertw_casymptotic(l1: vec2<f32>) -> vec2<f32> {
  let l2 = lambertw_clog(l1);
  let t = lambertw_cdiv(lambertw_cmul(l2, l2 - vec2<f32>(2.0, 0.0)), 2.0 * lambertw_cmul(l1, l1));
  return l1 - l2 + lambertw_cdiv(l2, l1) + t;
}`,
};

/** The WGSL twin of `complexGuess` (mpmath's hybrid guess; license in the header). */
const GUESS_C: WgslHelper = {
  name: 'lambertw_cguess',
  deps: [CMUL, CLOG, CSQRT, ASYMPTOTIC],
  wgsl: `fn lambertw_cguess(z: vec2<f32>, k: f32) -> vec2<f32> {
  let x = z.x;
  let y = z.y;
  if (k == 0.0) {
    if (y > -4.0 && y < 4.0 && x > -1.0 && x < 2.5) {
      if (y > 1.0) { return vec2<f32>(0.876, 0.645) + lambertw_cmul(vec2<f32>(0.118, -0.174), z - vec2<f32>(0.75, 2.5)); }
      if (y > 0.25) { return vec2<f32>(0.505, 0.204) + lambertw_cmul(vec2<f32>(0.375, -0.132), z - vec2<f32>(0.75, 0.5)); }
      if (y < -1.0) { return vec2<f32>(0.876, -0.645) + lambertw_cmul(vec2<f32>(0.118, 0.174), z - vec2<f32>(0.75, -2.5)); }
      if (y < -0.25) { return vec2<f32>(0.505, -0.204) + lambertw_cmul(vec2<f32>(0.375, 0.132), z - vec2<f32>(0.75, -0.5)); }
      if (x < -0.5) {
        if (y >= 0.0) { return vec2<f32>(-0.318, 1.34) + lambertw_cmul(vec2<f32>(-0.697, -0.593), vec2<f32>(x + 1.0, y)); }
        return vec2<f32>(-0.318, -1.34) + lambertw_cmul(vec2<f32>(-0.697, 0.593), vec2<f32>(x + 1.0, y));
      }
      if (x < -0.2) {
        let d = vec2<f32>(x - ${lit(R_BRANCH)}, y);
        return vec2<f32>(-1.0, 0.0) + 2.33164398159712 * lambertw_csqrt(d) - 1.81218788563936 * d;
      }
      if (x < 0.5) { return z; }
      return vec2<f32>(0.2 + 0.3 * x, 0.3 * y);
    }
    return lambertw_casymptotic(lambertw_clog(z));
  }
  if (y >= 0.0 && y < 0.1 && x > -0.6 && x < -0.2) {
    let d = vec2<f32>(x - ${lit(R_BRANCH)}, y);
    return vec2<f32>(-1.0, 0.0) - 2.33164398159712 * lambertw_csqrt(d) - 1.81218788563936 * d;
  }
  if (y == 0.0 && x >= -0.2 && x < 0.0) {
    let l1 = log(-x);
    return vec2<f32>(l1 - log(-l1), 0.0);
  }
  return lambertw_casymptotic(lambertw_clog(z) - vec2<f32>(0.0, ${lit(TWO_PI)}));
}`,
};

/**
 * W_k(z) in f32, k = 0.0 or −1.0: the branch-point series where |p| < 0.2,
 * else the guess and at most ${COMPLEX_STEPS_F32} Halley steps. The phase
 * of e^(−w) is −Im w ∈ (−π, 2π), brought into [−π, π] before `cos`/`sin`.
 */
const COMPLEX: WgslHelper = {
  name: 'lambertw_complex',
  deps: [CMUL, CDIV, CSQRT, SERIES_C, GUESS_C],
  wgsl: `fn lambertw_complex(zin: vec2<f32>, k: f32) -> vec2<f32> {
  var z = zin;
  if (z.y == 0.0) { z = vec2<f32>(z.x, 0.0); }
  if (z.x == 0.0 && z.y == 0.0) {
    if (k == 0.0) { return vec2<f32>(0.0, 0.0); }
    return vec2<f32>(log(z.y), 0.0);
  }
  if (k == 0.0 || z.y >= 0.0) {
    let x = z.x;
    let p = lambertw_csqrt(${lit(TWO_E)} * vec2<f32>(${BRANCH_T_WGSL}, z.y));
    if (max(abs(p.x), abs(p.y)) < ${lit(SERIES_P_F32)}) {
      if (k == 0.0) { return lambertw_cseries(p); }
      return lambertw_cseries(-p);
    }
  }
  var w = lambertw_cguess(z, k);
  for (var i = 0; i < ${COMPLEX_STEPS_F32}; i++) {
    var r = -w.y;
    if (r > 3.141592653589793) { r = r - ${lit(TWO_PI)}; }
    let e = exp(-w.x);
    let g = w - lambertw_cmul(z, vec2<f32>(e * cos(r), e * sin(r)));
    let w1 = w + vec2<f32>(1.0, 0.0);
    let den = w1 - lambertw_cdiv(lambertw_cmul(w + vec2<f32>(2.0, 0.0), g), 2.0 * w1);
    let d = lambertw_cdiv(g, den);
    w = w - d;
    if (abs(d.x) + abs(d.y) <= 1.0e-7 * (abs(w.x) + abs(w.y))) { break; }
  }
  return w;
}`,
};

/** Complex W₀ in f32. */
export const LAMBERTW_C0_WGSL: WgslHelper = {
  name: 'lambertw_c0',
  deps: [COMPLEX],
  wgsl: `fn lambertw_c0(z: vec2<f32>) -> vec2<f32> {
  return lambertw_complex(z, 0.0);
}`,
};

/** Complex W₋₁ in f32; at 0, ln 0 (−∞ on most GPUs). */
export const LAMBERTW_CM1_WGSL: WgslHelper = {
  name: 'lambertw_cm1',
  deps: [COMPLEX],
  wgsl: `fn lambertw_cm1(z: vec2<f32>) -> vec2<f32> {
  return lambertw_complex(z, -1.0);
}`,
};

/** `helper` and everything it calls, dependencies first. */
export function wgslClosure(helper: WgslHelper): WgslHelper[] {
  const out: WgslHelper[] = [];
  const visit = (h: WgslHelper): void => {
    if (out.includes(h)) return;
    for (const d of h.deps) visit(d);
    out.push(h);
  };
  visit(helper);
  return out;
}
