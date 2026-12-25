/**
 * D54 §4 (ticket 1348): every fast path has a general path that draws
 * the same picture. Each case is compiled twice, once as the planner
 * plans it and once with the debug option `generalPaths`, which evaluates
 * every member on its own (`general.ts`); the outputs must agree.
 *
 * | Fast path | Its general case |
 * | --- | --- |
 * | a stepped sweep of points | a finite collection of points |
 * | a curve sampled adaptively, a family of them | points over one interval |
 * | one integration serving a trajectory's times | a collection of `flow` values |
 * | one sweep for a set of drawings | a finite collection of drawings |
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, type Evaluator } from './evaluator.js';
import type { DrawingOutput, SetOutput } from './outputs.js';
import type { ViewRanges } from './view-ranges.js';

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
/** Headless: a curve is a uniform grid of `samples` points on both paths. */
const HEADLESS: ViewRanges = { ranges: { [X]: [-3, 3], [Y]: [-2, 2] }, samples: 64 };
/** What a plot passes: the fast path samples a curve adaptively. */
const SCREEN: ViewRanges = {
  ranges: { [X]: [-3, 3], [Y]: [-2, 2] },
  pixels: { [X]: 600, [Y]: 400 },
  samples: 64,
};

function evaluator(cells: CellInput[], general: boolean): Evaluator {
  const ctx = { registry: composeRegistry([]) };
  const r = compileProgram(
    {
      cells,
      axes: ['x', 'y'],
      complex: 'z',
      ...(general ? { options: { generalPaths: true } } : {}),
    },
    ctx
  );
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  return createEvaluator(r.value, ctx);
}

/** The cell's output on both paths. */
function both(
  cells: CellInput[],
  view: ViewRanges = HEADLESS,
  cellId = 'c'
): { fast: SetOutput | DrawingOutput; general: SetOutput | DrawingOutput } {
  const run = (general: boolean) => {
    const ev = evaluator(cells, general);
    const id = ev.plan.cells[cellId].stages.at(-1)!;
    const out = ev.run(ev.all(), view);
    const result = out.sets[id] ?? out.drawings[id];
    if (!result) throw new Error(`no output for ${cellId}`);
    // Only a sweep has a fast path to compare with.
    const kind = ev.plan.stages.find(s => s.id === id)?.kind;
    if (kind !== 'cpu-sample-sweep') throw new Error(`${cellId} is a ${kind}, not a sweep`);
    return result;
  };
  return { fast: run(false), general: run(true) };
}

function isSet(o: SetOutput | DrawingOutput): o is SetOutput {
  return 'xs' in o;
}

/** The polylines of a set, split at `breakBefore`. */
function polylines(s: SetOutput): [number, number][][] {
  const starts = [0, ...s.breakBefore, s.xs.length];
  const out: [number, number][][] = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    const line: [number, number][] = [];
    for (let i = starts[k]; i < starts[k + 1]; i++) line.push([s.xs[i], s.ys[i]]);
    out.push(line);
  }
  return out;
}

/** The largest difference between two arrays of numbers of one length, or Infinity. */
function maxDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
}

/** How far a point lies from a polyline. */
function distanceTo(line: readonly [number, number][], [x, y]: [number, number]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [x0, y0] = line[i];
    const [x1, y1] = line[i + 1];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len));
    best = Math.min(best, Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy)));
  }
  if (line.length === 1) best = Math.hypot(x - line[0][0], y - line[0][1]);
  return best;
}

/** The same points, in the same order, with the same breaks. */
function samePoints(t: test.Test, label: string, cells: CellInput[], tolerance = 1e-12) {
  const { fast, general } = both(cells);
  if (!isSet(fast) || !isSet(general)) {
    t.fail(`${label}: a set on both paths`);
    return;
  }
  t.equal(general.kind, fast.kind, `${label}: ${fast.kind} on both paths`);
  t.ok(fast.xs.length > 0, `${label}: something is drawn`);
  t.ok(maxDiff(general.xs, fast.xs) <= tolerance, `${label}: the same x`);
  t.ok(maxDiff(general.ys, fast.ys) <= tolerance, `${label}: the same y`);
  t.deepEqual(general.breakBefore, fast.breakBefore, `${label}: the same breaks`);
}

/** Half a pixel of `SCREEN`: the fast path's chords may be this far from the curve. */
const HALF_PIXEL = 0.5 * (6 / 600);

/** Inside the view: the fast path drops samples many screens away (`CLAMP_SCREENS`). */
function visible([x, y]: [number, number]): boolean {
  return Math.abs(x) <= 3 && Math.abs(y) <= 2;
}

/**
 * The same curves: every general vertex in the view lies on the fast
 * path's polyline. With `samples` alone both paths sample one uniform
 * grid; on a screen the fast path refines adaptively, so a vertex may sit
 * up to half a pixel from its chords.
 */
