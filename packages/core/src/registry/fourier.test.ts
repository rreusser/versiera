/**
 * Ticket 2183: `fft(L)` and `ifft(L)`, numpy's convention, any length.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from './compose-registry.js';
import { fourier } from '@versiera/mathlib/numerics';

type C = { re: number; im: number };

/** The transform by its definition, O(n²). */
function dft(xs: readonly C[], inverse: boolean): C[] {
  const n = xs.length;
  const sign = inverse ? 1 : -1;
  return xs.map((_, k) => {
    let re = 0;
    let im = 0;
    xs.forEach((x, j) => {
      const a = (sign * 2 * Math.PI * ((j * k) % n)) / n;
      re += x.re * Math.cos(a) - x.im * Math.sin(a);
      im += x.re * Math.sin(a) + x.im * Math.cos(a);
    });
    return inverse ? { re: re / n, im: im / n } : { re, im };
  });
}

/** A deterministic list of `n` numbers, real or complex. */
function sample(n: number, complex: boolean): C[] {
  return Array.from({ length: n }, (_, j) => ({
    re: Math.sin(1.7 * j + 0.3) + 0.1 * j,
    im: complex ? Math.cos(2.3 * j * j) : 0,
  }));
}

const err = (a: readonly C[], b: readonly C[]) =>
  Math.max(0, ...a.map((x, k) => Math.hypot(x.re - b[k].re, x.im - b[k].im)));

const LENGTHS = [1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 17, 30, 64, 100, 127, 128, 1000];

test('fft and ifft agree with the direct sums, real and complex, every length', t => {
  for (const n of LENGTHS) {
    for (const complex of [false, true]) {
      const xs = sample(n, complex);
      const scale = Math.max(1, ...xs.map(x => Math.hypot(x.re, x.im))) * n;
      t.ok(
        err(fourier(xs, false), dft(xs, false)) < 1e-12 * scale,
        `fft, n = ${n}, complex ${complex}`
      );
      t.ok(
        err(fourier(xs, true), dft(xs, true)) < 1e-12 * scale,
        `ifft, n = ${n}, complex ${complex}`
      );
    }
  }
  t.end();
});

test('fft(ifft(L)) and ifft(fft(L)) are L to rounding', t => {
  for (const n of LENGTHS) {
    for (const complex of [false, true]) {
      const xs = sample(n, complex);
      t.ok(err(fourier(fourier(xs, true), false), xs) < 1e-12 * n, `fft(ifft(L)), n = ${n}`);
      t.ok(err(fourier(fourier(xs, false), true), xs) < 1e-12 * n, `ifft(fft(L)), n = ${n}`);
    }
  }
  t.deepEqual(fourier([], false), [], 'an empty list');
  t.end();
});

const ctx = { registry: composeRegistry([]) };
const view = { ranges: { x: [-1, 1] as [number, number], y: [-1, 1] as [number, number] } };

function run(cells: CellInput[]) {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return { compiled: r.value, diagnostics: r.diagnostics };
}

test('fft(L) in a program: a list, its members once per change of L', t => {
  const { compiled, diagnostics } = run([
    { id: 'a', source: 'a := 2', slider: { min: 0, max: 4 } },
    { id: 'n', source: 'n := 6', slider: { min: 0, max: 9, step: 1 } },
    { id: 'L', source: 'L := [a * j + i * j^2 : j in 0..6]' },
    { id: 'F', source: 'F := fft(L)' },
    { id: 'P', source: '{ (re(F[j]), im(F[j])) : j in 0..n }' },
    { id: 'Q', source: '(re(ifft(F)[3]), length(F))' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const ev = createEvaluator(compiled, ctx);
  ev.run([...ev.all()], view);
  const out = ev.run(ev.setUniform('def:a' as SymbolId, 1.5), view);
  const want = dft(
    Array.from({ length: 7 }, (_, j) => ({ re: 1.5 * j, im: j * j })),
    false
  );
  const P = out.sets[compiled.plan.cells.P.stages.at(-1)!];
  const got = Array.from(P.xs as ArrayLike<number>, (re, k) => ({ re, im: P.ys[k] }));
  t.ok(err(got, want) < 1e-9, 'the members follow the slider');
  const Q = out.sets[compiled.plan.cells.Q.stages.at(-1)!];
  t.ok(Math.abs(Q.xs[0] - 4.5) < 1e-12, 'ifft(fft(L)) is L');
  t.equal(Q.ys[0], 7, 'as long as L');
  const s0 = compiled.code[compiled.plan.stages[0].id];
  t.ok(s0.kind === 'js' && /fft\$variadic/.test(s0.source), 'computed in the uniform stage');
  const sweep = compiled.code[compiled.plan.cells.P.stages.at(-1)!];
  t.notOk(sweep.kind === 'js' && /fft/.test(sweep.source), 'and read by index');
  t.end();
});

test('fft of constants folds; of a set or of what varies per point it is not a list', t => {
  const folded = run([{ id: 'p', source: '(re(fft([1, 2, 3])[1]), im(fft([1, 2, 3])[1]))' }]);
  t.deepEqual(folded.compiled.plan.slots, [], 'no slot');
  const per = run([{ id: 'f', source: 'abs(fft([sin(k * x) : k in 0..7])[1]) * y' }]);
  const limit = per.diagnostics.find(d => d.cellId === 'f' && d.severity === 'error');
  t.equal(limit?.code, 'not-supported', 'a list that varies per point is a limit');
  const set = run([{ id: 's', source: 'fft({1, 2, 3})' }]);
  t.ok(
    set.diagnostics.some(d => d.severity === 'error' && /a set has no order/.test(d.message)),
    'a set has no order'
  );
  t.end();
});

test('fft of a list whose length is a named constant; a slider length is the limit', t => {
  const errors = (cells: CellInput[]) =>
    run(cells)
      .diagnostics.filter(d => d.severity === 'error')
      .map(d => `${d.cellId}: ${d.code ?? ''}`);
  const f = { id: 'f', source: 'f := 5', slider: { min: 1, max: 20, step: 1 } };
  t.deepEqual(
    errors([
      f,
      { id: 'N', source: 'N := 64' },
      { id: 's', source: 's := [ sin(2 * pi * f * j / N) : j in 0..N - 1 ]' },
      { id: 'F', source: 'F := fft(s)' },
      { id: 'p', source: '{ (k, abs(F[k])) : k in 0..N - 1 }' },
    ]),
    [],
    '0..N - 1 with N := 64'
  );
  t.deepEqual(
    errors([
      f,
      { id: 's', source: 's := [ sin(j) : j in 0..f ]' },
      { id: 'F', source: 'F := fft(s)' },
    ]),
    ['F: not-supported'],
    'a length that follows a slider'
  );
  t.end();
});
