/**
 * Ticket 1072 (D46 V3, V4, V8): `flow(F, p, t)` draws through the set
 * layers. A trajectory is a parametric curve's lines, a `flow` point and
 * beads a point set's points. A slider the field or the start reads, and
 * a drag of the start point, re-integrate with the same kernels: no
 * shader module, no pipeline. The stops (V4) are runtime diagnostics
 * beside `emptyDrawings`.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { SetLinesLayer } from '../src/plot-types/set-lines.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import { dataToCanvas } from '../src/render/viewport.js';
import type { View } from '../src/render/view.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

const spec = (cells: unknown[]): PlotSpec =>
  ({ view: { 'x-range': [-4, 4], 'y-range': [-3, 3] }, cells }) as unknown as PlotSpec;

const PENDULUM = spec([
  { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } },
  { id: 'b', value: 'b := 0', slider: { min: -2, max: 2 } },
  { id: 'c', value: 'c := 0.25', slider: { min: 0, max: 1 } },
  { id: 'P', value: '(a, b)', display: { 'point-size': 10 } },
  { id: 'traj', value: '{ flow((y, -sin(x) - c*y), (a, b), t) : -2 <= t <= 20 }' },
  { id: 'beads', value: '{ flow((y, -sin(x) - c*y), (a, b), t) : t in 0..20..2 }' },
  { id: 'now', value: 'flow((y, -sin(x) - c*y), (a, b), 3)' },
]);

const counts = (log: GpuLog) => ({ shaders: log.shaders.length, pipelines: log.pipelines });

test('1072: a trajectory, beads and a flow point draw through the set layers', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(PENDULUM);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no warnings or errors: nothing is pending'
  );
  const traj = plot.dataLayers.get('traj') as unknown as SetLinesLayer;
  t.equal(traj?.kind, 'parametric2D', 'the trajectory: a set-lines layer');
  t.equal(traj.lastSet?.kind, 'lines');
  t.ok((traj.lastSet?.xs.length ?? 0) > 50, `${traj.lastSet?.xs.length} vertices`);
  const beads = plot.dataLayers.get('beads') as unknown as PointsLayer;
  t.equal(beads?.kind, 'points', 'the beads: a points layer');
  const now = plot.dataLayers.get('now') as unknown as PointsLayer;
  t.equal(now?.kind, 'points', 'the flow point: a points layer');
  t.equal(plot.describe('traj')?.drawnAs, 'line', 'describe names a trajectory');
  t.match(plot.describe('traj')?.reason ?? '', /^the solution of \(x, y\)′ = /, 'and why');
  t.ok(
    plot
      .diagnostics()
      .some(d => d.cellId === 'traj' && /^draws a line: the solution/.test(d.message)),
    'the info says what it draws'
  );
  t.equal(plot.describe('beads')?.drawnAs, 'points');
  t.end();
});

test('1072: a slider in the field re-integrates with no shader module or pipeline', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(PENDULUM);
  const traj = plot.dataLayers.get('traj') as unknown as SetLinesLayer;
  const values: string[] = [];
  plot.on('value', e => values.push(`${e.name}=${e.value}`));
  const before = counts(log);
  const samples = traj.sampleCount;
  const lengths = new Set<number>();
  for (let k = 1; k <= 20; k++) {
    plot.setValue('c', k * 0.05);
    lengths.add(traj.lastSet!.xs.length);
  }
  t.deepEqual(counts(log), before, '20 slider steps: 0 shader modules, 0 pipelines');
  t.equal(traj.sampleCount, samples + 20, 'one integration per step');
  t.equal(values.length, 20, 'value fired per step');
  t.ok(lengths.size > 1, 'the vertex count changes between steps');
  t.equal(plot.dataLayers.get('traj'), traj as unknown, 'the same layer');

  // A view change never re-integrates: a close one places more vertices (2577).
  const view = (plot as unknown as { view: View }).view;
  const { xs, ys } = traj.lastSet!;
  t.ok(traj.lastSet!.evals > 0, 'a slider step integrates');
  view.apply({ xRange: [xs[0] - 0.01, xs[0] + 0.01], yRange: [ys[0] - 0.01, ys[0] + 0.01] });
  traj.setView(view);
  t.ok(traj.lastSet!.xs.length > xs.length, 'a close view has more vertices');
  t.equal(traj.lastSet!.evals, 0, 'and no evaluation of the field');
  t.end();
});

/** A plot with its gestures attached, and synthetic pointer events (as `point-drag.test.ts`). */
function withPointer(s: PlotSpec) {
  const log = newLog();
  const plot = stubPlot(log);
  const internals = plot as unknown as Record<string, unknown>;
  type Handler = (e: unknown) => void;
  const handlers = new Map<string, Handler[]>();
  internals.canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    parentElement: null,
    offsetLeft: 0,
    offsetTop: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    addEventListener: (type: string, fn: Handler) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    removeEventListener: (type: string, fn: Handler) => {
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter(h => h !== fn)
      );
    },
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
  };
  internals.detachInteractions = null;
  plot.set(s);
  const view = internals.view as View;
  const fire = (type: string, x: number, y: number) => {
    for (const h of handlers.get(type) ?? []) {
      h({
        button: 0,
        pointerId: 1,
        pointerType: 'mouse',
        clientX: x,
        clientY: y,
        shiftKey: false,
        preventDefault: () => {},
      });
    }
  };
  const at = (x: number, y: number) => dataToCanvas(x, y, view.viewport, view.plotRect);
  return { plot: plot as Plot & Internals, log, fire, at };
}

