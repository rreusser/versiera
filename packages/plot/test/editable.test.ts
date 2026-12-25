/**
 * Ticket 2376 (D60 E1, E2, E5): the `editable` cell key. A cell marked
 * editable keeps its literal live: `setValue` takes what it holds (a
 * number, a boolean, `[x, y]`, `[re, im]`, an array of those), moves
 * what reads it with no shader module or pipeline, fires `value`, and
 * `snapshot()` writes the new literal. `editable: false` or a condition
 * that is false switches the controls off, not the host; `describe`
 * says which.
 */

import './renderers.js';
import test from 'tape';
import type { PointDrags } from '../src/declarative/point-drags.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import { dataToCanvas } from '../src/render/viewport.js';
import { newLog, stubPlot, type GpuLog } from './gpu-stub.js';

const spec = (cells: unknown[]): PlotSpec => ({ cells }) as unknown as PlotSpec;

const problems = (plot: ReturnType<typeof stubPlot>) =>
  plot
    .diagnostics()
    .filter(d => d.severity !== 'info')
    .map(d => `${d.severity} ${d.cellId} ${d.path?.join('/')}: ${d.message}`);

const counts = (log: GpuLog) => ({ shaders: log.shaders.length, pipelines: log.pipelines });

/** The points a points layer drew last, as `[x, y]` pairs. */
const pointsOf = (plot: ReturnType<typeof stubPlot>, id: string): number[][] => {
  const set = (plot.dataLayers.get(id) as unknown as PointsLayer | undefined)?.lastSet;
  return set ? Array.from(set.xs, (x, i) => [x, set.ys[i]]) : [];
};

/** Each editable type, a drawing that reads it, and a value to set. */
const CASES: {
  type: string;
  cell: string;
  reads: string;
  value: unknown;
  drawn: number[][];
  literal: string;
}[] = [
  {
    type: 'a point',
    cell: 'P  :=  (1, 2)',
    reads: 'P',
    value: [3, 4],
    drawn: [[3, 4]],
    literal: 'P  :=  (3, 4)',
  },
  {
    type: 'a boolean',
    cell: 'on := true',
    reads: 'if(on, (1, 1), (-1, -1))',
    value: false,
    drawn: [[-1, -1]],
    literal: 'on := false',
  },
  {
    type: 'a complex number',
    cell: 'w := 2 + 3i',
    reads: '(re(w), im(w))',
    value: [-1, 0.5],
    drawn: [[-1, 0.5]],
    literal: 'w := -1 + 0.5i',
  },
  {
    type: 'a list of points',
    cell: 'L := [(0, 0), (1, 2)]',
    reads: 'L',
    value: [
      [1, 1],
      [-2, 0.25],
    ],
    drawn: [
      [1, 1],
      [-2, 0.25],
    ],
    literal: 'L := [(1, 1), (-2, 0.25)]',
  },
  {
    type: 'a real',
    cell: 'a := 1.5',
    reads: '(a, a)',
    value: -7,
    drawn: [[-7, -7]],
    literal: 'a := -7',
  },
  // Ticket 2391.
  {
    type: 'a string',
    cell: "s := 'peak'",
    reads: "if(s == 'peak', (1, 1), (-1, -1))",
    value: "it's low",
    drawn: [[-1, -1]],
    literal: 's := "it\'s low"',
  },
  {
    type: 'a list of strings',
    cell: "s := ['a', 'b']",
    reads: "if(s[1] == 'b', (1, 1), (-1, -1))",
    value: ['b', 'a'],
    drawn: [[-1, -1]],
    literal: "s := ['b', 'a']",
  },
];

