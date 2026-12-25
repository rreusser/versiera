/**
 * Ticket 0212 (ADR D30 §5): the per-cell `"numbers": "real"` key. The
 * schema checks it, the compiler gets it, and `describe` says a cell is
 * computed in ℝ. GPU-free, as in describe-constraints.test.ts.
 */

import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { makePlot } from './make-plot.js';

interface Internals {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
  renders: number;
}

function stubPlot(): Plot & Internals {
  const plot: Plot & Internals = makePlot<Internals>(
    { libraries: [createExtendedLibrary()] },
    {
      renders: 0,
      scheduleRender() {
        plot.renders++;
      },
    }
  );
  return plot;
}

test('numbers: "real" reaches describe, and the reason says so', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'r', value: 'y = sqrt(x)^2', numbers: 'real' },
      { id: 'c', value: 'y = sqrt(x)^2' },
      { id: 'k', value: 'y = sqrt(x)^2', numbers: 'complex' },
    ],
  });
  const r = plot.describe('r');
  t.equal(r?.numbers, 'real', 'describe: numbers is real');
  t.ok(
    r?.reason.includes("computed in ℝ: values outside a function's real domain are not drawn"),
    r?.reason
  );
  t.equal(plot.describe('c')?.numbers, undefined, 'the default (ℂ) is absent');
  t.equal(plot.describe('k')?.numbers, undefined, '"complex" written out is the default');
  t.notOk(plot.describe('c')?.reason.includes('ℝ'), plot.describe('c')?.reason);
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.deepEqual(errors, [], 'no errors');
  const info = plot.diagnostics().find(d => d.cellId === 'r' && d.phase === 'type');
  t.equal(
    info?.message,
    'computed in ℝ: `sqrt(x)` is undefined in ℝ where its argument is outside [0, ∞); ' +
      'those points are not drawn',
    'the ℝ info'
  );
  const algorithms = plot.describe('r', { algorithms: true })?.algorithms ?? [];
  t.deepEqual(
    algorithms.map(a => a.algorithm),
    ['real', 'real'],
    'computed with real algorithms'
  );
  t.end();
});

test('numbers: a bad value is a schema error that lists the choices; the cell computes over ℂ', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'c', value: 'y = sqrt(x)', numbers: 'reals' }] } as never);
  const schema = plot.diagnostics().filter(d => d.phase === 'schema');
  t.equal(schema.length, 1, 'one schema error');
  t.deepEqual(schema[0]?.path, ['cells', 0, 'numbers'], 'at the key');
  t.equal(
    schema[0]?.message,
    '`numbers` is "real" or "complex", not "reals" (did you mean `real`?)',
    schema[0]?.message
  );
  t.equal(plot.describe('c')?.drawnAs, 'line', 'the cell still draws');
  t.equal(plot.describe('c')?.numbers, undefined, 'over ℂ');
  plot.set({ cells: [{ id: 'c', value: 'y = sqrt(x)', numbers: true }] } as never);
  t.equal(
    plot.diagnostics().find(d => d.phase === 'schema')?.message,
    '`numbers` is "real" or "complex", not a boolean',
    'a non-string'
  );
  t.end();
});

test('numbers: a toggle adds or removes the key; snapshot keeps it', t => {
  const plot = stubPlot();
  const cell = { id: 'c', value: 'y = sqrt(x)^2' };
  plot.set({ cells: [{ ...cell, numbers: 'real' }] });
  t.equal(plot.describe('c')?.numbers, 'real', 'on');
  t.deepEqual(
    (plot.snapshot().cells ?? [])[0],
    { id: 'c', value: 'y = sqrt(x)^2', numbers: 'real' },
    'snapshot keeps the key'
  );
  plot.set({ cells: [cell] });
  t.equal(plot.describe('c')?.numbers, undefined, 'off');
  t.end();
});

test('numbers: an ℝ cell that uses i is a type error naming the override', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'c', value: 'y = x + i', numbers: 'real' }] });
  const err = plot.diagnostics().find(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(err?.code, 'not-in-real', err?.message);
  t.end();
});

test('describe: the value of a cell that draws nothing, when asked for (ticket 1388)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'a := pi/2' },
      { id: 'L', value: 'L := [j^2 : j in 1..100]' },
      { id: 'r', value: 'r := sqrt(-1)', numbers: 'real' },
      { id: 'c', value: 'c := sqrt(-1)' },
      { id: 'k', value: 'k := 3', slider: { min: 0, max: 5 } },
      { id: 'b', value: 'b := 2 * k' },
      { id: 'f', value: 'f(x) := x^2' },
      { id: 'line', value: 'y = sin(x)' },
      { id: 'level', value: 'y = 2' },
      { id: 'n', value: 'L[2] + 1' },
      { id: 'w', value: '1 + c' },
      { id: 'pair', value: '(1 + 1, 2)' },
    ],
  });
  const value = (id: string) => plot.describe(id, { value: true })?.value;
  t.deepEqual(value('a'), { text: '1.5708', real: Math.PI / 2, truncated: false });
  t.equal(value('L')?.text, '[1, 4, 9, …] (100 members)');
  t.ok(value('L')?.full?.endsWith(', 9801, 10000]'), 'the whole list');
  t.equal(value('r')?.text, 'undefined', 'computed in ℝ, as the cell says');
  t.equal(value('c')?.text, 'i', 'over ℂ otherwise');
  t.equal(value('n')?.text, '10', 'a number drawn as a point (ticket 2686)');
  t.equal(value('w')?.text, '1 + i', 'and a complex one');
  t.equal(value('b')?.text, '6', 'a slider counts at its value now (ticket 2689)');
  plot.setValue('k', 4);
  t.equal(value('b')?.text, '8', 'and follows it');
  const draft = (source: string) => plot.describe('b', { value: true, source })?.value?.text;
  t.equal(draft('b := k + a'), '5.5708', 'a text that is not set, with the other cells');
  t.equal(draft('y = k * x'), undefined, 'none for one that is no value');
  t.equal(value('b')?.text, '8', 'and the cell is as it was');
  for (const id of ['k', 'f', 'line', 'level', 'pair'])
    t.equal(value(id), undefined, `${id}: none`);
  t.equal(plot.describe('a')?.value, undefined, 'absent unless asked for');
  // Ticket 2806: `among` says which cells one analysis is for.
  plot.setValue('k', 5);
  const among = ['b'];
  t.equal(plot.describe('b', { value: true, among })?.value?.text, '10', 'one of some cells');
  t.equal(plot.describe('a', { value: true, among })?.value?.text, '1.5708', 'and one not named');
  t.equal(value('n')?.text, '10', 'and any, when none are named');
  plot.set({ cells: [{ id: 'a', value: 'a := 3' }] });
  t.equal(value('a')?.text, '3', 'follows the definition');
  t.end();
});
