/**
 * Tickets 0071, 0301 (moved from packages/plot/test/sample-curve.test.ts): curve sampling breaks at discontinuities and refines
 * where the curve bends on screen. `sampleCurve` is pure, so these run
 * without a GPU. Scales match the explicit2D layer: a 640×480 plot
 * showing x ∈ [-5, 5], y ∈ [-5, 5], sampled over the 3× window.
 */

import test from 'tape';
import { sampleCurve, sampleGrid, touchingPoles, type CurveSamples } from './sample-curve.js';

const GRID = 4800;
const EXTRA = 8192;
const RANGE: [number, number] = [-15, 15];
const OPTS = { gridSamples: GRID, maxExtraEvals: EXTRA, pxPerX: 64, pxPerY: 48, ySpan: 10 };

function sample(f: (x: number) => number, opts: Partial<typeof OPTS> = {}): CurveSamples {
  return sampleCurve(f, RANGE, { ...OPTS, ...opts });
}

/** Consecutive pairs that the renderer joins with a segment. */
function* segments(s: CurveSamples): Generator<[number, number]> {
  const breaks = new Set(s.breakBefore);
  for (let i = 0; i + 1 < s.xs.length; i++) if (!breaks.has(i + 1)) yield [i, i + 1];
}

function crosses(s: CurveSamples, at: number): boolean {
  for (const [i, j] of segments(s)) if (s.xs[i] < at && s.xs[j] > at) return true;
  return false;
}

/** Largest |y| on the segment that ends just left of `at`. */
function reachLeft(s: CurveSamples, at: number): number {
  let best = 0;
  for (let i = 0; i < s.xs.length && s.xs[i] < at; i++) best = Math.abs(s.ys[i]);
  return best;
}

function checkShape(t: test.Test, s: CurveSamples): void {
  t.ok(s.evals <= GRID + EXTRA, `evaluations bounded: ${s.evals} ≤ ${GRID + EXTRA}`);
  t.ok(s.xs.length <= s.evals, `points ≤ evaluations (${s.xs.length})`);
  let increasing = true;
  let finite = true;
  for (let i = 0; i < s.xs.length; i++) {
    if (i > 0 && !(s.xs[i] > s.xs[i - 1])) increasing = false;
    if (!Number.isFinite(s.ys[i])) finite = false;
  }
  t.ok(increasing, 'xs strictly increasing');
  t.ok(finite, 'ys all finite');
}

test('sampleCurve - sin(x) is smooth: no breaks, no refinement', t => {
  const s = sample(Math.sin);
  checkShape(t, s);
  t.equal(s.breakBefore.length, 0, 'no breaks');
  t.equal(s.evals, GRID, 'no evaluations beyond the grid');
  t.end();
});

test('sampleCurve - tan(x) breaks at every pole and runs up to it', t => {
  const s = sample(Math.tan);
  checkShape(t, s);
  const poles: number[] = [];
  for (let k = -5; k <= 4; k++) poles.push(Math.PI / 2 + k * Math.PI);
  t.equal(poles.filter(p => crosses(s, p)).length, 0, 'no segment crosses a pole');
  t.equal(s.breakBefore.length, poles.length, `one break per pole (${poles.length})`);
  const reach = Math.min(...poles.map(p => reachLeft(s, p)));
  t.ok(reach > 100, `each branch reaches past 10 screens toward the pole (min |y| ${reach})`);
  t.end();
});

test('sampleCurve - 1/x breaks at 0, also when 0 is a grid point', t => {
  const s = sample(x => 1 / x);
  checkShape(t, s);
  t.notOk(crosses(s, 0), 'no segment crosses x = 0');
  t.equal(s.breakBefore.length, 1, 'one break');

  // An odd grid puts x = 0 on the grid: 1/0 = Infinity is dropped.
  const odd = sample(x => 1 / x, { gridSamples: GRID + 1 });
  t.notOk(crosses(odd, 0), 'no segment crosses x = 0 with 0 on the grid');
  t.equal(odd.breakBefore.length, 1, 'one break');
  t.end();
});

