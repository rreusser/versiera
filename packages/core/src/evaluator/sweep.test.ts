/**
 * Ticket 0076: the evaluator runs set-builder sweeps (D53 §3, §4),
 * GPU-free. Curves and families are sampled over their
 * parameter, re-sampled on their sliders and never on the view; stepped
 * sets give their points in product order.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import { SWEEP_FALLBACK_SAMPLES } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { SWEEP_CURVE_EVALS, SWEEP_GRID_SAMPLES } from './sweep-samples.js';
import { createEvaluator, createEvaluatorFromKernels, type Evaluator } from './evaluator.js';
import type { SetOutput } from './outputs.js';
import type { ViewRanges } from './view-ranges.js';
import { referenceKernels } from './interpret.js';
import { sampleParametric, SWEEP_PLOT_PX } from './sample-parametric.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
/** What a plot passes: ranges and pixels. */
const SCREEN: ViewRanges = {
  ranges: { [X]: [-3, 3], [Y]: [-2, 2] },
  pixels: { [X]: 600, [Y]: 400 },
};

function compiled(cells: CellInput[]): Evaluator {
  const ctx = context();
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  return createEvaluator(r.value, ctx);
}

function reference(cells: CellInput[]): Evaluator {
  const ctx = context();
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return createEvaluatorFromKernels(
    r.value.plan,
    referenceKernels(r.value.plan, r.value.program, ctx)
  );
}

/** The sweep stage of a cell, run once. */
function setOf(ev: Evaluator, cellId: string, view: ViewRanges = SCREEN): SetOutput {
  const id = ev.plan.cells[cellId].stages.at(-1)!;
  const out = ev.run(ev.all(), view).sets[id];
  if (!out) throw new Error(`no set output for ${cellId}`);
  return out;
}

/** The polylines of a set, split at `breakBefore`. */
function polylines(s: SetOutput): { xs: number[]; ys: number[] }[] {
  const starts = [0, ...s.breakBefore, s.xs.length];
  const out: { xs: number[]; ys: number[] }[] = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    out.push({
      xs: Array.from(s.xs.subarray(starts[k], starts[k + 1])),
      ys: Array.from(s.ys.subarray(starts[k], starts[k + 1])),
    });
  }
  return out;
}

const CIRCLE: CellInput[] = [
  { id: 'r', source: 'r := 1.5', slider: { min: 0.5, max: 3 } },
  { id: 'circle', source: '{ (r * cos(t), r * sin(t)) : 0 <= t <= 2*pi }' },
];

test('0076: a circle with a radius slider lies on its circle, and moves with the slider', t => {
  for (const [name, ev] of [
    ['compiled', compiled(CIRCLE)],
    ['reference', reference(CIRCLE)],
  ] as const) {
    const s = setOf(ev, 'circle');
    t.equal(s.kind, 'lines', `${name}: lines`);
    t.deepEqual(s.breakBefore, [], `${name}: one closed curve, no breaks`);
    const worst = Math.max(...Array.from(s.xs, (x, i) => Math.abs(Math.hypot(x, s.ys[i]) - 1.5)));
    t.ok(worst < 1e-12, `${name}: every point at radius 1.5 (worst ${worst})`);
    t.ok(Math.abs(s.xs[0] - 1.5) < 1e-12 && Math.abs(s.ys[0]) < 1e-12, `${name}: starts at t = 0`);
    t.ok(s.evals <= SWEEP_CURVE_EVALS, `${name}: ${s.evals} evaluations, within the bound`);
    const box = [...s.extent!.x, ...s.extent!.y];
    t.ok(
      box.every((v, k) => Math.abs(v - (k % 2 ? 1.5 : -1.5)) < 1e-3),
      `${name}: the extent is the circle's box (${box.map(v => v.toFixed(4))})`
    );

    const sweepId = ev.plan.cells.circle.stages.at(-1)!;
    const rerun = ev.setUniform('def:r' as SymbolId, 2);
    t.ok(rerun.includes(sweepId), `${name}: the slider re-runs the sweep`);
    const moved = ev.run(rerun, SCREEN).sets[sweepId];
    const r2 = Math.max(
      ...Array.from(moved.xs, (x, i) => Math.abs(Math.hypot(x, moved.ys[i]) - 2))
    );
    t.ok(r2 < 1e-12, `${name}: radius 2 after setUniform`);
  }
  t.end();
});

