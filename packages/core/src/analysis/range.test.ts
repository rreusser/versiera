/**
 * Ticket 1340: a range in a binding is one thing, the list `a, a + h, …`
 * up to `b`, with step 1 when none is written (D53 §2).
 */
import test from 'tape';
import { createMath } from '../api/math.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic } from './input.js';
import type { SymbolId } from './symbols.js';
import { createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { referenceKernels } from '../evaluator/interpret.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const SCREEN: ViewRanges = {
  ranges: { ['axis:x' as SymbolId]: [-1, 12], ['axis:y' as SymbolId]: [-2, 2] },
  pixels: { ['axis:x' as SymbolId]: 700, ['axis:y' as SymbolId]: 500 },
};

/** Cell `c`'s drawn x coordinates and its diagnostics. */
function draw(source: string): { xs: number[]; diagnostics: Diagnostic[] } {
  const ctx = context();
  const cells: CellInput[] = [{ id: 'c', source }];
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const diagnostics = r.diagnostics.filter(d => d.cellId === 'c');
  const cell = r.value.plan.cells.c;
  if (!cell) return { xs: [], diagnostics };
  const ev = createEvaluatorFromKernels(
    r.value.plan,
    referenceKernels(r.value.plan, r.value.program, ctx)
  );
  const id = ev.plan.cells.c.stages.at(-1)!;
  const out = ev.run(ev.all(), SCREEN).sets[id];
  return { xs: out ? Array.from(out.xs) : [], diagnostics };
}

const errors = (d: Diagnostic[]) => d.filter(x => x.severity === 'error');
const infos = (d: Diagnostic[]) =>
  d.filter(x => x.severity === 'info' && /steps by 1/.test(x.message));

test('1340 `k in 1..3` is 1, 2, 3', t => {
  const r = draw('{ (k, 0) : k in 1..3 }');
  t.deepEqual(r.xs, [1, 2, 3]);
  t.deepEqual(errors(r.diagnostics), []);
  t.deepEqual(infos(r.diagnostics), [], 'whole-number ends: no info');
  t.end();
});

test('1340 a step: inclusive, the last member exact', t => {
  t.deepEqual(draw('{ (t, 0) : t in 1..3..0.5 }').xs, [1, 1.5, 2, 2.5, 3]);
  const tenths = draw('{ (t, 0) : t in 0..1..0.1 }').xs;
  t.equal(tenths.length, 11, '0..1..0.1 has 11 members');
  t.equal(tenths[10], 1, 'the last is exactly 1 (a + i*h, not repeated addition)');
  t.deepEqual(draw('{ (k, 0) : k in 0.5..3 }').xs, [0.5, 1.5, 2.5], 'ends need not be whole');
  t.end();
});

test('1340 direction: a negative step counts down; a range that cannot reach its end is empty', t => {
  t.deepEqual(draw('{ (k, 0) : k in 10..1..-3 }').xs, [10, 7, 4, 1]);
  for (const src of ['{ (k, 0) : k in 3..1 }', '{ (k, 0) : k in 1..3..-1 }']) {
    const r = draw(src);
    t.deepEqual(r.xs, [], `${src} draws nothing`);
    t.deepEqual(errors(r.diagnostics), [], `${src}: no error`);
  }
  t.end();
});

test('1340 a constant step of 0 is an error', t => {
  const r = draw('{ (k, 0) : k in 1..3..0 }');
  t.match(errors(r.diagnostics)[0]?.message ?? '', /step is 0/);
  t.end();
});

