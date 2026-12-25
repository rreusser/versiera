/**
 * Ticket 2563: `roots(p)`, the set of the complex roots of a polynomial,
 * each as often as its multiplicity.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from './compose-registry.js';
import { polynomialRoots } from '@versiera/mathlib/numerics';

type C = { re: number; im: number };

/** The coefficients of Π (z − r), lowest degree first. */
function fromRoots(roots: readonly C[]): C[] {
  let p: C[] = [{ re: 1, im: 0 }];
  for (const r of roots) {
    const q: C[] = Array.from({ length: p.length + 1 }, () => ({ re: 0, im: 0 }));
    p.forEach((c, k) => {
      q[k + 1].re += c.re;
      q[k + 1].im += c.im;
      q[k].re -= r.re * c.re - r.im * c.im;
      q[k].im -= r.re * c.im + r.im * c.re;
    });
    p = q;
  }
  return p;
}

/** The largest distance from each wanted root to the closest found root, matched one to one. */
function mismatch(found: readonly C[], want: readonly C[]): number {
  const left = [...found];
  let worst = 0;
  for (const w of want) {
    let best = -1;
    let d = Infinity;
    left.forEach((f, k) => {
      const e = Math.hypot(f.re - w.re, f.im - w.im);
      if (e < d) [d, best] = [e, k];
    });
    if (best < 0) return Infinity;
    left.splice(best, 1);
    worst = Math.max(worst, d);
  }
  return left.length === 0 ? worst : Infinity;
}

const c = (re: number, im = 0): C => ({ re, im });

test('roots of polynomials with known roots, simple and multiple', t => {
  const cases: [string, C[], number][] = [
    ['a double real root', [c(-1), c(-1)], 1e-14],
    ['the cube roots of 1', [c(1), c(-0.5, Math.sqrt(3) / 2), c(-0.5, -Math.sqrt(3) / 2)], 1e-14],
    ['a triple root', [c(1), c(1), c(1)], 1e-12],
    ['a quadruple root and a simple one', [c(-1), c(-1), c(-1), c(-1), c(2)], 1e-10],
    ['complex roots, not in conjugate pairs', [c(1, 2), c(-3, 0.5), c(0, -1)], 1e-13],
    ['a double complex root', [c(0.5, 1), c(0.5, 1), c(-2)], 1e-12],
    ['two close distinct roots stay distinct', [c(1), c(1.001)], 1e-10],
    ['1, 2, …, 6', [1, 2, 3, 4, 5, 6].map(r => c(r)), 1e-9],
    [
      'the 12th roots of 1',
      Array.from({ length: 12 }, (_, k) =>
        c(Math.cos((2 * Math.PI * k) / 12), Math.sin((2 * Math.PI * k) / 12))
      ),
      1e-13,
    ],
  ];
  for (const [name, want, tolerance] of cases) {
    const found = polynomialRoots(fromRoots(want));
    t.equal(found.length, want.length, `${name}: as many roots as the degree`);
    t.ok(mismatch(found, want) < tolerance, `${name}: ${mismatch(found, want)}`);
  }
  const close = polynomialRoots(fromRoots([c(1), c(1.001)]));
  t.notEqual(close[0].re, close[1].re, 'close distinct roots are not merged');
  t.end();
});

test('zero roots, a lower degree, and coefficients that are not finite', t => {
  t.deepEqual(polynomialRoots([0, 0, 1]), [c(0), c(0)], 'z^2: 0 twice, exactly');
  const lower = polynomialRoots([1, 1, 0]);
  t.equal(lower[0].re, -1, '1 + z + 0 z^2: the root of the lower degree');
  t.ok(Number.isNaN(lower[1].re), 'and NaN for the one it lost');
  t.ok(
    polynomialRoots([0, 0, 0]).every(r => Number.isNaN(r.re)),
    'the zero polynomial: NaN'
  );
  t.ok(
    polynomialRoots([1, NaN, 1]).every(r => Number.isNaN(r.re)),
    'a NaN coefficient: NaN'
  );
  t.deepEqual(polynomialRoots([3]), [], 'a constant has no roots');
  const a = polynomialRoots([1, 0.3, -2, 0.7, 1]);
  const b = polynomialRoots([1, 0.3, -2, 0.7, 1]);
  t.deepEqual(a, b, 'the same coefficients give the same roots, in the same order');
  t.end();
});

const ctx = { registry: composeRegistry([]) };
const view = { ranges: { x: [-1, 1] as [number, number], y: [-1, 1] as [number, number] } };

function run(cells: CellInput[]) {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return { compiled: r.value, diagnostics: r.diagnostics };
}

const errors = (cells: CellInput[]) =>
  run(cells)
    .diagnostics.filter(d => d.severity === 'error')
    .map(d => `${d.cellId}: ${d.code ?? ''} ${d.message}`);

