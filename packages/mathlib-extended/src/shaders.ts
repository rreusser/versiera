/**
 * Shader (WGSL) implementations of stdlib functions, merged into
 * the signatures `createExtendedOperations()` builds. A function listed
 * here draws on the GPU; one that is not stays CPU-only.
 *
 * Each emit takes the argument as an emitted expression. Inline forms
 * are parenthesized so they splice into any expression as one operand
 * (like `builtin-real`'s). A form that needs its argument more than once
 * is a helper function, declared through the registry's `helpers`
 * mechanism (as `builtin-complex` does for `cmul`), so the argument is
 * evaluated once. Helper names carry a `stdlib_` prefix so they cannot
 * meet a WGSL built-in or another library's helper.
 *
 * Accuracy is checked by `test/shaders.test.ts`, which runs this exact
 * text through a small WGSL evaluator against stdlib's JS. Out-of-domain
 * arguments (`asec(0.5)`, `acosh(0)`) give whatever the GPU's built-in
 * gives: WGSL leaves those indeterminate, as it does for `sqrt(-1)` in
 * `builtin-real` (D10, D11).
 */

import type { CodeGenResult, ShaderImpl } from '@versiera/mathlib';
import { REAL_WGSL_HELPERS } from '@versiera/mathlib';
import {
  BESSEL_0_MODULUS,
  BESSEL_0_PHASE,
  BESSEL_1_MODULUS,
  BESSEL_1_PHASE,
  BESSEL_J0_NEAR,
  BESSEL_J1_NEAR,
  BESSEL_Y0_NEAR,
  BESSEL_Y1_NEAR,
  DIGAMMA_1_2,
  DIGAMMA_ROOT_HI,
  DIGAMMA_ROOT_LO,
  GAMMA_1_2,
  TWO_PI_LO,
  TWO_PI_MID,
} from './shader-coefficients.js';
import { WGSL as FADDEEVA_WGSL, WGSL_ENTRY as FADDEEVA_ENTRY } from './numerics/faddeeva.js';

/** A WGSL helper: its name, its text, and the helpers it calls. */
export interface Helper {
  name: string;
  wgsl: string;
  deps?: Helper[];
}

/** `helper` and everything it calls, dependencies first. */
function closure(helper: Helper): Helper[] {
  const out: Helper[] = [];
  const visit = (h: Helper): void => {
    if (out.includes(h)) return;
    for (const d of h.deps ?? []) visit(d);
    out.push(h);
  };
  visit(helper);
  return out;
}

/**
 * A call to `helper`, declaring it and everything it calls,
 * dependencies first.
 */
function helperCall(helper: Helper): ShaderImpl {
  // A `{ code }` result, not a bare string: codegen's call path collects
  // a signature's helpers only for the object form (ticket 0288).
  const codegen = (...args: string[]): CodeGenResult => ({
    code: `${helper.name}(${args.join(', ')})`,
  });
  const all = closure(helper);
  const helperDependencies: Record<string, string[]> = {};
  for (const h of all) if (h.deps?.length) helperDependencies[h.name] = h.deps.map(d => d.name);
  const wgsl: Record<string, string> = {};
  for (const h of all) wgsl[h.name] = h.wgsl;
  return { codegen, helpers: wgsl, helperDependencies };
}

/**
 * log(1 + u), builtin-real's helper (ticket 0289): the same name and text
 * as builtin-real declares, so a shader that uses both gets it once.
 */
export const LOG1P: Helper = { name: 'real_log1p', wgsl: REAL_WGSL_HELPERS.real_log1p };

/**
 * builtin-real's `exp` helper (ticket 0290): exact reduction, a
 * polynomial and `ldexp`, where a device's `exp(x)` built-in may carry
 * |x| × 6e-8 (Apple's does).
 */
const EXP: Helper = { name: 'real_exp', wgsl: REAL_WGSL_HELPERS.real_exp };

// ── Gamma and the error function (ticket 0280) ──────────────────────