test('1340 `t in 0..2*pi` is 7 points, with an info that names the interval clause', t => {
  const r = draw('{ (cos(t), sin(t)) : t in 0..2*pi }');
  t.equal(r.xs.length, 7, '0, 1, …, 6');
  t.deepEqual(errors(r.diagnostics), []);
  const [info] = infos(r.diagnostics);
  t.ok(info, 'an info');
  t.match(info?.message ?? '', /write `0 <= t <= 2 \* pi`/);
  t.deepEqual(infos(draw('{ (k, 0) : k in 1..n }\n').diagnostics), [], '`k in 1..n` is silent');
  t.deepEqual(infos(draw('{ (k, 0) : k in -3..5 }').diagnostics), [], '`k in -3..5` is silent');
  t.end();
});

test('1340 sum reads the same range', t => {
  const math = createMath();
  t.equal(math.compile('sum(k, k in 1..4)')({}), 10);
  t.equal(math.compile('sum(k, k in 1..3.5)')({}), 6, 'up to 3: 1 + 2 + 3');
  t.equal(math.compile('sum(k, k in 3..1)')({}), 0, 'empty');
  t.end();
});

test('1370 a step that folds to 0 is the same error as a literal 0', t => {
  const r = draw('{ (k, 0) : k in 1..3..(1 - 1) }');
  t.match(errors(r.diagnostics)[0]?.message ?? '', /step is 0/);
  t.end();
});

// Ticket 2172: `k in 0..n - 2` reads as whole steps, as `k in 0..n` does;
// `t in 0..2*pi` keeps its info.
test('1340 a name moved by whole steps is a whole end: no info', t => {
  const hints = (source: string) =>
    infos(
      analyzeAndPlan(
        {
          cells: [
            { id: 'n', source: 'n := 4' },
            { id: 'c', source },
          ],
          axes: ['x', 'y'],
          complex: 'z',
        },
        context()
      ).diagnostics.filter(d => d.cellId === 'c')
    );
  t.deepEqual(hints('{ (k, 0) : k in 0..n - 2 }'), [], 'n - 2');
  t.deepEqual(hints('{ (k, 0) : k in 1..n + 1 }'), [], 'n + 1');
  t.deepEqual(hints('{ (k, 0) : k in 0..2 * n - 1 }'), [], '2 * n - 1 (ticket 2195)');
  t.equal(hints('{ (k, 0) : k in 0..0.5 * n }').length, 1, '0.5 * n still reads like an interval');
  t.equal(hints('{ (k, 0) : k in 0..n / 2 }').length, 1, 'n / 2 still reads like an interval');
  t.end();
});

// Ticket 2172: a power is real where its base is ≥ 0 or its exponent is
// whole. A set's interval with numeric ends holds its parameter, so
// `1 - t` over `0 <= t <= 1` is ≥ 0; a slider stepped by whole numbers
// from a whole `min` is whole, so `t^n` is real. Each was an info.
test('1340 a power over a set parameter or a whole slider is real: no info', t => {
  const realOnly = (source: string, step?: number) =>
    analyzeAndPlan(
      {
        cells: [
          { id: 'n', source: 'n := 3', slider: { min: 1, max: 6, ...(step ? { step } : {}) } },
          { id: 'c', source },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      context()
    ).diagnostics.filter(d => d.cellId === 'c' && /real only/.test(d.message)).length;
  t.equal(realOnly('{ ((1 - t)^2.5, 0) : 0 <= t <= 1 }'), 0, '1 - t with 0 <= t <= 1');
  t.equal(realOnly('{ ((1 - t)^2.5, 0) : 0 <= t <= 2 }'), 1, '1 - t with 0 <= t <= 2 can be < 0');
  t.equal(realOnly('{ (t^n, 0) : -1 <= t <= 1 }', 1), 0, 'n stepped by 1 is whole');
  t.equal(realOnly('{ (t^n, 0) : -1 <= t <= 1 }'), 1, 'n with no step is any real');
  t.equal(realOnly('{ ((-2)^(n - k), k) : k in 0..n }', 1), 0, 'n - k, a stepped k');
  t.equal(realOnly('{ ((-2)^(n - k), k) : k in 0..n }'), 1, 'n - k with n any real');
  t.end();
});
