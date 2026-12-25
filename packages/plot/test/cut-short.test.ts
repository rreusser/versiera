/**
 * Ticket 2605: a collection drawn in part is a `not-supported` warning on
 * its cell, and `describe` says how many of its members are drawn.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

test('2605: a collection drawn in part says so, until a slider makes it whole', t => {
  const plot = stubPlot(newLog());
  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-3, 3] },
    cells: [
      { id: 'n', value: 'n := 1500000', slider: { min: 1, max: 2000000 } },
      { id: 'sliding', value: '[ (k / 1e5, sin(k)) : k in 1..n ]' },
      { id: 'long', value: '[ (k / 1e6 - 5, sin(k)) : k in 1..10000000 ]' },
      { id: 'short', value: '[ (k, sin(k)) : k in 1..10 ]' },
    ],
  } as unknown as PlotSpec);
  const cut = () =>
    plot
      .diagnostics()
      .filter(d => d.limit === 'collection-size')
      .map(d => [d.cellId, d.severity]);
  t.deepEqual(
    cut(),
    [
      ['sliding', 'warning'],
      ['long', 'warning'],
    ],
    'a warning on each'
  );
  t.equal(plot.describe('long')?.type, 'a list of 10000000 points, 1048576 of them drawn');
  t.equal(plot.describe('short')?.type, 'a list of 10 points', 'one drawn whole says nothing');
  plot.setValue('n', 1000);
  t.deepEqual(cut(), [['long', 'warning']], 'n = 1000: cleared');
  t.notOk(plot.describe('sliding')?.type?.includes('drawn'), 'and so is its description');
  t.end();
});
