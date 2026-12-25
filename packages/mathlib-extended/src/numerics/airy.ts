/**
 * The Airy functions Ai, Ai′, Bi, Bi′ (ticket 1103), real and complex,
 * each a JS implementation (f64, the reference) and a WGSL one (f32),
 * written from one algorithm with two parameter sets: the WGSL is the
 * same method with fewer quadrature nodes and earlier switches.
 *
 * Self-contained: this file imports nothing, and nothing in it knows
 * about Versiera (`../airy.ts` registers it). The public forms are
 * `airyAi(x)` … for real x, `airyAiComplex([re, im])` … for complex z,
 * and `AIRY_WGSL`, the WGSL source of each.
 *
 * Written for this library, not ported: no open-source code was copied.
 * The method follows A. Gil, J. Segura and N. M. Temme, "Computing
 * complex Airy functions by numerical quadrature", Numerical Algorithms
 * 30 (2002) 11–23, and the connection formulas of DLMF §9.2.
 *
 * ## The two pieces
 *
 * **Maclaurin series** (DLMF 9.4.1–9.4.4), for small |z|:
 *
 *   Ai(z) = c₁ f(z) − c₂ g(z),  Bi(z) = √3 (c₁ f(z) + c₂ g(z)),
 *   f = Σ 3^k (⅓)_k z^(3k)/(3k)!,  g = Σ 3^k (⅔)_k z^(3k+1)/(3k+1)!,
 *
 * c₁ = Ai(0), c₂ = −Ai′(0), and the same with f′, g′ for the derivatives.
 * f and g grow like e^|ζ|, ζ = ⅔ z^(3/2), so the series cancels where Ai
 * is small: right of the anti-Stokes lines |arg z| = π/3 (by e^(2|ζ|) on
 * the positive axis), and on the negative axis. Where Ai is large
 * (π/2 ≤ |arg z| ≤ 2π/3) it loses almost nothing, and serves out to
 * |z| = 8 (6 on the GPU), with 36 (22) terms.
 *
 * **Gauss–Laguerre quadrature** for larger |z|, |arg z| ≤ 2π/3. From
 * Ai(z) = √(z/3) K_⅓(ζ)/π, Ai′(z) = −z K_⅔(ζ)/(π√3) and
 * K_ν(ζ) = √(π/2ζ) e^(−ζ)/Γ(ν+½) ∫₀^∞ e^(−t) t^(ν−½) (1 + t/2ζ)^(ν−½) dt:
 *
 *   Ai(z)  =  e^(−ζ) z^(−¼) / (2√π) · Σ wᵢ (1 + xᵢ/2ζ)^(−⅙),
 *   Ai′(z) = −e^(−ζ) z^(¼)  / (2√π) · Σ wᵢ′ (1 + xᵢ′/2ζ)^(⅙),
 *
 * with the nodes and weights of t^(∓⅙) e^(−t), the weights divided by
 * Γ(⅚), Γ(7/6) (`scripts/airy-reference.py nodes`). The integrand has a
 * branch point at t = −2ζ, which reaches the path as |arg z| → 2π/3, so
 * the quadrature needs |z| larger there: the switch radius grows with
 * |arg z| (R₀ below π/3, R₁ below π/2, R_max beyond).
 *
 * **Everywhere else** by connection (DLMF 9.2.10–12), ω = e^(2πi/3):
 *
 *   Ai(z) + ω Ai(ωz) + ω̄ Ai(ω̄z) = 0,   Ai′(z) + ω̄ Ai′(ωz) + ω Ai′(ω̄z) = 0,
 *   Bi(z) = e^(iπ/6) Ai(ωz) + e^(−iπ/6) Ai(ω̄z),
 *   Bi′(z) = e^(5iπ/6) Ai′(ωz) + e^(−5iπ/6) Ai′(ω̄z).
 *
 * Of the three points z, ωz, ω̄z at most one lies beyond |arg| = 2π/3;
 * the other two are computed directly and the third from the first
 * relation. Every function is real on ℝ, so f(z̄) = conj f(z) and only
 * Im z ≥ 0 is computed.
 *
 * ## The real kernels
 *
 * Real arguments do not go through the complex path. x ≥ 0: the real
 * series, then (Ai, Ai′) the real quadrature, all real arithmetic; Bi
 * and Bi′ keep the series out to R_max (no cancellation: every term is
 * positive), then take one complex quadrature at x e^(2πi/3). x < 0: the
 * series to |x| = R_neg, then one complex quadrature at |x| e^(iπ/3),
 * which gives all four functions as real parts, e.g.
 * Ai(−r) = −2 Re(ω̄ Ai(r e^(iπ/3))).
 *
 * ## Accuracy (test/numerics/airy.test.ts, against mpmath)
 *
 * Measured relative to max(|f|, envelope), the envelope being the size
 * of the asymptotic form without its oscillation, since on the negative
 * axis and in the plane the functions have zeros. JS (24 nodes):
 * ≤ 3e-13 everywhere tested (|z| ≤ 50, x on [−50, 40]); the largest
 * errors are at x ≈ −45, where the phase ζ ≈ 200 carries a rounding of
 * 2^-53 of its size. WGSL (16 nodes): the method itself (run in f64)
 * ≤ 6e-9. In f32, with correctly rounded built-ins: ≤ 8e-6 for
 * |z| ≤ 10 and ≤ 1e-6 · (1 + |ζ|) everywhere, the phase of e^(−ζ) being
 * an f32 number: about 2e-5 at x = −50. A device's `exp` may add
 * |Re ζ| · 6e-8 relative. Bi overflows f32 past x ≈ 26, and Ai flushes
 * to 0 there.
 */

