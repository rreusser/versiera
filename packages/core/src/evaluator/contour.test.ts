/**
 * Ticket 0073: implicit-curve contouring.
 *
 * Geometry tolerance: every drawn point lies within `TOL` grid cells of
 * the curve, measured by the first-order distance `|F| / |∇F|` (∇F by
 * central differences). Bisection gives about 2^-12 of an edge, so 1e-3 of
 * a cell is a loose bound.
 */

import test from 'tape';
import {
  clipOmitted,
  contourZero,
  REFINE_BUDGET,
  SUBDIVIDE,
  FINE_STEPS,
  MICRO_BUDGET,
} from './contour.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { loadContour } from './contour-load.js';
import { referenceKernels } from './interpret.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

const TOL = 1e-3;

type F = (x: number, y: number) => number;
type Lines = { xs: Float64Array; ys: Float64Array; breakBefore: readonly number[] };

/** Polylines as arrays of [x, y]. */
function polylines(c: Lines): [number, number][][] {
  const starts = [0, ...c.breakBefore, c.xs.length];
  const out: [number, number][][] = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    const line: [number, number][] = [];
    for (let i = starts[k]; i < starts[k + 1]; i++) line.push([c.xs[i], c.ys[i]]);
    if (line.length > 0) out.push(line);
  }
  return out;
}

/** The worst `|F| / |∇F|` over the drawn points, in units of `cell`. */
function worstDistance(f: F, c: Lines, cell: number): number {
  let worst = 0;
  const h = cell * 1e-4;
  for (let i = 0; i < c.xs.length; i++) {
    const x = c.xs[i];
    const y = c.ys[i];
    // Central differences, or one-sided at a domain edge (sqrt at 0).
    const diff = (fp: number, f0: number, fm: number) =>
      Number.isFinite(fm) ? (fp - fm) / (2 * h) : (fp - f0) / h;
    const f0 = f(x, y);
    const gx = diff(f(x + h, y), f0, f(x - h, y));
    const gy = diff(f(x, y + h), f0, f(x, y - h));
    const d = Math.abs(f0) / Math.hypot(gx, gy) / cell;
    worst = Math.max(worst, d);
  }
  return worst;
}

test('contour: omit splits a loop where the condition switches, exactly (ticket 0489)', t => {
  const f: F = (x, y) => x * x + y * y - 1;
  const whole = contourZero(f, [-2, 2], [-2, 2], { nx: 40, ny: 40 });
  const half = contourZero(f, [-2, 2], [-2, 2], { nx: 40, ny: 40, omit: (x, _y) => x < 0 });
  const lines = polylines(half);
  t.equal(lines.length, 1, 'the closed loop becomes one open arc, not broken at its seam');
  const line = lines[0];
  t.ok(
    line.every(([x]) => x >= 0),
    'every vertex is drawn'
  );
  const ends = [line[0], line[line.length - 1]].sort((a, b) => a[1] - b[1]);
  t.ok(
    Math.abs(ends[0][0]) < 1e-6 && Math.abs(ends[0][1] + 1) < 1e-3,
    `it starts at (0, -1): (${ends[0].map(v => v.toFixed(6)).join(', ')})`
  );
  t.ok(
    Math.abs(ends[1][0]) < 1e-6 && Math.abs(ends[1][1] - 1) < 1e-3,
    `it ends at (0, 1): (${ends[1].map(v => v.toFixed(6)).join(', ')})`
  );
  t.ok(
    half.evals < whole.evals,
    `cells wholly left out are not evaluated (${half.evals} < ${whole.evals})`
  );
  t.ok((half.omitEvals ?? 0) > 41 * 41, 'the condition on the grid and along the segments');
  t.end();
});

test('contour: clipOmitted keeps what is never left out, and drops what always is', t => {
  const xs = [0, 1, 2, 3, 0, 1];
  const ys = [0, 0, 0, 0, 1, 1];
  const none = clipOmitted(xs, ys, [4], () => false);
  t.deepEqual([none.xs, none.ys, none.breakBefore], [xs, ys, [4]], 'unchanged');
  const all = clipOmitted(xs, ys, [4], () => true);
  t.deepEqual([all.xs, all.ys, all.breakBefore], [[], [], []], 'nothing');
  // A hole in the middle of the first line: 1.25 < x < 2.5.
  const mid = clipOmitted(xs, ys, [4], (x, y) => y === 0 && x > 1.25 && x < 2.5);
  t.deepEqual(mid.breakBefore, [3, 5], 'three parts');
  t.ok(Math.abs(mid.xs[2] - 1.25) < 1e-6 && Math.abs(mid.xs[3] - 2.5) < 1e-6, 'cut at the edges');
  t.end();
});

test('contour: a circle is one closed loop of points on the circle', t => {
  const f: F = (x, y) => x * x + y * y - 1;
  const c = contourZero(f, [-2, 2], [-1.7, 1.7], { nx: 100, ny: 90 });
  const lines = polylines(c);
  t.equal(lines.length, 1, 'one polyline');
  const [line] = lines;
  t.deepEqual(line[0], line[line.length - 1], 'closed: it ends where it starts');
  t.ok(worstDistance(f, c, 0.04) < TOL, `within ${TOL} cells of the curve`);
  let length = 0;
  for (let i = 1; i < line.length; i++) {
    length += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  }
  t.ok(Math.abs(length - 2 * Math.PI) < 1e-3, `length ${length} ≈ 2π`);
  t.equal(c.rejected, 0, 'no crossing rejected');
  t.end();
});

