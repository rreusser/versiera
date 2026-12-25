/**
 * Ticket 2741: a frame of an animation fits nothing. A layer whose
 * values are computed on the CPU reports its extent, for the view's
 * fitted axes, and measures its color expression's fits when its
 * definition or a value changes, and holds both while only the clock
 * moves its stage (`Layer.rerun`, cause `'frame'`). An animated plot
 * with a fitted axis then keeps its view from frame to frame and comes
 * to rest (`whenIdle`), as an animated field has since ticket 0830.
 */

import './renderers.js';
import test from 'tape';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { Plot } from '../src/declarative/plot.js';
import type { Layer, LayerReporter } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';
import { drawAll, newLog, settle, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import type { TexOutline } from '../src/render/tex-outline.js';
import type { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  'text-size': 32,
  fieldRange: 4,
  glyphs: new Map([...'abcdefghijklmnopqrstuvwxyz0123456789'].map(c => [c, glyph])),
} as unknown as FontAtlas;

/** A square per formula, at once: what a typesetter gives, without KaTeX. */
const square: TexOutline = {
  parts: [
    {
      segments: new Float32Array([0, 0, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 1, 0, 0]),
      bbox: [0, 0, 1, 1],
    },
  ],
  width: 1,
  ascent: 1,
  descent: 0,
};

interface Harness {
  plot: Plot & Internals;
  view: View;
  log: GpuLog;
  /** The viewport, as text. */
  window: () => string;
  /** One frame at `time`: the clock's stages, then every layer's view and draw. */
  frame: (time: number) => void;
  /** The color fits the layers reported so far. */
  fits: unknown[];
  busy: () => boolean;
}

function setUp(cells: Cell[], view: object = {}): Harness {
  const log = newLog();
  const plot = stubPlot(log);
  const internal = plot as unknown as {
    scheduleRender: () => void;
    view: View;
    evaluator: unknown;
    runHostValues: (ev: unknown, time: number) => void;
  };
  internal.scheduleRender = () => {};
  // A text renderer and a typesetter, for the cells that draw `text` and `tex`.
  const services = (plot as unknown as { services: Record<string, unknown> }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device as GPUDevice, 'bgra8unorm', atlas),
  };
  services.tex = { typeset: () => Promise.resolve(square) };
  const fits: unknown[] = [];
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
  plot.set({ view, cells } as PlotSpec);
  drawAll(plot, log);
  const round = (r: readonly number[]): string => r.map(v => v.toFixed(6)).join(' ');
  return {
    plot,
    view: internal.view,
    log,
    window: () =>
      `${round(internal.view.viewport.xRange)} | ${round(internal.view.viewport.yRange)}`,
    frame: time => {
      internal.runHostValues(internal.evaluator, time);
      drawAll(plot, log);
    },
    fits,
    busy: () => [...plot.dataLayers.values()].some(layer => layer.busy?.() === true),
  };
}

/** Thirty frames of the clock: the windows seen, and how often the view told its listeners. */
function animate(h: Harness): { windows: Set<string>; events: number } {
  let events = 0;
  const off = h.view.subscribe(() => void events++);
  const windows = new Set<string>();
  for (let frame = 1; frame <= 30; frame++) {
    h.frame(frame / 10);
    windows.add(h.window());
  }
  off();
  return { windows, events };
}

const KINDS: ReadonlyArray<[string, Cell[]]> = [
  ['an explicit curve', [{ id: 'c', value: 'y = 2 * sin(x + @time) + @time' }]],
  ['a parametric curve', [{ id: 'c', value: '{ (@time + cos(t), sin(t)) : 0 <= t <= 2 * pi }' }]],
  ['a point', [{ id: 'c', value: '(3 * cos(@time), 3 * sin(@time))' }]],
  ['a list of points', [{ id: 'c', value: '[(@time, 0), (1, @time), (2, 3)]' }]],
  ['a circle', [{ id: 'c', value: 'circle((@time, 0), 1 + @time)' }]],
  ['a segment', [{ id: 'c', value: 'segment((0, 0), (1 + @time, 2 * @time))' }]],
  ['an implicit curve', [{ id: 'c', value: 'x^2 + y^2 = (1 + @time)^2' }]],
  ['a text', [{ id: 'c', value: "[text('a', (@time, 1)), text('b', (2, @time))]" }]],
  ['a formula', [{ id: 'c', value: "[tex('a', (@time, 1)), tex('b', (2, @time))]" }]],
];

for (const [name, cells] of KINDS) {
  test(`2741: ${name} that reads the clock keeps the fitted view from frame to frame`, async t => {
    const h = setUp(cells);
    // A formula's outline lands on a later task; its layer is busy until then.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    t.ok(h.plot.dataLayers.has('c'), 'it is drawn');
    t.ok(h.view.fits('y'), 'the y range is left to the fit');
    const start = h.window();
    const { windows, events } = animate(h);
    t.deepEqual([...windows], [start], 'thirty frames: the view as it was fitted');
    t.equal(events, 0, 'and the view told no listener');
    t.notOk(h.busy(), 'no layer is busy: whenIdle can resolve');
    t.end();
  });
}

