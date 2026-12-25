/**
 * Multi-cell binding across cells.
 *
 *   Cell A:  f(x) := sin(x)/x      (a binding)
 *   Cell B:  y := f(x)             (plots f)
 *
 * Cell B must evaluate as sin(x)/x — it can "see" the binding f defined
 * in cell A.
 *
 * History: this started as a red anchor. The declarative plot path used
 * to plan each cell in ISOLATION (every plot-type called
 * `planner.plan({ cells: new Map([['cell', …]]) })` with a single-cell
 * Program), so sibling bindings were never in scope and cell B threw
 * `f is not defined`. The fix routes the *whole* program through one
 * `planner.plan()` call via the shared `buildProgram` helper — the same
 * helper the reconciler uses — so the planner's cross-cell inlining
 * (planner.ts Phase 4a/5) fires.
 *
 * Ticket 0057: the reconciler now compiles the whole program with
 * `compileProgram` and runs it with the math evaluator; these tests run
 * that path (the planner's `buildProgram`/`evaluatePlan` glue is gone).
 *
 * Run with: npx tsx test/multi-cell-binding.test.ts | tap-spec
 */

import test from 'tape';
import { composeRegistry, compileProgram } from '@versiera/core';
import { createEvaluator, type CurveOutput } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';

const context = { registry: composeRegistry([createExtendedLibrary()]) };

/** Compile every cell together and sample each curve at x = 1 and 2, by cell id. */
function curves(cells: [string, string][]): Map<string, CurveOutput> {
  const compiled = compileProgram(
    { cells: cells.map(([id, source]) => ({ id, source })), axes: ['x', 'y'], complex: 'z' },
    context
  ).value;
  const ev = createEvaluator(compiled, context);
  const out = ev.run(ev.all(), { ranges: { 'axis:x': [1, 2] }, samples: 2 } as never);
  return new Map(Object.values(out.curves).map(c => [c.cellId, c]));
}

test('multi-cell binding: cell B plots f defined in cell A (one whole-program compile)', t => {
  const b = curves([
    ['A', 'f(x) := sin(x)/x'],
    ['B', 'y = f(x)'],
  ]).get('B');
  t.ok(b, 'cell B produces a curve');
  if (b) {
    t.ok(Math.abs(b.ys[0] - Math.sin(1)) < 1e-9, `B(1) = sin(1)/1 (got ${b.ys[0]})`);
    t.ok(Math.abs(b.ys[1] - Math.sin(2) / 2) < 1e-9, `B(2) = sin(2)/2 (got ${b.ys[1]})`);
  }
  t.end();
});

test('multi-cell binding: a bare binding cell is non-visual, the using cell is the plot', t => {
  const series = curves([
    ['def', 'f(x) := sin(x)/x'],
    ['use', 'y = 2 * f(x)'],
  ]);
  t.notOk(series.get('def'), 'the function-def binding cell yields no curve');
  const use = series.get('use');
  t.ok(use, 'the using cell yields a curve');
  if (use) {
    t.ok(Math.abs(use.ys[0] - 2 * Math.sin(1)) < 1e-9, 'use(1) = 2*sin(1)/1');
  }
  t.end();
});
