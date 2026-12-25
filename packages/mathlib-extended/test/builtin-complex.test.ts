/**
 * The f32 model of builtin-complex's WGSL emits (ticket 0305).
 *
 * Each complex signature's `wgsl` emit, helpers included (builtin-real's
 * `real_exp`, `real_sinh`, `real_cosh` among them), runs through
 * `wgsl-eval.ts` and is compared with the signature's `js-runtime`
 * implementation at the same f32-rounded input, as `shaders.test.ts`
 * does for the real functions. Two runs: f64 (the formulas) and f32
 * (every operation rounded, built-ins correctly rounded).
 *
 * The grids are the device check's (`packages/docs/src/gpu-check.ts`):
 * one argument on Re [−10, 10] × Im [−50, 50], two on pseudo-random
 * pairs in [−10, 10]⁴. References that are not finite, over 1e38 or
 * under 2^-100 (a device flushes subnormal components) are skipped.
 *
 * The measure is relative, |Δ| / |f|, except `pow`: its result is
 * exp(w·log z), and the f32 rounding of the exponent w·log z alone moves
 * it by |w·log z| × 6e-8, so its error is divided by 1 + |w·log z|. The
 * tolerances (`tol32`) are the models `gpu-check.ts` compares a device
 * with.
 */

import test from 'tape';
import { createComplexLibrary, createMath, type MultiTargetOperation } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parseWgsl } from './wgsl-eval.js';

interface C {
  re: number;
  im: number;
}
type Arg = 'real' | 'complex';

const ops: MultiTargetOperation[] = createComplexLibrary().operations;

function signature(name: string, argTypes: Arg[]) {
  const sig = ops
    .find(o => o.name === name)
    ?.signatures.find(s => s.argTypes.join() === argTypes.join());
  if (!sig) throw new Error(`builtin-complex registers no ${name}(${argTypes.join(', ')})`);
  return sig;
}

/** The emit as `fn __f(a0, …) -> vec2<f32>`; a real result is its real part. */
function wgslSource(name: string, argTypes: Arg[]): string {
  const sig = signature(name, argTypes);
  const impl = sig.targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const params = argTypes.map((_t, i) => `a${i}`);
  const out = impl.codegen(...params);
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const decl = argTypes.map((t, i) => `a${i}: ${t === 'complex' ? 'vec2<f32>' : 'f32'}`);
  const body = sig.returnType === 'complex' ? code : `vec2<f32>(${code}, 0.0)`;
  return `${helpers.join('\n\n')}\nfn __f(${decl.join(', ')}) -> vec2<f32> { return ${body}; }\n`;
}

function wgsl(name: string, argTypes: Arg[], round: (x: number) => number): (...a: C[]) => C {
  const mod = parseWgsl(wgslSource(name, argTypes), round);
  return (...args) => {
    const [re, im] = mod.call2('__f', ...args.map(a => [a.re, a.im] as [number, number]));
    return { re, im };
  };
}

function reference(name: string, argTypes: Arg[]): (...a: C[]) => C {
  const impl = signature(name, argTypes).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return (...args) => {
    const v = (impl.evaluate as (...a: unknown[]) => unknown)(...args);
    return typeof v === 'number' ? { re: v, im: 0 } : (v as C);
  };
}

const f32 = Math.fround;
const identity = (x: number): number => x;
const mag = (z: C): number => Math.hypot(z.re, z.im);
const dist = (a: C, b: C): number => Math.hypot(a.re - b.re, a.im - b.im);
const show = (z: C): string => `${z.re}${z.im < 0 ? '−' : '+'}${Math.abs(z.im)}i`;

/** Re [−10, 10] by 0.2 × Im [−50, 50] by 0.5, as the device check. */
const GRID: C[] = [];
for (let i = 0; i <= 100; i++) {
  for (let j = 0; j <= 200; j++) GRID.push({ re: -10 + i * 0.2, im: -50 + j * 0.5 });
}
// Near 0, on the axes and near the cut.
for (const r of [1e-30, 1e-8, 1e-3, 0.5, 1]) {
  for (const [a, b] of [
    [r, 0],
    [-r, 0],
    [0, r],
    [0, -r],
    [r, r],
    [-r, 1e-7],
    [-r, -1e-7],
  ]) {
    GRID.push({ re: a, im: b });
  }
}

