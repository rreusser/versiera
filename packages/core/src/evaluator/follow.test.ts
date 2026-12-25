/**
 * Ticket 2564: the roots of a polynomial followed along a continuous
 * parameter, one continuous curve a root, through the points where two meet.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { followMembers } from './follow.js';
import { referenceKernels } from './interpret.js';

const ctx = { registry: composeRegistry([]) };
const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
const VIEW = { ranges: { [X]: [-3, 3], [Y]: [-2, 2] }, pixels: { [X]: 600, [Y]: 400 } } as const;

/** The polylines cell `c` draws, with its attributes cut the same way. */
function lines(cells: CellInput[], set: Record<string, number> = {}, reference = false) {
  const input = { cells, axes: ['x', 'y'], complex: 'z' } as const;
  const r = compileProgram(input, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  const { plan, program } = analyzeAndPlan(input, ctx).value;
  const ev = reference
    ? createEvaluatorFromKernels(plan, referenceKernels(plan, program, ctx))
    : createEvaluator(r.value, ctx);
  for (const [name, v] of Object.entries(set)) ev.setUniform(`def:${name}` as SymbolId, v);
  const out = ev.run(ev.all(), VIEW).sets[ev.plan.cells.c.stages.at(-1)!]!;
  const starts = [0, ...out.breakBefore, out.xs.length];
  const cut = (v: ArrayLike<number>) =>
    starts.slice(1).map((end, k) => Array.from(v).slice(starts[k], end));
  return {
    out,
    xs: cut(out.xs),
    ys: cut(out.ys),
    ts: cut(out.parameters!),
    attributes: Object.fromEntries(
      Object.entries(out.attributes ?? {}).map(([k, v]) => [k, cut(v)])
    ),
  };
}

/** The longest step of any polyline. */
const longest = (l: { xs: number[][]; ys: number[][] }) =>
  Math.max(
    ...l.xs.flatMap((xs, k) =>
      xs.slice(1).map((x, i) => Math.hypot(x - xs[i], l.ys[k][i + 1] - l.ys[k][i]))
    )
  );

test('2564: one continuous curve per root', t => {
  for (const reference of [false, true]) {
    const l = lines(
      [{ id: 'c', source: '{ r : 0 <= t <= 1, r in roots(z^5 - z + t) }' }],
      {},
      reference
    );
    t.equal(l.xs.length, 5, 'five curves');
    t.ok(longest(l) < 0.1, `with no jump: ${longest(l)}`);
    for (const [k, ts] of l.ts.entries()) {
      t.ok(ts[0] === 0 && ts.at(-1) === 1, `curve ${k} runs from t = 0 to t = 1`);
    }
    const off = Math.max(
      ...l.xs.flatMap((xs, k) =>
        xs.map((x, i) => {
          const y = l.ys[k][i];
          // z^5 - z + t
          const [a, b] = [x * x - y * y, 2 * x * y];
          const [c, d] = [a * a - b * b, 2 * a * b];
          return Math.hypot(c * x - d * y - x + l.ts[k][i], c * y + d * x - y);
        })
      )
    );
    t.ok(off < 1e-6, `every point a root at its own t: ${off}`);
    t.ok(l.out.evals < 4000, `${l.out.evals} evaluations`);
  }
  t.end();
});

test('2564: through a double root, a crossing, and a root that comes from infinity', t => {
  // ±i√(1/2 − t), then ±√(t − 1/2): the curves turn the corner at 0.
  const corner = lines([{ id: 'c', source: '{ r : 0 <= t <= 1, r in roots(z^2 - t + 1/2) }' }]);
  t.equal(corner.xs.length, 2);
  t.ok(longest(corner) < 0.1, `${longest(corner)}`);
  // (z − t)(z + t): straight through each other, not bounced.
  const cross = lines([
    { id: 'c', source: '{ (t, re(r)) : -1 <= t <= 1, r in roots((z - t)*(z + t)) }' },
  ]);
  t.deepEqual(
    cross.ys.map(ys => [ys[0], ys.at(-1)].map(v => Math.round(v!))),
    [
      [-1, 1],
      [1, -1],
    ]
  );
  // (z² − t)²: each root twice, and (z − 1)(z² + t): one that does not move.
  const twice = lines([{ id: 'c', source: '{ r : 0 <= t <= 1, r in roots((z^2 - t)^2) }' }]);
  t.equal(twice.xs.length, 4);
  t.ok(twice.out.evals < 20000, `${twice.out.evals} evaluations`);
  t.equal(
    lines([{ id: 'c', source: '{ (t, re(r)) : 0 <= t <= 1, r in roots((z - 1)*(z^2 + t)) }' }]).xs
      .length,
    3
  );
  // t·z² + z − 1: at t = 0 one root, and the other has gone to infinity.
  const lost = lines([
    { id: 'c', source: '{ (t, re(r)) : 0 <= t <= 1, r in roots(t*z^2 + z - 1) }' },
  ]);
  const kept = lost.ts.findIndex(ts => ts[0] === 0);
  t.ok(Math.abs(lost.ys[kept][0] - 1) < 1e-9, 'the root at 1 is kept');
  t.ok(Math.abs(lost.ys[kept].at(-1)! - (Math.sqrt(5) - 1) / 2) < 1e-9, 'and followed');
  t.end();
});

test('2564: other clauses, functions of the roots, and a slider', t => {
  const count = (source: string, more: CellInput[] = []) =>
    lines([...more, { id: 'c', source }]).xs.length;
  t.equal(count('{ r : 0 <= t <= 1, b in [1, 2], r in roots(z^3 - b*z + t) }'), 6);
  t.equal(count('{ r : b in 1..2, 0 <= t <= 1, r in roots(z^3 - b*z + t) }'), 6);
  t.equal(count('{ 2*r + 1 : 0 <= t <= 1, r in roots(z^3 + t) }'), 3);
  t.equal(count('{ w : 0 <= t <= 1, w in 2*roots(z^3 + t) + 1 }'), 3);
  t.equal(
    count('{ r : 0 <= t <= 1, r in P(t) }', [{ id: 'p', source: 'P(t) := roots(z^3 + t)' }]),
    3
  );
  t.equal(count('{ r + s : 0 <= t <= 1, r in roots(z^2 + t), s in roots(z^2 - t) }'), 4);
  // The second set's order follows the first's root.
  const chained = lines([
    { id: 'c', source: '{ s : 0 <= t <= 1, r in roots(z^2 + t + i), s in roots(z^2 - r) }' },
  ]);
  t.equal(chained.xs.length, 4);
  t.ok(longest(chained) < 0.1, `${longest(chained)}`);

  const A = { id: 'a', source: 'a := 1', slider: { min: 0, max: 3 } };
  const moved = lines([A, { id: 'c', source: '{ r : 0 <= t <= a, r in roots(z^2 - t + 1) }' }], {
    a: 2,
  });
  t.equal(moved.xs.length, 2);
  t.ok(Math.abs(Math.max(...moved.xs.flat()) - 1) < 1e-9, 'it follows the slider');
  t.end();
});

test('2564: what combines all the roots reads them at each parameter', t => {
  const at = (source: string) => {
    const l = lines([{ id: 'c', source }]);
    return l.ys.map(ys => ys.at(-1)!.toFixed(6));
  };
  t.deepEqual(at('{ (t, sum(roots(z^2 - 3*t*z + t))) : 0 <= t <= 1 }'), ['3.000000']);
  t.deepEqual(at('{ (t, max(re(roots(z^2 - 4*t)))) : 0 <= t <= 1 }'), ['2.000000']);
  t.deepEqual(at('{ (t, length(roots(z^3 + t))) : 0 <= t <= 1 }'), ['3.000000']);
  t.end();
});

test('2564: the curves’ members, one a root', t => {
  const { out } = lines([{ id: 'c', source: '{ r : 0 <= t <= 1, r in roots(z^5 - z + t) }' }]);
  const ends = [...out.breakBefore, out.xs.length];
  t.deepEqual(
    ends.map(end => out.members![end - 1]),
    [0, 1, 2, 3, 4]
  );
  t.end();
});

test('2564: followMembers alone', t => {
  const run = (f: (t: number) => number[], range: [number, number] = [0, 1]) =>
    followMembers((s, out) => out.set(f(s)), range, {
      count: f(0).length,
      width: 1,
      grid: 16,
      budget: 2000,
    });
  const sorted = (v: number[]) => v.sort((a, b) => a - b);
  const swap = run(s => sorted([s, 0.6 - s]));
  t.deepEqual([...swap(0)], [0, 1]);
  t.deepEqual([...swap(1)], [1, 0], 'crossed once');
  t.deepEqual([...swap(0.1)], [0, 1], 'between knots, before');
  t.deepEqual([...swap(0.9)], [1, 0], 'and after');
  // ±√(s² + 10⁻⁶) with s from −1/2: they come close and turn back.
  const near = run(s => {
    const y = Math.hypot(s - 0.5, 1e-3);
    return [-y, y];
  });
  t.deepEqual([...near(1)], [0, 1], 'a near miss is not a crossing');
  t.deepEqual([...run(() => [2, 2, 2])(0.3)].sort(), [0, 1, 2], 'equal throughout');
  t.deepEqual([...run(() => [NaN, 1])(0.3)], [0, 1], 'one with no value');
  t.deepEqual([...run(s => sorted([s, 1 - s]), [1, 1])(1)], [0, 1], 'an empty range');
  t.end();
});
