/**
 * The device accuracy check (ticket 0290): every `wgsl` emit the docs
 * libraries register, run in a compute shader on the GPU at hand and
 * compared with its `js-runtime` implementation.
 *
 * Shader emits are tested in Node against an f32 model whose built-ins
 * are correctly rounded (`packages/mathlib-extended/test/shaders.test.ts`,
 * `complex.test.ts`). A device only promises WGSL's bounds (`sin` to
 * 2^-11 absolute on [−π, π], `exp` to 3 + 2|x| ulp, …) and may compile
 * with fast math, so it can be worse than the model. This check
 * measures by how much. It needs WebGPU, so it runs in a browser (the
 * `/gpu-check` page, `pages/gpu-check.ts`), not in CI; results are
 * recorded in `docs/gpu-accuracy.md`.
 *
 * This module is the pure part, tested headless: the cases (inputs,
 * error measure, the model's tolerance), the compute shader for each,
 * and the comparison of what the device wrote back.
 */
import type { MultiTargetLibrary } from '@versiera/core';

type Scalar = number;
interface Cx {
  re: number;
  im: number;
}
type Value = Scalar | Cx;

export interface CheckCase {
  /** `name(argTypes)`, e.g. `gamma(complex)`. */
  id: string;
  name: string;
  library: string;
  argTypes: ('real' | 'complex')[];
  returnType: 'real' | 'complex';
  /** Inputs, f32-rounded, one f32 per real and two per complex argument. */
  inputs: Float32Array;
  /** Points in `inputs`. */
  count: number;
  /** The WGSL compute module for this case. */
  shader: string;
  /** The `js-runtime` implementation. */
  evaluate: (...args: unknown[]) => unknown;
  /** Error of `got` against `ref` at `args`; see `ERRORS`. */
  error: ErrorMeasure;
  /** What `error` measures, for the report. */
  measure: string;
  /** The f32 model's tolerance in the same measure, where a test states one. */
  model?: number;
  /** Arguments where WGSL leaves the result undefined. */
  skip?: (args: Value[]) => boolean;
}

export type ErrorMeasure = (args: Value[], ref: Value, got: Value) => number;

export interface CheckResult {
  id: string;
  library: string;
  compared: number;
  /** Max error, in the case's measure. */
  max: number;
  /** The share of the points whose error is over 1e-4: one bad point, or many. */
  over: number;
  /** The smallest |reference| where the device gave no finite value; `null` when it always did. */
  lostFrom: number | null;
  /** The arguments where `max` occurs. */
  at: Value[];
  model?: number;
  /** `max / model`. */
  ratio?: number;
  measure: string;
}

// ── Error measures ──────────────────────────────────────────────────

/** Results this close to f32's largest may round to infinity. */
const F32_MAX = 1e38;
const F32_MIN = 1.1754943508222875e-38;
/**
 * A complex result smaller than this may have a subnormal component,
 * which GPUs flush to zero; above it, that costs < 1.5e-8 of |f|.
 */
const COMPLEX_MIN = 2 ** -100;

const mag = (v: Value): number => (typeof v === 'number' ? Math.abs(v) : Math.hypot(v.re, v.im));
const diff = (a: Value, b: Value): number =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b)
    : Math.hypot(
        (typeof a === 'number' ? a : a.re) - (typeof b === 'number' ? b : b.re),
        (typeof a === 'number' ? 0 : a.im) - (typeof b === 'number' ? 0 : b.im)
      );
const x0 = (args: Value[]): number => (typeof args[0] === 'number' ? args[0] : args[0].re);

/** |got − ref| / |ref|; |got − ref| where ref is 0. */
const relative: ErrorMeasure = (_a, ref, got) => diff(got, ref) / (mag(ref) || 1);
/** |got − ref| / max(|ref|, 1): absolute near zeros, relative elsewhere. */
const mixed: ErrorMeasure = (_a, ref, got) => diff(got, ref) / Math.max(mag(ref), 1);
/** Divided by an envelope of the function, for oscillating ones. */
const envelope =
  (env: (x: number, ref: number) => number): ErrorMeasure =>
  (args, ref, got) =>
    diff(got, ref) / env(x0(args), ref as number);
const BESSEL_ENV = (x: number, r: number): number =>
  Math.max(Math.min(1, Math.sqrt(2 / (Math.PI * Math.abs(x)))), Math.abs(r));

