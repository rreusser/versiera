/**
 * Complex Γ and ζ (ticket 0297): `gamma(complex)` and
 * `riemannZeta(complex)`, each a JS implementation (f64, `js-runtime`)
 * and a WGSL helper (f32) written from one algorithm, so that the CPU
 * and the GPU agree to f32 accuracy. The real signatures (stdlib's own
 * `gamma`, `riemannZeta`) are unchanged; these sit beside them in the
 * same operations, as `(name, ['complex'])` (D12).
 *
 * ## Γ
 *
 * ln Γ(z) by Lanczos (g = 7, nine terms; relative error ~1e-15) for
 * Re z ≥ ½ (C. Lanczos, SIAM J. Numer. Anal. B 1 (1964) 86–96; the
 * g = 7, n = 9 coefficients are P. Godfrey's, "A note on the computation
 * of the convergent Lanczos complex Gamma approximation", 2001):
 *
 *   ln Γ(z) = ½ ln 2π + (z − ½) ln t − t + ln A(z − 1),  t = z + g − ½,
 *
 * and below by reflection, ln Γ(z) = ln π − ln sin(πz) − ln Γ(1 − z).
 * Γ(z) = exp(ln Γ(z)). Working in logs keeps |Im z| large in range: Γ
 * decays like e^(−π|Im z|/2), and ζ's reflection multiplies that by
 * sin(πs/2), which grows as fast. ln sin(πz) is computed so that it is
 * exact at the real zeros (an exact reduction of Re z, as stdlib's
 * `sinpi`) and does not overflow for large |Im z| (the asymptotic form
 * past |Im z| = 4).
 *
 * ## ζ
 *
 * Euler–Maclaurin summation for Re s ≥ 0:
 *
 *   ζ(s) = Σ_{k<N} k^(−s) + N^(1−s)/(s − 1) + N^(−s)/2
 *          + Σ_{j=1..12} B_2j/(2j)! · s(s+1)…(s+2j−2) · N^(−s−2j+1)
 *
 * with N = clamp(⌈|s|/2⌉, 10, 64), so the correction terms fall by at
 * least (|s|/2πN)² ≤ 1/π² each: f64 error ≤ 2e-12 for |Im s| ≤ 50, and
 * graceful decline past |s| = 128 where N stops growing.
 * Below Re s = 0, the reflection
 *
 *   ζ(s) = 2^s π^(s−1) sin(πs/2) Γ(1 − s) ζ(1 − s),
 *
 * with the first four factors as one exponential. The switch is at 0,
 * not ½: at s = 0 the reflection is 0 · ∞ (sin(0) times ζ's pole), and
 * the direct sum is exact there (ζ(0) = −½). The pole term takes s − 1
 * as its own argument, so that on the reflected side it is −s, exact,
 * instead of (1 − s) − 1 rounded.
 *
 * Why not Borwein's alternating series for η, as the ticket suggested:
 * ζ = η / (1 − 2^(1−s)) is 0/0 at s = 1 + 2πik/ln 2 (k ≠ 0), points on
 * the edge of the critical strip, where it loses all f32 digits nearby;
 * and its term count must grow like 1.3|Im s|, with weights that
 * overflow f32 past ~50 terms. Euler–Maclaurin has neither problem.
 *
 * s = 1 is ζ's pole: the result is non-finite (0/0 on the CPU,
 * indeterminate on the GPU). Γ's poles at 0, −1, −2, … give infinities.
 *
 * ## The WGSL
 *
 * Helpers named `ext_c*`, emitted the way `builtin-complex` emits
 * `cmul`. The phase of every `exp` is reduced
 * mod 2π by `ext_rem_2pi` (Cody–Waite) before `cos`/`sin`, whose
 * accuracy WGSL bounds only on [−π, π]. In f32 the phase itself, about
 * |Im s| ln |Im s|, carries a rounding of 2^-24 of its size, so accuracy
 * declines slowly with |Im s|; `test/shaders.test.ts` states the
 * tolerances.
 */

import type { CodeGenResult, FunctionLimit, ShaderImpl } from '@versiera/mathlib';
import { REAL_WGSL_HELPERS } from '@versiera/mathlib';
import { REM_2PI, lit } from './shaders.js';

export interface Complex {
  re: number;
  im: number;
}

// ── Constants shared by both implementations ───────────────────────

const LANCZOS_G = 7;
const LANCZOS = [
  0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6,
  1.5056327351493116e-7,
];

