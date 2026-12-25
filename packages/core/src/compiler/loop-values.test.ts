/**
 * Ticket 2641: a value is computed at the depth of what it reads. In a
 * loop inside a loop, what reads only the inner one's index is written to
 * an array once, and what reads neither is computed before both. Every
 * value is what it was, and work that a branch leaves out stays out.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';

const ctx = { registry: composeRegistry([]) };

const N: CellInput = { id: 'n', source: 'n := 4', slider: { min: 0, max: 9 } };
const W: CellInput = { id: 'w', source: 'w := 0.5', slider: { min: 0, max: 2 } };

/** The x of a drawn point `(source, 0)`, its slider `n` moved through `ns`; NaN where none is drawn. */
function values(source: string, ns: number[] = [4], more: CellInput[] = []) {
  const cells = [N, W, ...more, { id: 'p', source: `(${source}, 0)` }];
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  if (errors.length > 0) return { out: ns.map(() => NaN), errors, source: '' };
  const ev = createEvaluator(r.value, ctx);
  const stage = r.value.plan.stages.find(s => s.kind === 'cpu-uniforms')!;
  const code = r.value.code[stage.id];
  const point = r.value.plan.stages.find(s => s.kind === 'cpu-points')!;
  const { offsets } = slotLayout(r.value.plan);
  const out = ns.map(n => {
    ev.setUniform(symbolId('def:n'), n);
    ev.run(ev.all(), { ranges: {} });
    const at = point.kind === 'cpu-points' ? point.points[0] : undefined;
    const x = at && 'x' in at ? at.x : undefined;
    return x?.kind === 'slot' ? ev.slots[offsets[x.slot]] : NaN;
  });
  return { out, errors, source: code?.kind === 'js' ? code.source : '' };
}

const sum = (n: number, f: (k: number) => number) =>
  Array.from({ length: Math.max(0, n) }, (_, k) => f(k)).reduce((a, b) => a + b, 0);

/** The body of the innermost loop: what runs most often. */
const innermost = (source: string) => {
  const at = source.lastIndexOf('for (let');
  return source.slice(at, source.indexOf('__steps.left -=', at));
};

test('2641: the values of nested loops, for each n while the kernel is kept', t => {
  const X: CellInput = { id: 'X', source: 'X := [ cos(k + w) : k in 0..n - 1 ]' };
  const x = (k: number) => Math.cos(k + 0.5);
  const cases: [string, (n: number) => number, CellInput[]?][] = [
    ['sum(sum(X[j] * X[m], m in 0..n - 1), j in 0..n - 1)', n => sum(n, x) ** 2, [X]],
    [
      'sum(sum(if(m == j, 1, X[j] - X[m])^2, m in 0..n - 1), j in 0..n - 1)',
      n => sum(n, j => sum(n, m => (m === j ? 1 : x(j) - x(m)) ** 2)),
      [X],
    ],
    // Three deep: the middle loop's values, and the inner one's.
    [
      'sum(sum(sum(sin(a) * cos(b) * exp(-c) + a * b, c in 0..n - 1), b in 0..2), a in 0..3)',
      n => sum(4, a => sum(3, b => sum(n, c => Math.sin(a) * Math.cos(b) * Math.exp(-c) + a * b))),
    ],
    // An inner range that reads the outer index has no array.
    [
      'sum(sum(sin(j) * sqrt(k), j in 0..k), k in 0..n - 1)',
      n => sum(n, k => sum(k + 1, j => Math.sin(j) * Math.sqrt(k))),
    ],
    // A step other than 1, and an inner sum that reads nothing outside.
    [
      'sum(sum(cos(j) / (k + 1), j in 0..2..0.5) + sum(sin(q), q in 0..5), k in 0..n - 1)',
      n => sum(n, k => sum(5, j => Math.cos(j / 2) / (k + 1)) + sum(6, Math.sin)),
    ],
    [
      'sum(prod(1 + cos(j) / (k + 2), j in 0..3), k in 0..n - 1)',
      n => sum(n, k => [0, 1, 2, 3].reduce((p, j) => p * (1 + Math.cos(j) / (k + 2)), 1)),
    ],
  ];
  const ns = [4, 0, 1, 9, 2];
  for (const [source, want, more] of cases) {
    const { out, errors } = values(source, ns, more);
    t.deepEqual(errors, [], `${source}: no error`);
    ns.forEach((n, i) => {
      const w = want(n);
      t.ok(Math.abs(out[i] - w) <= 1e-12 * (1 + Math.abs(w)), `${source}, n = ${n}: ${out[i]}`);
    });
  }
  t.end();
});

test('2641: an index that is not one of the list’s is still undefined', t => {
  const X: CellInput = { id: 'X', source: 'X := [ cos(k + w) : k in 0..n - 1 ]' };
  for (const [name, source, finite] of [
    ['a counter in range', 'sum(sum(X[m] + j, m in 0..3), j in 0..2)', [false, true, true]],
    ['a counter from below', 'sum(sum(X[m - 1] + j, m in 0..3), j in 0..2)', [false, false, false]],
    ['not whole', 'sum(sum(X[m / 2] + j, m in 0..2), j in 0..2)', [false, false, false]],
  ] as const) {
    const { out } = values(source, [3, 4, 9], [X]);
    t.deepEqual(out.map(Number.isFinite), finite, `${name}: n = 3, 4, 9`);
  }
  t.end();
});

test('2641: the innermost loop holds only what changes in it', t => {
  const { source } = values('sum(sum(cos(m) * sin(j) + exp(w), m in 0..n), j in 0..n)');
  t.notOk(/cos\(|sin\(|exp\(/.test(innermost(source)), 'no function is called there');
  const own = values('sum(sum(cos(m * j), m in 0..n), j in 0..n)').source;
  t.ok(/cos\(/.test(innermost(own)), 'what reads both indexes is computed there');
  t.end();
});

test('2641: a loop in a branch that is not taken is not run', t => {
  // Ten thousand times a million steps, were the branch taken.
  const { out, errors } = values(
    'sum(sum(if(k < 0, sum(sin(q), q in 0..1000000), 1), j in 0..n), k in 0..9999)',
    [4]
  );
  t.deepEqual(errors, [], 'no error');
  t.equal(out[0], 50000, 'the steps were not spent');
  const { source } = values('sum(if(k > n, sum(sin(q), q in 0..9), k), k in 0..n)');
  const loop = source.indexOf('for (let');
  t.notOk(source.slice(0, loop).includes('sin('), 'nor moved before the loop around it');
  t.end();
});

test('2641: complex sums, and a function called twice with its own index', t => {
  const { out, errors } = values('abs(sum(sum(exp(1i * j) * cos(m), m in 0..3), j in 0..n))', [4]);
  t.deepEqual(errors, [], 'no error');
  const re = sum(5, Math.cos) * sum(4, Math.cos);
  const im = sum(5, Math.sin) * sum(4, Math.cos);
  t.ok(Math.abs(out[0] - Math.hypot(re, im)) < 1e-12, `a complex sum of sums: ${out[0]}`);
  const S: CellInput = { id: 'S', source: 'S(m, u) := sum(cos(k) * u, k in 0..m)' };
  const twice = values('sum(S(2, j) + S(n, j) + S(2, S(3, j)), j in 0..3)', [4], [S]);
  const s = (m: number, u: number) => sum(m + 1, k => Math.cos(k) * u);
  const want = sum(4, j => s(2, j) + s(4, j) + s(2, s(3, j)));
  t.ok(Math.abs(twice.out[0] - want) < 1e-12, `one index, several ranges: ${twice.out[0]}`);
  t.end();
});
