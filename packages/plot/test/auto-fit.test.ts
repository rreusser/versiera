/**
 * Ticket 2584: a plot with no written range opens on a view that shows
 * what it draws.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

type Range = readonly [number, number];
interface Opened {
  x: Range;
  y: Range;
  said: string[];
  scales: number;
}

function open(values: string[], view?: object): Opened {
  const plot = stubPlot(newLog());
  const cells = values.map(value => ({ value }));
  // The stub starts with a written range; an empty view takes it away.
  plot.set({ view: view ?? {}, cells } as unknown as PlotSpec);
  const { xRange, yRange } = plot.view.viewport;
  const rect = plot.view.plotRect;
  return {
    x: xRange,
    y: yRange,
    said: plot
      .diagnostics()
      .filter(d => d.severity !== 'info')
      .map(d => `${d.severity}: ${d.message}`),
    scales: rect.width / (xRange[1] - xRange[0]) / (rect.height / (yRange[1] - yRange[0])),
  };
}

/** Shows `[lo, hi]` with no more than `times` its width. */
const frames = (r: Range, lo: number, hi: number, times = 1.2) =>
  r[0] <= lo && r[1] >= hi && r[1] - r[0] <= times * (hi - lo);

test('2584: an aspect alone fits the data, and keeps the scales', t => {
  const o = open(['circle((2, 3), 1)'], { aspect: 1 });
  t.ok(frames(o.x, 1, 3, 3) && frames(o.y, 2, 4, 3), `x ${o.x}, y ${o.y}`);
  t.ok(frames(o.x, 1, 3) || frames(o.y, 2, 4), 'one side is tight');
  t.ok(Math.abs(o.scales - 1) < 1e-9, `equal scales: ${o.scales}`);
  const pinned = open(['circle((2, 3), 1)'], { aspect: 1, 'x-range': [0, 10] });
  t.deepEqual(pinned.x, [0, 10], 'with a range, that range');
  t.ok(Math.abs(pinned.y[0] + pinned.y[1]) < 1e-9, 'and the other about 0, as before');
  t.end();
});

test('2584: a bounded implicit curve is framed, an unbounded one keeps the default', t => {
  const circle = open(['x^2 + y^2 = 25']);
  t.ok(frames(circle.x, -4.99, 4.99) && frames(circle.y, -4.99, 4.99), `${circle.x}, ${circle.y}`);
  const far = open(['(x - 40)^2 + (y + 20)^2 = 9']);
  t.ok(frames(far.x, 37.02, 42.98) && frames(far.y, -22.98, -17.02), `${far.x}, ${far.y}`);
  for (const value of [
    'x * y = 1',
    'x^2 - y^2 = 1',
    'sin(x) = sin(y)',
    'sin(x * y) = 0.5',
    'x^2 + y^2 = -1',
  ]) {
    const o = open([value]);
    t.ok(o.x[0] === -1 && o.x[1] === 1, `${value}: the default, ${o.x}`);
  }
  const pinned = open(['x^2 + y^2 = 25'], { 'x-range': [0, 3] });
  t.deepEqual(pinned.x, [0, 3], 'a written range stays');
  t.ok(frames(pinned.y, -4.99, 4.99), `and the other shows what is in it: ${pinned.y}`);
  t.end();
});

test('2584: a slider step fits a bounded implicit curve again', t => {
  const plot = stubPlot(newLog());
  plot.set({
    view: {},
    cells: [
      { id: 'r', value: 'r := 5', slider: { min: 1, max: 50 } },
      { value: 'x^2 + y^2 = r^2' },
    ],
  } as unknown as PlotSpec);
  t.ok(frames(plot.view.viewport.xRange, -4.99, 4.99), `${plot.view.viewport.xRange}`);
  plot.setValue('r', 40);
  t.ok(frames(plot.view.viewport.xRange, -39.9, 39.9), `${plot.view.viewport.xRange}`);
  t.end();
});

test('2584: a pole with one sign on both sides is left out of the fit', t => {
  const view = { 'x-range': [-5, 5] };
  const even = open(['y = 1/x^2'], view);
  t.ok(even.y[1] > 4 && even.y[1] < 30, `1/x^2: ${even.y}`);
  const several = open(['y = 1/sin(x)^2'], view);
  t.ok(several.y[1] > 4 && several.y[1] < 30, `1/sin(x)^2: ${several.y}`);
  const peak = open(['y = 1/(x^2 + 0.01)'], view);
  t.ok(peak.y[1] >= 99, `a finite peak is shown: ${peak.y}`);
  const odd = open(['y = 1/x'], view);
  t.ok(odd.y[1] > 3 && odd.y[1] < 6, `1/x, as before: ${odd.y}`);
  t.end();
});

test('2584: a tiny circle is fitted both ways', t => {
  const o = open(['circle((2, 3), 1e-9)']);
  for (const [r, c] of [
    [o.x, 2],
    [o.y, 3],
  ] as const)
    t.ok(r[1] - r[0] < 3e-9 && r[0] < c && r[1] > c, `${r[1] - r[0]} wide about ${c}`);
  t.end();
});

test('2584: data too far apart for a view keep the default, and it says so', t => {
  const line = open(['y = 1e308 * x']);
  t.ok(line.y.every(Number.isFinite) && line.y[1] - line.y[0] < 10, `${line.y}`);
  t.equal(line.said.filter(s => /^warning: the view is not fitted/.test(s)).length, 1, 'once');
  t.match(line.said.join(), /along y; write `y-range`/, 'naming the axis');
  const points = open(['(1.7e308, 0)', '(-1.7e308, 1)']);
  t.deepEqual(points.x, [-1, 1]);
  t.match(points.said.join(), /along x; write `x-range`/);
  t.deepEqual(open(['y = sin(x)']).said, [], 'nothing is said of an ordinary plot');
  t.end();
});

test('2584: a curve beside a far point keeps its part of the window', t => {
  const o = open(['y = sin(x)', '(100, 50)']);
  t.ok(o.x[0] <= -1 && o.x[1] >= 100, `x ${o.x}`);
  t.ok(o.y[0] < 0 && o.y[1] >= 50, `y ${o.y}`);
  t.end();
});
