/**
 * Ticket 0073: an implicit curve draws through its `cpu-contour` stage.
 *
 * GPU-free (make-plot.ts), on a device that counts
 * shader modules and pipelines. The line data is read from the layer.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Settle } from '../src/render/settle.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell } from '../src/declarative/spec.js';
import type { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';
import { makePlot } from './make-plot.js';

interface Counts {
  shaders: number;
  pipelines: number;
}

function countingDevice(counts: Counts): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  const device: Record<string, unknown> = {
    createShaderModule: () => {
      counts.shaders++;
      return proxy;
    },
    createRenderPipeline: () => {
      counts.pipelines++;
      return proxy;
    },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

interface Internals {
  dataLayers: Map<string, unknown>;
}

function stubPlot(counts: Counts): Plot & Internals & { view: View } {
  const plot: Plot & Internals & { view: View } = makePlot<Internals & { view: View }>({
    device: countingDevice(counts),
    view: { xRange: [-2, 2], yRange: [-1.5, 1.5] },
  });
  return plot;
}

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

/** The worst |sqrt(x² + y²) − r| over the drawn points. */
function radiusError(layer: ImplicitCurveLayer, r: number): number {
  const c = layer.lastContour!;
  let worst = 0;
  for (let i = 0; i < c.xs.length; i++) {
    worst = Math.max(worst, Math.abs(Math.hypot(c.xs[i], c.ys[i]) - r));
  }
  return worst;
}

test('implicit curve: x^2 + y^2 = a^2 draws, and a slider drag builds no shader', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0.1, max: 2 } } as Cell,
      { id: 'circle', value: 'x^2 + y^2 = a^2' } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.notOk(
    plot.diagnostics().some(d => /0073|no stage/.test(d.message)),
    'no "no stage yet" info'
  );
  t.equal(plot.describe('circle')?.drawnAs, 'line');
  const layer = plot.dataLayers.get('circle') as ImplicitCurveLayer;
  t.ok(layer?.lastContour, 'a layer with a contour');
  t.ok(radiusError(layer, 1) < 1e-6, 'points on the unit circle');
  const shaders = counts.shaders;
  const pipelines = counts.pipelines;
  const contours = layer.contourCount;

  for (let k = 1; k <= 30; k++) plot.setValue('a', 0.5 + k / 30);
  t.equal(counts.shaders - shaders, 0, '30 setValue calls build no shader module');
  t.equal(counts.pipelines - pipelines, 0, 'and no pipeline');
  t.equal(plot.dataLayers.get('circle'), layer, 'the layer is kept');
  t.equal(layer.contourCount - contours, 30, 'each step re-contours');
  t.ok(radiusError(layer, 1.5) < 1e-6, 'the last contour is the circle of radius 1.5');
  t.end();
});

test('implicit curve: pan and zoom re-contour only past the window', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({ cells: [{ id: 'c', value: 'sin(x * y) = 0.5' } as Cell] });
  const layer = plot.dataLayers.get('c') as ImplicitCurveLayer;
  const n = layer.contourCount;
  layer.setView(plot.view);
  t.equal(layer.contourCount, n, 'an unchanged view: nothing');
  plot.view.pan(-20, 0);
  layer.setView(plot.view);
  t.equal(layer.contourCount, n, 'a small pan stays inside the window');
  for (let i = 0; i < 40; i++) {
    plot.view.pan(-20, 0);
    layer.setView(plot.view);
  }
  t.ok(layer.contourCount > n, 'a long pan re-contours');
  const w = layer.lastContour!.window.x;
  const [lo, hi] = plot.view.viewport.xRange;
  t.ok(w[0] <= lo && w[1] >= hi, 'the window covers the view');
  t.end();
});

test('implicit curve: at rest a dashed one is contoured for its view, a solid one is left (2575)', t => {
  type Waiting = ImplicitCurveLayer & { viewSamples: { settle: Settle } };
  const end = { xRange: [-1.1, 1.6], yRange: [-1.2, 0.9] } as const;
  const draw = (dash: string) => {
    const plot = stubPlot({ shaders: 0, pipelines: 0 });
    plot.set({
      cells: [{ id: 'c', value: 'x^2 + y^2 = 1', display: { 'line-dash': dash } } as Cell],
    });
    return { plot, layer: plot.dataLayers.get('c') as Waiting };
  };
  const rest = ({ plot, layer }: ReturnType<typeof draw>) => {
    layer.viewSamples.settle.flush();
    layer.setView(plot.view);
    return [...layer.lastContour!.xs];
  };
  const fresh = draw('dashed');
  fresh.plot.view.apply(end as never);
  fresh.layer.setView(fresh.plot.view);
  const want = rest(fresh);

  const dashed = draw('dashed');
  const n = dashed.layer.contourCount;
  dashed.plot.view.apply(end as never);
  dashed.layer.setView(dashed.plot.view);
  t.equal(dashed.layer.contourCount, n, 'while the view moves: nothing');
  t.ok(dashed.layer.busy(), 'the plot is not idle yet');
  t.deepEqual(rest(dashed), want, 'at rest: the line of a plot that started there');
  t.equal(dashed.layer.contourCount, n + 1, 'contoured once');
  dashed.layer.setView(dashed.plot.view);
  t.equal(dashed.layer.contourCount, n + 1, 'and kept');
  t.notOk(dashed.layer.busy(), 'nothing left to wait for');

  const solid = draw('solid');
  solid.plot.view.apply(end as never);
  solid.layer.setView(solid.plot.view);
  t.notOk(solid.layer.viewSamples.settle.pending, 'a solid one waits for no contour');
  t.equal(solid.layer.contourCount, 1, 'and is not contoured again');
  t.end();
});

