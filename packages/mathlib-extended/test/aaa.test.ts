/**
 * `zeros(f, Z)` and `poles(f, Z)` by AAA (ticket 2568): the kernel on
 * functions with known zeros and poles, and the sets in a program.
 */

import test from 'tape';
import { compileProgram, composeRegistry, type CellInput } from '@versiera/core';
import { createEvaluator } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { aaa, evaluate, poles, zeros } from '../src/numerics/aaa.js';
import { airyAiComplex, airyBiComplex } from '../src/numerics/airy.js';
import { complexBesselJ } from '../src/numerics/bessel.js';
import { airyaizero, airybizero, besseljzero } from '../src/numerics/zeros.js';

type C = [number, number];

/** `n` points on the circle of radius `r` about the origin, interleaved. */
function circle(n: number, r: number): Float64Array {
  const z = new Float64Array(2 * n);
  for (let k = 0; k < n; k++) {
    z[2 * k] = r * Math.cos((2 * Math.PI * k) / n);
    z[2 * k + 1] = r * Math.sin((2 * Math.PI * k) / n);
  }
  return z;
}

function sample(Z: Float64Array, f: (x: number, y: number) => C): Float64Array {
  const F = new Float64Array(Z.length);
  for (let k = 0; k < Z.length / 2; k++) {
    const [a, b] = f(Z[2 * k], Z[2 * k + 1]);
    F[2 * k] = a;
    F[2 * k + 1] = b;
  }
  return F;
}

const pairs = (a: Float64Array): C[] =>
  Array.from({ length: a.length / 2 }, (_, k): C => [a[2 * k], a[2 * k + 1]]);
const inside = (a: Float64Array, r: number) => pairs(a).filter(([x, y]) => Math.hypot(x, y) < r);

/** The largest distance from each wanted point to the closest found, one to one; Infinity when the counts differ. */
function mismatch(found: readonly C[], want: readonly C[]): number {
  if (found.length !== want.length) return Infinity;
  const left = [...found];
  let worst = 0;
  for (const w of want) {
    let best = 0;
    let d = Infinity;
    left.forEach((f, k) => {
      const e = Math.hypot(f[0] - w[0], f[1] - w[1]);
      if (e < d) [d, best] = [e, k];
    });
    left.splice(best, 1);
    worst = Math.max(worst, d);
  }
  return worst;
}

// tan z = sin 2x / (cos 2x + cosh 2y) + i sinh 2y / (cos 2x + cosh 2y)
const tan = (x: number, y: number): C => {
  const d = Math.cos(2 * x) + Math.cosh(2 * y);
  return [Math.sin(2 * x) / d, Math.sinh(2 * y) / d];
};
const sin = (x: number, y: number): C => [Math.sin(x) * Math.cosh(y), Math.cos(x) * Math.sinh(y)];

test('aaa: zeros and poles of tan, sin and a rational function', t => {
  const Z = circle(200, 2.5);
  const r = aaa(Z, sample(Z, tan));
  const h = Math.PI / 2;
  t.ok(
    mismatch(inside(poles(r), 2.4), [
      [-h, 0],
      [h, 0],
    ]) < 1e-10,
    'tan: poles ±π/2'
  );
  t.ok(mismatch(inside(zeros(r), 2.4), [[0, 0]]) < 1e-10, 'tan: the zero 0');
  const [vr, vi] = evaluate(r, 0.3, 0.7);
  const [wr, wi] = tan(0.3, 0.7);
  t.ok(Math.hypot(vr - wr, vi - wi) < 1e-10, 'the approximant is tan inside the circle');

  const W = circle(150, 4);
  const s = aaa(W, sample(W, sin));
  t.ok(
    mismatch(inside(zeros(s), 3.9), [
      [-Math.PI, 0],
      [0, 0],
      [Math.PI, 0],
    ]) < 1e-10,
    'sin: zeros -π, 0, π'
  );
  t.deepEqual(inside(poles(s), 3.9), [], 'sin: no pole inside');

  // (z - 1)(z + i) / ((z - 2i)(z + 0.5)^2), a double pole
  const rat = (x: number, y: number): C => {
    const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
    const n = mul([x - 1, y], [x, y + 1]);
    const p = [x + 0.5, y] as C;
    const d = mul(mul([x, y - 2], p), p);
    const dd = d[0] * d[0] + d[1] * d[1];
    return [(n[0] * d[0] + n[1] * d[1]) / dd, (n[1] * d[0] - n[0] * d[1]) / dd];
  };
  const q = aaa(W, sample(W, rat));
  t.ok(
    mismatch(pairs(zeros(q)), [
      [1, 0],
      [0, -1],
    ]) < 1e-8,
    'rational: its two zeros, and no more'
  );
  t.ok(
    mismatch(pairs(poles(q)), [
      [0, 2],
      [-0.5, 0],
      [-0.5, 0],
    ]) < 1e-5,
    'rational: its three poles, the double one twice'
  );
  t.end();
});

