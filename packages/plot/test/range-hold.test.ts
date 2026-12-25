/**
 * Ticket 0433: an auto color range holds while the view moves and is
 * refitted once it settles; a slider refits it at once.
 *
 * The scalar field's range is a compute pass, counted here by its
 * dispatches on the stub device of gpu-stub.ts. An explicit curve's
 * color expression's fit is measured by the layer over its samples and
 * reported (`LayerReporter.fit`, ticket 1315).
 */

import './renderers.js';
import test from 'tape';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { Plot } from '../src/declarative/plot.js';
import type { Layer, LayerReporter } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';
import { ScalarFieldRenderer } from '../src/render/webgpu/scalar-field.js';
import { SETTLE_MS } from '../src/render/settle.js';
import {
  drawAll,
  newLog,
  settle,
  settle,
  stubDevice,
  stubPlot,
  type GpuLog,
  type Internals,
} from './gpu-stub.js';

const g = globalThis as Record<string, unknown>;
g.GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** The stub device, counting compute dispatches (range passes). */
function countingDevice(log: GpuLog, counts: { dispatches: number }): GPUDevice {
  const base = stubDevice(log, () => []) as unknown as Record<string, unknown>;
  const noop = new Proxy({}, { get: () => () => {} });
  const encoder = {
    beginComputePass: () =>
      new Proxy(
        {
          dispatchWorkgroups: (_n: number, rows = 1) => void (rows === 1 && counts.dispatches++),
        } as Record<string, unknown>,
        {
          get: (t, k) => (k in t ? t[k as string] : () => {}),
        }
      ),
    copyBufferToBuffer: () => {},
    finish: () => noop,
  };
  return new Proxy(base, {
    get: (t, key) => (key === 'createCommandEncoder' ? () => encoder : t[key as string]),
  }) as unknown as GPUDevice;
}

interface Harness {
  plot: Plot & Internals;
  view: View;
  log: GpuLog;
  counts: { dispatches: number; frames: number };
  /** Each fit a layer reported (ticket 1315), latest last. */
  fits: { lo?: number; hi?: number; m?: number }[];
}

function setUp(spec: PlotSpec): Harness {
  const log = newLog();
  const counts = { dispatches: 0, frames: 0 };
  const plot = stubPlot(log);
  const internal = plot as unknown as {
    services: { device: GPUDevice };
    scheduleRender: () => void;
    view: View;
  };
  internal.services.device = countingDevice(log, counts);
  internal.scheduleRender = () => void counts.frames++;
  const fits: Harness['fits'] = [];
  const own = (Plot.prototype as unknown as Record<string, unknown>).reporterFor as (
    this: Plot,
    cellId: string,
    holder: { layer?: Layer }
  ) => LayerReporter;
  (plot as unknown as Record<string, unknown>).reporterFor = function (
    this: Plot,
    cellId: string,
    holder: { layer?: Layer }
  ): LayerReporter {
    const r = own.call(this, cellId, holder);
    return { ...r, fit: (index, range) => (fits.push(range), r.fit(index, range)) };
  };
  plot.set(spec);
  return { plot, view: internal.view, log, counts, fits };
}

const field = (display: object = {}): PlotSpec =>
  ({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      { id: 'f', value: 'sin(k * x) * cos(y) + x', display },
      { id: 'k', value: 'k := 1.5', slider: { min: 0, max: 4 } },
    ] as Cell[],
  }) as PlotSpec;

interface FieldLayer {
  renderer: ScalarFieldRenderer;
}

