/**
 * Accuracy of the extended shader emits (tickets 0279, 0280, 0281).
 *
 * Each function's WGSL — the exact text codegen splices into a shader,
 * helpers included — runs through `wgsl-eval.ts` and is compared with
 * stdlib's JS over a grid that includes signs, singularities and branch
 * points. Two runs per function:
 *
 * - f64: every operation exact to double precision. This measures the
 *   approximation itself (series truncation, fitted coefficients).
 * - f32: every operation, literal and built-in rounded to f32, the
 *   built-ins correctly rounded. This models what the shader computes,
 *   on a GPU whose built-ins are exact to the last bit. WGSL only bounds
 *   built-in error (sin/cos to 2^-11 absolute on [-π, π], exp/log to a
 *   few ulp), so a device can do worse; the formula cannot do better.
 *
 * The reference is stdlib at the f32-rounded input, so input rounding
 * is not counted. Error is |got − ref| / scale(x, ref), where scale is
 * |ref| (relative error) for most functions and an envelope for the
 * oscillating ones (Bessel, sinc), whose zeros make relative error
 * meaningless. The tolerances are the stated accuracy of each emit.
 */

import test from 'tape';
import { createExtendedOperations } from '@versiera/mathlib-extended';
import { createBuiltinRealLibrary, type MultiTargetOperation } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';
import { AIRY_NAMES } from './airy.test.js';

type Fn = (...args: number[]) => number;

const ops = createExtendedOperations();
/**
 * builtin-real's operations: its `exp`, `sinh`, `cosh`, `tanh` helpers
 * (ticket 0290), `pow` and `cbrt` (ticket 0304).
 */
const realOps = createBuiltinRealLibrary().operations;

function signature(name: string, arity: number, from: MultiTargetOperation[] = ops) {
  const op = from.find(o => o.name === name);
  const sig = op?.signatures.find(s => s.argTypes.length === arity);
  if (!sig) throw new Error(`the extended library registers no ${name}/${arity}`);
  return sig;
}

/** stdlib's own JS implementation. */
function reference(name: string, arity: number, from = ops): Fn {
  const impl = signature(name, arity, from).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return impl.evaluate as Fn;
}

/** The WGSL emit as a module: helpers, then `fn __f(a0, …)`. */
function wgslModuleSource(name: string, arity: number, from = ops): string {
  const impl = signature(name, arity, from).targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const params = Array.from({ length: arity }, (_, i) => `a${i}`);
  const out = impl.codegen(...params);
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const sig = params.map(p => `${p}: f32`).join(', ');
  return `${helpers.join('\n\n')}\nfn __f(${sig}) -> f32 { return ${code}; }\n`;
}

function wgslFunction(name: string, arity: number, round: (x: number) => number, from = ops): Fn {
  const mod = parseWgsl(wgslModuleSource(name, arity, from), round);
  return (...args) => mod.call('__f', ...args);
}

const identity = (x: number): number => x;
const f32 = Math.fround;
const F32_MAX = 3.4028234663852886e38;
/** Smallest normal f32; GPUs may flush smaller results to zero. */
const F32_MIN = 1.1754943508222875e-38;

/** `n` evenly spaced points on [a, b]. */
function linspace(a: number, b: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}

/** ±x for every x. */
function signed(xs: number[]): number[] {
  return xs.flatMap(x => [x, -x]);
}

/** Points either side of each of `centers`, at distances `eps`. */
function around(centers: number[], eps = [1e-6, 1e-4, 1e-2]): number[] {
  return centers.flatMap(c => [c, ...eps.flatMap(e => [c - e, c + e])]);
}

const PI = Math.PI;
const multiplesOfHalfPi = Array.from({ length: 13 }, (_, k) => ((k - 6) * PI) / 2);

interface Case {
  name: string;
  arity?: number;
  /** Unary grids; ignored when `points` is given. */
  grid?: number[];
  /** Argument tuples, for binary functions. */
  points?: number[][];
  /** The denominator of the error measure. Default: |ref|. */
  scale?: (args: number[], ref: number) => number;
  /** Max error, f64 run (the approximation). */
  tol64: number;
  /** Max error, f32 run (the shader). */
  tol32: number;
  /** Look the function up in builtin-real instead of stdlib. */
  builtinReal?: boolean;
}

