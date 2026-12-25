/**
 * Jacobi elliptic functions sn, cn, dn of a real or a complex argument,
 * with a real parameter m (ticket 1102): plain kernels, standalone. Each
 * is written twice from one algorithm, a JS (f64) reference and a WGSL
 * (f32) source string:
 *
 * - real u, any real m (A&S 16.10–16.11 map m < 0 and m > 1 into
 *   [0, 1]): `jacobiReal`, and the WGSL `ext_jacobi` (sn, cn) and
 *   `ext_jacobi_dn`;
 * - complex z = [re, im], any real m: `complexSn`, `complexCn`,
 *   `complexDn`, and the WGSL `ext_csn`, `ext_ccn`, `ext_cdn`;
 * - the amplitude am(u | m), real u and any real m: `jacobiAm` (CPU
 *   only; ticket 1143, in place of stdlib's `ellipj`);
 * - the complete elliptic integral K(m), by the AGM: `ellipticK`.
 *
 * This file imports nothing. `../jacobi.ts` registers it with the
 * library; `test/numerics/jacobi.test.ts` tests the kernels.
 *
 * ## The real kernel: the descending Landen transformation
 *
 * sn(u | m) and cn(u | m) for real u and m in [0, 1], given m and
 * m₁ = 1 − m separately (the imaginary part needs the functions at m₁,
 * whose complement m must not be rounded through 1 − (1 − m)). Gauss's
 * descending Landen transformation (A&S 16.12.1–3, 17.5.11) carries
 * parameter m to μ = r², with
 *
 *   r = (1 − √m₁)/(1 + √m₁) = m/(1 + √m₁)²,  μ₁ = 1 − μ = 4√m₁/(1 + √m₁)²,
 *   K(m) = (1 + r) K(μ),  v = u/(1 + r),
 *   sn(u | m) = (1 + r) sn(v | μ) / (1 + r sn²(v | μ)),
 *   cn(u | m) = cn(v | μ) dn(v | μ) / (1 + r sn²(v | μ)),
 *
 * every quantity written so that nothing cancels (the second forms of r
 * and μ₁). The parameter falls quadratically to 0; there
 * sn(v | μ) = sin v − (μ/4)(v − sin v cos v) cos v + O(μ²) and cn likewise
 * (A&S 16.13.1–2), and K = (π/2)(1 + μ/4) ∏(1 + r). Before descending, u
 * is reduced by the half period, u = 2Kk + w with |w| ≤ K, using
 * sn(u + 2K) = −sn u and cn(u + 2K) = −cn u, so large u costs only the
 * rounding of 2Kk. Climbing back, dn(v | μ) = √(1 − μ sn²) at each level
 * where μ < ¼ (exactly 1 on levels past convergence), else √(μ₁ + μ cn²).
 * The forms keep cn's relative accuracy near its zeros (each level
 * multiplies it by positive factors), where cn(y | m₁) = sech y is tiny and
 * the complex formulas below divide by it. dn of the result comes the same
 * way, dn² = m₁ + m cn², a sum of two nonnegative terms. m₁ = 0 (m = 1)
 * is the limit sn = tanh, cn = sech (K = ∞).
 *
 * The textbook alternative, the AGM with φₙ₋₁ = (φₙ + asin((cₙ/aₙ) sin φₙ))/2
 * (A&S 16.4), takes asin next to 1 when m is near 1 and lost half the
 * digits in this use: 3e-8 against mpmath at m = 1e-300.
 *
 * The JS descends until μ < 1e-10 (μ² below 1e-20; at most 11 levels,
 * for m₁ = 5e-324). The WGSL unrolls ten, enough for every f32 m₁; a level
 * past convergence has r = 0 and changes nothing.
 *
 * Sources: M. Abramowitz and I. A. Stegun, *Handbook of Mathematical
 * Functions* (NBS, 1964; a U.S. Government work, public domain), 16.12,
 * 16.13, 16.21, 17.5. No code was ported.
 *
 * ## Complex argument: the imaginary transformation
 *
 * With z = x + iy, the real functions s, c, d of x at m and s₁, c₁, d₁
 * of y at m₁ give (A&S 16.21.1–3, the addition theorem with Jacobi's
 * sn(iy | m) = i sc(y | m₁)):
 *
 *   δ  = c₁² + m s² s₁²
 *   sn = (s d₁ + i c d s₁ c₁) / δ
 *   cn = (c c₁ − i s d s₁ d₁) / δ
 *   dn = (d c₁ d₁ − i m s c s₁) / δ
 *
 * Every numerator is a product and δ a sum of nonnegative terms, so
 * nothing cancels: each part has the relative accuracy of the real
 * functions. sn has periods 4K and 2iK′, cn 4K and 2K + 2iK′, dn 2K and
 * 4iK′; the zeros of sn are at 2pK + 2qiK′, and the poles of all three
 * at 2pK + (2q + 1)iK′, where δ = 0 and the result is non-finite.
 *
 * m outside [0, 1] is carried into it as for a real argument (ticket
 * 1140; A&S 16.10, 16.11). For m > 1 with k = √m, sn(z | m) is
 * sn(kz | 1/m)/k, and cn and dn change places. For m < 0 with k = √(1 − m)
 * and μ = −m/(1 − m), they are sd(kz | μ)/k, cd(kz | μ) and nd(kz | μ):
 * quotients of the numerators above, whose common δ cancels, so a pole of
 * sn, cn and dn at μ, where the quotients are finite, is no ∞/∞. μ₁ is
 * computed on its own, not as 1 − μ, which cancels.
 *
 * ## The WGSL
 *
 * `JACOBI_WGSL`: each helper's name, source and the helpers it calls.
 * `test/jacobi.test.ts` runs the emitted text through `test/wgsl-eval.ts`
 * in f32 and states the tolerances.
 */

