/**
 * The zeros of the Bessel and Airy functions and of their derivatives
 * (ticket 1217). Written for this library from DLMF §9.9 and §10.21
 * (https://dlmf.nist.gov/9.9, https://dlmf.nist.gov/10.21); no code is
 * ported.
 *
 * - Airy: the n-th zero is a series in 1/t², t = 3π(4n − 1)/8 or
 *   3π(4n − 3)/8. Where t is small it is the start of Newton's method on
 *   the function itself; where t is large it is exact to the last bit.
 * - Bessel: a scan from x = n, below every positive zero, that counts
 *   sign changes and bisects the k-th. Two zeros of one function are more
 *   than 3 apart, so the scan jumps 3 after each.
 *
 * Every order and index is an integer; NaN otherwise.
 */

import { airyAi, airyAiPrime, airyBi, airyBiPrime } from './airy.js';
import { besselj, bessely, lit } from './bessel.js';

// ── Airy ────────────────────────────────────────────────────────────

/** DLMF 9.9.18, the zeros of Ai and Bi: coefficients of t⁻², t⁻⁴, … */
const T_SERIES = [5 / 48, -5 / 36, 77125 / 82944, -108056875 / 6967296, 162375596875 / 334430208];
/** DLMF 9.9.19, the zeros of Ai′ and Bi′. */
const U_SERIES = [
  -7 / 48,
  35 / 288,
  -181223 / 207360,
  18683371 / 1244160,
  -91145884361 / 191102976,
];

/** Past this t the series alone is exact to the last bit: its next term is below 1e-17. */
const SERIES_T = 80;

type AiryZeroName = 'airyaizero' | 'airyaiprimezero' | 'airybizero' | 'airybiprimezero';

/** Per function: t = 3π(4n − `shift`)/8, the series, and Newton's step f/f′ at x. */
const AIRY: Record<
  AiryZeroName,
  { shift: number; series: readonly number[]; step: (x: number) => number }
> = {
  airyaizero: { shift: 1, series: T_SERIES, step: x => airyAi(x) / airyAiPrime(x) },
  airybizero: { shift: 3, series: T_SERIES, step: x => airyBi(x) / airyBiPrime(x) },
  // Ai″ = x Ai.
  airyaiprimezero: { shift: 3, series: U_SERIES, step: x => airyAiPrime(x) / (x * airyAi(x)) },
  airybiprimezero: { shift: 1, series: U_SERIES, step: x => airyBiPrime(x) / (x * airyBi(x)) },
};

function airyZero(name: AiryZeroName, n: number): number {
  if (!Number.isInteger(n) || n < 1) return NaN;
  const { shift, series, step } = AIRY[name];
  const t = (3 * Math.PI * (4 * n - shift)) / 8;
  const s = 1 / (t * t);
  // The first zeros need fewer terms: the series is asymptotic.
  const terms = t < 4 ? 1 : series.length;
  let sum = 0;
  for (let k = terms - 1; k >= 0; k--) sum = (sum + series[k]) * s;
  let x = -Math.cbrt(t * t) * (1 + sum);
  if (t < SERIES_T) for (let i = 0; i < 5; i++) x -= step(x);
  return x;
}

/** The n-th zero of Ai, negative: −2.338, −4.088, … */
export const airyaizero = (n: number): number => airyZero('airyaizero', n);
/** The n-th zero of Ai′. */
export const airyaiprimezero = (n: number): number => airyZero('airyaiprimezero', n);
/** The n-th real zero of Bi. */
export const airybizero = (n: number): number => airyZero('airybizero', n);
/** The n-th real zero of Bi′. */
export const airybiprimezero = (n: number): number => airyZero('airybiprimezero', n);

// ── Bessel ──────────────────────────────────────────────────────────

const SCAN_STEP = 0.25;
/** Less than the distance between two zeros of one function (3.06 at least, Y₀'s first two). */
const ZERO_GAP = 3;
const MAX_ORDER = 1000;
const MAX_INDEX = 1000;

/** The k-th sign change of `f` past `start`, to the last bit. */
function scan(f: (x: number) => number, start: number, k: number): number {
  let a = start;
  let fa = f(a);
  for (let found = 0; ; ) {
    const b = a + SCAN_STEP;
    const fb = f(b);
    if (fa > 0 === fb > 0) {
      a = b;
      fa = fb;
      continue;
    }
    if (++found === k) return bisect(f, a, b, fa > 0);
    a += ZERO_GAP;
    fa = fb;
  }
}

