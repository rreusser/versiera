/**
 * Ticket 0210 (ADR D30 §3): `describe(id, { constraints: true })` shows
 * what the type phase derived. A slider's range reaches its symbol, a
 * value change never re-types, and neither does panning or a new view
 * range: the compiler never sees the view.
 *
 * GPU-free, as in value-channel.test.ts.
 */

import './renderers.js';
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

const definition = (min = 0, max = 10, xRange: [number, number] = [-1, 1]) => ({
  view: { 'x-range': xRange, 'y-range': [-1, 1] as [number, number] },
  cells: [
    { id: 'a', value: 'a := 2', slider: { min, max } },
    { id: 'curve', value: 'y = sqrt(a) * x' },
  ],
});

/** `text → constraint` for the cell, as `describe` reports it. */
function constraintsOf(plot: Plot, id: string): Record<string, string | undefined> {
  const rows = plot.describe(id, { constraints: true })?.constraints ?? [];
  return Object.fromEntries(rows.map(r => [r.text, r.constraint]));
}

test('describe: constraints only when asked for', t => {
  const plot = stubPlot();
  plot.set(definition());
  t.equal(plot.describe('curve')?.constraints, undefined, 'absent by default');
  const rows = constraintsOf(plot, 'curve');
  t.equal(rows['a'], '[0, 10]', 'the slider’s range reaches its symbol');
  t.equal(rows['x'], 'ℝ', 'the axis is unbounded');
  t.equal(rows['sqrt(a)'], `[0, ${Math.sqrt(10)}]`, 'and its dependents');
  t.equal(plot.describe('curve')?.drawnAs, 'line', 'the description is unchanged');
  t.end();
});

test('setValue never re-types; a new slider range does', t => {
  const plot = stubPlot();
  plot.set(definition());
  const before = constraintsOf(plot, 'curve');
  plot.setValue('a', 7.5);
  t.deepEqual(constraintsOf(plot, 'curve'), before, 'setValue: same constraints');
  plot.set(definition(-1, 10));
  const after = constraintsOf(plot, 'curve');
  t.equal(after['a'], '[−1, 10]', 'the new range');
  // a may leave sqrt's real domain now, so sqrt(a) is complex sqrt (ticket 0211).
  t.equal(
    after['sqrt(a)'],
    `re ∈ [0, ${Math.sqrt(10)}], im ∈ [0, 1]`,
    'sqrt(a) may leave sqrt’s domain now: computed over ℂ'
  );
  t.end();
});

test('panning, zooming or a new view range never changes a constraint', t => {
  const plot = stubPlot();
  plot.set(definition());
  const before = plot.describe('curve', { constraints: true })?.constraints;
  plot.view.pan(100, -50);
  t.deepEqual(plot.describe('curve', { constraints: true })?.constraints, before, 'after a pan');
  plot.set(definition(0, 10, [-1000, 5]));
  t.deepEqual(
    plot.describe('curve', { constraints: true })?.constraints,
    before,
    'after a set with another view range'
  );
  t.end();
});
