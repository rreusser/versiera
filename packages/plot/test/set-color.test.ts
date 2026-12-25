/**
 * Ticket 2064 (D40 C6, C7, C11): a set's `color` is a color expression.
 * Points, circles, polygons, segments, texts and points joined as a curve
 * take one RGBA per element from `evaluator.sampleColors` over the
 * sweep's attributes (`curveColors`), the undefined ones taking the
 * inherited color. Each fitted call is measured on the CPU over the
 * whole set, leaving out the elements not drawn or hidden, reported
 * through `LayerReporter.fit`, written by the plot with `setFit`, and the
 * stage re-run once. One color reaches the layer as a CSS string.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import { mapColor } from '@versiera/core/color';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { Plot } from '../src/declarative/plot.js';
import type { Layer, LayerReporter } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import type { TextLayer } from '../src/plot-types/text.js';
import { DISPLAY_PROPERTIES, parseColor } from '../src/declarative/display.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import { drawAll, newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import { recordSetData, type Sample } from './record-set-data.js';
import { LINE_UNIFORMS } from '../src/render/webgpu/data-lines.js';

type Stubbed = Plot & Internals;

interface Report {
  cellId: string;
  index: number;
  range: { lo?: number; hi?: number; m?: number };
}

interface Harness {
  plot: Stubbed;
  view: View;
  log: GpuLog;
  reports: Report[];
  /** What each line renderer's `setData` was given, latest last. */
  sent: Sample[];
}

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  fontSize: 32,
  fieldRange: 4,
  glyphs: new Map([...'abcdefghijklmnopqrstuvwxyz0123456789'].map(c => [c, glyph])),
} as unknown as FontAtlas;

function setUp(t: test.Test, spec: PlotSpec): Harness {
  const log = newLog();
  const plot = stubPlot(log);
  const services = (plot as unknown as { services: { device: GPUDevice; text: unknown } }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device, 'bgra8unorm', atlas),
  };
  const reports: Report[] = [];
  const sent: Sample[] = [];
  recordSetData(t, s => sent.push(s));
  // Every report a layer makes, then the plot's own handling of it.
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
    return {
      ...r,
      fit: (index, range) => {
        reports.push({ cellId, index, range });
        r.fit(index, range);
      },
    };
  };
  plot.set(spec);
  return { plot, view: (plot as unknown as { view: View }).view, log, reports, sent };
}

/** A frame as the plot draws it: the view to every layer, then the fits. */
function frame(h: Harness): void {
  drawAll(h.plot, h.log);
  (h.plot as unknown as { applyFits(): void }).applyFits();
}

const built = (h: Harness) => ({ shaders: h.log.shaders.length, pipelines: h.log.pipelines });

const spec = (cells: unknown[]): PlotSpec =>
  ({ view: { 'x-range': [-6, 6], 'y-range': [-4, 4] }, cells }) as unknown as PlotSpec;

const cell = (value: string, display: Record<string, unknown>, id = 'c'): Cell =>
  ({ id, value, display }) as unknown as Cell;

const slider = (name: string, value: number, min = 0, max = 2): Cell =>
  ({ id: name, value: `${name} := ${value}`, slider: { min, max } }) as unknown as Cell;

const POINTS = '{ (k/2 - 5, 0) : k in 0..20..1 }';
/** A set of lines, `line-color` one per line. */
const PATH = '[ line((k/2 - 5, 0), (k/2 - 5, 1)) : k in 0..20 ]';

const problems = (h: Harness) =>
  h.plot.diagnostics().filter(d => d.severity !== 'info' && d.cellId === 'c');

/** RGBA per element as the layer last gave its renderer. */
function colorsOf(h: Harness, id = 'c'): Float32Array | null {
  const layer = h.plot.dataLayers.get(id) as unknown as Record<string, unknown>;
  switch ((layer as unknown as Layer & { kind: string }).kind) {
    case 'points':
      return (layer as unknown as PointsLayer).perPoint.colors;
    case 'text': {
      const applied = (layer as unknown as TextLayer).applied;
      return Float32Array.from(applied.flatMap(a => a.color));
    }
    case 'polyline':
    case 'parametric2D': {
      const r = (layer as unknown as { renderer: unknown }).renderer;
      const mine = h.sent.filter(s => s.renderer === r);
      const c = mine[mine.length - 1]?.attributes?.color;
      return c ? Float32Array.from(c) : null;
    }
    default: {
      const r = (layer as unknown as ShapesLayer).shapes as unknown as {
        perInstance: { color: Float32Array | null };
      };
      return r.perInstance.color;
    }
  }
}