test('range hold — a pan or zoom submits no range pass until the view settles', async t => {
  const { plot, view, log, counts } = setUp(field());
  const renderer = (plot.dataLayers.get('f') as unknown as FieldLayer).renderer;
  await settle();
  drawAll(plot, log);
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const start = counts.dispatches;
  t.ok(start > 0, `the first view is fitted at once (${start} passes)`);

  for (let k = 0; k < 10; k++) drawAll(plot, log);
  t.equal(counts.dispatches, start, 'frames with an unchanged view: no range pass');

  for (let k = 0; k < 30; k++) {
    view.pan(4, 2);
    drawAll(plot, log);
  }
  for (let k = 0; k < 20; k++) {
    view.zoomAt(1.03, 320, 240);
    drawAll(plot, log);
  }
  t.equal(counts.dispatches, start, '50 frames of pan and zoom: no range pass');
  t.ok(renderer.refitPending, 'a refit is held');

  const frames = counts.frames;
  renderer.settleNow();
  t.equal(counts.dispatches, start, 'the view settles: no range pass yet');
  t.ok(counts.frames > frames, 'the layer asks for a frame');
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'which runs one range pass');
  t.notOk(renderer.refitPending, 'nothing is held');
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'and the frames after it none');

  // Frames further apart than SETTLE_MS: due, but the next frame's view
  // moved, so it waits again instead of refitting mid-gesture.
  view.pan(3, 0);
  drawAll(plot, log);
  renderer.settleNow();
  view.pan(3, 0);
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'a slow frame that moved again does not refit');
  t.ok(renderer.refitPending, 'the refit waits again');
  renderer.settleNow();
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 2, 'a still frame after it does');

  // A slider step refits with the next frame (ticket 2726): one pass for
  // each frame drawn, however many steps came before it.
  for (let n = 1; n <= 20; n++) {
    plot.setValue('k', (4 * n) / 20);
    if (counts.dispatches !== start + 1 + n)
      t.fail(`slider step ${n}: no range pass before its frame`);
    drawAll(plot, log);
    if (counts.dispatches !== start + 2 + n)
      t.fail(`slider step ${n}: its frame runs one range pass`);
  }
  t.pass('every slider step refits with its frame');
  const steps = counts.dispatches;
  for (let n = 1; n <= 5; n++) plot.setValue('k', n / 5);
  t.equal(counts.dispatches, steps, 'five steps before a frame: no range pass yet');
  drawAll(plot, log);
  t.equal(counts.dispatches, steps + 1, 'and their frame runs one');

  view.pan(10, 0);
  drawAll(plot, log);
  t.ok(renderer.refitPending, 'a pan holds the refit again');
  const before = counts.dispatches;
  plot.setValue('k', 2);
  t.notOk(renderer.refitPending, 'a slider step during the hold covers the held view refit');
  drawAll(plot, log);
  t.equal(counts.dispatches, before + 1, 'and refits with the next frame');

  t.equal(log.shaders.length, shaders, 'no shader module through all of it');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('range hold — the held refit runs by itself SETTLE_MS after the last view change', async t => {
  const { plot, view, log, counts } = setUp(field());
  const renderer = (plot.dataLayers.get('f') as unknown as FieldLayer).renderer;
  await settle();
  drawAll(plot, log);
  const start = counts.dispatches;
  view.pan(20, 0);
  drawAll(plot, log);
  await new Promise(r => setTimeout(r, SETTLE_MS / 2));
  view.pan(20, 0);
  drawAll(plot, log);
  await new Promise(r => setTimeout(r, SETTLE_MS / 2 + 20));
  drawAll(plot, log);
  t.equal(counts.dispatches, start, 'a later view change restarts the wait');
  const frames = counts.frames;
  await new Promise(r => setTimeout(r, SETTLE_MS / 2 + 20));
  t.ok(counts.frames > frames, 'then it asks for a frame');
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'which refits once');
  t.notOk(renderer.refitPending);
  t.end();
});

test('range hold — a new field fits its view with its first frame', async t => {
  const { plot, log, counts } = setUp(field());
  await settle();
  drawAll(plot, log);
  const start = counts.dispatches;
  plot.set(field({}) as PlotSpec);
  plot.set({
    ...field(),
    cells: [
      { id: 'f', value: 'x * y' },
      { id: 'k', value: 'k := 1.5', slider: { min: 0, max: 4 } },
    ],
  } as PlotSpec);
  await settle();
  drawAll(plot, log);
  t.ok(counts.dispatches > start, 'a rebuilt renderer fits with its first frame');
  const renderer = (plot.dataLayers.get('f') as unknown as FieldLayer).renderer;
  t.notOk(renderer.refitPending, 'nothing held');
  t.end();
});

