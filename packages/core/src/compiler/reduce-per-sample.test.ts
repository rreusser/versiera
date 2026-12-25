/**
 * Ticket 1364 (D53 §6): a `sum` or `prod` whose range reads the axes or a
 * set's parameter. Each sample's loop counts its own terms, on JS and on
 * the GPU. And a list of graphs whose members read the axes.
 */

import test from 'tape';
import { symbolId } from '../analysis/symbols.js';
import type { CellInput } from '../analysis/input.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';
import { parseWgsl } from './wgsl-interpreter.js';

const ctx = { registry: composeRegistry([]) };

const compile = (cells: CellInput[]) => {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  return { compiled: r.value, diagnostics: r.diagnostics, errors };
};

/** Each curve the last cell draws over x in `range`, as its finite points. */
function curves(cells: CellInput[], range: [number, number]) {
  const { compiled, errors } = compile(cells);
  const ev = createEvaluator(compiled, ctx);
  const result = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: range } });
  const stage = compiled.plan.stages.find(s => s.kind === 'cpu-sample-curve');
  const c = stage && result.curves[stage.id];
  if (!c) return { errors, members: [] };
  const xs = [...c.xs];
  // A family's members each sweep x from the left.
  const members: [number, number][][] = [];
  xs.forEach((x, i) => {
    if (i === 0 || x < xs[i - 1]) members.push([]);
    if (Number.isFinite(c.ys[i])) members[members.length - 1].push([x, c.ys[i]]);
  });
  return { errors, members };
}

const total = (from: number, to: number, step: number, f: (k: number) => number) => {
  let s = 0;
  for (let i = 0; from + i * step <= to + 1e-9; i++) s += f(from + i * step);
  return s;
};

test('1364: a range that reads x has its own count at each sample', t => {
  const cases: [string, (x: number) => number][] = [
    ['sum(k, k in 1..x)', x => total(1, x, 1, k => k)],
    ['sum(k, k in x..5)', x => total(x, 5, 1, k => k)],
    ['sum(x^k, k in 0..floor(x))', x => total(0, Math.floor(x), 1, k => x ** k)],
    ['sum(k, k in 0..3..x + 1)', x => total(0, 3, x + 1, k => k)],
    ['sum([ k^2 : k in 1..x ])', x => total(1, x, 1, k => k * k)],
    ['sum(sum(j, j in 1..k), k in 1..x)', x => total(1, x, 1, k => (k * (k + 1)) / 2)],
    ['sum(j, j in 1..x, j % 2 == 1)', x => total(1, x, 2, k => k)],
    ['length(1..x)', x => Math.max(0, Math.floor(x))],
  ];
  for (const [source, want] of cases) {
    const { errors, members } = curves([{ id: 'c', source: `y = ${source}` }], [0.05, 4.95]);
    t.deepEqual(errors, [], `${source}: no error`);
    t.equal(members.length, 1, `${source}: one curve`);
    // Off the steps, where both sides round the same way.
    const points = (members[0] ?? []).filter(([x]) => Math.abs(x - Math.round(x)) > 1e-3);
    t.ok(points.length > 50, `${source}: sampled`);
    const off = points.find(([x, y]) => Math.abs(y - want(x)) > 1e-6 * (1 + Math.abs(y)));
    t.equal(off, undefined, `${source}: every sample agrees`);
  }
  t.end();
});

test('1364: an empty range leaves 0 or 1, and one past the cap NaN', t => {
  const at = (source: string, x: number) => {
    const { members } = curves([{ id: 'c', source: `y = ${source}` }], [x, x + 0.1]);
    return members[0]?.[0]?.[1];
  };
  t.equal(at('sum(k, k in 1..x)', -3), 0, 'no terms: 0');
  t.equal(at('prod(k, k in 1..x)', -3), 1, 'no factors: 1');
  t.equal(at('sum(k, k in 1..x)', 1e6), undefined, 'more than 65536 terms: not drawn');
  t.end();
});