/** B_2j / (2j)! for j = 1 … 12. */
const EM_COEFFS: number[] = (() => {
  const bernoulli: [number, number][] = [
    [1, 6],
    [-1, 30],
    [1, 42],
    [-1, 30],
    [5, 66],
    [-691, 2730],
    [7, 6],
    [-3617, 510],
    [43867, 798],
    [-174611, 330],
    [854513, 138],
    [-236364091, 2730],
  ];
  let fact = 1;
  return bernoulli.map(([p, q], j) => {
    fact *= (2 * j + 1) * (2 * j + 2);
    return p / q / fact;
  });
})();

const EM_MIN_TERMS = 10;
/** N grows as |s| / 2: each correction is then a tenth of the one before it. */
const EM_TERMS_PER_MODULUS = 0.5;
/**
 * The f32 sum's N from |s| = 50 on, `0.3 |s| + 10`: the method's error is
 * below 1e-7 from |s| = 200 on and below f32's own rounding before it.
 */
const EM_F32_TERMS = { perModulus: 0.3, more: 10 };
/**
 * The largest |Im s| that ζ is computed for (ticket 2590): N grows with
 * it, and every pixel of a field runs the sum. Beyond it both targets
 * give NaN, and a cell that asks for it gets a diagnostic.
 */
export const ZETA_MAX_HEIGHT = 1000;
/** Where |Re s| is larger than the height, n^−s is 0 long before this N. */
const emCap = (perModulus: number, more: number) => Math.ceil(perModulus * ZETA_MAX_HEIGHT) + more;

const HALF_LN_2PI = 0.9189385332046728;
const LN_PI = 1.1447298858494002;
const LN_2 = 0.6931471805599453;
const LN_2PI = 1.8378770664093453;
/** Past this |Im z|, ln sin(πz) takes its asymptotic form. */
const LOGSIN_SWITCH = 4;

// ── JS (f64) ────────────────────────────────────────────────────────

function c(re: number, im: number): Complex {
  return { re, im };
}

function cmul(a: Complex, b: Complex): Complex {
  return c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}

/** 1 / a; by |a| twice where |a|² overflows or is subnormal (ticket 2594). */
export function cinv(a: Complex): Complex {
  const d = a.re * a.re + a.im * a.im;
  if (d >= 2 ** -1000 && d < Infinity) return c(a.re / d, -a.im / d);
  const h = Math.hypot(a.re, a.im);
  return c(a.re / h / h, -a.im / h / h);
}

function cexp(z: Complex): Complex {
  const e = Math.exp(z.re);
  return c(e * Math.cos(z.im), e * Math.sin(z.im));
}

function clog(z: Complex): Complex {
  return c(Math.log(Math.hypot(z.re, z.im)), Math.atan2(z.im, z.re));
}

/** ln sin(πz), on some branch (it is only exponentiated). */
function logSinPi(z: Complex): Complex {
  const { re: x, im: y } = z;
  const ay = Math.abs(y);
  if (ay < LOGSIN_SWITCH) {
    const n = Math.floor(x + 0.5);
    const r = x - n;
    const sign = n - 2 * Math.floor(0.5 * n) !== 0 ? -1 : 1;
    const sp = sign * Math.sin(Math.PI * r);
    const cp = sign * Math.cos(Math.PI * r);
    return clog(c(sp * Math.cosh(Math.PI * y), cp * Math.sinh(Math.PI * y)));
  }
  // sin(πz) = (i/2) e^(π|y|) e^(−iπx) (1 − q), q = e^(−2π|y|) e^(2πix);
  // ln(1 − q) = −q to 1e-22. Conjugate for y < 0.
  const qm = Math.exp(-2 * Math.PI * ay);
  const re = Math.PI * ay - LN_2 - qm * Math.cos(2 * Math.PI * x);
  const im = Math.PI / 2 - Math.PI * x - qm * Math.sin(2 * Math.PI * x);
  return c(re, y < 0 ? -im : im);
}

/** ln Γ(z) by Lanczos, for Re z ≥ ½. */
function logGammaRight(z: Complex): Complex {
  const x = z.re - 1;
  const y = z.im;
  let ar = LANCZOS[0];
  let ai = 0;
  for (let i = 1; i < LANCZOS.length; i++) {
    const wx = x + i;
    const d = wx * wx + y * y;
    ar += (LANCZOS[i] * wx) / d;
    ai -= (LANCZOS[i] * y) / d;
  }
  const tx = x + LANCZOS_G + 0.5;
  const lt = clog(c(tx, y));
  const la = clog(c(ar, ai));
  const hx = x + 0.5;
  return c(HALF_LN_2PI + (hx * lt.re - y * lt.im) - tx + la.re, hx * lt.im + y * lt.re - y + la.im);
}