interface CurveLayer {
  colorSettle: { pending: boolean; flush(): void };
}

const curveSpec = (): PlotSpec =>
  ({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      { id: 'm', value: 'm := 1', slider: { min: 0, max: 5 } },
      {
        id: 'curve',
        value: 'sin(x)',
        display: { 'line-color': "colormap(normalize(m * x), 'viridis')" },
      },
    ],
  }) as unknown as PlotSpec;

test("range hold — an explicit curve's color fit holds while the view moves", t => {
  const { plot, view, log, fits } = setUp(curveSpec());
  const layer = plot.dataLayers.get('curve') as unknown as CurveLayer;
  // Ticket 2069: the fit a color expression reports, where this was the
  // `colorValue` map's uniform range.
  const map = () => {
    const f = fits[fits.length - 1];
    return [f?.lo ?? NaN, f?.hi ?? NaN];
  };
  drawAll(plot, log);
  const fitted = map();
  t.ok(Math.abs(fitted[0] + 3) < 1e-2 && Math.abs(fitted[1] - 3) < 1e-2, `fitted: ${fitted}`);

  for (let k = 0; k < 30; k++) {
    view.pan(-8, 0);
    drawAll(plot, log);
    if (map().join() !== fitted.join()) t.fail(`frame ${k}: the range moved to ${map()}`);
  }
  t.pass('30 frames of pan: the range is held');
  t.ok(layer.colorSettle.pending, 'a refit is held');

  layer.colorSettle.flush();
  t.equal(map().join(), fitted.join(), 'due, but not refitted before a frame');
  drawAll(plot, log);
  const [lo, hi] = view.viewport.xRange;
  const settled = map();
  t.ok(
    Math.abs(settled[0] - lo) < 0.05 && Math.abs(settled[1] - hi) < 0.05,
    `settled: ${settled}, the view's x range ${[lo, hi]}`
  );

  view.pan(-8, 0);
  drawAll(plot, log);
  plot.setValue('m', 2);
  const slid = map();
  t.ok(Math.abs(slid[1] - 2 * view.viewport.xRange[1]) < 0.1, `a slider refits at once: ${slid}`);
  t.notOk(layer.colorSettle.pending, 'and drops the held refit');
  t.end();
});

test('range hold — an animated field fits its range once, not every frame (ticket 0830)', async t => {
  const { plot, log, counts } = setUp({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      { id: 'f', value: 'sin(x * y - k * @time)' },
      { id: 'k', value: 'k := 1', slider: { min: 0, max: 4 } },
    ] as Cell[],
  } as PlotSpec);
  const internal = plot as unknown as {
    evaluator: unknown;
    runHostValues: (ev: unknown, time: number) => void;
  };
  const renderer = (plot.dataLayers.get('f') as unknown as FieldLayer).renderer;
  // The whole struct: which field the time moves depends on its layout.
  const uniforms: string[] = [];
  const write = renderer.setUserUniforms.bind(renderer);
  renderer.setUserUniforms = (values, refit) => {
    uniforms.push(Array.from(values).join(','));
    write(values, refit);
  };
  await settle();
  drawAll(plot, log);
  const start = counts.dispatches;
  t.ok(start > 0, `the first view is fitted (${start} passes)`);

  for (let frame = 1; frame <= 30; frame++) {
    internal.runHostValues(internal.evaluator, frame / 60);
    drawAll(plot, log);
  }
  t.ok(new Set(uniforms).size > 10, 'the frames moved the field');
  t.equal(counts.dispatches, start, '30 frames of time: no range pass');
  t.notOk(renderer.busy, 'and the range is not busy (whenIdle can resolve)');

  plot.setValue('k', 2);
  internal.runHostValues(internal.evaluator, 1);
  t.equal(
    counts.dispatches,
    start,
    'a slider on the animated field, then time moves: no pass before the frame'
  );
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'the frame refits once, for the slider');
  internal.runHostValues(internal.evaluator, 2);
  drawAll(plot, log);
  t.equal(counts.dispatches, start + 1, 'and the next frame holds that fit');
  t.end();
});
