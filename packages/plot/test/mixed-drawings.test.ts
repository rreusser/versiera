/**
 * Ticket 1374: a list of drawings of several kinds draws each kind with
 * its own renderer, from its own stage, in one layer for the cell
 * (`CompositeLayer`). The cell's display reaches every part, each taking
 * the properties its kind declares.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import type { PointDrags } from '../src/declarative/point-drags.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import { CompositeLayer } from '../src/declarative/composite-layer.js';
import { newLog, stubPlot, type Internals } from './gpu-stub.js';

const SOURCE =
  "[ circle((0, 0), 1), segment((0, 0), (1, 1)), text('r', (0.5, 0.5)), circle((2, 0), 0.5) ]";

function setUp(display?: Record<string, unknown>) {
  const plot = stubPlot(newLog()) as Plot & Internals;
  plot.set({
    cells: [
      { id: 'k', value: 'k := 1', slider: { min: 0, max: 2 } },
      {
        id: 'c',
        value: SOURCE.replace('circle((2, 0), 0.5)', 'circle((2, 0), k)'),
        ...(display ? { display } : {}),
      },
    ],
  } as never);
  return plot;
}

const composite = (plot: Plot & Internals) => plot.dataLayers.get('c') as unknown as CompositeLayer;

test('1374: a list of circles, a segment and a text draws all three kinds', t => {
  const plot = setUp();
  const errors = plot.diagnostics().filter(d => d.severity === 'error' || d.severity === 'warning');
  t.deepEqual(errors, [], 'no problem');
  const layer = composite(plot);
  t.ok(layer instanceof CompositeLayer, 'one layer for the cell, in parts');
  t.deepEqual(
    layer.parts.map(p => p.drawing.kind),
    ['circle', 'segment', 'text'],
    'one part per kind, in order of first appearance'
  );
  const circles = layer.parts[0].layer as unknown as ShapesLayer;
  t.equal(circles.lastDrawings?.count, 2, 'the circle part draws both circles');
  t.match(
    plot.describe('c')?.reason ?? '',
    /circles, segments and texts/,
    'describe names the kinds'
  );
  t.end();
});

test('1374: a slider moves a part without a new layer', t => {
  const plot = setUp();
  const before = composite(plot);
  const circles = before.parts[0].layer as unknown as ShapesLayer;
  const radius = () => Array.from(circles.lastDrawings!.values).at(-1);
  t.equal(radius(), 1, 'k is 1');
  plot.setValue('k', 2);
  t.equal(composite(plot), before, 'the same layer');
  t.equal(radius(), 2, 'the circle took k');
  t.end();
});

test('1374: the display reaches each part as its kind declares it', t => {
  const plot = setUp({
    'circle-line-color': '#ff0000',
    'line-color': '#00ff00',
    'text-color': '#0000ff',
    'circle-fill-opacity': 0.5,
  });
  const notes = plot
    .diagnostics()
    .filter(d => d.cellId === 'c' && d.path?.[2] === 'display')
    .map(d => `${d.severity}: ${d.message}`);
  t.deepEqual(notes, [], 'no display note: each property applies to some part');
  const displays = composite(plot).parts.map(
    p => (p.layer as unknown as { display: Record<string, unknown> }).display
  );
  t.equal(displays[0]['circle-line-color'], '#ff0000', "the circles take the circle's color");
  t.equal(displays[0]['circle-fill-opacity'], 0.5, 'and its fill');
  t.equal(displays[1]['line-color'], '#00ff00', "the segment takes a line's");
  t.equal(displays[2]['text-color'], '#0000ff', "the text takes a text's");
  t.equal(displays[1]['circle-fill-opacity'], undefined, 'the fill is not the segment’s');

  const bad = setUp({ 'point-color': '#ff0000' })
    .diagnostics()
    .filter(d => d.cellId === 'c' && d.path?.[3] === 'point-color');
  t.equal(bad.length, 1, 'a property no part declares is said once');
  t.end();
});

test('1374: the circles and the segment take the cell’s one color', t => {
  const plot = setUp();
  const displays = composite(plot).parts.map(
    p => (p.layer as unknown as { display: Record<string, unknown> }).display
  );
  t.ok(displays[0]['circle-line-color'] !== undefined, 'a color');
  t.equal(displays[1]['line-color'], displays[0]['circle-line-color'], 'the same for both kinds');
  t.end();
});

/** A plot of one cell `c`, with a slider `k`. */
function drawn(value: string, display?: Record<string, unknown>) {
  const plot = stubPlot(newLog()) as Plot & Internals;
  plot.set({
    cells: [
      { id: 'k', value: 'k := 1', slider: { min: 0, max: 2 } },
      { id: 'c', value, ...(display ? { display } : {}) },
    ],
  } as never);
  return plot;
}