interface Spec {
  error: ErrorMeasure;
  measure: string;
  /** The f32 model's tolerance (the tests' `tol32`). */
  model?: number;
  skip?: (args: Value[]) => boolean;
  /** Points tested besides the shared grid, in `inputsFor`'s layout. */
  extra?: () => number[][];
}

const REL = 'relative';
const MIXED = '|Δ| / max(|f|, 1)';

/**
 * Per-function error measures and model tolerances, as the shader tests
 * state them. Not listed: relative error, and for a built-in the model
 * is one f32 rounding (`BUILTIN_MODEL`).
 */
const SPECS: Record<string, Spec> = {
  // builtin-real: built-ins whose zeros make relative error meaningless.
  'sin(real)': { error: mixed, measure: MIXED, model: 2 ** -24 },
  'cos(real)': { error: mixed, measure: MIXED, model: 2 ** -24 },
  'tan(real)': { error: mixed, measure: MIXED, model: 2 ** -23 },
  // Near a multiple of y, x / y rounds to either side and the result
  // wraps by |y|: that is the same function, not an error.
  'mod(real, real)': {
    error: (args, ref, got) => {
      const y = Math.abs(args[1] as number);
      const d = diff(got, ref);
      return Math.min(d, Math.abs(d - y)) / Math.max(mag(ref), y);
    },
    measure: '|Δ mod y| / max(|f|, |y|)',
    model: 2 ** -22,
  },
  // builtin-real's helpers (ticket 0304): the extended library's test/shaders.test.ts.
  'pow(real, real)': { error: relative, measure: REL, model: 2e-7 },
  'cbrt(real)': { error: relative, measure: REL, model: 1e-7 },
  // Ticket 1151: moved from the extended library, the same log1p forms and tolerance.
  'asinh(real)': { error: relative, measure: REL, model: 3e-7 },
  'acosh(real)': { error: relative, measure: REL, model: 3e-7 },
  'atanh(real)': { error: relative, measure: REL, model: 3e-7 },
  // builtin-complex (ticket 0305): mathlib-extended's test/builtin-complex.test.ts.
  'exp(complex)': { error: relative, measure: REL, model: 3e-7 },
  'log(complex)': { error: relative, measure: REL, model: 2e-7 },
  'sqrt(complex)': { error: relative, measure: REL, model: 2e-7 },
  // exp(w·log z): the f32 rounding of w·log z moves it by |w·log z| ulp.
  'pow(complex, complex)': {
    error: (args, ref, got) => {
      const [z, w] = args as Cx[];
      const lr = Math.log(Math.hypot(z.re, z.im));
      const li = Math.atan2(z.im, z.re);
      const e = Math.hypot(w.re * lr - w.im * li, w.re * li + w.im * lr);
      return diff(got, ref) / mag(ref) / (1 + e);
    },
    measure: 'relative / (1 + |w·log z|)',
    model: 3e-7,
  },
  'sin(complex)': { error: relative, measure: REL, model: 3e-7 },
  'cos(complex)': { error: relative, measure: REL, model: 3e-7 },
  'tan(complex)': { error: relative, measure: REL, model: 3e-7 },
  'sinh(complex)': { error: relative, measure: REL, model: 3e-7 },
  'cosh(complex)': { error: relative, measure: REL, model: 3e-7 },
  'tanh(complex)': { error: relative, measure: REL, model: 3e-7 },
  // ticket 1098: Kahan's forms, test/builtin-complex.test.ts.
  'asin(complex)': { error: relative, measure: REL, model: 2e-7 },
  'acos(complex)': { error: relative, measure: REL, model: 2e-7 },
  'atan(complex)': { error: relative, measure: REL, model: 2e-7 },
  'asinh(complex)': { error: relative, measure: REL, model: 2e-7 },
  'acosh(complex)': { error: relative, measure: REL, model: 2e-7 },
  'atanh(complex)': { error: relative, measure: REL, model: 2e-7 },
  'abs(complex)': { error: relative, measure: REL, model: 2e-7 },
  // atan2(0, 0) is undefined in WGSL.
  'arg(complex)': { error: relative, measure: REL, model: 2e-7, skip: ([z]) => mag(z) === 0 },
  'multiply(complex, complex)': { error: relative, measure: REL, model: 2e-7 },
  // Scaled before squaring (ticket 0309): |b| from 1e-30 to 1e30.
  'divide(complex, complex)': { error: relative, measure: REL, model: 3e-7, extra: widePairs },
  'inv(complex)': { error: relative, measure: REL, model: 2e-7, extra: wide },
  // builtin-real's reciprocals (2799): mathlib-extended's test/shaders.test.ts.
  // Their zeros are at infinity or not on the grid.
  ...Object.fromEntries(
    [
      'sec',
      'csc',
      'cot',
      'sech',
      'csch',
      'coth',
      'asec',
      'acsc',
      'acot',
      'asech',
      'acsch',
      'acoth',
    ].map(name => [`${name}(real)`, { error: relative, measure: REL, model: 3e-7 }])
  ),
  'sinc(real)': {
    error: envelope(x => Math.min(1, 1 / (Math.PI * Math.abs(x)))),
    measure: 'envelope min(1, 1/π|x|)',
    model: 4e-7,
  },
  // Their complex signatures: mathlib-extended's test/builtin-complex.test.ts.
  ...Object.fromEntries(
    [
      'sec',
      'csc',
      'cot',
      'sech',
      'csch',
      'coth',
      'asec',
      'acsc',
      'acot',
      'asech',
      'acsch',
      'acoth',
      'sinc',
    ].map(name => [`${name}(complex)`, { error: relative, measure: REL, model: 5e-7 }])
  ),
  // extended (0279–0281, 0289): test/shaders.test.ts.
  'gamma(real)': { error: relative, measure: REL, model: 1e-6 },
  // 1191: an exponent of size |x| ln |x| on the left.
  ...Object.fromEntries(
    ['riemannZeta(real)', 'dirichletEta(real)'].map(id => [
      id,
      {
        error: (args: Value[], ref: Value, got: Value) =>
          relative(args, ref, got) / (1 + Math.abs(x0(args)) / 20),
        measure: 'relative / (1 + |x|/20)',
        model: 4e-6,
      },
    ])
  ),
  'digamma(real)': {
    error: (args, ref, got) =>
      diff(got, ref) / (x0(args) < 0 ? Math.max(mag(ref), 1) : mag(ref) || 1),
    measure: 'relative; max(|ψ|, 1) for x < 0',
    model: 1e-6,
  },
  'erf(real)': { error: relative, measure: REL, model: 4e-7 },
  'erfc(real)': { error: relative, measure: REL, model: 4e-7 },
  // ticket 1130: the real kernels, src/numerics/faddeeva.test.ts in
  // mathlib-extended. erfi(x)'s condition is 2x².
  'erfi(real)': {
    error: (args, ref, got) => diff(got, ref) / mag(ref) / (1 + x0(args) ** 2 / 16),
    measure: 'relative / (1 + x²/16)',
    model: 1e-6,
  },
  'dawson(real)': { error: relative, measure: REL, model: 8e-7 },
  'beta(real, real)': { error: relative, measure: REL, model: 1.5e-5 },
  'besselj0(real)': { error: envelope(BESSEL_ENV), measure: 'envelope', model: 8e-7 },
  'besselj1(real)': { error: envelope(BESSEL_ENV), measure: 'envelope', model: 8e-7 },
  'bessely0(real)': { error: envelope(BESSEL_ENV), measure: 'envelope', model: 8e-7 },
  'bessely1(real)': { error: envelope(BESSEL_ENV), measure: 'envelope', model: 8e-7 },
  // Left of 0 the Airy functions oscillate with this amplitude (ticket
  // 2644): their error beside a zero is measured against it.
  ...Object.fromEntries(
    (
      [
        ['airyai', -1 / 4],
        ['airybi', -1 / 4],
        ['airyaiprime', 1 / 4],
        ['airybiprime', 1 / 4],
      ] as const
    ).map(([name, power]) => [
      `${name}(real)`,
      {
        error: envelope((x, ref) =>
          x < -1 ? Math.max(Math.abs(x) ** power / Math.sqrt(Math.PI), Math.abs(ref)) : mag(ref)
        ),
        measure: 'envelope',
      },
    ])
  ),
  // extended complex (0297): test/complex.test.ts.
  'riemannZeta(complex)': {
    error: (args, ref, got) => diff(got, ref) / Math.max(mag(ref), 1) / (1 + mag(args[0])),
    measure: '|Δ| / max(|ζ|, 1) / (1 + |s|)',
    model: 2e-6,
  },
  'gamma(complex)': {
    error: (args, ref, got) => diff(got, ref) / mag(ref) / (1 + mag(args[0])),
    measure: 'relative / (1 + |s|)',
    model: 1.5e-6,
  },
  // extended Jacobi (1102): test/jacobi.test.ts. The reduction by the
  // period carries the rounding of the argument, scaled by √(1 + |m|)
  // for the real ones (A&S 16.10–16.11). Beside a pole (|f| ≥ 1e3) the
  // relative error grows with |f|: not measured.
  ...Object.fromEntries(
    ['sn', 'cn', 'dn'].flatMap(name => [
      [
        `${name}(real, real)`,
        {
          error: ((args, ref, got) =>
            diff(got, ref) /
            Math.max(mag(ref), 1) /
            (1 + mag(args[0]) * Math.sqrt(1 + mag(args[1])))) as ErrorMeasure,
          measure: '|Δ| / max(|f|, 1) / (1 + |u|√(1 + |m|))',
          model: 6e-7,
        },
      ],
      [
        `${name}(complex, real)`,
        {
          error: ((args, ref, got) =>
            mag(ref) >= 1e3
              ? 0
              : diff(got, ref) / Math.max(mag(ref), 1) / (1 + mag(args[0]))) as ErrorMeasure,
          measure: '|Δ| / max(|f|, 1) / (1 + |z|), |f| < 1e3',
          model: 6e-6,
        },
      ],
    ])
  ),
  // Lambert W (1104): test/lambertw-wgsl.test.ts in mathlib-extended.
  'lambertW(real)': { error: relative, measure: REL, model: 1e-6 },
  'lambertWm1(real)': { error: relative, measure: REL, model: 1e-6 },
  'lambertW(complex)': { error: relative, measure: REL, model: 1e-6 },
  'lambertWm1(complex)': { error: relative, measure: REL, model: 1e-6 },
};

