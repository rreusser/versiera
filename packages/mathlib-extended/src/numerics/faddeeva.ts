/**
 * The Faddeeva function w(z) = e^(−z²) erfc(−iz), and from it erf, erfc
 * and the Fresnel integrals C, S over ℂ (ticket 1100), and erfi and
 * Dawson's F, real and complex (ticket 1130). A standalone
 * numerics module: plain JS kernels on [re, im] pairs (f64) and their
 * WGSL (f32) as strings, one algorithm written twice. It imports
 * nothing; `../complex-erf.ts` registers it with Versiera.
 *
 * Written for Versiera from the published algorithms (no code ported):
 * J. A. C. Weideman, "Computation of the complex error function", SIAM
 * J. Numer. Anal. 31 (1994) 1497–1518; DLMF §7 (https://dlmf.nist.gov/7).
 *
 * ## w(z)
 *
 * Weideman's rational approximation in the upper half plane:
 *
 *   w(z) ≈ 2 p(Z) / (L − iz)² + 1 / (√π (L − iz)),  Z = (L + iz)/(L − iz),
 *
 * p a polynomial of degree N − 1 whose coefficients are the cosine
 * transform of e^(−t²)(L² + t²) at t = L tan(θ/2), L = √(N/√2), computed
 * when the module loads (`weideman`), not tabulated. |Z| ≤ 1 for
 * Im z ≥ 0, so Horner's rule is stable and the error is uniform in |z|:
 * no asymptotic switch is needed out to |z| = 1e4 and beyond. N = 40 in
 * JS (relative error ≤ 5e-15 against mpmath), N = 16 in WGSL (≤ 3e-7,
 * below what f32 arithmetic adds).
 *
 * The lower half plane is the reflection w(z) = 2e^(−z²) − w(−z), which
 * grows like e^(y² − x²) and overflows there honestly. Near w's zeros
 * (all in the lower half plane) the subtraction keeps absolute, not
 * relative, accuracy.
 *
 * ## erf, erfc
 *
 * For Re z ≥ 0, iz is in the upper half plane and
 *
 *   erfc(z) = e^(−z²) w(iz) = exp(−z² + ln w(iz)),
 *
 * through the logarithm so that e^(−z²) cannot overflow where the
 * product does not (|w| ≤ 1 there). Re z < 0 by erfc(z) = 2 − erfc(−z)
 * and erf(−z) = −erf(z); erf = 1 − erfc. Inside |z| < 1, where 1 − erfc
 * would cancel, erf is its Maclaurin series (18 terms, < 1e-17). −z² is
 * formed as −(x − y)(x + y) − 2ixy, exact near the diagonals where
 * |e^(−z²)| = 1. On the real axis erf and erfc come out exactly real.
 *
 * ## Fresnel C, S
 *
 * With ζ∓ = (√π/2)(1 ∓ i) z (DLMF 7.5.7, on both rotations of z):
 *
 *   C(z) = ¼ [(1 + i) erf(ζ−) + (1 − i) erf(ζ+)],
 *   S(z) = ¼ [(1 − i) erf(ζ−) + (1 + i) erf(ζ+)].
 *
 * Inside |z| < 1.2, where the two terms of S cancel (S ~ πz³/6 against
 * terms of size |z|), both are their Maclaurin series (14 terms).
 *
 * The real kernel (`fresnelReal`, the WGSL `faddeeva_fresnel_real`)
 * gives (C(x), S(x)) for real x at the cost of one w: the series inside
 * |x| < 1.2, and outside, as ζ+ = conj ζ− there,
 *
 *   C + iS = ½(1 + i)(1 − e^(iπx²/2) w((√π/2)(1 + i)|x|)),
 *
 * C and S odd.
 *
 * ## erfi, Dawson's F
 *
 * erfi(z) = −i erf(iz), the complex erf on the rotated argument. The
 * Dawson function (DLMF 7.2.5, 7.5.1)
 *
 *   F(z) = e^(−z²) ∫₀ᶻ e^(t²) dt = (√π/2) e^(−z²) erfi(z)
 *        = (√π/2) i (e^(−z²) − w(z)),
 *
 * w for Im z ≥ 0 and F(−z) = −F(z) below, so the lower half plane's
 * reflection, which grows, is never formed. Inside |z| < 1, where
 * e^(−z²) − w(z) cancels (F(z) ~ z against terms of size 1), F is its
 * Maclaurin series Σ (−2z²)ⁿ z / (2n + 1)!! (18 terms, < 1e-17).
 *
 * The real kernels (`dawsonReal`, the WGSL `faddeeva_dawson_real`, and
 * `erfiReal`, `faddeeva_erfi_real`) need no complex arithmetic. For real
 * x, Z = (L + ix)/(L − ix) = e^(iθ) is on the unit circle, with
 * cos θ = (L² − x²)/(L² + x²) and sin θ = 2Lx/(L² + x²), and
 * 1/(L − ix)² = Z/(L² + x²), so Weideman's formula's imaginary part is a
 * sine series,
 *
 *   F(x) = (√π/2) Im w(x) = (√π Σ aₙ sin((n + 1)θ) + x/2) / (L² + x²),
 *
 * summed by Clenshaw's recurrence with no trigonometric call. Inside
 * |x| < 1 the series above; past |x| = 12 (JS) or 10 (WGSL) the
 * asymptotic series F ~ (1/2x) Σ (2n − 1)!! / (2x²)ⁿ, truncated far
 * below rounding (L² + x² would overflow out there). On the real axis
 * Weideman's approximation is less accurate than on the imaginary one:
 * the JS's N = 40 gives ≤ 5e-15 relative, and the WGSL has its own
 * N = 20 and L = 4 (exact in f32): 5e-9 relative in f64, against 3e-7
 * for the complex kernel's N = 16; ≤ 5e-7 in f32.
 *
 * erfi(x) = (2/√π) e^(x²) F(x), with e^(x²) = (e^(h²/2) e^((x − h)(x + h)/2))²,
 * h = x rounded down to 2⁻²⁰ (2⁻⁸ in WGSL) so that h² is exact: the
 * rounding of x² (relative error x² × 2⁻⁵³) is not amplified by exp,
 * and the halves keep e^(x²) F(x) from overflowing before erfi does.
 *
 * ## The real kernel erfcx
 *
 * On the positive imaginary axis Z = (L − y)/(L + y) is real, so
 *
 *   erfcx(y) = e^(y²) erfc(y) = w(iy) = 2 p(Z) / (L + y)² + 1 / (√π (L + y)),
 *
 * y ≥ 0, is a real Horner loop (`erfcxPos`, the WGSL
 * `faddeeva_erfcx_pos`): the real erf and erfc shaders (ticket 1131)
 * multiply it by e^(−y²). The JS uses the complex kernel's N = 40. The
 * WGSL has its own N = 18 and L = 4 (not √(N/√2) = 3.57, which f32
 * would round, and the coefficients belong to the exact L): 9e-10
 * relative in f64, against 1.3e-7 at y = 0 for the complex kernel's
 * N = 16. Its f32 error, ≤ 2.6e-7 relative, is rounding alone, mostly
 * of Z, formed as 1 − 2y/(L + y) so that its error vanishes with y.
 *
 * ## The WGSL
 *
 * Helpers prefixed `faddeeva_`, each a function of `vec2<f32>` (re, im),
 * listed in `WGSL` with their dependencies in `WGSL_DEPS`; the entry
 * points are in `WGSL_ENTRY`. The phase of every exponential is reduced
 * mod 2π (Cody–Waite) before `cos`/`sin`, and `faddeeva_exp` is a range-
 * reduced exp with a degree-9 polynomial, since a device's `exp(x)` may
 * err by |x| × 6e-8. In f32 the phase of e^(−z²), about |z|², is itself
 * an f32 number, so error grows like 2^-24 |z|²: the measured bound is
 * ≤ 3e-6 (erf, erfc, w) and ≤ 8e-6 (C, S) of max(|f|, 1e-3)(1 + |z|²/16).
 * erfi and F are within the same bound as erf (`faddeeva.test.ts` has
 * the measured figures); the real kernels' f32 error is rounding alone.
 */