import { cinv as inv } from '../complex.js';

/** A complex number as a pair, [re, im]: the kernels' public form. */
export type Pair = [number, number];

interface Complex {
  re: number;
  im: number;
}

/** A WGSL helper: its name, its text, and the helpers it calls. */
interface Helper {
  name: string;
  wgsl: string;
  deps?: Helper[];
}

/** A WGSL float literal: always with a point or an exponent. */
function lit(v: number): string {
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

// ── Constants ───────────────────────────────────────────────────────

/** Ai(0) and −Ai′(0). */
const C1 = 0.3550280538878172;
const C2 = 0.2588194037928068;
const SQRT3 = 1.7320508075688772;
const INV_2_SQRT_PI = 0.28209479177387814;

// Generalized Gauss–Laguerre rules (`scripts/airy-reference.py nodes`):
// weight t^(−1/6) e^(−t) for Ai, t^(1/6) e^(−t) for Ai′, weights over Γ(α+1).
// prettier-ignore
const AI_NODES_24 = [0.04699502422331009, 0.28319211801001093, 0.7225970104304271, 1.367171454877345, 2.219687667648621, 3.283885048071205, 4.564572119021751, 6.067755542073141, 7.800810228220713, 9.772703927371161, 11.994294797782242, 14.47872906550771, 17.241979582632098, 20.30358841135835, 23.687714249877082, 27.42465192958222, 31.553114268220657, 36.12380870298378, 41.2053540407272, 46.894774892151815, 53.337940514273185, 60.7750258681664, 69.66484692198797, 81.18480661480159];
// prettier-ignore
const AI_WEIGHTS_24 = [0.19023331912327784, 0.2779860425113669, 0.24590469481119695, 0.16028791873171716, 0.08070130674067373, 0.03190872642464994, 0.009963053839593545, 0.002456618120084379, 0.00047666858018014695, 7.232489786106273e-05, 8.505166279637527e-06, 7.662194569513468e-07, 5.210888353170742e-08, 2.6264036848267054e-09, 9.586970468640044e-11, 2.461536736695329e-12, 4.282353231280174e-14, 4.805964630051078e-16, 3.255636401253765e-18, 1.2119843967705155e-20, 2.1542261529443894e-23, 1.4521074753790186e-26, 2.400350054476994e-30, 3.243264397787052e-35];
// prettier-ignore
const AIP_NODES_24 = [0.07183304032830744, 0.3399437845169783, 0.8101544463557788, 1.4844926509467902, 2.3658242797942433, 3.4579764288845745, 4.765838708292825, 6.295493301081432, 8.054386248715923, 10.051553209824483, 12.297918217690556, 14.80669260834836, 17.59391501738584, 20.679195702255946, 24.08676620525843, 27.84700191129389, 31.998708345682758, 36.59270466763307, 41.69775173692535, 47.411066731303634, 53.87880173843134, 61.34159456747035, 70.25915401353284, 81.81123243804632];
// prettier-ignore
const AIP_WEIGHTS_24 = [0.10841433703100269, 0.23644775768706908, 0.2647269622458194, 0.2027917960984815, 0.1151687813299708, 0.05005662940126936, 0.016880852867071926, 0.004438850270501022, 0.0009097742498098257, 0.0001447361122308903, 1.7741713923430974e-05, 1.658172928345867e-06, 1.1653657988476917e-07, 6.050382462663379e-09, 2.2688120066443607e-10, 5.970755011224358e-12, 1.0626133834205478e-13, 1.2179774215661096e-15, 8.415386402309142e-18, 3.191828413322482e-20, 5.775351741877349e-23, 3.961047793576722e-26, 6.661975064273014e-30, 9.168798896182574e-35];
// prettier-ignore
const AI_NODES_16 = [0.06990398696320012, 0.42165505312349194, 1.077886957549787, 2.0450072400706083, 3.3325893906291646, 4.954060392944802, 6.92756445609959, 9.277260547765161, 12.035318078569212, 15.245086026697372, 18.966368966022284, 23.28480784962387, 28.33015260757935, 34.316856109937646, 41.65487031615267, 51.393945353605126];
// prettier-ignore
const AI_WEIGHTS_16 = [0.2588988978068494, 0.33764875762032165, 0.24127996009141703, 0.11449839836208071, 0.037573206003180946, 0.008587485719096285, 0.0013568625865938019, 0.00014562609299192123, 1.0327742861068355e-05, 4.652025795086841e-07, 1.258227333298091e-08, 1.8837091810660654e-10, 1.3793873710236517e-12, 4.02916926591655e-15, 3.1897440528215794e-18, 2.594263589983128e-22];
// prettier-ignore
const AIP_NODES_16 = [0.10650868337912284, 0.5045951155037972, 1.2048874933177716, 2.2140465993477894, 3.5419169888146116, 5.202171768085575, 7.213182107425566, 9.599322961711245, 12.3929780044988, 15.637720342534022, 19.39360520131596, 23.746578173839133, 28.82679983703437, 34.84935526158435, 42.22537043072563, 52.00762769754892];
// prettier-ignore
const AIP_WEIGHTS_16 = [0.16585361814449154, 0.31838881056184604, 0.2844043569647497, 0.1568484548377706, 0.057476477235395826, 0.014309606135519924, 0.0024220419221054664, 0.00027516887834547335, 2.0476585686092444e-05, 9.61352597386852e-07, 2.6961474686768343e-08, 4.16865043855219e-10, 3.1428214138715952e-12, 9.430118685797884e-15, 7.658545903363099e-18, 6.391870985048187e-22];

interface Params {
  aiNodes: readonly number[];
  aiWeights: readonly number[];
  aipNodes: readonly number[];
  aipWeights: readonly number[];
  /** Maclaurin terms (k = 0 … terms − 1). */
  terms: number;
  /** Series below this |z| for |arg z| < π/3 (and the real Ai, x > 0). */
  r0: number;
  /** … for π/3 ≤ |arg z| < π/2. */
  r1: number;
  /** … for |arg z| ≥ π/2 (and the real Bi, x > 0). */
  rMax: number;
  /** Series below this |x| on the negative real axis. */
  rNeg: number;
}

/** The JS (f64) reference. */
const JS: Params = {
  aiNodes: AI_NODES_24,
  aiWeights: AI_WEIGHTS_24,
  aipNodes: AIP_NODES_24,
  aipWeights: AIP_WEIGHTS_24,
  terms: 36,
  r0: 2.5,
  r1: 4,
  rMax: 8,
  rNeg: 3,
};

/** The WGSL (f32) version: fewer nodes, earlier switches. */
const GPU: Params = {
  aiNodes: AI_NODES_16,
  aiWeights: AI_WEIGHTS_16,
  aipNodes: AIP_NODES_16,
  aipWeights: AIP_WEIGHTS_16,
  terms: 22,
  r0: 1.5,
  r1: 2.5,
  rMax: 6,
  rNeg: 2,
};

// ── JS (f64) ────────────────────────────────────────────────────────

function c(re: number, im: number): Complex {
  return { re, im };
}
function add(a: Complex, b: Complex): Complex {
  return c(a.re + b.re, a.im + b.im);
}
function mul(a: Complex, b: Complex): Complex {
  return c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
function scale(a: Complex, s: number): Complex {
  return c(a.re * s, a.im * s);
}
function exp(z: Complex): Complex {
  const e = Math.exp(z.re);
  return c(e * Math.cos(z.im), e * Math.sin(z.im));
}
function log(z: Complex): Complex {
  return c(Math.log(Math.hypot(z.re, z.im)), Math.atan2(z.im, z.re));
}
function conj(z: Complex): Complex {
  return c(z.re, -z.im);
}

const OMEGA = c(-0.5, SQRT3 / 2);
const OMEGA_BAR = c(-0.5, -SQRT3 / 2);
const E_PI_6 = c(SQRT3 / 2, 0.5);
const E_5PI_6 = c(-SQRT3 / 2, 0.5);

/**
 * The series: [c₁ f, c₂ g] (d = 0) or [c₁ f′, c₂ g′] (d = 1), so that
 * Ai = F − G and Bi = √3 (F + G).
 */
function seriesComplex(z: Complex, d: 0 | 1, terms: number): [Complex, Complex] {
  const z3 = mul(z, mul(z, z));
  let f: Complex, g: Complex;
  if (d === 0) {
    let t = c(1, 0);
    let u = z;
    f = t;
    g = u;
    for (let k = 1; k < terms; k++) {
      t = scale(mul(t, z3), 1 / ((3 * k - 1) * (3 * k)));
      u = scale(mul(u, z3), 1 / (3 * k * (3 * k + 1)));
      f = add(f, t);
      g = add(g, u);
    }
  } else {
    let t = scale(mul(z, z), 0.5);
    let u = c(1, 0);
    f = t;
    g = u;
    for (let k = 1; k < terms; k++) {
      t = scale(mul(t, z3), 1 / (3 * k * (3 * k + 2)));
      u = scale(mul(u, z3), 1 / ((3 * k - 2) * (3 * k)));
      f = add(f, t);
      g = add(g, u);
    }
  }
  return [scale(f, C1), scale(g, C2)];
}

function seriesReal(x: number, d: 0 | 1, terms: number): [number, number] {
  const x3 = x * x * x;
  let f: number, g: number;
  if (d === 0) {
    let t = 1;
    let u = x;
    f = t;
    g = u;
    for (let k = 1; k < terms; k++) {
      t *= x3 / ((3 * k - 1) * (3 * k));
      u *= x3 / (3 * k * (3 * k + 1));
      f += t;
      g += u;
    }
  } else {
    let t = 0.5 * x * x;
    let u = 1;
    f = t;
    g = u;
    for (let k = 1; k < terms; k++) {
      t *= x3 / (3 * k * (3 * k + 2));
      u *= x3 / ((3 * k - 2) * (3 * k));
      f += t;
      g += u;
    }
  }
  return [C1 * f, C2 * g];
}

/** Ai(z) (d = 0) or Ai′(z) (d = 1) by quadrature, |arg z| < 2π/3. */
function quadComplex(z: Complex, d: 0 | 1, p: Params): Complex {
  const lz = log(z);
  const zeta = scale(exp(scale(lz, 1.5)), 2 / 3);
  const q = scale(inv(zeta), 0.5);
  const nodes = d === 0 ? p.aiNodes : p.aipNodes;
  const weights = d === 0 ? p.aiWeights : p.aipWeights;
  const power = d === 0 ? -1 / 6 : 1 / 6;
  let s = c(0, 0);
  for (let i = 0; i < nodes.length; i++) {
    const v = exp(scale(log(c(1 + nodes[i] * q.re, nodes[i] * q.im)), power));
    s = add(s, scale(v, weights[i]));
  }
  const quarter = d === 0 ? -0.25 : 0.25;
  const e = exp(c(-zeta.re + quarter * lz.re, -zeta.im + quarter * lz.im));
  return scale(mul(e, s), d === 0 ? INV_2_SQRT_PI : -INV_2_SQRT_PI);
}

/** Ai(x) or Ai′(x) by quadrature, x > 0, in real arithmetic. */
function quadReal(x: number, d: 0 | 1, p: Params): number {
  const zeta = (2 / 3) * x * Math.sqrt(x);
  const q = 0.5 / zeta;
  const nodes = d === 0 ? p.aiNodes : p.aipNodes;
  const weights = d === 0 ? p.aiWeights : p.aipWeights;
  const power = d === 0 ? -1 / 6 : 1 / 6;
  let s = 0;
  for (let i = 0; i < nodes.length; i++) s += weights[i] * Math.pow(1 + nodes[i] * q, power);
  const quarter = d === 0 ? -0.25 : 0.25;
  return (d === 0 ? INV_2_SQRT_PI : -INV_2_SQRT_PI) * Math.exp(-zeta + quarter * Math.log(x)) * s;
}

/** Ai or Ai′ for |arg z| ≤ 2π/3: the series or the quadrature. */
function baseComplex(z: Complex, d: 0 | 1, p: Params): Complex {
  const r = Math.hypot(z.re, z.im);
  const ay = Math.abs(z.im);
  const radius = ay < SQRT3 * z.re ? p.r0 : z.re > 0 ? p.r1 : p.rMax;
  if (r < radius) {
    const [f, g] = seriesComplex(z, d, p.terms);
    return c(f.re - g.re, f.im - g.im);
  }
  return quadComplex(z, d, p);
}

/** kind: 0 Ai, 1 Ai′, 2 Bi, 3 Bi′. */
function airyComplex(z0: Complex, kind: 0 | 1 | 2 | 3, p: Params): Complex {
  const lower = z0.im < 0;
  const z = lower ? conj(z0) : z0;
  const d = (kind & 1) as 0 | 1;
  // arg z > 2π/3 (Im z ≥ 0): z is the far point; else ωz is.
  const far = z.re < 0 && z.im < -SQRT3 * z.re;
  let out: Complex;
  if (kind < 2 && !far) {
    out = baseComplex(z, d, p);
  } else {
    let a1: Complex, a2: Complex;
    if (far) {
      a1 = baseComplex(mul(OMEGA, z), d, p);
      a2 = baseComplex(mul(OMEGA_BAR, z), d, p);
    } else {
      const a0 = baseComplex(z, d, p);
      a2 = baseComplex(mul(OMEGA_BAR, z), d, p);
      // a1 = −ω̄ a0 − ω a2 (Ai); b1 = −ω b0 − ω̄ b2 (Ai′).
      a1 =
        d === 0
          ? scale(add(mul(OMEGA_BAR, a0), mul(OMEGA, a2)), -1)
          : scale(add(mul(OMEGA, a0), mul(OMEGA_BAR, a2)), -1);
    }
    if (kind === 0) out = scale(add(mul(OMEGA, a1), mul(OMEGA_BAR, a2)), -1);
    else if (kind === 1) out = scale(add(mul(OMEGA_BAR, a1), mul(OMEGA, a2)), -1);
    else if (kind === 2) out = add(mul(E_PI_6, a1), mul(conj(E_PI_6), a2));
    else out = add(mul(E_5PI_6, a1), mul(conj(E_5PI_6), a2));
  }
  return lower ? conj(out) : out;
}

/** kind: 0 Ai, 1 Ai′, 2 Bi, 3 Bi′, for real x. */
function airyReal(x: number, kind: 0 | 1 | 2 | 3, p: Params): number {
  const d = (kind & 1) as 0 | 1;
  const bi = kind >= 2;
  if (Number.isNaN(x)) return NaN;
  if (x >= 0) {
    if (x < (bi ? p.rMax : p.r0)) {
      const [f, g] = seriesReal(x, d, p.terms);
      return bi ? SQRT3 * (f + g) : f - g;
    }
    if (!bi) return quadReal(x, d, p);
    if (x === Infinity) return Infinity;
    // Bi(x) = 2 Re(e^(iπ/6) Ai(x e^(2πi/3))), Bi′ with e^(5iπ/6) Ai′.
    const a = quadComplex(c(-0.5 * x, 0.5 * SQRT3 * x), d, p);
    return d === 0 ? SQRT3 * a.re - a.im : -SQRT3 * a.re - a.im;
  }
  const r = -x;
  if (r < p.rNeg) {
    const [f, g] = seriesReal(x, d, p.terms);
    return bi ? SQRT3 * (f + g) : f - g;
  }
  // A = Ai(r e^(iπ/3)) or Ai′(r e^(iπ/3)); its conjugate is the value at
  // r e^(−iπ/3), so each function is twice a real part.
  const a = quadComplex(c(0.5 * r, 0.5 * SQRT3 * r), d, p);
  if (kind === 0) return a.re - SQRT3 * a.im; // −2 Re(ω̄ A)
  if (kind === 1) return a.re + SQRT3 * a.im; // −2 Re(ω A)
  if (kind === 2) return SQRT3 * a.re + a.im; // 2 Re(e^(−iπ/6) A)
  return -SQRT3 * a.re + a.im; // 2 Re(e^(−5iπ/6) A)
}

export const airyAi = (x: number): number => airyReal(x, 0, JS);
export const airyAiPrime = (x: number): number => airyReal(x, 1, JS);
export const airyBi = (x: number): number => airyReal(x, 2, JS);
export const airyBiPrime = (x: number): number => airyReal(x, 3, JS);
const pair = (z: Complex): Pair => [z.re, z.im];
export const airyAiComplex = (z: Pair): Pair => pair(airyComplex(c(z[0], z[1]), 0, JS));
export const airyAiPrimeComplex = (z: Pair): Pair => pair(airyComplex(c(z[0], z[1]), 1, JS));
export const airyBiComplex = (z: Pair): Pair => pair(airyComplex(c(z[0], z[1]), 2, JS));
export const airyBiPrimeComplex = (z: Pair): Pair => pair(airyComplex(c(z[0], z[1]), 3, JS));

// ── WGSL (f32) ──────────────────────────────────────────────────────

const P = GPU;
const L = lit;

/** x mod 2π in [−π, π], Cody–Waite: 2π = 6.28125 + mid + lo. */
const REM_2PI: Helper = {
  name: 'airy_rem_2pi',
  wgsl: `fn airy_rem_2pi(x: f32) -> f32 {
  let n = floor(x * 0.15915494309189535 + 0.5);
  return ((x - n * 6.28125) - n * 0.0019353071693331003) - n * 1.0253131677018246e-11;
}`,
};

const CMUL: Helper = {
  name: 'airy_cmul',
  wgsl: `fn airy_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}`,
};

const CDIV: Helper = {
  name: 'airy_cdiv',
  wgsl: `fn airy_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));
  let c = b / s;
  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;
}`,
};

/** e^z, the phase reduced to [−π, π] first (Im ζ reaches ~240 at |z| = 50). */
const CEXP: Helper = {
  name: 'airy_cexp',
  deps: [REM_2PI],
  wgsl: `fn airy_cexp(z: vec2<f32>) -> vec2<f32> {
  let e = exp(z.x);
  let r = airy_rem_2pi(z.y);
  return vec2<f32>(e * cos(r), e * sin(r));
}`,
};

/**
 * ln|z| + i arg z, scaled so |z|² cannot overflow. The imaginary axis is
 * set apart: on Apple's GPU `atan2(y, −0.0)` is −π/2 for y > 0.
 */
const CLOG: Helper = {
  name: 'airy_clog',
  wgsl: `fn airy_clog(z: vec2<f32>) -> vec2<f32> {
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

/** The real series: vec2(c₁ F, c₂ G), F, G = f, g or f′, g′. */
const SERIES_REAL: Helper[] = ([0, 1] as const).map(d => ({
  name: `airy_rseries${d}`,
  wgsl: [
    `fn airy_rseries${d}(x: f32) -> vec2<f32> {`,
    '  let x3 = x * x * x;',
    d === 0 ? '  var t = 1.0;' : '  var t = 0.5 * x * x;',
    d === 0 ? '  var u = x;' : '  var u = 1.0;',
    '  var f = t;',
    '  var g = u;',
    `  for (var i = 1; i < ${P.terms}; i = i + 1) {`,
    '    let k = f32(i);',
    d === 0
      ? '    t = t * x3 / ((3.0 * k - 1.0) * (3.0 * k));'
      : '    t = t * x3 / ((3.0 * k) * (3.0 * k + 2.0));',
    d === 0
      ? '    u = u * x3 / ((3.0 * k) * (3.0 * k + 1.0));'
      : '    u = u * x3 / ((3.0 * k - 2.0) * (3.0 * k));',
    '    f = f + t;',
    '    g = g + u;',
    '  }',
    `  return vec2<f32>(${L(C1)} * f, ${L(C2)} * g);`,
    '}',
  ].join('\n'),
}));

/** The complex series for Ai (d = 0) or Ai′ (d = 1). */
const SERIES_COMPLEX: Helper[] = ([0, 1] as const).map(d => ({
  name: `airy_cseries${d}`,
  deps: [CMUL],
  wgsl: [
    `fn airy_cseries${d}(z: vec2<f32>) -> vec2<f32> {`,
    '  let z3 = airy_cmul(z, airy_cmul(z, z));',
    d === 0 ? '  var t = vec2<f32>(1.0, 0.0);' : '  var t = 0.5 * airy_cmul(z, z);',
    d === 0 ? '  var u = z;' : '  var u = vec2<f32>(1.0, 0.0);',
    '  var f = t;',
    '  var g = u;',
    `  for (var i = 1; i < ${P.terms}; i = i + 1) {`,
    '    let k = f32(i);',
    d === 0
      ? '    t = airy_cmul(t, z3) / ((3.0 * k - 1.0) * (3.0 * k));'
      : '    t = airy_cmul(t, z3) / ((3.0 * k) * (3.0 * k + 2.0));',
    d === 0
      ? '    u = airy_cmul(u, z3) / ((3.0 * k) * (3.0 * k + 1.0));'
      : '    u = airy_cmul(u, z3) / ((3.0 * k - 2.0) * (3.0 * k));',
    '    f = f + t;',
    '    g = g + u;',
    '  }',
    `  return ${L(C1)} * f - ${L(C2)} * g;`,
    '}',
  ].join('\n'),
}));

/** The complex quadrature for Ai (d = 0) or Ai′ (d = 1), unrolled. */
const QUAD_COMPLEX: Helper[] = ([0, 1] as const).map(d => {
  const nodes = d === 0 ? P.aiNodes : P.aipNodes;
  const weights = d === 0 ? P.aiWeights : P.aipWeights;
  const power = d === 0 ? '-0.16666666666666666' : '0.16666666666666666';
  return {
    name: `airy_cquad${d}`,
    deps: [CMUL, CDIV, CEXP, CLOG],
    wgsl: [
      `fn airy_cquad${d}(z: vec2<f32>) -> vec2<f32> {`,
      '  let lz = airy_clog(z);',
      '  let zeta = 0.6666666666666666 * airy_cexp(1.5 * lz);',
      '  let q = airy_cdiv(vec2<f32>(0.5, 0.0), zeta);',
      '  var s = vec2<f32>(0.0, 0.0);',
      ...nodes.map(
        (x, i) =>
          `  s = s + ${L(weights[i])} * airy_cexp(${power} * airy_clog(vec2<f32>(1.0, 0.0) + ${L(x)} * q));`
      ),
      `  let e = airy_cexp(${d === 0 ? '-0.25' : '0.25'} * lz - zeta);`,
      `  return ${L(d === 0 ? INV_2_SQRT_PI : -INV_2_SQRT_PI)} * airy_cmul(e, s);`,
      '}',
    ].join('\n'),
  };
});

/** The real quadrature for x > 0, unrolled. */
const QUAD_REAL: Helper[] = ([0, 1] as const).map(d => {
  const nodes = d === 0 ? P.aiNodes : P.aipNodes;
  const weights = d === 0 ? P.aiWeights : P.aipWeights;
  const power = d === 0 ? '-0.16666666666666666' : '0.16666666666666666';
  return {
    name: `airy_rquad${d}`,
    wgsl: [
      `fn airy_rquad${d}(x: f32) -> f32 {`,
      '  let zeta = 0.6666666666666666 * x * sqrt(x);',
      '  let q = 0.5 / zeta;',
      '  var s = 0.0;',
      ...nodes.map((x, i) => `  s = s + ${L(weights[i])} * pow(1.0 + ${L(x)} * q, ${power});`),
      `  return ${L(d === 0 ? INV_2_SQRT_PI : -INV_2_SQRT_PI)} * exp(${d === 0 ? '-0.25' : '0.25'} * log(x) - zeta) * s;`,
      '}',
    ].join('\n'),
  };
});

/** Ai or Ai′ for |arg z| ≤ 2π/3: the series or the quadrature. */
const BASE: Helper[] = ([0, 1] as const).map(d => ({
  name: `airy_base${d}`,
  deps: [SERIES_COMPLEX[d], QUAD_COMPLEX[d]],
  wgsl: `fn airy_base${d}(z: vec2<f32>) -> vec2<f32> {
  let r = sqrt(z.x * z.x + z.y * z.y);
  var radius = ${L(P.rMax)};
  if (abs(z.y) < ${L(SQRT3)} * z.x) { radius = ${L(P.r0)}; } else if (z.x > 0.0) { radius = ${L(P.r1)}; }
  if (r < radius) { return airy_cseries${d}(z); }
  return airy_cquad${d}(z);
}`,
}));

const W = `vec2<f32>(-0.5, ${L(SQRT3 / 2)})`;
const WB = `vec2<f32>(-0.5, ${L(-SQRT3 / 2)})`;
const NAMES = ['airyai', 'airyaiprime', 'airybi', 'airybiprime'] as const;

/** The complex function `kind`, by symmetry and connection. */
const COMPLEX_HELPERS: Helper[] = ([0, 1, 2, 3] as const).map(kind => {
  const d = kind & 1;
  const base = `airy_base${d}`;
  // a1 from a0 and a2: −ω̄ a0 − ω a2 (Ai), −ω b0 − ω̄ b2 (Ai′).
  const a1 =
    d === 0
      ? `-(airy_cmul(${WB}, a0) + airy_cmul(${W}, a2))`
      : `-(airy_cmul(${W}, a0) + airy_cmul(${WB}, a2))`;
  const combine = [
    `-(airy_cmul(${W}, a1) + airy_cmul(${WB}, a2))`,
    `-(airy_cmul(${WB}, a1) + airy_cmul(${W}, a2))`,
    `airy_cmul(vec2<f32>(${L(SQRT3 / 2)}, 0.5), a1) + airy_cmul(vec2<f32>(${L(SQRT3 / 2)}, -0.5), a2)`,
    `airy_cmul(vec2<f32>(${L(-SQRT3 / 2)}, 0.5), a1) + airy_cmul(vec2<f32>(${L(-SQRT3 / 2)}, -0.5), a2)`,
  ][kind];
  const lines = [
    `fn airy_c${NAMES[kind]}(z0: vec2<f32>) -> vec2<f32> {`,
    '  let lower = z0.y < 0.0;',
    '  let z = vec2<f32>(z0.x, abs(z0.y));',
    `  let far = z.x < 0.0 && z.y < ${L(-SQRT3)} * z.x;`,
    '  var out = vec2<f32>(0.0, 0.0);',
  ];
  if (kind < 2) {
    lines.push(
      '  if (!far) {',
      `    out = ${base}(z);`,
      '  } else {',
      `    let a1 = ${base}(airy_cmul(${W}, z));`,
      `    let a2 = ${base}(airy_cmul(${WB}, z));`,
      `    out = ${combine};`,
      '  }'
    );
  } else {
    lines.push(
      '  var a1 = vec2<f32>(0.0, 0.0);',
      '  var a2 = vec2<f32>(0.0, 0.0);',
      '  if (far) {',
      `    a1 = ${base}(airy_cmul(${W}, z));`,
      `    a2 = ${base}(airy_cmul(${WB}, z));`,
      '  } else {',
      `    let a0 = ${base}(z);`,
      `    a2 = ${base}(airy_cmul(${WB}, z));`,
      `    a1 = ${a1};`,
      '  }',
      `  out = ${combine};`
    );
  }
  lines.push('  if (lower) { return vec2<f32>(out.x, -out.y); }', '  return out;', '}');
  return { name: `airy_c${NAMES[kind]}`, deps: [CMUL, BASE[d]], wgsl: lines.join('\n') };
});

/** The real function `kind`. */
const REAL_HELPERS: Helper[] = ([0, 1, 2, 3] as const).map(kind => {
  const d = kind & 1;
  const bi = kind >= 2;
  const series = bi ? `${L(SQRT3)} * (s.x + s.y)` : 's.x - s.y';
  // The value from A = Ai(r e^(iπ/3)) (or Ai′) on the negative axis.
  const negative = ['a.x - S * a.y', 'a.x + S * a.y', 'S * a.x + a.y', '-S * a.x + a.y'][
    kind
  ].replace(/S/g, L(SQRT3));
  const lines = [
    `fn airy_${NAMES[kind]}(x: f32) -> f32 {`,
    `  if (x >= 0.0) {`,
    `    if (x < ${L(bi ? P.rMax : P.r0)}) {`,
    `      let s = airy_rseries${d}(x);`,
    `      return ${series};`,
    '    }',
  ];
  if (bi) {
    lines.push(
      `    let a = airy_cquad${d}(vec2<f32>(-0.5 * x, ${L(SQRT3 / 2)} * x));`,
      `    return ${d === 0 ? `${L(SQRT3)} * a.x - a.y` : `${L(-SQRT3)} * a.x - a.y`};`
    );
  } else {
    lines.push(`    return airy_rquad${d}(x);`);
  }
  lines.push(
    '  }',
    `  if (-x < ${L(P.rNeg)}) {`,
    `    let s = airy_rseries${d}(x);`,
    `    return ${series};`,
    '  }',
    `  let a = airy_cquad${d}(vec2<f32>(-0.5 * x, ${L(-SQRT3 / 2)} * x));`,
    `  return ${negative};`,
    '}'
  );
  return {
    name: `airy_${NAMES[kind]}`,
    deps: [SERIES_REAL[d], bi ? QUAD_COMPLEX[d] : QUAD_REAL[d], QUAD_COMPLEX[d]],
    wgsl: lines.join('\n'),
  };
});

/** `helper` and everything it calls, dependencies first. */
function closure(helper: Helper): Helper[] {
  const out: Helper[] = [];
  const visit = (h: Helper): void => {
    if (out.includes(h)) return;
    for (const dep of h.deps ?? []) visit(dep);
    out.push(h);
  };
  visit(helper);
  return out;
}

/** The WGSL of one entry point: its function name and every helper it needs. */
export interface AiryWgsl {
  /** The function to call: `f32 -> f32` (real) or `vec2<f32> -> vec2<f32>` (complex). */
  name: string;
  /** Helper source by name, dependencies before the helpers that call them. */
  helpers: Record<string, string>;
  /** The helpers each helper calls, by name. */
  dependencies: Record<string, string[]>;
}

function wgslOf(helper: Helper): AiryWgsl {
  const helpers: Record<string, string> = {};
  const dependencies: Record<string, string[]> = {};
  for (const h of closure(helper)) {
    helpers[h.name] = h.wgsl;
    if (h.deps?.length) dependencies[h.name] = [...new Set(h.deps.map(dep => dep.name))];
  }
  return { name: helper.name, helpers, dependencies };
}

/** The WGSL (f32) of each function, real and complex, by name. */
export const AIRY_WGSL: Record<
  'airyai' | 'airyaiprime' | 'airybi' | 'airybiprime',
  { real: AiryWgsl; complex: AiryWgsl }
> = {
  airyai: { real: wgslOf(REAL_HELPERS[0]), complex: wgslOf(COMPLEX_HELPERS[0]) },
  airyaiprime: { real: wgslOf(REAL_HELPERS[1]), complex: wgslOf(COMPLEX_HELPERS[1]) },
  airybi: { real: wgslOf(REAL_HELPERS[2]), complex: wgslOf(COMPLEX_HELPERS[2]) },
  airybiprime: { real: wgslOf(REAL_HELPERS[3]), complex: wgslOf(COMPLEX_HELPERS[3]) },
};