test('contour: tan(x) = y draws no line at the poles', t => {
  const f: F = (x, y) => Math.tan(x) - y;
  const c = contourZero(f, [-5, 5], [-5, 5], { nx: 200, ny: 200 });
  t.ok(c.rejected > 0, `the sign changes across poles are rejected (${c.rejected})`);
  const poles = [-1.5, -0.5, 0.5, 1.5].map(k => k * Math.PI);
  let crossings = 0;
  for (const line of polylines(c)) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1][0], line[i][0]];
      if (poles.some(p => (a - p) * (b - p) < 0)) crossings++;
    }
  }
  t.equal(crossings, 0, 'no segment crosses a pole');
  t.ok(worstDistance(f, c, 0.05) < TOL, `within ${TOL} cells of the curve`);
  // One branch per period that reaches y in [-5, 5]: five, cut at the poles.
  t.equal(polylines(c).length, 5, 'five branches');
  t.end();
});

test('contour: a zero that is touched without a sign change is counted', t => {
  const grid = { nx: 60, ny: 60 };
  const range = [-2, 2] as const;
  const touched: [string, F][] = [
    ['(x² + y² − 1)²', (x, y) => (x * x + y * y - 1) ** 2],
    ['|x − 0.013|, a V-shaped gap', (x, _y) => Math.abs(x - 0.013)],
    ['−(x² + y² − 1)², from below', (x, y) => -((x * x + y * y - 1) ** 2)],
  ];
  for (const [name, f] of touched) {
    const out = contourZero(f, range, range, grid);
    t.ok(out.touches > 0, `${name}: touches counted (${out.touches})`);
  }
  const clear: [string, F][] = [
    ['x² + y² − 1, a crossing', (x, y) => x * x + y * y - 1],
    ['x² + y² + 1, clear of 0', (x, y) => x * x + y * y + 1],
    ['x y, a saddle', (x, y) => x * y],
    ['1, constant', () => 1],
  ];
  for (const [name, f] of clear) {
    t.equal(contourZero(f, range, range, grid).touches, 0, `${name}: no touches`);
  }
  // Only the focus counts: the circle's touches lie outside [1.5, 2]².
  const focused = contourZero(touched[0][1], range, range, {
    ...grid,
    focus: { x: [1.5, 2], y: [1.5, 2] },
  });
  t.equal(focused.touches, 0, 'touches outside focus are not counted');
  t.end();
});

test('contour: a zero that is touched without a sign change is traced (ticket 2386)', t => {
  const grid = { nx: 80, ny: 80 };
  const range = [-2, 2] as const;
  const cell = 4 / 80;
  const ring: F = (x, y) => (x * x + y * y - 1) ** 2;
  const out = contourZero(ring, range, range, grid);
  const ringLines = polylines(out);
  t.equal(ringLines.length, 1, '(x² + y² − 1)²: one polyline');
  const [loop] = ringLines;
  t.deepEqual(loop[0], loop[loop.length - 1], 'closed');
  t.ok(loop.length > 60, `around the circle (${loop.length} points)`);
  t.ok(
    loop.every(([x, y]) => Math.abs(Math.hypot(x, y) - 1) < 1e-6),
    'every point on the unit circle'
  );
  t.ok(
    loop.slice(1).every(([x, y], k) => Math.hypot(x - loop[k][0], y - loop[k][1]) < 2 * cell),
    'no gap of two cells'
  );

  // 1 - cos(x - y), whose f64 floor is flat for |x - y| < 1e-8: the
  // diagonal, through the grid's nodes (a square grid centered on it).
  const cos = contourZero((x, y) => 1 - Math.cos(x - y), range, range, grid);
  const diagonal = polylines(cos);
  t.equal(diagonal.length, 1, '1 − cos(x − y): one polyline');
  t.ok(
    diagonal[0].every(([x, y]) => Math.abs(x - y) < 1e-6),
    'on x = y'
  );
  t.ok(diagonal[0].length >= 79, `from end to end (${diagonal[0].length} points)`);
  // Off the nodes, and shallow: (y − 0.3 x − 0.1)².
  const shallow = polylines(contourZero((x, y) => (y - 0.3 * x - 0.1) ** 2, range, range, grid));
  t.equal(shallow.length, 1, 'a shallow line: one polyline');
  t.ok(
    shallow[0].every(([x, y]) => Math.abs(y - 0.3 * x - 0.1) < 1e-6),
    'on y = 0.3 x + 0.1'
  );
  t.ok(
    shallow[0]
      .slice(1)
      .every(([x, y], k) => Math.hypot(x - shallow[0][k][0], y - shallow[0][k][1]) < 2 * cell),
    'no gap of two cells'
  );

  // What is not traced: a minimum clear of 0, an isolated touching point,
  // a near miss well over the tolerance.
  const none: [string, F][] = [
    ['x² + y² + 1', (x, y) => x * x + y * y + 1],
    ['x² + y², a point', (x, y) => x * x + y * y],
    ['(x − y)² + 0.01', (x, y) => (x - y) ** 2 + 0.01],
  ];
  for (const [name, f] of none) {
    t.equal(contourZero(f, range, range, grid).xs.length, 0, `${name}: nothing drawn`);
  }
  // A condition splits the touch lines as it does the rest (step 8).
  const omitted = contourZero((x, y) => 1 - Math.cos(x - y), range, range, {
    ...grid,
    omit: x => x > 0,
  });
  t.ok(omitted.xs.length > 0, 'with omit: drawn');
  t.ok(
    Array.from(omitted.xs).every(x => x <= 1e-6),
    'only where the condition keeps it'
  );
  t.end();
});

