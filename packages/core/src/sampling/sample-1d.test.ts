/**
 * Ticket 0192: a sampled curve reaches the edge of its domain.
 *
 * Uniform samples of `sqrt(4 - x*x)` stop at the last grid point inside
 * [-2, 2], short of ±2, where the curve is steep; `log(x)` stops at the
 * first grid point right of 0, far above the bottom of the view.
 * `sampleFunction1D` bisects between each finite/non-finite neighbor
 * pair so the sample set includes a point on the domain edge.
 */

import test from 'tape';
import { sampleFunction1D } from './sample-1d.js';

function finite(xs: Float64Array, ys: Float64Array): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(ys[i])) out.push([xs[i], ys[i]]);
  return out;
}

test('sampleFunction1D - uniform samples are kept, in order', t => {
  const { xs, ys } = sampleFunction1D(x => x * x, [-2, 2], 5);
  t.deepEqual(Array.from(xs), [-2, -1, 0, 1, 2]);
  t.deepEqual(Array.from(ys), [4, 1, 0, 1, 4]);
  t.end();
});

test('sampleFunction1D - semicircle reaches y = 0 at x = ±2 (0192)', t => {
  // The circle example's sample window: 3× a 7-wide view, 4800 samples.
  const { xs, ys } = sampleFunction1D(x => Math.sqrt(4 - x * x), [-10.5, 10.5], 4800);
  const pts = finite(xs, ys);
  const first = pts[0];
  const last = pts[pts.length - 1];
  t.ok(Math.abs(first[0] + 2) < 1e-12, `first finite x ${first[0]} is at -2`);
  t.ok(Math.abs(last[0] - 2) < 1e-12, `last finite x ${last[0]} is at 2`);
  t.ok(first[1] < 1e-6, `first finite y ${first[1]} is ~0`);
  t.ok(last[1] < 1e-6, `last finite y ${last[1]} is ~0`);
  for (let i = 1; i < xs.length; i++) {
    if (!(xs[i] > xs[i - 1])) {
      t.fail(`xs not strictly increasing at ${i}`);
      break;
    }
  }
  t.end();
});

test('sampleFunction1D - log(x) reaches far below the view near x = 0 (0192)', t => {
  const { xs, ys } = sampleFunction1D(Math.log, [-3, 3], 600);
  const pts = finite(xs, ys);
  t.ok(pts[0][0] > 0, 'no finite sample at x <= 0');
  t.ok(pts[0][1] < -30, `lowest y ${pts[0][1]} is far below any default view`);
  t.end();
});

test('sampleFunction1D - an all-finite curve gains no extra samples', t => {
  const { xs } = sampleFunction1D(Math.sin, [-5, 5], 101);
  t.equal(xs.length, 101);
  t.end();
});