/** A complex number as `[re, im]`. */
export type Pair = [number, number];

/** Unrolled Landen levels in the WGSL. */
const WGSL_STEPS = 10;
/** The JS stops here at the latest (m₁ = 5e-324 needs 11). */
const JS_MAX_STEPS = 20;
/** The JS stops once the parameter is below this. */
const JS_TOLERANCE = 1e-10;

// ── JS (f64) ────────────────────────────────────────────────────────

/**
 * [sn(u | m), cn(u | m)] for real u and m in [0, 1], m1 = 1 − m given
 * exactly. `steps` and `tolerance` are for the tests (a fixed count of
 * levels, as the WGSL).
 */
export function jacobiSnCn(
  u: number,
  m: number,
  m1: number,
  steps = JS_MAX_STEPS,
  tolerance = JS_TOLERANCE
): [number, number] {
  const [s, c, k] = jacobiHalfPeriod(u, m, m1, steps, tolerance);
  const sign = k - 2 * Math.floor(0.5 * k) !== 0 ? -1 : 1;
  return [sign * s, sign * c];
}

/**
 * The reduction u = 2Kk + w, |w| ≤ K, and [sn(w | m), cn(w | m), k]
 * (cn(w) ≥ 0), for m in [0, 1] with m1 = 1 − m given exactly; then
 * sn(u) = (−1)ᵏ sn(w), cn(u) = (−1)ᵏ cn(w), am(u) = kπ + am(w).
 */
function jacobiHalfPeriod(
  u: number,
  m: number,
  m1: number,
  steps = JS_MAX_STEPS,
  tolerance = JS_TOLERANCE
): [number, number, number] {
  if (m1 <= 0) {
    const t = Math.exp(-2 * Math.abs(u));
    return [(Math.sign(u) * (1 - t)) / (1 + t), (2 * Math.exp(-Math.abs(u))) / (1 + t), 0];
  }
  // Descend: rs[n] = rₙ, ms1[n] = the complement at level n + 1.
  const rs: number[] = [];
  const ms1: number[] = [];
  let mu = m;
  let mu1 = m1;
  let scale = 1;
  for (let n = 0; n < steps && mu >= tolerance; n++) {
    const b = Math.sqrt(mu1);
    const r = mu / ((1 + b) * (1 + b));
    mu1 = (4 * b) / ((1 + b) * (1 + b));
    mu = r * r;
    scale *= 1 + r;
    rs.push(r);
    ms1.push(mu1);
  }
  const twoK = Math.PI * scale * (1 + mu / 4);
  const k = Math.floor(u / twoK + 0.5);
  const v = (u - k * twoK) / scale;
  const sv = Math.sin(v);
  const cv = Math.cos(v);
  const t = (mu / 4) * (v - sv * cv);
  let s = sv - t * cv;
  let c = cv + t * sv;
  // Climb: level n + 1 → n.
  for (let n = rs.length - 1; n >= 0; n--) {
    const r = rs[n];
    // dn(v | r²): the form without cancellation; for r < ½ the first,
    // exact at r = 0 (levels past convergence), else the second.
    const d = r < 0.5 ? Math.sqrt(1 - r * r * s * s) : Math.sqrt(ms1[n] + r * r * c * c);
    const den = 1 + r * s * s;
    s = ((1 + r) * s) / den;
    c = (c * d) / den;
  }
  return [s, c, k];
}

