/**
 * Bessel functions of integer order (ticket 1101): J_n, Y_n, the Hankel
 * functions H_n⁽¹⁾, H_n⁽²⁾, and the modified I_n, K_n, for real and
 * complex argument. Plain kernels with no Versiera imports: JS (f64) on
 * numbers and `{ re, im }`, and the same algorithms as WGSL (f32) source
 * strings (`BESSEL_WGSL`). `../bessel.ts` registers them.
 *
 * Written for Versiera from the published algorithms cited below; no code
 * is ported from another library.
 *
 * Two primitives carry the whole family.
 *
 * ## J_n by Miller's backward recurrence
 *
 * For |z| ≤ 1, the power series J_n(z) = (z/2)ⁿ Σ (−z²/4)ᵏ / (k! (n+k)!)
 * (ten terms; no cancellation for |z| ≤ 1). Above, the recurrence
 * v_{k−1} = (2k/z) v_k − v_{k+1} runs down from v_{N+1} = 0, v_N = 10⁻³⁰,
 * from N = ⌈max(n, |z|) + 10 + 12·|z|^⅓⌉ (capped at 10000): past k = |z|,
 * J_k decays like Ai(2^⅓ (k − |z|) / |z|^⅓), which is 10⁻¹⁶ of J_n by
 * then. The values are normalized by the generating function
 * (DLMF 10.12.1) at t = −is, s = sign(Im z):
 *
 *   e^(−isz) = J₀(z) + 2 Σ_{k≥1} (−is)ᵏ J_k(z).
 *
 * That choice of side keeps the sum free of cancellation: off the real
 * axis every J_k grows like e^(|Im z|), and so does e^(−isz). (The usual
 * 1 = J₀ + 2 Σ J_2k cancels catastrophically there.) The values are
 * scaled by 10⁻¹⁰ whenever one passes 10¹⁰, which keeps f32 in range.
 *
 * That takes more than |z| steps. From |z| = 1000 on, where the order is
 * below |z| and z is near the real axis (`farJ`), J₀ and J₁ come from
 * Hankel's expansion (DLMF 10.17.3) and the recurrence runs upward, stable
 * there; so do Y₀, Y₁ and every Y_n of a real argument. What neither
 * reaches (|z| or n near or past 10000 elsewhere) is NaN.
 *
 * ## K_n for Re w ≥ 0
 *
 * K₀ and K₁ by their power series (DLMF 10.31.1–2, fourteen terms) for
 * |w| ≤ 2, and above by Temme's method: K₀ = √π e^(−w) U(½, 1, 2w) with
 * the U(k + ½, 1, 2w) by backward recurrence, normalized by a sum
 * (N. M. Temme, "On the numerical evaluation of the modified Bessel
 * function of the third kind", J. Comput. Phys. 19 (1975) 324–337; see
 * `k01Temme`). It works in the closed right half plane, the imaginary
 * axis included, in ⌈8 + 350/|w|⌉ steps (f64) or ⌈8 + 80/|w|⌉ (f32).
 * Then K_{k+1} = K_{k−1} + (2k/w) K_k upward, which is stable (K is the
 * dominant solution).
 *
 * ## The rest
 *
 * - H_n⁽¹⁾(z) = (2/π)(−i)ⁿ⁺¹ K_n(−iz) for Im z ≥ 0, and
 *   H_n⁽²⁾(z) = (2/π) iⁿ⁺¹ K_n(iz) for Im z < 0 (DLMF 10.27.8): in each
 *   half plane the Hankel function that decays there comes straight from
 *   K, with Re(∓iz) ≥ 0. Call it H_s (s = sign Im z, +0 counted positive).
 * - Y_n(z) = −is (H_s − J_n) and the other Hankel function is 2J_n − H_s.
 *   Off the axis H_s is exponentially small and J_n large, so nothing
 *   cancels; on the axis the two are of one size.
 * - I_n(w) = i⁻ⁿ J_n(iw).
 * - K_n(w) for Re w < 0 by DLMF 10.34.2: K_n(w) = (−1)ⁿ K_n(−w) ∓ iπ I_n(−w),
 *   − for Im w ≥ 0.
 * - Negative orders by J_{−n} = (−1)ⁿ J_n (likewise Y, H⁽¹⁾, H⁽²⁾),
 *   I_{−n} = I_n, K_{−n} = K_n. A non-integer order is NaN: these are the
 *   integer-order functions.
 *
 * Y_n and K_n follow the principal branch, the cut on the negative real
 * axis; Im z = +0 and −0 are both the upper side (arg z = π). J_n and
 * I_n are entire.
 *
 * ## Real argument
 *
 * Real kernels, a few times cheaper than the complex ones on the axis:
 * Miller normalized by 1 = J₀ + 2 Σ J_2k, with Y₀ and Y₁ from the same
 * values by Neumann's series (DLMF 10.8.2 and its derivative),
 *
 *   Y₀ = (2/π) [(ln(x/2) + γ) J₀ − 2 Σ_{k≥1} (−1)ᵏ J_2k / k]
 *   Y₁ = (2/π) [(ln(x/2) + γ − 1) J₁ − J₀/x
 *               + Σ_{m≥1} (−1)^(m+1) (2m+1)/(m(m+1)) J_(2m+1)],
 *
 * then Y_n upward; I_n by Miller normalized by e^x = I₀ + 2 Σ I_k; K₀, K₁
 * by the series and Temme's recurrence in real arithmetic.
 *
 * ## Accuracy
 *
 * Measured against mpmath (`test/numerics/bessel-reference.json`, made by
 * `bessel-reference.py` beside it) over |z| ≤ 43, n ∈ {0, 1, 2, 5, 10,
 * 20, −3}, in `test/numerics/bessel.test.ts`. The error is normwise for
 * J, Y, H⁽¹⁾, H⁽²⁾, |f − f_ref| / max(|H⁽¹⁾|, |H⁽²⁾|) (so that the real
 * zeros of J and Y are measured in absolute terms), and relative for I
 * and K.
 *
 * - JS (f64): ≤ 3e-14 complex (I_n at |z| ≈ 30 is the worst), ≤ 3e-15 real.
 * - WGSL (f32, correctly rounded built-ins): ≤ 1.1e-6 · (1 + |z|): the
 *   phases are f32 numbers of size |z|. The worst are high orders at
 *   small |z| (n = 20, |z| = ½), where the upward K recurrence carries
 *   a rounding of K₀, K₁ through 20 steps, and K₀'s series at |w| = 2,
 *   which cancels a factor 20.
 *
 * ## Cost
 *
 * The Miller loop takes ⌈max(n, |z|) + 10 + 12|z|^⅓⌉ steps (about 90 at
 * |z| = 40), Temme's at most 48 in f32 (at |w| = 2). In a shader both are loops with a
 * runtime bound, so the order may be a slider without a rebuild.
 */

/** A complex number. */
export interface Complex {
  re: number;
  im: number;
}