test('implicit curve: a dense curve is drawn per pixel, and a slider then writes uniforms', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.view.apply({ xRange: [-15, 16], yRange: [-11, 12] });
  plot.set({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: -1, max: 1 } } as Cell,
      { id: 'c', value: 'sin(x * y) = a' } as Cell,
      { id: 'd', value: 'sin(x * y) = a', display: { 'line-dash': 'dashed' } } as Cell,
      { id: 'o', value: 'x^2 + y^2 = 30 + a' } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('c') as ImplicitCurveLayer;
  const dashed = plot.dataLayers.get('d') as ImplicitCurveLayer;
  const circle = plot.dataLayers.get('o') as ImplicitCurveLayer;
  t.ok(layer.drawnPerPixel, 'zoomed out on sin(x y) = a: per pixel');
  t.equal(layer.lastContour?.xs.length, 0, 'with no lines');
  t.notOk(dashed.drawnPerPixel, 'dashed: lines');
  t.ok(dashed.lastContour!.xs.length > 0, 'contoured');
  t.notOk(circle.drawnPerPixel, 'a circle: lines');

  const shaders = counts.shaders;
  const pipelines = counts.pipelines;
  const contours = layer.contourCount;
  const lined = dashed.contourCount;
  for (let k = 1; k <= 10; k++) plot.setValue('a', 0.5 - k / 20);
  t.equal(counts.shaders - shaders, 0, '10 setValue calls build no shader module');
  t.equal(counts.pipelines - pipelines, 0, 'and no pipeline');
  t.equal(layer.contourCount - contours, 0, 'per pixel, no step contours');
  t.equal(dashed.contourCount - lined, 10, 'as lines, each does');
  t.ok(layer.busy(), 'a contour waits for the value to settle');
  layer.destroy();
  t.notOk(layer.busy(), 'not once destroyed');
  dashed.destroy();
  circle.destroy();
  t.end();
});

test('implicit curve: lineWidth and color come from display', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      {
        id: 'c',
        value: 'abs(z) = 1',
        display: { 'line-width': 4, 'line-color': '#ff0000' },
      } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'the properties are declared');
  plot.set({
    cells: [{ id: 'c', value: 'abs(z) = 1', display: { dashes: 3 } } as unknown as Cell],
  });
  t.ok(
    problems(plot).some(d => d.path?.includes('dashes')),
    'an undeclared property is reported'
  );
  t.end();
});

test('implicit curve: a zero touched without a sign change is drawn as lines, dashed or haloed', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'b', value: 'b := 0', slider: { min: 0, max: 1 } } as Cell,
      { id: 'c', value: '(x^2 + y^2 - 1)^2 = b' } as Cell,
      { id: 'd', value: '(x^2 + y^2 - 1)^2 = b', display: { 'line-dash': 'dashed' } } as Cell,
      { id: 'r', value: '(x^2 + y^2 - 1)^2 = 0' } as Cell,
      { id: 'k', value: '1 - cos(x - y) = 0' } as Cell,
      {
        id: 'kd',
        value: '1 - cos(x - y) = 0',
        display: { 'line-dash': 'dashed', 'line-halo-width': 2, 'line-halo-color': '#000000' },
      } as Cell,
    ],
  });
  await Promise.resolve();
  const layer = (id: string) => plot.dataLayers.get(id) as ImplicitCurveLayer;
  const limited = (id: string) =>
    plot.diagnostics().filter(d => d.cellId === id && d.code === 'not-supported');
  // Lines along x = y: every vertex within rounding of it.
  const onDiagonal = (id: string) => {
    const { xs, ys } = layer(id).lastContour!;
    let worst = 0;
    for (let k = 0; k < xs.length; k++) {
      const u = xs[k] - ys[k];
      worst = Math.max(worst, Math.abs(u - 2 * Math.PI * Math.round(u / (2 * Math.PI))));
    }
    return xs.length > 0 && worst < 1e-6;
  };
  for (const id of ['c', 'd', 'k', 'kd']) {
    t.ok(layer(id).lastContour!.touches > 0, `${id}: the contour finds touches`);
    t.ok(layer(id).lastContour!.xs.length > 0, `${id}: and draws them as lines`);
    t.notOk(layer(id).drawnPerPixel, `${id}: not per pixel`);
    t.deepEqual(limited(id), [], `${id}: with no diagnostic`);
  }
  t.ok(onDiagonal('k'), '1 - cos(x - y) = 0: on x - y = 2 k pi');
  t.ok(onDiagonal('kd'), 'dashed and haloed, the same lines');
  t.ok(
    (layer('kd') as unknown as { renderer: { hasHalo(): boolean } }).renderer.hasHalo(),
    'with a halo'
  );
  t.notOk(layer('r').drawnPerPixel, 'against a written 0, drawn from its base: lines');
  t.ok(layer('r').lastContour!.xs.length > 0, 'which the contour finds');
  t.equal(layer('r').lastContour!.touches, 0, 'crossing');
  t.match(
    plot.describe('r')?.reason ?? '',
    /drawn from `x \*\* 2 \+ y \*\* 2 - 1 = 0`/,
    'describe says so'
  );
  plot.setValue('b', 0.25);
  await new Promise(r => setTimeout(r, 400));
  plot.setValue('b', 0.25);
  await Promise.resolve();
  t.ok(layer('d').lastContour!.xs.length > 0, 'b > 0 draws');
  t.equal(layer('d').lastContour!.touches, 0, 'and crosses');
  t.end();
});