interface Measured {
  max: number;
  at: number[];
  compared: number;
  mismatches: string[];
}

function measure(c: Case, round: (x: number) => number): Measured {
  const arity = c.arity ?? 1;
  const from = c.builtinReal ? realOps : ops;
  const ref = reference(c.name, arity, from);
  const got = wgslFunction(c.name, arity, round, from);
  const points = c.points ?? (c.grid ?? []).map(x => [x]);
  const result: Measured = { max: 0, at: [], compared: 0, mismatches: [] };
  for (const raw of points) {
    const args = raw.map(round);
    const r = ref(...args);
    // Out of domain (stdlib NaN): WGSL leaves the value indeterminate.
    if (Number.isNaN(r)) continue;
    const g = got(...args);
    if (!Number.isFinite(r)) {
      // A pole or overflow: only the f32 run must agree (f64 overflows later).
      if (round !== identity && g !== r && Math.abs(g) < 1e30) {
        result.mismatches.push(`${c.name}(${args.join(', ')}) = ${g}, stdlib ${r}`);
      }
      continue;
    }
    if (Math.abs(r) > F32_MAX || (r !== 0 && Math.abs(r) < F32_MIN)) {
      // Outside f32's normal range: the shader overflows or flushes, by
      // design (in f64 too, e.g. erfc past 10).
      const ok = Math.abs(r) > F32_MAX ? Math.abs(g) > F32_MAX / 4 : Math.abs(g) < F32_MIN * 4;
      if (!ok && round !== identity) {
        result.mismatches.push(`${c.name}(${args.join(', ')}) = ${g}, stdlib ${r}`);
      }
      continue;
    }
    result.compared++;
    const scale = c.scale ? c.scale(args, r) : Math.abs(r);
    const err = Math.abs(g - r) / (scale || 1e-300);
    if (!(err <= result.max)) {
      result.max = err;
      result.at = args;
    }
  }
  return result;
}

function check(c: Case): void {
  test(`${c.name}: WGSL agrees with ${c.builtinReal ? 'builtin-real' : 'stdlib'}`, t => {
    for (const [label, round, tol] of [
      ['f64', identity, c.tol64],
      ['f32', f32, c.tol32],
    ] as const) {
      const m = measure(c, round);
      t.ok(m.compared > 20, `${label}: ${m.compared} points compared`);
      t.ok(
        m.max <= tol,
        `${label}: max error ${m.max.toExponential(2)} ≤ ${tol} (worst at ${m.at.join(', ')})`
      );
      t.deepEqual(m.mismatches, [], `${label}: poles and overflow agree`);
    }
    t.end();
  });
}

// ── Ticket 0279: elementary functions ───────────────────────────────

const general = signed([
  ...linspace(0, 10, 201),
  1e-30,
  1e-8,
  1e-4,
  0.1,
  20,
  50,
  88,
  100,
  1e3,
  1e5,
]);
const trigGrid = [...general, ...around(multiplesOfHalfPi)];
const branchGrid = [...general, ...signed(around([1]))];

