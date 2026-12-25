/**
 * Ticket 2500: a set of polygons whose vertices are one stepped list,
 * `{ polygon([ (m, f(j, m)) : m in 0..N ]) : j in 0..5 }`, is one sweep
 * over the set's parameter and the vertices': one polygon per member. Its
 * plan does not grow with `N`; before, every vertex was a node of its own,
 * and a few hundred of them took seconds to plan.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from './input.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { SymbolId } from './symbols.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const A: CellInput = { id: 'a', source: 'a := 1', slider: { min: 0, max: 3 } };
const round = (v: ArrayLike<number>) => Array.from(v, x => Math.round(x * 1e9) / 1e9 + 0);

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

const humps = (n: number) =>
  `{ polygon([ (m / ${n}, a * j * (m / ${n}) * (1 - m / ${n})) : m in 0..${n} ]) : j in 1..3 }`;

test('2500: a set of polygons over one stepped list is one sweep', t => {
  const { compiled, of } = evaluate([A, { id: 'p', source: humps(2) }]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const stage = compiled.value.plan.stages.find(
    s => s.kind === 'cpu-sample-sweep' && s.cellId === 'p'
  );
  t.deepEqual(
    stage?.kind === 'cpu-sample-sweep' ? stage.output : undefined,
    { kind: 'vertices', polygons: 1 },
    'one polygon per member of the set'
  );
  const out = of('p');
  t.equal(out.count, 3, 'three polygons');
  t.deepEqual(out.starts, [0, 6, 12, 18], 'three vertices each');
  t.deepEqual(
    round(out.values.subarray(6, 12)),
    [0, 0, 0.5, 0.5, 1, 0],
    'polygon 2: j = 2 at m = 0, 1, 2'
  );
  t.deepEqual(round(of('p', { a: 2 }).values.subarray(6, 12)), [0, 0, 0.5, 1, 1, 0], 'a slider');
  t.end();
});

test('2500: the plan does not grow with the number of vertices', t => {
  const size = (n: number) => {
    const { compiled } = evaluate([A, { id: 'p', source: humps(n) }]);
    return JSON.stringify(compiled.value.code).length + compiled.value.plan.slots.length;
  };
  // The same code but for the literals' digits.
  t.ok(size(200) - size(10) < 20, `10 and 200 vertices: the same code (${size(10)}, ${size(200)})`);
  t.end();
});

test('2500: a per-polygon display varies over the set', t => {
  const { compiled, of } = evaluate([
    A,
    {
      id: 'p',
      source: humps(4),
      display: { 'polygon-fill-opacity': 'j / 4' },
      perSample: { polygon: ['polygon-fill-opacity'] },
    },
  ]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const out = of('p');
  t.equal(out.count, 3, 'three polygons');
  const opacity = out.attributes?.['polygon-fill-opacity'];
  t.deepEqual(round(opacity ?? []), [0.25, 0.5, 0.75], 'one value per polygon');
  t.end();
});

test('2500: a vertex count a slider moves is the same for every polygon', t => {
  const n: CellInput = { id: 'n', source: 'n := 2', slider: { min: 1, max: 9 } };
  const { compiled, of } = evaluate([
    n,
    { id: 'p', source: '{ polygon([ (m, j) : m in 0..n ]) : j in 1..2 }' },
  ]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  t.deepEqual(of('p').starts, [0, 6, 12], 'three vertices each');
  t.deepEqual(of('p', { n: 4 }).starts, [0, 10, 20], 'five each after the slider moves');
  t.end();
});
