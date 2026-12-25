/**
 * Spherical Bessel functions of integer order n ≥ 0 (ticket 1105): j_n,
 * y_n, the spherical Hankel functions h_n⁽¹⁾, h_n⁽²⁾, and the modified
 * i_n = i_n⁽¹⁾, k_n, for real and complex argument. Plain kernels with no
 * Versiera imports, beside the cylindrical family (`./bessel.ts`, whose
 * complex arithmetic and WGSL helpers they share): JS (f64) and the same
 * algorithms as WGSL (f32) source strings (`SPHERICAL_BESSEL_WGSL`).
 * `../spherical-bessel.ts` registers them.
 *
 * Written for Versiera from the closed forms and recurrences of DLMF §10.47–
 * 10.51 (https://dlmf.nist.gov/10.47); no code is ported from another
 * library. The normalization follows DLMF (and SciPy's `spherical_jn`,
 * `spherical_kn`): j_n(z) = √(π/2z) J_{n+½}(z), i_n(z) = √(π/2z) I_{n+½}(z),
 * k_n(z) = √(π/2z) K_{n+½}(z), so k₀(z) = (π/2) e^(−z)/z.
 *
 * Every function here is single-valued: j_n and i_n are entire, y_n, h_n
 * and k_n meromorphic with their only pole at 0 (no branch cut).
 *
 * ## j_n
 *
 * For |z| ≤ 1, the power series (DLMF 10.53.1)
 * j_n(z) = zⁿ/(2n+1)!! Σ (−z²/2)ᵏ / (k! (2n+3)(2n+5)⋯(2n+2k+1)), ten terms.
 * Above, Miller's backward recurrence f_{k−1} = ((2k+1)/z) f_k − f_{k+1}
 * (DLMF 10.51.1) from the same start index as the cylindrical J
 * (⌈max(n, |z|) + 10 + 12|z|^⅓⌉, capped at 10000), normalized by whichever
 * of j₀(z) = sin z / z and j₁(z) = (sin z / z − cos z)/z is the larger
 * there, so that a zero of one never divides. From |z| = 1000 on, with the
 * order below |z| and z near the real axis, upward from j₀ and j₁ instead,
 * as the cylindrical J (`farJ`); NaN past what either reaches.
 *
 * ## h_n, y_n
 *
 * In the half plane of z (s = sign Im z, +0 counted positive) the
 * spherical Hankel function h_s that decays there, h⁽¹⁾ for s = +1, has
 * the closed forms (DLMF 10.49.6)
 *
 *   h_{s,0}(z) = −is e^(isz)/z,   h_{s,1}(z) = h_{s,0}(z) (1/z − is),
 *
 * and runs upward by the same recurrence; |e^(isz)| ≤ 1, and h_s is the
 * dominant solution, so the recurrence is stable. Then
 * y_n = −is (h_s − j_n) and the other Hankel function is 2j_n − h_s: off
 * the axis h_s is exponentially small and j_n large, so nothing cancels.
 *
 * ## i_n, k_n
 *
 * i_n(z) = i⁻ⁿ j_n(iz) (DLMF 10.47.12). On Re z ≥ 0, k_n upward from
 * k₀(z) = (π/2) e^(−z)/z, k₁(z) = k₀(z)(1 + 1/z) by
 * k_{n+1} = k_{n−1} + ((2n+1)/z) k_n (DLMF 10.51.4), where k is the
 * dominant solution. On Re z < 0 the recurrence would cancel near k_n's
 * zeros (all in that half plane), so there
 * k_n(z) = −π i_n(−z) − (−1)ⁿ k_n(−z), which follows from the closed forms
 * (DLMF 10.49.8, 10.49.12) and is the spherical case of DLMF 10.34.2.
 *
 * ## Real argument
 *
 * Real kernels with the same methods in real arithmetic: j_n by the series
 * or Miller (normalized by sin x / x or j₁); y_n upward from
 * y₀ = −cos x / x, y₁ = −cos x / x² − sin x / x; i_n by the series or
 * Miller (f_{k−1} = ((2k+1)/x) f_k + f_{k+1}) normalized by
 * i₀ = sinh x / x or i₁ = (cosh x − sinh x / x)/x; k_n as in the complex
 * case. All four
 * are real on the whole real line; y_n(0) = −∞ and k_n(0) = +∞ (the limits
 * from the right). A negative or non-integer order is NaN.
 *
 * ## Accuracy
 *
 * Measured against mpmath (`test/numerics/spherical-bessel-reference.json`,
 * made by `spherical-bessel-reference.py` beside it) over |z| ≤ 43,
 * n ∈ {0, 1, 2, 3, 5, 10, 20, 30}, in `test/numerics/spherical-bessel.test.ts`.
 * The error is normwise: for j, y, h⁽¹⁾, h⁽²⁾ it is divided by
 * max(|h⁽¹⁾_n(z)|, |h⁽²⁾_n(z)|); for i_n(z) by the same at iz; for k_n(z)
 * by e^(|z| − Re z) k_n(|z|), the size of k_n's closed form term by term
 * (|k_n(z)| itself on Re z ≥ 0).
 *
 * - JS (f64): ≤ 1.1e-14 complex (h⁽²⁾₁ at x = 40, through two
 *   Miller-normalized values), ≤ 1.7e-15 real.
 * - WGSL (f32, correctly rounded built-ins): ≤ 1.1e-6 · (1 + |z|). The
 *   worst is n = 20 at |z| = ½, where the upward recurrence for h, y and
 *   k carries a rounding of the first two through 20 steps; j and i stay
 *   below 1e-7 · (1 + |z|).
 *
 * ## Cost
 *
 * j_n and i_n take the Miller loop, ⌈max(n, |z|) + 10 + 12|z|^⅓⌉ steps;
 * h, y and k an n-step upward loop (y and the other Hankel function also
 * j_n's loop). In a shader the loops have runtime bounds, so the order can
 * be a slider without a rebuild.
 */