/** ln Γ(z), on some branch (it is only exponentiated). */
export function complexLogGamma(z: Complex): Complex {
  if (z.re >= 0.5) return logGammaRight(z);
  const ls = logSinPi(z);
  const g = logGammaRight(c(1 - z.re, -z.im));
  return c(LN_PI - ls.re - g.re, -ls.im - g.im);
}

/** Γ(z) for complex z. */
export function complexGamma(z: Complex): Complex {
  return cexp(complexLogGamma(z));
}

/** ζ(s) by Euler–Maclaurin; `sm1` is s − 1, passed exactly. */
function zetaSum(s: Complex, sm1: Complex): Complex {
  const n = Math.min(
    emCap(EM_TERMS_PER_MODULUS, EM_MIN_TERMS),
    Math.max(EM_MIN_TERMS, Math.ceil(EM_TERMS_PER_MODULUS * Math.hypot(s.re, s.im)))
  );
  const ln = Math.log(n);
  const nms = cexp(c(-s.re * ln, -s.im * ln));
  let t = cmul(s, nms);
  t = c(t.re / n, t.im / n);
  let acc = c(0, 0);
  for (let j = 0; j < EM_COEFFS.length; j++) {
    acc = c(acc.re + EM_COEFFS[j] * t.re, acc.im + EM_COEFFS[j] * t.im);
    t = cmul(t, cmul(c(s.re + 2 * j + 1, s.im), c(s.re + 2 * j + 2, s.im)));
    t = c(t.re / (n * n), t.im / (n * n));
  }
  acc = c(acc.re + 0.5 * nms.re, acc.im + 0.5 * nms.im);
  const pole = cmul(c(n * nms.re, n * nms.im), cinv(sm1));
  acc = c(acc.re + pole.re, acc.im + pole.im);
  for (let k = n - 1; k >= 1; k--) {
    const lk = Math.log(k);
    const p = cexp(c(-s.re * lk, -s.im * lk));
    acc = c(acc.re + p.re, acc.im + p.im);
  }
  return acc;
}

/** ζ(s) for complex s. Non-finite at the pole s = 1; NaN beyond `ZETA_MAX_HEIGHT`. */
export function complexZeta(s: Complex): Complex {
  if (!(Math.abs(s.im) <= ZETA_MAX_HEIGHT)) return c(NaN, NaN);
  if (s.re >= 0) return zetaSum(s, c(s.re - 1, s.im));
  const ls = logSinPi(c(0.5 * s.re, 0.5 * s.im));
  const g = logGammaRight(c(1 - s.re, -s.im));
  const factor = cexp(
    c(s.re * LN_2 + (s.re - 1) * LN_PI + ls.re + g.re, s.im * LN_2PI + ls.im + g.im)
  );
  return cmul(factor, zetaSum(c(1 - s.re, -s.im), c(-s.re, -s.im)));
}

// ── WGSL (f32) ──────────────────────────────────────────────────────

interface Helper {
  name: string;
  wgsl: string;
  deps?: Helper[];
}

const CMUL: Helper = {
  name: 'ext_cmul',
  wgsl: `fn ext_cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}`,
};

/** Scaled as `builtin-complex`'s `cdiv`, so |b|² neither overflows nor vanishes. */
const CDIV: Helper = {
  name: 'ext_cdiv',
  wgsl: `fn ext_cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));
  let c = b / s;
  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;
}`,
};

/**
 * builtin-real's `exp` helper (ticket 0290): a device's `exp(x)` may
 * carry |x| × 6e-8, and |Re ln Γ| reaches ~85 here.
 */
const EXP: Helper = { name: 'real_exp', wgsl: REAL_WGSL_HELPERS.real_exp };

/** e^z, the phase reduced to [−π, π] first. */
const CEXP: Helper = {
  name: 'ext_cexp',
  deps: [EXP, REM_2PI],
  wgsl: `fn ext_cexp(z: vec2<f32>) -> vec2<f32> {
  let e = real_exp(z.x);
  let r = ext_rem_2pi(z.y);
  return vec2<f32>(e * cos(r), e * sin(r));
}`,
};