/** A complex number as [re, im]. */
export type Pair = [number, number];

// ── Constants shared by both implementations ───────────────────────

/**
 * Weideman's L and polynomial coefficients p(Z) = Σ a[n] Zⁿ, for N terms.
 * L defaults to Weideman's choice √(N/√2); any L > 0 gives a valid
 * approximation, with its own coefficients.
 */
export function weideman(n: number, l = Math.sqrt(n / Math.SQRT2)): { l: number; a: number[] } {
  const m = 2 * n;
  const m2 = 2 * m;
  // e^(−t²)(L² + t²) at θ = kπ/M, k = 0 … 2M − 1, periodic; 0 at θ = π.
  const f: number[] = [];
  for (let k = 0; k < m2; k++) {
    if (k === m) {
      f.push(0);
      continue;
    }
    const t = l * Math.tan(((k < m ? k : k - m2) * Math.PI) / m / 2);
    f.push(Math.exp(-t * t) * (l * l + t * t));
  }
  const a: number[] = [];
  for (let j = 1; j <= n; j++) {
    let s = 0;
    for (let k = 0; k < m2; k++) s += f[k] * Math.cos((2 * Math.PI * k * j) / m2);
    a.push(s / m2);
  }
  return { l, a };
}

/** Terms of the JS approximation. */
export const W_TERMS_JS = 40;
/** Terms of the WGSL approximation. */
export const W_TERMS_WGSL = 16;
/** Terms of the real WGSL kernel `faddeeva_erfcx_pos`, and its L (exact in f32). */
export const ERFCX_TERMS_WGSL = 18;
export const ERFCX_L_WGSL = 4;
/** Terms of the real WGSL Dawson kernel `faddeeva_dawson_real`, and its L (exact in f32). */
export const DAWSON_TERMS_WGSL = 20;
export const DAWSON_L_WGSL = 4;