/** One f32 rounding: a correctly rounded built-in. */
const BUILTIN_MODEL = 2 ** -24;

function specFor(id: string, library: string): Spec {
  const spec = SPECS[id];
  if (spec) return spec;
  if (library === 'builtin-real') return { error: relative, measure: REL, model: BUILTIN_MODEL };
  return { error: relative, measure: REL };
}

// ── Inputs ──────────────────────────────────────────────────────────

/** The real grid: 20 000 points on [−50, 50] (ticket 0281), and ±1e-k. */
function realGrid(): number[] {
  const out: number[] = [];
  for (let i = 0; i < 20000; i++) out.push(-50 + (100 * i) / 19999);
  for (let k = 1; k <= 30; k++) out.push(10 ** -k, -(10 ** -k));
  return out;
}

/** 150 × 150 on [−50, 50]². */
function realGrid2(): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < 150; i++) {
    for (let j = 0; j < 150; j++) out.push([-50 + (100 * i) / 149, -50 + (100 * j) / 149]);
  }
  return out;
}

/**
 * 28 × 28 × 28 on [−50, 50]³ (clamp, ticket 0640): every order of x, lo
 * and hi, lo > hi included.
 */
function realGrid3(): number[][] {
  const out: number[][] = [];
  const at = (i: number): number => -50 + (100 * i) / 27;
  for (let i = 0; i < 28; i++) {
    for (let j = 0; j < 28; j++) {
      for (let k = 0; k < 28; k++) out.push([at(i), at(j), at(k)]);
    }
  }
  return out;
}

