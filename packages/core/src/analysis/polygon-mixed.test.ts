/**
 * Ticket 0973: a polygon's vertex list mixes sets with single points.
 * Each set gives its points in order (ticket 1015: any number of set-builders).
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, DiagnosticCode } from './input.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { stagesTriggeredBy } from './plan.js';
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

test('0973: a set-builder between single vertices draws them in order', t => {
  const cells: CellInput[] = [
    A,
    { id: 'area', source: 'polygon(join([ (t, 1 - t^2) : t in -a..a..a/2 ], [(a, 0), (-a, 0)]))' },
    { id: 'mid', source: 'polygon(join([(0, -1)], [ (t, t^2) : t in -1..1..1 ], [(0, 2)]))' },
    { id: 'fin', source: 'polygon(join([(0, 0)], [(1, 0), (1, 1)], [(0, 1)]))' },
  ];
  const { compiled, of } = evaluate(cells);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const area = of('area');
  t.equal(area.count, 1, 'one polygon');
  t.deepEqual(
    round(area.values),
    [-1, 0, -0.5, 0.75, 0, 1, 0.5, 0.75, 1, 0, 1, 0],
    "the set's points, then the single vertices, the last left out: it is the first again"
  );
  t.deepEqual(area.starts, [0, 6 * 2]);
  t.deepEqual(
    round(of('mid').values),
    [0, -1, -1, 1, 0, 0, 1, 1, 0, 2],
    'single vertices before and after the set'
  );
  t.deepEqual(Array.from(of('fin').values), [0, 0, 1, 0, 1, 1, 0, 1], 'a finite set joins in');
  const moved = of('area', { a: 2 });
  t.deepEqual(
    round(moved.values).slice(-4),
    [2, 0, -2, 0],
    'a slider moves the single vertices with the set'
  );
  t.equal(moved.values.length, 7 * 2, 'and the set');
  t.end();
});

test('0973: a slider the mixed polygon reads re-runs only its sweep', t => {
  const ctx = context();
  const r = analyzeAndPlan(
    {
      cells: [
        A,
        {
          id: 'area',
          source: 'polygon(join([ (t, 1 - t^2) : t in -1..1..0.5 ], [(a, 0), (-a, 0)]))',
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const sweep = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep' && s.cellId === 'area');
  t.ok(sweep, 'a sweep');
  if (sweep?.kind === 'cpu-sample-sweep') {
    t.deepEqual(sweep.output, { kind: 'vertices', sets: [{ at: 0, parameters: 1 }] });
    t.ok(
      stagesTriggeredBy(r.value.plan, { kind: 'uniform', symbol: 'def:a' as SymbolId }).includes(
        sweep.id
      ),
      'moving a re-runs the sweep'
    );
  }
  t.match(
    r.value.plan.cells.area.drawing.drawable.reason,
    /for each t in -1\.\.1\.\.0\.5, and vertices at \(a, 0\) and \(-a, 0\)/
  );
  t.end();
});

test('0973: an omitted vertex of the set leaves the single vertices', t => {
  const { of } = evaluate([
    A,
    {
      id: 'p',
      source: 'polygon(join([(5, 5)], [ (t, 0) : t in 0..3..1 ]))',
      display: { omit: 't == 1' },
    } as CellInput,
  ]);
  t.deepEqual(round(of('p').values), [5, 5, 0, 0, 2, 0, 3, 0]);
  t.end();
});

test('0973: what is still refused', t => {
  const ctx = context();
  const cases: [string, string, DiagnosticCode][] = [
    // A path is not a finite list: join and polygon need one (D53 §4, ticket 1344).
    ['cont', 'polygon(join([ (t, t^2) : 0 <= t <= 1 ], [(0, 1)]))', 'step-needed'],
    ['few', 'polygon(join([(0, 0)], [(1, 0)]))', 'wrong-argument'],
  ];
  const r = analyzeAndPlan(
    {
      cells: [
        { id: 'n', source: 'n := 2', slider: { min: 1, max: 4, step: 1 } },
        ...cases.map(([id, source]) => ({ id, source })),
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  // Ticket 1343: a list written in place has a known length, so a
  // polygon in a set may take one.
  const listed = analyzeAndPlan(
    {
      cells: [{ id: 'ok', source: '{ polygon(join([(k, 0)], [(1, 1), (2, 2)])) : k in 1..2..1 }' }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    listed.diagnostics.filter(d => d.severity === 'error'),
    [],
    'a polygon of known vertices in a set'
  );
  for (const [id, source, code] of cases) {
    const errors = r.diagnostics.filter(d => d.cellId === id && d.severity === 'error');
    t.equal(errors.length, 1, `${source}: one error`);
    t.equal(errors[0]?.code, code, `${source}: ${errors[0]?.message}`);
  }
  t.end();
});