/** [sn, cn, dn](u | m) for real u and any real m (A&S 16.10, 16.11). */
export function jacobiReal(u: number, m: number): [number, number, number] {
  if (m < 0) {
    const k = Math.sqrt(1 - m);
    const mu = -m / (1 - m);
    const mu1 = 1 / (1 - m);
    const [s, c] = jacobiSnCn(u * k, mu, mu1);
    const d = Math.sqrt(mu1 + mu * c * c);
    return [s / (d * k), c / d, 1 / d];
  }
  if (m > 1) {
    const k = Math.sqrt(m);
    const mu = 1 / m;
    const mu1 = (m - 1) / m; // not 1 − μ, which cancels near m = 1
    const [s, c] = jacobiSnCn(u * k, mu, mu1);
    return [s / k, Math.sqrt(mu1 + mu * c * c), c];
  }
  const [s, c] = jacobiSnCn(u, m, 1 - m);
  return [s, c, Math.sqrt(1 - m + m * c * c)];
}

/**
 * The amplitude am(u | m) for real u and any real m: the continuous angle
 * with sin am = sn and cos am = cn, am(0) = 0 (A&S 16.1.4). For m ≤ 1,
 * am(u) = kπ + atan2(sn w, cn w) after the half-period reduction
 * u = 2Kk + w (cn w ≥ 0, so the atan2 stays in [−π/2, π/2] and the sum is
 * continuous across w = ±K); for m < 0 the same at the A&S 16.10
 * parameter, with tan am = sn/(√(1 − m) cn) there. For m > 1, cn(u | m) =
 * dn(√m u | 1/m) > 0, so am stays in (−π/2, π/2): atan2(sn, cn).
 */
export function jacobiAm(u: number, m: number): number {
  if (m < 0) {
    const k = Math.sqrt(1 - m);
    const [s, c, j] = jacobiHalfPeriod(u * k, -m / (1 - m), 1 / (1 - m));
    return j * Math.PI + Math.atan2(s, k * c);
  }
  if (m > 1) {
    const [s, c] = jacobiReal(u, m);
    return Math.atan2(s, c);
  }
  const [s, c, j] = jacobiHalfPeriod(u, m, 1 - m);
  return j * Math.PI + Math.atan2(s, c);
}

/**
 * The numerators of sn, cn and dn of z in A&S 16.21 and their common
 * denominator, for m in [0, 1] with m1 = 1 − m given exactly.
 */
function parts([x, y]: Pair, m: number, m1: number): { sn: Pair; cn: Pair; dn: Pair; den: number } {
  const [s, c] = jacobiSnCn(x, m, m1);
  const [s1, c1] = jacobiSnCn(y, m1, m);
  const d = Math.sqrt(m1 + m * c * c);
  const d1 = Math.sqrt(m + m1 * c1 * c1);
  const den = c1 * c1 + m * s * s * s1 * s1;
  return {
    sn: [s * d1, c * d * s1 * c1],
    cn: [c * c1, -(s * d * s1 * d1)],
    dn: [d * c1 * d1, -(m * s * c * s1)],
    den,
  };
}

const over = ([re, im]: Pair, by: number): Pair => [re / by, im / by];

/** a / b. The parts of b are at most 1 in size here, so b's square does not overflow. */
function quotient([a, b]: Pair, [c, d]: Pair): Pair {
  const size = Math.max(Math.abs(c), Math.abs(d));
  const p = c / size;
  const q = d / size;
  const den = (p * p + q * q) * size;
  return [(a * p + b * q) / den, (b * p - a * q) / den];
}

/** `name`(z | m) for complex z and any real m. */
function complexJacobi(name: 'sn' | 'cn' | 'dn', [x, y]: Pair, m: number): Pair {
  if (m < 0) {
    const k = Math.sqrt(1 - m);
    const p = parts([k * x, k * y], -m / (1 - m), 1 / (1 - m));
    if (name === 'dn') return quotient([p.den, 0], p.dn);
    const q = quotient(p[name], p.dn);
    return name === 'sn' ? over(q, k) : q;
  }
  if (m > 1) {
    const k = Math.sqrt(m);
    const p = parts([k * x, k * y], 1 / m, (m - 1) / m);
    if (name === 'sn') return over(p.sn, p.den * k);
    return over(name === 'cn' ? p.dn : p.cn, p.den);
  }
  const p = parts([x, y], m, 1 - m);
  return over(p[name], p.den);
}

