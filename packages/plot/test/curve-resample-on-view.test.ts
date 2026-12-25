/**
 * Ticket 0070: an explicit curve resamples when the view outgrows its
 * samples — panned past the sampled window, or zoomed in far enough that
 * few samples remain on screen — and only then.
 *
 * GPU-free (make-plot.ts): `LineRenderer.setData` is spied on, per test
 * (`recordSetData`). The View is real, so pan/zoom/auto-fit behave as in
 * the browser. Each `frame()` call is what Plot's RAF render does: one
 * `setView` per layer.
 */

import './renderers.js';
import test from 'tape';
import { View } from '../src/render/view.js';
import type { Layer } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import { recordSetData, type Sample } from './record-set-data.js';
import '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

/** The latest points a curve layer sampled, recorded per test (ticket 0402). */
let last: Sample | null = null;
const recording = new WeakSet<test.Test>();

interface CurveLayer extends Layer {
  resampleCount: number;
  /** The wait for the view to rest (ticket 2575). */
  viewSamples: { settle: { pending: boolean; flush(): void } };
}

interface Harness {
  view: View;
  layer: CurveLayer;
  frame(): void;
}

/** A curve (sin(x) by default) with x pinned to [-5, 5] and y left to auto-fit. */
function setup(t: test.Test, value = 'y = sin(x)'): Harness {
  if (!recording.has(t)) {
    recording.add(t);
    last = null;
    recordSetData(t, s => (last = s));
  }
  const plot = makePlot<{ view: View; dataLayers: Map<string, Layer> }>({
    view: { xRange: [-5, 5] },
  });
  const { view } = plot;
  (plot as unknown as { reconcileLayers(c: Cell[]): void }).reconcileLayers([
    { id: 'curve', value } as Cell,
  ]);
  // Layers are keyed by cell id (ticket 0033).
  const layer = plot.dataLayers.get('curve') as CurveLayer;
  return { view, layer, frame: () => layer.setView(view) };
}

/** Samples cover the visible x range, and are y = sin(x). */
function coversView(view: View): boolean {
  if (!last || last.xs.length === 0) return false;
  const [xLo, xHi] = view.viewport.xRange;
  const s = last;
  const ok = s.xs.every((x, i) => Math.abs(s.ys[i] - Math.sin(x)) < 1e-9);
  return ok && s.xs[0] <= xLo && s.xs[s.xs.length - 1] >= xHi;
}

/** Number of samples whose x lies in the visible range. */
function samplesOnScreen(view: View): number {
  const [xLo, xHi] = view.viewport.xRange;
  return (last?.xs ?? []).filter(x => x >= xLo && x <= xHi).length;
}

const plotRectWidth = 640 - 48 - 12;

test('resample-on-view: the curve is sampled once on creation', t => {
  const h = setup(t);
  t.equal(h.layer.resampleCount, 1, 'one sample');
  t.notOk(h.layer.viewSamples.settle.pending, 'made for the view it is shown in: none to come');
  h.frame();
  t.equal(h.layer.resampleCount, 1, 'a frame with an unchanged view does not resample');
  t.ok(coversView(h.view), 'samples cover the view');
  t.end();
});

test('resample-on-view: panning any distance keeps the curve edge to edge', t => {
  const h = setup(t);
  // Drag right in 10px steps, one frame per step, for 100 screens.
  let frames = 0;
  for (let i = 0; i < 100 * (plotRectWidth / 10); i++) {
    h.view.pan(-10, 0);
    h.frame();
    frames++;
    if (!coversView(h.view)) {
      t.fail(`curve not edge to edge after ${frames} frames at ${h.view.viewport.xRange}`);
      t.end();
      return;
    }
  }
  t.pass(`curve covered the view on all ${frames} frames`);
  t.ok(h.view.viewport.xRange[0] > 900, `panned ~100 screens (x ≈ ${h.view.viewport.xRange[0]})`);
  // The window is one screen either side, so a resample buys ~one
  // screen of panning: about 100 resamples over 5800 frames.
  t.ok(
    h.layer.resampleCount <= 1 + 101,
    `resampled only when needed: ${h.layer.resampleCount} times in ${frames} frames`
  );
  t.end();
});