import {
  PARITY,
  CDIV,
  CIPOW,
  CMUL,
  type Complex,
  EXP,
  J_SERIES_RADIUS,
  J_SERIES_TERMS,
  MILLER_START,
  MILLER_TOP,
  FAR_J,
  BEYOND_MILLER,
  farJ,
  beyondMiller,
  NAN_H,
  REM_2PI,
  RESCALE,
  RESCALE_ABOVE,
  RESCALE_BY,
  RESCALE_DOWN,
  MILLER_CBRT,
  MILLER_EXTRA,
  MILLER_MAX,
  type WgslHelper,
  add,
  c,
  cabs,
  cexp,
  div,
  lit,
  mul,
  scale,
  sub,
  timesIPow,
} from './bessel.js';

const HALF_PI = 1.5707963267948966;
const NAN: Complex = c(NaN, NaN);

/** n if it is an integer from 0 to `MILLER_MAX`, else NaN. */
function order(n: number): number {
  return Number.isInteger(n) && n >= 0 && n <= MILLER_MAX ? n : NaN;
}

function millerTop(n: number, r: number): number {
  return Math.min(
    MILLER_MAX,
    Math.ceil(Math.max(n, r) + MILLER_EXTRA + MILLER_CBRT * Math.cbrt(r))
  );
}

// ── JS (f64), complex ───────────────────────────────────────────────

function csin(z: Complex): Complex {
  return c(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im));
}
function ccos(z: Complex): Complex {
  return c(Math.cos(z.re) * Math.cosh(z.im), -Math.sin(z.re) * Math.sinh(z.im));
}

/** j_n(z) by its power series. */
function jSeries(n: number, z: Complex): Complex {
  let pre = c(1, 0);
  for (let j = 1; j <= n; j++) pre = scale(mul(pre, z), 1 / (2 * j + 1));
  const q = scale(mul(z, z), -0.5);
  let t = c(1, 0);
  let acc = c(1, 0);
  for (let k = 1; k <= J_SERIES_TERMS; k++) {
    t = scale(mul(t, q), 1 / (k * (2 * n + 2 * k + 1)));
    acc = add(acc, t);
  }
  return mul(pre, acc);
}