/** sn(z | m) for complex z and any real m. */
export const complexSn = (z: Pair, m: number): Pair => complexJacobi('sn', z, m);
/** cn(z | m) for complex z and any real m. */
export const complexCn = (z: Pair, m: number): Pair => complexJacobi('cn', z, m);
/** dn(z | m) for complex z and any real m. */
export const complexDn = (z: Pair, m: number): Pair => complexJacobi('dn', z, m);

/** K(m) = π / (2 AGM(1, √(1 − m))) for m in [0, 1); ∞ at 1. */
export function ellipticK(m: number): number {
  if (m === 1) return Infinity;
  let a = 1;
  let b = Math.sqrt(1 - m);
  for (let n = 0; n < JS_MAX_STEPS && Math.abs(a - b) > 1e-15 * a; n++) {
    const an = 0.5 * (a + b);
    b = Math.sqrt(a * b);
    a = an;
  }
  return Math.PI / (a + b);
}

// ── WGSL (f32) ──────────────────────────────────────────────────────

/** A WGSL helper: its name, its source, and the helpers it calls. */
export interface WgslHelper {
  name: string;
  wgsl: string;
  deps?: WgslHelper[];
}

/** `jacobiSnCn`, the Landen descent unrolled to `WGSL_STEPS` levels. */
const SN_CN: WgslHelper = {
  name: 'ext_jacobi_sncn',
  wgsl: [
    'fn ext_jacobi_sncn(u: f32, m: f32, m1: f32) -> vec2<f32> {',
    '  if (m1 <= 0.0) {',
    '    let e = exp(-2.0 * abs(u));',
    '    return vec2<f32>(sign(u) * (1.0 - e) / (1.0 + e), 2.0 * exp(-abs(u)) / (1.0 + e));',
    '  }',
    '  let p0 = m;',
    '  let q0 = m1;',
    ...Array.from({ length: WGSL_STEPS }, (_, i) => [
      `  let b${i} = sqrt(q${i});`,
      `  let e${i} = (1.0 + b${i}) * (1.0 + b${i});`,
      `  let r${i} = p${i} / e${i};`,
      `  let q${i + 1} = 4.0 * b${i} / e${i};`,
      `  let p${i + 1} = r${i} * r${i};`,
    ]).flat(),
    `  let scale = ${Array.from({ length: WGSL_STEPS }, (_, i) => `(1.0 + r${i})`).join(' * ')};`,
    `  let twok = 3.141592653589793 * scale * (1.0 + 0.25 * p${WGSL_STEPS});`,
    '  let k = floor(u / twok + 0.5);',
    '  let v = (u - k * twok) / scale;',
    '  let sv = sin(v);',
    '  let cv = cos(v);',
    `  let t = 0.25 * p${WGSL_STEPS} * (v - sv * cv);`,
    '  var s = sv - t * cv;',
    '  var c = cv + t * sv;',
    ...Array.from({ length: WGSL_STEPS }, (_, i) => {
      const n = WGSL_STEPS - 1 - i;
      return [
        `  let d${n} = sqrt(select(q${n + 1} + r${n} * r${n} * c * c, 1.0 - r${n} * r${n} * s * s, r${n} < 0.5));`,
        `  let h${n} = 1.0 + r${n} * s * s;`,
        `  s = (1.0 + r${n}) * s / h${n};`,
        `  c = c * d${n} / h${n};`,
      ];
    }).flat(),
    '  var sg = 1.0;',
    '  if (k - 2.0 * floor(0.5 * k) != 0.0) { sg = -1.0; }',
    '  return vec2<f32>(sg * s, sg * c);',
    '}',
  ].join('\n'),
};

/** [sn, cn](u | m) for any real m, as `jacobiReal`. */
const REAL_SN_CN: WgslHelper = {
  name: 'ext_jacobi',
  deps: [SN_CN],
  wgsl: `fn ext_jacobi(u: f32, m: f32) -> vec2<f32> {
  if (m < 0.0) {
    let k = sqrt(1.0 - m);
    let mu1 = 1.0 / (1.0 - m);
    let p = ext_jacobi_sncn(u * k, -m * mu1, mu1);
    let d = sqrt(mu1 - m * mu1 * p.y * p.y);
    return vec2<f32>(p.x / (d * k), p.y / d);
  }
  if (m > 1.0) {
    let k = sqrt(m);
    let mu = 1.0 / m;
    let mu1 = (m - 1.0) / m;
    let p = ext_jacobi_sncn(u * k, mu, mu1);
    return vec2<f32>(p.x / k, sqrt(mu1 + mu * p.y * p.y));
  }
  return ext_jacobi_sncn(u, m, 1.0 - m);
}`,
};