/**
 * Re s on [−10, 10], Im s on [−50, 50] (ticket 0297): 101 × 201, and
 * the imaginary axis again with Re s = −0, where Metal's `atan2(y, −0)`
 * is −π/2 for y > 0 (ticket 0305).
 */
function complexGrid(): number[][] {
  const out: number[][] = [];
  for (let i = 0; i <= 100; i++) {
    for (let j = 0; j <= 200; j++) out.push([-10 + i * 0.2, -50 + j * 0.5]);
  }
  for (let j = 0; j <= 200; j++) out.push([-0, -50 + j * 0.5]);
  return out;
}

/** 20 000 deterministic pseudo-random pairs of complex numbers in [−10, 10]⁴. */
function complexGrid2(): number[][] {
  let seed = 12345;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return (seed / 2 ** 31) * 20 - 10;
  };
  return Array.from({ length: 20000 }, () => [next(), next(), next(), next()]);
}

/**
 * 20 000 deterministic pseudo-random (z, m), z in [−10, 10]² and m in
 * [0, 1] (Jacobi's sn, cn, dn of a complex argument, ticket 1102).
 */
function complexRealGrid(): number[][] {
  let seed = 12345;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  return Array.from({ length: 20000 }, () => [next() * 20 - 10, next() * 20 - 10, next()]);
}

/**
 * 20 000 deterministic pseudo-random (n, z), n a whole order from 0 to 5
 * and z in [−10, 10]² (the Bessel functions, ticket 2644).
 */