// Compositions of correctly rounded built-ins: a few f32 ulp (6e-8).
// csch, coth and the inverse hyperbolics use short series near 0
// (ticket 0289), so their f64 error is the truncation, ≤ 1e-9; coth is
// ±1 past 9.5 (exact in f32, 2e-8 in f64). asinh, acosh and atanh are
// builtin-real's `real_*` helpers (ticket 1151), checked here as before.
// asec, acsc, asech and acoth are rewritten to stay accurate near
// |x| = 1, where acos(1/x) and its like lose digits even in f64.
const ELEMENTARY: Case[] = [
  { name: 'sec', builtinReal: true, grid: trigGrid, tol64: 1e-15, tol32: 3e-7 },
  { name: 'csc', builtinReal: true, grid: trigGrid, tol64: 1e-15, tol32: 3e-7 },
  { name: 'cot', builtinReal: true, grid: trigGrid, tol64: 1e-15, tol32: 3e-7 },
  // `real_exp`'s polynomial truncates at 7e-12 (ticket 0290).
  { name: 'sech', builtinReal: true, grid: general, tol64: 1e-10, tol32: 3e-7 },
  { name: 'csch', builtinReal: true, grid: general, tol64: 1e-10, tol32: 3e-7 },
  { name: 'coth', builtinReal: true, grid: general, tol64: 2e-8, tol32: 3e-7 },
  { name: 'asinh', grid: general, tol64: 1e-9, tol32: 3e-7, builtinReal: true },
  { name: 'acosh', grid: branchGrid, tol64: 1e-9, tol32: 3e-7, builtinReal: true },
  { name: 'atanh', grid: branchGrid, tol64: 1e-9, tol32: 3e-7, builtinReal: true },
  { name: 'asec', builtinReal: true, grid: branchGrid, tol64: 1e-10, tol32: 3e-7 },
  { name: 'acsc', builtinReal: true, grid: branchGrid, tol64: 1e-13, tol32: 3e-7 },
  { name: 'acot', builtinReal: true, grid: branchGrid, tol64: 1e-15, tol32: 3e-7 },
  {
    name: 'asech',
    builtinReal: true,
    grid: [...branchGrid, ...linspace(0.001, 1, 50)],
    tol64: 1e-10,
    tol32: 3e-7,
  },
  { name: 'acsch', builtinReal: true, grid: general, tol64: 1e-9, tol32: 3e-7 },
  { name: 'acoth', builtinReal: true, grid: branchGrid, tol64: 1e-9, tol32: 3e-7 },
  // sinc oscillates through zero: error relative to its envelope
  // min(1, 1/(π|x|)). Integers are its zeros.
  {
    name: 'sinc',
    builtinReal: true,
    grid: [...general, ...signed(around([1, 2, 3, 1000, 100000], [1e-3, 0.25]))],
    scale: ([x]) => Math.min(1, 1 / (PI * Math.abs(x))),
    tol64: 1e-15,
    tol32: 4e-7,
  },
];

for (const c of ELEMENTARY) check(c);

test('elementary emits: signs, branches and sinc(0)', t => {
  const at = (name: string, x: number): number => wgslFunction(name, 1, f32, realOps)(x);
  t.equal(at('sinc', 0), 1, 'sinc(0) = 1');
  t.ok(Math.abs(at('sinc', 1)) < 1e-7, 'sinc(1) = 0');
  t.ok(at('acot', -2) < 0, 'acot(-2) < 0, the branch of atan(1/x)');
  t.ok(
    at('acsch', -2) < 0 && wgslFunction('asinh', 1, f32, realOps)(-3) < 0,
    'acsch and asinh are odd'
  );
  t.equal(at('coth', 50), 1, 'coth(50) = 1 (no inf / inf)');
  t.equal(at('coth', -50), -1, 'coth(-50) = -1');
  t.ok(
    Math.abs(at('sech', 100)) < F32_MIN,
    'sech(100) underflows (0 or subnormal; a GPU flushes it)'
  );
  t.end();
});

// ── Ticket 0280: gamma and the error function ───────────────────────

const negativeIntegers = Array.from({ length: 34 }, (_, k) => -(k + 1));
const betaArgs = [1e-3, 0.1, 0.5, 1, 1.5, 2.5, 5, 9.9, 10, 10.5, 20, 30, 50, 100, 1000];
/** a + b < 20: the Γ-product branch. */
const betaSmall = [1e-3, 0.01, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3.7, 5, 7.5, 9.9];