test('resample-on-view: a jump pan resamples at most once per frame', t => {
  const h = setup(t);
  h.view.pan(-1e5, 0);
  h.view.pan(-1e5, 0);
  h.view.pan(-1e5, 0);
  t.equal(h.layer.resampleCount, 1, 'view changes between frames do not resample by themselves');
  h.frame();
  t.equal(h.layer.resampleCount, 2, 'one resample in the next frame');
  t.ok(coversView(h.view), 'and it covers the view');
  h.frame();
  t.equal(h.layer.resampleCount, 2, 'no resample on the following frame');
  t.end();
});

test('resample-on-view: zooming in 1000× keeps the curve smooth', t => {
  const h = setup(t);
  const cx = 48 + plotRectWidth * 0.3; // zoom about x = -2
  for (let i = 0; i < 100; i++) {
    h.view.zoomAt(Math.pow(1000, 1 / 100), cx, 200);
    h.frame();
  }
  const [xLo, xHi] = h.view.viewport.xRange;
  t.ok(Math.abs(10 / (xHi - xLo) - 1000) < 1e-6, `zoomed in 1000× (width ${xHi - xLo})`);
  t.ok(coversView(h.view), 'samples cover the view');
  const n = samplesOnScreen(h.view);
  t.ok(n >= 800, `${n} samples across the screen`);
  t.ok(h.layer.resampleCount < 20, `resampled ${h.layer.resampleCount} times over 100 frames`);
  t.end();
});

test('resample-on-view: auto-fit of y does not fight the pan', t => {
  // y = x: the y extent differs in every window, so a resample that
  // reported it would show up in the fit.
  const h = setup(t, 'y = x');
  const fitted = h.view.viewport.yRange;
  t.ok(Math.abs(fitted[1] - 5.5) < 1e-2, `y auto-fitted to x on [-5, 5]: ${fitted}`);

  // Pan up a bit and across several screens; every resample happens.
  h.view.pan(0, 50);
  const panned = h.view.viewport.yRange;
  for (let i = 0; i < 50; i++) {
    h.view.pan(-40, 0);
    h.frame();
  }
  t.ok(h.layer.resampleCount > 1, 'resampled while panning');
  const after = h.view.viewport.yRange;
  t.ok(
    Math.abs(after[0] - panned[0]) < 1e-12 && Math.abs(after[1] - panned[1]) < 1e-12,
    'the y range stays where the user put it'
  );

  h.view.reset();
  const reset = h.view.viewport;
  t.deepEqual(reset.xRange, [-5, 5], 'reset returns x to the definition');
  t.ok(Math.abs(reset.yRange[1] - fitted[1]) < 1e-12, 'and y to the definition-time fit');
  t.end();
});

interface SampledLayer extends CurveLayer {
  lastSamples: { xs: Float64Array; ys: Float64Array; breakBefore: number[]; evals: number } | null;
}

test('resample-on-view: y = tan(x) breaks at its poles (0071)', t => {
  const h = setup(t, 'y = tan(x)');
  const s = (h.layer as SampledLayer).lastSamples;
  if (!s) return t.end(t.fail('no samples'));
  // The window is x ∈ [-15, 15]: poles at π/2 + kπ for k = -5..4.
  t.equal(s.breakBefore.length, 10, 'one break per pole in the sample window');
  const breaks = new Set(s.breakBefore);
  let crossing = 0;
  for (let i = 0; i + 1 < s.xs.length; i++) {
    if (breaks.has(i + 1)) continue;
    const k = Math.floor((s.xs[i] - Math.PI / 2) / Math.PI);
    const k2 = Math.floor((s.xs[i + 1] - Math.PI / 2) / Math.PI);
    if (k !== k2) crossing++;
  }
  t.equal(crossing, 0, 'no segment crosses a pole');

  // Cost of one resample through the compiled plan, for the ticket notes.
  const runs = 20;
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) {
    h.view.pan(-1e5, 0);
    h.frame();
  }
  const ms = (performance.now() - t0) / runs;
  t.comment(
    `tan(x) via the layer: ${ms.toFixed(2)} ms per resampling frame, ${(h.layer as SampledLayer).lastSamples?.evals} evaluations`
  );
  t.equal(h.layer.resampleCount, 1 + runs, 'one resample per jump-pan frame');
  t.end();
});