/** A WGSL float literal. */
export function lit(v: number): string {
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

// ── Constants shared by both implementations ───────────────────────

const EULER = 0.5772156649015329;
const TWO_OVER_PI = 0.6366197723675814;
/** J's power series below this |z|. */
export const J_SERIES_RADIUS = 1;
export const J_SERIES_TERMS = 10;
export const MILLER_EXTRA = 10;
export const MILLER_CBRT = 12;
export const MILLER_MAX = 10000;
/** From this |z| on, J and Y start from their expansions at infinity. */
export const FAR = 1000;
/** Hankel's expansion at |z| ≥ `FAR`: a₁…a₆ over (8z)ᵏ, for orders 0 and 1 (DLMF 10.17.1). */
const HANKEL_TERMS = [0, 4].map(mu => {
  const a = [1];
  for (let k = 1; k <= 6; k++) a.push((a[k - 1] * (mu - (2 * k - 1) ** 2)) / (8 * k));
  return a;
});

/** Whether J_n(z) is computed upward from the expansions: the order below |z|, and no growth off the axis that the upward recurrence would amplify. */
export function farJ(n: number, r: number, im: number): boolean {
  return r >= FAR && n < r && n * n * Math.abs(im) <= 4 * r * r;
}

/** Whether Miller's recurrence would have to start past its cap to reach J_n(z). */
export function beyondMiller(n: number, r: number): boolean {
  return Math.max(n, r) + MILLER_EXTRA + MILLER_CBRT * Math.cbrt(r) > MILLER_MAX && n < 2 * r;
}
export const MILLER_START = 1e-30;
export const RESCALE_ABOVE = 1e10;
export const RESCALE_BY = 1e-10;
/** K₀, K₁ by power series below this |w|, Temme's method above. */
const K_SERIES_RADIUS = 2;
const K_SERIES_TERMS = 14;
/**
 * Temme's backward recurrence for K₀, K₁ above |w| = 2 runs from
 * k = ⌈8 + c/|w|⌉: its terms fall like e^(−2 Re √(2kw)), below 1e-16
 * (f64, c = 350) or 1e-7 (f32, c = 80) by then, the imaginary axis
 * (the slowest, Re √(2kw) = √(k|w|)) included.
 */
const TEMME_MIN = 8;
const TEMME_C64 = 350;
const TEMME_C32 = 80;

// ── JS (f64) ────────────────────────────────────────────────────────

export function c(re: number, im: number): Complex {
  return { re, im };
}
export function add(a: Complex, b: Complex): Complex {
  return c(a.re + b.re, a.im + b.im);
}
export function sub(a: Complex, b: Complex): Complex {
  return c(a.re - b.re, a.im - b.im);
}
export function scale(a: Complex, k: number): Complex {
  return c(a.re * k, a.im * k);
}
export function mul(a: Complex, b: Complex): Complex {
  return c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
export function div(a: Complex, b: Complex): Complex {
  // Smith's algorithm: |b|² can overflow where b does not.
  if (Math.abs(b.re) >= Math.abs(b.im)) {
    const r = b.im / b.re;
    const d = b.re + b.im * r;
    return c((a.re + a.im * r) / d, (a.im - a.re * r) / d);
  }
  const r = b.re / b.im;
  const d = b.re * r + b.im;
  return c((a.re * r + a.im) / d, (a.im * r - a.re) / d);
}
/** i·a. */
export function timesI(a: Complex): Complex {
  return c(-a.im, a.re);
}
export function cexp(z: Complex): Complex {
  const e = Math.exp(z.re);
  return c(e * Math.cos(z.im), e * Math.sin(z.im));
}
function clog(z: Complex): Complex {
  return c(Math.log(Math.hypot(z.re, z.im)), Math.atan2(z.im, z.re));
}
function csqrt(z: Complex): Complex {
  const m = Math.hypot(z.re, z.im);
  const re = Math.sqrt(0.5 * (m + Math.abs(z.re)));
  if (re === 0) return c(0, 0);
  const t = z.im / (2 * re);
  return z.re >= 0 ? c(re, t) : c(Math.abs(t), z.im >= 0 ? re : -re);
}
export function cabs(z: Complex): number {
  return Math.hypot(z.re, z.im);
}
/** iᵏ · a for an integer k. */
export function timesIPow(a: Complex, k: number): Complex {
  switch (((k % 4) + 4) % 4) {
    case 0:
      return a;
    case 1:
      return c(-a.im, a.re);
    case 2:
      return c(-a.re, -a.im);
    default:
      return c(a.im, -a.re);
  }
}

const NAN: Complex = c(NaN, NaN);

/** J_n(z) by its power series, n ≥ 0, for small |z|. */
function jSeries(n: number, z: Complex): Complex {
  const h = scale(z, 0.5);
  let pre = c(1, 0);
  for (let j = 1; j <= n; j++) pre = scale(mul(pre, h), 1 / j);
  const q = scale(mul(h, h), -1);
  let t = c(1, 0);
  let acc = c(1, 0);
  for (let k = 1; k <= J_SERIES_TERMS; k++) {
    t = scale(mul(t, q), 1 / (k * (n + k)));
    acc = add(acc, t);
  }
  return mul(pre, acc);
}

/** J_n(z) by Miller's backward recurrence, n ≥ 0. */
function jMiller(n: number, z: Complex): Complex {
  const r = cabs(z);
  const top = Math.min(
    MILLER_MAX,
    Math.ceil(Math.max(n, r) + MILLER_EXTRA + MILLER_CBRT * Math.cbrt(r))
  );
  const s = z.im >= 0 ? 1 : -1;
  const inv = div(c(1, 0), z);
  let above = c(0, 0);
  let v = c(MILLER_START, 0);
  let sum = c(0, 0);
  let jn = c(0, 0);
  // phase = (−is)ᵏ, as iᵖ with p = −s·k mod 4.
  for (let k = top; k >= 1; k--) {
    if (k === n) jn = v;
    sum = add(sum, scale(timesIPow(v, -s * k), 2));
    const next = sub(mul(scale(inv, 2 * k), v), above);
    above = v;
    v = next;
    if (Math.max(Math.abs(v.re), Math.abs(v.im)) > RESCALE_ABOVE) {
      above = scale(above, RESCALE_BY);
      v = scale(v, RESCALE_BY);
      sum = scale(sum, RESCALE_BY);
      jn = scale(jn, RESCALE_BY);
    }
  }
  if (n === 0) jn = v;
  sum = add(sum, v);
  // e^(−isz) = e^(s·Im z) · e^(−is·Re z).
  return div(mul(jn, cexp(c(s * z.im, -s * z.re))), sum);
}

/** J_n(z) upward from Hankel's expansion of J₀ and J₁, where `farJ`. */
function jFar(n: number, z: Complex): Complex {
  // The expansion's cut is the negative axis; J_n(−z) = (−1)ⁿ J_n(z).
  if (z.re < 0) return scale(jFar(n, scale(z, -1)), parity(n));
  const inv = div(c(1, 0), z);
  const q = scale(mul(inv, inv), -1);
  const up = cexp(c(-z.im, z.re));
  const down = cexp(c(z.im, -z.re));
  const cos = scale(add(up, down), 0.5);
  const sin = scale(timesI(sub(up, down)), -0.5);
  const plus = add(cos, sin);
  const minus = sub(sin, cos);
  const [[p0, q0], [p1, q1]] = HANKEL_TERMS.map(a => [
    add(c(1, 0), mul(q, add(c(a[2], 0), mul(q, c(a[4], 0))))),
    mul(inv, add(c(a[1], 0), mul(q, add(c(a[3], 0), mul(q, c(a[5], 0)))))),
  ]);
  const size = csqrt(scale(inv, 1 / Math.PI));
  let lo = mul(size, sub(mul(p0, plus), mul(q0, minus)));
  if (n === 0) return lo;
  let hi = mul(size, add(mul(p1, minus), mul(q1, plus)));
  for (let k = 1; k < n; k++) {
    const next = sub(mul(scale(inv, 2 * k), hi), lo);
    lo = hi;
    hi = next;
  }
  return hi;
}

/** J_n(z) for an integer n ≥ 0. */
function jPos(n: number, z: Complex): Complex {
  const r = cabs(z);
  if (farJ(n, r, z.im)) return jFar(n, z);
  if (beyondMiller(n, r)) return NAN;
  return cabs(z) <= J_SERIES_RADIUS ? jSeries(n, z) : jMiller(n, z);
}

/** [K₀(w), K₁(w)] by their power series. */
function k01Series(w: Complex): [Complex, Complex] {
  const half = scale(w, 0.5);
  const lnHalf = clog(half);
  const l = c(lnHalf.re + EULER, lnHalf.im);
  const q = mul(half, half);
  let t = c(1, 0);
  let i0 = c(1, 0);
  let s0 = c(0, 0);
  let u = c(1, 0);
  let i1 = c(1, 0);
  let s1 = c(1 - 2 * EULER, 0);
  let h = 0;
  for (let k = 1; k <= K_SERIES_TERMS; k++) {
    h += 1 / k;
    t = scale(mul(t, q), 1 / (k * k));
    i0 = add(i0, t);
    s0 = add(s0, scale(t, h));
    u = scale(mul(u, q), 1 / (k * (k + 1)));
    i1 = add(i1, u);
    s1 = add(s1, scale(u, 2 * h + 1 / (k + 1) - 2 * EULER));
  }
  const k0 = sub(s0, mul(l, i0));
  const k1 = sub(add(div(c(1, 0), w), mul(lnHalf, mul(half, i1))), mul(scale(w, 0.25), s1));
  return [k0, k1];
}

/**
 * [K₀(w), K₁(w)] for Re w ≥ 0, |w| > 2, by Temme's method. With
 * u_k = U(k + ½, 1, 2w) (Tricomi's confluent hypergeometric function),
 *
 *   K₀(w) = √π e^(−w) u₀,   K₁(w) = K₀(w) (w + ½ − ¼ u₁/u₀) / w,
 *
 * u_k satisfies u_{k−1} = (2k + 2w) u_k − (k + ½)² u_{k+1} (DLMF 13.3.7)
 * and is its minimal solution, so it is computed downward from zero
 * start values, and normalized by Σ_k c_k u_k = (2w)^(−½) with
 * c_k = ((½)_k)² / k! (Temme 1975). Carried as p_k = c_k u_k, which
 * keeps the factorials out:
 *
 *   p_{k−1} = k/(k − ½)² · [(2k + 2w) p_k − (k + 1) p_{k+1}],
 *
 * K₀ = √(π/2w) e^(−w) p₀ / Σ p_k and u₁/u₀ = 4 p₁/p₀.
 */
function k01Temme(w: Complex): [Complex, Complex] {
  const top = Math.ceil(TEMME_MIN + TEMME_C64 / cabs(w));
  const w2 = scale(w, 2);
  let above = c(0, 0);
  let p = c(MILLER_START, 0);
  let sum = c(0, 0);
  let p1 = c(0, 0);
  for (let k = top; k >= 1; k--) {
    sum = add(sum, p);
    if (k === 1) p1 = p;
    const next = scale(
      sub(mul(c(2 * k + w2.re, w2.im), p), scale(above, k + 1)),
      k / ((k - 0.5) * (k - 0.5))
    );
    above = p;
    p = next;
    if (Math.max(Math.abs(p.re), Math.abs(p.im)) > RESCALE_ABOVE) {
      above = scale(above, RESCALE_BY);
      p = scale(p, RESCALE_BY);
      sum = scale(sum, RESCALE_BY);
      p1 = scale(p1, RESCALE_BY);
    }
  }
  sum = add(sum, p);
  const k0 = div(mul(mul(csqrt(div(c(Math.PI / 2, 0), w)), cexp(scale(w, -1))), p), sum);
  const k1 = div(mul(k0, sub(c(w.re + 0.5, w.im), div(p1, p))), w);
  return [k0, k1];
}

/** K_n(w) for an integer n ≥ 0 and Re w ≥ 0. */
function kRight(n: number, w: Complex): Complex {
  let [k0, k1] = cabs(w) <= K_SERIES_RADIUS ? k01Series(w) : k01Temme(w);
  if (n === 0) return k0;
  const inv = div(c(1, 0), w);
  for (let k = 1; k < n; k++) {
    const next = add(k0, mul(scale(inv, 2 * k), k1));
    k0 = k1;
    k1 = next;
  }
  return k1;
}

/** The Hankel function that decays in z's half plane, and s = ±1 (H⁽¹⁾ for +). */
function hSmall(n: number, z: Complex): Complex {
  const s = z.im >= 0 ? 1 : -1;
  // w = −isz: Re w = s·Im z ≥ 0.
  const w = c(s * z.im, -s * z.re);
  return scale(timesIPow(kRight(n, w), -s * (n + 1)), TWO_OVER_PI);
}

/** The order as an integer ≥ 0 and the sign (−1)ⁿ for a negative one; null if not an integer. */
function order(n: number): [number, number] | null {
  if (!Number.isInteger(n) || Math.abs(n) > MILLER_MAX) return null;
  const m = Math.abs(n);
  return [m, n < 0 && m % 2 === 1 ? -1 : 1];
}

export function complexBesselJ(n: number, z: Complex): Complex {
  const o = order(n);
  return o ? scale(jPos(o[0], z), o[1]) : NAN;
}

function yPos(n: number, z: Complex): Complex {
  const s = z.im >= 0 ? 1 : -1;
  // Y = −is (H_s − J).
  return timesIPow(sub(hSmall(n, z), jPos(n, z)), -s);
}

export function complexBesselY(n: number, z: Complex): Complex {
  const o = order(n);
  return o ? scale(yPos(o[0], z), o[1]) : NAN;
}

/** H⁽ᵏ⁾_n(z), k = 1 or 2. */
function hankel(kind: 1 | 2, n: number, z: Complex): Complex {
  const o = order(n);
  if (!o) return NAN;
  const s = z.im >= 0 ? 1 : -1;
  const hs = hSmall(o[0], z);
  const h = (kind === 1) === s > 0 ? hs : sub(scale(jPos(o[0], z), 2), hs);
  return scale(h, o[1]);
}

export function complexHankel1(n: number, z: Complex): Complex {
  return hankel(1, n, z);
}

export function complexHankel2(n: number, z: Complex): Complex {
  return hankel(2, n, z);
}

function iPos(n: number, w: Complex): Complex {
  return timesIPow(jPos(n, timesI(w)), -n);
}

export function complexBesselI(n: number, w: Complex): Complex {
  const o = order(n);
  return o ? iPos(o[0], w) : NAN;
}

export function complexBesselK(n: number, w: Complex): Complex {
  const o = order(n);
  if (!o) return NAN;
  const m = o[0];
  if (w.re >= 0) return kRight(m, w);
  const z = c(-w.re, -w.im);
  const e = w.im >= 0 ? 1 : -1;
  const k = scale(kRight(m, z), m % 2 === 1 ? -1 : 1);
  return sub(k, scale(timesI(iPos(m, z)), e * Math.PI));
}

// ── JS (f64), real argument ─────────────────────────────────────────
//
// The same methods in real arithmetic, a few times cheaper. On the real
// axis Miller's normalization is 1 = J₀ + 2 Σ J_2k, and Y₀, Y₁ come
// from the same values by Neumann's series (DLMF 10.23.E... in the form
// of Zhang & Jin, "Computation of Special Functions", 1996, §5.2):
//
//   Y₀ = (2/π) [(ln(x/2) + γ) J₀ − 2 Σ_{k≥1} (−1)ᵏ J_2k / k]
//   Y₁ = (2/π) [(ln(x/2) + γ − 1) J₁ − J₀/x
//                + Σ_{m≥1} (−1)^(m+1) (2m+1)/(m(m+1)) J_(2m+1)],
//
// then Y_n upward (Y is dominant). I_n by Miller normalized by
// e^x = I₀ + 2 Σ I_k; K₀, K₁ by the real series and Temme's recurrence.

/** Below this x, Y₀ and Y₁ take their leading terms. */
const Y_TINY = 1e-9;

/** J_n(x), n ≥ 0, x ≥ 0, by the power series. */
function realJSeries(n: number, x: number): number {
  const h = 0.5 * x;
  let pre = 1;
  for (let j = 1; j <= n; j++) pre = (pre * h) / j;
  const q = -h * h;
  let t = 1;
  let acc = 1;
  for (let k = 1; k <= J_SERIES_TERMS; k++) {
    t = (t * q) / (k * (n + k));
    acc += t;
  }
  return pre * acc;
}

/**
 * J_n(x), or Y_n(x) for `wantY`, at x ≥ `FAR`, upward from Hankel's
 * expansion: for J, n < x.
 */
function realFar(n: number, x: number, wantY: boolean): number {
  const q = -1 / (x * x);
  const plus = Math.cos(x) + Math.sin(x);
  const minus = Math.sin(x) - Math.cos(x);
  const [[p0, q0], [p1, q1]] = HANKEL_TERMS.map(a => [
    1 + q * (a[2] + q * a[4]),
    (a[1] + q * (a[3] + q * a[5])) / x,
  ]);
  const size = Math.sqrt(1 / (Math.PI * x));
  let lo = size * (wantY ? p0 * minus + q0 * plus : p0 * plus - q0 * minus);
  if (n === 0) return lo;
  let hi = size * (wantY ? q1 * minus - p1 * plus : p1 * minus + q1 * plus);
  for (let k = 1; k < n; k++) {
    const next = ((2 * k) / x) * hi - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}

/** [J_n(x), Y_n(x)] for n ≥ 0, x > 0; only the one asked for where x ≥ `FAR`. */
function realJY(n: number, x: number, wantY: boolean): [number, number] {
  if (x >= FAR && (wantY || n < x)) {
    const v = realFar(n, x, wantY);
    return [v, v];
  }
  if (beyondMiller(n, x)) return [NaN, NaN];
  if (!wantY && x <= J_SERIES_RADIUS) return [realJSeries(n, x), NaN];
  const top = Math.min(
    MILLER_MAX,
    Math.ceil(Math.max(n, x) + MILLER_EXTRA + MILLER_CBRT * Math.cbrt(x))
  );
  let above = 0;
  let v = MILLER_START;
  let norm = 0;
  let y0sum = 0;
  let y1sum = 0;
  let jn = 0;
  let j1 = 0;
  for (let k = top; k >= 1; k--) {
    if (k === n) jn = v;
    if (k % 2 === 0) {
      const h = k / 2;
      norm += 2 * v;
      y0sum += ((h % 2 === 0 ? 1 : -1) * v) / h;
    } else if (k >= 3) {
      const m = (k - 1) / 2;
      y1sum += ((m % 2 === 0 ? -1 : 1) * (2 * m + 1) * v) / (m * (m + 1));
    } else {
      j1 = v;
    }
    const next = ((2 * k) / x) * v - above;
    above = v;
    v = next;
    if (Math.abs(v) > RESCALE_ABOVE) {
      above *= RESCALE_BY;
      v *= RESCALE_BY;
      norm *= RESCALE_BY;
      y0sum *= RESCALE_BY;
      y1sum *= RESCALE_BY;
      jn *= RESCALE_BY;
      j1 *= RESCALE_BY;
    }
  }
  if (n === 0) jn = v;
  norm += v;
  const j = jn / norm;
  if (!wantY) return [j, NaN];
  let y0: number;
  let y1: number;
  const l = Math.log(0.5 * x) + EULER;
  if (x < Y_TINY) {
    y0 = TWO_OVER_PI * l;
    y1 = -TWO_OVER_PI / x;
  } else {
    const jj0 = v / norm;
    const jj1 = j1 / norm;
    y0 = TWO_OVER_PI * (l * jj0 - (2 * y0sum) / norm);
    y1 = TWO_OVER_PI * ((l - 1) * jj1 - jj0 / x + y1sum / norm);
  }
  if (n === 0) return [j, y0];
  for (let k = 1; k < n; k++) {
    const next = ((2 * k) / x) * y1 - y0;
    y0 = y1;
    y1 = next;
  }
  return [j, y1];
}

/** I_n(x), n ≥ 0, x ≥ 0. */
function realI(n: number, x: number): number {
  if (x <= J_SERIES_RADIUS) {
    const h = 0.5 * x;
    let pre = 1;
    for (let j = 1; j <= n; j++) pre = (pre * h) / j;
    const q = h * h;
    let t = 1;
    let acc = 1;
    for (let k = 1; k <= J_SERIES_TERMS; k++) {
      t = (t * q) / (k * (n + k));
      acc += t;
    }
    return pre * acc;
  }
  const top = Math.min(
    MILLER_MAX,
    Math.ceil(Math.max(n, x) + MILLER_EXTRA + MILLER_CBRT * Math.cbrt(x))
  );
  let above = 0;
  let v = MILLER_START;
  let norm = 0;
  let inn = 0;
  for (let k = top; k >= 1; k--) {
    if (k === n) inn = v;
    norm += 2 * v;
    const next = ((2 * k) / x) * v + above;
    above = v;
    v = next;
    if (v > RESCALE_ABOVE) {
      above *= RESCALE_BY;
      v *= RESCALE_BY;
      norm *= RESCALE_BY;
      inn *= RESCALE_BY;
    }
  }
  if (n === 0) inn = v;
  norm += v;
  return (inn / norm) * Math.exp(x);
}

/** K_n(x), n ≥ 0, x > 0. */
function realK(n: number, x: number): number {
  let k0: number;
  let k1: number;
  if (x <= K_SERIES_RADIUS) {
    const h = 0.5 * x;
    const lh = Math.log(h);
    const q = h * h;
    let t = 1;
    let i0 = 1;
    let s0 = 0;
    let u = 1;
    let i1 = 1;
    let s1 = 1 - 2 * EULER;
    let hk = 0;
    for (let k = 1; k <= K_SERIES_TERMS; k++) {
      hk += 1 / k;
      t = (t * q) / (k * k);
      i0 += t;
      s0 += t * hk;
      u = (u * q) / (k * (k + 1));
      i1 += u;
      s1 += u * (2 * hk + 1 / (k + 1) - 2 * EULER);
    }
    k0 = s0 - (lh + EULER) * i0;
    k1 = 1 / x + lh * h * i1 - 0.25 * x * s1;
  } else {
    // Temme's backward recurrence, as `k01Temme`.
    const top = Math.ceil(TEMME_MIN + TEMME_C64 / x);
    let above = 0;
    let p = MILLER_START;
    let sum = 0;
    let p1 = 0;
    for (let k = top; k >= 1; k--) {
      sum += p;
      if (k === 1) p1 = p;
      const next = (k / ((k - 0.5) * (k - 0.5))) * ((2 * k + 2 * x) * p - (k + 1) * above);
      above = p;
      p = next;
      if (Math.abs(p) > RESCALE_ABOVE) {
        above *= RESCALE_BY;
        p *= RESCALE_BY;
        sum *= RESCALE_BY;
        p1 *= RESCALE_BY;
      }
    }
    sum += p;
    k0 = (Math.sqrt(Math.PI / (2 * x)) * Math.exp(-x) * p) / sum;
    k1 = (k0 * (x + 0.5 - p1 / p)) / x;
  }
  if (n === 0) return k0;
  for (let k = 1; k < n; k++) {
    const next = k0 + ((2 * k) / x) * k1;
    k0 = k1;
    k1 = next;
  }
  return k1;
}

/** (−1)ⁿ for an integer n. */
function parity(n: number): number {
  return Math.abs(n) % 2 === 1 ? -1 : 1;
}

/** An order the recurrences run to: an integer of size at most `MILLER_MAX`. */
const isOrder = (n: number) => Number.isInteger(n) && Math.abs(n) <= MILLER_MAX;

/** J_n(x) for real x and an integer n; NaN for another order. */
export function besselj(n: number, x: number): number {
  if (!isOrder(n)) return NaN;
  const m = Math.abs(n);
  const sign = (n < 0 ? parity(m) : 1) * (x < 0 ? parity(m) : 1);
  return sign * realJY(m, Math.abs(x), false)[0];
}

/** Y_n(x), x ≥ 0 (−∞ at 0); NaN for x < 0, where it is not real. */
export function bessely(n: number, x: number): number {
  if (!(x >= 0) || !isOrder(n)) return NaN;
  const m = Math.abs(n);
  const sign = n < 0 ? parity(m) : 1;
  if (x === 0) return -sign * Infinity;
  return sign * realJY(m, x, true)[1];
}

/** I_n(x) for real x and an integer n. */
export function besseli(n: number, x: number): number {
  if (!isOrder(n)) return NaN;
  const m = Math.abs(n);
  return (x < 0 ? parity(m) : 1) * realI(m, Math.abs(x));
}

/** K_n(x), x ≥ 0 (+∞ at 0); NaN for x < 0, where it is not real. */
export function besselk(n: number, x: number): number {
  if (!(x >= 0) || !isOrder(n)) return NaN;
  if (x === 0) return Infinity;
  return realK(Math.abs(n), x);
}

// ── WGSL (f32) ──────────────────────────────────────────────────────
//
// The same algorithms, line for line, as helpers named `ext_bes_*`
// (shared pieces), `ext_cbes_*`/`ext_c*` (complex) and
// `ext_rbes_*`/`ext_bessel*` (real). Two differences: Temme's
// recurrence starts lower (80/|w| for 350/|w|), and every phase goes through
// `ext_rem_2pi` before `cos`/`sin`, whose accuracy WGSL bounds only on
// [−π, π]. Loops have runtime bounds, so the order can be a uniform.

type Helper = WgslHelper;

/**
 * exp(x) = 2ⁿ · exp(r), r reduced by Cody–Waite, exp(r) by its degree-9
 * Taylor polynomial: WGSL's built-in may carry |x| × 6e-8 (a copy of
 * math's `real_exp`, ticket 0290, so this file stands alone).
 */
export const EXP: Helper = {
  name: 'ext_bes_exp',
  wgsl: `fn ext_bes_exp(x: f32) -> f32 {
  if (x > 88.72283) { return exp(x); }
  if (x < -87.33654) { return 0.0; }
  let n = floor(x * 1.4426950408889634 + 0.5);
  let r = (x - n * 0.693145751953125) - n * 1.4286068203094173e-6;
  let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * (0.0000248015873015873 + r * 0.0000027557319223985893))))))));
  return ldexp(p, i32(n));
}`,
};

/** x mod 2π into [−π, π], Cody–Waite in three parts (as stdlib's `ext_rem_2pi`). */
export const REM_2PI: Helper = {
  name: 'ext_bes_rem_2pi',
  wgsl: `fn ext_bes_rem_2pi(x: f32) -> f32 {
  let n = floor(x * 0.15915494309189535 + 0.5);
  return ((x - n * 6.28125) - n * 0.0019353071693331003) - n * 1.0253131677018246e-11;
}`,
};

export const NAN_H: Helper = {
  name: 'ext_bes_nan',
  // 0/0 at run time (a constant 0.0 / 0.0 is a WGSL compile error).
  wgsl: `fn ext_bes_nan(x: f32) -> f32 {
  let z = x - x;
  return z / z;
}`,
};

export const PARITY: Helper = {
  name: 'ext_bes_parity',
  wgsl: `fn ext_bes_parity(m: f32) -> f32 {
  return 1.0 - 2.0 * (m - 2.0 * floor(0.5 * m));
}`,
};

export const CMUL: Helper = {
  name: 'ext_bes_cmul',
  wgsl: `fn ext_bes_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}`,
};

export const CDIV: Helper = {
  name: 'ext_bes_cdiv',
  wgsl: `fn ext_bes_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  if (abs(b.x) >= abs(b.y)) {
    let r = b.y / b.x;
    let d = b.x + b.y * r;
    return vec2<f32>((a.x + a.y * r) / d, (a.y - a.x * r) / d);
  }
  let r = b.x / b.y;
  let d = b.x * r + b.y;
  return vec2<f32>((a.x * r + a.y) / d, (a.y * r - a.x) / d);
}`,
};

/** iᵏ · a for an integer-valued k. */
export const CIPOW: Helper = {
  name: 'ext_bes_cipow',
  wgsl: `fn ext_bes_cipow(a: vec2<f32>, k: f32) -> vec2<f32> {
  let r = k - 4.0 * floor(0.25 * k);
  if (r == 0.0) { return a; }
  if (r == 1.0) { return vec2<f32>(-a.y, a.x); }
  if (r == 2.0) { return vec2<f32>(-a.x, -a.y); }
  return vec2<f32>(a.y, -a.x);
}`,
};

export const CEXP: Helper = {
  name: 'ext_bes_cexp',
  deps: [EXP, REM_2PI],
  wgsl: `fn ext_bes_cexp(z: vec2<f32>) -> vec2<f32> {
  let e = ext_bes_exp(z.x);
  let r = ext_bes_rem_2pi(z.y);
  return vec2<f32>(e * cos(r), e * sin(r));
}`,
};

/** As `./complex.ts`'s `ext_clog`: scaled, and the imaginary axis set apart. */
const CLOG: Helper = {
  name: 'ext_bes_clog',
  wgsl: `fn ext_bes_clog(z: vec2<f32>) -> vec2<f32> {
  let m = max(abs(z.x), abs(z.y));
  if (m == 0.0) { return vec2<f32>(-1.0e30, 0.0); }
  let a = z.x / m;
  let b = z.y / m;
  var t = atan2(z.y, z.x);
  if (z.x == 0.0) { t = select(-1.5707963267948966, 1.5707963267948966, z.y > 0.0); }
  if (z.y == 0.0) { t = select(0.0, 3.141592653589793, z.x < 0.0); }
  return vec2<f32>(log(m) + 0.5 * log(a * a + b * b), t);
}`,
};

const CSQRT: Helper = {
  name: 'ext_bes_csqrt',
  wgsl: `fn ext_bes_csqrt(z: vec2<f32>) -> vec2<f32> {
  let m = sqrt(z.x * z.x + z.y * z.y);
  let re = sqrt(0.5 * (m + abs(z.x)));
  if (re == 0.0) { return vec2<f32>(0.0, 0.0); }
  let t = z.y / (2.0 * re);
  if (z.x >= 0.0) { return vec2<f32>(re, t); }
  return vec2<f32>(abs(t), select(-re, re, z.y >= 0.0));
}`,
};

/** Miller's start index, shared by the real and complex loops. */
export const MILLER_TOP = (m: string, r: string): string =>
  `min(${lit(MILLER_MAX)}, ceil(max(${m}, ${r}) + ${lit(MILLER_EXTRA)} + ${lit(MILLER_CBRT)} * pow(max(${r}, 1.0e-30), ${lit(1 / 3)})))`;

/** `farJ` and `beyondMiller`, in WGSL. */
export const FAR_J = (n: string, r: string, im: string): string =>
  `${r} >= ${lit(FAR)} && ${n} < ${r} && (${n} / ${r}) * (${n} / ${r}) * abs(${im}) <= 4.0`;
export const BEYOND_MILLER = (n: string, r: string): string =>
  `max(${n}, ${r}) + ${lit(MILLER_EXTRA)} + ${lit(MILLER_CBRT)} * pow(max(${r}, 1.0e-30), ${lit(1 / 3)}) > ${lit(MILLER_MAX)} && ${n} < 2.0 * ${r}`;

export const RESCALE = `${lit(RESCALE_ABOVE)}`;
export const RESCALE_DOWN = `${lit(RESCALE_BY)}`;

/** P or Q of Hankel's expansion: two terms each, the next below 1e-12 at |z| ≥ 1000. */
const [H0, H1] = HANKEL_TERMS;

const C_JFAR: Helper = {
  name: 'ext_cbes_jfar',
  deps: [CMUL, CDIV, CEXP, CSQRT, PARITY],
  wgsl: `fn ext_cbes_jfar(n: f32, z0: vec2<f32>) -> vec2<f32> {
  let left = z0.x < 0.0;
  let z = select(z0, -z0, left);
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), z);
  let q = -ext_bes_cmul(inv, inv);
  let up = 0.5 * ext_bes_cexp(vec2<f32>(-z.y, z.x));
  let down = 0.5 * ext_bes_cexp(vec2<f32>(z.y, -z.x));
  let co = up + down;
  let d = up - down;
  let si = vec2<f32>(d.y, -d.x);
  let plus = co + si;
  let minus = si - co;
  let one = vec2<f32>(1.0, 0.0);
  var size = ext_bes_csqrt(${lit(1 / Math.PI)} * inv);
  if (left) { size = size * ext_bes_parity(n); }
  var lo = ext_bes_cmul(size, ext_bes_cmul(one + ${lit(H0[2])} * q, plus) - ext_bes_cmul(ext_bes_cmul(inv, ${lit(H0[1])} * one + ${lit(H0[3])} * q), minus));
  if (n == 0.0) { return lo; }
  var hi = ext_bes_cmul(size, ext_bes_cmul(one + ${lit(H1[2])} * q, minus) + ext_bes_cmul(ext_bes_cmul(inv, ${lit(H1[1])} * one + ${lit(H1[3])} * q), plus));
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = ext_bes_cmul(2.0 * k * inv, hi) - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

const C_JPOS: Helper = {
  name: 'ext_cbes_jpos',
  deps: [CMUL, CDIV, CIPOW, CEXP, C_JFAR, NAN_H],
  wgsl: `fn ext_cbes_jpos(n: f32, z: vec2<f32>) -> vec2<f32> {
  let r = sqrt(z.x * z.x + z.y * z.y);
  if (r <= ${lit(J_SERIES_RADIUS)}) {
    let h = 0.5 * z;
    var pre = vec2<f32>(1.0, 0.0);
    for (var i = 1; i <= ${MILLER_MAX}; i = i + 1) { let j = f32(i); if (j > n) { break; } pre = ext_bes_cmul(pre, h) / j; }
    let q = -ext_bes_cmul(h, h);
    var t = vec2<f32>(1.0, 0.0);
    var acc = vec2<f32>(1.0, 0.0);
    for (var i = 1; i <= ${J_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      t = ext_bes_cmul(t, q) / (k * (n + k));
      acc = acc + t;
    }
    return ext_bes_cmul(pre, acc);
  }
  if (${FAR_J('n', 'r', 'z.y')}) { return ext_cbes_jfar(n, z); }
  if (${BEYOND_MILLER('n', 'r')}) { let e = ext_bes_nan(n); return vec2<f32>(e, e); }
  let top = ${MILLER_TOP('n', 'r')};
  let s = select(-1.0, 1.0, z.y >= 0.0);
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), z);
  var above = vec2<f32>(0.0, 0.0);
  var v = vec2<f32>(${lit(MILLER_START)}, 0.0);
  var sum = vec2<f32>(0.0, 0.0);
  var jn = vec2<f32>(0.0, 0.0);
  for (var i = i32(top); i >= 1; i = i - 1) {
    let k = f32(i);
    if (k == n) { jn = v; }
    sum = sum + 2.0 * ext_bes_cipow(v, -s * k);
    let next = ext_bes_cmul(2.0 * k * inv, v) - above;
    above = v;
    v = next;
    if (max(abs(v.x), abs(v.y)) > ${RESCALE}) {
      above = above * ${RESCALE_DOWN};
      v = v * ${RESCALE_DOWN};
      sum = sum * ${RESCALE_DOWN};
      jn = jn * ${RESCALE_DOWN};
    }
  }
  if (n == 0.0) { jn = v; }
  sum = sum + v;
  return ext_bes_cdiv(ext_bes_cmul(jn, ext_bes_cexp(vec2<f32>(s * z.y, -s * z.x))), sum);
}`,
};

const C_KRIGHT: Helper = {
  name: 'ext_cbes_kright',
  deps: [CMUL, CDIV, CEXP, CLOG, CSQRT],
  wgsl: `fn ext_cbes_kright(n: f32, w: vec2<f32>) -> vec2<f32> {
  var k0 = vec2<f32>(0.0, 0.0);
  var k1 = vec2<f32>(0.0, 0.0);
  if (sqrt(w.x * w.x + w.y * w.y) <= ${lit(K_SERIES_RADIUS)}) {
    let half = 0.5 * w;
    let lh = ext_bes_clog(half);
    let l = vec2<f32>(lh.x + ${lit(EULER)}, lh.y);
    let q = ext_bes_cmul(half, half);
    var t = vec2<f32>(1.0, 0.0);
    var i0 = vec2<f32>(1.0, 0.0);
    var s0 = vec2<f32>(0.0, 0.0);
    var u = vec2<f32>(1.0, 0.0);
    var i1 = vec2<f32>(1.0, 0.0);
    var s1 = vec2<f32>(${lit(1 - 2 * EULER)}, 0.0);
    var h = 0.0;
    for (var i = 1; i <= ${K_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      h = h + 1.0 / k;
      t = ext_bes_cmul(t, q) / (k * k);
      i0 = i0 + t;
      s0 = s0 + h * t;
      u = ext_bes_cmul(u, q) / (k * (k + 1.0));
      i1 = i1 + u;
      s1 = s1 + (2.0 * h + 1.0 / (k + 1.0) - ${lit(2 * EULER)}) * u;
    }
    k0 = s0 - ext_bes_cmul(l, i0);
    k1 = ext_bes_cdiv(vec2<f32>(1.0, 0.0), w) + ext_bes_cmul(lh, ext_bes_cmul(half, i1)) - ext_bes_cmul(0.25 * w, s1);
  } else {
    let top = ceil(${lit(TEMME_MIN)} + ${lit(TEMME_C32)} / sqrt(w.x * w.x + w.y * w.y));
    var above = vec2<f32>(0.0, 0.0);
    var p = vec2<f32>(${lit(MILLER_START)}, 0.0);
    var sum = vec2<f32>(0.0, 0.0);
    var p1 = vec2<f32>(0.0, 0.0);
    for (var i = i32(top); i >= 1; i = i - 1) {
      let k = f32(i);
      sum = sum + p;
      if (k == 1.0) { p1 = p; }
      let next = k / ((k - 0.5) * (k - 0.5)) * (ext_bes_cmul(vec2<f32>(2.0 * k + 2.0 * w.x, 2.0 * w.y), p) - (k + 1.0) * above);
      above = p;
      p = next;
      if (max(abs(p.x), abs(p.y)) > ${RESCALE}) {
        above = above * ${RESCALE_DOWN};
        p = p * ${RESCALE_DOWN};
        sum = sum * ${RESCALE_DOWN};
        p1 = p1 * ${RESCALE_DOWN};
      }
    }
    sum = sum + p;
    k0 = ext_bes_cdiv(ext_bes_cmul(ext_bes_cmul(ext_bes_csqrt(ext_bes_cdiv(vec2<f32>(${lit(Math.PI / 2)}, 0.0), w)), ext_bes_cexp(-w)), p), sum);
    k1 = ext_bes_cdiv(ext_bes_cmul(k0, w + vec2<f32>(0.5, 0.0) - ext_bes_cdiv(p1, p)), w);
  }
  if (n == 0.0) { return k0; }
  let inv = ext_bes_cdiv(vec2<f32>(1.0, 0.0), w);
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = k0 + ext_bes_cmul(2.0 * k * inv, k1);
    k0 = k1;
    k1 = next;
  }
  return k1;
}`,
};

const C_HSMALL: Helper = {
  name: 'ext_cbes_hsmall',
  deps: [C_KRIGHT, CIPOW],
  wgsl: `fn ext_cbes_hsmall(n: f32, z: vec2<f32>) -> vec2<f32> {
  let s = select(-1.0, 1.0, z.y >= 0.0);
  let k = ext_cbes_kright(n, vec2<f32>(s * z.y, -s * z.x));
  return ${lit(TWO_OVER_PI)} * ext_bes_cipow(k, -s * (n + 1.0));
}`,
};

const C_IPOS: Helper = {
  name: 'ext_cbes_ipos',
  deps: [C_JPOS, CIPOW],
  wgsl: `fn ext_cbes_ipos(n: f32, w: vec2<f32>) -> vec2<f32> {
  return ext_bes_cipow(ext_cbes_jpos(n, vec2<f32>(-w.y, w.x)), -n);
}`,
};

/** The order's preamble of each public helper: m = |n|, NaN off the integers. */
const ORDER_C = `  let m = abs(n);
  if (m != floor(m) || m > ${lit(MILLER_MAX)}) { let q = ext_bes_nan(n); return vec2<f32>(q, q); }
  let sg = select(1.0, ext_bes_parity(m), n < 0.0);`;

const C_J: Helper = {
  name: 'ext_cbesselj',
  deps: [NAN_H, PARITY, C_JPOS],
  wgsl: `fn ext_cbesselj(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  return sg * ext_cbes_jpos(m, z);
}`,
};

const C_Y: Helper = {
  name: 'ext_cbessely',
  deps: [NAN_H, PARITY, C_JPOS, C_HSMALL, CIPOW],
  wgsl: `fn ext_cbessely(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  let s = select(-1.0, 1.0, z.y >= 0.0);
  return sg * ext_bes_cipow(ext_cbes_hsmall(m, z) - ext_cbes_jpos(m, z), -s);
}`,
};

function hankelHelper(kind: 1 | 2): Helper {
  return {
    name: `ext_chankel${kind}`,
    deps: [NAN_H, PARITY, C_JPOS, C_HSMALL],
    wgsl: `fn ext_chankel${kind}(n: f32, z: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  let hs = ext_cbes_hsmall(m, z);
  if (z.y ${kind === 1 ? '>=' : '<'} 0.0) { return sg * hs; }
  return sg * (2.0 * ext_cbes_jpos(m, z) - hs);
}`,
  };
}

const C_H1 = hankelHelper(1);
const C_H2 = hankelHelper(2);

const C_I: Helper = {
  name: 'ext_cbesseli',
  deps: [NAN_H, PARITY, C_IPOS],
  wgsl: `fn ext_cbesseli(n: f32, w: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  return ext_cbes_ipos(m, w);
}`,
};

const C_K: Helper = {
  name: 'ext_cbesselk',
  deps: [NAN_H, PARITY, C_KRIGHT, C_IPOS],
  wgsl: `fn ext_cbesselk(n: f32, w: vec2<f32>) -> vec2<f32> {
${ORDER_C}
  if (w.x >= 0.0) { return ext_cbes_kright(m, w); }
  let z = -w;
  let e = select(-1.0, 1.0, w.y >= 0.0);
  let i = ext_cbes_ipos(m, z);
  return ext_bes_parity(m) * ext_cbes_kright(m, z) - ${lit(Math.PI)} * e * vec2<f32>(-i.y, i.x);
}`,
};

// Real kernels.

const R_FAR: Helper = {
  name: 'ext_rbes_far',
  deps: [REM_2PI],
  wgsl: `fn ext_rbes_far(n: f32, x: f32, wanty: bool) -> f32 {
  let q = -1.0 / (x * x);
  let r = ext_bes_rem_2pi(x);
  let plus = cos(r) + sin(r);
  let minus = sin(r) - cos(r);
  let size = sqrt(${lit(1 / Math.PI)} / x);
  let p0 = 1.0 + ${lit(H0[2])} * q;
  let q0 = (${lit(H0[1])} + ${lit(H0[3])} * q) / x;
  let p1 = 1.0 + ${lit(H1[2])} * q;
  let q1 = (${lit(H1[1])} + ${lit(H1[3])} * q) / x;
  var lo = size * select(p0 * plus - q0 * minus, p0 * minus + q0 * plus, wanty);
  if (n == 0.0) { return lo; }
  var hi = size * select(p1 * minus + q1 * plus, q1 * minus - p1 * plus, wanty);
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = 2.0 * k / x * hi - lo;
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};

const R_JY: Helper = {
  name: 'ext_rbes_jy',
  deps: [R_FAR, NAN_H],
  wgsl: `fn ext_rbes_jy(n: f32, x: f32, wanty: f32) -> vec2<f32> {
  if (x >= ${lit(FAR)} && (wanty != 0.0 || n < x)) { let f = ext_rbes_far(n, x, wanty != 0.0); return vec2<f32>(f, f); }
  if (${BEYOND_MILLER('n', 'x')}) { let e = ext_bes_nan(n); return vec2<f32>(e, e); }
  if (wanty == 0.0 && x <= ${lit(J_SERIES_RADIUS)}) {
    let h = 0.5 * x;
    var pre = 1.0;
    for (var i = 1; i <= ${MILLER_MAX}; i = i + 1) { let j = f32(i); if (j > n) { break; } pre = pre * h / j; }
    let q = -h * h;
    var t = 1.0;
    var acc = 1.0;
    for (var i = 1; i <= ${J_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      t = t * q / (k * (n + k));
      acc = acc + t;
    }
    return vec2<f32>(pre * acc, 0.0);
  }
  let top = ${MILLER_TOP('n', 'x')};
  var above = 0.0;
  var v = ${lit(MILLER_START)};
  var norm = 0.0;
  var y0sum = 0.0;
  var y1sum = 0.0;
  var jn = 0.0;
  var j1 = 0.0;
  for (var i = i32(top); i >= 1; i = i - 1) {
    let k = f32(i);
    if (k == n) { jn = v; }
    let hk = floor(0.5 * k);
    if (k == 2.0 * hk) {
      norm = norm + 2.0 * v;
      y0sum = y0sum + (1.0 - 2.0 * (hk - 2.0 * floor(0.5 * hk))) * v / hk;
    } else if (k >= 3.0) {
      y1sum = y1sum - (1.0 - 2.0 * (hk - 2.0 * floor(0.5 * hk))) * (2.0 * hk + 1.0) * v / (hk * (hk + 1.0));
    } else {
      j1 = v;
    }
    let next = 2.0 * k / x * v - above;
    above = v;
    v = next;
    if (abs(v) > ${RESCALE}) {
      above = above * ${RESCALE_DOWN};
      v = v * ${RESCALE_DOWN};
      norm = norm * ${RESCALE_DOWN};
      y0sum = y0sum * ${RESCALE_DOWN};
      y1sum = y1sum * ${RESCALE_DOWN};
      jn = jn * ${RESCALE_DOWN};
      j1 = j1 * ${RESCALE_DOWN};
    }
  }
  if (n == 0.0) { jn = v; }
  norm = norm + v;
  let j = jn / norm;
  if (wanty == 0.0) { return vec2<f32>(j, 0.0); }
  let l = log(0.5 * x) + ${lit(EULER)};
  var y0 = ${lit(TWO_OVER_PI)} * l;
  var y1 = ${lit(-TWO_OVER_PI)} / x;
  if (x >= ${lit(Y_TINY)}) {
    let jj0 = v / norm;
    let jj1 = j1 / norm;
    y0 = ${lit(TWO_OVER_PI)} * (l * jj0 - 2.0 * y0sum / norm);
    y1 = ${lit(TWO_OVER_PI)} * ((l - 1.0) * jj1 - jj0 / x + y1sum / norm);
  }
  if (n == 0.0) { return vec2<f32>(j, y0); }
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = 2.0 * k / x * y1 - y0;
    y0 = y1;
    y1 = next;
  }
  return vec2<f32>(j, y1);
}`,
};

const R_I: Helper = {
  name: 'ext_rbes_i',
  deps: [EXP],
  wgsl: `fn ext_rbes_i(n: f32, x: f32) -> f32 {
  if (x <= ${lit(J_SERIES_RADIUS)}) {
    let h = 0.5 * x;
    var pre = 1.0;
    for (var i = 1; i <= ${MILLER_MAX}; i = i + 1) { let j = f32(i); if (j > n) { break; } pre = pre * h / j; }
    let q = h * h;
    var t = 1.0;
    var acc = 1.0;
    for (var i = 1; i <= ${J_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      t = t * q / (k * (n + k));
      acc = acc + t;
    }
    return pre * acc;
  }
  let top = ${MILLER_TOP('n', 'x')};
  var above = 0.0;
  var v = ${lit(MILLER_START)};
  var norm = 0.0;
  var inn = 0.0;
  for (var i = i32(top); i >= 1; i = i - 1) {
    let k = f32(i);
    if (k == n) { inn = v; }
    norm = norm + 2.0 * v;
    let next = 2.0 * k / x * v + above;
    above = v;
    v = next;
    if (v > ${RESCALE}) {
      above = above * ${RESCALE_DOWN};
      v = v * ${RESCALE_DOWN};
      norm = norm * ${RESCALE_DOWN};
      inn = inn * ${RESCALE_DOWN};
    }
  }
  if (n == 0.0) { inn = v; }
  norm = norm + v;
  return inn / norm * ext_bes_exp(x);
}`,
};

const R_K: Helper = {
  name: 'ext_rbes_k',
  deps: [EXP],
  wgsl: `fn ext_rbes_k(n: f32, x: f32) -> f32 {
  var k0 = 0.0;
  var k1 = 0.0;
  if (x <= ${lit(K_SERIES_RADIUS)}) {
    let h = 0.5 * x;
    let lh = log(h);
    let q = h * h;
    var t = 1.0;
    var i0 = 1.0;
    var s0 = 0.0;
    var u = 1.0;
    var i1 = 1.0;
    var s1 = ${lit(1 - 2 * EULER)};
    var hk = 0.0;
    for (var i = 1; i <= ${K_SERIES_TERMS}; i = i + 1) {
      let k = f32(i);
      hk = hk + 1.0 / k;
      t = t * q / (k * k);
      i0 = i0 + t;
      s0 = s0 + t * hk;
      u = u * q / (k * (k + 1.0));
      i1 = i1 + u;
      s1 = s1 + u * (2.0 * hk + 1.0 / (k + 1.0) - ${lit(2 * EULER)});
    }
    k0 = s0 - (lh + ${lit(EULER)}) * i0;
    k1 = 1.0 / x + lh * h * i1 - 0.25 * x * s1;
  } else {
    let top = ceil(${lit(TEMME_MIN)} + ${lit(TEMME_C32)} / x);
    var above = 0.0;
    var p = ${lit(MILLER_START)};
    var sum = 0.0;
    var p1 = 0.0;
    for (var i = i32(top); i >= 1; i = i - 1) {
      let k = f32(i);
      sum = sum + p;
      if (k == 1.0) { p1 = p; }
      let next = k / ((k - 0.5) * (k - 0.5)) * ((2.0 * k + 2.0 * x) * p - (k + 1.0) * above);
      above = p;
      p = next;
      if (abs(p) > ${RESCALE}) {
        above = above * ${RESCALE_DOWN};
        p = p * ${RESCALE_DOWN};
        sum = sum * ${RESCALE_DOWN};
        p1 = p1 * ${RESCALE_DOWN};
      }
    }
    sum = sum + p;
    k0 = sqrt(${lit(Math.PI / 2)} / x) * ext_bes_exp(-x) * p / sum;
    k1 = k0 * (x + 0.5 - p1 / p) / x;
  }
  if (n == 0.0) { return k0; }
  for (var i = 1; i < ${MILLER_MAX}; i = i + 1) {
    let k = f32(i);
    if (k >= n) { break; }
    let next = k0 + 2.0 * k / x * k1;
    k0 = k1;
    k1 = next;
  }
  return k1;
}`,
};

const ORDER_R = `  let m = abs(n);
  if (m != floor(m) || m > ${lit(MILLER_MAX)}) { return ext_bes_nan(n); }
  let sg = select(1.0, ext_bes_parity(m), n < 0.0);`;

const R_J: Helper = {
  name: 'ext_besselj',
  deps: [NAN_H, PARITY, R_JY],
  wgsl: `fn ext_besselj(n: f32, x: f32) -> f32 {
${ORDER_R}
  let sx = select(1.0, ext_bes_parity(m), x < 0.0);
  return sg * sx * ext_rbes_jy(m, abs(x), 0.0).x;
}`,
};

const R_Y: Helper = {
  name: 'ext_bessely',
  deps: [NAN_H, PARITY, R_JY],
  wgsl: `fn ext_bessely(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x < 0.0) { return ext_bes_nan(x); }
  if (x == 0.0) { return -sg / abs(x); }
  return sg * ext_rbes_jy(m, x, 1.0).y;
}`,
};

const R_I_PUB: Helper = {
  name: 'ext_besseli',
  deps: [NAN_H, PARITY, R_I],
  wgsl: `fn ext_besseli(n: f32, x: f32) -> f32 {
${ORDER_R}
  let sx = select(1.0, ext_bes_parity(m), x < 0.0);
  return sx * ext_rbes_i(m, abs(x));
}`,
};

const R_K_PUB: Helper = {
  name: 'ext_besselk',
  deps: [NAN_H, PARITY, R_K],
  wgsl: `fn ext_besselk(n: f32, x: f32) -> f32 {
${ORDER_R}
  if (x < 0.0) { return ext_bes_nan(x); }
  if (x == 0.0) { return 1.0 / abs(x); }
  return ext_rbes_k(m, x);
}`,
};

/** The WGSL helpers: each one's source and the helpers it calls. */
export interface WgslHelper {
  name: string;
  wgsl: string;
  deps?: WgslHelper[];
}

/**
 * The WGSL entry points, by function: `real` takes `(n: f32, x: f32) -> f32`,
 * `complex` takes `(n: f32, z: vec2<f32>) -> vec2<f32>`. Each helper
 * lists the helpers it calls (`deps`), so a caller can emit its closure.
 */
export const BESSEL_WGSL: Record<string, { real?: WgslHelper; complex: WgslHelper }> = {
  besselj: { real: R_J, complex: C_J },
  bessely: { real: R_Y, complex: C_Y },
  besseli: { real: R_I_PUB, complex: C_I },
  besselk: { real: R_K_PUB, complex: C_K },
  hankel1: { complex: C_H1 },
  hankel2: { complex: C_H2 },
};