const ERF_SERIES_RADIUS = 1;
const ERF_SERIES_TERMS = 18;
const FRESNEL_SERIES_RADIUS = 1.2;
const FRESNEL_SERIES_TERMS = 14;
const DAWSON_SERIES_RADIUS = 1;
const DAWSON_SERIES_TERMS = 18;
/** Past these |x| the real Dawson kernels take the asymptotic series. */
const DAWSON_ASYMPTOTIC_JS = 12;
const DAWSON_ASYMPTOTIC_WGSL = 10;
const DAWSON_ASYMPTOTIC_TERMS_JS = 16;
const DAWSON_ASYMPTOTIC_TERMS_WGSL = 6;

const INV_SQRT_PI = 0.5641895835477563;
const TWO_OVER_SQRT_PI = 1.1283791670955126;
const HALF_SQRT_PI = 0.886226925452758;
const HALF_PI = 1.5707963267948966;
const SQRT_PI = 1.7724538509055159;

// ── JS (f64) ────────────────────────────────────────────────────────

const W_JS = weideman(W_TERMS_JS);

function mul(a: Pair, b: Pair): Pair {
  return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
}

function div(a: Pair, b: Pair): Pair {
  const d = b[0] * b[0] + b[1] * b[1];
  if (d === Infinity) {
    const h = Math.hypot(b[0], b[1]);
    const [re, im] = div(a, [b[0] / h, b[1] / h]);
    return [re / h, im / h];
  }
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}

function exp(z: Pair): Pair {
  const e = Math.exp(z[0]);
  if (e === 0) return [0, 0]; // whatever the phase, which is not finite far out
  // e^(x + i·0) is real: no 0 · ∞ = NaN in the imaginary part.
  return [e * Math.cos(z[1]), z[1] === 0 ? 0 : e * Math.sin(z[1])];
}

function log(z: Pair): Pair {
  return [Math.log(Math.hypot(z[0], z[1])), Math.atan2(z[1], z[0])];
}

/** −z², exact on the diagonals. */
function negSquare(z: Pair): Pair {
  return [-(z[0] - z[1]) * (z[0] + z[1]), -2 * z[0] * z[1]];
}

/** w(z) for Im z ≥ 0 (Weideman). */
function faddeevaUpper(z: Pair): Pair {
  const { l, a } = W_JS;
  const den: Pair = [l + z[1], -z[0]]; // L − iz
  const zz = div([l - z[1], z[0]], den); // (L + iz) / (L − iz)
  let p: Pair = [a[a.length - 1], 0];
  for (let k = a.length - 2; k >= 0; k--) {
    p = mul(p, zz);
    p[0] += a[k];
  }
  const r = div([1, 0], den);
  const q = mul(p, mul(r, r));
  return [2 * q[0] + INV_SQRT_PI * r[0], 2 * q[1] + INV_SQRT_PI * r[1]];
}

/** erfcx(y) = e^(y²) erfc(y) = w(iy) for y ≥ 0: the real case of Weideman's formula. */
export function erfcxPos(y: number): number {
  const { l, a } = W_JS;
  const den = l + y;
  const zz = 1 - (2 * y) / den;
  let p = a[a.length - 1];
  for (let k = a.length - 2; k >= 0; k--) p = p * zz + a[k];
  return ((2 * p) / den + INV_SQRT_PI) / den;
}

/** The Faddeeva function w(z) = e^(−z²) erfc(−iz). */
export function faddeeva(z: Pair): Pair {
  if (z[1] >= 0) return faddeevaUpper(z);
  const e = exp(negSquare(z));
  const w = faddeevaUpper([-z[0], -z[1]]);
  return [2 * e[0] - w[0], 2 * e[1] - w[1]];
}

/** erfc(z) for Re z ≥ 0: exp(−z² + ln w(iz)). */
function erfcRight(z: Pair): Pair {
  const lw = log(faddeevaUpper([-z[1], z[0]]));
  const e = negSquare(z);
  return exp([e[0] + lw[0], e[1] + lw[1]]);
}

/** erf(z) = (2/√π) Σ (−1)ⁿ z^(2n+1) / (n! (2n + 1)). */
function erfSeries(z: Pair): Pair {
  const m = negSquare(z);
  let t = z;
  const s: Pair = [z[0], z[1]];
  for (let n = 1; n <= ERF_SERIES_TERMS; n++) {
    t = mul(t, m);
    t = [t[0] / n, t[1] / n];
    s[0] += t[0] / (2 * n + 1);
    s[1] += t[1] / (2 * n + 1);
  }
  return [TWO_OVER_SQRT_PI * s[0], TWO_OVER_SQRT_PI * s[1]];
}

/** erf(z) for complex z. */
export function erf(z: Pair): Pair {
  if (z[0] * z[0] + z[1] * z[1] < ERF_SERIES_RADIUS ** 2) return erfSeries(z);
  if (z[0] >= 0) {
    const e = erfcRight(z);
    return [1 - e[0], -e[1]];
  }
  const e = erfcRight([-z[0], -z[1]]);
  return [e[0] - 1, e[1]];
}

/** erfc(z) for complex z. */
export function erfc(z: Pair): Pair {
  if (z[0] >= 0) return erfcRight(z);
  const e = erfcRight([-z[0], -z[1]]);
  return [2 - e[0], -e[1]];
}

