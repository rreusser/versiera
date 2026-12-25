/** The points of `join(L, M)` where a length is known only when the plot runs (D53 §1, ticket 2490). */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const CELLS = [
  { id: 'n', source: 'n := 2', slider: { min: 0, max: 5, step: 1 } },
  { id: 'L', source: 'L := [ (j, 1) : j in 1..n ]' },
];

/** What `source` draws as `n` takes each value, with one compile. */
function drawn(source: string, ns: readonly number[], generalPaths = false) {
  const r = compileProgram(
    {
      cells: [...CELLS, { id: 'c', source }],
      axes: ['x', 'y'],
      complex: 'z',
      ...(generalPaths ? { options: { generalPaths } } : {}),
    },
    ctx
  );
  const ev = createEvaluator(r.value, ctx);
  const stage = r.value.plan.cells.c.stages.at(-1)!;
  let set = ev.run(ev.all(), { ranges: {} }).sets[stage];
  return {
    errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    reason: r.value.plan.cells.c.drawing.drawable.reason,
    points: ns.map(n => {
      set = ev.run(ev.setUniform(symbolId('def:n'), n), { ranges: {} }).sets[stage] ?? set;
      return [...set.xs].map((x, k) => [x, set.ys[k]]);
    }),
  };
}

test('2490: a joined list whose length follows a slider draws its points in order', t => {
  const cases: [string, (row: number[][]) => number[][]][] = [
    ['join([(0, 0)], L)', row => [[0, 0], ...row]],
    ['join(L, [(9, 9)], L)', row => [...row, [9, 9], ...row]],
    ['join([(0, 0)], L) + (1, 0)', row => [[1, 0], ...row.map(([x, y]) => [x + 1, y])]],
    ['join(L, [ (j, 2) : j in 1..n, j > 1 ])', row => [...row, ...row.slice(1).map(([x]) => [x, 2])]],
    ['join([1 + i], [ j * i : j in 1..n ])', row => [[1, 1], ...row.map(([x]) => [0, x])]],
  ]; // prettier-ignore
  for (const [source, want] of cases) {
    for (const general of [false, true]) {
      const r = drawn(source, [3, 1, 0, 5], general);
      t.deepEqual(r.errors, [], source);
      t.deepEqual(
        r.points,
        [3, 1, 0, 5].map(n => want(Array.from({ length: n }, (_, k) => [k + 1, 1]))),
        `${source}${general ? ', general path' : ''}`
      );
    }
  }
  t.equal(
    drawn('join([(0, 0)], L)', []).reason,
    'a list of points, one per position of join([(0, 0)], L); it follows n'
  );
  t.end();
});