test('contour: 1/x and floor(x) − 0.5 change sign but have no zero', t => {
  const pole = contourZero((x, _y) => 1 / x, [-1.03, 1], [-1, 1], { nx: 40, ny: 40 });
  t.equal(pole.xs.length, 0, '1/x: nothing drawn');
  t.ok(pole.rejected > 0, '1/x: the pole is rejected');
  const jump = contourZero((x, _y) => Math.floor(x) - 0.5, [-0.03, 2], [-1, 1], { nx: 40, ny: 40 });
  t.equal(jump.xs.length, 0, 'floor: nothing drawn at the jump');
  t.end();
});

test('contour: a saddle joins each branch of a hyperbola to itself', t => {
  const f: F = (x, y) => x * x - y * y - 1e-4;
  const c = contourZero(f, [-1.01, 1], [-1.003, 1], { nx: 50, ny: 50 });
  let mixed = 0;
  for (const line of polylines(c)) {
    for (let i = 1; i < line.length; i++) if (line[i - 1][0] * line[i][0] < 0) mixed++;
  }
  t.equal(mixed, 0, 'no segment joins the x < 0 branch to the x > 0 one');
  t.equal(polylines(c).length, 2, 'two branches');
  t.ok(worstDistance(f, c, 0.04) < TOL, `within ${TOL} cells of the curve`);
  t.end();
});

test('contour: sin(x*y) = 1/2 and a curve at a domain edge', t => {
  const f: F = (x, y) => Math.sin(x * y) - 0.5;
  const c = contourZero(f, [-4, 4], [-3, 3], { nx: 320, ny: 240 });
  t.ok(c.xs.length > 100, `points drawn (${c.xs.length})`);
  t.ok(worstDistance(f, c, 0.025) < TOL, `within ${TOL} cells of the curve`);
  const g: F = (x, y) => Math.sqrt(x) - y;
  const d = contourZero(g, [-1, 4], [-1, 3], { nx: 100, ny: 80 });
  t.ok(d.xs.length > 10, 'sqrt(x) = y is drawn');
  t.ok(
    [...d.xs].every(x => x >= 0),
    'only where sqrt is defined'
  );
  t.ok(worstDistance(g, d, 0.05) < TOL, `within ${TOL} cells of the curve`);
  t.end();
});

test('contour: a smooth contour refines (almost) nothing (ticket 0331)', t => {
  const grid = 321 * 241;
  for (const [name, f, xr, yr, most] of [
    ['circle', (x: number, y: number) => x * x + y * y - 1, [-2, 2], [-1.5, 1.5], 32],
    ['cubic', (x: number, y: number) => y - x * x * x + x, [-2, 2], [-1.5, 1.5], 0],
    ['sin(x*y) = 1/2', (x: number, y: number) => Math.sin(x * y) - 0.5, [-8, 8], [-6, 6], 0],
  ] as const) {
    const c = contourZero(f, xr, yr, { nx: 320, ny: 240 });
    t.ok(c.refinedCells <= most, `${name}: ${c.refinedCells} cells refined`);
    t.ok(c.refineEvals <= grid * 0.05, `${name}: ${c.refineEvals} evaluations refining`);
  }
  t.end();
});

/**
 * Ticket 0331. `sin(x y) = 1/2` is pairs of hyperbolas `x y = π/6 + 2πk`,
 * `5π/6 + 2πk`; a pair is `(2π/3) / |(x, y)|` apart. On a 640 × 480 plot
 * of `[-16, 16] × [-12, 12]` that is 2–3 px in the corners, closer than a
 * 4 px contour cell, and the curve used to show as dashes there. Every
 * point of the true curve in view, where the pair is at least a pixel
 * apart, must lie within half a pixel of a drawn segment.
 */
test('contour: branches closer than a cell are drawn without gaps (ticket 0331)', t => {
  const { ctx, compiled } = compile({ c: 'sin(x * y) = 1/2' });
  const ev = createEvaluator(compiled.value, ctx);
  const view = {
    ranges: { [X]: [-16, 16], [Y]: [-12, 12] } as const,
    pixels: { [X]: 640, [Y]: 480 },
  };
  const out = ev.run(ev.all(), view);
  const [c] = Object.values(out.contours);
  const pxSize = 32 / 640;
  const [nx, ny] = c.cells;
  const grid = (nx + 1) * (ny + 1);
  // One cell refined costs at most its fine nodes, its fine edges'
  // bisection and its saddles' centers.
  const cell = (SUBDIVIDE + 1) ** 2 + 2 * SUBDIVIDE * (SUBDIVIDE + 1) * FINE_STEPS + SUBDIVIDE ** 2;
  t.ok(c.refinedCells > 0, `${c.refinedCells} cells refined`);
  t.ok(
    c.refineEvals <= REFINE_BUDGET * grid + cell,
    `refinement within budget: ${c.refineEvals} ≤ ${REFINE_BUDGET} × ${grid} + ${cell}`
  );

  const near = nearDrawn(c, pxSize);
  let total = 0;
  let missed = 0;
  const step = pxSize / 2;
  for (let k = -32; k <= 32; k++) {
    for (const c0 of [Math.PI / 6, (5 * Math.PI) / 6]) {
      const cc = c0 + 2 * Math.PI * k;
      // Walk each branch along whichever axis it is flatter in.
      for (const flip of [false, true]) {
        for (let u = -16; u <= 16; u += step) {
          const w = cc / u;
          const [x, y] = flip ? [w, u] : [u, w];
          if (Math.abs(x) > 16 || Math.abs(y) > 12 || Math.abs(cc / (u * u)) > 1) continue;
          const apart = (2 * Math.PI) / 3 / Math.hypot(x, y) / pxSize;
          if (apart < 1) continue;
          total++;
          if (!near(x, y, pxSize / 2)) missed++;
        }
      }
    }
  }
  t.ok(total > 10000, `${total} points on the true curve checked`);
  t.equal(missed, 0, 'every one within half a pixel of the drawn curve');

  // Refinement stopped at the view's edge, so leaving it re-contours even
  // inside the window.
  t.ok(c.refineClipped, 'refinement reached the edge of the view');
  const stage = Object.keys(out.contours)[0];
  const at = (x: [number, number], y: [number, number]) => ({
    ...view,
    ranges: { [X]: x, [Y]: y },
  });
  t.deepEqual(ev.onViewChange(at([-15, 15], [-11, 11])), [], 'a zoom in inside the view: nothing');
  t.deepEqual(ev.onViewChange(at([-15, 17], [-12, 12])), [stage], 'a pan out of the refined view');
  t.end();
});