const GAMMA_FAMILY: Case[] = [
  {
    name: 'gamma',
    grid: [
      ...linspace(-34.95, 35, 1400),
      ...around(negativeIntegers.slice(0, 10), [1e-4, 1e-2]),
      ...signed([1e-30, 1e-8, 1e-4]),
      ...linspace(1, 2, 101),
    ],
    tol64: 5e-9,
    tol32: 1e-6,
  },
  // beta's f32 error grows with a + b: B ≈ e^(−(a+b)·H), and an f32
  // exponent of size E carries ~E × 6e-8 of rounding. Two cases.
  {
    name: 'beta',
    arity: 2,
    points: betaSmall.flatMap(a => betaSmall.map(b => [a, b])),
    tol64: 5e-9,
    tol32: 2e-6,
  },
  {
    name: 'beta',
    arity: 2,
    points: betaArgs.flatMap(a => betaArgs.map(b => [a, b])),
    tol64: 5e-9,
    tol32: 1.5e-5,
  },
  {
    // Near its negative roots ψ is small and only absolute error means
    // anything: scale by max(|ψ|, 1) there.
    name: 'digamma',
    grid: [
      ...linspace(-10, 30, 2001),
      // Either side of the positive root (not on it: in f64 that is noise).
      ...[1e-7, 1e-5, 1e-3].flatMap(e => [1.4616321449683622 - e, 1.4616321449683622 + e]),
      ...around(negativeIntegers.slice(0, 5), [1e-4, 1e-2]),
      1e-30,
      1e-8,
      1e-4,
      100,
      1e3,
      1e6,
      1e20,
    ],
    scale: ([x], r) => (x > 0 ? Math.abs(r) : Math.max(Math.abs(r), 1)),
    tol64: 5e-9,
    tol32: 1e-6,
  },
  // Ticket 1191: relative error, beside the pole and the zeros too.
  ...['riemannZeta', 'dirichletEta'].map(name => ({
    name,
    grid: [
      ...linspace(-20, 20, 4001),
      ...linspace(0.5, 2.5, 401),
      ...around([1, 0, 2, 30, ...linspace(-20, -2, 10)], [1e-5, 1e-3, 1e-2]),
      40,
      1e4,
    ],
    tol64: 2e-8,
    // Measured 2.1e-6 (ζ) and 2.8e-6 (η), near x = −19 and −16: Γ's exponent.
    tol32: 4e-6,
  })),
  {
    name: 'erf',
    grid: [...linspace(-6, 6, 1201), ...signed([1e-30, 1e-8, 1e-4, 0.4999, 0.5, 0.5001, 10, 100])],
    // e^(−x²) erfcx(x), erfcx the real Faddeeva kernel (ticket 1131).
    // Measured 2.4e-11 and 2.1e-7.
    tol64: 1e-9,
    tol32: 3e-7,
  },
  {
    name: 'erfc',
    grid: [...linspace(-6, 10, 1601), ...signed([1e-30, 1e-8, 1e-4, 20, 100])],
    // Measured 1.4e-10 and 2.3e-7.
    tol64: 1e-9,
    tol32: 3e-7,
  },
];

for (const c of GAMMA_FAMILY) check(c);

// ── Ticket 0281: Bessel functions ───────────────────────────────────

/** The decay of J and Y: min(1, √(2 / (π|x|))). */
const envelope = (x: number): number => Math.min(1, Math.sqrt(2 / (PI * Math.abs(x))));
/** Zeros of J0, J1, Y0, Y1 below 12, where relative error means nothing. */
const besselZeros = [
  2.404825557695773, 5.520078110286311, 8.653727912911013, 11.79153443901428, 3.831705970207512,
  7.015586669815619, 10.17346813506272, 0.8935769662791675, 3.957678419314858, 7.086051060301773,
  2.197141326031017, 5.429681040794135, 8.596005868331169,
];
const besselJGrid = [
  ...linspace(-50, 50, 4001),
  ...signed(around([8], [1e-6, 1e-3])),
  ...signed(around(besselZeros, [1e-4])),
  ...signed([1e-30, 1e-8, 1e-4, 100, 1e3, 1e4, 1e5]),
];
const besselYGrid = [
  ...linspace(0, 50, 2001),
  ...around([8], [1e-6, 1e-3]),
  ...around(besselZeros, [1e-4]),
  1e-30,
  1e-8,
  1e-4,
  100,
  1e3,
  1e4,
  1e5,
];