/**
 * ln|z| + i arg z, scaled so |z|² cannot overflow; ln 0 is −1e30. The
 * imaginary axis is set apart: WGSL leaves `atan2(y, 0)` loose, and on
 * Apple's GPU `atan2(y, −0.0)` is −π/2 for y > 0 (ticket 0297, found by
 * the device check of ticket 0290). `ext_clogsinpi` makes exact −0
 * real parts at integer Re z.
 */
const CLOG: Helper = {
  name: 'ext_clog',
  wgsl: `fn ext_clog(z: vec2<f32>) -> vec2<f32> {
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

const LOGSINPI: Helper = {
  name: 'ext_clogsinpi',
  deps: [CLOG],
  wgsl: `fn ext_clogsinpi(z: vec2<f32>) -> vec2<f32> {
  let ay = abs(z.y);
  if (ay < ${lit(LOGSIN_SWITCH)}) {
    let n = floor(z.x + 0.5);
    let r = z.x - n;
    var sg = 1.0;
    if (n - 2.0 * floor(0.5 * n) != 0.0) { sg = -1.0; }
    let py = 3.141592653589793 * z.y;
    return ext_clog(vec2<f32>(sg * sin(3.141592653589793 * r) * cosh(py), sg * cos(3.141592653589793 * r) * sinh(py)));
  }
  let qm = exp(-6.283185307179586 * ay);
  let re = 3.141592653589793 * ay - ${lit(LN_2)} - qm * cos(6.283185307179586 * z.x);
  let im = 1.5707963267948966 - 3.141592653589793 * z.x - qm * sin(6.283185307179586 * z.x);
  if (z.y < 0.0) { return vec2<f32>(re, -im); }
  return vec2<f32>(re, im);
}`,
};

const LGAMMA_RIGHT: Helper = {
  name: 'ext_clgamma_right',
  deps: [CLOG],
  wgsl: [
    'fn ext_clgamma_right(z: vec2<f32>) -> vec2<f32> {',
    '  let x = z.x - 1.0;',
    '  let y = z.y;',
    `  var ar = ${lit(LANCZOS[0])};`,
    '  var ai = 0.0;',
    ...LANCZOS.slice(1).flatMap((p, i) => [
      `  let w${i + 1} = x + ${lit(i + 1)};`,
      `  let d${i + 1} = w${i + 1} * w${i + 1} + y * y;`,
      `  ar = ar + ${lit(p)} * w${i + 1} / d${i + 1};`,
      `  ai = ai - ${lit(p)} * y / d${i + 1};`,
    ]),
    `  let tx = x + ${lit(LANCZOS_G + 0.5)};`,
    '  let lt = ext_clog(vec2<f32>(tx, y));',
    '  let la = ext_clog(vec2<f32>(ar, ai));',
    '  let hx = x + 0.5;',
    `  return vec2<f32>(${lit(HALF_LN_2PI)} + (hx * lt.x - y * lt.y) - tx + la.x, hx * lt.y + y * lt.x - y + la.y);`,
    '}',
  ].join('\n'),
};

const LGAMMA: Helper = {
  name: 'ext_clgamma',
  deps: [LOGSINPI, LGAMMA_RIGHT],
  wgsl: `fn ext_clgamma(z: vec2<f32>) -> vec2<f32> {
  if (z.x >= 0.5) { return ext_clgamma_right(z); }
  let ls = ext_clogsinpi(z);
  let g = ext_clgamma_right(vec2<f32>(1.0 - z.x, -z.y));
  return vec2<f32>(${lit(LN_PI)} - ls.x - g.x, -ls.y - g.y);
}`,
};

const GAMMA: Helper = {
  name: 'ext_cgamma',
  deps: [CEXP, LGAMMA],
  wgsl: `fn ext_cgamma(z: vec2<f32>) -> vec2<f32> {
  return ext_cexp(ext_clgamma(z));
}`,
};

const ZETA_SUM: Helper = {
  name: 'ext_czeta_sum',
  deps: [CMUL, CDIV, CEXP],
  wgsl: [
    'fn ext_czeta_sum(s: vec2<f32>, sm1: vec2<f32>) -> vec2<f32> {',
    '  let m = sqrt(s.x * s.x + s.y * s.y);',
    `  let w = min(${lit(EM_TERMS_PER_MODULUS)} * m, ${lit(EM_F32_TERMS.perModulus)} * m + ${lit(EM_F32_TERMS.more)});`,
    `  let n = min(${lit(emCap(EM_F32_TERMS.perModulus, EM_F32_TERMS.more))}, max(${lit(EM_MIN_TERMS)}, ceil(w)));`,
    '  let lnn = log(n);',
    '  let nms = ext_cexp(vec2<f32>(-s.x * lnn, -s.y * lnn));',
    '  let n2 = n * n;',
    '  var t = ext_cmul(s, nms) / n;',
    '  var acc = vec2<f32>(0.0, 0.0);',
    ...EM_COEFFS.flatMap((coef, j) => [
      `  acc = acc + ${lit(coef)} * t;`,
      ...(j < EM_COEFFS.length - 1
        ? [
            `  t = ext_cmul(t, ext_cmul(vec2<f32>(s.x + ${lit(2 * j + 1)}, s.y), vec2<f32>(s.x + ${lit(2 * j + 2)}, s.y))) / n2;`,
          ]
        : []),
    ]),
    '  acc = acc + 0.5 * nms;',
    '  acc = acc + ext_cdiv(n * nms, sm1);',
    '  for (var i = i32(n) - 1; i >= 1; i = i - 1) {',
    '    let lk = log(f32(i));',
    '    acc = acc + ext_cexp(vec2<f32>(-s.x * lk, -s.y * lk));',
    '  }',
    '  return acc;',
    '}',
  ].join('\n'),
};

const ZETA: Helper = {
  name: 'ext_czeta',
  deps: [CMUL, CEXP, LOGSINPI, LGAMMA_RIGHT, ZETA_SUM],
  // 0/0 at run time (a constant 0.0 / 0.0 is a WGSL compile error).
  wgsl: `fn ext_czeta(s: vec2<f32>) -> vec2<f32> {
  if (abs(s.y) > ${lit(ZETA_MAX_HEIGHT)}) { let z = s.x - s.x; return vec2<f32>(z / z, z / z); }
  if (s.x >= 0.0) { return ext_czeta_sum(s, vec2<f32>(s.x - 1.0, s.y)); }
  let ls = ext_clogsinpi(0.5 * s);
  let g = ext_clgamma_right(vec2<f32>(1.0 - s.x, -s.y));
  let f = ext_cexp(vec2<f32>(s.x * ${lit(LN_2)} + (s.x - 1.0) * ${lit(LN_PI)} + ls.x + g.x, s.y * ${lit(LN_2PI)} + ls.y + g.y));
  return ext_cmul(f, ext_czeta_sum(vec2<f32>(1.0 - s.x, -s.y), -s));
}`,
};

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

/** A WGSL call to `helper`, declaring its closure. */
function wgslCall(helper: Helper): ShaderImpl {
  const helpers: Record<string, string> = {};
  const helperDependencies: Record<string, string[]> = {};
  for (const h of closure(helper)) {
    helpers[h.name] = h.wgsl;
    if (h.deps?.length) helperDependencies[h.name] = h.deps.map(d => d.name);
  }
  // `{ code }`, not a bare string: ticket 0288.
  return {
    codegen: (z: string): CodeGenResult => ({ code: `${helper.name}(${z})` }),
    helpers,
    helperDependencies,
  };
}

function asComplex(v: unknown): Complex {
  return typeof v === 'number' ? c(v, 0) : (v as Complex);
}

/** The limit of `name`, a function computed with ζ of its argument (ticket 2590). */
export function zetaHeightLimit(name: string): FunctionLimit {
  return {
    beyond: s => Math.abs(asComplex(s).im) > ZETA_MAX_HEIGHT,
    detail: `\`${name}\` is computed up to ${ZETA_MAX_HEIGHT} above and below the real axis`,
  };
}

/** The `(name, ['complex'])` signatures the library adds, by name. */
export const COMPLEX_SIGNATURES: Record<
  string,
  {
    evaluate: (z: unknown) => Complex;
    wgsl: ShaderImpl;
    documentation: string;
    limit?: FunctionLimit;
  }
> = {
  gamma: {
    evaluate: z => complexGamma(asComplex(z)),
    wgsl: wgslCall(GAMMA),
    documentation: 'Γ(z) for complex z: Lanczos (g = 7) on Re z ≥ ½, reflection below.',
  },
  riemannZeta: {
    evaluate: s => complexZeta(asComplex(s)),
    wgsl: wgslCall(ZETA),
    limit: zetaHeightLimit('riemannZeta'),
    documentation:
      'ζ(s) for complex s: Euler–Maclaurin summation on Re s ≥ 0, the functional equation below. Pole at s = 1.',
  },
};
