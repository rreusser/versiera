/**
 * D50 (ticket 1302): the plot writes the window's corners as host values,
 * so a drawing placed with `view(u, v)` re-runs on a pan, builds nothing,
 * and stays out of auto-fit.
 */

import './renderers.js';
import test from 'tape';
import type { Layer, RerunCause } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';

const g = globalThis as { window?: unknown };
if (g.window === undefined) g.window = { devicePixelRatio: 1 };

type Frames = { evaluator: unknown; runHostValues(ev: unknown, time: number): void };

function setUp(spec: PlotSpec): { plot: Plot & Internals; log: GpuLog; view: View; frame(): void } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  const view = (plot as unknown as { view: View }).view;
  const frames = plot as unknown as Frames;
  const frame = () => {
    if (frames.evaluator) frames.runHostValues(frames.evaluator, 0);
  };
  frame();
  return { plot, log, view, frame };
}

/** Record each layer's reruns, by cell id. */
function spy(plot: Plot & Internals): [string, RerunCause | undefined][] {
  const calls: [string, RerunCause | undefined][] = [];
  for (const [id, layer] of plot.dataLayers) {
    const l = layer as Layer & { rerun?: Layer['rerun'] };
    const rerun = l.rerun?.bind(l);
    if (!rerun) continue;
    l.rerun = (stage, cause) => {
      calls.push([id, cause]);
      rerun(stage, cause);
    };
  }
  return calls;
}

const close = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) < 1e-9);

test('1302: a pan re-runs only the drawings placed by the window, as `view`, and builds nothing', t => {
  const { plot, log, view, frame } = setUp({
    cells: [
      { id: 'curve', value: 'y = sin(x)' },
      { id: 'mark', value: 'view(0.9, 0.1)' },
      { id: 'ring', value: 'circle(view(0.5, 0.5), 0.1)' },
      { id: 'still', value: '(0.2, 0.3)' },
    ],
  });
  const calls = spy(plot);
  const built = [log.shaders.length, log.pipelines];
  view.pan(40, -25);
  frame();
  t.deepEqual(
    calls.map(([id]) => id).sort(),
    ['mark', 'ring'],
    'the anchored point and circle re-run; the curve and the fixed point do not'
  );
  t.ok(
    calls.every(([, cause]) => cause === 'view'),
    'as a `view` rerun'
  );
  t.deepEqual([log.shaders.length, log.pipelines], built, '0 shader modules, 0 pipelines');
  t.end();
});

test('1302: a definition without view re-runs nothing on a pan', t => {
  const { plot, view, frame } = setUp({
    cells: [
      { id: 'curve', value: 'y = sin(x)' },
      { id: 'p', value: '(0.2, 0.3)' },
    ],
  });
  const calls = spy(plot);
  view.pan(40, -25);
  frame();
  view.zoomAt(1.5, 100, 100);
  frame();
  t.deepEqual(calls, [], 'no layer re-runs');
  t.end();
});

test('1302: an anchored drawing is left out of auto-fit', t => {
  const points = { id: 'pts', value: '{(1, 2), (3, 5)}' };
  const alone = setUp({ view: {}, cells: [points] }).view.viewport;
  const { view } = setUp({
    view: {},
    cells: [
      points,
      { id: 'mark', value: 'view(0.95, 0.95)' },
      { id: 'ring', value: 'circle(view(0.1, 0.1), 0.5)' },
    ],
  });
  t.ok(close(view.viewport.xRange, alone.xRange), 'x as for the points alone');
  t.ok(close(view.viewport.yRange, alone.yRange), 'y as for the points alone');
  t.end();
});

test('1302: a plot of anchored drawings only keeps the default window', t => {
  const empty = setUp({ view: {}, cells: [] }).view.viewport;
  const { view } = setUp({
    view: {},
    cells: [
      { id: 'mark', value: 'view(0.95, 0.95)' },
      { id: 'ring', value: 'circle(view(0.1, 0.9), 0.5)' },
    ],
  });
  t.ok(close(view.viewport.xRange, empty.xRange), 'x is the default');
  t.ok(close(view.viewport.yRange, empty.yRange), 'y is the default');
  t.end();
});

test('1302: describe says a drawing is placed relative to the view', t => {
  const { plot } = setUp({
    cells: [
      { id: 'mark', value: 'view(0.9, 0.1)' },
      { id: 'p', value: '(0.2, 0.3)' },
    ],
  });
  t.match(plot.describe('mark')?.reason ?? '', /placed relative to the view/, 'the anchored point');
  t.doesNotMatch(plot.describe('p')?.reason ?? '', /relative to the view/, 'not a fixed point');
  t.end();
});