function runsOf(h: Harness, id = 'c'): number {
  const l = h.plot.dataLayers.get(id) as unknown as { sampleCount?: number; runCount?: number };
  return l.sampleCount ?? l.runCount ?? 0;
}

function worst(colors: ArrayLike<number>, expected: (k: number) => readonly number[]): number {
  let w = 0;
  for (let k = 0; 4 * k < colors.length; k++) {
    const e = expected(k);
    for (let c = 0; c < 4; c++) w = Math.max(w, Math.abs(colors[4 * k + c] - e[c]));
  }
  return w;
}

test('2064: every color property takes a color expression (D55 §2)', t => {
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      if (p.type !== 'color') continue;
      t.ok(
        p.expression === true,
        `${d.kind}.${p.name} takes an expression; a color property that cannot needs a limit in LIMITS and a ticket (D55 §2)`
      );
    }
  }
  t.end();
});

test('2064: a written range colors each point by the map, and fits nothing', t => {
  const h = setUp(
    t,
    spec([cell(POINTS, { 'point-color': "colormap(normalize(k, 0, 20), 'viridis')" })])
  );
  t.deepEqual(problems(h), [], 'no problem, no limit');
  frame(h);
  const colors = colorsOf(h)!;
  t.equal(colors?.length, 4 * 21, 'a color per point');
  const w = worst(colors, k => mapColor('viridis', k / 20)!);
  t.ok(w < 1e-6, `point k is viridis(k / 20) (worst ${w})`);
  const layer = h.plot.dataLayers.get('c') as unknown as PointsLayer;
  t.ok(layer.markers.state.perPointColor, 'the per-point color flag is on');
  t.deepEqual(h.reports, [], 'no fit reported');
  t.end();
});

test('2064: normalize(k) on a point set: one fit over the whole set, one re-run, then quiet', t => {
  const h = setUp(t, spec([cell(POINTS, { 'point-color': "colormap(normalize(k), 'viridis')" })]));
  // `set` applies the fits a new layer reports (ticket 1315).
  t.equal(h.reports.length, 1, 'one fit reported');
  t.deepEqual(h.reports[0]?.range, { lo: 0, hi: 20 }, 'lo 0 and hi 20');
  const runs = 1;
  t.equal(runsOf(h), runs + 1, 'the stage run, then one re-run');
  frame(h);
  for (let k = 0; k < 5; k++) frame(h);
  t.equal(h.reports.length, 1, 'no second report over five frames');
  t.equal(runsOf(h), runs + 1, 'and no second re-run');
  const w = worst(colorsOf(h)!, k => mapColor('viridis', k / 20)!);
  t.ok(w < 1e-6, `the colors use the fitted range (worst ${w})`);
  const before = built(h);
  h.view.pan(-40, 0);
  frame(h);
  h.view.zoomAt(1.5, 320, 240);
  for (let k = 0; k < 20; k++) frame(h);
  t.equal(h.reports.length, 1, 'a pan and a zoom report nothing');
  t.equal(runsOf(h), runs + 1, 'and re-run nothing');
  t.deepEqual(built(h), before, 'and build nothing');
  t.end();
});

test("2064: an undefined color takes the cell's inherited color, or fallback's", t => {
  const inherited = setUp(
    t,
    spec([
      cell(POINTS, { 'point-color': "colormap(sqrt(k - 10), 'viridis')" }),
      cell('(0, 0)', {}, 'z'),
    ])
  );
  frame(inherited);
  const layer = inherited.plot.dataLayers.get('c') as unknown as {
    display: Record<string, string>;
  };
  const own = parseColor(layer.display['point-color'])!;
  const c = colorsOf(inherited)!;
  t.deepEqual(
    Array.from(c.slice(0, 4 * 10)),
    Array.from({ length: 40 }, (_, i) => Math.fround(own[i % 4])),
    `k < 10 have the inherited color (${layer.display['point-color']})`
  );
  t.ok(
    worst(c.slice(40), k => mapColor('viridis', Math.sqrt(k))!) < 1e-6,
    'k >= 10 the map at sqrt(k - 10)'
  );
  const gray = setUp(
    t,
    spec([
      cell(POINTS, {
        'point-color': "fallback(colormap(sqrt(k - 10), 'viridis'), color('#999999'))",
      }),
    ])
  );
  frame(gray);
  const g = parseColor('#999999')!;
  t.ok(
    worst(colorsOf(gray)!.slice(0, 40), () => g) < 1e-6,
    'with fallback(…, #999999), k < 10 are that gray'
  );
  t.end();
});