test('0076: pan and zoom at a set’s own scale never re-sample it', t => {
  const ev = compiled(CIRCLE);
  setOf(ev, 'circle');
  const sweepId = ev.plan.cells.circle.stages.at(-1)!;
  t.deepEqual(ev.onView([X, Y]), [], 'no view trigger');
  for (const view of [
    SCREEN,
    { ranges: { [X]: [100, 103], [Y]: [-1, 1] }, pixels: { [X]: 600, [Y]: 400 } },
    { ranges: { [X]: [-1e6, 1e6], [Y]: [-1e6, 1e6] }, pixels: { [X]: 10, [Y]: 10 } },
  ] as ViewRanges[]) {
    t.notOk(ev.onViewChange(view).includes(sweepId), 'not stale on any view');
  }
  // Same slots, any view: the same samples.
  const a = setOf(ev, 'circle', SCREEN);
  const b = setOf(ev, 'circle', {
    ranges: { [X]: [40, 41], [Y]: [7, 8] },
    pixels: { [X]: 3000, [Y]: 50 },
  });
  t.deepEqual(Array.from(a.xs), Array.from(b.xs), 'the view does not change the samples');
  t.end();
});

test('0076: the compiled sweep and the reference interpreter agree', t => {
  const cells: CellInput[] = [
    ...CIRCLE,
    { id: 'liss', source: '{ (cos(3*t), sin(2*t)) : 0 <= t <= 2*pi }' },
    { id: 'polar', source: '{ exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }' },
    { id: 'family', source: '{ (t, r * k * t^2) : k in -2..2..1, -1 <= t <= 1 }' },
    { id: 'lattice', source: '{ (m, n) : m in 1..10..1, n in 1..10..1 }' },
  ];
  const a = compiled(cells);
  const b = reference(cells);
  for (const id of ['circle', 'liss', 'polar', 'family', 'lattice']) {
    const sa = setOf(a, id);
    const sb = setOf(b, id);
    t.equal(sa.xs.length, sb.xs.length, `${id}: same number of points`);
    let worst = 0;
    for (let i = 0; i < sa.xs.length; i++) {
      worst = Math.max(worst, Math.abs(sa.xs[i] - sb.xs[i]), Math.abs(sa.ys[i] - sb.ys[i]));
    }
    t.ok(worst < 1e-12, `${id}: points agree (worst ${worst})`);
    t.deepEqual(sa.breakBefore, sb.breakBefore, `${id}: same breaks`);
  }
  t.end();
});

test('0076: a Lissajous figure is one closed curve inside the unit square', t => {
  const ev = compiled([{ id: 'liss', source: '{ (cos(3*t), sin(2*t)) : 0 <= t <= 2*pi }' }]);
  const s = setOf(ev, 'liss');
  t.deepEqual(s.breakBefore, [], 'no breaks');
  const n = s.xs.length - 1;
  t.ok(Math.abs(s.xs[0] - s.xs[n]) < 1e-12 && Math.abs(s.ys[0] - s.ys[n]) < 1e-12, 'closed');
  t.ok(s.extent!.x[0] >= -1 && s.extent!.x[1] <= 1 && s.extent!.x[1] > 0.999, 'x fills [-1, 1]');
  t.ok(s.extent!.y[1] > 0.999, 'y reaches 1');
  t.end();
});

test('1355: two families draw the 11 circles and 11 rays a mapped grid drew', t => {
  for (const [which, build] of [
    ['compiled', compiled],
    ['reference', reference],
  ] as const) {
    const ev = build([
      { id: 'circles', source: '{ exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }' },
      { id: 'rays', source: '{ exp(u + v*i) : -1 <= u <= 1, v in -pi..pi..(pi + pi)/10 }' },
    ]);
    const circles = polylines(setOf(ev, 'circles'));
    const rays = polylines(setOf(ev, 'rays'));
    t.equal(circles.length + rays.length, 22, `${which}: 22 polylines`);
    // Constant u: circles of radius e^u.
    circles.forEach((l, k) => {
      const r = Math.exp(-1 + (2 * k) / 10);
      const worst = Math.max(...l.xs.map((x, i) => Math.abs(Math.hypot(x, l.ys[i]) - r)));
      t.ok(worst < 1e-12, `${which} circle ${k}: radius e^${(-1 + (2 * k) / 10).toFixed(1)}`);
    });
    // Constant v: rays at angle v, both ends included.
    rays.forEach((l, k) => {
      const v = -Math.PI + (2 * Math.PI * k) / 10;
      const worst = Math.max(...l.xs.map((x, i) => Math.abs(Math.sin(Math.atan2(l.ys[i], x) - v))));
      t.ok(worst < 1e-12, `${which} ray ${k}: at angle ${v.toFixed(3)}`);
    });
  }
  t.end();
});