/** j_n(z) by Miller's backward recurrence. */
function jMiller(n: number, z: Complex): Complex {
  const top = millerTop(n, cabs(z));
  const inv = div(c(1, 0), z);
  let above = c(0, 0);
  let v = c(MILLER_START, 0);
  let jn = c(0, 0);
  for (let k = top; k >= 1; k--) {
    if (k === n) jn = v;
    const next = sub(mul(scale(inv, 2 * k + 1), v), above);
    above = v;
    v = next;
    if (Math.max(Math.abs(v.re), Math.abs(v.im)) > RESCALE_ABOVE) {
      above = scale(above, RESCALE_BY);
      v = scale(v, RESCALE_BY);
      jn = scale(jn, RESCALE_BY);
    }
  }
  if (n === 0) jn = v;
  // v = f₀, above = f₁.
  const j0 = div(csin(z), z);
  const norm = cabs(v) >= cabs(above) ? div(j0, v) : div(div(sub(j0, ccos(z)), z), above);
  return mul(jn, norm);
}

/** j_n(z) upward from its closed forms, where `farJ`. */
function jFar(n: number, z: Complex): Complex {
  const inv = div(c(1, 0), z);
  let lo = mul(csin(z), inv);
  if (n === 0) return lo;
  let hi = mul(sub(lo, ccos(z)), inv);
  for (let k = 1; k < n; k++) {
    const next = sub(mul(scale(inv, 2 * k + 1), hi), lo);
    lo = hi;
    hi = next;
  }
  return hi;
}

function jPos(n: number, z: Complex): Complex {
  const r = cabs(z);
  if (farJ(n, r, z.im)) return jFar(n, z);
  if (beyondMiller(n, r)) return NAN;
  return cabs(z) <= J_SERIES_RADIUS ? jSeries(n, z) : jMiller(n, z);
}

/** h_s,n(z), the spherical Hankel function that decays in z's half plane. */
function hSmall(n: number, z: Complex): Complex {
  const s = z.im >= 0 ? 1 : -1;
  const inv = div(c(1, 0), z);
  // e^(isz) = e^(−s Im z) e^(is Re z).
  const h0 = mul(timesIPow(cexp(c(-s * z.im, s * z.re)), -s), inv);
  let lo = h0;
  let hi = mul(h0, sub(inv, c(0, s)));
  if (n === 0) return lo;
  for (let k = 1; k < n; k++) {
    const next = sub(mul(scale(inv, 2 * k + 1), hi), lo);
    lo = hi;
    hi = next;
  }
  return hi;
}

/** k_n(w) upward from its closed forms. */
function kUp(n: number, w: Complex): Complex {
  const inv = div(c(1, 0), w);
  const k0 = mul(scale(cexp(c(-w.re, -w.im)), HALF_PI), inv);
  if (n === 0) return k0;
  let lo = k0;
  let hi = mul(k0, add(c(1, 0), inv));
  for (let k = 1; k < n; k++) {
    const next = add(lo, mul(scale(inv, 2 * k + 1), hi));
    lo = hi;
    hi = next;
  }
  return hi;
}

/** j_n(z) for an integer n ≥ 0 (DLMF 10.47.3). */
export function complexSphericalBesselJ(n: number, z: Complex): Complex {
  const m = order(n);
  return Number.isNaN(m) ? NAN : jPos(m, z);
}

/** y_n(z) (DLMF 10.47.4). */
export function complexSphericalBesselY(n: number, z: Complex): Complex {
  const m = order(n);
  if (Number.isNaN(m)) return NAN;
  const s = z.im >= 0 ? 1 : -1;
  return timesIPow(sub(hSmall(m, z), jPos(m, z)), -s);
}