test('2785: points, curves and regions beside a drawing are a part each', t => {
  const cases: [string, string[], RegExp][] = [
    ['[(0, 0), circle((0, 0), 1)]', ['points', 'circle'], /points and circles/],
    ["[(1, 1), text('peak', (1, 1))]", ['points', 'text'], /points and texts/],
    [
      '[circle((0, 0), 1), { (t, t) : 0 <= t <= 1 }, { (t, k*t) : 0 <= t <= k }]',
      ['circle', 'parametric2D'],
      /3 drawings \(circles and curves\)/,
    ],
    [
      '[{ (u, v) : 0 <= u <= 1, 0 <= v <= 1 }, circle((0, 0), 1)]',
      ['region', 'circle'],
      /regions and circles/,
    ],
    [
      "join([(j, 0) : j in 1..5], [text('a', (j, 0)) : j in 1..5])",
      ['points', 'text'],
      /10 drawings/,
    ],
    [
      "[[(0, 0), text('a', (0, 0))], [(1, 0), text('b', (1, 0))]]",
      ['points', 'text'],
      /4 drawings/,
    ],
  ];
  for (const [value, kinds, reason] of cases) {
    const plot = drawn(value);
    const bad = plot
      .diagnostics()
      .filter(d => d.severity === 'error' || d.severity === 'warning')
      .map(d => d.message);
    t.deepEqual(bad, [], `${value}: no problem`);
    const layer = composite(plot);
    t.ok(layer instanceof CompositeLayer, 'one layer, in parts');
    t.deepEqual(
      layer.parts?.map(p => p.drawing.kind),
      kinds,
      'one part per kind, in order of first appearance'
    );
    t.match(plot.describe('c')?.reason ?? '', reason, 'described');
  }
  t.end();
});

test("2785: each part takes its kind's display, and no other", t => {
  const plot = drawn('[(0, 0), circle((0, 0), 1), { (t, t) : 0 <= t <= 1 }]', {
    'point-color': '#ff0000',
    'point-size': '10*k',
    'circle-line-color': '#00ff00',
    // A curve's, which its layer uploads: the collections sheet pins it.
    'line-color': '#0000ff',
  });
  const notes = plot
    .diagnostics()
    .filter(d => d.cellId === 'c' && d.path?.[2] === 'display')
    .map(d => `${d.severity}: ${d.message}`);
  t.deepEqual(notes, [], 'no display note');
  const [points, circles] = composite(plot).parts.map(
    p => (p.layer as unknown as { display: Record<string, unknown> }).display
  );
  t.equal(points['point-color'], '#ff0000', 'the point');
  t.equal(points['point-size'], 10, 'an expression too');
  t.equal(circles['circle-line-color'], '#00ff00', 'the circle');
  plot.setValue('k', 2);
  const size = () =>
    (composite(plot).parts[0].layer as unknown as { display: Record<string, unknown> }).display[
      'point-size'
    ];
  t.equal(size(), 20, 'and follows its slider');
  t.end();
});