/**
 * Ticket 0355: `tan(x * y) = 1` is dense across the whole of
 * `[-15, 16] × [-11, 12]` on a 400 × 300 plot (the `implicit-slider`
 * example scrolled out). Refinement used to spend its budget before the
 * view's edge and leave a ragged ring of dashes there; it now finishes
 * within the budget. Every point of the true curve in view, where its
 * branches are at least 4 px apart, lies within half a pixel of a drawn
 * segment, and every drawn point lies on the curve (none at a pole,
 * where tan changes sign too).
 */
test('contour: a curve dense across the whole view is refined to its edge (tickets 0355, 0370)', t => {
  const { ctx, compiled } = compile({ c: 'tan(x * y) = 1' });
  const ev = createEvaluator(compiled.value, ctx);
  const xr: [number, number] = [-15, 16];
  const yr: [number, number] = [-11, 12];
  const out = ev.run(ev.all(), {
    ranges: { [X]: xr, [Y]: yr },
    pixels: { [X]: 400, [Y]: 300 },
  });
  const [c] = Object.values(out.contours);
  const pxSize = (xr[1] - xr[0]) / 400;
  const [nx, ny] = c.cells;
  const grid = (nx + 1) * (ny + 1);
  t.ok(
    c.refineEvals < REFINE_BUDGET * grid,
    `refinement finished within budget: ${c.refineEvals} < ${REFINE_BUDGET} × ${grid}`
  );

  const inView = (x: number, y: number) => x >= xr[0] && x <= xr[1] && y >= yr[0] && y <= yr[1];
  // Distance from the curve x y = π/4 + kπ, nearest k, in pixels.
  const off = (x: number, y: number) => {
    const p = x * y;
    const r = Math.PI / 4 + Math.round((p - Math.PI / 4) / Math.PI) * Math.PI;
    return Math.abs(p - r) / Math.hypot(x, y) / pxSize;
  };
  let worst = 0;
  for (let i = 0; i < c.xs.length; i++) {
    if (inView(c.xs[i], c.ys[i])) worst = Math.max(worst, off(c.xs[i], c.ys[i]));
  }
  t.ok(worst < 0.01, `every drawn point on the curve: worst ${worst.toFixed(4)} px off`);

  const near = nearDrawn(c, pxSize);
  let total = 0;
  let missed = 0;
  const step = pxSize / 2;
  for (let k = -70; k <= 70; k++) {
    const cc = Math.PI / 4 + Math.PI * k;
    for (const flip of [false, true]) {
      for (let u = -16; u <= 16; u += step) {
        const w = cc / u;
        const [x, y] = flip ? [w, u] : [u, w];
        if (!inView(x, y) || Math.abs(cc / (u * u)) > 1) continue;
        // Branches 2–4 px apart put a pole within 1–2 px of each, so a
        // fine cell can hold a root and a pole (ticket 0370). Closer than
        // 2 px, both sign changes can share one fine edge: out of reach.
        if (Math.PI / Math.hypot(x, y) / pxSize < 2) continue;
        total++;
        if (!near(x, y, pxSize / 2)) missed++;
      }
    }
  }
  t.ok(total > 40000, `${total} points on the true curve checked`);
  t.equal(missed, 0, 'every one within half a pixel of the drawn curve, out to the edge');
  t.ok(c.microCells > 0, `${c.microCells} fine cells holding a root and a pole marched finer`);
  t.ok(
    c.microEvals < MICRO_BUDGET * grid,
    `within their budget: ${c.microEvals} < ${MICRO_BUDGET} × ${grid}`
  );
  t.end();
});

/**
 * Ticket 0390: `sin(x * y) = 1/2` has its branches in pairs, `2π/3` apart
 * in `x y`. On the same zoomed-out view, where a pair is 2–3 px apart near
 * the view's edges, a pair could cross a coarse edge between two cells
 * that refinement never reached, though one of them bordered a refined
 * cell: about a pixel of curve went missing there (336 points). Every
 * point of the true curve in view, where a pair is at least 2 px apart,
 * now lies within half a pixel of a drawn segment.
 */
