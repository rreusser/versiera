/**
 * Ticket 1315 (D40 C6, C7, C11): a curve's `color` is a color
 * expression. One color reaches the layer as a CSS string; a color per
 * sample is the evaluator's `sampleColors`, one RGBA per vertex, the
 * undefined ones taking the inherited color; each fitted call is
 * measured on the CPU over the samples shown (`fitSamples`), reported
 * through `LayerReporter.fit`, written by the plot with `setFit` once the
 * layers are updated, and the stage re-run once.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import { clampColor, interpolateOklab, mapColor } from '@versiera/core/color';
import type { FitPlan } from '@versiera/core/analysis';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { Plot } from '../src/declarative/plot.js';
import type { CellStage, Layer, LayerReporter } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';
import type { LineRenderer } from '../src/render/webgpu/data-lines.js';
import { fitSamples, fillUndefinedColors } from '../src/plot-types/fit-samples.js';
import { parseColor } from '../src/declarative/display.js';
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
  /** What each `setData` was given, latest last. */
  sent: Sample[];
}

/** Flag bits of the per-vertex line renderer (data-lines.ts). */
const FLAGS = LINE_UNIFORMS.at.flags;
const COLOR_FLAG = 4;

function samplesOf(layer: Layer | undefined): number {
  const l = layer as unknown as {
    resampleCount?: number;
    contourCount?: number;
    sampleCount?: number;
  };
  return l?.resampleCount ?? l?.contourCount ?? l?.sampleCount ?? 0;
}

function setUp(t: test.Test, spec: PlotSpec): Harness {
  const log = newLog();
  const plot = stubPlot(log);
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

function rendererOf(plot: Stubbed, id = 'c'): LineRenderer {
  return (plot.dataLayers.get(id) as unknown as { renderer: LineRenderer }).renderer;
}

/** The latest `setData` the cell's renderer got. */
function lastSent(h: Harness, id = 'c'): Sample {
  const r = rendererOf(h.plot, id);
  const mine = h.sent.filter(s => s.renderer === r);
  return mine[mine.length - 1];
}

const curve = (color: string, value = 'y = sin(x)', extra: Cell[] = []): PlotSpec =>
  ({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [...extra, { id: 'c', value, display: { 'line-color': color } }],
  }) as unknown as PlotSpec;

const slider = (name: string, value: number, min = 0, max = 2): Cell =>
  ({ id: name, value: `${name} := ${value}`, slider: { min, max } }) as unknown as Cell;

function worstAgainst(
  colors: ArrayLike<number>,
  xs: readonly number[],
  ys: readonly number[],
  expected: (x: number, y: number) => readonly number[]
): number {
  let worst = 0;
  for (let i = 0; i < xs.length; i++) {
    const e = expected(xs[i], ys[i]);
    for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(colors[4 * i + c] - e[c]));
  }
  return worst;
}

test('1315: a written range colors each vertex by the map, and fits nothing', t => {
  const h = setUp(t, curve("colormap(normalize(y, -1, 1), 'viridis')"));
  t.deepEqual(
    h.plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problem, no limit'
  );
  frame(h);
  const s = lastSent(h);
  const colors = s.attributes?.color;
  t.ok(colors && colors.length === 4 * s.xs.length, `a color per vertex (${s.xs.length})`);
  t.equal(s.attributes?.value, undefined, 'and no color value');
  t.equal(rendererOf(h.plot).uniformData[FLAGS] & COLOR_FLAG, COLOR_FLAG, 'the color flag is set');
  const worst = worstAgainst(
    colors!,
    s.xs,
    s.ys,
    (x: number) => mapColor('viridis', (Math.sin(x) + 1) / 2)!
  );
  t.ok(worst < 1e-6, `vertex i is viridis((sin(x_i) + 1) / 2) (worst ${worst})`);
  t.deepEqual(h.reports, [], 'no fit is reported');
  t.end();
});

