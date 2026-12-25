/**
 * Format 1 → 2 (D68 L2, ticket 2782): points joined by `"type": "line"`
 * open as `line(…)`, with the picture they had.
 */
import './renderers.js';
import test from 'tape';
import { migrateDefinition } from '../src/declarative/version.js';
import type { Plot, PlotSpec } from '../src/main.js';
import type { SetLinesLayer } from '../src/plot-types/set-lines.js';
import { newLog, stubPlot, type Internals } from './gpu-stub.js';

const line = { type: 'line' };

/** A format 1 cell brought forward, and the notes on it by severity. */
function migrate(cells: unknown[], view?: unknown) {
  const input = { version: 1, ...(view ? { view } : {}), cells };
  const before = JSON.stringify(input);
  const out = migrateDefinition(input);
  return {
    cells: (out.definition as { cells: unknown[] }).cells,
    notes: out.notes.map(n => [n.severity ?? 'info', n.path.join('.')]),
    untouched: JSON.stringify(input) === before,
  };
}

test('2782: a list of points joined by its type is wrapped in `line`', t => {
  const cases: [string, string][] = [
    ['[(0, 0), (1, 1)]', 'line([(0, 0), (1, 1)])'],
    ['[ (k, k^2) : k in 0..5 ]', 'line([ (k, k^2) : k in 0..5 ])'],
    ['[0, 1 + i]', 'line([0, 1 + i])'],
    ['P', 'line(P)'],
    ['join(P, [(4, 4)])', 'line(join(P, [(4, 4)]))'],
    // One line through nested lists, as it was.
    [
      '[ [(k, 0), (k, 1)] : k in 0..3 ]',
      'line([ p : L in [ [(k, 0), (k, 1)] : k in 0..3 ], p in L ])',
    ],
    ['[P, [(5, 5)]]', 'line([ p : L in [P, [(5, 5)]], p in L ])'],
    [
      '[ [(p, 0), (p, 1)] : p in 0..3 ]',
      'line([ p_ : L in [ [(p, 0), (p, 1)] : p in 0..3 ], p_ in L ])',
    ],
  ];
  const P = { value: 'P := [(0, 0), (1, 1), (2, 0)]' };
  for (const [value, want] of cases) {
    const got = migrate([P, { id: 'c', value, display: { ...line, 'line-width': 3 } }]);
    t.deepEqual(got.cells[1], { id: 'c', display: { 'line-width': 3 }, value: want }, value);
    t.deepEqual(got.notes, [['info', 'cells.1.value']], `${value}: one note, at the value`);
    t.ok(got.untouched, `${value}: the input is left alone`);
  }
  t.deepEqual(
    migrate([{ value: '[(0, 0), (1, 1)]', display: line }]).cells,
    [{ value: 'line([(0, 0), (1, 1)])' }],
    'a display with nothing left goes'
  );
  t.deepEqual(
    migrate([{ folder: 'f', cells: [{ value: '[(0, 0), (1, 1)]', display: line }] }]),
    {
      cells: [{ folder: 'f', cells: [{ value: 'line([(0, 0), (1, 1)])' }] }],
      notes: [['info', 'cells.0.cells.0.value']],
      untouched: true,
    },
    'in a folder'
  );
  t.end();
});

test('2782: nested lists still draw as the one line they were', t => {
  const P = { value: 'P := [(0, 0), (1, 1), (2, 0)]' };
  for (const [value, points] of [
    ['[ [(k, 0), (k, 1)] : k in 0..3 ]', 8],
    ['[P, [(5, 5), (6, 5)]]', 5],
  ] as const) {
    const { cells } = migrate([P, { id: 'c', value, display: line }]);
    const plot = stubPlot(newLog());
    plot.set({ cells } as PlotSpec);
    const drawn = (plot as Plot & Internals).dataLayers.get('c') as unknown as SetLinesLayer;
    const { xs, breakBefore } = drawn.lastSet!;
    t.deepEqual([breakBefore, xs.length], [[], points], `${value}: one line`);
    t.ok(xs.every(Number.isFinite), 'with no break');
  }
  t.end();
});

test('2782: what was a line without it is left as it is', t => {
  for (const value of [
    'y = x^2',
    'x^2 + 1',
    '{ (cos(t), sin(t)) : 0 <= t <= 1 }',
    '[ (cos(t), sin(t)) : 0 <= t <= 1 ]',
    'segment((0, 0), (1, 1))',
    'P := [(0, 0), (1, 1)]',
    '((',
  ]) {
    const cell = { value, display: line };
    const got = migrate([cell]);
    t.deepEqual(got.cells, [cell], value);
    t.deepEqual(got.notes, [], `${value}: nothing to say`);
  }
  t.end();
});

test('2782: a warning where the step cannot tell, or cannot keep the picture', t => {
  const unknown = { value: 'f(3)', display: line };
  t.deepEqual(migrate([unknown]), {
    cells: [unknown],
    notes: [['warning', 'cells.0.display.type']],
    untouched: true,
  });
  const varied = {
    value: '[ (k, 0) : k in 0..5 ]',
    display: { ...line, 'line-width': '1 + k', 'line-color': 'red' },
  };
  t.deepEqual(migrate([varied]).notes, [
    ['info', 'cells.0.value'],
    ['warning', 'cells.0.display.line-width'],
  ]);
  t.end();
});