test('1364: a field whose range reads the point, on the GPU', t => {
  const { compiled, errors } = compile([
    { id: 'f', source: 'sum(z^k, k in 0..floor(5 * abs(z)))' },
    { id: 'g', source: 'sum(1, k in 1..x^2 + y^2)' },
  ]);
  t.deepEqual(errors, []);
  const shaderOf = (id: string) => {
    const code = compiled.code[compiled.plan.cells[id].stages[0]];
    if (code.kind !== 'wgsl') throw new Error(`${id} is not a GPU stage`);
    return parseWgsl(code.module);
  };
  const f = shaderOf('f');
  for (const [x, y] of [
    [0.05, 0.1],
    [0.5, -0.3],
    [-0.9, 0.7],
  ]) {
    let [re, im, pr, pi] = [0, 0, 1, 0];
    for (let k = 0; k <= Math.floor(5 * Math.hypot(x, y)); k++) {
      [re, im] = [re + pr, im + pi];
      [pr, pi] = [pr * x - pi * y, pr * y + pi * x];
    }
    const w = f.call('versiera_field', [{ x, y }], {}) as { x: number; y: number };
    t.ok(Math.abs(w.x - re) < 1e-6 && Math.abs(w.y - im) < 1e-6, `z = ${x} + ${y}i`);
  }
  const g = shaderOf('g');
  t.equal(g.call('versiera_field', [{ x: 1.5, y: 1.5 }], {}), 4, 'floor(4.5) terms');
  t.equal(g.call('versiera_field', [{ x: 0.1, y: 0.1 }], {}), 0, 'none');
  t.end();
});

test("1364: a range that reads a set's parameter", t => {
  for (const source of [
    '{ (t, sum(k, k in 1..t)) : 0 <= t <= 5 }',
    '{ (n, sum(1 / k, k in 1..n)) : n in 1..10 }',
    '{ circle((n, 0), sum(0.1, k in 1..n)) : n in 1..3 }',
    '{ y = sum(cos(k * x), k in 1..n) : n in 1..4 }',
  ]) {
    t.deepEqual(compile([{ id: 'c', source }]).errors, [], source);
  }
  const { members } = curves(
    [{ id: 'c', source: '{ y = sum(k * x, k in 1..n) : n in 1..3 }' }],
    [0, 1]
  );
  t.deepEqual(
    members.map(m => Math.round(m[m.length - 1][1] * 1e6) / 1e6),
    [1, 3, 6],
    'each curve sums its own number of terms'
  );
  t.end();
});

test('1364: a list of graphs whose members read x draws each member', t => {
  for (const [source, want] of [
    ['y = [x^2, x]', [4, 2]],
    ['y = {x^2, 1}', [4, 1]],
    ['y = 2 * [sin(x), x + 1]', [2 * Math.sin(2), 6]],
    ['y = [sum(k, k in 1..x + 0.5), x]', [3, 2]],
    ['y = [min([ k * x : k in 1..3 ]), x^3]', [2, 8]],
  ] as [string, number[]][]) {
    const { errors, members } = curves([{ id: 'c', source }], [0, 2]);
    t.deepEqual(errors, [], `${source}: no error`);
    const ends = members.map(m => m[m.length - 1][1]).sort((a, b) => a - b);
    const sorted = [...want].sort((a, b) => a - b);
    t.ok(
      ends.length === want.length && ends.every((y, i) => Math.abs(y - sorted[i]) < 1e-6),
      `${source}: ends at ${ends.join(', ')}`
    );
  }
  const named = curves(
    [
      { id: 'A', source: 'A := [x^2, x]' },
      { id: 'c', source: 'y = A' },
    ],
    [0, 2]
  );
  t.deepEqual(named.errors, [], 'a named list: no error');
  t.equal(named.members.length, 2, 'a named list: two curves');
  t.end();
});

test('1364: a loop over a collection is described without an index nobody wrote', t => {
  const reason = (source: string) =>
    compile([{ id: 'c', source }]).diagnostics.find(d => d.severity === 'info')?.message ?? '';
  t.match(reason('y = sum([ k : k in 1..x ])'), /; its sum runs as a loop$/);
  t.match(reason('y = min([ k * x : k in 1..x ])'), /; its min runs as a loop$/);
  t.match(reason('y = sum(k, k in 1..x)'), /; its sum over k in 1\.\.x runs as a loop$/);
  t.end();
});
