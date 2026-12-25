/**
 * Expression-valued display properties (ticket 0063, ADR D26): a
 * cell's `lineWidth: "2 * m"` follows slider `m` through the evaluator,
 * with no recompile and no new shader or pipeline; a constant folds; a
 * bad expression is a diagnostic at the property and the cell still
 * draws; a color name is a color. The plot-level `display` folds one of
 * constants at `set()` like the view's (ticket 0431), and writes one
 * that reads a name on every cell that sets none (D58 P11, ticket 2277).
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import type { Plot } from '../src/declarative/plot.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const slider = (value = 'm := 1'): Cell =>
  ({ id: 'm', value, slider: { min: -3, max: 5 } }) as Cell;

const curve = (display: Record<string, unknown>): Cell =>
  ({ id: 'curve', value: 'sin(x)', display }) as unknown as Cell;

/** The explicit-curve layer's current width and color. */
function lineOf(plot: Plot & Internals): { width: number; color: number[] } {
  const layer = plot.dataLayers.get('curve') as unknown as {
    renderer: { lineWidthCss: number };
    currentColor: number[];
  };
  return { width: layer.renderer.lineWidthCss, color: [...layer.currentColor] };
}

function setUp(spec: PlotSpec): { plot: Plot & Internals; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  return { plot, log };
}

test('display expressions — lineWidth follows a slider through setValue, with no recompile', t => {
  const { plot, log } = setUp({ cells: [slider(), curve({ 'line-width': '2 * m + 1' })] });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(lineOf(plot).width, 3, 'the slider default, 2·1 + 1');
  const layer = plot.dataLayers.get('curve');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 1; k <= 30; k++) {
    plot.setValue('m', k / 10);
    t.equal(lineOf(plot).width, 2 * (k / 10) + 1, `m = ${k / 10}`);
  }
  t.equal(log.shaders.length, shaders, '30 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('curve'), layer, 'the layer is kept');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('display expressions — a bare slider name is a display value', t => {
  const { plot } = setUp({ cells: [slider('m := 4'), curve({ 'line-width': 'm' })] });
  t.equal(lineOf(plot).width, 4);
  plot.setValue('m', 2.5);
  t.equal(lineOf(plot).width, 2.5, 'its own slot, with no uniform stage');
  t.end();
});

