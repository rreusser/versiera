/**
 * Where a view stops (ticket 2579): no narrower than 1e-12 of its
 * distance from 0 and no wider than 1e300. Gestures stop there and turn
 * back, a written view past a limit is an error and is clamped, and a
 * plot that rests on one says so.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { reducedRatioMessage } from '../src/declarative/view-definition.js';
import { View } from '../src/render/view.js';
import { canvasToData, dataToCanvas } from '../src/render/viewport.js';
import { newLog, stubPlot } from './gpu-stub.js';

const g = globalThis as { window?: unknown };
if (g.window === undefined) g.window = { devicePixelRatio: 1 };

function setUp(view: unknown) {
  const plot = stubPlot(newLog());
  plot.set({ view, cells: [{ value: 'y = x' }] } as unknown as PlotSpec);
  const inner = plot as unknown as { view: View; publishBudget(ev: null): void };
  return {
    plot,
    view: inner.view,
    /** What a frame publishes. */
    info: () => {
      inner.publishBudget(null);
      return plot.diagnostics().filter(d => d.severity === 'info' && d.path?.[0] === 'view');
    },
  };
}

const NOTCH = 1.1;
const span = ([lo, hi]: readonly number[]) => hi - lo;

test('2579: a zoom in stops at a limit, keeps its anchor, and turns back', t => {
  for (const spec of [
    { 'x-range': [-4, 6], 'y-range': [-2.5, 4.5] },
    { 'x-range': [-4, 6], aspect: 1 },
  ]) {
    const name = JSON.stringify(spec);
    const { view, info } = setUp(spec);
    const start = view.viewport;
    const [px, py] = dataToCanvas(1, 1, start, view.plotRect);
    t.deepEqual(info(), [], `${name}: nothing to say at the start`);
    let notches = 0;
    for (let i = 0; i < 400; i++) {
      const before = span(view.viewport.xRange);
      view.zoomAt(NOTCH, px, py);
      if (span(view.viewport.xRange) < before * 0.999) notches++;
    }
    t.ok(notches < 400, `${name}: stopped after ${notches} notches`);
    const { xRange, yRange } = view.viewport;
    const least = Math.min(span(xRange), span(yRange));
    t.ok(least > 0.99e-12 && least < 1.01e-12, `${name}: ${least} wide`);
    const at = canvasToData(px, py, view.viewport, view.plotRect);
    t.ok(
      at.every(v => Math.abs(v - 1) < 1e-14),
      `${name}: the anchor holds: ${at}`
    );
    const found = info();
    t.equal(found.length, 1, `${name}: one info`);
    t.match(found[0]?.message ?? '', /^the zoom stops here: .* 1e-12 of its distance/);

    for (let i = 0; i < notches; i++) view.zoomAt(1 / NOTCH, px, py);
    const back = dataToCanvas(start.xRange[0], start.yRange[0], view.viewport, view.plotRect);
    const want = dataToCanvas(start.xRange[0], start.yRange[0], start, view.plotRect);
    // The last notch in was cut short, so as many out end less than one further out.
    const off = Math.hypot(back[0] - want[0], back[1] - want[1]);
    t.ok(
      off < 0.1 * Math.max(view.plotRect.width, view.plotRect.height),
      `${name}: back, ${off} px`
    );
    t.deepEqual(info(), [], `${name}: and the info is gone`);
  }
  t.end();
});

test('2579: a zoom out stops at a finite view, and turns back', t => {
  const { plot, view, info } = setUp({ 'x-range': [-5, 5], 'y-range': [-3, 3] });
  for (let i = 0; i < 9000; i++) view.zoomAt(1 / NOTCH, 200, 100);
  const { xRange, yRange } = view.viewport;
  t.ok([...xRange, ...yRange].every(Number.isFinite), `${xRange} ${yRange}`);
  t.ok(Math.max(span(xRange), span(yRange)) <= 1.01e300, 'no wider than 1e300');
  t.ok(Math.abs(span(yRange) / span(xRange) - 0.6) < 1e-9, 'the scales keep their ratio');
  t.match(info()[0]?.message ?? '', /1e\+300 wide/);
  const saved = plot.getView() as unknown as Record<string, number[]>;
  t.ok([...saved['x-range'], ...saved['y-range']].every(Number.isFinite), 'saved as numbers');
  view.zoomAt(2, 200, 100);
  t.ok(span(view.viewport.xRange) < span(xRange) * 0.51, 'a zoom in works');
  t.deepEqual(info(), [], 'and the info is gone');
  t.end();
});