// Error relative to the envelope; for Y also to |Y|, which blows up
// near 0. 8e-7 of the envelope is ~1.5e-7 absolute at x ≈ 8, two or
// three f32 ulp of the O(1) terms summed there (the cos argument, and
// Y's (2/π) ln(x) J(x)).
const BESSEL: Case[] = [
  { name: 'besselj0', grid: besselJGrid, scale: ([x]) => envelope(x), tol64: 1e-8, tol32: 8e-7 },
  { name: 'besselj1', grid: besselJGrid, scale: ([x]) => envelope(x), tol64: 1e-8, tol32: 8e-7 },
  {
    name: 'bessely0',
    grid: besselYGrid,
    scale: ([x], r) => Math.max(envelope(x), Math.abs(r)),
    tol64: 1e-8,
    tol32: 8e-7,
  },
  {
    name: 'bessely1',
    grid: besselYGrid,
    scale: ([x], r) => Math.max(envelope(x), Math.abs(r)),
    tol64: 1e-8,
    tol32: 8e-7,
  },
];

for (const c of BESSEL) check(c);

test('Bessel emits: symmetry and the origin', t => {
  const at = (name: string, x: number): number => wgslFunction(name, 1, f32)(x);
  t.equal(at('besselj0', 0), 1, 'J0(0) = 1');
  t.equal(at('besselj1', 0), 0, 'J1(0) = 0');
  t.equal(at('besselj0', -3.5), at('besselj0', 3.5), 'J0 is even');
  t.equal(at('besselj1', -12.5), -at('besselj1', 12.5), 'J1 is odd');
  t.equal(at('bessely0', 0), -Infinity, 'Y0(0) = -inf');
  t.equal(at('bessely1', 0), -Infinity, 'Y1(0) = -inf');
  t.end();
});

// ── Ticket 0290: builtin-real's exp, sinh, cosh, tanh helpers ───────

/** Up to exp's overflow (88.72) and underflow (−87.34), and near 0. */
const expGrid = [...linspace(-87, 88.7, 3515), ...signed([1e-30, 1e-8, 1e-4, 0.01])];
const hyperbolicGrid = signed([
  ...linspace(0, 88, 1761),
  1e-30,
  1e-8,
  1e-4,
  0.999,
  1.001,
  9.49,
  9.51,
]);

const BUILTIN_REAL: Case[] = [
  // f64: the degree-9 polynomial's truncation, 7e-12.
  { name: 'exp', grid: expGrid, tol64: 1e-10, tol32: 2e-7, builtinReal: true },
  { name: 'sinh', grid: hyperbolicGrid, tol64: 1e-10, tol32: 2e-7, builtinReal: true },
  { name: 'cosh', grid: hyperbolicGrid, tol64: 1e-10, tol32: 2e-7, builtinReal: true },
  // f64: the ±1 cutoff at 9.5 (1 − tanh(9.5) = 1.1e-8).
  { name: 'tanh', grid: hyperbolicGrid, tol64: 2e-8, tol32: 2e-7, builtinReal: true },
];

// pow (ticket 0304): [−50, 50]², plus integer exponents on negative
// bases (Math.pow is finite there, the WGSL built-in is undefined) and
// bases near 0 and 1. f64: the atanh series' truncation times |y ln x|.
const powBases = [
  ...linspace(-50, 50, 121),
  ...signed([1e-30, 1e-8, 1e-3, 0.3356, 0.999, 1.001, 1e5]),
];
const powExponents = [
  ...linspace(-50, 50, 121),
  ...signed([0.5, 1, 2, 3, 7, 31, 50, 51, 127, 1e-3]),
];
const powPoints = powBases.flatMap(x => powExponents.map(y => [x, y]));
// cbrt (ticket 0304): the general grid and the whole f32 range.
const cbrtGrid = [...general, ...signed([1e-37, 1e-25, 0.125, 7.99, 8, 8.01, 1e20, 3e38])];

BUILTIN_REAL.push(
  { name: 'pow', arity: 2, points: powPoints, tol64: 5e-9, tol32: 2e-7, builtinReal: true },
  { name: 'cbrt', grid: cbrtGrid, tol64: 1e-14, tol32: 1e-7, builtinReal: true }
);

for (const c of BUILTIN_REAL) check(c);