test('roots(p) in a program: a set, computed once per change of a slider', t => {
  const { compiled, diagnostics } = run([
    { id: 'a', source: 'a := 2', slider: { min: -4, max: 4 } },
    { id: 'R', source: 'R := roots(z^3 + a*z - (1 + i))' },
    { id: 'P', source: '{ (re(r), im(r)) : r in R }' },
    { id: 'n', source: '(length(R), 0)' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const ev = createEvaluator(compiled, ctx);
  ev.run([...ev.all()], view);
  const out = ev.run(ev.setUniform('def:a' as SymbolId, -1.5), view);
  const P = out.sets[compiled.plan.cells.P.stages.at(-1)!];
  const got = Array.from(P.xs as ArrayLike<number>, (re, k) => c(re, P.ys[k]));
  const want = polynomialRoots([c(-1, -1), c(-1.5), c(0), c(1)]);
  t.equal(got.length, 3, 'three members');
  t.ok(mismatch(got, want) < 1e-12, 'the members follow the slider');
  for (const r of got) {
    // r^3 - 1.5 r - (1 + i)
    const r2 = c(r.re * r.re - r.im * r.im, 2 * r.re * r.im);
    const r3 = c(r2.re * r.re - r2.im * r.im, r2.re * r.im + r2.im * r.re);
    t.ok(Math.hypot(r3.re - 1.5 * r.re - 1, r3.im - 1.5 * r.im - 1) < 1e-12, 'a root');
  }
  const s0 = compiled.code[compiled.plan.stages[0].id];
  t.ok(s0.kind === 'js' && /roots\$variadic/.test(s0.source), 'computed in the uniform stage');
  t.end();
});

test('roots over a stepped binding: solved once per member', t => {
  const { compiled, diagnostics } = run([
    { id: 'P', source: '{ (t, im(r)) : t in 0..1..0.25, r in roots(z^2 + t) }' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const ev = createEvaluator(compiled, ctx);
  const out = ev.run([...ev.all()], view);
  const P = out.sets[compiled.plan.cells.P.stages.at(-1)!];
  const got = Array.from(P.xs as ArrayLike<number>, (x, k) => [x, P.ys[k]].join(' ')).sort();
  const want = [0, 0.25, 0.5, 0.75, 1]
    .flatMap(t => [
      [t, -Math.sqrt(t)],
      [t, Math.sqrt(t)],
    ])
    .map(p => p.join(' '))
    .sort();
  t.equal(got.length, 10, 'two roots for each of five members');
  const close = got.every((g, k) => {
    const [a, b] = g.split(' ').map(Number);
    const [c, d] = want[k].split(' ').map(Number);
    return Math.abs(a - c) < 1e-12 && Math.abs(Math.abs(b) - Math.abs(d)) < 1e-12;
  });
  t.ok(close, 'each the roots of its own polynomial');
  t.end();
});

test('roots: the variable is whichever one free variable it reads', t => {
  t.deepEqual(
    errors([{ id: 'p', source: '{ (re(r), im(r)) : r in roots(x^2 + 2*x + 1) }' }]),
    [],
    'x'
  );
  t.deepEqual(errors([{ id: 'p', source: '{ (re(r), im(r)) : r in roots((y - 1)^3) }' }]), [], 'y');
  t.deepEqual(errors([{ id: 'p', source: '{ (re(r), im(r)) : r in roots(z^4 + i) }' }]), [], 'z');
  t.deepEqual(
    errors([
      { id: 'q', source: 'q(w) := w^2 - 2' },
      { id: 'p', source: '{ (re(r), im(r)) : r in roots(q(x) * (x + 1)) }' },
    ]),
    [],
    'through a function'
  );
  t.deepEqual(
    errors([
      { id: 'C', source: 'C := [1, 0.5i, -1, 1]', editable: true } as CellInput,
      { id: 'p', source: 'roots(sum(C[k] * z^k, k in 0..3))' },
      { id: 'q', source: 'roots(prod(z - w, w in [1, 2, 2]))' },
    ]),
    [],
    'a sum or product over a constant range, written out'
  );
  const folded = run([{ id: 'p', source: '{ (re(r), im(r)) : r in roots(x^2 - 4) }' }]);
  t.deepEqual(folded.compiled.plan.slots, [], 'constants fold');
  t.end();
});

test('roots: what is not a polynomial in one variable', t => {
  const one = (source: string) => errors([{ id: 'p', source }]);
  t.match(one('roots(x^2 + y)').join(), /reads `x` and `y`/, 'two variables');
  t.match(one('roots(z + x)').join(), /reads `z` and `x`/, 'z and an axis');
  t.match(one('roots(sin(x) + 1)').join(), /not one: it applies a function/, 'a function of x');
  t.match(one('roots(x^-1 + 1)').join(), /whole number, at least 0/, 'a negative power');
  t.match(one('roots(2^x)').join(), /in an exponent/, 'x in an exponent');
  t.match(one('roots(x^2, x)').join(), /wrong-argument-count/, 'a second argument');
  t.match(one('roots([1, 2, 1])').join(), /wrong-argument/, 'a list');
  t.deepEqual(
    one('{ r : 0 <= t <= 1, r in roots(z^2 + t) }'),
    [],
    'along an interval (ticket 2564)'
  );
  t.match(
    one('roots(sum(x^k, k in 0..y))').join(),
    /reads `y` and `x`/,
    'a range that reads an axis'
  );
  t.end();
});