test('2064: a slider in a per-point color re-colors and builds nothing', t => {
  const h = setUp(
    t,
    spec([
      slider('a', 1),
      cell(POINTS, { 'point-color': "colormap(normalize(sin(a * k / 3), -1, 1), 'coolwarm')" }),
    ])
  );
  frame(h);
  const before = built(h);
  h.plot.setValue('a', 0.5);
  frame(h);
  const w = worst(colorsOf(h)!, k => mapColor('coolwarm', (Math.sin((0.5 * k) / 3) + 1) / 2)!);
  t.ok(w < 1e-6, `the colors follow a = 0.5 (worst ${w})`);
  t.deepEqual(built(h), before, '0 modules, 0 pipelines');
  t.end();
});

test('2064 (2066): a slider only a uniform leaf reads re-colors a point set', t => {
  const h = setUp(
    t,
    spec([
      slider('a', 1),
      cell(POINTS, { 'point-color': "withAlpha(colormap(normalize(k), 'viridis'), a)" }),
    ])
  );
  frame(h);
  const before = built(h);
  h.plot.setValue('a', 0.25);
  frame(h);
  const w = worst(colorsOf(h)!, k => {
    const c = mapColor('viridis', k / 20)!;
    return [c[0], c[1], c[2], 0.25];
  });
  t.ok(w < 1e-6, `alpha 0.25 at every point, the map unchanged (worst ${w})`);
  t.deepEqual(built(h), before, '0 modules, 0 pipelines');
  t.end();
});

/** A drawing's color property: a shape's outline is its `line` part (D58 P6). */
const colorKey = (kind: string) =>
  kind === 'circle' || kind === 'polygon'
    ? `${kind}-line-color`
    : kind === 'segment'
      ? 'line-color'
      : `${kind}-color`;

test('2064: circles, polygons, segments and texts take a color per element and a fit', t => {
  const cases: [string, string][] = [
    ['circle', '{ circle((k, 2), 0.4) : k in 1..5..1 }'],
    ['polygon', '{ polygon([(k, 0), (k + 0.5, 0), (k, 0.5)]) : k in 1..5..1 }'],
    ['segment', '{ segment((k, 0), (k, 1)) : k in 1..5..1 }'],
    ['text', "{ text('a', (k, 0)) : k in 1..5..1 }"],
  ];
  for (const [kind, value] of cases) {
    const h = setUp(
      t,
      spec([cell(value, { [colorKey(kind)]: "colormap(normalize(k), 'viridis')" })])
    );
    t.deepEqual(problems(h), [], `${kind}: no problem`);
    frame(h);
    t.equal(
      (h.plot.dataLayers.get('c') as unknown as { kind: string }).kind,
      kind,
      `${kind}: its layer`
    );
    t.deepEqual(
      h.reports.map(r => r.range),
      [{ lo: 1, hi: 5 }],
      `${kind}: one fit over the whole set`
    );
    const w = worst(colorsOf(h)!, k => mapColor('viridis', k / 4)!);
    t.ok(w < 1e-6, `${kind}: element k is viridis((k - 1) / 4) (worst ${w})`);
    if (kind !== 'text') {
      const r = (h.plot.dataLayers.get('c') as unknown as ShapesLayer).shapes;
      t.ok(r.perInstanceFlags.color, `${kind}: the per-instance color flag is on`);
    }
    t.equal(runsOf(h), 2, `${kind}: the stage run, then one re-run for the fit`);
    for (let k = 0; k < 5; k++) frame(h);
    t.equal(h.reports.length, 1, `${kind}: quiet after`);
    t.equal(runsOf(h), 2, `${kind}: no further re-run`);
  }
  for (const kind of ['circle', 'polygon']) {
    const value = cases.find(c => c[0] === kind)![1];
    const h = setUp(
      t,
      spec([
        cell(value, {
          [`${kind}-line-color`]: "colormap(normalize(k), 'viridis')",
          [`${kind}-fill-color`]: "colormap(normalize(k), 'viridis')",
          [`${kind}-fill-opacity`]: 1,
        }),
      ])
    );
    frame(h);
    const r = (h.plot.dataLayers.get('c') as unknown as ShapesLayer).shapes;
    t.ok(r.perInstanceFlags.color, `${kind}: an outline color per element`);
    // Ticket 2270 (D58 P6): the fill's color is its own, per element too.
    t.ok(r.perInstanceFlags.fillColor, `${kind}: a fill color per element`);
  }
  t.end();
});

