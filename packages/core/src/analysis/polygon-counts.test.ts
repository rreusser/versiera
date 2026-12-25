/**
 * Ticket 1931: polygons of a set or a list with a number of vertices each,
 * or one that follows a slider through a `join`. Every polygon of a list
 * written out is drawn, not the first alone.
 */

import test from 'tape';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const N: CellInput = { id: 'n', source: 'n := 3', slider: { min: 1, max: 9, step: 1 } };

/** Each polygon's vertices as flat numbers, with `n` at each value given. */
function polygons(source: string, ns: number[] = [3], more: CellInput[] = []) {
  const cells = [N, ...more, { id: 'c', source }];
  const { value, diagnostics } = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
  const reason = diagnostics.find(d => d.cellId === 'c' && d.severity === 'info')?.message ?? '';
  const ev = createEvaluator(value, ctx);
  ev.run(ev.all(), { ranges: {} });
  const at = ns.map(n => {
    ev.setUniform(symbolId('def:n'), n);
    const out = ev.run(ev.all(), { ranges: {} }).drawings[value.plan.cells.c.stages.at(-1)!];
    return Array.from({ length: out.count }, (_, i) =>
      Array.from(
        out.values.subarray(out.starts[i], out.starts[i + 1]),
        v => Math.round(v * 1e6) / 1e6 + 0
      )
    );
  });
  return { errors, reason, at };
}

/** `[0, f(0), 1, f(1), …]` for `m` in `a..b`. */
const run = (a: number, b: number, f: (m: number) => number) =>
  Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => [a + i, f(a + i)]).flat();

test('1931: a vertex range that reads the set parameter', t => {
  const one = polygons('{ polygon([ (m, j) : m in 0..j ]) : j in 2..3 }');
  t.deepEqual(one.errors, []);
  t.deepEqual(one.at[0], [run(0, 2, () => 2), run(0, 3, () => 3)]);
  t.match(one.reason, /^a set of 2 polygons, one per j in 2\.\.3/);
  t.notOk(/loop/.test(one.reason), 'no loop the reader did not write');

  const two = polygons('{ polygon([ (m, a + b) : m in 0..a * b ]) : a in 2..3, b in 1..2 }');
  t.deepEqual(two.errors, []);
  t.deepEqual(
    two.at[0],
    [
      [2, 1],
      [2, 2],
      [3, 1],
      [3, 2],
    ].map(([a, b]) => run(0, a * b, () => a + b)),
    'two parameters'
  );

  const listed = polygons('{ polygon([ (m, p) : m in 1..k ]) : (p, k) in [(7, 3), (8, 5)] }');
  t.deepEqual(listed.at[0], [run(1, 3, () => 7), run(1, 5, () => 8)], 'a pattern over a list');
  t.end();
});

test('1931: the counts follow a slider', t => {
  const set = polygons('{ polygon([ (m, j) : m in 0..j ]) : j in 2..n }', [3, 5, 1]);
  t.deepEqual(set.errors, []);
  t.deepEqual(
    set.at.map(ps => ps.length),
    [2, 4, 0]
  );
  t.deepEqual(
    set.at[1][3],
    run(0, 5, () => 5),
    'j = 5 has six vertices'
  );

  const join = polygons(
    '{ polygon(join([ (j, k * j) : j in 1..n ], [(0, 9)])) : k in 1..2 }',
    [3, 4]
  );
  t.deepEqual(join.errors, []);
  t.deepEqual(
    join.at,
    [3, 4].map(n => [1, 2].map(k => [...run(1, n, j => k * j), 0, 9])),
    'the point after the stepped list comes last'
  );
  t.end();
});

test('1931: a function that returns a polygon, a condition, a list', t => {
  const f: CellInput = { id: 'f', source: 'f(k) := polygon([ (m, k) : m in 0..k ])' };
  t.deepEqual(polygons('{ f(k) : k in 2..3 }', [3], [f]).at[0], [
    run(0, 2, () => 2),
    run(0, 3, () => 3),
  ]);
  t.deepEqual(polygons('{ polygon([ (m, j) : m in 0..6, m % j == 0 ]) : j in 1..2 }').at[0], [
    run(0, 6, () => 1),
    [0, 2, 2, 2, 4, 2, 6, 2],
  ]);
  t.match(polygons('[ polygon([ (m, j) : m in 0..j ]) : j in 2..3 ]').reason, /^a list of 2/);
  t.end();
});

test('1931: a list of polygons written out draws each of them', t => {
  const square = [0, 0, 1, 0, 1, 1, 0, 1];
  const written = 'polygon([(0, 0), (1, 0), (1, 1), (0, 1)])';
  const fixed = polygons(`[polygon([ (j, j^2) : j in 1..3 ]), ${written}]`);
  t.deepEqual(fixed.errors, []);
  t.deepEqual(fixed.at[0], [run(1, 3, j => j * j), square], 'a constant range');
  t.match(fixed.reason, /^a list of 2 polygons/);
  const moving = polygons(`{${written}, polygon([ (j, j^2) : j in 1..n ])}`, [3, 5]);
  t.deepEqual(
    moving.at,
    [3, 5].map(n => [square, run(1, n, j => j * j)]),
    'a range that follows a slider, in a set'
  );
  const complex = polygons(`[polygon([ j + i * j^2 : j in 1..3 ]), ${written}]`);
  t.deepEqual(complex.errors, []);
  t.deepEqual(complex.at[0], [run(1, 3, j => j * j), square], 'complex vertices beside pairs');
  t.end();
});