test('2579: one axis, and a pan on a limit', t => {
  const { view } = setUp({ 'x-range': [1, 2], 'y-range': [0, 1] });
  for (let i = 0; i < 400; i++) view.zoomAxisAt('x', NOTCH, 200, 100);
  const x = span(view.viewport.xRange);
  t.ok(x > 0.99e-12 && x < 2.01e-12, `x stops: ${x}`);
  t.deepEqual(view.viewport.yRange, [0, 1], 'y is as it was');
  const [lo] = view.viewport.xRange;
  view.pan(-100, 0);
  t.ok(view.viewport.xRange[0] > lo, 'a pan away from 0 still moves');
  t.end();
});

test('2579: a written range past a limit is an error that names it, and is clamped', t => {
  for (const [key, range, limit] of [
    ['x-range', [-1e308, 1e308], /too wide .* 1e\+300/],
    ['y-range', [-1e308, 1e308], /too wide .* 1e\+300/],
    ['x-range', [1, 1.0000000000000002], /too narrow .* 1e-12/],
    ['x-range', [1e16, 1e16 + 16], /too narrow .* 10000,/],
  ] as const) {
    const { plot, view } = setUp({ [key]: range });
    const name = `${key} ${range}`;
    const errors = plot.diagnostics().filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${name}: one error`);
    t.deepEqual(errors[0]?.path, ['view', key], `${name}: on the range`);
    t.match(errors[0]?.message ?? '', limit, errors[0]?.message);
    const drawn = key === 'x-range' ? view.viewport.xRange : view.viewport.yRange;
    t.ok(span(drawn) > 0 && span(drawn) <= 1.01e300, `${name}: draws ${drawn}`);
  }
  const tiny = setUp({ 'x-range': [-1, 1], aspect: 1e-320 });
  const { yRange } = tiny.view.viewport;
  t.ok(yRange.every(Number.isFinite), `an aspect that overflows: ${yRange}`);
  t.equal(tiny.info().length, 1, 'says where it stopped');
  t.end();
});

test('2579: a view on a limit can be saved and set again', t => {
  const one = setUp({ 'x-range': [0, 2], 'y-range': [0, 2] });
  for (let i = 0; i < 400; i++) one.view.zoomAt(NOTCH, 300, 200);
  for (let i = 0; i < 20; i++) one.view.pan(-200, 150);
  const saved = one.plot.getView();
  const two = setUp(saved);
  t.deepEqual(
    two.plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  t.deepEqual(two.plot.getView(), saved, 'the same view');
  t.end();
});

// ---- A canvas past the GPU's largest texture (ticket 2606) ----

test('2606: the pixel ratio is that of the screen, or what fits the largest canvas, and a lower one is said', t => {
  const w = (globalThis as unknown as { window: { devicePixelRatio: number } }).window;
  const was = w.devicePixelRatio;
  w.devicePixelRatio = 3;
  const sized = (width: number, height: number, most?: number) => {
    const container = { getBoundingClientRect: () => ({ width, height }) };
    const view = new View(container as unknown as HTMLElement);
    if (most !== undefined) view.maxCanvasPx = most;
    view.measure();
    return view;
  };
  for (const [width, height, dpr] of [
    [800, 600, 3],
    [2730, 600, 3],
    [2740, 600, 8192 / 2740],
    [600, 2740, 8192 / 2740],
    [20000, 100, 8192 / 20000],
  ]) {
    const view = sized(width, height, 8192);
    t.equal(view.dpr, dpr, `${width} by ${height}`);
    t.ok(Math.round(Math.max(width, height) * view.dpr) <= 8192, 'fits');
    t.equal(reducedRatioMessage(view) !== undefined, dpr < 3, 'said when lower, and only then');
  }
  t.equal(sized(20000, 100).dpr, 3, 'no limit known: the ratio of the screen');
  t.match(reducedRatioMessage(sized(20000, 100, 8192)) ?? '', /14%.*60000.*8192/);
  w.devicePixelRatio = was;
  t.end();
});

// ---- A fixed size (ticket 2702) ----

test('2702: a fixed size is drawn at its own size and ratio, whatever the container and the screen', t => {
  const container = { getBoundingClientRect: () => ({ width: 333, height: 777 }) };
  const view = new View(container as unknown as HTMLElement);
  view.maxCanvasPx = 8192;
  view.fixedSize = { width: 1280, height: 720, pixelRatio: 1.5 };
  view.measure();
  t.deepEqual([view.cssWidth, view.cssHeight, view.dpr], [1280, 720, 1.5], 'the size asked for');
  t.deepEqual(
    [Math.round(view.cssWidth * view.dpr), Math.round(view.cssHeight * view.dpr)],
    [1920, 1080],
    'a 1080p canvas'
  );
  view.fixedSize = { width: 1280, height: 720, pixelRatio: 16 };
  view.measure();
  t.equal(view.dpr, 8192 / 1280, 'never past the largest texture');
  view.fixedSize = null;
  view.measure();
  t.deepEqual([view.cssWidth, view.cssHeight], [333, 777], 'the container again');
  t.end();
});
