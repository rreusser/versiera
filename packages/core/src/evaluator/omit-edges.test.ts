/** Ticket 0770: `clipOmittedCurve`, the exact `display.omit` edge of a sampled curve. */

import test from 'tape';
import { clipOmittedCurve, OMIT_PARAM_STEPS } from './omit-edges.js';

/** The unit-speed line (t, 0), sampled at the integers 0..n. */
const line = (n: number) => {
  const ts = Array.from({ length: n + 1 }, (_, i) => i);
  return { ts, xs: ts, ys: ts.map(() => 0) };
};
const at = (t: number, out: Float64Array) => {
  out[0] = t;
  out[1] = 0;
};

test('clipOmittedCurve: a hole is cut at its edges, bisected in t', t => {
  const { ts, xs, ys } = line(10);
  // Left out on (2.3, 6.7).
  const c = clipOmittedCurve(ts, xs, ys, [], at, x => x > 2.3 && x < 6.7, 1000);
  t.deepEqual(c.breakBefore, [4], 'two pieces');
  t.deepEqual(c.xs.slice(0, 3), [0, 1, 2], 'the first keeps its samples');
  t.ok(Math.abs(c.xs[3] - 2.3) < 1e-8, `and ends at the edge (${c.xs[3]})`);
  t.ok(Math.abs(c.xs[4] - 6.7) < 1e-8, `the second starts at the other (${c.xs[4]})`);
  t.deepEqual(c.xs.slice(5), [7, 8, 9, 10], 'and keeps the rest');
  t.deepEqual(c.ts, c.xs, 't is increasing, beside the points');
  t.equal(c.evals, 2 * OMIT_PARAM_STEPS, 'each edge costs its bisection steps');
  t.deepEqual([...c.kept], [1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1], 'which samples were drawn');
  t.end();
});

test('clipOmittedCurve: never true, the input unchanged and no curve evaluation', t => {
  const { ts, xs, ys } = line(5);
  const c = clipOmittedCurve(ts, xs, ys, [3], at, () => false, 1000);
  t.deepEqual([c.xs, c.ys, c.breakBefore, c.evals], [xs, ys, [3], 0]);
  t.equal(c.omitEvals, 6, 'one condition per sample');
  t.end();
});

test('clipOmittedCurve: input breaks are kept, and no edge bisects across one', t => {
  const { ts, xs, ys } = line(6);
  // Break before 3; left out at 3 only (from 2.5 to 3.5).
  const c = clipOmittedCurve(ts, xs, ys, [3], at, x => x > 2.5 && x < 3.5, 1000);
  t.deepEqual(c.xs.slice(0, 3), [0, 1, 2], 'the first piece is whole');
  t.equal(c.breakBefore[0], 3, 'broken where the input broke');
  t.ok(Math.abs(c.xs[3] - 3.5) < 1e-8, 'the second starts at the edge after the hole');
  t.equal(c.evals, OMIT_PARAM_STEPS, 'one edge: the other side is a break');
  t.end();
});

test('clipOmittedCurve: past the budget an edge ends at its last drawn sample', t => {
  const { ts, xs, ys } = line(10);
  const c = clipOmittedCurve(ts, xs, ys, [], at, x => x > 2.3 && x < 6.7, 0);
  t.deepEqual(c.xs, [0, 1, 2, 7, 8, 9, 10], 'the samples, without edges');
  t.deepEqual(c.breakBefore, [3]);
  t.equal(c.evals, 0);
  t.end();
});

test('clipOmittedCurve: a point the curve does not draw counts as left out', t => {
  const { ts, xs, ys } = line(4);
  const nan = (t: number, out: Float64Array) => {
    out[0] = t > 2.2 && t < 2.9 ? NaN : t;
    out[1] = 0;
  };
  const c = clipOmittedCurve(ts, xs, ys, [], nan, x => x > 2.5 && x < 3.5, 1000);
  const end = c.xs[3];
  t.ok(end > 2 && end <= 2.2, `the edge stays where the curve is drawn (${end})`);
  t.end();
});