test('2064: what a fit leaves out: an element not drawn, or hidden', t => {
  const circles = setUp(
    t,
    spec([
      cell('{ circle((k, 2), 0.4) : k in 0..5..1 }', {
        'circle-line-width': 'sqrt(k - 2)',
        'circle-line-color': "colormap(normalize(k), 'viridis')",
      }),
    ])
  );
  frame(circles);
  t.deepEqual(
    circles.reports.map(r => r.range),
    [{ lo: 2, hi: 5 }],
    'circles: lo is the least k drawn (k < 2 have no outline width)'
  );
  // `min(k, 1)` is 0 at k = 0 only: that text is hidden.
  const texts = setUp(
    t,
    spec([
      cell("{ text('a', (k, 0)) : k in 0..5..1 }", {
        'text-opacity': 'min(k, 1)',
        'text-color': "colormap(normalize(k), 'viridis')",
      }),
    ])
  );
  t.deepEqual(problems(texts), [], 'texts: no problem');
  frame(texts);
  t.deepEqual(
    texts.reports[texts.reports.length - 1]?.range,
    { lo: 1, hi: 5 },
    'texts: the text with opacity 0 is left out'
  );
  t.end();
});

test("2064: a text's alpha is its color's times its opacity", t => {
  const h = setUp(
    t,
    spec([
      cell("{ text('a', (k, 0)) : k in 1..5..1 }", {
        'text-color': "withAlpha(colormap(normalize(k), 'viridis'), 0.5)",
        'text-opacity': 0.5,
      }),
    ])
  );
  t.deepEqual(problems(h), [], 'no problem');
  frame(h);
  const c = colorsOf(h)!;
  t.deepEqual(
    Array.from({ length: c.length / 4 }, (_, k) => Math.round(c[4 * k + 3] * 1e6) / 1e6),
    [0.25, 0.25, 0.25, 0.25, 0.25],
    'each span has alpha 0.25'
  );
  t.end();
});

test('2064: a set of lines: a color per line, one fit; colorValue colors nothing', t => {
  const h = setUp(t, spec([cell(PATH, { 'line-color': "colormap(normalize(k), 'sinebow')" })]));
  t.deepEqual(problems(h), [], 'no problem');
  frame(h);
  const layer = h.plot.dataLayers.get('c') as unknown as { kind: string };
  t.equal(layer.kind, 'polyline', 'drawn as a polyline');
  const c = colorsOf(h)!;
  t.equal(c?.length, 4 * 42, 'a color per vertex');
  t.ok(worst(c, i => mapColor('sinebow', (i >> 1) / 20)!) < 1e-6, 'line k is sinebow(k / 20)');
  t.deepEqual(
    h.reports.map(r => r.range),
    [{ lo: 0, hi: 20 }],
    'one fit'
  );
  t.equal(runsOf(h), 2, 'the set sampled, then one re-run for the fit');
  for (let k = 0; k < 5; k++) frame(h);
  t.equal(h.reports.length, 1, 'quiet after');
  t.equal(runsOf(h), 2, 'no further re-run');
  const v = setUp(t, spec([cell(PATH, { colorValue: 'k' })]));
  frame(v);
  const r = (v.plot.dataLayers.get('c') as unknown as { renderer: unknown }).renderer;
  const sent = v.sent.filter(s => s.renderer === r);
  t.ok(sent.length > 0, 'it uploads');
  t.ok(
    sent.every(s => s.attributes?.color === undefined),
    'with colorValue (an error since ticket 2069) and no color expression: no color uploaded'
  );
  t.end();
});