test('aaa: the zeros of J₀, Ai and Bi (ticket 1217)', t => {
  // 400 points around [-20, 20] × [-4, 4].
  const edge = new Float64Array(800);
  for (let k = 0; k < 400; k++) {
    const s = (k / 400) * 96;
    const [x, y] =
      s < 40 ? [s - 20, -4] : s < 48 ? [20, s - 44] : s < 88 ? [68 - s, 4] : [-20, 92 - s];
    edge[2 * k] = x;
    edge[2 * k + 1] = y;
  }
  const j0 = (x: number, y: number): C => {
    const v = complexBesselJ(0, { re: x, im: y });
    return [v.re, v.im];
  };
  const inBox = pairs(zeros(aaa(edge, sample(edge, j0)))).filter(
    ([x, y]) => Math.abs(x) < 19.9 && Math.abs(y) < 3.9
  );
  const j = [1, 2, 3, 4, 5, 6].map(k => besseljzero(0, k));
  const want = j.flatMap((z): C[] => [
    [z, 0],
    [-z, 0],
  ]);
  t.ok(mismatch(inBox, want) < 1e-8, 'J₀: ±j₀₁ … ±j₀₆');

  const W = circle(300, 5);
  const ai = inside(
    zeros(
      aaa(
        W,
        sample(W, (x, y) => airyAiComplex([x, y]))
      )
    ),
    4.9
  );
  t.ok(
    mismatch(
      ai,
      [1, 2].map((k): C => [airyaizero(k), 0])
    ) < 1e-8,
    'Ai: its two zeros'
  );

  const V = circle(300, 4);
  const bi = inside(
    zeros(
      aaa(
        V,
        sample(V, (x, y) => airyBiComplex([x, y]))
      )
    ),
    3.9
  );
  const real = bi.filter(([, y]) => Math.abs(y) < 1e-8);
  t.ok(
    mismatch(
      real,
      [1, 2].map((k): C => [airybizero(k), 0])
    ) < 1e-8,
    'Bi: its real zeros'
  );
  const rest = bi.filter(([, y]) => Math.abs(y) >= 1e-8);
  t.equal(rest.length, 2, 'and a conjugate pair near e^(±iπ/3)');
  t.ok(
    rest.every(z => Math.hypot(...airyBiComplex(z)) < 1e-7 && z[0] > 0),
    'where Bi is 0'
  );
  t.end();
});

test('aaa: samples that are not finite are left out; a constant has no zeros or poles', t => {
  const Z = circle(64, 2);
  const F = sample(Z, tan);
  F[10] = NaN;
  F[21] = Infinity;
  const r = aaa(Z, F);
  t.ok(
    mismatch(inside(poles(r), 1.9), [
      [-Math.PI / 2, 0],
      [Math.PI / 2, 0],
    ]) < 1e-8,
    'tan, two samples lost'
  );
  const c = aaa(
    Z,
    sample(Z, () => [3, 1])
  );
  t.deepEqual([pairs(zeros(c)), pairs(poles(c))], [[], []], 'a constant');
  t.end();
});

const ctx = { registry: composeRegistry([createExtendedLibrary()]) };
const view = { ranges: { x: [-1, 1] as [number, number], y: [-1, 1] as [number, number] } };
const run = (cells: CellInput[], registry = ctx.registry) =>
  compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
const errors = (cells: CellInput[], registry = ctx.registry) =>
  run(cells, registry)
    .diagnostics.filter(d => d.severity === 'error')
    .map(d => `${d.cellId}: ${d.message}`);