/**
 * C(z) (sine = false) or S(z) by the Maclaurin series: C = Σ tₙ/(4n + 1),
 * S = Σ uₙ/(4n + 3), t₀ = z, u₀ = (π/2) z³, each term the last times
 * −(π/2)² z⁴ / ((2n − 1)(2n)) or / ((2n)(2n + 1)).
 */
function fresnelSeries(z: Pair, sine: boolean): Pair {
  const z2 = mul(z, z);
  const z4 = mul(z2, z2);
  const m: Pair = [-HALF_PI * HALF_PI * z4[0], -HALF_PI * HALF_PI * z4[1]];
  let t = sine ? mul([HALF_PI * z2[0], HALF_PI * z2[1]], z) : z;
  const first = sine ? 3 : 1;
  const s: Pair = [t[0] / first, t[1] / first];
  for (let n = 1; n <= FRESNEL_SERIES_TERMS; n++) {
    const k = sine ? 2 * n * (2 * n + 1) : (2 * n - 1) * (2 * n);
    t = mul(t, m);
    t = [t[0] / k, t[1] / k];
    const d = 4 * n + first;
    s[0] += t[0] / d;
    s[1] += t[1] / d;
  }
  return s;
}

/** ¼ [(1 ± i) erf(ζ−) + (1 ∓ i) erf(ζ+)], ζ∓ = (√π/2)(1 ∓ i) z. */
function fresnelErf(z: Pair, sine: boolean): Pair {
  const em = erf([HALF_SQRT_PI * (z[0] + z[1]), HALF_SQRT_PI * (z[1] - z[0])]);
  const ep = erf([HALF_SQRT_PI * (z[0] - z[1]), HALF_SQRT_PI * (z[0] + z[1])]);
  const g = sine ? -1 : 1;
  const a = mul([1, g], em);
  const b = mul([1, -g], ep);
  return [0.25 * (a[0] + b[0]), 0.25 * (a[1] + b[1])];
}

/** The Fresnel cosine integral C(z) = ∫₀ᶻ cos(πt²/2) dt. */
export function fresnelC(z: Pair): Pair {
  if (z[0] * z[0] + z[1] * z[1] < FRESNEL_SERIES_RADIUS ** 2) return fresnelSeries(z, false);
  return fresnelErf(z, false);
}

/** The Fresnel sine integral S(z) = ∫₀ᶻ sin(πt²/2) dt. */
export function fresnelS(z: Pair): Pair {
  if (z[0] * z[0] + z[1] * z[1] < FRESNEL_SERIES_RADIUS ** 2) return fresnelSeries(z, true);
  return fresnelErf(z, true);
}

/** (C(x), S(x)) for real x: the real kernel, one w evaluation. */
export function fresnelReal(x: number): Pair {
  const a = Math.abs(x);
  let r: Pair;
  if (a < FRESNEL_SERIES_RADIUS) {
    r = [fresnelSeries([a, 0], false)[0], fresnelSeries([a, 0], true)[0]];
  } else {
    const w = faddeevaUpper([HALF_SQRT_PI * a, HALF_SQRT_PI * a]);
    const ph = HALF_PI * a * a;
    const q = mul([Math.cos(ph), Math.sin(ph)], w);
    r = [0.5 * (1 - q[0] + q[1]), 0.5 * (1 - q[0] - q[1])];
  }
  return x < 0 ? [-r[0], -r[1]] : r;
}

/** F(z) = Σ (−2z²)ⁿ z / (2n + 1)!!, the Maclaurin series. */
function dawsonSeries(z: Pair): Pair {
  const z2 = mul(z, z);
  const m: Pair = [-2 * z2[0], -2 * z2[1]];
  let t = z;
  const s: Pair = [z[0], z[1]];
  for (let n = 1; n <= DAWSON_SERIES_TERMS; n++) {
    t = mul(t, m);
    t = [t[0] / (2 * n + 1), t[1] / (2 * n + 1)];
    s[0] += t[0];
    s[1] += t[1];
  }
  return s;
}

/** Dawson's F(x) for real x: the real kernel, no complex arithmetic. */
export function dawsonReal(x: number): number {
  const a = Math.abs(x);
  let r: number;
  if (a < DAWSON_SERIES_RADIUS) {
    const m = -2 * a * a;
    let t = a;
    r = a;
    for (let n = 1; n <= DAWSON_SERIES_TERMS; n++) {
      t = (t * m) / (2 * n + 1);
      r += t;
    }
  } else if (a > DAWSON_ASYMPTOTIC_JS) {
    // (1/2a) Σ (2n − 1)!! uⁿ, u = 1/(2a²), by Horner.
    const u = 0.5 / a / a;
    let p = 1;
    for (let n = DAWSON_ASYMPTOTIC_TERMS_JS; n >= 1; n--) p = 1 + (2 * n - 1) * u * p;
    r = (0.5 * p) / a;
  } else {
    // Clenshaw: Σ aₙ sin((n + 1)θ) = b₁ sin θ.
    const { l, a: c } = W_JS;
    const d = l * l + a * a;
    const twoCos = (2 * (l * l - a * a)) / d;
    let b1 = 0;
    let b2 = 0;
    for (let k = c.length - 1; k >= 0; k--) {
      const b = c[k] + twoCos * b1 - b2;
      b2 = b1;
      b1 = b;
    }
    r = (SQRT_PI * b1 * ((2 * l * a) / d) + 0.5 * a) / d;
  }
  return x < 0 ? -r : r;
}