/** 20 000 deterministic pseudo-random pairs in [−10, 10]⁴, as the device check. */
const PAIRS: [C, C][] = (() => {
  let seed = 12345;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return (seed / 2 ** 31) * 20 - 10;
  };
  return Array.from({ length: 20000 }, () => [
    { re: next(), im: next() },
    { re: next(), im: next() },
  ]);
})();

interface Case {
  name: string;
  argTypes: Arg[];
  /** Max error, f64 run. */
  tol64: number;
  /** Max error, f32 run: the model a device is compared with. */
  tol32: number;
  /** Divides |Δ| / |f|; default 1. */
  scale?: (args: C[]) => number;
  /** Arguments outside the emit's stated range. */
  skip?: (args: C[]) => boolean;
  /** Points tested besides the shared grid. */
  extra?: C[][];
}

const ONE: Arg[] = ['complex'];
const TWO: Arg[] = ['complex', 'complex'];

/** |w·log z| + 1, the size of pow's exponent (see the header). */
const powScale = ([z, w]: C[]): number => {
  const lr = Math.log(mag(z));
  const li = Math.atan2(z.im, z.re);
  return 1 + Math.hypot(w.re * lr - w.im * li, w.re * li + w.im * lr);
};

/**
 * `cinv` and `cdiv` scale by a power of two before squaring (ticket
 * 0309), so they are tested on |b| from 1e-30 to 1e30: every power of
 * ten, at eight angles, and for `divide` with |a| from 1e-30 to 1e30.
 * Results outside f32's range are skipped as everywhere.
 */
const ANGLES = [0, 0.3, 1, Math.PI / 2, 2, Math.PI, -2.5, -Math.PI / 2];
const polar = (r: number, t: number): C => ({ re: r * Math.cos(t), im: r * Math.sin(t) });
const WIDE: C[][] = [];
for (let k = -30; k <= 30; k++) {
  for (const t of ANGLES) WIDE.push([polar(10 ** k, t)]);
}
const WIDE_PAIRS: C[][] = [];
for (let k = -30; k <= 30; k++) {
  for (const j of [-30, -15, -3, 0, 3, 15, 30]) {
    ANGLES.forEach((t, n) =>
      WIDE_PAIRS.push([polar(10 ** j, ANGLES[(n + 3) % 8]), polar(10 ** k, t)])
    );
  }
}