test('0076: a family draws one curve per stepped value; a range can read a slider', t => {
  const ev = compiled([
    { id: 'a', source: 'a := 2', slider: { min: 1, max: 5 } },
    { id: 'family', source: '{ (t, k * t) : k in 1..3..1, 0 <= t <= a }' },
  ]);
  const s = setOf(ev, 'family');
  const lines = polylines(s);
  t.equal(lines.length, 3, 'three curves');
  lines.forEach((l, k) => {
    t.ok(
      l.xs.every((x, i) => Math.abs(l.ys[i] - (k + 1) * x) < 1e-12),
      `curve ${k}: y = ${k + 1}·t`
    );
  });
  t.deepEqual(s.extent!.x, [0, 2], 't runs over 0..a');
  const id = ev.plan.cells.family.stages.at(-1)!;
  const moved = ev.run(ev.setUniform('def:a' as SymbolId, 4), SCREEN).sets[id];
  t.deepEqual(moved.extent!.x, [0, 4], 'moving a re-samples over 0..4');
  t.end();
});

test('0076: stepped sets give their points in product order, last parameter fastest', t => {
  const ev = compiled([
    { id: 'lattice', source: '{ (m, n) : m in 1..10..1, n in 1..10..1 }' },
    { id: 'roots', source: '{ exp(2*pi*i*k/7) : k in 0..6..1 }' },
  ]);
  const s = setOf(ev, 'lattice');
  t.equal(s.kind, 'points', 'points');
  t.equal(s.xs.length, 100, '100 points');
  t.deepEqual([s.xs[0], s.ys[0], s.xs[1], s.ys[1], s.xs[10], s.ys[10]], [1, 1, 1, 2, 2, 1]);
  const roots = setOf(ev, 'roots');
  t.equal(roots.xs.length, 7, 'seven roots');
  t.ok(
    Array.from(roots.xs).every((x, k) => Math.abs(Math.hypot(x, roots.ys[k]) - 1) < 1e-12),
    'on the unit circle'
  );
  t.end();
});

test('2848: a point left out leaves no gap in the columns, and the next one starts a line', t => {
  const ev = compiled([
    {
      id: 'p',
      source: '{ (k, 1 / (k - 3)) : k in 1..6 }',
      display: { pointSize: '10 * k' },
      perSample: { 'point-set': ['pointSize'] },
    } as CellInput,
  ]);
  const s = setOf(ev, 'p');
  t.deepEqual([...s.xs], [1, 2, 4, 5, 6], 'k = 3 has no value');
  t.deepEqual([...s.ys], [-1 / 2, -1, 1, 1 / 2, 1 / 3]);
  t.deepEqual([...(s.members ?? [])], [0, 1, 3, 4, 5], 'the others keep their members');
  t.deepEqual([...(s.attributes?.pointSize ?? [])], [10, 20, 40, 50, 60], 'and their sizes');
  t.deepEqual(s.breakBefore, [2]);
  t.deepEqual(s.extent, { x: [1, 6], y: [-1, 1] });
  t.equal(s.evals, 6);
  const none = setOf(compiled([{ id: 'p', source: '{ (k, 0 / 0) : k in 1..3 }' }]), 'p');
  t.deepEqual([none.xs.length, none.members?.length, none.extent], [0, 0, null], 'none left');
  t.end();
});

test('0547: each parameter of a stepped set keeps its own step, start and end', t => {
  /** The product of two stepped ranges, the last fastest. */
  const lattice = (a: number[], b: number[]) => a.flatMap(m => b.map(n => [m, n]));
  const range = (start: number, end: number, step: number) =>
    Array.from({ length: Math.floor((end - start) / step + 1e-9) + 1 }, (_, k) => start + k * step);
  const cases: [string, number[][]][] = [
    ['{ (m, n) : m in 1..5..1, n in 1..5..0.5 }', lattice(range(1, 5, 1), range(1, 5, 0.5))],
    ['{ (m, n) : m in 1..5..0.5, n in 1..5..1 }', lattice(range(1, 5, 0.5), range(1, 5, 1))],
    [
      '{ (m, n) : m in -2..1..0.75, n in 3..4..0.25 }',
      lattice(range(-2, 1, 0.75), range(3, 4, 0.25)),
    ],
  ];
  for (const [which, build] of [
    ['compiled', compiled],
    ['reference', reference],
  ] as const) {
    for (const [source, expected] of cases) {
      const s = setOf(build([{ id: 'grid', source }]), 'grid');
      const got = Array.from(s.xs, (x, k) => [x, s.ys[k]]);
      t.equal(got.length, expected.length, `${which} ${source}: ${expected.length} points`);
      t.ok(
        got.length === expected.length &&
          got.every(
            ([x, y], k) => Math.abs(x - expected[k][0]) + Math.abs(y - expected[k][1]) < 1e-12
          ),
        `${which} ${source}: coordinates in product order`
      );
    }
  }
  t.end();
});