for (const c of CASES) {
  test(`2376: ${c.type}: setValue moves what reads it, fires value, builds nothing, snapshots`, t => {
    const log = newLog();
    const plot = stubPlot(log);
    const name = c.cell.split(':=')[0].trim();
    plot.set(
      spec([
        { id: 'v', value: c.cell, editable: true },
        { id: 'dot', value: c.reads },
      ])
    );
    t.deepEqual(problems(plot), [], 'no problems');
    const events: unknown[] = [];
    plot.on('value', e => events.push([e.name, e.value]));
    const before = counts(log);
    const layer = plot.dataLayers.get('dot');
    plot.setValue(name, c.value as never);
    t.deepEqual(pointsOf(plot, 'dot'), c.drawn, 'the drawing follows');
    t.equal(plot.dataLayers.get('dot'), layer, 'with the same layer');
    t.deepEqual(events, [[name, c.value]], 'value fires with the value, in the same shape');
    t.deepEqual(plot.getValue(name), c.value, 'getValue reads it');
    t.deepEqual(counts(log), before, 'no shader module or pipeline is built');
    t.deepEqual(problems(plot), [], 'still no problems');
    const snap = plot.snapshot();
    t.deepEqual(
      snap.cells?.[0],
      { id: 'v', value: c.literal, editable: true },
      'snapshot writes the literal in place and keeps editable'
    );
    const again = stubPlot(newLog());
    again.set(snap);
    t.deepEqual(again.getValue(name), c.value, 'the snapshot reproduces the value');
    t.deepEqual(pointsOf(again, 'dot'), c.drawn, 'and the drawing');
    t.end();
  });
}

test('2376: any shape math makes live passes through: nested values, a set', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'T', value: 'T := (1, 2i)', editable: true },
      { id: 'S', value: 'S := {(0, 0), (1, 1)}', editable: true },
      { id: 'L', value: 'L := [[1, 2], [3]]', editable: true },
      { id: 'dot', value: '(T[0], im(T[1]))' },
      { id: 'set', value: 'S' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  const before = counts(log);
  plot.setValue('T', [3, [0, -1]]);
  plot.setValue('S', [
    [2, 2],
    [-1, 0],
  ]);
  plot.setValue('L', [[4, 5], [6]]);
  t.deepEqual(pointsOf(plot, 'dot'), [[3, -1]], 'a tuple with a complex part');
  t.deepEqual(
    pointsOf(plot, 'set'),
    [
      [2, 2],
      [-1, 0],
    ],
    'a set, its members in the order written'
  );
  t.deepEqual(plot.getValue('L'), [[4, 5], [6]], 'a list of lists');
  t.deepEqual(counts(log), before, 'no shader module or pipeline is built');
  t.deepEqual(
    plot.snapshot().cells?.map(c => (c as { value: string }).value),
    ['T := (3, 0 - 1i)', 'S := {(2, 2), (-1, 0)}', 'L := [[4, 5], [6]]', '(T[0], im(T[1]))', 'S'],
    'each written back as a literal'
  );
  plot.setValue('L', [[4, 5]]);
  t.match(
    problems(plot)[0] ?? '',
    /^error L cells\/2: Plot\.setValue: L takes .*, not \[\[4, 5\]\]; the value is unchanged$/,
    'the wrong length is refused'
  );
  t.end();
});