function orderComplexGrid(): number[][] {
  let seed = 12345;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  return Array.from({ length: 20000 }, () => [
    Math.floor(next() * 6),
    next() * 20 - 10,
    next() * 20 - 10,
  ]);
}

/** Every power of ten from 1e-30 to 1e30 at eight angles (ticket 0309). */
const ANGLES = [0, 0.3, 1, Math.PI / 2, 2, Math.PI, -2.5, -Math.PI / 2];
function wide(): number[][] {
  const out: number[][] = [];
  for (let k = -30; k <= 30; k++) {
    for (const t of ANGLES) out.push([10 ** k * Math.cos(t), 10 ** k * Math.sin(t)]);
  }
  return out;
}

/** `wide()` as divisors, with dividends from 1e-30 to 1e30. */
function widePairs(): number[][] {
  const out: number[][] = [];
  for (let k = -30; k <= 30; k++) {
    for (const j of [-30, -15, -3, 0, 3, 15, 30]) {
      ANGLES.forEach((t, n) => {
        const u = ANGLES[(n + 3) % 8];
        out.push([
          10 ** j * Math.cos(u),
          10 ** j * Math.sin(u),
          10 ** k * Math.cos(t),
          10 ** k * Math.sin(t),
        ]);
      });
    }
  }
  return out;
}

function inputsFor(argTypes: string[]): number[][] {
  const key = argTypes.join(',');
  if (key === 'real') return realGrid().map(x => [x]);
  if (key === 'real,real') return realGrid2();
  if (key === 'real,real,real') return realGrid3();
  if (key === 'complex') return complexGrid();
  if (key === 'complex,real') return complexRealGrid();
  if (key === 'real,complex') return orderComplexGrid();
  if (key === 'complex,complex') return complexGrid2();
  throw new Error(`no grid for (${key})`);
}

// ── Shaders ─────────────────────────────────────────────────────────

/**
 * The compute module for one signature: its helpers, then `main`, which
 * reads point `i`'s arguments from `ins`, calls the emit and writes the
 * result (one f32, or two for a complex value) to `outs`.
 */
export function buildShader(
  argTypes: ('real' | 'complex')[],
  returnType: 'real' | 'complex',
  code: (...args: string[]) => string,
  helpers: Record<string, string>
): string {
  const stride = argTypes.reduce((n, t) => n + (t === 'complex' ? 2 : 1), 0);
  const lets: string[] = [];
  let offset = 0;
  argTypes.forEach((t, k) => {
    if (t === 'complex') {
      lets.push(
        `  let a${k} = vec2<f32>(ins[i * ${stride}u + ${offset}u], ins[i * ${stride}u + ${offset + 1}u]);`
      );
      offset += 2;
    } else {
      lets.push(`  let a${k} = ins[i * ${stride}u + ${offset}u];`);
      offset += 1;
    }
  });
  const expr = code(...argTypes.map((_t, k) => `a${k}`));
  const store =
    returnType === 'complex'
      ? [`  let r = ${expr};`, '  outs[2u * i] = r.x;', '  outs[2u * i + 1u] = r.y;']
      : [`  outs[i] = ${expr};`];
  return [
    ...Object.values(helpers),
    '@group(0) @binding(0) var<storage, read> ins: array<f32>;',
    '@group(0) @binding(1) var<storage, read_write> outs: array<f32>;',
    '@compute @workgroup_size(64)',
    'fn main(@builtin(global_invocation_id) id: vec3<u32>) {',
    '  let i = id.x;',
    `  if (i >= arrayLength(&ins) / ${stride}u) { return; }`,
    ...lets,
    ...store,
    '}',
    '',
  ].join('\n');
}

/**
 * One case per `wgsl` signature of `libraries` whose arguments and
 * result are real or complex: one or two of them, or three reals.
 */
