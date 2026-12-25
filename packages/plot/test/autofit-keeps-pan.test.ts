/**
 * Ticket 0096 / D25: the viewer owns the live view. Auto-fit (a layer
 * reporting its data extent to the View) may move the live view only
 * until the user pans or zooms; after that it shapes only the reset
 * target.
 *
 * GPU-free (make-plot.ts): a plain object stands in for the explicit2D layer, calling
 * `view.reportExtent` the way the layer does after each resample.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { makePlot } from './make-plot.js';

interface SetUnderTest {
  view: View;
}

const stubPlot = (): Plot & SetUnderTest => makePlot<SetUnderTest>({ view: {} });

// The ticket's reproduction: x pinned, y left to auto-fit.
const definition = () => ({ view: { 'x-range': [-5, 5] }, cells: [] });

const close = (a: [number, number], b: [number, number]) =>
  Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;

test('auto-fit — moves the live view before any pan', t => {
  const plot = stubPlot();
  const layer = {};
  plot.set(definition());
  plot.view.reportExtent(layer, { yRange: [-1, 1] });
  t.ok(close(plot.view.viewport.yRange, [-1.1, 1.1]), 'y fitted to sin(x), padded 5%');

  plot.view.reportExtent(layer, { yRange: [-2, 2] });
  t.ok(close(plot.view.viewport.yRange, [-2.2, 2.2]), 'new data before a pan → refit');
  t.deepEqual(plot.view.viewport.xRange, [-5, 5], 'pinned x untouched');
  t.end();
});

test('auto-fit — a new extent after a pan does not move the view', t => {
  const plot = stubPlot();
  const layer = {};
  plot.set(definition());
  plot.view.reportExtent(layer, { yRange: [-1, 1] });

  plot.view.pan(0, -120);
  const panned = plot.view.viewport;
  t.ok(!close(panned.yRange, [-1.1, 1.1]), 'pan moved y');

  // The cell is edited (sin(x) → 2*sin(x)); the layer resamples and reports.
  plot.set({ ...definition(), cells: [] });
  plot.view.reportExtent(layer, { yRange: [-2, 2] });
  t.deepEqual(plot.view.viewport, panned, 'view unchanged after the new extent');

  plot.view.reset();
  t.ok(close(plot.view.viewport.yRange, [-2.2, 2.2]), 'reset → fit for the current data');
  t.deepEqual(plot.view.viewport.xRange, [-5, 5], 'reset → definition x');

  plot.view.reportExtent(layer, { yRange: [-3, 3] });
  t.ok(close(plot.view.viewport.yRange, [-3.3, 3.3]), 'after reset, auto-fit tracks data again');
  t.end();
});

test('auto-fit — zoom, resize and layer removal also keep the view', t => {
  const plot = stubPlot();
  const a = {};
  const b = {};
  plot.set(definition());
  plot.view.reportExtent(a, { yRange: [-1, 1] });
  plot.view.reportExtent(b, { yRange: [-4, 4] });

  plot.view.zoomAt(2, 300, 200);
  const zoomed = plot.view.viewport;

  plot.view.reportExtent(a, { yRange: [-9, 9] });
  t.deepEqual(plot.view.viewport, zoomed, 'report after zoom → unchanged');
  plot.view.clearExtent(b);
  t.deepEqual(plot.view.viewport, zoomed, 'layer removed after zoom → unchanged');
  plot.view.remeasure();
  t.deepEqual(plot.view.viewport, zoomed, 'resize after zoom → unchanged');

  plot.view.reset();
  t.ok(close(plot.view.viewport.yRange, [-9.9, 9.9]), 'reset → fit for remaining layers');
  t.end();
});

test('auto-fit — a changed definition view re-enables auto-fit', t => {
  const plot = stubPlot();
  const layer = {};
  plot.set(definition());
  plot.view.reportExtent(layer, { yRange: [-1, 1] });
  plot.view.pan(0, -120);

  plot.set({ ...definition(), view: { 'x-range': [-4, 6] } });
  t.ok(close(plot.view.viewport.yRange, [-1.1, 1.1]), 'new view → fitted to current data');
  plot.view.reportExtent(layer, { yRange: [-2, 2] });
  t.ok(close(plot.view.viewport.yRange, [-2.2, 2.2]), 'and follows new reports');
  t.end();
});