test('zeros and poles in a program: sets counted when they run, computed once per change', t => {
  const { value: compiled, diagnostics } = run([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'Z', source: 'Z := [3*exp(2*pi*i*k/100) : k in 0..99]' },
    { id: 'P', source: 'P := poles(tan(a*z), Z)' },
    { id: 'near', source: '{ (re(p), im(p)) : p in P, abs(p) < 2.9 }' },
    {
      id: 'Q',
      source:
        '{ (re(q), im(q)) : q in zeros(sin(z) / (z - 1), {3*exp(2*pi*i*k/80) : k in 0..79}), abs(q) < 2.9 }',
    },
    { id: 'n', source: '(length(P), 0)' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const ev = createEvaluator(compiled, ctx);
  const points = (out: ReturnType<typeof ev.run>, id: string): C[] => {
    const s = out.sets[compiled.plan.cells[id].stages.at(-1)!];
    return Array.from(s.xs as ArrayLike<number>, (x, k): C => [x, s.ys[k]]);
  };
  let out = ev.run([...ev.all()], view);
  t.ok(
    mismatch(points(out, 'near'), [
      [-Math.PI / 2, 0],
      [Math.PI / 2, 0],
    ]) < 1e-10,
    'poles of tan z'
  );
  t.ok(
    mismatch(points(out, 'Q'), [[0, 0]]) < 1e-10,
    'zeros of sin(z)/(z - 1): 0, not the pole at 1'
  );
  out = ev.run(ev.setUniform('def:a' as Parameters<typeof ev.setUniform>[0], 0.75), view);
  const p = Math.PI / 2 / 0.75;
  t.ok(
    mismatch(points(out, 'near'), [
      [-p, 0],
      [p, 0],
    ]) < 1e-10,
    'the poles follow the slider'
  );
  t.end();
});

test('zeros and poles of samples (z, f(z)) (ticket 2570)', t => {
  const { value: compiled, diagnostics } = run([
    { id: 'W', source: 'W := [3*exp(2*pi*i*k/100) : k in 0..99]' },
    { id: 'P', source: '{ (re(p), im(p)) : p in poles([(w, tan(w)) : w in W]), abs(p) < 2.9 }' },
    {
      id: 'Q',
      source: '{ (re(q), im(q)) : q in zeros({(w, sin(w) - 0.5) : w in W}), abs(q) < 2.9 }',
    },
    { id: 'R', source: '{ (re(q), im(q)) : q in zeros([(k/10, k/10 - 2) : k in 0..39]) }' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const ev = createEvaluator(compiled, ctx);
  const out = ev.run([...ev.all()], view);
  const points = (id: string): C[] => {
    const s = out.sets[compiled.plan.cells[id].stages.at(-1)!];
    return Array.from(s.xs as ArrayLike<number>, (x, k): C => [x, s.ys[k]]);
  };
  const h = Math.PI / 2;
  t.ok(
    mismatch(points('P'), [
      [-h, 0],
      [h, 0],
    ]) < 1e-10,
    'a list of pairs: the poles of tan'
  );
  t.ok(
    mismatch(points('Q'), [
      [Math.PI / 6, 0],
      [(5 * Math.PI) / 6, 0],
    ]) < 1e-10,
    'a set of pairs: the zeros of sin z - 1/2'
  );
  t.ok(mismatch(points('R'), [[2, 0]]) < 1e-10, 'real samples on a line: the zero of x - 2');
  t.end();
});

test('zeros and poles: diagnostics', t => {
  const Z = { id: 'Z', source: 'Z := [3*exp(2*pi*i*k/100) : k in 0..99]' };
  const one = (source: string, registry = ctx.registry) =>
    errors([Z, { id: 'c', source }], registry).join('\n');
  t.match(
    one('zeros(sin(z))'),
    /zeros of one argument takes a list of samples/,
    'one argument, not samples'
  );
  t.match(
    one('zeros([1, 2, 3])'),
    /a member of `\[1, 2, 3\]` is a number/,
    'samples that are not pairs'
  );
  t.match(one('zeros(sin(z), Z, 1)'), /zeros takes a function's value/, 'three arguments');
  t.match(
    one('poles(x*y, Z)'),
    /has one free variable, and `x \* y` reads `x` and `y`/,
    'two variables'
  );
  t.match(
    one('zeros(sin(z), [x + k : k in 0..9])'),
    /`fft`, `ifft`, `zeros` or `poles`.*vary from point to point/,
    'samples that vary from point to point'
  );
  t.match(
    one('{ p : 0 <= t <= 1, p in zeros(sin(z) - t, Z) }'),
    /continuous parameter/,
    'along a continuous parameter'
  );
  t.equal(one('{ p : t in 0..1..0.5, p in zeros(sin(z) - t, Z) }'), '', 'along a stepped one');
  t.match(
    one('zeros(sin(z), Z)', composeRegistry([])),
    /extended math library/,
    'without the library'
  );
  t.end();
});
