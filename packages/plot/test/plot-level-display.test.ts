/**
 * Ticket 2277 (D58 P11): a property in the plot's own `display` is that
 * property written on every cell that does not set it. One of constants
 * folds at `set()`, as before; one that reads a slider, a name or the
 * curve's variable is planned on each cell. Where a cell cannot compute
 * it, that cell takes the default, and the plot reports one warning
 * for the property, not one a cell.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { LineRenderer } from '../src/render/webgpu/data-lines.js';
import { drawAll, newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

type Stub = Plot & Internals;

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const rendererOf = (plot: Stub, id: string): LineRenderer =>
  (plot.dataLayers.get(id) as unknown as { renderer: LineRenderer }).renderer;

const resamples = (plot: Stub, id: string): number =>
  (plot.dataLayers.get(id) as unknown as { resampleCount: number }).resampleCount;

/** Whether the explicit curve `id` is colored per sample. */
const colorsPerSample = (plot: Stub, id: string): boolean =>
  (plot.dataLayers.get(id) as unknown as { sampleColors: boolean }).sampleColors;

const LINES = ['sin', 'cos', 'ring', 'path'];

const cells = [
  { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
  { id: 'sin', value: 'y = sin(x)' },
  { id: 'cos', value: 'y = cos(x)' },
  { id: 'ring', value: 'x^2 + y^2 = 1' },
  { id: 'path', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }' },
];

function setUp(spec: PlotSpec): { plot: Stub; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  return { plot, log };
}

test('2277: a plot-level line-opacity that reads a slider fades every line, resampling nothing', t => {
  const { plot, log } = setUp({ display: { 'line-opacity': 'a' }, cells } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problem');
  drawAll(plot, log);
  for (const id of LINES) t.equal(rendererOf(plot, id).opacity, 0.5, `${id}: the slider's 0.5`);
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  const samples = LINES.filter(id => id !== 'ring').map(id => resamples(plot, id));
  for (const v of [0, 0.25, 1]) {
    plot.setValue('a', v);
    drawAll(plot, log);
    for (const id of LINES) t.equal(rendererOf(plot, id).opacity, v, `${id}: ${v}`);
  }
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline'
  );
  t.deepEqual(
    LINES.filter(id => id !== 'ring').map(id => resamples(plot, id)),
    samples,
    'no curve is resampled'
  );
  t.deepEqual(problems(plot), [], 'still no problem');
  t.end();
});

test('2277: a cell that sets the property keeps its own', t => {
  const { plot } = setUp({
    display: { 'line-opacity': 'a' },
    cells: [...cells, { id: 'own', value: 'y = x', display: { 'line-opacity': 0.25 } }],
  } as PlotSpec);
  t.equal(rendererOf(plot, 'own').opacity, 0.25, 'its own');
  plot.setValue('a', 0.75);
  t.equal(rendererOf(plot, 'own').opacity, 0.25, 'whatever the slider does');
  t.equal(rendererOf(plot, 'sin').opacity, 0.75, 'the others follow it');
  t.end();
});

test('2277: a plot-level color by height colors every explicit curve; a parametric one warns once', t => {
  const source = "colormap(normalize(y), 'viridis')";
  const { plot } = setUp({
    display: { 'line-color': source },
    cells: [
      { id: 'sin', value: 'y = sin(x)' },
      { id: 'cos', value: 'y = cos(x)' },
      { id: 'p1', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }' },
      { id: 'p2', value: '{ (t, t^2) : 0 <= t <= 1 }' },
    ],
  } as PlotSpec);
  t.ok(colorsPerSample(plot, 'sin'), 'sin is colored per sample');
  t.ok(colorsPerSample(plot, 'cos'), 'cos is colored per sample');
  const all = problems(plot);
  t.equal(all.length, 1, 'one problem for the two parametric curves');
  const [d] = all;
  t.equal(d?.severity, 'warning', 'a warning');
  t.deepEqual(d?.path, ['display', 'line-color'], 'at the plot-level property');
  t.equal(d?.cellId, undefined, 'of no one cell');
  t.match(d?.message ?? '', /`line-color` \(`colormap\(normalize\(y\), 'viridis'\)`\)/, 'names it');
  t.match(d?.message ?? '', /does not apply to 2 cells \(`p1`, `p2`\)/, 'and how many it missed');
  // As if written on the explicit curves and not on the parametric ones.
  const bare = setUp({
    cells: [
      { id: 'sin', value: 'y = sin(x)', display: { 'line-color': source } },
      { id: 'cos', value: 'y = cos(x)', display: { 'line-color': source } },
      { id: 'p1', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }' },
      { id: 'p2', value: '{ (t, t^2) : 0 <= t <= 1 }' },
    ],
  } as PlotSpec).plot;
  const layerOf = (p: Stub) =>
    p.dataLayers.get('p1') as unknown as { inherited: number[]; sampleColors: boolean };
  t.deepEqual(
    [...layerOf(plot).inherited],
    [...layerOf(bare).inherited],
    'the parametric curve takes the default color'
  );
  t.notOk(layerOf(plot).sampleColors, 'and is not colored per sample');
  t.end();
});

test('2277: a plot-level constant folds as before: nothing is written on a cell', t => {
  const { plot } = setUp({ display: { 'line-opacity': '1 / 4' }, cells } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problem');
  for (const id of LINES) t.equal(rendererOf(plot, id).opacity, 0.25, `${id}: 0.25`);
  const input = (plot as unknown as { programInput: { cells: { display?: unknown }[] } })
    .programInput;
  t.ok(
    input.cells.every(c => c.display === undefined),
    'the compiler is handed no display expression'
  );
  t.end();
});

test('2277: a display-only set moves between a folded and an inherited value', t => {
  const { plot } = setUp({ display: { 'line-opacity': 0.375 }, cells } as PlotSpec);
  t.equal(rendererOf(plot, 'sin').opacity, 0.375, 'a number');
  plot.set({ display: { 'line-opacity': 'a / 2' } });
  t.equal(rendererOf(plot, 'sin').opacity, 0.25, 'an expression of the slider');
  plot.setValue('a', 1);
  t.equal(rendererOf(plot, 'sin').opacity, 0.5, 'which follows it');
  plot.set({ display: {} });
  t.equal(rendererOf(plot, 'sin').opacity, 1, 'gone: the default');
  t.deepEqual(problems(plot), [], 'no problem along the way');
  t.end();
});

test('2277: snapshot() keeps the plot-level expression as written, and no cell gains it', t => {
  const { plot } = setUp({ display: { 'line-opacity': 'a' }, cells } as PlotSpec);
  plot.setValue('a', 0.75);
  const snap = plot.snapshot();
  t.deepEqual(snap.display, { 'line-opacity': 'a' }, 'the plot level as written');
  t.ok(
    (snap.cells ?? []).every(c => (c as { display?: unknown }).display === undefined),
    'no cell writes it'
  );
  t.end();
});

test('2277 (2074): a plot-level host value follows a resize and the clock, building nothing', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    display: { 'line-width': '@width / 100', 'line-color': 'oklch(0.7, 0.15, 30 * @time)' },
    cells: [{ id: 'c', value: 'y = sin(x)' }],
  } as PlotSpec);
  const p = plot as unknown as {
    view: { _plotRect: { x: number; y: number; width: number; height: number } };
    evaluator: unknown;
    runHostValues(ev: unknown, time: number): void;
    refreshDisplay(): void;
  };
  const frame = (width: number, time: number) => {
    p.view._plotRect = { x: 0, y: 0, width, height: 300 };
    p.runHostValues(p.evaluator, time);
    p.refreshDisplay();
  };
  const layer = () =>
    plot.dataLayers.get('c') as unknown as {
      renderer: { lineWidthCss: number };
      currentColor: number[];
    };
  frame(400, 1);
  frame(400, 2);
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  t.equal(layer().renderer.lineWidthCss, 4, 'width / 100 at 400 px');
  const color = [...layer().currentColor];
  frame(800, 3);
  t.equal(layer().renderer.lineWidthCss, 8, 'and at 800 px, after a resize');
  t.notDeepEqual([...layer().currentColor], color, 'the color turns with time');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline'
  );
  t.deepEqual(problems(plot), [], 'no problem');
  t.end();
});