/** A WGSL float literal: always with a point or an exponent. */
export function lit(v: number): string {
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

/**
 * A helper evaluating Σ c[k] T_k(t) (c[0] halved) by Clenshaw's
 * recurrence, unrolled. Coefficients come from
 * `scripts/fit-shader-coefficients.mjs`.
 */
function chebyshev(name: string, c: readonly number[]): Helper {
  const n = c.length - 1;
  const lines = [
    `fn ${name}(t: f32) -> f32 {`,
    '  let t2 = 2.0 * t;',
    `  var b1 = ${lit(c[n])};`,
    '  var b2 = 0.0;',
    '  var b0 = 0.0;',
  ];
  for (let k = n - 1; k >= 1; k--) {
    lines.push(`  b0 = t2 * b1 - b2 + ${lit(c[k])};`, '  b2 = b1;', '  b1 = b0;');
  }
  lines.push(`  return t * b1 - b2 + ${lit(c[0])};`, '}');
  return { name, wgsl: lines.join('\n') };
}

/**
 * sin(πx), exact at integers: x is reduced to r = x − n in [-½, ½]
 * (exactly), and sin(πx) = (−1)ⁿ sin(πr). Relative accuracy holds near
 * the zeros, where the poles of Γ and ψ come from.
 */
const SINPI: Helper = {
  name: 'ext_sinpi',
  wgsl: `fn ext_sinpi(x: f32) -> f32 {
  let n = floor(x + 0.5);
  let s = sin(3.141592653589793 * (x - n));
  if (n - 2.0 * floor(0.5 * n) != 0.0) { return -s; }
  return s;
}`,
};

const GAMMA_SERIES = chebyshev('ext_gamma_1_2', GAMMA_1_2);

/**
 * Γ(x) for x ≥ −½: the recurrence Γ(x) = (x − 1) Γ(x − 1) down to [1, 2]
 * (or Γ(x) = Γ(x + 1) / x up to it), where a fitted series takes over.
 * The subtractions are exact; at most 34 products round. Γ overflows f32
 * past 35.04.
 */
const GAMMA_POS: Helper = {
  name: 'ext_gamma_pos',
  deps: [GAMMA_SERIES],
  wgsl: `fn ext_gamma_pos(x: f32) -> f32 {
  if (x > 35.5) { return x * 1.0e38; }
  var z = x;
  var p = 1.0;
  while (z >= 2.0) {
    z = z - 1.0;
    p = p * z;
  }
  while (z < 1.0) {
    p = p / z;
    z = z + 1.0;
  }
  return p * ext_gamma_1_2(2.0 * z - 3.0);
}`,
};

/**
 * Γ(x). Below −½ by reflection, Γ(x) Γ(−x) = −π / (x sin πx), which
 * needs Γ only at −x (exact; the usual Γ(1 − x) form rounds 1 − x).
 * Small negative x takes the recurrence instead: x sin πx underflows.
 * The division is scaled by 2^-64 (exact): a GPU may divide by Γ(−x)
 * as a product with 1/Γ(−x), which is subnormal, so flushed to zero,
 * once Γ(−x) passes 2^126 (x below −34.6; ticket 0290).
 * Poles: ±inf at 0, inf or NaN at negative integers.
 */
const GAMMA: Helper = {
  name: 'ext_gamma',
  deps: [SINPI, GAMMA_POS],
  wgsl: `fn ext_gamma(x: f32) -> f32 {
  if (x < -0.5) {
    return ((-3.141592653589793 / (x * ext_sinpi(x))) / (ext_gamma_pos(-x) * 5.421010862427522e-20)) * 5.421010862427522e-20;
  }
  return ext_gamma_pos(x);
}`,
};

/**
 * ln Γ(x) minus Stirling's (x − ½) ln x − x + ½ ln 2π, for x ≥ 10:
 * 1/(12x) − 1/(360x³) + 1/(1260x⁵) − 1/(1680x⁷), truncation < 1e-12.
 */
const STIRLING: Helper = {
  name: 'ext_stirling',
  wgsl: `fn ext_stirling(x: f32) -> f32 {
  let w = 1.0 / (x * x);
  return (0.08333333333333333 - w * (0.002777777777777778 - w * (0.0007936507936507937 - w * 0.0005952380952380952))) / x;
}`,
};

/**
 * B(x, y) for x, y ≥ 0, a = min ≤ b = max, s = a + b:
 * - b < 10: Γ(a) Γ(b) / Γ(s), no overflow (s < 20).
 * - otherwise Stirling for Γ(b) / Γ(s), whose ln Γ terms cancel
 *   analytically instead of in f32: Γ(b)/Γ(s) = (b/s)^(b−½) (e/s)^a ·
 *   e^(μ(b) − μ(s)), with ln(b/s) = log1p(−a/s). With a ≥ 10 too, Γ(a)
 *   goes the same way and the e^a factors cancel.
 * The textbook exp(lgamma(a) + lgamma(b) − lgamma(s)) loses
 * |lgamma| × 6e-8 to the cancellation: 1e-5 at a = b = 30.
 */
const BETA_POS: Helper = {
  name: 'ext_beta_pos',
  deps: [GAMMA, LOG1P, STIRLING],
  wgsl: `fn ext_beta_pos(x: f32, y: f32) -> f32 {
  let a = min(x, y);
  let b = max(x, y);
  let s = a + b;
  if (b < 10.0) {
    return ext_gamma(a) * (ext_gamma(b) / ext_gamma(s));
  }
  let q = a / s;
  let e = (b - 0.5) * real_log1p(-q) + ext_stirling(b) - ext_stirling(s);
  if (a < 10.0) {
    return ext_gamma(a) * exp(e) * pow(2.718281828459045 / s, a);
  }
  return sqrt(6.283185307179586 / s) * exp((a - 0.5) * log(q) + e + ext_stirling(a));
}`,
};

/** B(x, y) for every real x and y, by the reflections `beta.ts` uses (ticket 2598). */
const BETA: Helper = {
  name: 'ext_beta',
  deps: [SINPI, BETA_POS],
  wgsl: `fn ext_beta(x: f32, y: f32) -> f32 {
  let a = min(x, y);
  let b = max(x, y);
  if (a >= 0.0) { return ext_beta_pos(a, b); }
  let s = a + b;
  if (b <= 0.0) {
    let sines = ext_sinpi(a) * ext_sinpi(b);
    return 3.141592653589793 * ext_sinpi(s) / (sines * (1.0 - s) * ext_beta_pos(1.0 - a, 1.0 - b));
  }
  if (s > 0.0) {
    return 3.141592653589793 / (ext_sinpi(a) * b * ext_beta_pos(1.0 - a, s));
  }
  let odd = b - 2.0 * floor(0.5 * b) != 0.0;
  if (b == floor(b)) { return select(1.0, -1.0, odd) * ext_beta_pos(b, 1.0 - s); }
  return ext_sinpi(s) / ext_sinpi(a) * ext_beta_pos(b, 1.0 - s);
}`,
};

const DIGAMMA_SERIES = chebyshev('ext_digamma_1_2', DIGAMMA_1_2);

/**
 * ψ(x) for x > 0. Below 1, ψ(x) = ψ(x + 1) − 1/x. Above 6, the
 * asymptotic series to 1/x¹⁰ (truncation < 1e-11). Between, the
 * recurrence down to [1, 2], where ψ(x) = (x − x0) S(x) with x0 its root
 * (split in two f32 parts, so x − x0 is exact to f32 there): relative
 * accuracy holds through the root. lo is written min(lo, |z| + 1),
 * which is lo but not a constant: fast math (Apple's GPU) reassociates
 * (z − hi) − lo into z − (hi + lo) and folds hi + lo, which rounds to hi
 * (ticket 0290; `(z − hi)·S − lo·S` is factored back the same way).
 */
const DIGAMMA_POS: Helper = {
  name: 'ext_digamma_pos',
  deps: [DIGAMMA_SERIES],
  wgsl: `fn ext_digamma_pos(x: f32) -> f32 {
  var z = x;
  var acc = 0.0;
  if (z < 1.0) {
    acc = -1.0 / z;
    z = z + 1.0;
  }
  if (z >= 6.0) {
    let w = 1.0 / (z * z);
    let tail = w * (0.08333333333333333 - w * (0.008333333333333333 - w * (0.003968253968253968 - w * (0.004166666666666667 - w * 0.007575757575757576))));
    return acc + log(z) - 0.5 / z - tail;
  }
  while (z >= 2.0) {
    z = z - 1.0;
    acc = acc + 1.0 / z;
  }
  return acc + ((z - ${lit(DIGAMMA_ROOT_HI)}) - min(${lit(DIGAMMA_ROOT_LO)}, abs(z) + 1.0)) * ext_digamma_1_2(2.0 * z - 3.0);
}`,
};

/**
 * ψ(x). Negative x by reflection, ψ(−y) = ψ(1 + y) + π cot(πy), with
 * cot(πy) from y reduced to [-½, ½] and ψ(1 + y) = ψ(y) + 1/y for y ≥ 1
 * (1 + y would round). Poles at 0 and the negative integers.
 */
const DIGAMMA: Helper = {
  name: 'ext_digamma',
  deps: [DIGAMMA_POS],
  wgsl: `fn ext_digamma(x: f32) -> f32 {
  if (x > 0.0) { return ext_digamma_pos(x); }
  let y = -x;
  let r = y - floor(y + 0.5);
  let c = 3.141592653589793 / tan(3.141592653589793 * r);
  if (y < 1.0) { return ext_digamma_pos(1.0 + y) + c; }
  return ext_digamma_pos(y) + 1.0 / y + c;
}`,
};

/**
 * erfcx(y) = e^(y²) erfc(y) for y ≥ 0: the real case of the Faddeeva
 * kernel (`numerics/faddeeva.ts`, Weideman 1994), w(iy) as a real
 * Horner loop of 18 terms (ticket 1131).
 */
const ERFCX_POS: Helper = {
  name: FADDEEVA_ENTRY.erfcxPos,
  wgsl: FADDEEVA_WGSL[FADDEEVA_ENTRY.erfcxPos],
};

/**
 * erfc(z) for z ≥ 0: e^(−z²) erfcx(z) (ticket 1131; it replaced
 * Numerical Recipes' erfcc, whose license the conventions rule out).
 * erfcx errs by ≤ 1e-9 relative in f64 and 2.6e-7 in f32. exp(−z²) is
 * split as exp(−h²) · exp((h − z)(h + z)) with h = z rounded down to
 * 1/256, so h² is exact in f32 and the rounding of z² (relative error
 * z² × 6e-8, 5e-6 at z = 9) is not amplified; `real_exp`, since a
 * device's `exp(−81)` built-in may carry 81 × 6e-8 (ticket 0290). Zero
 * past 10 (f32 underflows at 9.2).
 */
const ERFC_POS: Helper = {
  name: 'ext_erfc_pos',
  deps: [EXP, ERFCX_POS],
  wgsl: `fn ext_erfc_pos(z: f32) -> f32 {
  if (z > 10.0) { return 0.0; }
  let h = floor(z * 256.0) / 256.0;
  return real_exp(-h * h) * (real_exp((h - z) * (h + z)) * faddeeva_erfcx_pos(z));
}`,
};

/** erfc(x); 2 − erfc(−x) for negative x, which does not cancel. */
const ERFC: Helper = {
  name: 'ext_erfc',
  deps: [ERFC_POS],
  wgsl: `fn ext_erfc(x: f32) -> f32 {
  if (x < 0.0) { return 2.0 - ext_erfc_pos(-x); }
  return ext_erfc_pos(x);
}`,
};

/**
 * erf(x). Below |x| = ½ the Maclaurin series to x¹⁵ (truncation < 1e-9
 * relative), so erf keeps relative accuracy near 0, where 1 − erfc
 * would cancel; above, 1 − erfc(|x|) with its sign.
 */
const ERF: Helper = {
  name: 'ext_erf',
  deps: [ERFC_POS],
  wgsl: `fn ext_erf(x: f32) -> f32 {
  if (abs(x) < 0.5) {
    let w = x * x;
    return x * 1.1283791670955126 * (1.0 - w * (0.3333333333333333 - w * (0.1 - w * (0.023809523809523808 - w * (0.004629629629629629 - w * (0.0007575757575757576 - w * (0.00010683760683760684 - w * 0.000013227513227513228)))))));
  }
  return sign(x) * (1.0 - ext_erfc_pos(abs(x)));
}`,
};

export const GAMMA_SHADERS: Record<string, ShaderImpl> = {
  gamma: helperCall(GAMMA),
  beta: helperCall(BETA),
  digamma: helperCall(DIGAMMA),
  erf: helperCall(ERF),
  erfc: helperCall(ERFC),
};

// ── Bessel functions of order 0 and 1 (ticket 0281) ─────────────────
//
// Below |x| = 8, series in t = x²/32 − 1 (y = x² on [0, 64]) for the
// entire parts: J0 = A, J1 = x B, Y0 = (2/π) ln(x) J0 + C,
// Y1 = (2/π)(ln(x) J1 − 1/x) + x D. From 8 on, modulus and phase,
// Jn = M cos θ and Yn = M sin θ with θ = x − (2n + 1)π/4 + Q/x and
// M = P/√x, P and Q series in t = 128/x² − 1. The large x is reduced
// mod 2π exactly before the small phase terms are added, so cos keeps
// its absolute accuracy out to |x| ≈ 4e5.

const J0_NEAR = chebyshev('ext_bessel_j0_near', BESSEL_J0_NEAR);
const J1_NEAR = chebyshev('ext_bessel_j1_near', BESSEL_J1_NEAR);
const Y0_NEAR = chebyshev('ext_bessel_y0_near', BESSEL_Y0_NEAR);
const Y1_NEAR = chebyshev('ext_bessel_y1_near', BESSEL_Y1_NEAR);
const MODULUS_0 = chebyshev('ext_bessel0_modulus', BESSEL_0_MODULUS);
const PHASE_0 = chebyshev('ext_bessel0_phase', BESSEL_0_PHASE);
const MODULUS_1 = chebyshev('ext_bessel1_modulus', BESSEL_1_MODULUS);
const PHASE_1 = chebyshev('ext_bessel1_phase', BESSEL_1_PHASE);

/**
 * x mod 2π in [−π, π], Cody–Waite: 2π = 6.28125 + mid + lo, and
 * n · 6.28125 is exact in f32 while n < 2^16. (Apple's GPU leaves this
 * split alone: hiding mid and lo from constant folding, as `digamma`
 * must, changed nothing in the device check; ticket 0290.)
 */
export const REM_2PI: Helper = {
  name: 'ext_rem_2pi',
  wgsl: `fn ext_rem_2pi(x: f32) -> f32 {
  let n = floor(x * 0.15915494309189535 + 0.5);
  return ((x - n * 6.28125) - n * ${lit(TWO_PI_MID)}) - n * ${lit(TWO_PI_LO)};
}`,
};

/** M cos(x − phase + q/x), M = m/√x, for x ≥ 8. */
const BESSEL_FAR: Helper = {
  name: 'ext_bessel_far',
  deps: [REM_2PI],
  wgsl: `fn ext_bessel_far(x: f32, m: f32, q: f32, phase: f32) -> f32 {
  return m * inverseSqrt(x) * cos(ext_rem_2pi(x) - phase + q / x);
}`,
};

const BESSEL_J0: Helper = {
  name: 'ext_besselj0',
  deps: [J0_NEAR, MODULUS_0, PHASE_0, BESSEL_FAR],
  wgsl: `fn ext_besselj0(x: f32) -> f32 {
  let a = abs(x);
  if (a < 8.0) { return ext_bessel_j0_near(a * a / 32.0 - 1.0); }
  let t = 128.0 / (a * a) - 1.0;
  return ext_bessel_far(a, ext_bessel0_modulus(t), ext_bessel0_phase(t), 0.7853981633974483);
}`,
};

const BESSEL_J1: Helper = {
  name: 'ext_besselj1',
  deps: [J1_NEAR, MODULUS_1, PHASE_1, BESSEL_FAR],
  wgsl: `fn ext_besselj1(x: f32) -> f32 {
  let a = abs(x);
  if (a < 8.0) { return x * ext_bessel_j1_near(a * a / 32.0 - 1.0); }
  let t = 128.0 / (a * a) - 1.0;
  return sign(x) * ext_bessel_far(a, ext_bessel1_modulus(t), ext_bessel1_phase(t), 2.356194490192345);
}`,
};

/** Y0: −inf at 0, NaN (indeterminate in WGSL) below, like stdlib. */
const BESSEL_Y0: Helper = {
  name: 'ext_bessely0',
  deps: [BESSEL_J0, Y0_NEAR],
  wgsl: `fn ext_bessely0(x: f32) -> f32 {
  if (x < 8.0) {
    return 0.6366197723675814 * log(x) * ext_besselj0(x) + ext_bessel_y0_near(x * x / 32.0 - 1.0);
  }
  let t = 128.0 / (x * x) - 1.0;
  return ext_bessel_far(x, ext_bessel0_modulus(t), ext_bessel0_phase(t), 2.356194490192345);
}`,
};

/** Y1: −inf at 0 (where ln(x) J1(x) is 0 · inf), NaN below. */
const BESSEL_Y1: Helper = {
  name: 'ext_bessely1',
  deps: [BESSEL_J1, Y1_NEAR],
  wgsl: `fn ext_bessely1(x: f32) -> f32 {
  if (x == 0.0) { return -1.0 / x; }
  if (x < 8.0) {
    return 0.6366197723675814 * (log(x) * ext_besselj1(x) - 1.0 / x) + x * ext_bessel_y1_near(x * x / 32.0 - 1.0);
  }
  let t = 128.0 / (x * x) - 1.0;
  return ext_bessel_far(x, ext_bessel1_modulus(t), ext_bessel1_phase(t), 3.9269908169872414);
}`,
};

export const BESSEL_SHADERS: Record<string, ShaderImpl> = {
  besselj0: helperCall(BESSEL_J0),
  besselj1: helperCall(BESSEL_J1),
  bessely0: helperCall(BESSEL_Y0),
  bessely1: helperCall(BESSEL_Y1),
};

/** Every extended function with a shader implementation, by name. */
export const EXTENDED_SHADERS: Record<string, ShaderImpl> = {
  ...GAMMA_SHADERS,
  ...BESSEL_SHADERS,
};