test('0076: headless, a curve is a uniform grid of SWEEP_FALLBACK_SAMPLES', t => {
  const ev = compiled(CIRCLE);
  const s = setOf(ev, 'circle', { ranges: {} });
  t.equal(s.xs.length, SWEEP_FALLBACK_SAMPLES, `${SWEEP_FALLBACK_SAMPLES} points`);
  const fewer = setOf(ev, 'circle', { ranges: {}, samples: 9 });
  t.equal(fewer.xs.length, 9, '`samples` overrides it');
  t.end();
});

test('0076: a curve breaks at a pole and at a domain edge', t => {
  const ev = compiled([
    { id: 'hyp', source: '{ (t, 1/t) : -1 <= t <= 1 }' },
    { id: 'edge', source: '{ (t, sqrt(t)) : -1 <= t <= 1 }' },
  ]);
  const hyp = polylines(setOf(ev, 'hyp'));
  t.equal(hyp.length, 2, '1/t: two branches');
  t.ok(hyp[0].xs.every(x => x < 0) && hyp[1].xs.every(x => x > 0), 'no segment crosses t = 0');
  const edge = setOf(ev, 'edge');
  t.deepEqual(edge.breakBefore, [], 'sqrt: one piece');
  t.ok(edge.xs[0] >= 0 && edge.xs[0] < 1e-9, `sqrt: starts at the domain edge (${edge.xs[0]})`);
  t.end();
});

test('0076: sampleParametric refines where a curve bends and breaks at a jump', t => {
  const out = new Float64Array(2);
  // A tight spiral: chords on a coarse grid, refined to < 0.5 px at its own scale.
  const spiral = (s: number, o: Float64Array) => {
    o[0] = s * Math.cos(40 * s);
    o[1] = s * Math.sin(40 * s);
  };
  const s = sampleParametric(spiral, [0, 1], { gridSamples: 64, maxExtraEvals: 4096 });
  t.ok(s.xs.length > 64, `refined: ${s.xs.length} points`);
  t.ok(s.evals <= 64 + 4096, 'within the bound');
  t.deepEqual(s.breakBefore, [], 'continuous');
  // A step in y at t = 0.5.
  const step = (u: number, o: Float64Array) => {
    o[0] = u;
    o[1] = u < 0.5 ? 0 : 1;
  };
  const j = sampleParametric(step, [0, 1], { gridSamples: 64, maxExtraEvals: 4096 });
  t.equal(j.breakBefore.length, 1, 'one break');
  const k = j.breakBefore[0];
  t.ok(j.xs[k - 1] < 0.5 && j.xs[k] >= 0.5, 'between the two sides of the step');
  t.ok(0.5 - j.xs[k - 1] < 1e-6, 'the left side runs up to the step');
  spiral(0, out);
  t.end();
});

/** The farthest the curve gets from the sampled segments, in pixels at the sampler's scale. */
function worstError(
  curve: (t: number) => [number, number],
  s: { ts: Float64Array; xs: Float64Array; ys: Float64Array; breakBefore: number[] }
): number {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < s.xs.length; i++) {
    x0 = Math.min(x0, s.xs[i]);
    x1 = Math.max(x1, s.xs[i]);
    y0 = Math.min(y0, s.ys[i]);
    y1 = Math.max(y1, s.ys[i]);
  }
  const scale = SWEEP_PLOT_PX / Math.max(x1 - x0, y1 - y0);
  const breaks = new Set(s.breakBefore);
  let worst = 0;
  for (let i = 0; i + 1 < s.ts.length; i++) {
    if (breaks.has(i + 1)) continue;
    const [ax, ay] = [s.xs[i], s.ys[i]];
    const [ux, uy] = [s.xs[i + 1] - ax, s.ys[i + 1] - ay];
    const l2 = ux * ux + uy * uy;
    for (let k = 1; k < 16; k++) {
      const [px, py] = curve(s.ts[i] + ((s.ts[i + 1] - s.ts[i]) * k) / 16);
      const h = l2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * ux + (py - ay) * uy) / l2)) : 0;
      worst = Math.max(worst, Math.hypot(px - ax - h * ux, py - ay - h * uy) * scale);
    }
  }
  return worst;
}