test('2064: one color on each kind is setColor, and a slider in it builds nothing', t => {
  const color = 'oklch(0.7, 0.15, 360 * a)';
  const cases: [string, string, Record<string, unknown>, string][] = [
    ['points', POINTS, {}, 'point-color'],
    ['polyline', PATH, {}, 'line-color'],
    ['circle', '{ circle((k, 2), 0.4) : k in 1..5..1 }', {}, 'circle-line-color'],
    [
      'polygon',
      '{ polygon([(k, 0), (k + 0.5, 0), (k, 0.5)]) : k in 1..5..1 }',
      {},
      'polygon-line-color',
    ],
    ['segment', '{ segment((k, 0), (k, 1)) : k in 1..5..1 }', {}, 'line-color'],
    ['text', "{ text('a', (k, 0)) : k in 1..5..1 }", {}, 'text-color'],
    ['a single point', '(1, 2)', {}, 'point-color'],
    ['a single circle', 'circle((0, 0), 1)', {}, 'circle-line-color'],
  ];
  for (const [what, value, extra, key] of cases) {
    const h = setUp(t, spec([slider('a', 0.25, 0, 1), cell(value, { ...extra, [key]: color })]));
    t.deepEqual(problems(h), [], `${what}: no problem`);
    frame(h);
    const first = uniformColor(h);
    const expected = displayed(h, key);
    t.ok(
      first.every((v, k) => Math.abs(v - expected[k]) < 1e-6),
      `${what}: the color uniform is the expression's (${first})`
    );
    if (what !== 'text') t.equal(colorsOf(h), null, `${what}: no color per element`);
    const before = built(h);
    h.plot.setValue('a', 0.75);
    frame(h);
    t.notDeepEqual(uniformColor(h), first, `${what}: the move re-colors`);
    t.deepEqual(built(h), before, `${what}: a move of a builds nothing`);
    t.deepEqual(h.reports, [], `${what}: no fit`);
  }
  t.end();
});

/** The color the plot resolved for the cell, as its layer was given it. */
function displayed(h: Harness, key: string, id = 'c'): number[] {
  const layer = h.plot.dataLayers.get(id) as unknown as {
    display?: Record<string, string>;
    inherited?: number[];
  };
  if (layer.display) return parseColor(String(layer.display[key]))!;
  return layer.inherited!;
}

/** The color `setColor` last wrote, by renderer kind: the drawing's one color. */
function uniformColor(h: Harness, id = 'c'): number[] {
  const layer = h.plot.dataLayers.get(id) as unknown as { kind: string };
  switch (layer.kind) {
    case 'points':
      return (layer as unknown as PointsLayer).markers.state.fill;
    case 'text':
      return (layer as unknown as TextLayer).applied[0].color;
    case 'polyline':
    case 'parametric2D':
      return Array.from(
        (
          layer as unknown as { renderer: { uniformData: Float32Array } }
        ).renderer.uniformData.slice(LINE_UNIFORMS.at.color, LINE_UNIFORMS.at.color + 4)
      );
    default:
      return (layer as unknown as ShapesLayer).shapes.state.color;
  }
}

test('2064: a trajectory drawn as points takes a color per point', t => {
  const h = setUp(
    t,
    spec([
      cell('{ flow((y, -sin(x)), (1, 0), t) : t in 0..10..1 }', {
        'point-color': "colormap(normalize(t), 'viridis')",
      }),
    ])
  );
  t.deepEqual(problems(h), [], 'no problem');
  frame(h);
  t.equal((h.plot.dataLayers.get('c') as unknown as { kind: string }).kind, 'points');
  const c = colorsOf(h)!;
  t.equal(c?.length, 4 * 11, 'a color per point');
  t.ok(worst(c, k => mapColor('viridis', k / 10)!) < 1e-6, 'point t is viridis(t / 10)');
  t.deepEqual(
    h.reports.map(r => r.range),
    [{ lo: 0, hi: 10 }],
    'one fit'
  );
  t.end();
});

test('2064: a per-element color on and off over two sets builds no pipeline', t => {
  for (const [what, value, key] of [
    ['points', POINTS, 'point-color'],
    ['polyline', PATH, 'line-color'],
  ]) {
    const h = setUp(t, spec([cell(value, {})]));
    frame(h);
    const layer = h.plot.dataLayers.get('c');
    const before = built(h);
    h.plot.set(spec([cell(value, { [key]: "colormap(normalize(k), 'viridis')" })]));
    frame(h);
    t.ok(colorsOf(h), `${what}: on, a color per element`);
    h.plot.set(spec([cell(value, {})]));
    frame(h);
    t.equal(h.plot.dataLayers.get('c'), layer, `${what}: the same layer`);
    t.equal(built(h).pipelines, before.pipelines, `${what}: 0 pipelines`);
  }
  t.end();
});
