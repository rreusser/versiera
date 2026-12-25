/**
 * Ticket 1099's signatures as registered (`src/gamma-family.ts`): the
 * complex WGSL of ψ, ψ₁, B and η, and the real WGSL of ψ₁, run through
 * `wgsl-eval.ts` in f64 (the algorithm: must match the JS to its series
 * truncation) and f32 (what a shader computes, with correctly rounded
 * built-ins), against the JS at the f32 input. The JS itself is checked
 * against mpmath beside the kernels (`src/numerics/gamma-family.test.ts`).
 *
 * As for ζ (`complex.test.ts`), the f32 error grows with |z|: the
 * arguments of ln, exp and the reflection's sin and cos are f32 numbers.
 * The measure is error / (1 + |z|), relative to max(|f|, 1) for ψ and η
 * (which have zeros) and to |f| for ψ₁ and B.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { OperationRegistry, createBuiltinRealLibrary, createMath } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';

interface C {
  re: number;
  im: number;
}

const ops = createExtendedOperations();

function signature(name: string, argTypes: string[]) {
  const sig = ops
    .find(o => o.name === name)
    ?.signatures.find(s => s.argTypes.join() === argTypes.join());
  if (!sig) throw new Error(`the extended library registers no ${name}(${argTypes})`);
  return sig;
}

function jsComplex(name: string, arity: number): (...z: C[]) => C {
  const impl = signature(name, Array(arity).fill('complex')).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return impl.evaluate as unknown as (...z: C[]) => C;
}

/** The emitted WGSL of `name`, helpers included, as `fn __f(...)`. */
function wgslSource(name: string, argTypes: string[]): string {
  const impl = signature(name, argTypes).targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const params = argTypes.map((_, i) => `a${i}`);
  const out = impl.codegen(...params);
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const type = argTypes[0] === 'complex' ? 'vec2<f32>' : 'f32';
  const decl = params.map(p => `${p}: ${type}`).join(', ');
  return `${helpers.join('\n\n')}\nfn __f(${decl}) -> ${type} { return ${code}; }\n`;
}

function wgslComplex(name: string, arity: number, round: (x: number) => number) {
  const mod = parseWgsl(wgslSource(name, Array(arity).fill('complex')), round);
  return (...z: C[]): C => {
    const [re, im] = mod.call2('__f', ...z.map(w => [w.re, w.im] as [number, number]));
    return { re, im };
  };
}

const abs = (z: C): number => Math.hypot(z.re, z.im);
const dist = (a: C, b: C): number => Math.hypot(a.re - b.re, a.im - b.im);
const f32c = (z: C): C => ({ re: Math.fround(z.re), im: Math.fround(z.im) });
const finite = (z: C): boolean => Number.isFinite(z.re) && Number.isFinite(z.im);

/** Re z in [−10, 10], |Im z| ≤ 30, and points beside the poles. */
function grid(): C[] {
  const pts: C[] = [];
  for (let x = -10; x <= 10; x += 0.25) {
    for (let y = -30; y <= 30; y += 0.75) pts.push({ re: x + 0.0625, im: y });
  }
  for (const e of [1e-4, 1e-2]) {
    for (let k = 0; k <= 10; k++) {
      pts.push({ re: -k - e, im: 0 }, { re: -k + e, im: 0 }, { re: -k, im: e });
    }
  }
  return pts;
}

interface Case {
  name: string;
  scale: (ref: C) => number;
  tol64: number;
  tol32: number;
}

const UNARY: Case[] = [
  {
    name: 'digamma',
    scale: ref => Math.max(1, abs(ref)),
    // Measured 3.8e-12: the WGSL's shorter series (five terms from |z| = 6).
    tol64: 2e-11,
    // Measured 1.3e-7.
    tol32: 3e-7,
  },
  {
    name: 'trigamma',
    scale: ref => abs(ref),
    // Measured 3.5e-11: five terms from |z| = 6.
    tol64: 1e-10,
    // Measured 3.3e-7, beside the double pole at 0.
    tol32: 6e-7,
  },
  {
    name: 'dirichletEta',
    scale: ref => Math.max(1, abs(ref)),
    // Measured 3.6e-12: ζ's real_exp (ticket 0290).
    tol64: 2e-11,
    // Measured 1.2e-6 at s = 0.01, ζ's direct sum (ticket 0297).
    tol32: 2.5e-6,
  },
];