test('contour: pairs of branches 2–3 px apart are drawn without gaps (ticket 0390)', t => {
  const { ctx, compiled } = compile({ c: 'sin(x * y) = 1 / 2' });
  const ev = createEvaluator(compiled.value, ctx);
  const xr: [number, number] = [-15, 16];
  const yr: [number, number] = [-11, 12];
  const out = ev.run(ev.all(), {
    ranges: { [X]: xr, [Y]: yr },
    pixels: { [X]: 400, [Y]: 300 },
  });
  const [c] = Object.values(out.contours);
  const pxSize = (xr[1] - xr[0]) / 400;
  const [nx, ny] = c.cells;
  const grid = (nx + 1) * (ny + 1);
  t.ok(
    c.refineEvals < REFINE_BUDGET * grid,
    `refinement within budget: ${c.refineEvals} < ${REFINE_BUDGET} × ${grid}`
  );
  const near = nearDrawn(c, pxSize);
  const inView = (x: number, y: number) => x >= xr[0] && x <= xr[1] && y >= yr[0] && y <= yr[1];
  let total = 0;
  let close = 0;
  let missed = 0;
  const step = pxSize / 2;
  for (let k = -40; k <= 40; k++) {
    for (const cc of [Math.PI / 6 + 2 * Math.PI * k, (5 * Math.PI) / 6 + 2 * Math.PI * k]) {
      for (const flip of [false, true]) {
        for (let u = -16; u <= 16; u += step) {
          const w = cc / u;
          const [x, y] = flip ? [w, u] : [u, w];
          if (!inView(x, y) || Math.abs(cc / (u * u)) > 1) continue;
          // The pair's spacing in pixels; closer than 2 px is out of reach.
          const spacing = (2 * Math.PI) / 3 / Math.hypot(x, y) / pxSize;
          if (spacing < 2) continue;
          total++;
          if (spacing < 3) close++;
          if (!near(x, y, pxSize / 2)) missed++;
        }
      }
    }
  }
  t.ok(
    total > 30000 && close > 20000,
    `${total} points checked, ${close} where a pair is 2–3 px apart`
  );
  t.equal(missed, 0, 'every one within half a pixel of the drawn curve');
  t.end();
});

/**
 * Ticket 0403: where two zero lines cross inside a cell, marching squares
 * sees a saddle and used to cut two corners, drawing both lines up to
 * about half a cell (2 px) from the crossing. Each case is the evaluator's
 * window at 400 × 300 (grid = px / 2 over twice the view, focus = view):
 * the ticket's reproduction (`sin(x y) = 0`, crossing inside an unrefined
 * cell), `x y = 0` on a grid with the crossing on a node (f exactly 0
 * there), and the lattice of crossings of `sin(x) sin(y) = 0` off the grid.
 * Every point of the lines in view, stepped every eighth of a pixel, must
 * lie within half a pixel of a drawn segment.
 */
test('contour: two zero lines crossing are drawn through the crossing (ticket 0403)', t => {
  type Case = {
    name: string;
    f: F;
    view: [[number, number], [number, number]];
    xs: number[];
    ys: number[];
  };
  const k = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];
  const cases: Case[] = [
    {
      name: 'sin(x y) = 0, crossing in an unrefined cell',
      f: (x, y) => Math.sin(x * y),
      view: [
        [-15, 16],
        [-11, 12],
      ],
      xs: [0],
      ys: [0],
    },
    {
      name: 'x y = 0, crossing on a grid node',
      f: (x, y) => x * y,
      view: [
        [-4, 4],
        [-3, 3],
      ],
      xs: [0],
      ys: [0],
    },
    {
      name: 'sin(x) sin(y) = 0, off the grid',
      f: (x, y) => Math.sin(x - 0.0123) * Math.sin(y + 0.0371),
      view: [
        [-15, 16],
        [-11, 12],
      ],
      xs: k.map(n => 0.0123 + n * Math.PI),
      ys: k.map(n => -0.0371 + n * Math.PI),
    },
  ];
  for (const { name, f, view, xs, ys } of cases) {
    const [xr, yr] = view;
    const grow = ([a, b]: [number, number]): [number, number] => [a - (b - a) / 2, b + (b - a) / 2];
    const c = contourZero(f, grow(xr), grow(yr), { nx: 200, ny: 150, focus: { x: xr, y: yr } });
    const pxSize = (xr[1] - xr[0]) / 400;
    const near = nearDrawn(c, pxSize);
    const inX = (x: number) => x >= xr[0] && x <= xr[1];
    const inY = (y: number) => y >= yr[0] && y <= yr[1];
    let total = 0;
    let missed = 0;
    let worst = 0;
    const check = (x: number, y: number) => {
      total++;
      if (!near(x, y, pxSize / 2)) {
        missed++;
        // How far off, for the message.
        let d = pxSize / 2;
        while (!near(x, y, d) && d < 8 * pxSize) d += pxSize / 16;
        worst = Math.max(worst, d / pxSize);
      }
    };
    for (const x of xs.filter(inX)) for (let y = yr[0]; y <= yr[1]; y += pxSize / 8) check(x, y);
    for (const y of ys.filter(inY)) for (let x = xr[0]; x <= xr[1]; x += pxSize / 8) check(x, y);
    t.equal(
      missed,
      0,
      `${name}: ${total} points within half a pixel (worst miss ${worst.toFixed(2)} px)`
    );
  }
  t.end();
});

/**
 * Ticket 0432: zoomed out, `sin(x y) = 1/2` fills the view with branches
 * 1–3 px apart, so the curvature test seeds most of it. The contour then
 * refines every cell in view, with no search, and draws only the view;
 * it is clipped there, so the evaluator contours again on a pan. At the
 * default view, and for a smooth curve, nothing changes: the adaptive
 * search, and the whole window drawn.
 */