// f64: real_exp's truncation (7e-12) and real_sinh's series (8e-13),
// relative; `abs`, `arg` and arithmetic are exact formulas. tan and tanh
// are ±1 past |x| = 9 in WGSL and 22 in JS: 3e-8 in f64, under an f32
// rounding.
const CASES: Case[] = [
  { name: 'exp', argTypes: ONE, tol64: 2e-11, tol32: 3e-7 },
  { name: 'log', argTypes: ONE, tol64: 1e-15, tol32: 2e-7 },
  { name: 'sqrt', argTypes: ONE, tol64: 1e-15, tol32: 2e-7 },
  { name: 'pow', argTypes: TWO, tol64: 2e-11, tol32: 3e-7, scale: powScale },
  { name: 'sin', argTypes: ONE, tol64: 2e-11, tol32: 3e-7 },
  { name: 'cos', argTypes: ONE, tol64: 2e-11, tol32: 3e-7 },
  { name: 'tan', argTypes: ONE, tol64: 5e-8, tol32: 3e-7 },
  { name: 'sinh', argTypes: ONE, tol64: 2e-11, tol32: 3e-7 },
  { name: 'cosh', argTypes: ONE, tol64: 2e-11, tol32: 3e-7 },
  { name: 'tanh', argTypes: ONE, tol64: 5e-8, tol32: 3e-7 },
  { name: 'abs', argTypes: ONE, tol64: 1e-15, tol32: 2e-7 },
  { name: 'arg', argTypes: ONE, tol64: 1e-15, tol32: 2e-7 },
  { name: 'multiply', argTypes: TWO, tol64: 1e-15, tol32: 2e-7 },
  { name: 'divide', argTypes: TWO, tol64: 1e-15, tol32: 3e-7, extra: WIDE_PAIRS },
  { name: 'inv', argTypes: ONE, tol64: 1e-15, tol32: 2e-7, extra: WIDE },
  // ticket 1098: Kahan's forms, also over |z| from 1e-30 to 1e30. f64:
  // the log1p series in cx_asinh and catanh truncates at 1e-14.
  { name: 'asin', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  { name: 'acos', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  { name: 'atan', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  { name: 'asinh', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  { name: 'acosh', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  { name: 'atanh', argTypes: ONE, tol64: 2e-14, tol32: 2e-7, extra: WIDE },
  // ticket 2799: each through cos, sin, tan, … or an inverse of 1/z.
  { name: 'sec', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'csc', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'cot', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'sech', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'csch', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'coth', argTypes: ONE, tol64: 5e-8, tol32: 5e-7 },
  { name: 'asec', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  { name: 'acsc', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  { name: 'acot', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  { name: 'asech', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  { name: 'acsch', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  { name: 'acoth', argTypes: ONE, tol64: 2e-14, tol32: 5e-7, extra: WIDE },
  {
    name: 'sinc',
    argTypes: ONE,
    tol64: 2e-11,
    tol32: 5e-7,
    // sin(πz) is of size e^|π Im z|, and rounding πz moves the exponent.
    scale: ([z]) => 1 + Math.PI * Math.abs(z.im),
    // sin(πz) overflows f32
    skip: ([z]) => Math.abs(z.im) > 28,
  },
];

interface Measured {
  max: number;
  at: string;
  compared: number;
}

function measure(c: Case, round: (x: number) => number): Measured {
  const got = wgsl(c.name, c.argTypes, round);
  const ref = reference(c.name, c.argTypes);
  const points: C[][] = [
    ...(c.argTypes.length === 1 ? GRID.map(z => [z]) : PAIRS),
    ...(c.extra ?? []),
  ];
  const out: Measured = { max: 0, at: '', compared: 0 };
  for (const raw of points) {
    const args = raw.map(z => ({ re: f32(z.re), im: f32(z.im) }));
    // atan2(0, 0) is undefined in WGSL.
    if (c.name === 'arg' && mag(args[0]) === 0) continue;
    if (c.skip?.(args)) continue;
    const r = ref(...args);
    const m = mag(r);
    if (!Number.isFinite(m) || m > 1e38 || (m !== 0 && m < 2 ** -100)) continue;
    const g = got(...args);
    out.compared++;
    const err = dist(g, r) / (m || 1) / (c.scale ? c.scale(args) : 1);
    if (!(err <= out.max)) {
      out.max = Number.isNaN(err) ? Infinity : err;
      out.at = args.map(show).join(', ');
    }
  }
  return out;
}

for (const c of CASES) {
  test(`builtin-complex ${c.name}(${c.argTypes.join(', ')}): WGSL agrees with JS`, t => {
    for (const [label, round, tol] of [
      ['f64', identity, c.tol64],
      ['f32', f32, c.tol32],
    ] as const) {
      const m = measure(c, round);
      t.ok(m.compared > 1000, `${label}: ${m.compared} points compared`);
      t.ok(
        m.max <= tol,
        `${label}: max error ${m.max.toExponential(2)} ≤ ${tol} (worst at ${m.at})`
      );
    }
    t.end();
  });
}

test('builtin-complex: every complex wgsl signature has an f32 model here', t => {
  const checked = new Set(CASES.map(c => `${c.name}(${c.argTypes.join(', ')})`));
  const trivial = new Set(['add', 'subtract', 'neg', 'conj', 're', 'im']);
  const missing: string[] = [];
  for (const op of ops) {
    for (const s of op.signatures) {
      if (!s.targets.wgsl || !s.argTypes.includes('complex') || trivial.has(op.name)) continue;
      // A predicate (`inpolygon`, ticket 0510) has no f32 error to model, and
      // a variadic one (`polydist`, ticket 0611) no fixed argument grid; their
      // WGSL is checked against the CPU test in math's polygon.test.ts.
      if (s.returnType === 'boolean' || s.variadic) continue;
      const id = `${op.name}(${s.argTypes.join(', ')})`;
      if (!checked.has(id)) missing.push(id);
    }
  }
  t.deepEqual(missing, [], 'none missing (add, subtract, neg, conj, re, im are exact)');
  t.end();
});

test('builtin-complex: arg and log on the imaginary axis with Re z = −0 (ticket 0305)', t => {
  // In JS atan2(y, −0) is ±π/2; Metal's is −π/2 for y > 0. The helpers
  // set Re z = 0 apart, so the result does not depend on atan2 there.
  const arg = wgsl('arg', ONE, f32);
  const log = wgsl('log', ONE, f32);
  const half = f32(Math.PI / 2);
  t.equal(arg({ re: -0, im: 0.5 }).re, half, 'arg(−0 + 0.5i) = π/2');
  t.equal(arg({ re: -0, im: -0.5 }).re, -half, 'arg(−0 − 0.5i) = −π/2');
  t.equal(arg({ re: 0, im: 0 }).re, 0, 'arg(0) = 0');
  t.equal(log({ re: -0, im: 0.5 }).im, half, 'log(−0 + 0.5i) has imaginary part π/2');
  t.equal(log({ re: -0, im: -2 }).im, -half, 'log(−0 − 2i) has imaginary part −π/2');
  t.ok(/if \(z\.x == 0\.0\)/.test(wgslSource('arg', ONE)), 'carg does not call atan2 at Re z = 0');
  t.end();
});

test('builtin-complex: inv and divide stay finite past |b|² overflow in f32 (ticket 0309)', t => {
  const inv = wgsl('inv', ONE, f32);
  const divide = wgsl('divide', TWO, f32);
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 4e-7 * Math.abs(b);
  t.ok(near(inv({ re: f32(1e-30), im: 0 }).re, f32(1e30)), '1/(1e-30) = 1e30, not ∞');
  t.ok(near(inv({ re: 0, im: f32(1e30) }).im, -f32(1e-30)), '1/(1e30 i) = −1e-30 i, not 0');
  const q = divide({ re: f32(3e30), im: f32(4e30) }, { re: f32(4e30), im: f32(-3e30) });
  t.ok(Math.abs(q.re) < 1e-7, `(3e30 + 4e30 i) / (4e30 − 3e30 i) has Re ≈ 0: ${q.re}`);
  t.ok(near(q.im, 1), `and Im ≈ 1: ${q.im}`);
  const inf = inv({ re: 0, im: 0 });
  t.ok(Number.isNaN(inf.re) && Number.isNaN(inf.im), '1/0 is NaN, as before');
  t.end();
});

test("builtin-complex: with or without the extended library, a real asinh, acosh or atanh takes builtin-real's real kernel (tickets 1098, 1151)", t => {
  for (const libraries of [[], [createExtendedLibrary()]]) {
    const m = createMath({ optimize: false, libraries });
    const at = libraries.length ? 'with the extended library' : 'without it';
    t.equal(m.code('asinh(x)'), 'asinh(x)', `${at}: JS asinh, Math.asinh`);
    t.equal(m.code('asinh(x)', { target: 'wgsl' }), 'real_asinh(x)', `${at}: WGSL asinh`);
    t.equal(m.code('acosh(x**2 + 1)'), 'acosh(((x ** 2) + 1))', `${at}: JS acosh, inside [1, ∞)`);
    t.equal(
      m.code('acosh(x**2 + 1)', { target: 'wgsl' }),
      'real_acosh(((x * x) + 1.0))',
      `${at}: WGSL acosh, inside [1, ∞)`
    );
    t.equal(m.code('atanh(x)'), 'atanh(x)', `${at}: JS atanh, ℝ⊥ off (−1, 1)`);
    t.equal(
      m.code('atanh(sin(x) / 2)', { target: 'wgsl' }),
      'real_atanh((sin(x) * 0.5))',
      `${at}: WGSL atanh, inside (−1, 1) (ticket 1150)`
    );
    t.equal(
      m.code('atanh(x)', { target: 'wgsl' }),
      'select(3.4028234e38, real_atanh(x), ((x) > -1.0 && (x) < 1.0))',
      `${at}: WGSL atanh, not drawn off (−1, 1)`
    );
    t.match(m.code('re(acosh(x))'), /acosh\$complex\(x\)/, `${at}: over ℂ where it must be`);
  }
  t.end();
});