test('1315: normalize(y) is fitted over the samples in view: one report, one re-run, then quiet', t => {
  const h = setUp(t, curve("colormap(normalize(y), 'viridis')"));
  const layer = h.plot.dataLayers.get('c')!;
  t.equal(h.reports.length, 1, 'one fit reported');
  const r = h.reports[0];
  t.equal(r.index, 0, 'fit 0');
  // The report came from the layer's constructor, after its first sample.
  t.equal(samplesOf(layer), 2, 'sampled, then one re-run of the stage for the fit');
  const out = (layer as unknown as { lastSamples: { xs: Float64Array; ys: Float64Array } })
    .lastSamples;
  const [x0, x1] = h.view.viewport.xRange;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < out.xs.length; i++) {
    if (out.xs[i] < x0 || out.xs[i] > x1) continue;
    lo = Math.min(lo, out.ys[i]);
    hi = Math.max(hi, out.ys[i]);
  }
  t.deepEqual(r.range, { lo, hi }, `the least and greatest y in view: ${lo}, ${hi}`);
  t.ok(out.xs[0] < x0, 'the samples run past the view, and those are left out');
  const samples = samplesOf(layer);
  for (let k = 0; k < 5; k++) frame(h);
  t.equal(h.reports.length, 1, 'frames with an unchanged view: no second report');
  t.equal(samplesOf(layer), samples, 'and no re-run');
  const s = lastSent(h);
  const worst = worstAgainst(
    s.attributes!.color!,
    s.xs,
    s.ys,
    (_x, y) => mapColor('viridis', (y - lo) / (hi - lo))!
  );
  t.ok(worst < 1e-5, `the colors use the fitted range (worst ${worst})`);
  t.end();
});