test('contour: a curve dense in view is refined whole and drawn only there (ticket 0432)', t => {
  const grow = (r: [number, number]): [number, number] => {
    const c = (r[0] + r[1]) / 2;
    const h = r[1] - r[0];
    return [c - h, c + h];
  };
  const run = (f: F, xr: [number, number], yr: [number, number]) =>
    contourZero(f, grow(xr), grow(yr), { nx: 200, ny: 150, focus: { x: xr, y: yr } });
  const sin: F = (x, y) => Math.sin(x * y) - 0.5;

  const xr: [number, number] = [-15, 16];
  const yr: [number, number] = [-11, 12];
  const c = run(sin, xr, yr);
  t.ok(c.dense, 'zoomed out: dense');
  const [wx, wy] = [grow(xr), grow(yr)];
  const dx = (wx[1] - wx[0]) / 200;
  const dy = (wy[1] - wy[0]) / 150;
  const cells =
    (Math.ceil((xr[1] - wx[0]) / dx) - Math.floor((xr[0] - wx[0]) / dx)) *
    (Math.ceil((yr[1] - wy[0]) / dy) - Math.floor((yr[0] - wy[0]) / dy));
  t.equal(c.refinedCells, cells, `every one of the ${cells} cells meeting the view refined`);
  t.ok(c.refineClipped, 'clipped to the view');
  let outside = 0;
  for (let i = 0; i < c.xs.length; i++) {
    const x = c.xs[i];
    const y = c.ys[i];
    if (x < xr[0] - dx || x > xr[1] + dx || y < yr[0] - dy || y > yr[1] + dy) outside++;
  }
  t.equal(outside, 0, `all ${c.xs.length} points within a cell of the view`);
  t.ok(worstDistance(sin, c, dx / SUBDIVIDE) < 0.05, 'on the curve');

  const near = run(sin, [-4, 4], [-3, 3]);
  t.notOk(near.dense, 'the default view: adaptive');
  t.ok(
    Array.from(near.xs).some(x => x < -4.5),
    'and the window beyond the view is drawn'
  );
  const circle = run((x, y) => x * x + y * y - 100, xr, yr);
  t.notOk(circle.dense, 'a circle zoomed out: adaptive');
  t.equal(circle.refinedCells, 0, 'refining nothing');
  t.end();
});

/**
 * Ticket 0528: step 7 (roots beside poles) reuses the final bracket of
 * step 6's bisection of a rejected fine edge, and takes cells in bands
 * from the middle, row by row. Zoomed out on `tan(x y) = 1` it marched
 * 13,108 fine cells for 213,099 evaluations (16.3 each); the same cells
 * now cost about 11.6 each, drawing the same segments (the 0355/0370
 * test above checks the curve). Zoomed out
 * further, where the budget runs out, the middle is still marched first:
 * where branches are at least 2 px apart no point of the curve is missed.
 */
test('contour: roots beside poles cost fewer evaluations, middle first (ticket 0528)', t => {
  const grow = (r: [number, number]): [number, number] => {
    const c = (r[0] + r[1]) / 2;
    const h = r[1] - r[0];
    return [c - h, c + h];
  };
  const tan: F = (x, y) => Math.tan(x * y) - 1;
  const run = (xr: [number, number], yr: [number, number]) =>
    contourZero(tan, grow(xr), grow(yr), { nx: 200, ny: 150, focus: { x: xr, y: yr } });
  const grid = 201 * 151;

  const c = run([-15, 16], [-11, 12]);
  t.ok(c.microCells > 13000, `${c.microCells} fine cells marched finer`);
  const each = c.microEvals / c.microCells;
  t.ok(each < 12.5, `${each.toFixed(1)} evaluations each (16.3 before ticket 0528)`);

  const xr: [number, number] = [-30, 30];
  const yr: [number, number] = [-22, 22];
  const far = run(xr, yr);
  t.ok(far.microEvals >= MICRO_BUDGET * grid, 'zoomed out further: the budget runs out');
  const pxSize = (xr[1] - xr[0]) / 400;
  const near = nearDrawn(far, pxSize);
  let total = 0;
  let missed = 0;
  for (let k = -300; k <= 300; k++) {
    const cc = Math.PI / 4 + Math.PI * k;
    for (const flip of [false, true]) {
      for (let u = -31; u <= 31; u += pxSize / 2) {
        const w = cc / u;
        const [x, y] = flip ? [w, u] : [u, w];
        if (x < xr[0] || x > xr[1] || y < yr[0] || y > yr[1] || Math.abs(cc / (u * u)) > 1) {
          continue;
        }
        if (Math.PI / Math.hypot(x, y) / pxSize < 2) continue;
        total++;
        if (!near(x, y, pxSize / 2)) missed++;
      }
    }
  }
  t.ok(total > 8000, `${total} points where branches are 2 px apart or more`);
  t.equal(missed, 0, 'none missed');
  t.end();
});

test('cpu-contour: a dense contour is redone when the view moves (ticket 0432)', t => {
  const { ctx, compiled } = compile({ c: 'sin(x * y) = 1 / 2' });
  const ev = createEvaluator(compiled.value, ctx);
  const stage = compiled.value.plan.cells.c.stages[0];
  const at = (x: [number, number], y: [number, number]) => ({
    ranges: { [X]: x, [Y]: y },
    pixels: { [X]: 400, [Y]: 300 },
  });
  const v0 = at([-15, 16], [-11, 12]);
  const out = ev.run([stage], v0).contours[stage];
  t.ok(out.dense, 'dense');
  t.deepEqual(ev.onViewChange(v0), [], 'the same view: nothing');
  t.deepEqual(ev.onViewChange(at([-14, 17], [-11, 12])), [stage], 'a pan: contoured again');
  t.deepEqual(ev.onViewChange(at([-14, 15], [-10, 11])), [], 'a zoom in inside it: nothing');
  t.end();
});

/**
 * `denseStop`: a caller that can draw the curve per pixel asks the
 * contour to stop when the curve is dense. Dense is the old test (most
 * cells seed refinement: `tan`'s poles) or one sign change along the
 * grid's rows per 20 cells: each becomes vertices, and a vertex is a
 * bisection.
 */