/** erfi(x) = (2/√π) e^(x²) F(x) for real x. */
export function erfiReal(x: number): number {
  const a = Math.abs(x);
  // erfi overflows f64 between 26.7 and 27; ±∞ would give ∞ − ∞ below.
  if (a > 27) return x > 0 ? Infinity : -Infinity;
  // h² exact: h has at most 26 significant bits while a < 64.
  const h = Math.floor(a * 1048576) / 1048576;
  const e = Math.exp(0.5 * h * h) * Math.exp(0.5 * (a - h) * (a + h));
  return TWO_OVER_SQRT_PI * e * (e * dawsonReal(x));
}

/** (√π/2) i (e^(−z²) − w(z)) for Im z ≥ 0. */
function dawsonUpper(z: Pair): Pair {
  const e = exp(negSquare(z));
  const w = faddeevaUpper(z);
  return [-HALF_SQRT_PI * (e[1] - w[1]), HALF_SQRT_PI * (e[0] - w[0])];
}

/** Dawson's F(z) = (√π/2) e^(−z²) erfi(z) for complex z. */
export function dawson(z: Pair): Pair {
  if (z[1] === 0) return [dawsonReal(z[0]), 0];
  if (z[0] * z[0] + z[1] * z[1] < DAWSON_SERIES_RADIUS ** 2) return dawsonSeries(z);
  if (z[1] > 0) return dawsonUpper(z);
  const f = dawsonUpper([-z[0], -z[1]]);
  return [-f[0], -f[1]];
}

/** erfi(z) = −i erf(iz) for complex z; exactly real on ℝ. */
export function erfi(z: Pair): Pair {
  if (z[1] === 0) return [erfiReal(z[0]), 0];
  const e = erf([-z[1], z[0]]);
  return [e[1], -e[0]];
}

// ── WGSL (f32) ──────────────────────────────────────────────────────

