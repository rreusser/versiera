/**
 * Ticket 0497 (ADR D30 §7): a slider value that leaves a drawing with
 * nothing to draw gets a `warning`, recomputed after `set` and
 * `setValue`, never on pan. GPU-free, as in describe-constraints.test.ts.
 */

import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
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

const withSlider = (value: string) => ({
  view: { 'x-range': [-1, 1] as [number, number], 'y-range': [-1, 1] as [number, number] },
  cells: [
    { id: 'a', value: 'a := 1', slider: { min: -1, max: 10 } },
    { id: 'c', value },
  ],
});

const emptied = (plot: Plot) =>
  plot.diagnostics().filter(d => d.severity === 'warning' && d.message.startsWith('draws nothing'));

test('a slider that empties a curve warns, and the warning clears', t => {
  const plot = stubPlot();
  plot.set(withSlider('y = sqrt(a)'));
  t.deepEqual(emptied(plot), [], 'a = 1: drawn, no warning');
  plot.setValue('a', -0.5);
  t.deepEqual(
    emptied(plot).map(d => [d.cellId, d.phase, d.message]),
    [['c', 'plan', 'draws nothing: `sqrt(a)` is not real at a = −0.5']],
    'a = −0.5: a warning on the curve naming sqrt(a) and the value'
  );
  plot.setValue('a', 1);
  t.deepEqual(emptied(plot), [], 'a = 1 clears it');
  t.end();
});

test('the same for a scalar field, and through a definition', t => {
  const plot = stubPlot();
  plot.set(withSlider('sqrt(a) + x*y'));
  plot.setValue('a', -0.5);
  t.deepEqual(
    emptied(plot).map(d => [d.cellId, d.message]),
    [['c', 'draws nothing: `sqrt(a)` is not real at a = −0.5']],
    'a scalar field'
  );
  plot.setValue('a', 2);
  t.deepEqual(emptied(plot), [], 'and clears');
  plot.set({
    ...withSlider('y = g + x'),
    cells: [
      ...withSlider('').cells.slice(0, 1),
      { id: 'g', value: 'g := log(a)' },
      { id: 'c', value: 'y = g + x' },
    ],
  });
  plot.setValue('a', -1);
  t.deepEqual(
    emptied(plot).map(d => [d.cellId, d.message]),
    [['c', 'draws nothing: `log(a)` is not real at a = −1']],
    'through a definition'
  );
  t.end();
});

test('a set that starts with an emptying value warns at once', t => {
  const plot = stubPlot();
  const def = withSlider('y = sqrt(a)');
  def.cells[0] = { id: 'a', value: 'a := -0.25', slider: { min: -1, max: 10 } };
  plot.set(def);
  t.deepEqual(
    emptied(plot).map(d => d.message),
    ['draws nothing: `sqrt(a)` is not real at a = −0.25'],
    'after set'
  );
  t.end();
});

test('no warning for a drawing empty only in view, on pan, or where ℂ may draw', t => {
  const plot = stubPlot();
  plot.set(withSlider('y = sqrt(x - 100)'));
  t.deepEqual(emptied(plot), [], 'no real points in view: not a diagnostic (D28)');
  (plot as unknown as { view: View }).view.apply({ xRange: [150, 160] });
  t.deepEqual(emptied(plot), [], 'pan: still none');
  // `a` in [−1, 10] includes 0, so `sqrt(a) * x` is ℂ (D30 ex. 12): at
  // a < 0 it is real at x = 0, so it is not reported as empty.
  plot.set(withSlider('y = sqrt(a) * x'));
  plot.setValue('a', -0.5);
  t.deepEqual(emptied(plot), [], 'a ℂ drawing is not called empty');
  t.end();
});