function bisect(f: (x: number) => number, a: number, b: number, positive: boolean): number {
  for (;;) {
    const m = 0.5 * (a + b);
    if (m === a || m === b) return m;
    const fm = f(m);
    if (fm === 0) return m;
    if (fm > 0 === positive) a = m;
    else b = m;
  }
}

const inRange = (n: number, k: number): boolean =>
  Number.isInteger(n) &&
  Number.isInteger(k) &&
  n >= 0 &&
  n <= MAX_ORDER &&
  k >= 1 &&
  k <= MAX_INDEX;

/**
 * j_{n,k}, the k-th positive zero of J_n, for integers n ≥ 0 and k ≥ 1;
 * NaN otherwise (and past n or k = 1000). It is the frequency of the
 * (n, k) mode of a clamped circular drum of radius 1.
 */
export function besseljzero(n: number, k: number): number {
  return inRange(n, k) ? scan(x => besselj(n, x), n, k) : NaN;
}

/** y_{n,k}, the k-th positive zero of Y_n. */
export function besselyzero(n: number, k: number): number {
  return inRange(n, k) ? scan(x => bessely(n, x), n, k) : NaN;
}

/**
 * j′_{n,k}, the k-th zero of J_n′, the frequency of a mode of a drum or a
 * pipe whose edge is free. J₀′ is 0 at 0, counted as its first zero (DLMF
 * §10.21(i)); every other is positive.
 */
export function besseljprimezero(n: number, k: number): number {
  if (!inRange(n, k)) return NaN;
  // J₀′ = −J₁.
  if (n === 0) return k === 1 ? 0 : scan(x => besselj(1, x), 1, k - 1);
  return scan(x => besselj(n - 1, x) - besselj(n + 1, x), n, k);
}

/** y′_{n,k}, the k-th positive zero of Y_n′. */
export function besselyprimezero(n: number, k: number): number {
  if (!inRange(n, k)) return NaN;
  // Y₀′ = −Y₁.
  if (n === 0) return scan(x => bessely(1, x), 1, k);
  return scan(x => bessely(n - 1, x) - bessely(n + 1, x), n, k);
}

// ── WGSL (f32) ──────────────────────────────────────────────────────
//
// The Airy zeros only: the series, with the first three zeros written
// out, where it is not yet good to an f32. The Bessel zeros are a search,
// computed on the CPU.

const TABLED = 3;

const ZERO_HELPER = {
  name: 'ext_airy_zero',
  wgsl: `fn ext_airy_zero(n: f32, shift: f32, z1: f32, z2: f32, z3: f32, c1: f32, c2: f32, c3: f32, c4: f32) -> f32 {
  // 0/0 at run time (a constant 0.0 / 0.0 is a WGSL compile error).
  if (!(n >= 1.0) || n != floor(n)) { let z = n - n; return z / z; }
  if (n <= ${lit(TABLED)}) { return select(select(z3, z2, n == 2.0), z1, n == 1.0); }
  let t = ${lit((3 * Math.PI) / 8)} * (4.0 * n - shift);
  let s = 1.0 / (t * t);
  // A Newton step makes the cube root good to the last bits.
  let r = pow(t, 0.3333333333333333);
  let q = r - (r * r * r - t) / (3.0 * r * r);
  return -q * q * (1.0 + s * (c1 + s * (c2 + s * (c3 + s * c4))));
}`,
};

/** The WGSL helper of each Airy zero, and the helper it calls. */
export const AIRY_ZERO_WGSL: Record<
  AiryZeroName,
  { name: string; helpers: Record<string, string>; dependencies: Record<string, string[]> }
> = Object.fromEntries(
  (Object.keys(AIRY) as AiryZeroName[]).map(zero => {
    const name = `stdlib_${zero}`;
    const { shift, series } = AIRY[zero];
    const first = Array.from({ length: TABLED }, (_, k) => lit(airyZero(zero, k + 1)));
    const wgsl = `fn ${name}(n: f32) -> f32 {
  return ext_airy_zero(n, ${lit(shift)}, ${[...first, ...series.slice(0, 4).map(lit)].join(', ')});
}`;
    return [
      zero,
      {
        name,
        helpers: { [ZERO_HELPER.name]: ZERO_HELPER.wgsl, [name]: wgsl },
        dependencies: { [name]: [ZERO_HELPER.name] },
      },
    ];
  })
) as Record<
  AiryZeroName,
  { name: string; helpers: Record<string, string>; dependencies: Record<string, string[]> }
>;
