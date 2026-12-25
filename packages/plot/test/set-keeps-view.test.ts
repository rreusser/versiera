/**
 * Ticket 0019 / D25: the definition's `view` is the initial and reset
 * value; the viewer owns the live view. Resending a definition whose
 * `view` is unchanged must not undo the user's pan and zoom.
 *
 * GPU-free (make-plot.ts).
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Viewport } from '../src/render/viewport.js';
import { makePlot } from './make-plot.js';

interface SetUnderTest {
  view: View;
}

const stubPlot = (): Plot & SetUnderTest => makePlot<SetUnderTest>({ view: {} });

// What an editor sends after every keystroke: the whole definition.
const definition = () => ({
  view: { 'x-range': [-1, 3], 'y-range': [0.5, 3.5] },
  cells: [],
});
const defViewport: Viewport = { xRange: [-1, 3], yRange: [0.5, 3.5] };

test('set — resending an unchanged view keeps the panned view', t => {
  const plot = stubPlot();
  plot.set(definition());
  t.deepEqual(plot.view.viewport, defViewport, 'first set applies the view');

  plot.view.pan(100, -50);
  const panned = plot.view.viewport;
  t.notDeepEqual(panned, defViewport, 'pan moved the view');

  plot.set(definition()); // same contents, new object
  t.deepEqual(plot.view.viewport, panned, 'view unchanged after same definition');

  plot.view.zoomAt(2, 300, 200);
  const zoomed = plot.view.viewport;
  plot.set(definition());
  t.deepEqual(plot.view.viewport, zoomed, 'zoom also survives a resend');
  t.end();
});

test('set — a view that differs is applied', t => {
  const plot = stubPlot();
  plot.set(definition());
  plot.view.pan(100, -50);

  plot.set({ ...definition(), view: { 'x-range': [-5, 5], 'y-range': [-5, 5] } });
  t.deepEqual(
    plot.view.viewport,
    { xRange: [-5, 5], yRange: [-5, 5] },
    'changed view replaces the live view'
  );
  t.end();
});

test('set — a definition without view keeps the live view', t => {
  const plot = stubPlot();
  plot.set(definition());
  plot.view.pan(100, -50);
  const panned = plot.view.viewport;

  plot.set({ cells: [] });
  t.deepEqual(plot.view.viewport, panned, 'no view in definition → no change');

  plot.set(definition());
  t.deepEqual(plot.view.viewport, panned, 'same view as last one carried → no change');
  t.end();
});

test('reset — returns to the most recent definition view', t => {
  const plot = stubPlot();
  plot.set(definition());
  plot.view.pan(100, -50);
  plot.set(definition());
  plot.view.reset();
  t.deepEqual(plot.view.viewport, defViewport, 'reset after a resend → definition view');

  const next = { 'x-range': [-5, 5], 'y-range': [-5, 5] };
  plot.set({ ...definition(), view: next });
  plot.view.pan(30, 30);
  plot.view.reset();
  t.deepEqual(
    plot.view.viewport,
    { xRange: [-5, 5], yRange: [-5, 5] },
    'reset after a new view → the new view'
  );
  t.end();
});