test('2785: a point beside its label drags as a lone one does', t => {
  const plot = stubPlot(newLog()) as Plot & Internals;
  plot.set({
    cells: [
      { id: 'P', value: 'P := (1, 2)', editable: true },
      { id: 'c', value: "[text('P', P), P]", display: { 'point-drags': ['P'] } },
    ],
  } as never);
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.severity === 'error' || d.severity === 'warning')
      .map(d => d.message),
    [],
    'no problem'
  );
  const internals = plot as unknown as {
    drags: PointDrags;
  };
  t.deepEqual(
    internals.drags.handles().map(h => h.index),
    [0],
    'a handle'
  );
  plot.setValue('P', [2, 3]);
  const points = composite(plot).parts[1].layer as unknown as { lastSet: { xs: Float64Array } };
  t.equal(points.lastSet.xs[0], 2, 'the point follows');
  const unknown = stubPlot(newLog()) as Plot & Internals;
  unknown.set({
    cells: [{ id: 'c', value: "[text('P', (1, 2)), (1, 2)]", display: { 'point-drags': ['Q'] } }],
  } as never);
  t.ok(
    unknown.diagnostics().some(d => d.path?.[3] === 'point-drags' && d.severity === 'error'),
    'a name that is no editable value is reported'
  );
  t.end();
});

/** The problems of the cell `c`'s display. */
function displayProblems(plot: Plot & Internals): string[] {
  return plot
    .diagnostics()
    .filter(d => d.cellId === 'c' && d.path?.[2] === 'display')
    .map(d => `${d.severity}: ${d.message}`);
}

const TEXT = "text('r', (0.5, 0.5))";
const MIXED = `[circle((0, 0), 1), ${TEXT}]`;

test("2818: a problem of any part's display is reported, as on a cell of that part alone", t => {
  const values = ['foo(q)', 'rgb(sqrt(k - 2), 0, 0)'].map(v => ({ 'text-color': v }));
  const sizes = ['k - 2', 'sqrt(k - 2)', 'q'].map(v => ({ 'text-size': v }));
  for (const display of [...values, ...sizes, { 'text-opacity': 'sqrt(k - 2)' }]) {
    const alone = displayProblems(drawn(TEXT, display));
    t.ok(alone.length > 0, `${JSON.stringify(display)}: a problem alone`);
    t.deepEqual(displayProblems(drawn(MIXED, display)), alone, 'the same beside a circle');
  }
  t.end();
});

test("2818: a slider that makes a later part's value bad warns, and back clears it", t => {
  const plot = drawn(MIXED, { 'text-size': '10*(k - 1)' });
  t.deepEqual(displayProblems(plot), [], 'good at first');
  plot.setValue('k', 0);
  t.equal(displayProblems(plot).length, 1, 'a warning');
  plot.setValue('k', 2);
  t.deepEqual(displayProblems(plot), [], 'cleared');
  t.end();
});

test('2818: an undefined width leaves out the parts that read it, not the cell', t => {
  const plot = drawn(MIXED, { 'circle-line-width': 'sqrt(k - 1)' });
  const kinds = () => {
    const layer = composite(plot);
    const shown = layer.drawn();
    return layer.parts.filter(p => shown.includes(p.layer)).map(p => p.drawing.kind);
  };
  t.deepEqual(kinds(), ['circle', 'text'], 'both at first');
  plot.setValue('k', 0);
  t.deepEqual(kinds(), ['text'], 'the text stays');
  t.match(displayProblems(plot)[0], /the circle is not drawn$/, 'as the warning says');
  plot.set({ cells: [{ id: 'c', value: MIXED }] } as never);
  t.deepEqual(kinds(), ['circle', 'text'], 'and the circle is back without the expression');
  t.end();
});

test('2818: a property no part declares names every part', t => {
  const [said, ...rest] = displayProblems(drawn(MIXED, { 'point-size': 'k' }));
  t.match(said, /^info: `point-size` does not apply to a circle or a text, only to a point;/);
  t.deepEqual(rest, [], 'once');
  t.end();
});