test('sampleCurve - floor(x) draws steps without risers', t => {
  const s = sample(Math.floor);
  checkShape(t, s);
  let risers = 0;
  for (const [i, j] of segments(s)) if (s.ys[i] !== s.ys[j]) risers++;
  t.equal(risers, 0, 'every segment is flat');
  t.equal(s.breakBefore.length, 30, 'a break at each integer in (-15, 15]');
  // Each step runs to (nearly) its right end.
  let reach = Infinity;
  for (let k = -14; k <= 14; k++) {
    let last = -Infinity;
    for (let i = 0; i < s.xs.length && s.xs[i] < k; i++) last = s.xs[i];
    reach = Math.min(reach, k - last);
  }
  t.ok(reach < 1e-6, `steps reach within ${reach.toExponential(1)} of the next integer`);
  t.end();
});

test('sampleCurve - a value of its own on a jump is joined to neither side (2572)', t => {
  // sign(0) = 0. The window is symmetric, so the first bisection of the
  // jump lands on 0 exactly and finds a third value.
  for (const [name, at0] of [
    ['sign(x)', 0],
    ['a step with 0.5 on it', 0.5],
  ] as const) {
    const s = sample(x => (x < 0 ? -1 : x > 0 ? 1 : at0));
    checkShape(t, s);
    let riser = 0;
    for (const [i, j] of segments(s)) riser = Math.max(riser, Math.abs(s.ys[j] - s.ys[i]));
    t.equal(riser, 0, `${name}: no segment changes value`);
    const zero = s.xs.indexOf(0);
    t.ok(zero >= 0 && s.ys[zero] === at0, `${name}: the point at 0 is kept`);
    t.ok(
      s.xs[zero - 1] < 0 && s.xs[zero - 1] > -1e-12,
      `${name}: the left side runs up to the jump`
    );
    t.ok(
      s.xs[zero + 1] > 0 && s.xs[zero + 1] < 1e-12,
      `${name}: the right side starts at the jump`
    );
  }
  t.end();
});

test('sampleCurve - a lone step breaks though a crowd of steps spends the budget (2578)', t => {
  // floor(1/x) steps at 1, 1/2 and 1/3 in plain sight, and without end near 0.
  const s = sample(x => Math.floor(1 / x));
  checkShape(t, s);
  for (const at of [1, 1 / 2, 1 / 3, -1, -1 / 2, -1 / 3]) {
    const joined = [...segments(s)].some(
      ([i, j]) => s.xs[i] < at + 1e-9 && s.xs[j] > at - 1e-9 && s.ys[i] !== s.ys[j]
    );
    t.notOk(joined, `the step at ${at.toFixed(3)} is not joined`);
  }
  t.end();
});

test('sampleCurve - a steep continuous curve does not break', t => {
  const s = sample(x => Math.atan(1000 * x));
  checkShape(t, s);
  t.equal(s.breakBefore.length, 0, 'atan(1000x): no breaks');
  t.ok(s.evals > GRID, `refined near the steep part (${s.evals - GRID} extra)`);
  t.end();
});

test('sampleCurve - sin(1/x) near 0 refines within budget', t => {
  const s = sample(x => Math.sin(1 / x));
  checkShape(t, s);
  t.ok(s.evals > GRID, `refined (${s.evals - GRID} extra evaluations)`);
  // Away from 0 the curve is smooth on screen: no breaks there.
  t.equal(s.breakBefore.filter(i => Math.abs(s.xs[i]) > 0.1).length, 0, 'no breaks for |x| > 0.1');
  t.end();
});

test('sampleCurve - domain edges are reached and broken (0192)', t => {
  const s = sample(x => Math.sqrt(4 - x * x));
  checkShape(t, s);
  t.equal(s.breakBefore.length, 0, 'one segment (the NaN sides are dropped)');
  t.ok(Math.abs(s.xs[0] + 2) < 1e-9, `starts at x = -2 (${s.xs[0]})`);
  t.ok(Math.abs(s.xs[s.xs.length - 1] - 2) < 1e-9, 'ends at x = 2');

  const gap = sample(x => Math.sqrt(x * x - 4));
  t.equal(gap.breakBefore.length, 1, 'sqrt(x² - 4): one break across the gap');
  t.notOk(crosses(gap, 0), 'no segment spans the gap');
  t.end();
});