test('2741: an animated implicit curve drawn per pixel does not wait for the clock to settle', async t => {
  const h = setUp(
    [
      { id: 'a', value: 'a := 0.5', slider: { min: -1, max: 1 } },
      { id: 'c', value: 'sin(x * y) = a * sin(@time)' },
    ] as Cell[],
    { 'x-range': [-15, 16], 'y-range': [-11, 12] }
  );
  const layer = h.plot.dataLayers.get('c') as ImplicitCurveLayer;
  t.ok(layer.drawnPerPixel, 'zoomed out, it is drawn per pixel');
  t.ok(layer.busy(), 'busy while its module compiles (ticket 2820)');
  await settle();
  const contours = layer.contourCount;
  animate(h);
  t.ok(layer.drawnPerPixel, 'thirty frames: still per pixel');
  t.equal(layer.contourCount, contours, 'a frame is new uniforms, not a contour');
  t.notOk(layer.busy(), 'and the layer is not busy: whenIdle can resolve');
  h.plot.setValue('a', 0.25);
  h.frame(4);
  t.ok(layer.busy(), 'a slider still asks whether lines would do once it settles');
  h.frame(4.1);
  t.ok(layer.busy(), 'and a frame leaves that question waiting');
  t.end();
});

test('2741: a slider on an animated curve refits the view, and the next frames hold that fit', t => {
  const h = setUp([
    { id: 'k', value: 'k := 1', slider: { min: 0, max: 9 } },
    { id: 'c', value: 'y = k * sin(x + @time)' },
  ] as Cell[]);
  const start = h.window();
  animate(h);
  t.equal(h.window(), start, 'held while the clock runs');
  h.plot.setValue('k', 5);
  h.frame(4);
  const slid = h.window();
  t.notEqual(slid, start, `the slider refits: ${slid}`);
  // At time 4, over the x in view (-1 to 1), 5 sin(x + 4) runs from -5 to 5 sin(3).
  const [lo, hi] = h.view.viewport.yRange;
  t.ok(lo < -5 && lo > -6, `to the curve as it is at that frame: down to ${lo.toFixed(2)}`);
  t.ok(hi > 5 * Math.sin(3) && hi < 1.5, `and up to ${hi.toFixed(2)}`);
  const { windows } = animate(h);
  t.deepEqual([...windows], [slid], 'and the frames after it hold that fit');
  t.end();
});

/** A drawing of each CPU layer whose color is fitted to values that move with the clock. */
const COLORED: ReadonlyArray<[string, string, Record<string, string>]> = [
  [
    'an explicit curve',
    'y = sin(x + @time)',
    { 'line-color': "colormap(normalize(k * x + @time), 'viridis')" },
  ],
  [
    'a parametric curve',
    '{ (cos(3 * t), sin(2 * t + @time)) : 0 <= t <= 2 * pi }',
    { 'line-color': "colormap(normalize(k * t + @time), 'sinebow')" },
  ],
  [
    'an implicit curve',
    'x^2 + y^2 = 4 + sin(@time)',
    { 'line-color': "colormap(normalize(k * x), 'viridis')" },
  ],
  [
    'points',
    '{ (n / 2 - 2, sin(@time)) : n in 0..8..1 }',
    { 'point-color': "colormap(normalize(k * n + @time), 'viridis')" },
  ],
  [
    'circles',
    '{ circle((n - 2, sin(@time)), 0.4) : n in 0..4..1 }',
    { 'circle-line-color': "colormap(normalize(k * n + @time), 'viridis')" },
  ],
  [
    'texts',
    "{ text('a', (n - 2, sin(@time))) : n in 0..4..1 }",
    { 'text-color': "colormap(normalize(k * n + @time), 'viridis')" },
  ],
];

for (const [name, value, display] of COLORED) {
  test(`2741: ${name}: a color fit is measured when a value changes, not every frame`, t => {
    const h = setUp(
      [
        { id: 'k', value: 'k := 1', slider: { min: 0, max: 9 } },
        { id: 'c', value, display },
      ] as Cell[],
      { 'x-range': [-3, 3], 'y-range': [-3, 3] }
    );
    t.deepEqual(
      h.plot.diagnostics().filter(d => d.severity !== 'info'),
      [],
      'no problem'
    );
    // The first frames: a reported fit re-runs the stage once, and that settles.
    h.frame(0);
    const start = h.fits.length;
    t.ok(start > 0, `the first samples are measured (${start})`);
    animate(h);
    t.equal(h.fits.length, start, 'thirty frames: no fit reported');
    h.plot.setValue('k', 2);
    h.frame(4);
    t.ok(h.fits.length > start, 'a slider measures it again');
    const slid = h.fits.length;
    animate(h);
    t.equal(h.fits.length, slid, 'and the frames after it hold that fit');
    t.end();
  });
}
