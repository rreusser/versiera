/**
 * Ticket 0671: the `dash` display property. Its values and the pattern
 * the shaders read, the arc lengths along a line on screen, and that a
 * dash, a change of pattern and a slider drag on a dashed drawing build no
 * shader module or pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { View } from '../src/render/view.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import { LineRenderer, screenArcLengths } from '../src/render/webgpu/data-lines.js';
import { dashUniforms } from '../src/render/webgpu/dash.js';
import { dashLengths, dashProblem } from '../src/declarative/dash.js';
import { DISPLAY_PROPERTIES, checkDisplay } from '../src/declarative/display.js';
import { drawAll, newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

test('0671: dash values', t => {
  for (const ok of ['solid', 'dashed', 'dotted', [6, 4], [5], [8, 3, 1, 3], [0, 4]]) {
    t.equal(dashProblem(ok), null, `${JSON.stringify(ok)} is a dash`);
  }
  for (const bad of ['dashdot', [], [-1, 2], [0, 0], [1, 2, 3, 4, 5, 6, 7, 8, 9], [1, NaN], 4]) {
    t.notEqual(dashProblem(bad), null, `${JSON.stringify(bad)} is not`);
  }
  t.deepEqual(dashLengths('solid', 2), [], 'solid: no pattern');
  t.deepEqual(dashLengths(undefined, 2), [], 'unset: solid');
  t.deepEqual(dashLengths('dashed', 2), [8, 6], 'dashed scales with the width');
  t.deepEqual(dashLengths('dotted', 3), [3, 6], 'dotted: dots of the width');
  t.deepEqual(dashLengths('dotted', 0.5), [1, 2], 'a hairline’s keywords are at least 1 px');
  t.deepEqual(dashLengths([6, 4], 10), [6, 4], 'a list is CSS pixels, whatever the width');
  t.deepEqual(dashLengths([5], 1), [5, 5], 'an odd list repeats');

  const { display, problems: found } = checkDisplay(
    { 'line-dash': [6, 4], 'line-width': 2, 'line-color': 'red' },
    'cell'
  );
  t.deepEqual(found, [], 'a list passes the schema');
  t.deepEqual(display?.['line-dash'], [6, 4]);
  const bad = checkDisplay({ 'line-dash': 'dash-dot' }, 'cell').problems;
  t.equal(bad.length, 1, 'an unknown keyword is a problem');
  t.match(bad[0].message, /"solid", "dashed", "dotted"/, 'that names the keywords');
  t.end();
});

test('0671: the pattern the shader reads', t => {
  // [6, 4] at width 2, dpr 2: the dash's round ends (1 px each) lie inside its 6 px.
  const a = dashUniforms([6, 4], 2, 2);
  t.equal(a.period, 20, 'period in device px');
  t.equal(a.count, 1);
  t.deepEqual([...a.intervals.slice(0, 2)], [2, 10], 'center segment 1..5 CSS px');
  // A dash no longer than the width is a dot at its middle.
  const dots = dashUniforms([2, 6], 4, 1);
  t.deepEqual([...dots.intervals.slice(0, 2)], [1, 1], 'a dot');
  const two = dashUniforms([8, 3, 1, 3], 1, 1);
  t.equal(two.count, 2, 'two dashes');
  t.deepEqual([...two.intervals.slice(0, 4)], [0.5, 7.5, 11.5, 11.5], 'positions in the period');
  t.equal(dashUniforms([], 2, 1).period, 0, 'solid: period 0');
  t.end();
});

test('0671: arc lengths on screen restart at a break and ignore a short pan', t => {
  // Clip = 2 × input; a 4 × 2 canvas: 4 device px per unit in x, 2 in y.
  const m = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0.3, -0.7, 0, 1];
  const pts = [0, 0, 1, 0, 1, 1, NaN, NaN, 0, 0, 0, 1];
  const arcs = screenArcLengths(pts, m, 4, 2);
  // Each point's length into it and out of it: the same where the line stays near the view.
  t.deepEqual(
    [...arcs],
    [0, 0, 4, 4, 6, 6, 0, 0, 0, 0, 2, 2],
    'anisotropic, and restarts after the sentinel'
  );
  const moved = [...m];
  moved[12] = -0.7;
  t.deepEqual([...screenArcLengths(pts, moved, 4, 2)], [...arcs], 'a pan moves no length');
  t.end();
});

test('1013: only the length near the view counts', t => {
  // Identity matrix, a 100 × 100 canvas: 50 px per clip unit.
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // In from far below, across the view, out far above (a polynomial's branches).
  const pts = [-1, -1e7, -1, 0, 1, 0, 1, 1e7];
  const arcs = screenArcLengths(pts, m, 100, 100);
  // Clip square [-3, 3]: 3 units up to the axis, 2 across, 3 out. Into
  // each point: 150, 250; out of each: 150, 250, 400 carried on.
  const into = [...arcs].filter((_, i) => i % 2 === 0);
  const outOf = [...arcs].filter((_, i) => i % 2 === 1);
  t.deepEqual(into.slice(1, 3), [150, 250], 'excursions count only up to a viewport out');
  t.deepEqual(outOf.slice(1), [150, 250, 400], 'and only that is carried on');
  const outside = screenArcLengths([5, 5, 50, 5], m, 100, 100);
  t.deepEqual([...outside], [0, 0, 0, 0], 'a segment wholly outside adds nothing');
  t.end();
});

test('2145: a segment that leaves the view runs one pixel of length per pixel', t => {
  // Identity matrix, a 100 × 100 canvas: 50 px per clip unit.
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // Up from the middle of the view to y = 10⁴ (a pole's last sample), and
  // back in from y = 10⁴ to (0.5, 0).
  const pts = [0, 0, 0, 1e4, 0.5, 0];
  const arcs = screenArcLengths(pts, m, 100, 100);
  const along = (a: number, b: number, f: number) => a + f * (b - a);
  // Out of point 0 to into point 1: the shader's interpolation at the
  // view's top edge (y = 1, a fraction 1e-4 along) is 50 px.
  t.equal(arcs[1], 0, 'it starts at 0');
  t.ok(Math.abs(along(arcs[1], arcs[2], 1e-4) - 50) < 1e-2, '50 px up to the view’s edge');
  // Point 1 is far out: its length out of it starts the segment back in,
  // which reaches the region at y = 3 with the 150 px counted so far.
  const back = Math.hypot(25, 5e5);
  const enter = (1e4 - 3) / 1e4;
  t.ok(Math.abs(along(arcs[3], arcs[4], enter) - 150) < 0.5, 'the way back continues the count');
  t.ok(Math.abs(arcs[4] - arcs[3] - back) < 64, 'at its own length');
  t.ok(Math.abs(arcs[4] - 300) < 1e-3, 'into point 2: 150 up and 150 back down');
  // A segment with both ends far out and longer than an f32 can dash keeps
  // its length inside the region.
  const across = screenArcLengths([-1e6, 0, 1e6, 0], m, 100, 100);
  t.deepEqual([...across], [0, 0, 300, 300], 'a far segment across the view: its length inside');
  t.end();
});

type Stub = Plot & Internals;

function setUp(spec: PlotSpec): { plot: Stub; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  return { plot, log };
}

const rendererOf = (plot: Stub, id: string): LineRenderer =>
  (plot.dataLayers.get(id) as unknown as { renderer: LineRenderer }).renderer;

const spec = (dash: unknown): PlotSpec =>
  ({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 2 } },
      { id: 'curve', value: 'y = a * sin(x)', display: { 'line-dash': dash } },
      { id: 'ring', value: 'x^2 + y^2 = a', display: { 'line-dash': dash } },
      {
        id: 'path',
        value: '{ (cos(t), a * sin(t)) : 0 <= t <= pi }',
        display: { 'line-dash': dash },
      },
      {
        id: 'poly',
        value: 'polygon([(0, 0), (a, 0), (0, 1)])',
        display: { 'polygon-line-dash': dash },
      },
      { id: 'disc', value: 'circle((0, 0), a)', display: { 'circle-line-dash': dash } },
      { id: 'arr', value: 'segment((0, 0), (a, 1))', display: { 'line-dash': dash } },
    ],
  }) as PlotSpec;

const built = (log: GpuLog) => ({ shaders: log.shaders.length, pipelines: log.pipelines });

test('0671: dashing, a new pattern and a slider drag build nothing', t => {
  const { plot, log } = setUp(spec('solid'));
  t.deepEqual(problems(plot), []);
  drawAll(plot, log);
  const before = built(log);
  for (const id of ['curve', 'ring', 'path']) t.notOk(rendererOf(plot, id).dashed, `${id} solid`);

  plot.set(spec('dashed'));
  t.deepEqual(problems(plot), []);
  for (const id of ['curve', 'ring', 'path']) t.ok(rendererOf(plot, id).dashed, `${id} dashed`);
  for (const id of ['poly', 'disc', 'arr']) {
    t.ok((plot.dataLayers.get(id) as ShapesLayer).shapes.dashed, `${id} dashed`);
  }
  drawAll(plot, log);
  plot.set(spec([6, 4]));
  drawAll(plot, log);
  for (const v of [0.5, 1.5, 2]) {
    plot.setValue('a', v);
    drawAll(plot, log);
  }
  plot.set(spec('solid'));
  drawAll(plot, log);
  t.deepEqual(built(log), before, 'no shader module or pipeline');
  t.notOk(rendererOf(plot, 'curve').dashed, 'solid again');
  t.end();
});

test('0671: a dashed line sums its arc lengths when the zoom changes, not on a pan', t => {
  const { plot, log } = setUp({
    cells: [
      { id: 'p', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }', display: { 'line-dash': 'dotted' } },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  const arcWrites = () => log.writes.filter(([label]) => label === 'line-arcs').length;
  drawAll(plot, log);
  const first = arcWrites();
  t.equal(first, 1, 'summed at the first draw');
  drawAll(plot, log);
  t.equal(arcWrites(), first, 'not again for the same view');
  const view = (plot as unknown as { view: View }).view;
  view.apply({ xRange: [-0.5, 1.5] });
  drawAll(plot, log);
  t.equal(arcWrites(), first, 'a pan moves no length');
  view.apply({ xRange: [-3, 3] });
  drawAll(plot, log);
  t.equal(arcWrites(), first + 1, 'a zoom sums again');
  // Per vertex each point writes its arc length into it and out of it
  // (ticket 2145), its dash scale (ticket 2266) and a float of padding.
  const written = log.writes.filter(([label]) => label === 'line-arcs').at(-1)![1];
  const last = written.filter((_, i) => i % 4 === 1);
  t.ok(
    written.every((v, i) => i % 4 !== 2 || v === 1),
    "each point has the line's dash scale, 1"
  );
  t.equal(last[0], 0, 'the piece starts at 0');
  t.ok(
    last.every((v, i) => i === 0 || v >= last[i - 1]),
    'and grows along the line'
  );
  t.end();
});

test('0671: every line-drawn drawing declares dash', t => {
  const kinds = DISPLAY_PROPERTIES.filter(d => d.properties.some(p => p.name.endsWith('line-dash')))
    .map(d => d.kind)
    .sort();
  t.deepEqual(kinds, [
    'circle',
    'conditionRegion',
    'explicit2D',
    'implicit2D',
    'parametric2D',
    'polygon',
    'polyline',
    'region',
    'segment',
  ]);
  t.end();
});