test('sampleParametric: what the grid cannot see is found by looking inside its intervals', t => {
  const options = {
    gridSamples: SWEEP_GRID_SAMPLES,
    maxExtraEvals: SWEEP_CURVE_EVALS - SWEEP_GRID_SAMPLES,
  };
  const cases: [string, (t: number) => [number, number], [number, number]][] = [
    // In step with a grid of 256, and nearly so with one of 129: its samples lie on a line.
    ['sin(255 t)', u => [u, Math.sin(255 * u)], [0, 2 * Math.PI]],
    // Sixteen oscillations, thirteen of them inside the first few intervals.
    ['sin(1 / t)', u => [u, Math.sin(1 / u)], [0.01, 1]],
    // Narrower than an interval of the grid, and between two of its samples.
    ['a spike', u => [u, Math.exp(-(((u - 0.503) * 2000) ** 2))], [0, 1]],
    // 78 loops that cross each other.
    ['a 37:41 Lissajous figure', u => [Math.sin(37 * u), Math.sin(41 * u)], [0, 2 * Math.PI]],
    ['a spiral of 100 turns', u => [u * Math.cos(u), u * Math.sin(u)], [0, 200 * Math.PI]],
  ];
  for (const [name, curve, range] of cases) {
    const s = sampleParametric(
      (u, o) => {
        [o[0], o[1]] = curve(u);
      },
      range,
      options
    );
    const worst = worstError(curve, s);
    t.ok(
      worst < 1,
      `${name}: within a pixel of the curve (${worst.toFixed(2)} px, ${s.evals} evaluations)`
    );
    t.ok(s.evals <= SWEEP_CURVE_EVALS, 'inside the budget');
    t.equal(s.breakBefore.length, 0, 'in one piece');
  }
  t.end();
});

test('sampleParametric: a curve the grid already draws costs the grid, and a jump a few more', t => {
  const options = {
    gridSamples: SWEEP_GRID_SAMPLES,
    maxExtraEvals: SWEEP_CURVE_EVALS - SWEEP_GRID_SAMPLES,
  };
  const circle = sampleParametric(
    (u, o) => {
      o[0] = Math.cos(u);
      o[1] = Math.sin(u);
    },
    [0, 2 * Math.PI],
    options
  );
  t.ok(circle.evals <= SWEEP_GRID_SAMPLES + 1, `a circle: ${circle.evals} evaluations`);
  t.ok(worstError(u => [Math.cos(u), Math.sin(u)], circle) < 0.1, 'and a tenth of a pixel');
  // A step: refinement gives the interval up to the jump test, which breaks the curve.
  const step = sampleParametric(
    (u, o) => {
      o[0] = u;
      o[1] = u < 0.3 ? 0 : 1;
    },
    [0, 1],
    options
  );
  t.equal(step.breakBefore.length, 1, 'a step: one break');
  t.ok(step.evals < SWEEP_GRID_SAMPLES + 120, `for ${step.evals} evaluations`);
  // Out of budget, the points that were evaluated are all kept, in order.
  const short = sampleParametric(
    (u, o) => {
      o[0] = u;
      o[1] = Math.sin(300 * u);
    },
    [0, 2 * Math.PI],
    { gridSamples: 256, maxExtraEvals: 1000 }
  );
  t.equal(short.evals, 1256, 'out of budget: all of it spent');
  t.equal(short.ts.length, 1256, 'and every evaluation a point');
  t.ok(
    short.ts.every((u, i) => i === 0 || u > short.ts[i - 1]),
    'in order'
  );
  t.end();
});