/** dn(u | m) for any real m, as `jacobiReal`. */
const REAL_DN: WgslHelper = {
  name: 'ext_jacobi_dn',
  deps: [SN_CN],
  wgsl: `fn ext_jacobi_dn(u: f32, m: f32) -> f32 {
  if (m < 0.0) {
    let mu1 = 1.0 / (1.0 - m);
    let p = ext_jacobi_sncn(u * sqrt(1.0 - m), -m * mu1, mu1);
    return inverseSqrt(mu1 - m * mu1 * p.y * p.y);
  }
  if (m > 1.0) {
    return ext_jacobi_sncn(u * sqrt(m), 1.0 / m, (m - 1.0) / m).y;
  }
  let c = ext_jacobi_sncn(u, m, 1.0 - m).y;
  return sqrt(1.0 - m + m * c * c);
}`,
};

/** `quotient`, scaled the same way. */
const QUOTIENT: WgslHelper = {
  name: 'ext_jacobi_quotient',
  wgsl: `fn ext_jacobi_quotient(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let size = max(abs(b.x), abs(b.y));
  let q = b / size;
  return vec2<f32>(dot(a, q), a.y * q.x - a.x * q.y) / (dot(q, q) * size);
}`,
};

const NUMERATORS = {
  sn: 'vec2<f32>(s * d1, c * d * s1 * c1)',
  cn: 'vec2<f32>(c * c1, -(s * d * s1 * d1))',
  dn: 'vec2<f32>(d * c1 * d1, -(p * s * c * s1))',
};

/**
 * One complex helper per function, as `complexJacobi`: the parameter
 * carried into [0, 1], two real calls, then A&S 16.21. `below` and
 * `above` are the result for m < 0 and m > 1, and `within` between.
 */
function complexHelper(
  name: string,
  within: keyof typeof NUMERATORS,
  above: string,
  below: string
): WgslHelper {
  return {
    name,
    deps: [SN_CN, QUOTIENT],
    wgsl: `fn ${name}(z: vec2<f32>, m: f32) -> vec2<f32> {
  var k = 1.0;
  var p = m;
  var p1 = 1.0 - m;
  if (m < 0.0) {
    k = sqrt(1.0 - m);
    p1 = 1.0 / (1.0 - m);
    p = -m * p1;
  } else if (m > 1.0) {
    k = sqrt(m);
    p = 1.0 / m;
    p1 = (m - 1.0) / m;
  }
  let x = ext_jacobi_sncn(k * z.x, p, p1);
  let y = ext_jacobi_sncn(k * z.y, p1, p);
  let s = x.x;
  let c = x.y;
  let s1 = y.x;
  let c1 = y.y;
  let d = sqrt(p1 + p * c * c);
  let d1 = sqrt(p + p1 * c1 * c1);
  let den = c1 * c1 + p * s * s * s1 * s1;
  if (m < 0.0) { return ${below}; }
  if (m > 1.0) { return ${above}; }
  return ${NUMERATORS[within]} / den;
}`,
  };
}

const { sn: SN, cn: CN, dn: DN } = NUMERATORS;
const CSN = complexHelper(
  'ext_csn',
  'sn',
  `${SN} / (den * k)`,
  `ext_jacobi_quotient(${SN}, ${DN}) / k`
);
const CCN = complexHelper('ext_ccn', 'cn', `${DN} / den`, `ext_jacobi_quotient(${CN}, ${DN})`);
const CDN = complexHelper(
  'ext_cdn',
  'dn',
  `${CN} / den`,
  `ext_jacobi_quotient(vec2<f32>(den, 0.0), ${DN})`
);

/**
 * The WGSL helpers, by the call each signature makes: `realSnCn(u, m)`
 * gives `vec2(sn, cn)`, `realDn(u, m)` gives dn, and `sn`, `cn`, `dn`
 * take `(z: vec2<f32>, m: f32)` and give a `vec2<f32>`.
 */
export const JACOBI_WGSL = {
  realSnCn: REAL_SN_CN,
  realDn: REAL_DN,
  sn: CSN,
  cn: CCN,
  dn: CDN,
};