export function buildCases(libraries: readonly MultiTargetLibrary[]): CheckCase[] {
  const cases: CheckCase[] = [];
  for (const lib of libraries) {
    for (const op of lib.operations) {
      for (const sig of op.signatures) {
        const wgsl = sig.targets.wgsl;
        const js = sig.targets['js-runtime'];
        if (!wgsl || !('codegen' in wgsl) || !js || !('evaluate' in js)) continue;
        const argTypes = sig.argTypes as ('real' | 'complex')[];
        if (argTypes.length < 1 || argTypes.length > 3) continue;
        if (argTypes.length === 3 && argTypes.some(t => t !== 'real')) continue;
        if (!argTypes.every(t => t === 'real' || t === 'complex')) continue;
        if (sig.returnType !== 'real' && sig.returnType !== 'complex') continue;
        const id = `${op.name}(${argTypes.join(', ')})`;
        const spec = specFor(id, lib.name);
        const points = [...inputsFor(argTypes), ...(spec.extra?.() ?? [])];
        const inputs = new Float32Array(points.flat());
        const code = (...args: string[]): string => {
          const out = wgsl.codegen(...args);
          return typeof out === 'string' ? out : out.code;
        };
        cases.push({
          id,
          name: op.name,
          library: lib.name,
          argTypes,
          returnType: sig.returnType,
          inputs,
          count: points.length,
          shader: buildShader(argTypes, sig.returnType, code, wgsl.helpers ?? {}),
          evaluate: js.evaluate,
          error: spec.error,
          measure: spec.measure,
          model: spec.model,
          skip: spec.skip,
        });
      }
    }
  }
  return cases;
}

// ── Comparison ──────────────────────────────────────────────────────

/** Point `i`'s arguments, as the shader read them. */
function argsAt(c: CheckCase, i: number): Value[] {
  const stride = c.argTypes.reduce((n, t) => n + (t === 'complex' ? 2 : 1), 0);
  let o = i * stride;
  return c.argTypes.map(t => {
    if (t === 'real') return c.inputs[o++];
    const v = { re: c.inputs[o], im: c.inputs[o + 1] };
    o += 2;
    return v;
  });
}

function asValue(v: unknown, complex: boolean): Value | undefined {
  if (typeof v === 'number') return complex ? { re: v, im: 0 } : v;
  if (typeof v === 'object' && v !== null && 're' in v && 'im' in v) return v as Cx;
  return undefined;
}

function finite(v: Value): boolean {
  return typeof v === 'number'
    ? Number.isFinite(v)
    : Number.isFinite(v.re) && Number.isFinite(v.im);
}

/**
 * Compare what the device wrote (`outputs`: one f32 per point, two for
 * a complex result) with the JS at the same f32 inputs. Points whose
 * reference is not finite or outside f32's normal range (out of domain,
 * poles, overflow, underflow; above 1e38, which may round to infinity;
 * complex results below `COMPLEX_MIN`) are skipped: WGSL leaves those values indeterminate.
 */
export function compare(c: CheckCase, outputs: Float32Array): CheckResult {
  const complex = c.returnType === 'complex';
  let max = 0;
  let at: Value[] = [];
  let compared = 0;
  let over = 0;
  let lostFrom: number | null = null;
  for (let i = 0; i < c.count; i++) {
    const args = argsAt(c, i);
    if (c.skip?.(args)) continue;
    const ref = asValue(c.evaluate(...args), complex);
    if (ref === undefined || !finite(ref)) continue;
    const m = mag(ref);
    if (m > F32_MAX || (m !== 0 && m < (complex ? COMPLEX_MIN : F32_MIN))) continue;
    const got: Value = complex ? { re: outputs[2 * i], im: outputs[2 * i + 1] } : outputs[i];
    const e = c.error(args, ref, got);
    compared++;
    if (!(e <= 1e-4)) over++;
    if (!finite(got)) lostFrom = Math.min(lostFrom ?? Infinity, m);
    // NaN counts as the worst.
    if (!(e <= max)) {
      max = Number.isNaN(e) ? Infinity : e;
      at = args;
    }
  }
  return {
    id: c.id,
    library: c.library,
    compared,
    max,
    over: compared > 0 ? over / compared : 0,
    lostFrom,
    at,
    model: c.model,
    ratio: c.model ? max / c.model : undefined,
    measure: c.measure,
  };
}

/** A result as one Markdown table row (for `docs/gpu-accuracy.md`); nothing compared is not an error of 0. */
export function resultRow(r: CheckResult): string {
  const fmt = (v: number | undefined): string =>
    v === undefined ? '—' : v === Infinity ? '∞' : v === 0 ? '0' : v.toExponential(1);
  const at = r.at
    .map(v =>
      typeof v === 'number' ? String(v) : `${v.re}${v.im < 0 ? '−' : '+'}${Math.abs(v.im)}i`
    )
    .join(', ');
  return `| \`${r.id}\` | ${r.library} | ${r.compared === 0 ? 'not compared' : fmt(r.max)} | ${fmt(r.model)} | ${r.ratio === undefined ? '—' : r.ratio.toFixed(1)} | ${at} |`;
}