for (const c of UNARY) {
  test(`complex ${c.name}, WGSL: agrees with the JS (f64 and f32)`, t => {
    const ref = jsComplex(c.name, 1);
    for (const [mode, round, tol] of [
      ['f64', (x: number) => x, c.tol64],
      ['f32', Math.fround, c.tol32],
    ] as const) {
      const got = wgslComplex(c.name, 1, round);
      let worst = 0;
      let at: C = { re: 0, im: 0 };
      let compared = 0;
      for (const p of grid()) {
        const s = f32c(p);
        const r = ref(s);
        if (!finite(r) || !(abs(r) < 3e38)) continue;
        const e = dist(got(s), r) / c.scale(r) / (1 + abs(s));
        compared++;
        if (!(e <= worst)) [worst, at] = [e, s];
      }
      t.ok(
        worst <= tol,
        `${mode}: error / (1 + |z|) ≤ ${tol.toExponential(1)} over ${compared} points (worst ${worst.toExponential(2)} at ${at.re} + ${at.im}i)`
      );
    }
    t.end();
  });
}

test('complex beta, WGSL: agrees with the JS (f64 and f32)', t => {
  const ref = jsComplex('beta', 2);
  const as: C[] = [];
  for (let x = -4.75; x <= 12; x += 1.25) {
    for (let y = -12; y <= 12; y += 2.5) as.push({ re: x, im: y });
  }
  const bs: C[] = [
    { re: 0.5, im: 0 },
    { re: 3, im: -1 },
    { re: -2.7, im: 4 },
    { re: 10, im: 6 },
    { re: 1.5, im: -20 },
    { re: 25, im: 0.5 },
  ];
  // Measured 1.2e-12 (f64), 8.8e-7 (f32): |ln Γ| × ε, from the cancellation.
  for (const [mode, round, tol] of [
    ['f64', (x: number) => x, 5e-12],
    ['f32', Math.fround, 2e-6],
  ] as const) {
    const got = wgslComplex('beta', 2, round);
    let worst = 0;
    let at: C[] = [];
    let compared = 0;
    for (const a of as) {
      for (const b of bs) {
        const [fa, fb] = [f32c(a), f32c(b)];
        const r = ref(fa, fb);
        if (!finite(r) || !(abs(r) > 1.2e-38 && abs(r) < 3.4e38)) continue;
        const e = dist(got(fa, fb), r) / abs(r) / (1 + abs(fa) + abs(fb));
        compared++;
        if (!(e <= worst)) [worst, at] = [e, [fa, fb]];
      }
    }
    t.ok(
      worst <= tol,
      `${mode}: error / (1 + |a| + |b|) ≤ ${tol.toExponential(1)} over ${compared} pairs (worst ${worst.toExponential(2)} at ${JSON.stringify(at)})`
    );
  }
  t.end();
});

test('gamma family, WGSL: poles and special values in f32', t => {
  const psi = wgslComplex('digamma', 1, Math.fround);
  const psi1 = wgslComplex('trigamma', 1, Math.fround);
  const eta = wgslComplex('dirichletEta', 1, Math.fround);
  for (const k of [0, 1, 4]) {
    t.notOk(finite(psi({ re: -k, im: 0 })), `f32 ψ(${-k}) is not finite`);
    t.notOk(finite(psi1({ re: -k, im: 0 })), `f32 ψ₁(${-k}) is not finite`);
  }
  t.equal(eta({ re: 1, im: 0 }).re, Math.fround(Math.LN2), 'f32 η(1) = ln 2');
  t.ok(Math.abs(eta({ re: 1, im: 1e-3 }).re - Math.LN2) < 1e-3, 'f32 η is continuous at 1');
  const far = psi({ re: -3.5, im: 200 });
  t.ok(finite(far) && finite(psi1({ re: -3.5, im: 200 })), 'f32 ψ, ψ₁ finite at −3.5 + 200i');
  t.end();
});

test('real trigamma, WGSL: against stdlib (f64 and f32)', t => {
  const real = signature('trigamma', ['real']).targets['js-runtime'];
  const stdlib = (real as { evaluate: (x: number) => number }).evaluate;
  const xs: number[] = [];
  for (let i = -2000; i <= 3000; i++) xs.push(i / 100 + 0.003);
  xs.push(1e-6, 1e-3, 100, 1e4, 1e6);
  for (const k of [1, 2, 5]) xs.push(-k + 1e-3, -k - 1e-3);
  for (const [mode, round, tol] of [
    ['f64', (x: number) => x, 3e-10],
    ['f32', Math.fround, 6e-7],
  ] as const) {
    const mod = parseWgsl(wgslSource('trigamma', ['real']), round);
    let worst = 0;
    let at = 0;
    for (const x0 of xs) {
      const x = Math.fround(x0);
      const r = stdlib(x);
      // Relative error, per unit of |x| on the left, where 1 − x rounds.
      const e = Math.abs(mod.call('__f', x) - r) / Math.abs(r) / (x < 0 ? 1 + Math.abs(x) : 1);
      if (!(e <= worst)) [worst, at] = [e, x];
    }
    // Measured 9.5e-11 (f64), 2.8e-7 (f32).
    t.ok(worst <= tol, `${mode}: ${worst.toExponential(2)} ≤ ${tol.toExponential(0)} (at ${at})`);
  }
  t.end();
});