test('0077: a point follows its slider; a finite set gives its points in order', t => {
  const cells: CellInput[] = [
    { id: 'a', source: 'a := 1', slider: { min: -3, max: 3 } },
    { id: 'tracer', source: '(a, sin(a))' },
    { id: 'data', source: '{ (0, 1), (1, 3), (2, 2), (3, 5) }' },
    { id: 'w', source: '{ 1 + 2i, a * i, }' },
    { id: 'hole', source: '{ (0, 0), (1, sqrt(a - 2)), (2, 0) }' },
  ];
  for (const [name, ev] of [
    ['compiled', compiled(cells)],
    ['reference', reference(cells)],
  ] as const) {
    const tracer = setOf(ev, 'tracer');
    t.equal(tracer.kind, 'points', `${name}: points`);
    t.deepEqual([tracer.xs[0], tracer.ys[0]], [1, Math.sin(1)], `${name}: (1, sin 1)`);
    const id = ev.plan.cells.tracer.stages.at(-1)!;
    const rerun = ev.setUniform('def:a' as SymbolId, 2);
    t.ok(rerun.includes(id), `${name}: the slider re-runs the points stage`);
    const moved = ev.run(rerun, SCREEN).sets[id];
    t.deepEqual([moved.xs[0], moved.ys[0]], [2, Math.sin(2)], `${name}: (2, sin 2)`);
    t.deepEqual(moved.extent, { x: [2, 2], y: [Math.sin(2), Math.sin(2)] }, `${name}: extent`);

    const data = setOf(ev, 'data');
    t.deepEqual(Array.from(data.xs), [0, 1, 2, 3], `${name}: data x in order`);
    t.deepEqual(Array.from(data.ys), [1, 3, 2, 5], `${name}: data y in order`);
    const w = setOf(ev, 'w');
    t.deepEqual(
      [Array.from(w.xs), Array.from(w.ys)],
      [
        [1, 0],
        [2, 2],
      ],
      `${name}: complex elements are (re, im) (D52 §3)`
    );
    // a = 2 here: sqrt(0) = 0 is finite; at 1 the middle point is NaN.
    ev.setUniform('def:a' as SymbolId, 1);
    const hole = setOf(ev, 'hole');
    t.deepEqual(Array.from(hole.xs), [0, 2], `${name}: a non-finite point is left out`);
    t.deepEqual(hole.breakBefore, [1], `${name}: and a polyline breaks there`);
  }
  t.end();
});

test('0077: a point on time moves every frame', t => {
  const ev = compiled([{ id: 'p', source: '(cos(@time), sin(@time))' }]);
  const id = ev.plan.cells.p.stages.at(-1)!;
  t.ok(ev.plan.continuous, 'the plan animates');
  const frame = ev.onFrame(Math.PI / 2);
  t.ok(frame.includes(id), 'a frame re-runs the points stage');
  const out = ev.run(frame, SCREEN).sets[id];
  t.ok(Math.abs(out.xs[0]) < 1e-12 && Math.abs(out.ys[0] - 1) < 1e-12, 'at (0, 1)');
  t.end();
});

test('2186, 2191: a set over a list whose length or members follow a slider draws them', t => {
  const n = { id: 'n', source: 'n := 5', slider: { min: 2, max: 20, step: 1 } };
  const a = { id: 'a', source: 'a := 0.5', slider: { min: -1, max: 1 } };
  const ev = compiled([
    n,
    a,
    { id: 'E', source: 'E := [ -1 + 2 * k / (n - 1) : k in 0..n - 1 ]' },
    { id: 'byMember', source: '{ (v, 0) : v in E }' },
    { id: 'byIndex', source: '{ (E[k], 0) : k in 0..n - 1 }' },
    { id: 'R', source: 'R := { j / 10 : j in 0..5, a > 0 }' },
    { id: 'kept', source: '{ (cos(t), sin(t)) : t in R }' },
  ]);
  const finite = (s: SetOutput) =>
    Array.from(s.xs).filter((x, k) => Number.isFinite(x) && Number.isFinite(s.ys[k]));
  const m = setOf(ev, 'byMember');
  const k = setOf(ev, 'byIndex');
  t.deepEqual(m.xs, k.xs, 'the same points as the indexed form');
  t.deepEqual(finite(m), [-1, -0.5, 0, 0.5, 1], 'five points at n = 5');
  const id = ev.plan.cells.byMember.stages.at(-1)!;
  const moved = ev.run(ev.setUniform('def:n' as SymbolId, 3), SCREEN).sets[id];
  t.deepEqual(moved && finite(moved), [-1, 0, 1], 'three at n = 3');
  t.equal(finite(setOf(ev, 'kept')).length, 6, 'a > 0 keeps six');
  const kid = ev.plan.cells.kept.stages.at(-1)!;
  const none = ev.run(ev.setUniform('def:a' as SymbolId, -0.5), SCREEN).sets[kid];
  t.equal(none ? finite(none).length : -1, 0, 'a < 0 keeps none');
  t.end();
});