test('1072: dragging the start point re-integrates, fires value, builds nothing', t => {
  const s = withPointer(PENDULUM);
  const traj = s.plot.dataLayers.get('traj') as unknown as SetLinesLayer;
  const values: string[] = [];
  s.plot.on('value', e => values.push(e.name));
  const before = counts(s.log);
  const samples = traj.sampleCount;
  const [px, py] = s.at(1, 0);
  s.fire('pointerdown', px, py);
  for (let k = 1; k <= 10; k++) {
    const [x, y] = s.at(1 + k * 0.1, k * 0.05);
    s.fire('pointermove', x, y);
  }
  const [ux, uy] = s.at(2, 0.5);
  s.fire('pointerup', ux, uy);
  t.ok(Math.abs(s.plot.getValue('a')! - 2) < 1e-9, 'a follows the drag');
  t.ok(Math.abs(s.plot.getValue('b')! - 0.5) < 1e-9, 'b follows the drag');
  t.ok(traj.sampleCount > samples, `re-integrated ${traj.sampleCount - samples} times`);
  t.ok(values.includes('a') && values.includes('b'), 'value fired');
  t.deepEqual(counts(s.log), before, '0 shader modules, 0 pipelines');
  // The trajectory starts at the dragged point at t = 0.
  const set = traj.lastSet!;
  let nearest = Infinity;
  for (let k = 0; k < set.xs.length; k++) {
    nearest = Math.min(nearest, Math.hypot(set.xs[k] - 2, set.ys[k] - 0.5));
  }
  t.ok(nearest < 1e-12, 'through the new start');
  t.end();
});

test("1072: a blow-up's info appears, and goes away when a slider moves the start off it", t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'blow', value: '{ flow((x^2, 1), (a, 0), t) : 0 <= t <= 3 }' },
    ])
  );
  const stops = () =>
    plot.diagnostics().filter(d => d.cellId === 'blow' && /blows up/.test(d.message));
  t.deepEqual(
    stops().map(d => [d.severity, d.message]),
    [['info', 'the trajectory from (1, 0) blows up near t = 1']],
    'the info'
  );
  const seen: number[] = [];
  plot.on('diagnostics', ds => seen.push(ds.length));
  plot.setValue('a', -1);
  t.deepEqual(stops(), [], 'from (−1, 0) it decays: no info');
  t.ok(seen.length > 0, 'the diagnostics event fired');
  plot.setValue('a', 0.5);
  t.match(stops()[0]?.message ?? '', /blows up near t = 2$/, 'from (0.5, 0): near t = 2');
  // A pan never changes it.
  const before = JSON.stringify(plot.diagnostics());
  const view = (plot as unknown as { view: View }).view;
  view.apply({ xRange: [100, 200], yRange: [-1, 1] });
  plot.dataLayers.get('blow')?.setView(view);
  t.equal(JSON.stringify(plot.diagnostics()), before, 'a pan changes nothing');
  t.end();
});