test('contour: with denseStop a dense curve is left to the caller', t => {
  const grow = (r: [number, number]): [number, number] => {
    const c = (r[0] + r[1]) / 2;
    const h = r[1] - r[0];
    return [c - h, c + h];
  };
  const run = (f: F, xr: [number, number], yr: [number, number], options: object = {}) =>
    contourZero(f, grow(xr), grow(yr), { nx: 200, ny: 150, focus: { x: xr, y: yr }, ...options });
  const sin: F = (x, y) => Math.sin(x * y) - 0.5;
  const out: [number, number][] = [
    [-15, 16],
    [-11, 12],
  ];

  const lines = run(sin, out[0], out[1]);
  const left = run(sin, out[0], out[1], { denseStop: true });
  t.ok(lines.xs.length > 20000, `zoomed out, ${lines.xs.length} vertices as lines`);
  t.ok(left.left && left.dense, 'with denseStop: left');
  t.equal(left.xs.length, 0, 'no vertices');
  t.equal(left.evals, 201 * 151, 'only the grid is evaluated');

  const tan: F = (x, y) => Math.tan(x * y) - 1;
  t.ok(run(tan, [-4, 4], [-3, 3], { denseStop: true }).left, 'tan(x y) = 1: left (its poles)');

  const circle: F = (x, y) => x * x + y * y - 100;
  const a = run(circle, out[0], out[1]);
  const b = run(circle, out[0], out[1], { denseStop: true });
  t.notOk(b.left, 'a circle: not left');
  t.deepEqual(Array.from(b.xs), Array.from(a.xs), 'and contoured as without denseStop');

  // Between a threshold and its half (the default view has about 0.07
  // sign changes a cell): left only once it has been.
  const near = { denseStop: true, denseCrossings: 0.1 };
  t.notOk(run(sin, [-4, 4], [-3, 3], near).left, 'under the threshold: lines');
  t.ok(run(sin, [-4, 4], [-3, 3], { ...near, denseStay: true }).left, 'left before: left again');
  t.end();
});

test('cpu-contour: a stage asked for per pixel is left when dense, and has a WGSL field', t => {
  const { ctx, compiled } = compile({ a: 'a := 0.5', c: 'sin(x * y) = a' }, ['a']);
  const stage = compiled.value.plan.cells.c.stages[0];
  const code = compiled.value.code[stage];
  const field = code?.kind === 'js' ? code.field : undefined;
  t.ok(field, 'the stage has a field');
  t.ok(/fn versiera_field\(p: vec2<f32>\) -> f32/.test(field?.module ?? ''), 'its entry');
  t.equal(field?.uniformLayout.fields.length, 1, 'that reads the slider as a uniform');

  const ev = createEvaluator(compiled.value, ctx);
  const at = (x: [number, number], y: [number, number]) => ({
    ranges: { [X]: x, [Y]: y },
    pixels: { [X]: 400, [Y]: 300 },
  });
  const far = at([-15, 16], [-11, 12]);
  t.ok(ev.run([stage], far).contours[stage].xs.length > 0, 'not asked: lines');
  const out = ev.run([stage], { ...far, perPixel: [stage] }).contours[stage];
  t.ok(out.left, 'asked, zoomed out: left');
  t.equal(out.xs.length, 0, 'with no lines');
  const close = { ...at([-1, 1], [-1, 1]), perPixel: [stage] };
  t.notOk(ev.run([stage], close).contours[stage].left, 'asked, zoomed in: lines');
  t.ok(ev.packUniforms(stage, field!.uniformLayout).byteLength > 0, 'the field packs its uniforms');
  t.end();
});

