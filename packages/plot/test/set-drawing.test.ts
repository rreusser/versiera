/**
 * Tickets 0076, 0077: sets of points draw. Parametric curves and families
 * of curves through `SetLinesLayer`; points (ticket 0077) through
 * `PointsLayer`.
 *
 * GPU-free (make-plot.ts), on a device that counts shader modules
 * and pipelines. The drawn data is read from the layer.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell } from '../src/declarative/spec.js';
import type { SetLinesLayer } from '../src/plot-types/set-lines.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import { MARKERS, PointRenderer } from '../src/render/webgpu/points.js';
import { MARKER_SHAPES } from '../src/declarative/display.js';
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

export function stubPlot(
  counts: Counts,
  range: { xRange?: [number, number]; yRange?: [number, number] } = {
    xRange: [-4, 4],
    yRange: [-3, 3],
  }
): Plot & Internals & { view: View } {
  const plot: Plot & Internals & { view: View } = makePlot<Internals & { view: View }>({
    device: countingDevice(counts),
    view: range,
  });
  return plot;
}

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

function radiusError(layer: SetLinesLayer, r: number): number {
  const s = layer.lastSet!;
  let worst = 0;
  for (let i = 0; i < s.xs.length; i++) {
    worst = Math.max(worst, Math.abs(Math.hypot(s.xs[i], s.ys[i]) - r));
  }
  return worst;
}

test('0076: a circle with a radius slider draws, and a drag builds no shader', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'r', value: 'r := 1.5', slider: { min: 0.5, max: 3 } } as Cell,
      { id: 'circle', value: '{ (r * cos(t), r * sin(t)) : 0 <= t <= 2*pi }' } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems: no "not drawn yet" warning');
  t.equal(plot.describe('circle')?.drawnAs, 'line');
  t.notOk(/not drawn yet/.test(plot.describe('circle')?.reason ?? ''), 'describe: drawn');
  t.ok(
    plot.diagnostics().some(d => d.cellId === 'circle' && /^draws a line/.test(d.message)),
    'an info says what it draws'
  );
  const layer = plot.dataLayers.get('circle') as SetLinesLayer;
  t.equal(layer?.kind, 'parametric2D', 'a set-lines layer');
  t.ok(radiusError(layer, 1.5) < 1e-12, 'on the circle of radius 1.5');
  const samples = layer.sampleCount;

  const before = { ...counts };
  for (let k = 1; k <= 30; k++) plot.setValue('r', 0.5 + k * 0.08);
  t.deepEqual(counts, before, '30 slider steps: no shader module, no pipeline');
  t.equal(layer.sampleCount, samples + 30, 'one sample per step');
  t.ok(radiusError(layer, 2.9) < 1e-12, 'radius follows the slider');
  t.equal(plot.dataLayers.get('circle'), layer, 'the same layer');

  // Pan and zoom at the curve's own scale never re-sample (2576 has the closer ones).
  const n = layer.sampleCount;
  plot.view.apply({ xRange: [10, 14], yRange: [-1.5, 1.5] });
  layer.setView(plot.view);
  plot.view.apply({ xRange: [-100, 100], yRange: [-80, 80] });
  layer.setView(plot.view);
  t.equal(layer.sampleCount, n, 'no re-sample on view changes');
  t.end();
});

test('0076, 1355: the polar grid is two families of 11 lines; a Lissajous and a family draw', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'circles', value: '{ exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }' } as Cell,
      { id: 'rays', value: '{ exp(u + v*i) : -1 <= u <= 1, v in -pi..pi..pi/5 }' } as Cell,
      { id: 'liss', value: '{ (cos(3*t), sin(2*t)) : 0 <= t <= 2*pi }' } as Cell,
      { id: 'family', value: '{ (t, k * t^2) : k in -2..2..1, -1 <= t <= 1 }' } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  for (const id of ['circles', 'rays']) {
    const lines = plot.dataLayers.get(id) as SetLinesLayer;
    t.equal(lines.kind, 'parametric2D', `${id}: a family of curves`);
    t.equal(lines.lastSet!.breakBefore.length + 1, 11, `${id}: 11 lines`);
    t.equal(plot.describe(id)?.drawnAs, 'line');
  }
  const liss = plot.dataLayers.get('liss') as SetLinesLayer;
  t.equal(liss.lastSet!.breakBefore.length, 0, 'the Lissajous is one curve');
  const family = plot.dataLayers.get('family') as SetLinesLayer;
  t.equal(family.lastSet!.breakBefore.length + 1, 5, 'a family of five curves');
  t.end();
});

test('0076: an unpinned view fits a set on both axes', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, {});
  plot.set({
    cells: [{ id: 'c', value: '{ (10 + cos(t), 20 + sin(t)) : 0 <= t <= 2*pi }' } as Cell],
  });
  const { xRange, yRange } = plot.view.viewport;
  t.ok(xRange[0] < 9 && xRange[1] > 11, `x fits [9, 11]: ${xRange}`);
  t.ok(yRange[0] < 19 && yRange[1] > 21, `y fits [19, 21]: ${yRange}`);
  t.end();
});

test('0077: a point follows its slider, keeps its size, and a drag builds no shader', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } } as Cell,
      { id: 'tracer', value: '(a, sin(a))', display: { 'point-size': 8 } } as Cell,
      { id: 'lone', value: '(a, 2)' } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(plot.describe('tracer')?.drawnAs, 'point');
  const layer = plot.dataLayers.get('tracer') as PointsLayer;
  t.equal(layer.kind, 'points');
  t.deepEqual([layer.lastSet!.xs[0], layer.lastSet!.ys[0]], [1, Math.sin(1)], 'at (1, sin 1)');
  // `(a, 2)` reads the slider slot directly: no derived slot, its own trigger.
  const lone = plot.dataLayers.get('lone') as PointsLayer;
  const before = { ...counts };
  for (let k = 1; k <= 30; k++) plot.setValue('a', -3 + k * 0.2);
  t.deepEqual(counts, before, '30 slider steps: no shader module, no pipeline');
  t.deepEqual([layer.lastSet!.xs[0], layer.lastSet!.ys[0]], [3, Math.sin(3)], 'at (3, sin 3)');
  t.equal(lone.lastSet!.xs[0], 3, 'a point on the bare slider moves too');
  t.end();
});

test('0077: point sets draw as points, or joined by `line`', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  plot.set({
    cells: [
      { id: 'lattice', value: '{ (m, n) : m in 1..10..1, n in 1..10..1 }' } as Cell,
      { id: 'roots', value: '{ exp(2*pi*i*k/7) : k in 0..6..1 }' } as Cell,
      {
        id: 'data',
        value: 'line((0, 1), (1, 3), (2, 2), (3, 5))',
      } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal((plot.dataLayers.get('lattice') as PointsLayer).lastSet!.xs.length, 100, '100 points');
  t.equal((plot.dataLayers.get('roots') as PointsLayer).lastSet!.xs.length, 7, '7 roots');
  const data = plot.dataLayers.get('data') as SetLinesLayer;
  t.equal(data.kind, 'polyline', 'a polyline');
  t.deepEqual(Array.from(data.lastSet!.ys), [1, 3, 2, 5], 'joined in order');
  t.end();
});

test('0529: markers — shape, fill, border and opacity are uniforms; changing them builds nothing', t => {
  t.deepEqual([...MARKERS], [...MARKER_SHAPES], 'the renderer numbers the declared shapes');
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  const base = { id: 'p', value: '{ (k, a) : k in 0..3..1 }' };
  plot.set({
    cells: [{ id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } } as Cell, base as Cell],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('p') as PointsLayer;
  const first = layer.markers.state;
  t.equal(first.marker, 'circle', 'a circle by default');
  t.deepEqual(first.fill, first.lineColor, 'filled with its border color by default (D58 P5)');
  t.equal(first.lineWidthPx, 0, 'no border by default');
  t.equal(first.radiusPx, 3, 'radius: half of pointSize 6');
  t.equal(first.opacity, 1);
  const built = { ...counts };

  const states: Record<string, unknown> = {};
  for (const marker of MARKERS) {
    plot.set({
      cells: [
        { id: 'a', value: 'a := 1' } as Cell,
        { ...base, display: { 'point-shape': marker } } as Cell,
      ],
    });
    t.equal(plot.dataLayers.get('p'), layer, `${marker}: the same layer`);
    states[marker] = layer.markers.state.marker;
  }
  t.deepEqual(Object.values(states), [...MARKERS], 'each shape reaches the uniforms');

  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } } as Cell,
      {
        ...base,
        display: {
          'point-shape': 'star',
          'point-color': 'white',
          'point-line-color': '#ff0000',
          'point-line-width': '1 + a',
          'point-size': 12,
          'point-opacity': 0.5,
        },
      } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems with fill, border and an expression width');
  let s = layer.markers.state;
  t.deepEqual(s.fill, [1, 1, 1, 1], 'white fill');
  t.deepEqual(s.lineColor, [1, 0, 0, 1], 'red border');
  t.equal(s.lineWidthPx, 2, 'lineWidth 1 + a = 2');
  t.equal(s.radiusPx, 6);
  t.equal(s.opacity, 0.5);
  plot.setValue('a', 2);
  t.equal(layer.markers.state.lineWidthPx, 3, 'a slider moves the border width');

  plot.set({
    cells: [
      { id: 'a', value: 'a := 1' } as Cell,
      {
        ...base,
        display: { 'point-shape': 'square', 'point-color': 'none', 'point-line-width': 2 },
      } as Cell,
    ],
  });
  s = layer.markers.state;
  t.deepEqual(s.fill, [0, 0, 0, 0], 'point-color none: hollow');
  t.deepEqual(s.lineColor, first.lineColor, 'a ring in the palette color (D58 P5)');
  t.equal(s.lineWidthPx, 2);

  plot.set({
    cells: [
      { id: 'a', value: 'a := 1' } as Cell,
      { ...base, display: { 'point-color': 'nope' } } as Cell,
    ],
  });
  t.ok(
    problems(plot).some(d => d.message === '`point-color`: `nope` is not a color'),
    'a bad fill is a problem'
  );
  t.deepEqual(
    counts,
    built,
    'shapes, fills, borders, opacity and a slider: no shader, no pipeline'
  );
  t.end();
});

test('0529: per-point sizes and colors are buffer writes under a flag', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const r = new PointRenderer({ device: countingDevice(counts), format: 'bgra8unorm' });
  r.setData([0, 1, 2], [0, 1, 2]);
  t.notOk(r.state.perPointSize || r.state.perPointColor, 'off by default');
  r.setPerPoint([4, 8, 12], [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
  t.ok(r.state.perPointSize && r.state.perPointColor, 'on with arrays that cover the points');
  r.setData([0, 1, 2, 3], [0, 1, 2, 3]);
  t.notOk(r.state.perPointSize, 'off again when the points outgrow them');
  r.setPerPoint(null, null);
  t.deepEqual(counts, { shaders: 1, pipelines: 1 }, 'one module and one pipeline, built once');
  t.end();
});

test('0547: a set whose ranges change, and only its ranges, is sampled again', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = stubPlot(counts);
  const grid = (m: string, n: string) => {
    plot.set({ cells: [{ id: 'grid', value: `{ (m, n) : m in ${m}, n in ${n} }` } as Cell] });
    const s = (plot.dataLayers.get('grid') as PointsLayer).lastSet!;
    return Array.from(s.xs, (x, k) => [x, s.ys[k]]);
  };
  t.equal(grid('1..5..1', '1..5..1').length, 25, 'a 5 × 5 lattice');
  const fine = grid('1..5..1', '1..5..0.5');
  t.equal(fine.length, 45, 'n steps by 0.5: 5 × 9 points');
  t.deepEqual(
    fine.slice(0, 3),
    [
      [1, 1],
      [1, 1.5],
      [1, 2],
    ],
    'n varies fastest, by 0.5'
  );
  t.deepEqual(fine[9], [2, 1], 'm steps by 1');
  const swapped = grid('1..5..0.5', '1..5..1');
  t.equal(swapped.length, 45, 'm steps by 0.5: 9 × 5 points');
  t.deepEqual(
    [swapped[1], swapped[5]],
    [
      [1, 2],
      [1.5, 1],
    ],
    'm by 0.5, n by 1'
  );
  const shifted = grid('-2..1..0.75', '3..4..0.25');
  t.equal(shifted.length, 25, 'unequal starts and ends: 5 × 5 points');
  t.deepEqual(
    [shifted[0], shifted[24]],
    [
      [-2, 3],
      [1, 4],
    ],
    'from (-2, 3) to (1, 4)'
  );

  plot.set({ cells: [{ id: 'arc', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }' } as Cell] });
  const below = (layer: SetLinesLayer) => layer.lastSet!.ys.some(y => y < -0.5);
  t.notOk(below(plot.dataLayers.get('arc') as SetLinesLayer), 'a half circle stays above y = 0');
  plot.set({ cells: [{ id: 'arc', value: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }' } as Cell] });
  t.ok(below(plot.dataLayers.get('arc') as SetLinesLayer), 'its range widened: the whole circle');

  const listed = (value: string) => {
    plot.set({ cells: [{ id: 'list', value } as Cell] });
    return Array.from((plot.dataLayers.get('list') as PointsLayer).lastSet!.ys);
  };
  t.deepEqual(listed('{ (0, 1), (1, 3) }'), [1, 3], 'a listed set');
  t.deepEqual(listed('{ (0, 2), (1, 3) }'), [2, 3], 'one coordinate edited');
  t.end();
});

test('2576: a parametric curve is sampled for a view that looks closely, and at rest', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, {});
  plot.set({ cells: [{ id: 'c', value: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }' }] });
  const layer = plot.dataLayers.get('c') as SetLinesLayer;
  const settle = (layer as unknown as { viewSamples: { settle: { flush(): void } } }).viewSamples
    .settle;
  const look = (x: number, width: number): void => {
    plot.view.apply({ xRange: [x - width / 2, x + width / 2], yRange: [-width / 2, width / 2] });
    layer.setView(plot.view);
  };
  layer.setView(plot.view);
  const whole = layer.lastSet!;
  t.equal(layer.sampleCount, 1, 'a fitted curve is sampled once');

  look(1, 1e-3);
  t.equal(layer.sampleCount, 2, 'a deep zoom samples it again');
  t.deepEqual(layer.lastSet!.extent, whole.extent, 'with the extent it had');
  t.notOk(layer.busy(), 'and waits for nothing');

  look(1.0002, 1e-3);
  t.equal(layer.sampleCount, 2, 'a pan inside the window does not');
  t.ok(layer.busy(), 'until the view rests');
  settle.flush();
  layer.setView(plot.view);
  t.equal(layer.sampleCount, 3, 'then it is sampled for that view');
  t.notOk(layer.busy(), 'and is idle');

  // A new `set` compiles again: its evaluator has sampled nothing yet.
  plot.set({
    view: { 'x-range': [-1e-4, 1e-4], 'y-range': [0.9999, 1.0001] },
    cells: [{ id: 'c', value: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }' }],
  });
  layer.setView(plot.view);
  t.equal(plot.dataLayers.get('c'), layer, 'the same layer');
  t.equal(layer.sampleCount, 4, 'a set that only moves the view samples for it');
  plot.dataLayers.forEach(l => (l as SetLinesLayer).destroy());
  t.end();
});

test('2508: a region finds its outline only while its line or halo shows', t => {
  const disc = '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2*pi }';
  const set = (plot: ReturnType<typeof stubPlot>, display: Record<string, unknown>) => {
    plot.set({ cells: [{ id: 'r', value: disc, display } as Cell] });
    const out = (plot.dataLayers.get('r') as SetLinesLayer).lastSet!;
    return [out.xs.length > 0, out.mesh!.triangles.length > 0];
  };
  const fresh = (display: Record<string, unknown>) =>
    set(stubPlot({ shaders: 0, pipelines: 0 }), display);
  t.deepEqual(fresh({}), [true, true], 'the default line: outlined and filled');
  t.deepEqual(fresh({ 'region-line-width': 0 }), [false, true], 'no line: filled, no outline');
  t.deepEqual(
    fresh({ 'region-line-width': 0, 'region-line-halo-width': 2 }),
    [true, true],
    'a halo alone needs the outline'
  );
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  set(plot, { 'region-line-width': 0 });
  t.deepEqual(
    set(plot, { 'region-line-width': 3 }),
    [true, true],
    'given a line, the outline is found'
  );
  t.end();
});
