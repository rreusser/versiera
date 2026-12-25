/**
 * Digamma ψ, trigamma ψ₁, beta B and Dirichlet eta η for complex
 * arguments (ticket 1099), and real ψ₁, ζ and η for the GPU. Plain
 * kernels: JS on `{ re, im }` pairs (f64, the reference) and WGSL as
 * exported text (f32, the same algorithms with shorter series). The
 * registration lives outside `numerics/`, in `../gamma-family.ts`.
 *
 * Written here from the textbook formulas (DLMF §5.5, §5.11, §5.12, §5.15,
 * §25.2); no code is ported.
 *
 * Dependencies. ln Γ and ζ are ticket 0297's (`../complex.ts`): the JS
 * through the two functions imported below, and the WGSL by helper name
 * (`WGSL_EXTERNALS`), which the adapter resolves from the helpers that
 * `gamma(complex)` and `riemannZeta(complex)` already declare. Ticket
 * 1109 moves those into `numerics/`.
 *
 * ## ψ(z)
 *
 * For Re z ≥ ½: the recurrence ψ(z) = ψ(z + 1) − 1/z until |z| ≥ R, then
 *
 *   ψ(z) ~ ln z − 1/(2z) − Σ_k B_2k / (2k z^2k).
 *
 * JS: R = 10, seven terms (truncation < 1e-17). WGSL: R = 6, five terms
 * (< 2e-11). Below Re z = ½, the reflection ψ(z) = ψ(1 − z) − π cot πz.
 *
 * π cot πz is written so that it neither overflows for large |Im z| nor
 * loses the pole: with r = Re z reduced to [−½, ½] (exact), t = 2π Im z,
 * e = e^−|t| and m = 1 − e (by expm1),
 *
 *   cot πz = (2e sin 2πr − i sgn(t) m (1 + e)) / (m² + 4e sin² πr),
 *
 * which is the usual (sin 2x − i sinh 2y)/(cosh 2y − cos 2x) multiplied
 * through by 2e^−|t|. The denominator is a sum of squares, so it has no
 * cancellation near the poles.
 *
 * ## ψ₁(z)
 *
 * The same shape: ψ₁(z) = ψ₁(z + 1) + 1/z² up to |z| ≥ R, then
 * ψ₁(z) ~ 1/z + 1/(2z²) + Σ_k B_2k / z^(2k+1) (JS eight terms, WGSL
 * five), and below Re z = ½ the reflection
 * ψ₁(z) = π² / sin² πz − ψ₁(1 − z), with sin πz = w / 2e, e = e^−π|Im z|,
 * w = sin πr (1 + e²) + i sgn(Im z) cos πr (1 − e²): no overflow, and
 * the sign of the integer shift squares away.
 *
 * ## B(a, b)
 *
 * exp(ln Γ(a) + ln Γ(b) − ln Γ(a + b)), on whatever branch ln Γ returns
 * (only the exponential is used). The cancellation costs |ln Γ| × ε:
 * about 1e-14 relative in f64 for |a|, |b| ≤ 30, and |ln Γ| × 6e-8 in
 * f32 (5e-6 near |a + b| = 50). At a pole of Γ(a) or Γ(b) the result is
 * infinite or NaN, as Γ's; where Γ(a + b) has a pole too (B(−1, 1) = −1,
 * a removable singularity on a set of points) it is NaN.
 *
 * ## η(s)
 *
 * η(s) = (1 − 2^(1−s)) ζ(s), the factor as −expm1((1 − s) ln 2) so that
 * it keeps its relative accuracy near s = 1, where it cancels ζ's pole.
 * At s = 1 exactly, η = ln 2. The factor's zeros off the axis,
 * s = 1 + 2πik/ln 2, are η's zeros there; ζ is finite at them.
 *
 * ## Real ζ(x) and η(x), WGSL (ticket 1191)
 *
 * Three ranges, each with a short fixed cost, as functions of m = x − 1:
 *
 * - 0 ≤ x ≤ 2: the Laurent series at the pole (DLMF 25.2.4),
 *   ζ(x) = 1/m + Σ_n (−1)^n γ_n m^n / n!, to n = 9. A direct sum would
 *   cancel a number near N against −N here.
 * - x > 2: Euler–Maclaurin with N = 5 and three Bernoulli terms; 1 past 30.
 * - x < 0: the functional equation, with s = 1 − x,
 *   ζ(x) = 2 (2π)^−s Γ(s) sin(πx/2) ζ(s). Stirling's series gives
 *   (2π)^−s Γ(s) at once (from s ≥ 4, by the recurrence below it), whose
 *   exponent s ln(s / 2πe) stays small where ln Γ(s) alone does not:
 *   4 against 42 at x = −20. ζ(s) is called with m = −x, which is exact,
 *   so nothing is lost beside x = 0; the sine's argument is reduced
 *   exactly, so ζ keeps its relative accuracy beside its zeros.
 *
 * η(x) = −expm1(−m ln 2) ζ(x), and ln 2 at x = 1.
 */

