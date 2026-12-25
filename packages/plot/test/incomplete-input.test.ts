/**
 * Ticket 0545: a cell whose value ends early is read completed. It
 * draws, its diagnostics carry a `parse` warning at the insertion, and
 * `describe` gives the completed text. GPU-free, as in real-cells.test.ts.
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

test('incomplete input: the cell draws, warns, and describe gives the completed text', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'c', value: 'y = sin(x) + ' },
      { id: 'bar', value: 'y = |x' },
      { id: 'whole', value: 'y = x' },
      { id: 'empty', value: 'y = ' },
    ],
  });
  const warning = plot.diagnostics().find(d => d.cellId === 'c');
  t.deepEqual(
    warning && [warning.severity, warning.phase, warning.code, warning.range, warning.path],
    ['warning', 'parse', 'incomplete-input', [12, 12], ['cells', 0, 'value']],
    'a parse warning at the insertion'
  );
  t.equal(plot.describe('c')?.completed, 'y = sin(x) + 0');
  t.equal(plot.describe('c')?.drawnAs, 'line', 'it draws');
  t.equal(plot.describe('bar')?.completed, 'y = |x|');
  t.equal(plot.describe('whole')?.completed, undefined, 'complete text has none');
  // Owner, 2026-12-12: "I think `y =` should probably draw nothing".
  t.equal(plot.describe('empty')?.drawnAs, null, '`y = ` draws nothing');
  t.ok(
    plot.describe('empty')?.reason.includes('nothing after `=` yet'),
    plot.describe('empty')?.reason
  );
  t.equal(plot.describe('empty')?.completed, undefined, 'and is not completed');
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.cellId === 'empty')
      .map(d => [d.severity, d.phase, d.code]),
    [['warning', 'parse', 'incomplete-input']],
    '`y = ` is a warning, not an error'
  );
  t.end();
});

test('an empty cell reports nothing and draws nothing (ticket 1396)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'e', value: '' },
      { id: 'w', value: '   ' },
      { id: 'c', value: 'y = x' },
    ],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.cellId === 'e' || d.cellId === 'w'),
    [],
    'no diagnostic, not even an info'
  );
  for (const id of ['e', 'w']) {
    t.deepEqual(plot.describe(id), { drawnAs: null, reason: 'empty cell' }, `${id}: "empty cell"`);
    t.notOk(plot.dataLayers.has(id), `${id}: no layer`);
    const r = plot.currentResolutions.find(r => r.cell.id === id);
    t.equal(r?.drawing, null, `${id}: drawing null`);
  }
  t.equal(plot.describe('c')?.drawnAs, 'line', 'the other cell draws');
  t.end();
});

test('incomplete input: a token cut off at the end (ticket 0551)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'dot', value: 'y = 1.' },
      { id: 'string', value: "text('ab" },
    ],
  });
  const at = (id: string) =>
    plot
      .diagnostics()
      .filter(d => d.cellId === id && d.severity !== 'info')
      .map(d => [d.severity, d.phase, d.code ?? null, d.range]);
  t.deepEqual(
    at('dot'),
    [['warning', 'parse', 'incomplete-input', [5, 6]]],
    'a warning on the dot'
  );
  t.equal(plot.describe('dot')?.completed, 'y = 1', '`y = 1.` reads as `y = 1`');
  t.equal(plot.describe('dot')?.drawnAs, 'line', 'and the curve still draws');
  t.equal(plot.describe('string')?.completed, "text('ab')", 'an unclosed string is closed');
  t.deepEqual(
    at('string')[0],
    ['warning', 'parse', 'incomplete-input', [8, 8]],
    'with a warning where the quote goes'
  );
  t.end();
});