test('sampleCurve - poles are reported, steps and domain edges are not (0255)', t => {
  const near = (ps: number[], p: number) => ps.some(q => Math.abs(q - p) < 1e-2);
  const tan = sample(Math.tan);
  const expected: number[] = [];
  for (let k = -5; k <= 4; k++) expected.push(Math.PI / 2 + k * Math.PI);
  t.ok(
    expected.every(p => near(tan.poles, p)),
    `tan(x): every pole reported (${tan.poles.length})`
  );
  t.ok(
    tan.poles.every(q => near(expected, q)),
    'tan(x): nothing else reported'
  );
  const inv = sample(x => 1 / x, { gridSamples: GRID + 1 });
  t.ok(inv.poles.length > 0 && near(inv.poles, 0), '1/x with 0 on the grid: the pole at 0');
  t.equal(sample(Math.floor).poles.length, 0, 'floor(x): steps are not poles');
  t.equal(sample(x => Math.sqrt(x * x - 4)).poles.length, 0, 'sqrt(x² - 4): edges are not poles');
  t.end();
});

test('sampleCurve - the budget bounds the work', t => {
  const s = sample(x => Math.sin(1 / x), { maxExtraEvals: 100 });
  t.ok(s.evals <= GRID + 100, `${s.evals} ≤ ${GRID + 100}`);
  const none = sample(Math.tan, { maxExtraEvals: 0 });
  t.equal(none.evals, GRID, 'no budget: grid only');
  t.end();
});

test('sampleCurve - timings', t => {
  // Logged for the ticket notes; the bound is loose so slow CI passes.
  const cases: Array<[string, (x: number) => number]> = [
    ['sin(x)', Math.sin],
    ['tan(x)', Math.tan],
    ['1/x', x => 1 / x],
    ['floor(x)', Math.floor],
    ['sin(1/x)', x => Math.sin(1 / x)],
  ];
  for (const [name, f] of cases) {
    sample(f); // warm up
    const runs = 20;
    const t0 = performance.now();
    let evals = 0;
    for (let k = 0; k < runs; k++) evals = sample(f).evals;
    const ms = (performance.now() - t0) / runs;
    t.comment(`${name}: ${ms.toFixed(2)} ms/resample, ${evals} evaluations`);
    t.ok(ms < 100, `${name} under 100 ms`);
  }
  t.end();
});

test('2584: a pole with one sign on both sides is found, and a peak is not one', t => {
  const find = (f: (x: number) => number, known: number[] = []) =>
    touchingPoles(f, sampleGrid(f, [-15, 15], 3001), [-5, 5], known).poles.sort((a, b) => a - b);
  const at = (name: string, f: (x: number) => number, want: number[]) => {
    const got = find(f);
    t.equal(got.length, want.length, `${name}: ${want.length} poles (${got})`);
    t.ok(
      want.every((x, k) => Math.abs(got[k] - x) < 1e-4),
      `${name}: where they are`
    );
  };
  at('1/(x - 0.0037)^2', x => 1 / (x - 0.0037) ** 2, [0.0037]);
  at('-1/(x - 1.2345)^4', x => -1 / (x - 1.2345) ** 4, [1.2345]);
  at('1/sqrt(|x - 2.001|)', x => 1 / Math.sqrt(Math.abs(x - 2.001)), [2.001]);
  at('1/sin(x + 0.0037)^2', x => 1 / Math.sin(x + 0.0037) ** 2, [
    -Math.PI - 0.0037,
    -0.0037,
    Math.PI - 0.0037,
  ]);
  at('1e6 + 1/(x + 3.3333)^2', x => 1e6 + 1 / (x + 3.3333) ** 2, [-3.3333]);
  at('1/(x^2 + 1e-6)', x => 1 / (x * x + 1e-6), []);
  at('sin(x)', Math.sin, []);
  at('ln|x - 0.0037|', x => Math.log(Math.abs(x - 0.0037)), []);
  at('floor(x)', Math.floor, []);
  at('a constant', () => 3, []);
  at('nothing', () => NaN, []);
  const smooth = touchingPoles(Math.sin, sampleGrid(Math.sin, [-15, 15], 3001), [-5, 5], []);
  t.equal(smooth.evals, 0, 'a smooth curve costs no evaluation');
  t.end();
});
