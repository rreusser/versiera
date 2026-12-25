/**
 * Ticket 2315 (D59 P4): the readout. What the label says, where it goes,
 * and for which drawing `display.readout` holds. GPU-free, on the stub
 * device of gpu-stub.ts; a test sheet draws one.
 */

import './renderers.js';
import test from 'tape';
import type { PickHit } from '../src/declarative/pick.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { PointerReadout } from '../src/declarative/pointer-readout.js';
import type { Readout } from '../src/declarative/readout-layer.js';
import {
  formatCoordinate,
  formatValue,
  placeLabel,
  readoutLines,
  type ReadoutContext,
} from '../src/declarative/readout.js';
import { newLog, settle, stubPlot } from './gpu-stub.js';

const hit = (h: Partial<PickHit>): PickHit => ({
  cellId: 'c',
  member: 0,
  kind: 'drawing',
  point: [1.234567, -0.5],
  ...h,
});
const context = (c: Partial<ReadoutContext> = {}): ReadoutContext => ({
  collection: false,
  unitsPerPixel: [0.01, 0.01],
  ...c,
});

test('2315: numbers', t => {
  const value: [number, string][] = [
    [0, '0'],
    [Math.PI, '3.142'],
    [-0.5, '−0.5'],
    [12345.678, '12346'],
    [2.5e9, '2.5e9'],
    [0.00012, '0.00012'],
    [-1.5e-7, '−1.5e−7'],
    [NaN, 'undefined'],
    [100, '100'],
  ];
  for (const [v, want] of value) t.equal(formatValue(v), want, String(v));
  const coordinate: [number, number, string][] = [
    [1.234567, 0.01, '1.23'],
    [1.2, 0.01, '1.2'],
    [-0.001, 0.01, '0'],
    [1234.5, 10, '1235'],
    [100, 1, '100'],
    [1e-9, 1e-11, '1e−9'],
  ];
  for (const [v, unit, want] of coordinate) t.equal(formatCoordinate(v, unit), want, `${v}`);
  t.end();
});

test('2315: the lines', t => {
  t.deepEqual(readoutLines(hit({}), context()), ['(1.23, −0.5)'], 'a point');
  t.deepEqual(
    readoutLines(hit({ parameter: 1.234567 }), context()),
    ['(1.23, −0.5)'],
    'a graph: its parameter is a coordinate'
  );
  t.deepEqual(
    readoutLines(hit({ parameter: 2.5, member: 3 }), context({ parameter: 't', collection: true })),
    ['(1.23, −0.5)', 't = 2.5', 'index 3'],
    'a parametric curve of a family'
  );
  t.deepEqual(readoutLines(hit({ value: 0.25 }), context()), ['0.25'], 'a scalar field');
  t.deepEqual(
    readoutLines(hit({ value: [3, -4], modulus: 5, argument: -0.9273 }), context()),
    ['3 − 4i', 'modulus 5, argument −0.9273'],
    'a complex field'
  );
  t.deepEqual(
    readoutLines(hit({ value: [NaN, 0], modulus: NaN, argument: NaN }), context()),
    ['undefined'],
    'where a field is not defined'
  );
  t.end();
});

test('2315: the label stays inside the canvas', t => {
  t.deepEqual(placeLabel([100, 100], [50, 20], [400, 300]), [112, 68], 'above, to the right');
  t.deepEqual(placeLabel([390, 100], [50, 20], [400, 300]), [328, 68], 'to the left at the edge');
  t.deepEqual(placeLabel([100, 5], [50, 20], [400, 300]), [112, 17], 'below at the top');
  t.deepEqual(placeLabel([30, 5], [500, 20], [400, 300]), [0, 17], 'a wide one starts at 0');
  t.end();
});

interface Internals {
  readoutOn(cellId: string, member?: number): boolean;
  readout: PointerReadout;
}

const spec = (s: unknown) => s as PlotSpec;
const problems = (plot: ReturnType<typeof stubPlot>) =>
  plot
    .diagnostics()
    .filter(d => d.severity !== 'info')
    .map(d => `${d.severity} ${d.code ?? ''} ${d.path?.join('/')}: ${d.message}`);

test('2315: `readout` holds for a cell, the plot, the selected member, or a condition', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const on = (id: string, member?: number) => (plot as unknown as Internals).readoutOn(id, member);
  plot.set(
    spec({
      display: { readout: 'selected' },
      cells: [
        { id: 'n', value: 'n := 1', slider: { min: 0, max: 5 } },
        { id: 'wave', value: 'y = sin(x)' },
        { id: 'dots', value: '[(0, 0), (1, 1)]' },
        { id: 'always', value: 'y = cos(x)', display: { readout: true } },
        { id: 'never', value: 'y = 2', display: { readout: false } },
        { id: 'some', value: 'y = 3', display: { readout: 'n > 3' } },
      ],
    })
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(
    ['wave', 'dots', 'always', 'never', 'some'].map(id => on(id)),
    [false, false, true, false, false]
  );
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('dots', 1);
  t.deepEqual(
    [on('wave', 0), on('dots'), on('dots', 0), on('dots', 1)],
    [false, true, false, true]
  );
  t.deepEqual(problems(plot), [], 'a collection is read per member, with no warning');
  plot.select('wave');
  t.deepEqual([on('wave', 0), on('dots', 1)], [true, false]);
  plot.setValue('n', 4);
  t.ok(on('some', 0), 'a condition follows its slider');
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, before, 'none is built');
  t.end();
});

test('2315: no `readout`, no pick; with one, the label is the hit’s', async t => {
  const plot = stubPlot(newLog());
  const inner = plot as unknown as Internals;
  const shown = () => (inner.readout.layer as unknown as { shown: Readout | null } | null)?.shown;
  let picks = 0;
  const found = hit({ cellId: 'wave', point: [0.5, 0.25] });
  (plot as unknown as { pick: unknown }).pick = () => {
    picks++;
    return Promise.resolve(found);
  };
  plot.set(spec({ cells: [{ id: 'wave', value: 'y = x^2' }] }));
  inner.readout.moved(300, 200);
  await settle();
  t.equal(picks, 0, 'nothing is picked');
  t.notOk(inner.readout.layer, 'and nothing is built');
  plot.set(spec({ cells: [{ id: 'wave', value: 'y = x^2', display: { readout: true } }] }));
  inner.readout.update();
  await settle();
  t.equal(picks, 1, 'one pick');
  const first = shown();
  t.deepEqual(first?.lines, ['(0.5, 0.25)']);
  t.ok(first?.dot, 'with a dot on the curve');
  t.notOk(first?.cross, 'and no crosshair: the cell is not selected');
  plot.select('wave');
  inner.readout.update();
  await settle();
  const crossed = shown();
  t.deepEqual(
    crossed?.cross?.at,
    crossed?.dot,
    'selected: a crosshair through the point read (ticket 2729)'
  );
  plot.select(null);
  inner.readout.update();
  await settle();
  t.notOk(shown()?.cross, 'unselected: none');
  inner.readout.left();
  t.equal(shown(), null, 'the pointer left');
  t.end();
});

test('2315: a `readout` that varies along the drawing is a limit', t => {
  const plot = stubPlot(newLog());
  plot.set(spec({ cells: [{ id: 'c', value: 'y = x', display: { readout: 'x > 0' } }] }));
  const said = problems(plot);
  t.equal(said.length, 1);
  t.match(said[0] ?? '', /^warning not-supported cells\/0\/display\/readout: .*reads x/);
  t.end();
});