/** h_n⁽¹⁾(z) = j_n(z) + i y_n(z) (DLMF 10.47.5). */
export function complexSphericalHankel1(n: number, z: Complex): Complex {
  const m = order(n);
  if (Number.isNaN(m)) return NAN;
  const h = hSmall(m, z);
  return z.im >= 0 ? h : sub(scale(jPos(m, z), 2), h);
}

/** h_n⁽²⁾(z) = j_n(z) − i y_n(z) (DLMF 10.47.6). */
export function complexSphericalHankel2(n: number, z: Complex): Complex {
  const m = order(n);
  if (Number.isNaN(m)) return NAN;
  const h = hSmall(m, z);
  return z.im < 0 ? h : sub(scale(jPos(m, z), 2), h);
}

/** i_n(w) = i⁻ⁿ j_n(iw) (DLMF 10.47.12). */
export function complexSphericalBesselI(n: number, w: Complex): Complex {
  const m = order(n);
  if (Number.isNaN(m)) return NAN;
  return timesIPow(jPos(m, c(-w.im, w.re)), -m);
}

/** k_n(w) (DLMF 10.47.9 with SciPy's normalization, k₀ = (π/2) e^(−w)/w). */
export function complexSphericalBesselK(n: number, w: Complex): Complex {
  const m = order(n);
  if (Number.isNaN(m)) return NAN;
  if (w.re >= 0) return kUp(m, w);
  // k_n(w) = −π i_n(−w) − (−1)ⁿ k_n(−w), Re(−w) > 0.
  const v = c(-w.re, -w.im);
  const i = timesIPow(jPos(m, c(-v.im, v.re)), -m);
  return sub(scale(i, -Math.PI), scale(kUp(m, v), m % 2 ? -1 : 1));
}

// ── JS (f64), real ──────────────────────────────────────────────────

/**
 * j_n(x) (sign = −1) or i_n(x) (sign = +1) by the series or Miller: the
 * two differ only in the sign of the recurrence's second term.
 */
function realJI(n: number, x: number, sign: 1 | -1): number {
  if (Math.abs(x) <= J_SERIES_RADIUS) {
    let pre = 1;
    for (let j = 1; j <= n; j++) pre *= x / (2 * j + 1);
    const q = 0.5 * sign * x * x;
    let t = 1;
    let acc = 1;
    for (let k = 1; k <= J_SERIES_TERMS; k++) {
      t *= q / (k * (2 * n + 2 * k + 1));
      acc += t;
    }
    return pre * acc;
  }
  if (sign < 0 && farJ(n, Math.abs(x), 0)) {
    let lo = Math.sin(x) / x;
    if (n === 0) return lo;
    let hi = (lo - Math.cos(x)) / x;
    for (let k = 1; k < n; k++) {
      const next = ((2 * k + 1) / x) * hi - lo;
      lo = hi;
      hi = next;
    }
    return hi;
  }
  if (beyondMiller(n, Math.abs(x))) return NaN;
  const top = millerTop(n, Math.abs(x));
  let above = 0;
  let v = MILLER_START;
  let fn = 0;
  for (let k = top; k >= 1; k--) {
    if (k === n) fn = v;
    const next = ((2 * k + 1) / x) * v + sign * above;
    above = v;
    v = next;
    if (Math.abs(v) > RESCALE_ABOVE) {
      above *= RESCALE_BY;
      v *= RESCALE_BY;
      fn *= RESCALE_BY;
    }
  }
  if (n === 0) fn = v;
  const f0 = sign < 0 ? Math.sin(x) / x : Math.sinh(x) / x;
  if (Math.abs(v) >= Math.abs(above)) return fn * (f0 / v);
  const f1 = sign < 0 ? (f0 - Math.cos(x)) / x : (Math.cosh(x) - f0) / x;
  return fn * (f1 / above);
}

/** j_n(x), real x, integer n ≥ 0; NaN for any other order. */
export function sphericalbesselj(n: number, x: number): number {
  const m = order(n);
  if (Number.isNaN(m) || Number.isNaN(x)) return NaN;
  if (x === 0) return m === 0 ? 1 : 0;
  return realJI(m, x, -1);
}