/** A JS number as a WGSL float literal. */
function lit(v: number): string {
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

const W_WGSL = weideman(W_TERMS_WGSL);
const ERFCX_WGSL = weideman(ERFCX_TERMS_WGSL, ERFCX_L_WGSL);
const DAWSON_WGSL = weideman(DAWSON_TERMS_WGSL, DAWSON_L_WGSL);

/** `+ v` or `- |v|` as WGSL text, so a negative literal needs no parentheses. */
const signed = (v: number): string => `${v < 0 ? '-' : '+'} ${lit(Math.abs(v))}`;

/** The asymptotic series' Horner polynomial in `u`, 1 + u(1 + 3u(1 + …)). */
function dawsonAsymptoticWgsl(terms: number): string {
  let p = '1.0';
  for (let n = terms; n >= 1; n--) p = `1.0 + ${lit(2 * n - 1)} * u * (${p})`;
  return p;
}

/** −z² for a WGSL `vec2<f32>` expression `z` (a name). */
const negSquareWgsl = (z: string): string =>
  `vec2<f32>(-(${z}.x - ${z}.y) * (${z}.x + ${z}.y), -2.0 * ${z}.x * ${z}.y)`;

/** 2π = 6.28125 + TWO_PI_MID + TWO_PI_LO, for exact argument reduction. */
const TWO_PI_MID = 0.0019353071693331003;
const TWO_PI_LO = 1.0253131677018246e-11;

/** Every helper's WGSL, by name. */
export const WGSL: Record<string, string> = {
  faddeeva_cmul: `fn faddeeva_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}`,
  faddeeva_cdiv: `fn faddeeva_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));
  let c = b / s;
  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;
}`,
  faddeeva_rem_2pi: `fn faddeeva_rem_2pi(x: f32) -> f32 {
  let n = floor(x * 0.15915494309189535 + 0.5);
  return ((x - n * 6.28125) - n * ${lit(TWO_PI_MID)}) - n * ${lit(TWO_PI_LO)};
}`,
  faddeeva_exp: `fn faddeeva_exp(x: f32) -> f32 {
  if (x > 88.72283) { return exp(x); }
  if (x < -87.33654) { return 0.0; }
  let n = floor(x * 1.4426950408889634 + 0.5);
  let r = (x - n * 0.693145751953125) - n * 1.4286068203094173e-6;
  let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * (0.0000248015873015873 + r * 0.0000027557319223985893))))))));
  return ldexp(p, i32(n));
}`,
  faddeeva_cexp: `fn faddeeva_cexp(z: vec2<f32>) -> vec2<f32> {
  let e = faddeeva_exp(z.x);
  // Whatever the phase, which is not finite far out (ticket 2594).
  if (e == 0.0) { return vec2<f32>(0.0, 0.0); }
  let r = faddeeva_rem_2pi(z.y);
  return vec2<f32>(e * cos(r), e * sin(r));
}`,
  // ln 0 is −1e30; the imaginary axis set apart, as WGSL leaves
  // atan2(y, 0) loose (ticket 0297).
  faddeeva_clog: `fn faddeeva_clog(z: vec2<f32>) -> vec2<f32> {
  let m = max(abs(z.x), abs(z.y));
  if (m == 0.0) { return vec2<f32>(-1.0e30, 0.0); }
  let a = z.x / m;
  let b = z.y / m;
  var t = atan2(z.y, z.x);
  if (z.x == 0.0) { t = select(-1.5707963267948966, 1.5707963267948966, z.y > 0.0); }
  if (z.y == 0.0) { t = select(0.0, 3.141592653589793, z.x < 0.0); }
  return vec2<f32>(log(m) + 0.5 * log(a * a + b * b), t);
}`,
  faddeeva_upper: [
    'fn faddeeva_upper(z: vec2<f32>) -> vec2<f32> {',
    `  let den = vec2<f32>(${lit(W_WGSL.l)} + z.y, -z.x);`,
    `  let zz = faddeeva_cdiv(vec2<f32>(${lit(W_WGSL.l)} - z.y, z.x), den);`,
    `  var p = vec2<f32>(${lit(W_WGSL.a[W_WGSL.a.length - 1])}, 0.0);`,
    ...W_WGSL.a
      .slice(0, -1)
      .reverse()
      .map(a => `  p = faddeeva_cmul(p, zz) + vec2<f32>(${lit(a)}, 0.0);`),
    '  let r = faddeeva_cdiv(vec2<f32>(1.0, 0.0), den);',
    `  return 2.0 * faddeeva_cmul(p, faddeeva_cmul(r, r)) + ${lit(INV_SQRT_PI)} * r;`,
    '}',
  ].join('\n'),
  // erfcx(y) = w(iy), y ≥ 0.
  faddeeva_erfcx_pos: [
    'fn faddeeva_erfcx_pos(y: f32) -> f32 {',
    `  let den = ${lit(ERFCX_WGSL.l)} + y;`,
    '  let zz = 1.0 - 2.0 * y / den;',
    `  var p = ${lit(ERFCX_WGSL.a[ERFCX_WGSL.a.length - 1])};`,
    ...ERFCX_WGSL.a
      .slice(0, -1)
      .reverse()
      .map(a => `  p = p * zz ${a < 0 ? '-' : '+'} ${lit(Math.abs(a))};`),
    `  return (2.0 * p / den + ${lit(INV_SQRT_PI)}) / den;`,
    '}',
  ].join('\n'),
  faddeeva_w: `fn faddeeva_w(z: vec2<f32>) -> vec2<f32> {
  if (z.y >= 0.0) { return faddeeva_upper(z); }
  return 2.0 * faddeeva_cexp(${negSquareWgsl('z')}) - faddeeva_upper(-z);
}`,
  faddeeva_erfc_right: `fn faddeeva_erfc_right(z: vec2<f32>) -> vec2<f32> {
  let lw = faddeeva_clog(faddeeva_upper(vec2<f32>(-z.y, z.x)));
  return faddeeva_cexp(${negSquareWgsl('z')} + lw);
}`,
  faddeeva_erf_series: `fn faddeeva_erf_series(z: vec2<f32>) -> vec2<f32> {
  let m = ${negSquareWgsl('z')};
  var t = z;
  var s = z;
  for (var i = 1; i <= ${ERF_SERIES_TERMS}; i = i + 1) {
    let n = f32(i);
    t = faddeeva_cmul(t, m) / n;
    s = s + t / (2.0 * n + 1.0);
  }
  return ${lit(TWO_OVER_SQRT_PI)} * s;
}`,
  faddeeva_erf: `fn faddeeva_erf(z: vec2<f32>) -> vec2<f32> {
  if (dot(z, z) < ${lit(ERF_SERIES_RADIUS ** 2)}) { return faddeeva_erf_series(z); }
  if (z.x >= 0.0) { return vec2<f32>(1.0, 0.0) - faddeeva_erfc_right(z); }
  return faddeeva_erfc_right(-z) - vec2<f32>(1.0, 0.0);
}`,
  faddeeva_erfc: `fn faddeeva_erfc(z: vec2<f32>) -> vec2<f32> {
  if (z.x >= 0.0) { return faddeeva_erfc_right(z); }
  return vec2<f32>(2.0, 0.0) - faddeeva_erfc_right(-z);
}`,
  // C for s = 0, S for s = 1.
  faddeeva_fresnel_series: `fn faddeeva_fresnel_series(z: vec2<f32>, s: f32) -> vec2<f32> {
  let z2 = faddeeva_cmul(z, z);
  let m = ${lit(-HALF_PI * HALF_PI)} * faddeeva_cmul(z2, z2);
  var t = z;
  if (s > 0.5) { t = ${lit(HALF_PI)} * faddeeva_cmul(z2, z); }
  let first = 1.0 + 2.0 * s;
  var acc = t / first;
  for (var i = 1; i <= ${FRESNEL_SERIES_TERMS}; i = i + 1) {
    let n = f32(i);
    t = faddeeva_cmul(t, m) / ((2.0 * n - 1.0 + s) * (2.0 * n + s));
    acc = acc + t / (4.0 * n + first);
  }
  return acc;
}`,
  // C for g = 1, S for g = −1.
  faddeeva_fresnel_erf: `fn faddeeva_fresnel_erf(z: vec2<f32>, g: f32) -> vec2<f32> {
  let em = faddeeva_erf(${lit(HALF_SQRT_PI)} * vec2<f32>(z.x + z.y, z.y - z.x));
  let ep = faddeeva_erf(${lit(HALF_SQRT_PI)} * vec2<f32>(z.x - z.y, z.x + z.y));
  return 0.25 * (faddeeva_cmul(vec2<f32>(1.0, g), em) + faddeeva_cmul(vec2<f32>(1.0, -g), ep));
}`,
  faddeeva_fresnelc: `fn faddeeva_fresnelc(z: vec2<f32>) -> vec2<f32> {
  if (dot(z, z) < ${lit(FRESNEL_SERIES_RADIUS ** 2)}) { return faddeeva_fresnel_series(z, 0.0); }
  return faddeeva_fresnel_erf(z, 1.0);
}`,
  faddeeva_fresnels: `fn faddeeva_fresnels(z: vec2<f32>) -> vec2<f32> {
  if (dot(z, z) < ${lit(FRESNEL_SERIES_RADIUS ** 2)}) { return faddeeva_fresnel_series(z, 1.0); }
  return faddeeva_fresnel_erf(z, -1.0);
}`,
  // (C(x), S(x)) for real x.
  faddeeva_fresnel_real: `fn faddeeva_fresnel_real(x: f32) -> vec2<f32> {
  let a = abs(x);
  var r = vec2<f32>(0.0, 0.0);
  if (a < ${lit(FRESNEL_SERIES_RADIUS)}) {
    let a2 = a * a;
    let m = ${lit(-HALF_PI * HALF_PI)} * a2 * a2;
    var t = a;
    var u = ${lit(HALF_PI)} * a2 * a;
    r = vec2<f32>(t, u / 3.0);
    for (var i = 1; i <= ${FRESNEL_SERIES_TERMS}; i = i + 1) {
      let n = f32(i);
      t = t * m / ((2.0 * n - 1.0) * (2.0 * n));
      u = u * m / ((2.0 * n) * (2.0 * n + 1.0));
      r = r + vec2<f32>(t / (4.0 * n + 1.0), u / (4.0 * n + 3.0));
    }
  } else {
    let w = faddeeva_upper(${lit(HALF_SQRT_PI)} * vec2<f32>(a, a));
    let ph = faddeeva_rem_2pi(${lit(HALF_PI)} * a * a);
    let q = faddeeva_cmul(vec2<f32>(cos(ph), sin(ph)), w);
    r = 0.5 * vec2<f32>(1.0 - q.x + q.y, 1.0 - q.x - q.y);
  }
  if (x < 0.0) { return -r; }
  return r;
}`,
  // Dawson's F(x) for real x: series, Clenshaw on Weideman's sine
  // series, asymptotic. Scalar f32 only, like faddeeva_erfcx_pos.
  faddeeva_dawson_real: [
    'fn faddeeva_dawson_real(x: f32) -> f32 {',
    '  let a = abs(x);',
    '  var r = 0.0;',
    `  if (a < ${lit(DAWSON_SERIES_RADIUS)}) {`,
    '    let m = -2.0 * a * a;',
    '    var t = a;',
    '    r = a;',
    `    for (var i = 1; i <= ${DAWSON_SERIES_TERMS}; i = i + 1) {`,
    `      let n = f32(i);`,
    '      t = t * m / (2.0 * n + 1.0);',
    '      r = r + t;',
    '    }',
    `  } else if (a > ${lit(DAWSON_ASYMPTOTIC_WGSL)}) {`,
    '    let u = 0.5 / a / a;',
    `    r = 0.5 * (${dawsonAsymptoticWgsl(DAWSON_ASYMPTOTIC_TERMS_WGSL)}) / a;`,
    '  } else {',
    `    let d = ${lit(DAWSON_WGSL.l ** 2)} + a * a;`,
    `    let c = 2.0 * (${lit(DAWSON_WGSL.l ** 2)} - a * a) / d;`,
    `    var b1 = ${lit(DAWSON_WGSL.a[DAWSON_WGSL.a.length - 1])};`,
    '    var b2 = 0.0;',
    '    var b0 = 0.0;',
    ...DAWSON_WGSL.a
      .slice(0, -1)
      .reverse()
      .map(v => `    b0 = c * b1 - b2 ${signed(v)}; b2 = b1; b1 = b0;`),
    `    r = (${lit(SQRT_PI)} * b1 * (${lit(2 * DAWSON_WGSL.l)} * a / d) + 0.5 * a) / d;`,
    '  }',
    '  if (x < 0.0) { return -r; }',
    '  return r;',
    '}',
  ].join('\n'),
  // erfi(x) = (2/√π) e^(x²) F(x), e^(x²/2) split at h = x rounded down
  // to 1/256 so that h² is exact.
  faddeeva_erfi_real: `fn faddeeva_erfi_real(x: f32) -> f32 {
  let a = abs(x);
  // erfi overflows f32 near 9.5; ±∞ would give ∞ − ∞ below.
  if (a > 10.0) { return sign(x) * exp(a * a); }
  let h = floor(a * 256.0) / 256.0;
  let e = faddeeva_exp(0.5 * h * h) * faddeeva_exp(0.5 * (a - h) * (a + h));
  return ${lit(TWO_OVER_SQRT_PI)} * e * (e * faddeeva_dawson_real(x));
}`,
  faddeeva_dawson_series: `fn faddeeva_dawson_series(z: vec2<f32>) -> vec2<f32> {
  let m = -2.0 * faddeeva_cmul(z, z);
  var t = z;
  var s = z;
  for (var i = 1; i <= ${DAWSON_SERIES_TERMS}; i = i + 1) {
    let n = f32(i);
    t = faddeeva_cmul(t, m) / (2.0 * n + 1.0);
    s = s + t;
  }
  return s;
}`,
  // (√π/2) i (e^(−u²) − w(u)) on u = ±z in the upper half plane; F is odd.
  faddeeva_dawson: `fn faddeeva_dawson(z: vec2<f32>) -> vec2<f32> {
  if (dot(z, z) < ${lit(DAWSON_SERIES_RADIUS ** 2)}) { return faddeeva_dawson_series(z); }
  var u = z;
  if (z.y < 0.0) { u = -z; }
  let d = faddeeva_cexp(${negSquareWgsl('u')}) - faddeeva_upper(u);
  let f = ${lit(HALF_SQRT_PI)} * vec2<f32>(-d.y, d.x);
  if (z.y < 0.0) { return -f; }
  return f;
}`,
  // erfi(z) = −i erf(iz).
  faddeeva_erfi: `fn faddeeva_erfi(z: vec2<f32>) -> vec2<f32> {
  let e = faddeeva_erf(vec2<f32>(-z.y, z.x));
  return vec2<f32>(e.y, -e.x);
}`,
};

/** The helpers each helper calls. */
export const WGSL_DEPS: Record<string, string[]> = {
  faddeeva_cexp: ['faddeeva_exp', 'faddeeva_rem_2pi'],
  faddeeva_upper: ['faddeeva_cmul', 'faddeeva_cdiv'],
  faddeeva_w: ['faddeeva_cexp', 'faddeeva_upper'],
  faddeeva_erfc_right: ['faddeeva_cexp', 'faddeeva_clog', 'faddeeva_upper'],
  faddeeva_erf_series: ['faddeeva_cmul'],
  faddeeva_erf: ['faddeeva_erf_series', 'faddeeva_erfc_right'],
  faddeeva_erfc: ['faddeeva_erfc_right'],
  faddeeva_fresnel_series: ['faddeeva_cmul'],
  faddeeva_fresnel_erf: ['faddeeva_cmul', 'faddeeva_erf'],
  faddeeva_fresnelc: ['faddeeva_fresnel_series', 'faddeeva_fresnel_erf'],
  faddeeva_fresnels: ['faddeeva_fresnel_series', 'faddeeva_fresnel_erf'],
  faddeeva_fresnel_real: ['faddeeva_cmul', 'faddeeva_rem_2pi', 'faddeeva_upper'],
  faddeeva_erfi_real: ['faddeeva_exp', 'faddeeva_dawson_real'],
  faddeeva_dawson_series: ['faddeeva_cmul'],
  faddeeva_dawson: ['faddeeva_cexp', 'faddeeva_cmul', 'faddeeva_dawson_series', 'faddeeva_upper'],
  faddeeva_erfi: ['faddeeva_erf'],
};

/**
 * The entry points: complex ones `fn(vec2<f32>) -> vec2<f32>`;
 * `fresnelReal` is `fn(f32) -> vec2<f32>`, (C(x), S(x)); `erfcxPos` is
 * `fn(f32) -> f32`, erfcx(y) for y ≥ 0; `dawsonReal` and `erfiReal` are
 * `fn(f32) -> f32`.
 */
export const WGSL_ENTRY = {
  faddeeva: 'faddeeva_w',
  erf: 'faddeeva_erf',
  erfc: 'faddeeva_erfc',
  fresnelC: 'faddeeva_fresnelc',
  fresnelS: 'faddeeva_fresnels',
  fresnelReal: 'faddeeva_fresnel_real',
  erfcxPos: 'faddeeva_erfcx_pos',
  erfi: 'faddeeva_erfi',
  dawson: 'faddeeva_dawson',
  erfiReal: 'faddeeva_erfi_real',
  dawsonReal: 'faddeeva_dawson_real',
} as const;

/** `entry` and every helper it calls, dependencies first. */
export function wgslClosure(entry: string): string[] {
  const out: string[] = [];
  const visit = (h: string): void => {
    if (out.includes(h)) return;
    for (const d of WGSL_DEPS[h] ?? []) visit(d);
    out.push(h);
  };
  visit(entry);
  return out;
}