test('builtin-real helpers: limits', t => {
  const at = (name: string, x: number): number => wgslFunction(name, 1, f32, realOps)(x);
  t.equal(at('exp', 0), 1, 'exp(0) = 1');
  t.equal(at('exp', -100), 0, 'exp(-100) flushes to 0');
  t.equal(at('exp', 100), Infinity, 'exp(100) overflows');
  t.equal(at('tanh', 50), 1, 'tanh(50) = 1 (not inf / inf)');
  t.equal(at('tanh', -50), -1, 'tanh(-50) = -1');
  t.equal(at('sinh', 1e-8), f32(1e-8), 'sinh(1e-8) = 1e-8 (no cancellation)');
  t.equal(at('cosh', 0), 1, 'cosh(0) = 1');
  const pow = (x: number, y: number): number => wgslFunction('pow', 2, f32, realOps)(x, y);
  t.ok(pow(-0.3356, 50) > 0, 'pow(−0.3356, 50) is finite and positive (Metal: NaN)');
  t.equal(pow(-2, 3), -8, 'pow(−2, 3) = −8');
  t.equal(pow(-2, -2), 0.25, 'pow(−2, −2) = 1/4');
  t.ok(Number.isNaN(pow(-2, 0.5)), 'pow(−2, 0.5) is NaN');
  t.equal(pow(0, 2), 0, 'pow(0, 2) = 0');
  t.equal(pow(0, -1), Infinity, 'pow(0, −1) = ∞');
  t.equal(pow(-3, 0), 1, 'pow(−3, 0) = 1');
  t.equal(pow(1, 1e30), 1, 'pow(1, 1e30) = 1');
  t.equal(pow(10, 50), Infinity, 'pow(10, 50) overflows');
  t.equal(pow(10, -50), 0, 'pow(10, −50) flushes to 0');
  t.equal(pow(Infinity, 2), Infinity, 'pow(∞, 2) = ∞');
  t.equal(pow(-Infinity, 3), -Infinity, 'pow(−∞, 3) = −∞');
  const cbrt = (x: number): number => wgslFunction('cbrt', 1, f32, realOps)(x);
  t.equal(cbrt(0), 0, 'cbrt(0) = 0');
  t.equal(cbrt(-8), -2, 'cbrt(−8) = −2');
  t.equal(cbrt(Infinity), Infinity, 'cbrt(∞) = ∞');
  t.end();
});

test('every function with a real wgsl signature is checked here', t => {
  // Complex signatures (gamma, riemannZeta) are checked in complex.test.ts,
  // Jacobi sn, cn, dn (real and complex) in jacobi.test.ts.
  const checked = new Set([...ELEMENTARY, ...GAMMA_FAMILY, ...BESSEL].map(c => c.name));
  // The real Fresnel kernel: src/numerics/faddeeva.test.ts (ticket 1100);
  // erfi and Dawson's F there too, and their emits in complex-erf.test.ts (1130).
  for (const n of ['fresnelc', 'fresnels', 'erfi', 'dawson']) checked.add(n);
  // Real trigamma is checked in gamma-family.test.ts (ticket 1099).
  checked.add('trigamma');
  // Jacobi sn, cn, dn: test/jacobi.test.ts (ticket 1102).
  for (const name of ['sn', 'cn', 'dn']) checked.add(name);
  // Lambert W, real and complex, in lambertw-wgsl.test.ts (ticket 1104).
  for (const name of ['lambertW', 'lambertWm1']) checked.add(name);
  // The integer-order Bessel family (ticket 1101), Legendre (1111) and the
  // spherical family (1105): numerics/bessel.test.ts, legendre.test.ts, spherical-bessel.test.ts.
  for (const name of [
    'besselj',
    'bessely',
    'besseli',
    'besselk',
    'legendrep',
    'sphericalbesselj',
    'sphericalbessely',
    'sphericalbesseli',
    'sphericalbesselk',
  ])
    checked.add(name);
  // The zeros of the Airy functions (ticket 1217): numerics/zeros.test.ts.
  for (const name of ['airyaizero', 'airyaiprimezero', 'airybizero', 'airybiprimezero'])
    checked.add(name);
  const gpu = ops
    .filter(o => o.signatures.some(s => s.targets.wgsl && s.argTypes.every(a => a === 'real')))
    .map(o => o.name)
    .filter(n => !checked.has(n))
    // The Airy functions are checked in airy.test.ts (ticket 1103).
    .filter(n => !AIRY_NAMES.includes(n));
  t.deepEqual(gpu, [], 'no unchecked wgsl emit');
  t.end();
});