test('2792: an editable series keeps its formula until a member changes', t => {
  const plot = stubPlot(newLog());
  plot.set(
    spec([
      { id: 'L', value: 'L := [(0.3*k - 1.65, 1) : k in 1..3]', editable: true },
      { id: 'dots', value: 'L' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  const text = () => (plot.snapshot().cells?.[0] as { value: string }).value;
  t.equal(text(), 'L := [(0.3*k - 1.65, 1) : k in 1..3]', 'as written before a change');
  plot.setValue('L', [
    [-1.35, 1],
    [2, 3],
    [-0.75, 1],
  ]);
  t.deepEqual(pointsOf(plot, 'dots')[1], [2, 3], 'the member moved');
  t.equal(text(), 'L := [(-1.35, 1), (2, 3), (-0.75, 1)]', 'then its members written out');
  t.end();
});

test('2376: an editable destructure is set as its tuple, by its pattern', t => {
  const plot = stubPlot(newLog());
  plot.set(
    spec([
      { id: 'ab', value: '(a, b)  :=  (1, 2)', editable: true },
      { id: 'dot', value: '(a, b)' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(plot.getValue('(a, b)'), [1, 2], 'its value is the tuple');
  const events: unknown[] = [];
  plot.on('value', e => events.push([e.name, e.value]));
  plot.setValue('(a, b)', [3, 4]);
  t.deepEqual(pointsOf(plot, 'dot'), [[3, 4]], 'each name follows');
  t.deepEqual(events, [['(a, b)', [3, 4]]], 'value fires with the pattern');
  t.equal(
    (plot.snapshot().cells?.[0] as { value: string }).value,
    '(a, b)  :=  (3, 4)',
    'snapshot writes the literal'
  );
  t.deepEqual(plot.describe('ab')?.editable?.name, '(a, b)', 'describe names it so');
  t.end();
});

test('2377: a name of an editable destructure sets and reads its own part (owner, 2026-12-17)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'ab', value: '(a, b) := (1, 2i)', editable: true },
      { id: 'dot', value: '(a, im(b))' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(plot.getValue('a'), 1, 'getValue reads a part');
  t.deepEqual(plot.getValue('b'), [0, 2], 'in its own shape');
  const events: unknown[] = [];
  plot.on('value', e => events.push([e.name, e.value]));
  const before = counts(log);
  plot.setValue('a', 3);
  t.deepEqual(plot.getValue('(a, b)'), [3, [0, 2]], 'the other part is kept');
  t.deepEqual(pointsOf(plot, 'dot'), [[3, 2]], 'what reads it follows');
  t.deepEqual(events, [['a', 3]], 'value names the part set, with its value');
  plot.setValue('b', [1, -1]);
  t.deepEqual(pointsOf(plot, 'dot'), [[3, -1]], 'the complex part too');
  t.deepEqual(events[1], ['b', [1, -1]], 'named b');
  plot.setValue('(a, b)', [5, [0, 1]]);
  t.deepEqual(events[2], ['(a, b)', [5, [0, 1]]], 'a whole set still names the pattern');
  t.deepEqual(counts(log), before, 'no shader module or pipeline is built');
  t.equal(
    (plot.snapshot().cells?.[0] as { value: string }).value,
    '(a, b) := (5, 0 + 1i)',
    'snapshot writes the tuple'
  );
  plot.setValue('a', [1, 2] as never);
  t.match(
    problems(plot)[0] ?? '',
    /^error ab cells\/0: Plot\.setValue: a takes a number, not \[1, 2\]; the value is unchanged$/,
    "a part of the wrong shape is refused with the part's own message"
  );
  t.equal(plot.getValue('a'), 5, 'and changes nothing');
  t.end();
});

test('1911: a name inside a nested editable pattern sets and reads its own part', t => {
  const plot = stubPlot(newLog());
  plot.set(
    spec([
      { id: 'abn', value: '((a, b), n) := ((1, 2), 3)', editable: true },
      { id: 'dot', value: '(b, n)' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(
    ['a', 'b', 'n'].map(name => plot.getValue(name)),
    [1, 2, 3],
    'each name reads its own number'
  );
  const events: unknown[] = [];
  plot.on('value', e => events.push([e.name, e.value]));
  plot.setValue('b', 7);
  plot.setValue('n', 5);
  t.deepEqual(plot.getValue('((a, b), n)'), [[1, 7], 5], 'the others are kept');
  t.deepEqual(pointsOf(plot, 'dot'), [[7, 5]], 'what reads them follows');
  t.deepEqual(events, [['b', 7], ['n', 5]], 'value names the part set'); // prettier-ignore
  t.equal(
    (plot.snapshot().cells?.[0] as { value: string }).value,
    '((a, b), n) := ((1, 7), 5)',
    'snapshot writes the nested tuple'
  );
  t.end();
});

test('2376: a value of another shape or length changes nothing and is a diagnostic', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'P', value: 'P := (1, 2)', editable: true },
      { id: 'L', value: 'L := [(0, 0), (1, 2)]', editable: true },
      { id: 'dot', value: 'P' },
    ])
  );
  const events: unknown[] = [];
  plot.on('value', e => events.push(e));
  const bad: [string, unknown, string][] = [
    ['P', [1, 2, 3], 'P takes a point of 2 numbers as [x0, x1], not [1, 2, 3]'],
    ['P', 3, 'P takes a point of 2 numbers as [x0, x1], not 3'],
    ['P', [1, NaN], 'P takes finite numbers, not [1, NaN]'],
    ['L', [[1, 1]], 'L takes a list of 2, each a point of 2 numbers as [x0, x1], not [[1, 1]]'],
  ];
  for (const [name, value, message] of bad) {
    plot.setValue(name, value as never);
    const at = name === 'P' ? 0 : 1;
    t.deepEqual(
      problems(plot),
      [`error ${name} cells/${at}: Plot.setValue: ${message}; the value is unchanged`],
      `${JSON.stringify(value)} for ${name} is refused`
    );
  }
  t.deepEqual(plot.getValue('P'), [1, 2], 'P is unchanged');
  t.deepEqual(pointsOf(plot, 'dot'), [[1, 2]], 'and so is its drawing');
  t.deepEqual(events, [], 'no value event');
  plot.setValue('P', [0, 0]);
  t.deepEqual(problems(plot), [], 'the next setValue clears the error');
  t.end();
});

test('2376: a set that keeps the cell keeps its value; one that changes the literal resets it', t => {
  const plot = stubPlot(newLog());
  const cells = [
    { id: 'P', value: 'P := (1, 2)', editable: true },
    { id: 'dot', value: 'P' },
  ];
  plot.set(spec(cells));
  plot.setValue('P', [3, 4]);
  plot.set(spec([...cells, { id: 'other', value: 'y = x' }]));
  t.deepEqual(plot.getValue('P'), [3, 4], 'kept across a set that keeps the cell');
  t.deepEqual(pointsOf(plot, 'dot'), [[3, 4]], 'and drawn');
  plot.set(spec([{ id: 'P', value: 'P := (5, 6)', editable: true }, cells[1]]));
  t.deepEqual(plot.getValue('P'), [5, 6], 'a new literal is the value');
  t.end();
});

test('2376: editable false is a constant, or beside a slider a disabled slider', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'c', value: 'c := (1, 2)', editable: false },
      { id: 'k', value: 'k := 2', slider: { min: 0, max: 4 }, editable: false },
      { id: 'on', value: 'on := true', checkbox: true, editable: false },
      { id: 'm', value: 'm := 1', slider: { min: 0, max: 4 } },
      { id: 'curve', value: 'y = k * x + m' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.throws(() => plot.setValue('c', [3, 4]), /"c" is a constant/, 'a constant is not live');
  t.equal(plot.describe('c')?.editable, undefined, 'describe says nothing of a constant');
  t.deepEqual(
    plot.describe('k')?.editable,
    { name: 'k', takes: 'a number', control: 'slider', enabled: false },
    'a disabled slider'
  );
  t.deepEqual(
    plot.describe('on')?.editable,
    { name: 'on', takes: '`true` or `false`', control: 'checkbox', enabled: false },
    'a disabled checkbox'
  );
  t.deepEqual(
    plot.describe('m')?.editable,
    { name: 'm', takes: 'a number', control: 'slider', enabled: true },
    'a slider is editable unless it says otherwise'
  );
  const before = counts(log);
  plot.setValue('k', 3);
  t.equal(plot.getValue('k'), 3, 'the host still sets a disabled slider');
  t.deepEqual(counts(log), before, 'building nothing');
  t.deepEqual(
    plot.snapshot().cells?.[1],
    { id: 'k', value: 'k := 3', slider: { min: 0, max: 4 }, editable: false },
    'snapshot keeps editable as written'
  );
  t.end();
});

test('2376: an editable condition switches the controls with no rebuild', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(
    spec([
      { id: 'on', value: 'on := true', editable: true },
      { id: 'P', value: 'P := (1, 2)', editable: 'on' },
      { id: 'k', value: 'k := 2', slider: { min: 0, max: 4 }, editable: 'P[0] < k' },
      { id: 'dot', value: 'P' },
    ])
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(
    plot.describe('P')?.editable,
    { name: 'P', takes: 'a point of 2 numbers as [x0, x1]', control: 'drag', enabled: true },
    'P: editable while on is true; the drawn point drags it (ticket 2377)'
  );
  t.deepEqual(
    plot.describe('on')?.editable,
    { name: 'on', takes: '`true` or `false`', control: 'checkbox', enabled: true },
    'an editable boolean is a checkbox'
  );
  t.equal(plot.describe('k')?.editable?.enabled, true, 'k: 1 < 2');
  const before = counts(log);
  const plan = (plot as unknown as { compiled: unknown }).compiled;
  plot.setValue('on', false);
  t.equal(plot.describe('P')?.editable?.enabled, false, 'P is switched off with on');
  plot.setValue('P', [3, 4]);
  t.deepEqual(plot.getValue('P'), [3, 4], 'the host still sets it');
  t.equal(plot.describe('k')?.editable?.enabled, false, 'k: 3 < 2 is false');
  plot.setValue('on', true);
  t.equal(plot.describe('P')?.editable?.enabled, true, 'and on again');
  t.deepEqual(counts(log), before, 'no shader module or pipeline is built');
  t.equal((plot as unknown as { compiled: unknown }).compiled, plan, 'nor a plan');
  t.deepEqual(
    plot.snapshot().cells?.[1],
    { id: 'P', value: 'P := (3, 4)', editable: 'on' },
    'snapshot keeps the condition as written'
  );
  t.end();
});

test('2376: what is not editable is reported where it is written', t => {
  const plot = stubPlot(newLog());
  plot.set(
    spec([
      { id: 'a', value: 'a := 2 * b', editable: true },
      { id: 'b', value: 'b := 1' },
      { id: 'P', value: 'P := (1, 2)', editable: 'x > 0' },
      { id: 'Q', value: 'Q := (1, 2)', editable: 3 },
    ])
  );
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.severity !== 'info')
      .map(d => `${d.cellId} ${d.path?.join('/')} ${d.code}`),
    [
      'Q cells/3/editable undefined',
      'a cells/0 editable-value',
      'P cells/2/editable display-reads',
    ],
    'a bad key, a value that is not a literal, a condition that reads an axis'
  );
  t.throws(() => plot.setValue('a', 3), /"a" is marked editable .* not a literal/, 'a is not live');
  t.equal(plot.getValue('Q'), undefined, 'Q without its bad key is a constant');
  t.end();
});

test('2376: a drag does not move a slider whose controls are off', t => {
  const plot = stubPlot(newLog());
  plot.set({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 }, editable: 'free' },
      { id: 'b', value: 'b := 1', slider: { min: -3, max: 3 }, editable: 'free' },
      { id: 'free', value: 'free := false', checkbox: true },
      { id: 'P', value: '(a, b)', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const internals = plot as unknown as {
    drags: PointDrags;
    view: { viewport: never; plotRect: never };
  };
  const at = (x: number, y: number) =>
    dataToCanvas(x, y, internals.view.viewport, internals.view.plotRect);
  const [px, py] = at(1, 1);
  t.equal(internals.drags.grab(px, py, false), null, 'the point is not grabbed');
  plot.setValue('free', true);
  t.notEqual(internals.drags.grab(px, py, false), null, 'until its sliders are switched on');
  t.end();
});