import { cinv as inv, complexLogGamma, complexZeta } from '../complex.js';

export interface Complex {
  re: number;
  im: number;
}

// ── Constants shared by both forms ──────────────────────────────────

/** B_2k / (2k), k = 1 … 8: ψ's asymptotic series. */
const PSI_SERIES = [
  1 / 12,
  -1 / 120,
  1 / 252,
  -1 / 240,
  1 / 132,
  -691 / 32760,
  1 / 12,
  -3617 / 8160,
];
/** B_2k, k = 1 … 8: ψ₁'s asymptotic series. */
const TRIGAMMA_SERIES = [1 / 6, -1 / 30, 1 / 42, -1 / 30, 5 / 66, -691 / 2730, 7 / 6, -3617 / 510];

/** Recurrence threshold and series length, JS (f64). */
const JS_SHIFT = 10;
const JS_PSI_TERMS = 7;
const JS_TRIGAMMA_TERMS = 8;
/** The same, WGSL (f32). */
const GPU_SHIFT = 6;
const GPU_PSI_TERMS = 5;
const GPU_TRIGAMMA_TERMS = 5;

const PI = Math.PI;
const LN_2 = Math.LN2;

// ── JS (f64) ────────────────────────────────────────────────────────

function c(re: number, im: number): Complex {
  return { re, im };
}
function add(a: Complex, b: Complex): Complex {
  return c(a.re + b.re, a.im + b.im);
}
function sub(a: Complex, b: Complex): Complex {
  return c(a.re - b.re, a.im - b.im);
}
function mul(a: Complex, b: Complex): Complex {
  return c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
function scale(k: number, a: Complex): Complex {
  return c(k * a.re, k * a.im);
}
function log(z: Complex): Complex {
  return c(Math.log(Math.hypot(z.re, z.im)), Math.atan2(z.im, z.re));
}
function exp(z: Complex): Complex {
  const e = Math.exp(z.re);
  return c(e * Math.cos(z.im), e * Math.sin(z.im));
}
/** e^z − 1, accurate near 0. */
function expm1(z: Complex): Complex {
  const h = Math.sin(0.5 * z.im);
  return c(Math.expm1(z.re) * Math.cos(z.im) - 2 * h * h, Math.exp(z.re) * Math.sin(z.im));
}
/** Σ coeffs[k] w^k (k from 0), by Horner. */
function poly(coeffs: number[], n: number, w: Complex): Complex {
  let p = c(coeffs[n - 1], 0);
  for (let k = n - 2; k >= 0; k--) p = add(c(coeffs[k], 0), mul(w, p));
  return p;
}

/** π cot(πz), finite for every |Im z|; non-finite at the integers. */
export function piCotPi(z: Complex): Complex {
  const r = z.re - Math.round(z.re);
  const t = 2 * PI * Math.abs(z.im);
  const e = Math.exp(-t);
  const m = -Math.expm1(-t);
  const s = Math.sin(PI * r);
  // Scaled where the squares are subnormal, very near an integer (ticket 2594).
  const size = Math.max(m, Math.abs(s));
  const k = size < 1e-150 ? size : 1;
  const d = (m / k) ** 2 + 4 * e * (s / k) ** 2;
  return c(
    (PI * 2 * e * Math.sin(2 * PI * r)) / k / d / k,
    (-PI * Math.sign(z.im) * m * (1 + e)) / k / d / k
  );
}

/** π² / sin²(πz), finite for every |Im z|; non-finite at the integers. */
export function piCsc2Pi(z: Complex): Complex {
  const r = z.re - Math.round(z.re);
  const a = PI * Math.abs(z.im);
  const e = Math.exp(-a);
  const w = c(
    Math.sin(PI * r) * (1 + e * e),
    Math.sign(z.im) * Math.cos(PI * r) * -Math.expm1(-2 * a)
  );
  // Divided, then squared: w² may be subnormal where the result is finite.
  const q = scale(2 * PI * e, inv(w));
  return mul(q, q);
}

function digammaRight(z0: Complex): Complex {
  let z = z0;
  let acc = c(0, 0);
  while (z.re * z.re + z.im * z.im < JS_SHIFT * JS_SHIFT) {
    acc = sub(acc, inv(z));
    z = c(z.re + 1, z.im);
  }
  const r = inv(z);
  const w = mul(r, r);
  const tail = mul(w, poly(PSI_SERIES, JS_PSI_TERMS, w));
  return sub(add(acc, log(z)), add(scale(0.5, r), tail));
}

/** ψ(z) = Γ′(z)/Γ(z). Poles at 0, −1, −2, …. */
export function complexDigamma(z: Complex): Complex {
  if (z.re >= 0.5) return digammaRight(z);
  return sub(digammaRight(c(1 - z.re, -z.im)), piCotPi(z));
}

function trigammaRight(z0: Complex): Complex {
  let z = z0;
  let acc = c(0, 0);
  while (z.re * z.re + z.im * z.im < JS_SHIFT * JS_SHIFT) {
    const r = inv(z);
    acc = add(acc, mul(r, r));
    z = c(z.re + 1, z.im);
  }
  const r = inv(z);
  const w = mul(r, r);
  const tail = mul(mul(r, w), poly(TRIGAMMA_SERIES, JS_TRIGAMMA_TERMS, w));
  return add(add(acc, r), add(scale(0.5, w), tail));
}

/** ψ₁(z) = ψ′(z). Double poles at 0, −1, −2, …. */
export function complexTrigamma(z: Complex): Complex {
  if (z.re >= 0.5) return trigammaRight(z);
  return sub(piCsc2Pi(z), trigammaRight(c(1 - z.re, -z.im)));
}

/** B(a, b) = Γ(a) Γ(b) / Γ(a + b). */
export function complexBeta(a: Complex, b: Complex): Complex {
  const la = complexLogGamma(a);
  const lb = complexLogGamma(b);
  const ls = complexLogGamma(c(a.re + b.re, a.im + b.im));
  return exp(sub(add(la, lb), ls));
}

/** η(s) = Σ (−1)^(n−1) n^−s = (1 − 2^(1−s)) ζ(s), entire. */
export function complexDirichletEta(s: Complex): Complex {
  if (s.re === 1 && s.im === 0) return c(LN_2, 0);
  const f = scale(-1, expm1(c((1 - s.re) * LN_2, -s.im * LN_2)));
  return mul(f, complexZeta(s));
}

// ── WGSL (f32) ──────────────────────────────────────────────────────

/** A WGSL helper: its name, its text, the helpers it calls by name. */
export interface WgslHelper {
  name: string;
  wgsl: string;
  deps: string[];
}

/**
 * Helpers these call but do not define: ticket 0297's, from
 * `../complex.ts` (`ext_rem_2pi` and math's `real_exp` come with
 * them).
 */
export const WGSL_EXTERNALS = [
  'ext_cmul',
  'ext_cdiv',
  'ext_cexp',
  'ext_clog',
  'ext_clgamma',
  'ext_czeta',
  'ext_rem_2pi',
  'real_exp',
] as const;

/** A WGSL f32 literal for `x`, always with a decimal point or exponent. */
function lit(x: number): string {
  const s = String(x);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

/** WGSL Horner for Σ coeffs[k] w^k over complex w (a `vec2<f32>`). */
function wgslPoly(coeffs: number[], n: number, w: string): string {
  let p = `vec2<f32>(${lit(coeffs[n - 1])}, 0.0)`;
  for (let k = n - 2; k >= 0; k--) {
    p = `vec2<f32>(${lit(coeffs[k])}, 0.0) + ext_cmul(${w}, ${p})`;
  }
  return p;
}

/** Scalar Horner for Σ coeffs[k] w^k. */
function wgslPolyReal(coeffs: number[], n: number, w: string): string {
  let p = lit(coeffs[n - 1]);
  for (let k = n - 2; k >= 0; k--) p = `${lit(coeffs[k])} + ${w} * (${p})`;
  return p;
}

/**
 * e^x − 1 in f32: Taylor to x¹¹ below |x| = ½ (relative error < 1e-12),
 * real_exp(x) − 1 above.
 */
const EXPM1: WgslHelper = {
  name: 'ext_gf_expm1',
  deps: ['real_exp'],
  wgsl: `fn ext_gf_expm1(x: f32) -> f32 {
  if (abs(x) < 0.5) {
    return x * (1.0 + x / 2.0 * (1.0 + x / 3.0 * (1.0 + x / 4.0 * (1.0 + x / 5.0 * (1.0 + x / 6.0 * (1.0 + x / 7.0 * (1.0 + x / 8.0 * (1.0 + x / 9.0 * (1.0 + x / 10.0 * (1.0 + x / 11.0))))))))));
  }
  return real_exp(x) - 1.0;
}`,
};

/** e^z − 1, the phase reduced mod 2π first. */
const CEXPM1: WgslHelper = {
  name: 'ext_gf_cexpm1',
  deps: ['ext_gf_expm1', 'real_exp', 'ext_rem_2pi'],
  wgsl: `fn ext_gf_cexpm1(z: vec2<f32>) -> vec2<f32> {
  let y = ext_rem_2pi(z.y);
  let h = sin(0.5 * y);
  return vec2<f32>(ext_gf_expm1(z.x) * cos(y) - 2.0 * h * h, real_exp(z.x) * sin(y));
}`,
};

const PICOT: WgslHelper = {
  name: 'ext_gf_picot',
  deps: ['ext_gf_expm1'],
  wgsl: `fn ext_gf_picot(z: vec2<f32>) -> vec2<f32> {
  let r = z.x - floor(z.x + 0.5);
  let t = ${lit(2 * PI)} * abs(z.y);
  let e = exp(-t);
  let m = -ext_gf_expm1(-t);
  let s = sin(${lit(PI)} * r);
  let k = exp2(floor(log2(max(m, abs(s)))));
  let p = m / k;
  let q = s / k;
  let d = p * p + 4.0 * e * q * q;
  return vec2<f32>(${lit(2 * PI)} * e * sin(${lit(2 * PI)} * r), ${lit(-PI)} * sign(z.y) * m * (1.0 + e)) / k / d / k;
}`,
};

const PICSC2: WgslHelper = {
  name: 'ext_gf_picsc2',
  deps: ['ext_gf_expm1', 'ext_cmul', 'ext_cdiv'],
  wgsl: `fn ext_gf_picsc2(z: vec2<f32>) -> vec2<f32> {
  let r = z.x - floor(z.x + 0.5);
  let a = ${lit(PI)} * abs(z.y);
  let e = exp(-a);
  let w = vec2<f32>(sin(${lit(PI)} * r) * (1.0 + e * e), -sign(z.y) * cos(${lit(PI)} * r) * ext_gf_expm1(-2.0 * a));
  let q = ext_cdiv(vec2<f32>(${lit(2 * PI)} * e, 0.0), w);
  return ext_cmul(q, q);
}`,
};

const DIGAMMA_RIGHT: WgslHelper = {
  name: 'ext_cdigamma_right',
  deps: ['ext_cmul', 'ext_cdiv', 'ext_clog'],
  wgsl: `fn ext_cdigamma_right(z0: vec2<f32>) -> vec2<f32> {
  var z = z0;
  var acc = vec2<f32>(0.0, 0.0);
  for (var k = 0; k < ${GPU_SHIFT}; k = k + 1) {
    if (dot(z, z) >= ${lit(GPU_SHIFT * GPU_SHIFT)}) { break; }
    acc = acc - ext_cdiv(vec2<f32>(1.0, 0.0), z);
    z = z + vec2<f32>(1.0, 0.0);
  }
  let r = ext_cdiv(vec2<f32>(1.0, 0.0), z);
  let w = ext_cmul(r, r);
  let tail = ext_cmul(w, ${wgslPoly(PSI_SERIES, GPU_PSI_TERMS, 'w')});
  return acc + ext_clog(z) - 0.5 * r - tail;
}`,
};

const DIGAMMA: WgslHelper = {
  name: 'ext_cdigamma',
  deps: ['ext_cdigamma_right', 'ext_gf_picot'],
  wgsl: `fn ext_cdigamma(z: vec2<f32>) -> vec2<f32> {
  if (z.x >= 0.5) { return ext_cdigamma_right(z); }
  return ext_cdigamma_right(vec2<f32>(1.0 - z.x, -z.y)) - ext_gf_picot(z);
}`,
};

const TRIGAMMA_RIGHT: WgslHelper = {
  name: 'ext_ctrigamma_right',
  deps: ['ext_cmul', 'ext_cdiv'],
  wgsl: `fn ext_ctrigamma_right(z0: vec2<f32>) -> vec2<f32> {
  var z = z0;
  var acc = vec2<f32>(0.0, 0.0);
  for (var k = 0; k < ${GPU_SHIFT}; k = k + 1) {
    if (dot(z, z) >= ${lit(GPU_SHIFT * GPU_SHIFT)}) { break; }
    let i = ext_cdiv(vec2<f32>(1.0, 0.0), z);
    acc = acc + ext_cmul(i, i);
    z = z + vec2<f32>(1.0, 0.0);
  }
  let r = ext_cdiv(vec2<f32>(1.0, 0.0), z);
  let w = ext_cmul(r, r);
  let tail = ext_cmul(ext_cmul(r, w), ${wgslPoly(TRIGAMMA_SERIES, GPU_TRIGAMMA_TERMS, 'w')});
  return acc + r + 0.5 * w + tail;
}`,
};

const TRIGAMMA: WgslHelper = {
  name: 'ext_ctrigamma',
  deps: ['ext_ctrigamma_right', 'ext_gf_picsc2'],
  wgsl: `fn ext_ctrigamma(z: vec2<f32>) -> vec2<f32> {
  if (z.x >= 0.5) { return ext_ctrigamma_right(z); }
  return ext_gf_picsc2(z) - ext_ctrigamma_right(vec2<f32>(1.0 - z.x, -z.y));
}`,
};

const BETA: WgslHelper = {
  name: 'ext_cbeta',
  deps: ['ext_cexp', 'ext_clgamma'],
  wgsl: `fn ext_cbeta(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return ext_cexp(ext_clgamma(a) + ext_clgamma(b) - ext_clgamma(a + b));
}`,
};

const ETA: WgslHelper = {
  name: 'ext_ceta',
  deps: ['ext_gf_cexpm1', 'ext_cmul', 'ext_czeta'],
  wgsl: `fn ext_ceta(s: vec2<f32>) -> vec2<f32> {
  if (s.x == 1.0 && s.y == 0.0) { return vec2<f32>(${lit(LN_2)}, 0.0); }
  let f = -ext_gf_cexpm1(vec2<f32>((1.0 - s.x) * ${lit(LN_2)}, -s.y * ${lit(LN_2)}));
  return ext_cmul(f, ext_czeta(s));
}`,
};

/**
 * Real ψ₁(x) in f32, the pared-down real form of the complex kernel:
 * the recurrence to x ≥ 6 and five series terms for x > 0, the
 * reflection ψ₁(x) = π²/sin²(πx) − ψ₁(1 − x) below.
 */
const REAL_TRIGAMMA_POS: WgslHelper = {
  name: 'ext_trigamma_pos',
  deps: [],
  wgsl: `fn ext_trigamma_pos(x: f32) -> f32 {
  var z = x;
  var acc = 0.0;
  while (z < ${lit(GPU_SHIFT)}) {
    acc = acc + 1.0 / (z * z);
    z = z + 1.0;
  }
  let r = 1.0 / z;
  let w = r * r;
  return acc + r + 0.5 * w + r * w * (${wgslPolyReal(TRIGAMMA_SERIES, GPU_TRIGAMMA_TERMS, 'w')});
}`,
};

const REAL_TRIGAMMA: WgslHelper = {
  name: 'ext_trigamma',
  deps: ['ext_trigamma_pos'],
  wgsl: `fn ext_trigamma(x: f32) -> f32 {
  if (x > 0.0) { return ext_trigamma_pos(x); }
  let s = sin(${lit(PI)} * (x - floor(x + 0.5)));
  return ${lit(PI * PI)} / (s * s) - ext_trigamma_pos(1.0 - x);
}`,
};

/** (−1)^n γ_n / n!, n = 0 … 9, γ_n the Stieltjes constants. */
const STIELTJES_SERIES = [
  0.5772156649015329, -0.0728158454836767, -0.009690363192872318, 0.002053834420303346,
  0.0023253700654673, 0.000793323817301063, -0.0002387693454300872, -0.0005272895670578,
  -0.000352123353803, -0.0000343947744181,
].map((g, n) => {
  let f = 1;
  for (let k = 1; k <= n; k++) f *= -k;
  return g / f;
});

/** ζ(1 + m) for m ≥ −1. */
const REAL_ZETA_POS: WgslHelper = {
  name: 'ext_zeta_pos',
  deps: [],
  wgsl: `fn ext_zeta_pos(m: f32) -> f32 {
  if (m <= 1.0) { return 1.0 / m + (${wgslPolyReal(STIELTJES_SERIES, STIELTJES_SERIES.length, 'm')}); }
  if (m > 29.0) { return 1.0; }
  let x = m + 1.0;
  let b = (x + 3.0) * (x + 4.0) / 1050.0;
  let a = (x + 1.0) * (x + 2.0) / 1500.0;
  let tail = 5.0 / m + 0.5 + x / 60.0 * (1.0 - a * (1.0 - b));
  return 1.0 + (exp2(-x) + (exp2(-x * ${lit(Math.log2(3))}) + (exp2(-2.0 * x) + exp2(-x * ${lit(Math.log2(5))}) * tail)));
}`,
};

const REAL_ZETA: WgslHelper = {
  name: 'ext_zeta',
  deps: ['ext_zeta_pos', 'real_exp'],
  wgsl: `fn ext_zeta(x: f32) -> f32 {
  if (!(x < 0.0)) { return ext_zeta_pos(x - 1.0); }
  let n = floor(0.5 * x + 0.5);
  let r = 0.5 * x - n;
  if (r == 0.0) { return 0.0; }
  var sine = sin(${lit(PI)} * r);
  if (n != 2.0 * floor(0.5 * n)) { sine = -sine; }
  let s = 1.0 - x;
  var z = s;
  var p = 1.0;
  while (z < 4.0) {
    p = p * z / ${lit(2 * PI)};
    z = z + 1.0;
  }
  let w = 1.0 / (z * z);
  let series = (${lit(1 / 12)} - w * (${lit(1 / 360)} - w * (${lit(1 / 1260)} - w * ${lit(1 / 1680)}))) / z;
  let g = sqrt(${lit(2 * PI)} / z) * real_exp(z * log(z / ${lit(2 * PI * Math.E)}) + series) / p;
  return 2.0 * g * sine * ext_zeta_pos(-x);
}`,
};

const REAL_ETA: WgslHelper = {
  name: 'ext_eta',
  deps: ['ext_gf_expm1', 'ext_zeta'],
  wgsl: `fn ext_eta(x: f32) -> f32 {
  if (x == 1.0) { return ${lit(LN_2)}; }
  return -ext_gf_expm1((1.0 - x) * ${lit(LN_2)}) * ext_zeta(x);
}`,
};

/** Every helper defined here, by name. */
export const WGSL_HELPERS: Record<string, WgslHelper> = Object.fromEntries(
  [
    EXPM1,
    CEXPM1,
    PICOT,
    PICSC2,
    DIGAMMA_RIGHT,
    DIGAMMA,
    TRIGAMMA_RIGHT,
    TRIGAMMA,
    BETA,
    ETA,
    REAL_TRIGAMMA_POS,
    REAL_TRIGAMMA,
    REAL_ZETA_POS,
    REAL_ZETA,
    REAL_ETA,
  ].map(h => [h.name, h])
);

/** The entry point of each function, by its Versiera name. */
export const WGSL_ENTRY = {
  complex: {
    digamma: 'ext_cdigamma',
    trigamma: 'ext_ctrigamma',
    beta: 'ext_cbeta',
    dirichletEta: 'ext_ceta',
  },
  real: {
    trigamma: 'ext_trigamma',
    riemannZeta: 'ext_zeta',
    dirichletEta: 'ext_eta',
  },
} as const;