/** A test for "is (x, y) within `tol` of a drawn segment of `c`?", with segments bucketed by 4 px cell. */
function nearDrawn(c: Lines, pxSize: number): (x: number, y: number, tol: number) => boolean {
  const size = 4 * pxSize;
  const buckets = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / size)},${Math.floor(y / size)}`;
  const starts = new Set(c.breakBefore);
  for (let i = 1; i < c.xs.length; i++) {
    if (starts.has(i)) continue;
    for (const k of new Set([key(c.xs[i - 1], c.ys[i - 1]), key(c.xs[i], c.ys[i])])) {
      const b = buckets.get(k);
      if (b) b.push(i);
      else buckets.set(k, [i]);
    }
  }
  const near = (x: number, y: number, tol: number): boolean => {
    const bi = Math.floor(x / size);
    const bj = Math.floor(y / size);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const i of buckets.get(`${bi + a},${bj + b}`) ?? []) {
          const [ax, ay, ex, ey] = [c.xs[i - 1], c.ys[i - 1], c.xs[i], c.ys[i]];
          const [dx, dy] = [ex - ax, ey - ay];
          const L = dx * dx + dy * dy;
          const s = L > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
          if (Math.hypot(x - ax - s * dx, y - ay - s * dy) <= tol) return true;
        }
      }
    }
    return false;
  };
  return near;
}

// ---------------------------------------------------------------------------
// The stage, end to end

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;

function compile(cells: Record<string, string>, sliders: string[] = []) {
  const ctx = context();
  const input: CellInput[] = Object.entries(cells).map(([id, source]) =>
    sliders.includes(id) ? { id, source, slider: { min: 0, max: 10 } } : { id, source }
  );
  const program = { cells: input, axes: ['x', 'y'], complex: 'z' };
  const compiled = compileProgram(program, ctx);
  return { ctx, program, compiled };
}

test('cpu-contour: x^2 + y^2 = r^2 with r from another cell, and abs(z) = 1', t => {
  for (const [cells, radius] of [
    [{ r: 'r := 3', c: 'x**2 + y**2 = r**2' }, 3],
    [{ c: 'abs(z) = 1' }, 1],
  ] as const) {
    const { ctx, compiled } = compile(cells);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity !== 'info'),
      [],
      'no problem'
    );
    const ev = createEvaluator(compiled.value, ctx);
    t.deepEqual(ev.diagnostics, [], 'the kernel instantiates');
    const out = ev.run(ev.all(), { ranges: { [X]: [-4, 4], [Y]: [-4, 4] } });
    const [contour] = Object.values(out.contours);
    t.ok(contour, 'a contour');
    const f: F = (x, y) => Math.hypot(x, y) - radius;
    t.ok(contour.xs.length > 100, `${contour.xs.length} points`);
    t.ok(worstDistance(f, contour, 8 / 200) < TOL, `on the circle of radius ${radius}`);
  }
  t.end();
});

test('cpu-contour: a slider re-contours with the same kernel and matches the reference', t => {
  const { ctx, program, compiled } = compile(
    { a: 'a := 1', c: 'sin(x * y) = a / 2', d: 'tan(x) = y^3' },
    ['a']
  );
  const ev = createEvaluator(compiled.value, ctx);
  const ref = analyzeAndPlan(program, ctx).value;
  const refEv = createEvaluatorFromKernels(ref.plan, referenceKernels(ref.plan, ref.program, ctx));
  const view = { ranges: { [X]: [-4, 4], [Y]: [-3, 3] } as const, samples: 120 };
  const stage = compiled.value.plan.cells.c.stages[0];
  const first = ev.run(ev.all(), view).contours[stage];
  const rerun = ev.setUniform('def:a' as SymbolId, 1.5);
  t.ok(rerun.includes(stage), 'the slider re-runs the contour stage');
  const second = ev.run(rerun, view).contours[stage];
  t.notDeepEqual([...second.xs], [...first.xs], 'a new curve');
  const f: F = (x, y) => Math.sin(x * y) - 0.75;
  t.ok(worstDistance(f, second, 8 / 120) < TOL, 'on sin(x*y) = 0.75');

  refEv.setUniform('def:a' as SymbolId, 1.5);
  const expected = refEv.run(refEv.all(), view).contours[stage];
  t.deepEqual([...second.xs], [...expected.xs], 'xs match the reference kernels');
  t.deepEqual([...second.ys], [...expected.ys], 'ys match the reference kernels');

  const tanStage = compiled.value.plan.cells.d.stages[0];
  const tan = ev.run([tanStage], view).contours[tanStage];
  t.ok(tan.rejected > 0, 'tan(x) = y^3: poles rejected through the pipeline too');
  t.end();
});

// `(x^2 + y^2 - 1)^2 = 0` is drawn from its base (D58 P10.6, ticket 2276);
// through a definition the rewrite does not look, so it touches.
test('cpu-contour: h = 0 with h := (x^2 + y^2 - 1)^2 is traced through the evaluator', t => {
  const { ctx, compiled } = compile({
    h: 'h := (x^2 + y^2 - 1)^2',
    c: 'h = 0',
    d: 'x^2 + y^2 = 1',
  });
  const ev = createEvaluator(compiled.value, ctx);
  const view = {
    ranges: { [X]: [-2, 2] as [number, number], [Y]: [-1.5, 1.5] as [number, number] },
  };
  const c = compiled.value.plan.cells.c.stages[0];
  const d = compiled.value.plan.cells.d.stages[0];
  const out = ev.run([c, d], view).contours;
  t.ok(out[c].touches > 0, 'the touching circle: its touches are counted');
  const xs = Array.from(out[c].xs);
  const ys = Array.from(out[c].ys);
  t.ok(xs.length > 0, 'and traced (ticket 2386)');
  t.ok(
    xs.every((x, k) => Math.abs(Math.hypot(x, ys[k]) - 1) < 1e-6),
    'on the unit circle'
  );
  t.equal(out[d].touches, 0, 'the crossing circle has none');
  t.end();
});

test('cpu-contour: the window policy re-contours on leaving the window or zooming in', t => {
  const { ctx, compiled } = compile({ c: 'x^2 + y^2 = 1' });
  const ev = createEvaluator(compiled.value, ctx);
  const stage = compiled.value.plan.cells.c.stages[0];
  const at = (x: [number, number], y: [number, number]) => ({
    ranges: { [X]: x, [Y]: y },
    pixels: { [X]: 400, [Y]: 300 },
  });
  const v0 = at([-2, 2], [-1.5, 1.5]);
  t.deepEqual(ev.onViewChange(v0), [stage], 'stale before the first contour');
  const out = ev.run([stage], v0).contours[stage];
  t.deepEqual(out.window, { x: [-4, 4], y: [-3, 3] }, 'a window twice the view');
  t.deepEqual(out.cells, [200, 150], `${4} px cells over the window`);
  t.deepEqual(ev.onViewChange(v0), [], 'the same view: nothing');
  t.deepEqual(ev.onViewChange(at([-1, 3], [-1, 2])), [], 'a pan inside the window: nothing');
  t.deepEqual(ev.onViewChange(at([0.5, 4.5], [-1.5, 1.5])), [stage], 'a pan out of it');
  t.deepEqual(ev.onViewChange(at([-0.9, 0.9], [-0.7, 0.7])), [stage], 'a zoom in past 2×');
  t.deepEqual(ev.onViewChange(at([-4.5, 4.5], [-1.5, 1.5])), [stage], 'a zoom out');
  t.end();
});