/** y_n(x), real x ≠ 0; −∞ at 0 (the limit from the right). */
export function sphericalbessely(n: number, x: number): number {
  const m = order(n);
  if (Number.isNaN(m) || Number.isNaN(x)) return NaN;
  if (x === 0) return -Infinity;
  const co = Math.cos(x);
  const y0 = -co / x;
  if (m === 0) return y0;
  let lo = y0;
  let hi = (y0 - Math.sin(x)) / x;
  for (let k = 1; k < m; k++) {
    const next = ((2 * k + 1) / x) * hi - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}

/** i_n(x), real x. */
export function sphericalbesseli(n: number, x: number): number {
  const m = order(n);
  if (Number.isNaN(m) || Number.isNaN(x)) return NaN;
  if (x === 0) return m === 0 ? 1 : 0;
  return realJI(m, x, 1);
}

/** k_n(x), real x ≠ 0; +∞ at 0 (the limit from the right). */
export function sphericalbesselk(n: number, x: number): number {
  const m = order(n);
  if (Number.isNaN(m) || Number.isNaN(x)) return NaN;
  if (x === 0) return Infinity;
  // k_n(x) = −π i_n(−x) − (−1)ⁿ k_n(−x) for x < 0, as in the complex case.
  if (x < 0) return -Math.PI * realJI(m, -x, 1) - (m % 2 ? -1 : 1) * kRight(m, -x);
  return kRight(m, x);
}

/** k_n(x) upward from its closed forms. */
function kRight(m: number, x: number): number {
  const k0 = (HALF_PI * Math.exp(-x)) / x;
  if (m === 0) return k0;
  let lo = k0;
  let hi = k0 * (1 + 1 / x);
  for (let k = 1; k < m; k++) {
    const next = lo + ((2 * k + 1) / x) * hi;
    lo = hi;
    hi = next;
  }
  return hi;
}

// ── WGSL (f32) ──────────────────────────────────────────────────────
//
// The same algorithms, line for line. Phases go through
// `ext_bes_rem_2pi` before `cos`/`sin`, and e^x through
// `ext_bes_exp`, as in `./bessel.ts`.

type Helper = WgslHelper;

/** [sin z, cos z]: vec4 is not used, so two helpers. */
const CSIN: Helper = {
  name: 'ext_sbes_csin',
  deps: [EXP, REM_2PI],
  wgsl: `fn ext_sbes_csin(z: vec2<f32>) -> vec2<f32> {
  let e = ext_bes_exp(z.y);
  let ei = 1.0 / e;
  let r = ext_bes_rem_2pi(z.x);
  return vec2<f32>(sin(r) * 0.5 * (e + ei), cos(r) * 0.5 * (e - ei));
}`,
};

const CCOS: Helper = {
  name: 'ext_sbes_ccos',
  deps: [EXP, REM_2PI],
  wgsl: `fn ext_sbes_ccos(z: vec2<f32>) -> vec2<f32> {
  let e = ext_bes_exp(z.y);
  let ei = 1.0 / e;
  let r = ext_bes_rem_2pi(z.x);
  return vec2<f32>(cos(r) * 0.5 * (e + ei), -sin(r) * 0.5 * (e - ei));
}`,
};

const C_JPOS: Helper = {
  name: 'ext_csph_jpos',
  deps: [CMUL, CDIV, CSIN, CCOS, NAN_H],
  wgsl: `fn ext_csph_jpos(n: f32, z: vec2<f32>) -> vec2<f32> {
  let r = sqrt(z.x * z.x + z.y * z.y);
  if (r <= ${lit(J_SERIES_RADIUS)}) {
    var pre = vec2<f32>(1.0, 0.0);
    for (var i = 1; i <= ${MILLER_MAX}; i = i + 1) { let j = f32(i); if (j > n) { break; } pre = ext_bes_cmul(pre, z) / (2.0 * j + 1.0); }
    let q = -0.5 * ext_bes_cmul(z, z);
    var t = vec2<f32>(1.0, 0.0);
    var acc = vec2<f32>(1.0, 0.0);
    for (var i = 1; i <= ${J_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      t = ext_bes_cmul(t, q) / (k * (2.0 * n + 2.0 * k + 1.0));
      acc = acc + t;
    }
    return ext_bes_cmul(pre, acc);
  }
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), z);
  if (${FAR_J('n', 'r', 'z.y')}) {
    var lo = ext_bes_cmul(ext_sbes_csin(z), inv);
    if (n == 0.0) { return lo; }
    var hi = ext_bes_cmul(lo - ext_sbes_ccos(z), inv);
    for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
      let k = f32(i);
      if (k >= n) { break; }
      let next = ext_bes_cmul((2.0 * k + 1.0) * inv, hi) - lo;
      lo = hi;
      hi = next;
    }
    return hi;
  }
  if (${BEYOND_MILLER('n', 'r')}) { let e = ext_bes_nan(n); return vec2<f32>(e, e); }
  let top = ${MILLER_TOP('n', 'r')};
  var above = vec2<f32>(0.0, 0.0);
  var v = vec2<f32>(${lit(MILLER_START)}, 0.0);
  var jn = vec2<f32>(0.0, 0.0);
  for (var i = i32(top); i >= 1; i = i - 1) {
    let k = f32(i);
    if (k == n) { jn = v; }
    let next = ext_bes_cmul((2.0 * k + 1.0) * inv, v) - above;
    above = v;
    v = next;
    if (max(abs(v.x), abs(v.y)) > ${RESCALE}) {
      above = above * ${RESCALE_DOWN};
      v = v * ${RESCALE_DOWN};
      jn = jn * ${RESCALE_DOWN};
    }
  }
  if (n == 0.0) { jn = v; }
  let j0 = ext_bes_cdiv(ext_sbes_csin(z), z);
  if (dot(v, v) >= dot(above, above)) {
    return ext_bes_cmul(jn, ext_bes_cdiv(j0, v));
  }
  let j1 = ext_bes_cdiv(j0 - ext_sbes_ccos(z), z);
  return ext_bes_cmul(jn, ext_bes_cdiv(j1, above));
}`,
};

const C_HSMALL: Helper = {
  name: 'ext_csph_hsmall',
  deps: [CMUL, CDIV, CIPOW, EXP, REM_2PI],
  wgsl: `fn ext_csph_hsmall(n: f32, z: vec2<f32>) -> vec2<f32> {
  let s = select(-1.0, 1.0, z.y >= 0.0);
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), z);
  let e = ext_bes_exp(-s * z.y);
  let p = ext_bes_rem_2pi(s * z.x);
  let h0 = ext_bes_cmul(ext_bes_cipow(vec2<f32>(e * cos(p), e * sin(p)), -s), inv);
  if (n == 0.0) { return h0; }
  var lo = h0;
  var hi = ext_bes_cmul(h0, inv - vec2<f32>(0.0, s));
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = ext_bes_cmul((2.0 * k + 1.0) * inv, hi) - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

/** The order's preamble of each public helper: NaN off the integers ≥ 0. */
const ORDER_C = `  if (n < 0.0 || n != floor(n) || n > ${lit(MILLER_MAX)}) { let q = ext_bes_nan(n); return vec2<f32>(q, q); }`;
const ORDER_R = `  if (n < 0.0 || n != floor(n) || n > ${lit(MILLER_MAX)}) { return ext_bes_nan(n); }`;

const C_J: Helper = {
  name: 'ext_csphericalbesselj',
  deps: [NAN_H, C_JPOS],
  wgsl: `fn ext_csphericalbesselj(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  return ext_csph_jpos(n, z);
}`,
};

const C_Y: Helper = {
  name: 'ext_csphericalbessely',
  deps: [NAN_H, C_JPOS, C_HSMALL, CIPOW],
  wgsl: `fn ext_csphericalbessely(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  let s = select(-1.0, 1.0, z.y >= 0.0);
  return ext_bes_cipow(ext_csph_hsmall(n, z) - ext_csph_jpos(n, z), -s);
}`,
};

const C_H1: Helper = {
  name: 'ext_csphericalhankel1',
  deps: [NAN_H, C_JPOS, C_HSMALL],
  wgsl: `fn ext_csphericalhankel1(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  let h = ext_csph_hsmall(n, z);
  if (z.y >= 0.0) { return h; }
  return 2.0 * ext_csph_jpos(n, z) - h;
}`,
};

const C_H2: Helper = {
  name: 'ext_csphericalhankel2',
  deps: [NAN_H, C_JPOS, C_HSMALL],
  wgsl: `fn ext_csphericalhankel2(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  let h = ext_csph_hsmall(n, z);
  if (z.y < 0.0) { return h; }
  return 2.0 * ext_csph_jpos(n, z) - h;
}`,
};

const C_I: Helper = {
  name: 'ext_csphericalbesseli',
  deps: [NAN_H, C_JPOS, CIPOW],
  wgsl: `fn ext_csphericalbesseli(n: f32, w: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  return ext_bes_cipow(ext_csph_jpos(n, vec2<f32>(-w.y, w.x)), -n);
}`,
};

const C_KUP: Helper = {
  name: 'ext_csph_kup',
  deps: [CMUL, CDIV, EXP, REM_2PI],
  wgsl: `fn ext_csph_kup(n: f32, w: vec2<f32>) -> vec2<f32> {
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), w);
  let e = ${lit(HALF_PI)} * ext_bes_exp(-w.x);
  let p = ext_bes_rem_2pi(-w.y);
  let k0 = ext_bes_cmul(vec2<f32>(e * cos(p), e * sin(p)), inv);
  if (n == 0.0) { return k0; }
  var lo = k0;
  var hi = ext_bes_cmul(k0, vec2<f32>(1.0, 0.0) + inv);
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = lo + ext_bes_cmul((2.0 * k + 1.0) * inv, hi);
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

const C_K: Helper = {
  name: 'ext_csphericalbesselk',
  deps: [NAN_H, PARITY, C_KUP, C_JPOS, CIPOW],
  wgsl: `fn ext_csphericalbesselk(n: f32, w: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  if (w.x >= 0.0) { return ext_csph_kup(n, w); }
  let v = -w;
  let i = ext_bes_cipow(ext_csph_jpos(n, vec2<f32>(-v.y, v.x)), -n);
  return ${lit(-Math.PI)} * i - ext_bes_parity(n) * ext_csph_kup(n, v);
}`,
};

/** j_n(x) (sg = −1) or i_n(x) (sg = +1), as `realJI`. */
const R_JI: Helper = {
  name: 'ext_rsph_ji',
  deps: [EXP, REM_2PI, NAN_H],
  wgsl: `fn ext_rsph_ji(n: f32, x: f32, sg: f32) -> f32 {
  let ax = abs(x);
  if (ax <= ${lit(J_SERIES_RADIUS)}) {
    var pre = 1.0;
    for (var i = 1; i <= ${MILLER_MAX}; i = i + 1) { let j = f32(i); if (j > n) { break; } pre = pre * x / (2.0 * j + 1.0); }
    let q = 0.5 * sg * x * x;
    var t = 1.0;
    var acc = 1.0;
    for (var i = 1; i <= ${J_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      t = t * q / (k * (2.0 * n + 2.0 * k + 1.0));
      acc = acc + t;
    }
    return pre * acc;
  }
  if (sg < 0.0 && ${FAR_J('n', 'ax', '0.0')}) {
    let r = ext_bes_rem_2pi(x);
    var lo = sin(r) / x;
    if (n == 0.0) { return lo; }
    var hi = (lo - cos(r)) / x;
    for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
      let k = f32(i);
      if (k >= n) { break; }
      let next = (2.0 * k + 1.0) / x * hi - lo;
      lo = hi;
      hi = next;
    }
    return hi;
  }
  if (${BEYOND_MILLER('n', 'ax')}) { return ext_bes_nan(n); }
  let top = ${MILLER_TOP('n', 'ax')};
  var above = 0.0;
  var v = ${lit(MILLER_START)};
  var vn = 0.0;
  for (var i = i32(top); i >= 1; i = i - 1) {
    let k = f32(i);
    if (k == n) { vn = v; }
    let next = ((2.0 * k + 1.0) / x) * v + sg * above;
    above = v;
    v = next;
    if (abs(v) > ${RESCALE}) {
      above = above * ${RESCALE_DOWN};
      v = v * ${RESCALE_DOWN};
      vn = vn * ${RESCALE_DOWN};
    }
  }
  if (n == 0.0) { vn = v; }
  var f0 = 0.0;
  var f1 = 0.0;
  if (sg < 0.0) {
    let r = ext_bes_rem_2pi(x);
    f0 = sin(r) / x;
    f1 = (f0 - cos(r)) / x;
  } else {
    let e = ext_bes_exp(x);
    let ei = 1.0 / e;
    f0 = 0.5 * (e - ei) / x;
    f1 = (0.5 * (e + ei) - f0) / x;
  }
  if (abs(v) >= abs(above)) { return vn * (f0 / v); }
  return vn * (f1 / above);
}`,
};

const R_J: Helper = {
  name: 'ext_sphericalbesselj',
  deps: [NAN_H, R_JI],
  wgsl: `fn ext_sphericalbesselj(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x == 0.0) { return select(0.0, 1.0, n == 0.0); }
  return ext_rsph_ji(n, x, -1.0);
}`,
};

const R_I: Helper = {
  name: 'ext_sphericalbesseli',
  deps: [NAN_H, R_JI],
  wgsl: `fn ext_sphericalbesseli(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x == 0.0) { return select(0.0, 1.0, n == 0.0); }
  return ext_rsph_ji(n, x, 1.0);
}`,
};

const R_Y: Helper = {
  name: 'ext_sphericalbessely',
  deps: [NAN_H, REM_2PI],
  wgsl: `fn ext_sphericalbessely(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x == 0.0) { return -1.0 / abs(x); }
  let r = ext_bes_rem_2pi(x);
  let y0 = -cos(r) / x;
  if (n == 0.0) { return y0; }
  var lo = y0;
  var hi = (y0 - sin(r)) / x;
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = ((2.0 * k + 1.0) / x) * hi - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

const R_KUP: Helper = {
  name: 'ext_rsph_kup',
  deps: [EXP],
  wgsl: `fn ext_rsph_kup(n: f32, x: f32) -> f32 {
  let k0 = ${lit(HALF_PI)} * ext_bes_exp(-x) / x;
  if (n == 0.0) { return k0; }
  var lo = k0;
  var hi = k0 * (1.0 + 1.0 / x);
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = lo + ((2.0 * k + 1.0) / x) * hi;
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

const R_K: Helper = {
  name: 'ext_sphericalbesselk',
  deps: [NAN_H, PARITY, R_KUP, R_JI],
  wgsl: `fn ext_sphericalbesselk(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x == 0.0) { return 1.0 / abs(x); }
  if (x > 0.0) { return ext_rsph_kup(n, x); }
  return ${lit(-Math.PI)} * ext_rsph_ji(n, -x, 1.0) - ext_bes_parity(n) * ext_rsph_kup(n, -x);
}`,
};

/**
 * The WGSL entry points, by function: `real` takes `(n: f32, x: f32) -> f32`,
 * `complex` takes `(n: f32, z: vec2<f32>) -> vec2<f32>`.
 */
export const SPHERICAL_BESSEL_WGSL: Record<string, { real?: WgslHelper; complex: WgslHelper }> = {
  sphericalbesselj: { real: R_J, complex: C_J },
  sphericalbessely: { real: R_Y, complex: C_Y },
  sphericalbesseli: { real: R_I, complex: C_I },
  sphericalbesselk: { real: R_K, complex: C_K },
  sphericalhankel1: { complex: C_H1 },
  sphericalhankel2: { complex: C_H2 },
};