test('1315: a pan holds the fit until the view settles, then refits once (ticket 0433)', t => {
  const h = setUp(t, curve("colormap(normalize(x), 'viridis')"));
  const layer = h.plot.dataLayers.get('c') as unknown as {
    colorSettle: { pending: boolean; flush(): void };
    resampleCount: number;
  };
  frame(h);
  const reports = h.reports.length;
  const resampled = layer.resampleCount;
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  for (let k = 0; k < 30; k++) {
    h.view.pan(-40, 0);
    frame(h);
  }
  t.ok(layer.resampleCount > resampled, 'the pan resamples');
  t.equal(h.reports.length, reports, 'and reports no fit');
  t.ok(layer.colorSettle.pending, 'a refit is held');
  layer.colorSettle.flush();
  t.equal(h.reports.length, reports, 'due, but not before a frame');
  frame(h);
  t.equal(h.reports.length, reports + 1, 'the frame after it reports one fit');
  const [lo, hi] = h.view.viewport.xRange;
  const r = h.reports[h.reports.length - 1].range;
  t.ok(
    Math.abs(r.lo! - lo) < 0.05 && Math.abs(r.hi! - hi) < 0.05,
    `over the view's x range: ${r.lo}, ${r.hi} against ${lo}, ${hi}`
  );
  t.notOk(layer.colorSettle.pending, 'nothing is held');
  frame(h);
  t.equal(h.reports.length, reports + 1, 'and the frames after it none');
  t.equal(h.log.shaders.length, shaders, 'no shader module through all of it');
  t.equal(h.log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('1315: centered(y) reports m; a slider refits at once and builds nothing', t => {
  const h = setUp(
    t,
    curve("colormap(centered(y), 'coolwarm')", 'y = a * cos(x)', [slider('a', 1, -2, 2)])
  );
  frame(h);
  const first = h.reports[h.reports.length - 1];
  t.ok(
    first && Math.abs(first.range.m! - 1) < 1e-3,
    `m is the greatest |y| in view: ${first?.range.m}`
  );
  t.equal(first.range.lo, undefined, 'and only m');
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  const reports = h.reports.length;
  h.plot.setValue('a', 2);
  t.equal(h.reports.length, reports + 1, 'setValue refits at once');
  t.ok(
    Math.abs(h.reports[reports].range.m! - 2) < 1e-3,
    `m follows a: ${h.reports[reports].range.m}`
  );
  const s = lastSent(h);
  // At the sample nearest x = 0, y = 2 = m, so t = 1: coolwarm's warm end.
  let i0 = 0;
  for (let i = 0; i < s.xs.length; i++) if (Math.abs(s.xs[i]) < Math.abs(s.xs[i0])) i0 = i;
  const warm = mapColor('coolwarm', 0.5 + s.ys[i0] / (2 * 2))!;
  const c = Array.from(s.attributes!.color!.slice(4 * i0, 4 * i0 + 4));
  t.ok(
    c.every((v, k) => Math.abs(v - warm[k]) < 1e-5),
    `the uploaded colors use the new m (${c} against ${warm})`
  );
  t.equal(h.log.shaders.length, shaders, '0 shader modules');
  t.equal(h.log.pipelines, pipelines, '0 pipelines');
  t.end();
});

test("1315: where the color is undefined the vertex takes the cell's inherited color", t => {
  const h = setUp(t, curve("colormap(sqrt(x), 'viridis')"));
  frame(h);
  const s = lastSent(h);
  const inherited = (h.plot.dataLayers.get('c') as unknown as { currentColor: number[] })
    .currentColor;
  const colors = s.attributes!.color!;
  let negatives = 0;
  let wrong = 0;
  for (let i = 0; i < s.xs.length; i++) {
    const c = Array.from(colors.slice(4 * i, 4 * i + 4));
    const e = s.xs[i] < 0 ? inherited : mapColor('viridis', Math.sqrt(s.xs[i]))!;
    if (s.xs[i] < 0) negatives++;
    if (!c.every((v, k) => Math.abs(v - e[k]) < 1e-6)) wrong++;
  }
  t.ok(negatives > 10, `${negatives} vertices with x < 0`);
  t.equal(wrong, 0, 'those take the inherited color, the rest sqrt(x) through viridis');
  t.end();
});

test('1315: one color from a slider on an implicit curve is setColor; a move builds nothing', t => {
  const h = setUp(t, curve('oklch(0.7, 0.15, 360 * a)', 'x^2 + y^2 = 4', [slider('a', 0.3, 0, 1)]));
  frame(h);
  const renderer = rendererOf(h.plot);
  const color = () =>
    Array.from(renderer.uniformData.slice(LINE_UNIFORMS.at.color, LINE_UNIFORMS.at.color + 4));
  t.equal(renderer.uniformData[FLAGS] & COLOR_FLAG, 0, 'no color per vertex');
  t.equal(lastSent(h).attributes?.color, undefined, 'none uploaded');
  const before = color();
  const display = (h.plot.dataLayers.get('c') as unknown as { inherited: number[] }).inherited;
  t.deepEqual(before, Array.from(new Float32Array(display)), 'the line color is the expression');
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  h.plot.setValue('a', 0.6);
  frame(h);
  t.notDeepEqual(color(), before, 'a move of a re-colors');
  t.equal(h.log.shaders.length, shaders, '0 shader modules');
  t.equal(h.log.pipelines, pipelines, '0 pipelines');
  t.deepEqual(h.reports, [], 'no fit');
  t.end();
});

test('1315: an implicit and a parametric curve get colors per vertex and a fit over their samples', t => {
  for (const [what, value, color, attribute] of [
    ['implicit', 'x^2 + y^2 = 4', "colormap(normalize(x), 'viridis')", 'lastContour'],
    [
      'parametric',
      '{ (cos(3 * t), sin(2 * t)) : 0 <= t <= 2 * pi }',
      "colormap(normalize(t), 'sinebow')",
      'lastSet',
    ],
  ] as const) {
    const h = setUp(t, {
      view: { 'x-range': [-4, 4], 'y-range': [-4, 4] },
      cells: [{ id: 'c', value, display: { 'line-color': color } }],
    } as unknown as PlotSpec);
    frame(h);
    t.deepEqual(
      h.plot.diagnostics().filter(d => d.severity !== 'info'),
      [],
      `${what}: no problem`
    );
    const s = lastSent(h);
    t.ok(s.attributes?.color?.length === 4 * s.xs.length, `${what}: a color per vertex`);
    const out = (
      h.plot.dataLayers.get('c') as unknown as Record<
        string,
        { attributes: Record<string, Float64Array> }
      >
    )[attribute];
    const arg = out.attributes.fit_0;
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of arg) {
      if (!Number.isFinite(v)) continue;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    t.equal(h.reports.length, 1, `${what}: one fit`);
    t.deepEqual(h.reports[0]?.range, { lo, hi }, `${what}: over all its samples, ${lo} to ${hi}`);
    t.equal(rendererOf(h.plot).uniformData[FLAGS] & COLOR_FLAG, COLOR_FLAG, `${what}: the flag`);
  }
  t.end();
});

test('1315: turning a per-sample color on and off builds no pipeline', t => {
  const plain = curve('#ff0000');
  const h = setUp(t, plain);
  frame(h);
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  const renderer = rendererOf(h.plot);
  h.plot.set(curve("colormap(normalize(y), 'viridis')"));
  frame(h);
  t.equal(rendererOf(h.plot), renderer, 'the same renderer');
  t.equal(renderer.uniformData[FLAGS] & COLOR_FLAG, COLOR_FLAG, 'on: the flag');
  h.plot.set(plain);
  frame(h);
  t.equal(renderer.uniformData[FLAGS] & COLOR_FLAG, 0, 'off: no flag');
  t.deepEqual(
    Array.from(renderer.uniformData.slice(LINE_UNIFORMS.at.color, LINE_UNIFORMS.at.color + 4)),
    Array.from(new Float32Array([1, 0, 0, 1])),
    'and the CSS color'
  );
  t.equal(h.log.shaders.length, shaders, '0 shader modules');
  t.equal(h.log.pipelines, pipelines, '0 pipelines');
  t.end();
});

test('2069: an implicit curve holds its fit through a pan and refits once it stops; a parametric one does not move', t => {
  const implicit = setUp(t, {
    view: { 'x-range': [-4, 4], 'y-range': [-4, 4] },
    cells: [
      {
        id: 'c',
        value: 'x^2 + y^2 = 4',
        display: { 'line-color': "colormap(normalize(x), 'viridis')" },
      },
    ],
  } as unknown as PlotSpec);
  const layer = implicit.plot.dataLayers.get('c') as unknown as {
    colorSettle: { pending: boolean; flush(): void };
  };
  frame(implicit);
  const reports = implicit.reports.length;
  for (let k = 0; k < 30; k++) {
    implicit.view.pan(-40, 0);
    frame(implicit);
  }
  t.equal(implicit.reports.length, reports, 'implicit: the pan reports no fit');
  t.ok(layer.colorSettle.pending, 'implicit: a refit is held');
  layer.colorSettle.flush();
  frame(implicit);
  t.equal(implicit.reports.length, reports + 1, 'implicit: one fit once the view stops');
  t.notOk(layer.colorSettle.pending, 'implicit: nothing held');

  const parametric = setUp(t, {
    view: { 'x-range': [-4, 4], 'y-range': [-4, 4] },
    cells: [
      {
        id: 'c',
        value: '{ (cos(3 * t), sin(2 * t)) : 0 <= t <= 2 * pi }',
        display: { 'line-color': "colormap(normalize(t), 'sinebow')" },
      },
    ],
  } as unknown as PlotSpec);
  frame(parametric);
  const fitted = parametric.reports.length;
  for (let k = 0; k < 30; k++) {
    parametric.view.pan(-40, 0);
    frame(parametric);
  }
  t.equal(
    parametric.reports.length,
    fitted,
    'parametric: the fit is over the whole curve, so a pan reports none'
  );
  t.end();
});

test('2069: an old colorValue is an error that spells out the color; the curve still draws', t => {
  const h = setUp(t, {
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [{ id: 'c', value: 'y = sin(x)', display: { colorValue: 'y' } }],
  } as unknown as PlotSpec);
  frame(h);
  t.deepEqual(
    h.plot
      .diagnostics()
      .filter(d => d.severity !== 'info')
      .map(d => [d.severity, d.phase, d.path, d.message]),
    [
      [
        'error',
        'schema',
        ['cells', 0, 'display', 'colorValue'],
        '`colorValue` is now a color expression: write `"line-color": "colormap(normalize(y), \'viridis\')"` (`"point-color"` on points)',
      ],
    ],
    'one schema error at the property, with the rewrite'
  );
  const s = lastSent(h);
  t.ok(s && s.xs.length > 0, 'the curve is drawn');
  t.deepEqual(Object.keys(s.attributes ?? {}), [], 'with no attribute');
  const renderer = rendererOf(h.plot);
  t.equal(renderer.uniformData[FLAGS], 0, 'no flag');
  t.deepEqual(
    Array.from(renderer.uniformData.slice(LINE_UNIFORMS.at.color, LINE_UNIFORMS.at.color + 4)),
    Array.from(new Float32Array(parseColor('#1f77b4')!)),
    'in its inherited color'
  );
  type Asks = { requests: { source: CellStage } };
  const { stage } = (h.plot.dataLayers.get('c') as unknown as Asks).requests.source;
  t.equal(stage.kind, 'cpu-sample-curve');
  t.equal(
    stage.kind === 'cpu-sample-curve' ? stage.attributes : 'none',
    undefined,
    'the stage plans no colorValue attribute (nothing declares it per sample)'
  );
  t.end();
});

test("2069: each message's color, pasted into the cell, plans with no diagnostics", t => {
  const sliders = [slider('a', 1), slider('b', 1), slider('k', 12, 0, 20)];
  const curve = 'y = sin(x)';
  // `per-point-display`'s points, where `k` is the set's own name.
  const points = '{ (k / 4, sin(k / 4)) : k in 0..20 }';
  const rows: [Record<string, unknown>, string, string[]][] = [
    [{ colorValue: 'y' }, curve, []],
    [{ colorValue: 'a * cos(x)', colormap: 'coolwarm' }, curve, []],
    [{ colorValue: 'k', colormap: 'magma', min: -1, max: 5 }, curve, []],
    [{ colorValue: 'x', max: 'b' }, curve, []],
    [{ colorValue: 'sqrt(k - 10)', colormap: 'plasma', 'point-color': '#999999' }, points, []],
    // A number fitted over the drawing is always ½, as the old auto range
    // drew it; math warns so (D40 C11, a constant argument), and the
    // rewrite keeps it.
    [{ colorValue: 2, min: 'auto' }, curve, ['measured-range']],
  ];
  for (const [display, value, expected] of rows) {
    const old = setUp(t, {
      view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
      cells: [...sliders, { id: 'c', value, display }],
    } as unknown as PlotSpec);
    const error = old.plot.diagnostics().find(d => d.path?.[3] === 'colorValue');
    const color = /write `"(?:line|point)-color": "(.*?)"`/.exec(error?.message ?? '')?.[1];
    t.ok(color, `${JSON.stringify(display)}: ${color}`);
    const h = setUp(t, {
      view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
      cells: [
        ...sliders,
        { id: 'c', value, display: { [value === points ? 'point-color' : 'line-color']: color } },
      ],
    } as unknown as PlotSpec);
    frame(h);
    t.deepEqual(
      h.plot
        .diagnostics()
        .filter(d => d.severity !== 'info')
        .map(d => d.code),
      expected,
      expected.length === 0 ? 'pasted in: no diagnostics' : 'pasted in: only the constant fit'
    );
    t.ok(h.plot.dataLayers.get('c'), 'and the cell is drawn');
  }
  t.end();
});

test('1315: color-expression-drawing is gone from curves, and from a point set (2064)', t => {
  const at = (h: Harness) =>
    h.plot.diagnostics().filter(d => d.code === 'not-supported' && d.path?.[3] === 'color');
  t.deepEqual(at(setUp(t, curve("colormap(x, 'viridis')"))), [], 'an explicit curve: none');
  const set = setUp(t, {
    cells: [
      {
        id: 'c',
        value: '{ (k, 0) : k in 0..3 }',
        display: { 'line-color': "colormap(k / 3, 'viridis')" },
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(at(set), [], 'a point set: no not-supported diagnostic (ticket 2064)');
  t.end();
});

test('2066: a slider that only the uniform leaf reads re-colors the curve; builds nothing', t => {
  const h = setUp(
    t,
    curve("withAlpha(colormap(normalize(y, -1, 1), 'viridis'), a)", 'y = sin(x)', [
      slider('a', 1, 0, 1),
    ])
  );
  frame(h);
  t.ok(
    Array.from(lastSent(h).attributes!.color!).every((v, k) => k % 4 !== 3 || v === 1),
    'alpha 1 at every vertex'
  );
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  h.plot.setValue('a', 0.25);
  frame(h);
  const s = lastSent(h);
  const colors = s.attributes!.color!;
  let wrong = 0;
  for (let i = 0; i < s.xs.length; i++) {
    const e = mapColor('viridis', (Math.sin(s.xs[i]) + 1) / 2)!;
    const c = colors.slice(4 * i, 4 * i + 4);
    if (![e[0], e[1], e[2], 0.25].every((v, k) => Math.abs(c[k] - v) < 1e-6)) wrong++;
  }
  t.equal(wrong, 0, `alpha 0.25 at each of ${s.xs.length} vertices, the map unchanged`);
  t.equal(h.log.shaders.length, shaders, '0 shader modules');
  t.equal(h.log.pipelines, pipelines, '0 pipelines');
  t.end();
});

test("2066: a set that edits only the color's map or constant re-colors; one that changes nothing does not resample", t => {
  for (const [what, value, before, after, expected] of [
    [
      'explicit, viridis to magma',
      'y = sin(x)',
      "colormap(normalize(y, -1, 1), 'viridis')",
      "colormap(normalize(y, -1, 1), 'magma')",
      (_t: number, y: number) => mapColor('magma', (y + 1) / 2)!,
    ],
    [
      'explicit, red to blue',
      'y = sin(x)',
      "interpolateOklab(color('red'), color('black'), normalize(y, -1, 1))",
      "interpolateOklab(color('blue'), color('black'), normalize(y, -1, 1))",
      (_t: number, y: number) =>
        clampColor(interpolateOklab([0, 0, 1, 1], [0, 0, 0, 1], (y + 1) / 2)),
    ],
    [
      'parametric, viridis to magma',
      '{ (cos(t), sin(t)) : 0 <= t <= 2 * pi }',
      "colormap(normalize(t, 0, 2 * pi), 'viridis')",
      "colormap(normalize(t, 0, 2 * pi), 'magma')",
      undefined,
    ],
  ] as const) {
    const spec = (color: string) =>
      ({
        view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
        cells: [{ id: 'c', value, display: { 'line-color': color } }],
      }) as unknown as PlotSpec;
    const h = setUp(t, spec(before));
    frame(h);
    const layer = h.plot.dataLayers.get('c');
    const first = Array.from(lastSent(h).attributes!.color!);
    const count = samplesOf(layer);
    h.plot.set(spec(before));
    frame(h);
    t.equal(samplesOf(layer), count, `${what}: an unchanged set does not resample`);
    const pipelines = h.log.pipelines;
    h.plot.set(spec(after));
    frame(h);
    t.equal(h.plot.dataLayers.get('c'), layer, `${what}: the same layer`);
    const s = lastSent(h);
    const colors = Array.from(s.attributes!.color!);
    t.ok(
      colors.some((v, k) => v !== first[k]),
      `${what}: the colors change`
    );
    if (expected) {
      const worst = worstAgainst(colors, s.xs, s.ys, (x, y) => expected(x, y));
      t.ok(worst < 1e-6, `${what}: vertex i is the new color at (y_i + 1) / 2 (worst ${worst})`);
    }
    t.equal(h.log.pipelines, pipelines, `${what}: 0 pipelines`);
  }
  t.end();
});

const fitPlan = (index: number, extra: Partial<FitPlan> = {}): FitPlan =>
  ({
    index,
    kind: 'normalize',
    argument: { kind: 'sample', attribute: `fit_${index}` },
    lo: 'auto',
    hi: 'auto',
    slots: { lo: `u_fit_${index}_lo`, hi: `u_fit_${index}_hi` },
    text: 'v',
    ...extra,
  }) as unknown as FitPlan;

test('1315: fitSamples', t => {
  const auto = () => ({ kind: 'normalize' as const, lo: 'auto' as const, hi: 'auto' as const });
  const all = () => true;
  t.deepEqual(
    fitSamples([fitPlan(0)], { fit_0: [3, -1, 2, NaN, Infinity, 5] }, all, auto),
    [{ index: 0, range: { lo: -1, hi: 5 } }],
    'the least and greatest finite sample; NaN and Infinity left out'
  );
  t.deepEqual(
    fitSamples([fitPlan(0)], { fit_0: [3, -1, 2, 5] }, i => i < 3, auto),
    [{ index: 0, range: { lo: -1, hi: 3 } }],
    'only the shown samples'
  );
  t.deepEqual(
    fitSamples([fitPlan(0)], { fit_0: [3, -1] }, () => false, auto),
    [{ index: 0, range: { lo: 0, hi: 1 } }],
    'no shown sample: fitRange with none'
  );
  t.deepEqual(
    fitSamples(
      [fitPlan(2, { lo: { kind: 'slot', slot: 'u_p' } as never, slots: { hi: 'u_fit_2_hi' } })],
      { fit_2: [1, 4, 2] },
      all,
      () => ({ kind: 'normalize', lo: 0, hi: 'auto' })
    ),
    [{ index: 2, range: { hi: 4 } }],
    'a written low end: only hi, found by index (fit_2)'
  );
  t.deepEqual(
    fitSamples(
      [
        fitPlan(1, {
          kind: 'centered',
          lo: undefined,
          hi: undefined,
          center: { kind: 'slot', slot: 'u_c' } as never,
          slots: { m: 'u_fit_1_m' },
        }),
      ],
      { fit_1: [-3, 1, 2] },
      all,
      () => ({ kind: 'centered', center: 1 })
    ),
    [{ index: 1, range: { m: 4 } }],
    'centered about 1: m = max |v − 1|'
  );
  t.deepEqual(
    fitSamples(
      [fitPlan(0, { slots: {} }), fitPlan(3), fitPlan(1)],
      { fit_1: [NaN, 2, NaN, 7], fit_3: [1, 1] },
      all,
      auto
    ),
    [
      { index: 1, range: { lo: 2, hi: 7 } },
      { index: 3, range: { lo: 0.5, hi: 1.5 } },
    ],
    'a fit with no slot is not measured; by index; equal ends widened'
  );
  t.deepEqual(fitSamples([fitPlan(0)], undefined, all, auto), [], 'no attributes: nothing');
  t.end();
});

test('1315: fillUndefinedColors', t => {
  const c = new Float32Array([0.1, 0.2, 0.3, 1, 0, 0, 0, -1]);
  fillUndefinedColors(c, [0.5, 0.25, 0.125, 0.5]);
  t.deepEqual(Array.from(c), [0.1, 0.2, 0.3, 1, 0.5, 0.25, 0.125, 0.5].map(Math.fround));
  t.ok(parseColor('#1f77b4'), 'parseColor is the inherited color reader');
  t.end();
});