test('display expressions — over a plain constant, the property folds to a number', t => {
  const { plot } = setUp({
    cells: [{ id: 'k', value: 'k := 3' } as Cell, curve({ 'line-width': 'k / 2' })],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(lineOf(plot).width, 1.5);
  t.end();
});

test('display expressions — a parse error is at the property, with a range; the cell draws', t => {
  const { plot } = setUp({
    cells: [slider(), curve({ 'line-width': '2 * * 3', 'line-color': 'red' })],
  });
  const [d, ...rest] = problems(plot);
  t.deepEqual(rest, [], 'one problem');
  t.equal(d?.severity, 'error');
  t.equal(d?.phase, 'parse');
  t.equal(d?.cellId, 'curve', 'the owning cell');
  t.deepEqual(d?.path, ['cells', 1, 'display', 'line-width'], 'at the property');
  t.ok(Array.isArray(d?.range), 'with a range into the property text');
  t.ok(plot.dataLayers.has('curve'), 'the curve still draws');
  t.equal(lineOf(plot).width, 2, 'with the default width');
  t.end();
});

test('display expressions — other problems are at the property too', t => {
  const cases: [string, RegExp][] = [
    ['q + 1', /`q` is not defined/],
    // `1 + x` and `1 + y` vary along the curve (tickets 0065, 0562).
    ['1 + 2i', /is never real \(its imaginary part is always 2\)/],
    ['w := 2', /not a definition/],
  ];
  for (const [source, message] of cases) {
    const { plot } = setUp({ cells: [slider(), curve({ 'line-width': source })] });
    const all = problems(plot);
    t.equal(all.length, 1, `${source}: one problem`);
    t.match(all[0]?.message ?? '', message, `${source}: ${all[0]?.message}`);
    t.deepEqual(all[0]?.path, ['cells', 1, 'display', 'line-width'], `${source}: at the property`);
    t.ok(plot.dataLayers.has('curve'), `${source}: the curve still draws`);
  }
  t.end();
});

test('display expressions — color "red" is a color, not an identifier', t => {
  const { plot } = setUp({ cells: [curve({ 'line-color': 'red', 'line-width': '3' })] });
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(lineOf(plot), { width: 3, color: [1, 0, 0, 1] });
  t.end();
});

test('display expressions — a value the property does not accept is a warning while it lasts', t => {
  const { plot } = setUp({ cells: [slider(), curve({ 'line-width': 'm - 2' })] });
  let [d] = problems(plot);
  t.equal(d?.severity, 'warning', 'm - 2 = -1 is below 0');
  t.match(d?.message ?? '', /at least 0, got -1, from `m - 2`/);
  t.deepEqual(d?.path, ['cells', 1, 'display', 'line-width']);
  t.equal(lineOf(plot).width, 2, 'the default is drawn instead');
  plot.setValue('m', 4);
  t.deepEqual(problems(plot), [], 'gone once the value is good');
  t.equal(lineOf(plot).width, 2);
  plot.setValue('m', 4.5);
  t.equal(lineOf(plot).width, 2.5, 'and the value applies');
  plot.setValue('m', 0);
  [d] = problems(plot);
  t.match(d?.message ?? '', /got -2/, 'back when it goes bad again');
  t.end();
});

// ---- the plot-level display (ticket 0431; D58 P11, ticket 2277) ----

const widthOf = (plot: Plot & Internals, id: string): number =>
  (plot.dataLayers.get(id) as unknown as { renderer: { lineWidthCss: number } }).renderer
    .lineWidthCss;

const curves = (): Cell[] => [
  slider(),
  { id: 'a', value: 'sin(x)' } as Cell,
  { id: 'b', value: 'cos(x)' } as Cell,
  { id: 'own', value: 'x / 2', display: { 'line-width': 7 } } as unknown as Cell,
];

test('display expressions — a closed plot-level expression folds and every inheriting curve takes it', t => {
  const { plot, log } = setUp({ cells: curves(), display: { 'line-width': '1 + 2' } });
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(
    ['a', 'b', 'own'].map(id => widthOf(plot, id)),
    [3, 3, 7],
    'inherited by a and b; own keeps its own'
  );
  const { plot: pi } = setUp({ cells: curves(), display: { 'line-width': 'pi / 2' } });
  t.equal(widthOf(pi, 'a'), Math.PI / 2, 'a constant reads as in a cell');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('m', 2);
  t.equal(widthOf(plot, 'a'), 3, 'a slider step leaves it alone');
  t.equal(log.shaders.length, shaders, 'and builds no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('display expressions — a plot-level value that reads a name is written on every cell (D58 P11)', t => {
  const { plot, log } = setUp({ cells: curves(), display: { 'line-width': '0.5 + m / 2' } });
  t.deepEqual(problems(plot), [], 'no problem');
  t.deepEqual(
    ['a', 'b', 'own'].map(id => widthOf(plot, id)),
    [1, 1, 7],
    'a and b follow the slider; own keeps its own'
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('m', 3);
  t.deepEqual(
    ['a', 'b', 'own'].map(id => widthOf(plot, id)),
    [2, 2, 7],
    'a slider step moves every inheriting curve'
  );
  t.equal(log.shaders.length, shaders, 'and builds no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.deepEqual(
    plot.snapshot().display,
    { 'line-width': '0.5 + m / 2' },
    'snapshot() keeps the expression as written'
  );
  t.deepEqual(
    plot.snapshot().cells?.map(c => (c as { display?: unknown }).display),
    [undefined, undefined, undefined, { 'line-width': 7 }],
    'and writes it on no cell'
  );
  t.end();
});

test('display expressions — a plot-level value a cell cannot read is one warning for the plot', t => {
  const { plot } = setUp({
    cells: [
      ...curves(),
      { id: 'k1', value: 'k := 2', display: {} } as unknown as Cell,
      { id: 'pts', value: 'line([ (k, 0) : k in 0..3 ])' } as unknown as Cell,
      { id: 'pts2', value: 'line([ (k, 1) : k in 0..3 ])' } as unknown as Cell,
    ],
    display: { 'line-width': 'q' },
  });
  const all = problems(plot);
  t.equal(all.length, 1, 'one problem, not one per cell');
  const [d] = all;
  t.equal(d?.severity, 'warning', 'a warning');
  t.deepEqual(d?.path, ['display', 'line-width'], 'at the property');
  t.equal(d?.cellId, undefined, 'no cell');
  t.match(d?.message ?? '', /`line-width` \(`q`\) does not apply to \d+ cells/, d?.message);
  t.deepEqual(
    ['a', 'b', 'own'].map(id => widthOf(plot, id)),
    [2, 2, 7],
    'every curve draws, with the default where it inherits'
  );
  t.end();
});

test('display expressions — a plot-level parse error or bad value is a diagnostic; the default applies', t => {
  for (const [source, pattern] of [
    ['1 +', /is not a valid expression/],
    ['1 - 3', /at least 0, got -2, from `1 - 3`/],
  ] as const) {
    const { plot } = setUp({ cells: curves(), display: { 'line-width': source } });
    const all = problems(plot);
    t.equal(all.length, 1, `${source}: one problem`);
    t.deepEqual(all[0]?.path, ['display', 'line-width'], `${source}: at the property`);
    t.match(all[0]?.message ?? '', pattern, `${source}: ${all[0]?.message}`);
    t.equal(widthOf(plot, 'a'), 2, `${source}: the default is drawn`);
  }
  t.end();
});

test('display expressions — a display-only set folds a new plot-level expression', t => {
  const { plot } = setUp({ cells: curves(), display: { 'line-width': '1 + 2' } });
  plot.set({ display: { 'line-width': '2 * 2' } });
  t.equal(widthOf(plot, 'a'), 4, 'the new value');
  plot.set({ display: { 'line-width': 'm' } });
  t.equal(widthOf(plot, 'a'), 1, 'one that reads a slider follows it (D58 P11)');
  t.deepEqual(problems(plot), [], 'with no problem');
  plot.set({ display: { 'line-width': '2 * m' } });
  t.equal(widthOf(plot, 'a'), 2, 'another expression replaces it');
  plot.set({ display: { 'line-width': 5 } });
  t.equal(widthOf(plot, 'a'), 5, 'a plain number');
  t.deepEqual(problems(plot), [], 'the problem is gone');
  t.end();
});