test('gamma family: registered beside the real signatures (D12)', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createExtendedLibrary());
  for (const [name, arity] of [
    ['digamma', 1],
    ['trigamma', 1],
    ['beta', 2],
    ['dirichletEta', 1],
  ] as const) {
    const real = Array(arity).fill('real');
    const cx = Array(arity).fill('complex');
    t.equal(reg.findSignature(name, real)?.returnType, 'real', `${name}(real) is real`);
    t.equal(reg.findSignature(name, cx)?.returnType, 'complex', `${name}(complex) is complex`);
    t.ok(reg.findSignature(name, cx)?.targets.wgsl, `${name}(complex) has a wgsl target`);
  }
  // The real path keeps the real kernel: B(2, z) promotes only to B(complex, complex).
  t.equal(
    reg.findSignatureMatch('beta', ['real', 'complex'])?.signature.argTypes.join(),
    'complex,complex'
  );
  t.equal(reg.findSignatureMatch('digamma', ['real'])?.signature.returnType, 'real');
  t.ok(signature('trigamma', ['real']).targets.wgsl, 'real ψ₁ draws on the GPU');
  t.ok(signature('dirichletEta', ['real']).targets.wgsl, 'real η draws on the GPU');

  const m = createMath({ libraries: [createExtendedLibrary()] });
  t.equal(m.latex('digamma(z)'), '\\psi(z)', 'ψ(z) in LaTeX');
  t.equal(m.latex('dirichletEta(z)'), '\\eta(z)', 'η(z) in LaTeX');
  t.end();
});

test('2598: real beta with negative arguments, in JS and WGSL', t => {
  const impl = signature('beta', ['real', 'real']).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error('beta has no js-runtime');
  const js = impl.evaluate as unknown as (a: number, b: number) => number;
  const { gamma } = Object.fromEntries(
    ops.map(o => [o.name, o.signatures.find(s => s.argTypes.join() === 'real')?.targets])
  ) as Record<string, { 'js-runtime': { evaluate: (x: number) => number } }>;
  const g = gamma['js-runtime'].evaluate;
  const wgsl = (round: (x: number) => number) => {
    const mod = parseWgsl(wgslSource('beta', ['real', 'real']), round);
    return (a: number, b: number) => mod.call('__f', a, b);
  };
  const [w64, w32] = [wgsl(x => x), wgsl(Math.fround)];
  t.equal(js(1, -0.5), -2, 'B(1, -1/2) = -2');
  t.equal(js(-1, 1), -1, 'B(-1, 1) = -1: finite, where gamma has a pole');
  t.equal(js(-2, 2), 0.5, 'B(-2, 2) = 1/2');
  t.equal(Math.abs(js(-0.5, 0.5)), 0, 'B(-1/2, 1/2) = 0');
  t.notOk(Number.isFinite(js(-2, 0.5)), 'a pole');
  const at = [-12.3, -7.25, -3.5, -2.75, -1.5, -0.5, -0.125, 0.25, 1, 2.5, 6, 11.5, 30.25];
  const worst = { product: 0, f64: 0, f32: 0 };
  for (const a of at) {
    for (const b of at) {
      const s = a + b;
      if ((a > 0 && b > 0) || (s <= 0 && Number.isInteger(s))) continue;
      const want = (g(a) * g(b)) / g(s);
      const error = (v: number) => Math.abs(v / want - 1);
      worst.product = Math.max(worst.product, error(js(a, b)));
      worst.f64 = Math.max(worst.f64, error(w64(a, b)));
      worst.f32 = Math.max(worst.f32, error(w32(Math.fround(a), Math.fround(b))));
    }
  }
  t.ok(
    worst.product < 1e-12,
    `JS against the product of gammas: ${worst.product.toExponential(1)}`
  );
  t.ok(worst.f64 < 1e-8, `WGSL in f64: ${worst.f64.toExponential(1)}`);
  t.ok(worst.f32 < 2e-5, `WGSL in f32: ${worst.f32.toExponential(1)}`);
  const far = js(-200.5, 180.25);
  t.ok(Number.isFinite(far) && far !== 0, `no overflow far out: ${far}`);
  t.end();
});