test('resample-on-view: auto-fit of y leaves out samples next to poles (0255)', t => {
  const tan = setup(t, 'y = tan(x)').view.viewport.yRange;
  t.ok(
    tan[1] > 2 && tan[1] < 10 && tan[0] < -2 && tan[0] > -10,
    `y = tan(x) fits to a few units: [${tan.map(v => v.toFixed(2))}]`
  );
  const inv = setup(t, 'y = 1/x').view.viewport.yRange;
  t.ok(inv[1] > 2 && inv[1] < 10, `y = 1/x fits to a few units: [${inv.map(v => v.toFixed(2))}]`);
  // No poles: the fit is the plain min/max (padded 5%), as before.
  const sin = setup(t, 'y = sin(x)').view.viewport.yRange;
  t.ok(Math.abs(sin[1] - 1.1) < 1e-3 && Math.abs(sin[0] + 1.1) < 1e-3, `sin(x): ${sin}`);
  // Steep but pole-free: the whole climb stays in the fit (to grid spacing).
  const exp = setup(t, 'y = exp(x)').view.viewport.yRange;
  const top = Math.exp(5) + 0.05 * (Math.exp(5) - Math.exp(-5));
  t.ok(Math.abs(exp[1] - top) < 1, `exp(x) reaches e^5: ${exp}`);
  t.end();
});

test('resample-on-view: zooming only the dependent axis resamples (0071)', t => {
  const h = setup(t, 'y = floor(x)');
  const before = h.layer.resampleCount;
  const [ylo, yhi] = h.view.viewport.yRange;
  const [cy, half] = [(ylo + yhi) / 2, (yhi - ylo) / 2];
  h.view.apply({ xRange: [-5, 5], yRange: [cy - half * 1.5, cy + half * 1.5] });
  h.frame();
  t.equal(h.layer.resampleCount, before, 'a 1.5× y zoom does not resample');
  h.view.apply({ xRange: [-5, 5], yRange: [-half * 10, half * 10] });
  h.frame();
  t.equal(h.layer.resampleCount, before + 1, 'a 10× y zoom out resamples');
  t.end();
});

test('resample-on-view: a view at rest is sampled for itself, whatever the way to it (2575)', t => {
  const value = 'y = sin(100 * x)';
  const end = { xRange: [-1, 5.6], yRange: [-0.9, 0.8] } as const;
  const rest = (h: Harness) => {
    h.layer.viewSamples.settle.flush();
    h.frame();
    return { xs: [...last!.xs], ys: [...last!.ys] };
  };
  const fresh = setup(t, value);
  fresh.view.apply(end as never);
  fresh.frame();
  const want = rest(fresh);

  const h = setup(t, value);
  const before = h.layer.resampleCount;
  const start = h.view.viewport;
  const mix = (a: readonly number[], b: readonly number[], s: number) =>
    a.map((v, k) => v + (b[k] - v) * s);
  for (let i = 1; i <= 20; i++) {
    h.view.apply({
      xRange: mix(start.xRange, end.xRange, i / 20),
      yRange: mix(start.yRange, end.yRange, i / 20),
    } as never);
    h.frame();
  }
  t.equal(h.layer.resampleCount, before, 'a zoom by 1.5 in progress: no samples');
  t.ok(h.layer.viewSamples.settle.pending && h.layer.busy?.(), 'the plot is not idle yet');
  t.deepEqual(rest(h), want, 'at rest: the samples of a plot that started there');
  t.equal(h.layer.resampleCount, before + 1, 'made once');
  h.frame();
  t.equal(h.layer.resampleCount, before + 1, 'and kept');
  t.notOk(h.layer.viewSamples.settle.pending, 'nothing left to wait for');
  t.end();
});