function sameCurves(t: test.Test, label: string, cells: CellInput[], tolerance: number) {
  for (const [name, view, allowed] of [
    ['uniform', HEADLESS, tolerance],
    ['adaptive', SCREEN, Math.max(tolerance, HALF_PIXEL)],
  ] as const) {
    const { fast, general } = both(cells, view);
    if (!isSet(fast) || !isSet(general)) {
      t.fail(`${label}: a set on both paths`);
      continue;
    }
    const a = polylines(fast);
    const b = polylines(general);
    t.equal(b.length, a.length, `${label} (${name}): ${a.length} polylines on both paths`);
    let worst = 0;
    b.forEach((line, k) => {
      for (const p of line) if (visible(p)) worst = Math.max(worst, distanceTo(a[k] ?? [], p));
    });
    t.ok(
      worst <= allowed,
      `${label} (${name}): every general vertex on the fast curve (${worst.toExponential(1)})`
    );
  }
}

test('1348: a stepped sweep of points and its general path agree', t => {
  samePoints(t, 'one parameter', [{ id: 'c', source: '{ (k, k^2) : k in 1..5 }' }]);
  samePoints(t, 'a product', [{ id: 'c', source: '{ (m, n) : m in 1..3, n in 0..1..0.25 }' }]);
  samePoints(t, 'complex members', [{ id: 'c', source: '{ exp(2*pi*i*k/7) : k in 0..6 }' }]);
  samePoints(t, 'a gap where a member is not real', [
    { id: 'c', source: '{ (k, sqrt(k)) : k in -2..3 }', numbers: 'real' },
  ]);
  samePoints(t, "a function's results", [
    { id: 'f', source: 'f(k) := (k, k^2)' },
    { id: 'c', source: '{ f(k) : k in 1..4 }' },
  ]);
  t.end();
});

test('1348: a curve, a family of curves and their general path agree', t => {
  sameCurves(t, 'a circle', [{ id: 'c', source: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }' }], 1e-12);
  sameCurves(
    t,
    'a family',
    [{ id: 'c', source: '{ (r*cos(t), r*sin(t)) : r in 1..3, 0 <= t <= 2*pi }' }],
    1e-12
  );
  sameCurves(
    t,
    'a polar family',
    [{ id: 'c', source: '{ exp(u + v*i) : u in -1..1..0.5, -pi <= v <= pi }' }],
    1e-12
  );
  sameCurves(t, 'an open end', [{ id: 'c', source: '{ (t, 1/t) : 0 < t <= 2 }' }], 1e-12);
  t.end();
});

test('1348: a trajectory and a collection of flow values agree', t => {
  const F = 'F(u, v) := (v, -sin(u))';
  // The general path integrates to each time on its own: the two agree
  // to the integrator's tolerance (relative error 10⁻⁶), not exactly.
  samePoints(
    t,
    'the state at stepped times',
    [
      { id: 'F', source: F },
      { id: 'c', source: '{ flow(F, (1, 0), t) : t in 0..10..0.5 }' },
    ],
    1e-4
  );
  samePoints(
    t,
    'one state per start',
    [
      { id: 'F', source: F },
      { id: 'c', source: '{ flow(F, (a, 0), 3) : a in 0.5..2..0.5 }' },
    ],
    1e-4
  );
  sameCurves(
    t,
    'a trajectory',
    [
      { id: 'F', source: F },
      { id: 'c', source: '{ flow(F, (1, 0), t) : 0 <= t <= 10 }' },
    ],
    1e-3
  );
  sameCurves(
    t,
    'a family of trajectories',
    [
      { id: 'F', source: F },
      { id: 'c', source: '{ flow(F, (a, 0), t) : a in 0.5..1.5..0.5, 0 <= t <= 6 }' },
    ],
    1e-3
  );
  t.end();
});

test('1348: a set of drawings and its general path agree', t => {
  const cases: [string, CellInput[]][] = [
    ['circles', [{ id: 'c', source: '{ circle((k, 0), k / 10) : k in 1..5 }' }]],
    [
      'a drawing function',
      [
        { id: 'dot', source: 'dot(p) := circle(p, 0.1)' },
        { id: 'c', source: '{ dot((k, k^2)) : k in 1..5 }' },
      ],
    ],
    ['segments', [{ id: 'c', source: '{ segment((0, 0), (cos(k), sin(k))) : k in 0..6 }' }]],
    ['texts', [{ id: 'c', source: "{ text('k = ${k}', (k, 0)) : k in 1..3 }" }]],
    ['a polygon over a list', [{ id: 'c', source: 'polygon([ (cos(k), sin(k)) : k in 0..5 ])' }]],
  ];
  for (const [label, cells] of cases) {
    const { fast, general } = both(cells);
    if (isSet(fast) || isSet(general)) {
      t.fail(`${label}: drawings on both paths`);
      continue;
    }
    t.ok(fast.count > 0, `${label}: something is drawn`);
    t.equal(general.count, fast.count, `${label}: ${fast.count} on both paths`);
    t.deepEqual(Array.from(general.values), Array.from(fast.values), `${label}: the same numbers`);
    t.deepEqual(general.starts, fast.starts, `${label}: the same layout`);
    t.deepEqual(general.contents, fast.contents, `${label}: the same contents`);
  }
  t.end();
});
