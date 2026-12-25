/**
 * Ticket 1015: a polygon with several set-builders among its vertices,
 * each over its own parameters and giving its points in order; a stepped
 * range with a negative step walks down.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { stagesTriggeredBy } from './plan.js';
import { steppedCount } from './stepped.js';
import type { SymbolId } from './symbols.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const A: CellInput = { id: 'a', source: 'a := 1', slider: { min: 0, max: 3 } };
const round = (v: Float64Array) => Array.from(v, x => Math.round(x * 1e9) / 1e9 + 0);

function evaluate(cells: CellInput[]) {
  const ctx = context();
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(compiled.value, ctx);
  const of = (id: string, values: Record<string, number> = {}) => {
    let stages = ev.all();
    for (const [k, v] of Object.entries(values)) stages = ev.setUniform(`def:${k}` as SymbolId, v);
    const out = ev.run(stages, { ranges: {} });
    return out.drawings[compiled.value.plan.cells[id].stages.at(-1)!];
  };
  return { compiled, of };
}

test('1015: a stepped range with a negative step walks down', t => {
  t.equal(steppedCount(5, 1, -1), 5, '5..1..-1');
  t.equal(steppedCount(2, -1, -0.5), 7, '2..-1..-0.5');
  t.equal(steppedCount(1, 0, -0.1), 11, 'rounding');
  t.equal(steppedCount(1, 5, -1), 0, 'away from the end: empty');
  t.equal(steppedCount(1, 1, -1), 1, 'one value');
  t.equal(steppedCount(1, 5, 0), 0, 'no step');
  t.equal(steppedCount(5, 1, 1), 0, 'positive step down: still empty');
  const { of } = evaluate([{ id: 'p', source: '{ circle((k, 0), 1) : k in 3..1..-1 }' }]);
  t.deepEqual(round(of('p').values), [3, 0, 1, 2, 0, 1, 1, 0, 1], 'a set of drawings, in order');
  t.end();
});

test('1015: the region between two curves is one polygon', t => {
  const cells: CellInput[] = [
    A,
    {
      id: 'between',
      source: 'polygon(join([ (t, t) : t in 0..2..1 ], [ (s, -a * s) : s in 2..0..-1 ]))',
    },
    {
      id: 'same',
      source: 'polygon(join([ (t, 1) : t in 0..1..1 ], [(2, 0.5)], [ (t, 0) : t in 1..0..-1 ]))',
    },
    {
      id: 'grid',
      source:
        'polygon(join([(9, 9)], [ (m, n) : m in 0..1..1, n in 0..1..1 ], [ (t, -t) : t in 1..1..1 ]))',
    },
  ];
  const { compiled, of } = evaluate(cells);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const between = of('between');
  t.equal(between.count, 1, 'one polygon');
  t.deepEqual(
    round(between.values),
    [0, 0, 1, 1, 2, 2, 2, -2, 1, -1],
    'the top edge left to right, the bottom edge right to left, whose end is the start again'
  );
  t.deepEqual(between.starts, [0, 10]);
  t.deepEqual(
    round(of('between', { a: 2 }).values).slice(6),
    [2, -4, 1, -2],
    'a slider moves the second set'
  );
  t.deepEqual(
    round(of('same').values),
    [0, 1, 1, 1, 2, 0.5, 1, 0, 0, 0],
    'two sets that both name t, a single vertex between them'
  );
  t.deepEqual(
    round(of('grid').values),
    [9, 9, 0, 0, 0, 1, 1, 0, 1, 1, 1, -1],
    'a set over two parameters gives its product, the last fastest'
  );
  t.end();
});

test('1015: the plan, its trigger and the reason', t => {
  const r = analyzeAndPlan(
    {
      cells: [
        A,
        {
          id: 'p',
          source: 'polygon(join([ (t, t^2) : t in -1..1..0.5 ], [ (t, a) : t in 1..-1..-0.5 ]))',
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    context()
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const sweeps = r.value.plan.stages.filter(s => s.kind === 'cpu-sample-sweep' && s.cellId === 'p');
  t.equal(sweeps.length, 1, 'one sweep');
  const sweep = sweeps[0];
  if (sweep?.kind === 'cpu-sample-sweep') {
    t.deepEqual(sweep.output, {
      kind: 'vertices',
      sets: [
        { at: 0, parameters: 1 },
        { at: 1, parameters: 1 },
      ],
    });
    t.equal(sweep.parameters.length, 2, "each set's own parameter");
    t.notEqual(sweep.parameters[0].symbol, sweep.parameters[1].symbol, 'two symbols named t');
    t.deepEqual(
      sweep.parameters.map(p => p.count),
      [5, 5],
      'the reversed range has as many values'
    );
    t.ok(
      stagesTriggeredBy(r.value.plan, { kind: 'uniform', symbol: 'def:a' as SymbolId }).includes(
        sweep.id
      ),
      'moving a re-runs the sweep'
    );
  }
  t.equal(
    r.value.plan.cells.p.drawing.drawable.reason,
    'a polygon with a vertex at (t, t ** 2) for each t in -1..1..0.5 and a vertex at (t, a) ' +
      'for each t in 1..-1..-0.5; it follows a'
  );
  t.end();
});

test('1015: omit on one set’s parameter leaves out that set’s points only', t => {
  const { of } = evaluate([
    {
      id: 'p',
      source: 'polygon(join([ (t, 1) : t in 0..2..1 ], [(5, 5)], [ (s, 0) : s in 2..0..-1 ]))',
      display: { omit: 's == 1' },
    } as CellInput,
    {
      id: 'q',
      source: 'polygon(join([ (t, 1) : t in 0..2..1 ], [(5, 5)], [ (s, 0) : s in 2..0..-1 ]))',
      display: { omit: 't == 1' },
    } as CellInput,
  ]);
  t.deepEqual(round(of('p').values), [0, 1, 1, 1, 2, 1, 5, 5, 2, 0, 0, 0], 'the second set');
  t.deepEqual(round(of('q').values), [0, 1, 2, 1, 5, 5, 2, 0, 1, 0, 0, 0], 'the first set');
  t.end();
});
