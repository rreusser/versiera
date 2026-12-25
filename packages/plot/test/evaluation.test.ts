/**
 * Ticket 0852 (D42 W1–W5): the plot computes implicit curves through
 * the evaluation client; ticket 2754, parametric curves, families, flows
 * and regions. A stub plot (no GPU) with a worker that is one
 * end of an in-process `MessageChannel`, served by `serveEvaluation`. The
 * start of a frame is `frame()`: what `render` does before the layers
 * draw (the flush, then each layer's `setView`).
 */

import './renderers.js';
import test from 'tape';
import { serveEvaluation, type WorkerLike } from '@versiera/core/worker';
import type { MessageEventLike } from '@versiera/core/worker';
import type { Evaluation, EvaluationClient } from '@versiera/core/worker';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';
import { createPlotEvaluation, type EvaluationSetting } from '../src/declarative/evaluation.js';
import { drawFrames } from './make-plot.js';
import { newLog, stubPlot, type Internals } from './gpu-stub.js';
import type { View } from '../src/render/view.js';
import type { CurveOutput, SetOutput } from '@versiera/core/evaluator';

interface Inside {
  evaluation: Evaluation;
  client: EvaluationClient | null;
  context: { registry: Parameters<typeof createPlotEvaluation>[1]['registry'] };
  view: View;
  publishDiagnostics(): void;
}
type Stubbed = Plot & Internals & Inside;

/** `serveEvaluation` across a channel, as a worker factory that counts. */
function channelWorker() {
  let started = 0;
  let runs = 0;
  const closers: (() => void)[] = [];
  const factory = (): WorkerLike => {
    started++;
    const { port1, port2 } = new MessageChannel();
    serveEvaluation({ port: port1 });
    port2.start();
    const close = () => {
      port1.close();
      port2.close();
    };
    closers.push(close);
    return {
      postMessage: (m, transfer) => {
        if ((m as { type?: string }).type === 'run') runs++;
        port2.postMessage(m, transfer);
      },
      addEventListener: (type: string, listener: (event: MessageEventLike) => void) =>
        port2.addEventListener(type, listener),
      terminate: close,
    };
  };
  return {
    factory,
    started: () => started,
    runs: () => runs,
    close: () => closers.forEach(c => c()),
  };
}

/** A stub plot with the evaluation `setting` makes; `landed` counts the results that arrive. */
function plotWith(setting: EvaluationSetting, now?: () => number, libraries = []) {
  const plot = stubPlot(newLog()) as Stubbed;
  const counts = { landed: 0 };
  plot.evaluation = createPlotEvaluation(setting, {
    registry: plot.context.registry,
    libraries,
    onLanded: () => counts.landed++,
    ...(now ? { now } : {}),
  });
  return { plot, counts };
}

/** The start of a frame, as `render` does it. */
function frame(plot: Stubbed): void {
  if (plot.client?.flush()) plot.publishDiagnostics();
  for (const layer of plot.dataLayers.values()) layer.setView(plot.view);
}

/** Wait for `pass()`, polling the event loop. */
async function until(pass: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    if (pass()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error(`waited too long for ${what}`);
}

/** A result has landed since `counts.landed` was `was`; then a frame. */
async function landed(plot: Stubbed, counts: { landed: number }, was = counts.landed) {
  await until(() => counts.landed > was, 'a result');
  frame(plot);
}

const layerOf = (plot: Stubbed, id: string) => plot.dataLayers.get(id) as ImplicitCurveLayer;

/** The worst |hypot(x, y) − r| over the contour's points. */
function radiusError(layer: ImplicitCurveLayer, r: number): number {
  const c = layer.lastContour!;
  let worst = 0;
  for (let i = 0; i < c.xs.length; i++) {
    worst = Math.max(worst, Math.abs(Math.hypot(c.xs[i], c.ys[i]) - r));
  }
  return worst;
}

/** A circle with a slider for its radius, in a written view: no box to fit. */
const circle = (r = 1): PlotSpec =>
  ({
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [
      { id: 'r', value: `r := ${r}`, slider: { min: 0.1, max: 3 } },
      { id: 'c', value: 'x^2 + y^2 = r^2' },
    ],
  }) as unknown as PlotSpec;

/** A clock that moves `step` ms each time it is read. */
function clock(step: number) {
  let t = 0;
  const c = { step, now: () => (t += c.step) };
  return c;
}

test("0852: 'main', and the default with libraries, construct no Worker", t => {
  const g = globalThis as { Worker?: unknown };
  const before = g.Worker;
  let made = 0;
  g.Worker = class {
    constructor() {
      made++;
    }
    postMessage() {}
    addEventListener() {}
  };
  try {
    const library = { name: 'extra' } as never;
    for (const [name, setting, libraries] of [
      ['main', 'main', []],
      ['auto with a library', 'auto', [library]],
    ] as const) {
      // Each run costs 10 ms: past the threshold, a worker would be asked for.
      const { plot } = plotWith(setting, clock(10).now, libraries as never);
      plot.set(circle());
      for (let k = 1; k <= 3; k++) plot.setValue('r', 1 + k / 10);
      t.equal(made, 0, `${name}: no Worker`);
      t.ok(radiusError(layerOf(plot, 'c'), 1.3) < 1e-6, `${name}: drawn on the main thread`);
      t.equal(
        plot.describe('c')?.evaluation,
        undefined,
        `${name}: describe says nothing of a worker`
      );
    }
    const { plot } = plotWith('auto', clock(10).now);
    plot.set(circle());
    plot.setValue('r', 1.5);
    t.equal(made, 1, 'auto, no library, a costly stage: the plot starts its worker');
    plot.evaluation.destroy();
  } finally {
    g.Worker = before;
  }
  t.end();
});

test('0852: inlineMs 0, an implicit curve in the worker', async t => {
  const worker = channelWorker();
  const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(circle());
  const layer = layerOf(plot, 'c');
  t.equal(worker.started(), 1, 'the worker was started');
  t.equal(layer.lastContour, null, 'no geometry before the answer');
  t.ok(plot.client!.waiting(), 'the plot waits');
  t.deepEqual(
    [plot.describe('c')?.evaluation, plot.describe('c')?.pending],
    [undefined, true],
    'describe: pending'
  );
  await landed(plot, counts);
  t.ok(radiusError(layer, 1) < 1e-6, 'after the flush: the unit circle');
  t.notOk(plot.client!.waiting(), 'nothing to wait for');
  t.deepEqual(
    [plot.describe('c')?.evaluation, plot.describe('c')?.pending],
    ['worker', undefined],
    'describe: worker'
  );

  // A slider step keeps the old contour until its result is flushed.
  const old = layer.lastContour;
  plot.setValue('r', 2);
  t.equal(layer.lastContour, old, 'the step: the old contour stays');
  frame(plot);
  t.equal(layer.lastContour, old, 'and stays through a frame with no answer');
  await landed(plot, counts);
  t.ok(radiusError(layer, 2) < 1e-6, 'then the new one');

  // Three steps before any answer end on the last value's contour.
  const was = counts.landed;
  for (const r of [0.5, 0.7, 0.9]) plot.setValue('r', r);
  await until(() => {
    frame(plot);
    return !plot.client!.pending();
  }, 'the last answer');
  t.ok(counts.landed - was <= 3, `at most one answer per step landed: ${counts.landed - was}`);
  t.ok(radiusError(layer, 0.9) < 1e-6, 'three steps: the last value');

  // A replan during a request shows the new plan's contour only.
  plot.setValue('r', 1.1);
  t.ok(plot.client!.pending(), 'a request is out');
  plot.set(circle(2.5));
  await until(() => {
    frame(plot);
    return !plot.client!.pending();
  }, "the new plan's answer");
  await new Promise(resolve => setTimeout(resolve, 20));
  frame(plot);
  t.ok(radiusError(layer, 2.5) < 1e-6, "after the replan: the new plan's circle");

  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0852: whenIdle waits for the worker', async t => {
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(circle());
  const stop = drawFrames(plot, false, () => frame(plot));
  try {
    await plot.whenIdle();
    t.ok(radiusError(layerOf(plot, 'c'), 1) < 1e-6, 'idle once the contour is drawn');
  } finally {
    stop();
  }
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0852: by default the first contour is inline, the next in the worker', async t => {
  const worker = channelWorker();
  const time = clock(10);
  const { plot, counts } = plotWith({ worker: worker.factory }, time.now);
  plot.set(circle());
  const layer = layerOf(plot, 'c');
  t.ok(radiusError(layer, 1) < 1e-6, 'the first: drawn before set returns');
  t.equal(worker.started(), 0, 'no worker yet');
  plot.setValue('r', 2);
  t.equal(worker.started(), 1, 'it cost 10 ms: the next starts the worker');
  t.ok(radiusError(layer, 1) < 1e-6, 'and the old contour stays meanwhile');
  await landed(plot, counts);
  t.ok(radiusError(layer, 2) < 1e-6, 'the worker’s contour');
  t.equal(plot.describe('c')?.evaluation, 'worker', 'describe: worker');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0852: a fitted box is the same through the worker', async t => {
  const definition = (r: number) =>
    ({
      view: {},
      cells: [
        { id: 'r', value: `r := ${r}`, slider: { min: 1, max: 50 } },
        { id: 'c', value: '(x - 3)^2 + (y + 1)^2 = r^2' },
      ],
    }) as unknown as PlotSpec;
  const inline = plotWith('main').plot;
  inline.set(definition(5));
  inline.setValue('r', 40);

  const worker = channelWorker();
  const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(definition(5));
  await until(() => {
    frame(plot);
    return !plot.client!.pending();
  }, 'the first box and contour');
  plot.setValue('r', 40);
  await until(() => {
    frame(plot);
    return !plot.client!.pending();
  }, 'the second');
  void counts;
  t.deepEqual(plot.view.viewport.xRange, inline.view.viewport.xRange, 'the same x range');
  t.deepEqual(plot.view.viewport.yRange, inline.view.viewport.yRange, 'the same y range');
  const a = layerOf(plot, 'c').lastContour!;
  const b = layerOf(inline, 'c').lastContour!;
  t.deepEqual([...a.xs], [...b.xs], 'the same contour, x');
  t.deepEqual([...a.ys], [...b.ys], 'and y');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0852: after destroy, nothing from the worker reaches a layer', async t => {
  const worker = channelWorker();
  const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(circle());
  const layer = layerOf(plot, 'c');
  await landed(plot, counts);
  const shown = layer.lastContour;
  plot.setValue('r', 2);
  plot.evaluation.destroy();
  await new Promise(resolve => setTimeout(resolve, 50));
  frame(plot);
  t.equal(layer.lastContour, shown, 'the layer kept what it had');
  t.equal(counts.landed, 1, 'nothing landed after destroy');
  worker.close();
  t.end();
});

test('0852: a worker that cannot start: one info, and the picture of main', t => {
  const { plot } = plotWith({
    worker: () => {
      throw new Error('no workers here');
    },
    inlineMs: 0,
  });
  plot.set(circle());
  t.ok(radiusError(layerOf(plot, 'c'), 1) < 1e-6, 'drawn on the main thread');
  frame(plot);
  plot.publishDiagnostics();
  const infos = plot.diagnostics().filter(d => /main thread/.test(d.message));
  t.equal(infos.length, 1, 'one diagnostic');
  t.deepEqual(
    infos.map(d => [d.severity, d.cellId]),
    [['info', undefined]],
    `an info for the plot: ${infos[0]?.message}`
  );
  const main = plotWith('main').plot;
  main.set(circle());
  t.deepEqual(
    [...layerOf(plot, 'c').lastContour!.xs],
    [...layerOf(main, 'c').lastContour!.xs],
    'the same contour as main'
  );
  t.end();
});

test('0852: a replan that changes another cell does not contour an unchanged curve again', t => {
  const plot = plotWith('main').plot;
  const cells = (b: string) =>
    ({
      cells: [
        { id: 'c', value: 'sin(x * y) = 0.5' },
        { id: 'b', value: b },
      ],
    }) as PlotSpec;
  plot.set(cells('b := 1'));
  const layer = layerOf(plot, 'c');
  const n = layer.contourCount;
  plot.set(cells('b := 2'));
  frame(plot);
  t.equal(plot.dataLayers.get('c'), layer, 'the layer is kept');
  t.equal(layer.contourCount, n, 'and not contoured again');
  t.end();
});

test("0852: a flow's stop that changes with @time is published at the frame", t => {
  const plot = plotWith('main').plot as Stubbed & {
    evaluator: unknown;
    runHostValues(ev: unknown, time: number): void;
    publishBudget(ev: unknown): void;
  };
  plot.set({
    cells: [{ id: 'blow', value: '{ flow((x^2, 1), (@time - 1, 0), t) : 0 <= t <= 3 }' }],
  } as unknown as PlotSpec);
  const stops = () =>
    plot.diagnostics().filter(d => d.cellId === 'blow' && /blows up/.test(d.message));
  t.deepEqual(stops(), [], 'at @time 0 it starts at (−1, 0) and decays');
  const frameAt = (time: number) => {
    plot.runHostValues(plot.evaluator, time);
    for (const layer of plot.dataLayers.values()) layer.setView(plot.view);
    plot.publishBudget(plot.evaluator);
  };
  frameAt(2);
  t.match(stops()[0]?.message ?? '', /blows up near t = 1$/, 'at @time 2, from (1, 0): published');
  frameAt(0);
  t.deepEqual(stops(), [], 'and gone again at @time 0');
  t.end();
});

/** Frames until nothing is out to the worker. */
async function settled(plot: Stubbed, what: string): Promise<void> {
  await until(() => {
    frame(plot);
    return !plot.client!.pending();
  }, what);
}

interface SetLayer {
  lastSet: SetOutput | null;
  busy(): boolean;
  filled?: SetOutput | null;
  lines?: { viewSamples: { settle: { poke(): void } } };
}
const setLayerOf = (plot: Stubbed, id: string) => plot.dataLayers.get(id) as unknown as SetLayer;

/** The sets ticket 2754 moves, each with a slider `a`, in a written view. */
const SWEEPS: [string, string][] = [
  ['a parametric curve', '{ (a*cos(t), sin(t)) : 0 <= t <= 2*pi }'],
  ['a family', '{ (u*cos(v), a*u*sin(v)) : 0 <= u <= 2, v in -pi..pi..pi/5 }'],
  ['a flow', '{ flow((y, -sin(x) - a*y), (1, 0), t) : 0 <= t <= 10 }'],
  ['a region', '{ (x, y) : -a <= x <= a, 0 <= y <= 1 }'],
];
const sweep = (
  value: string,
  a: number,
  view: object = { 'x-range': [-3, 3], 'y-range': [-3, 3] }
) =>
  ({
    view,
    cells: [
      { id: 'a', value: `a := ${a}`, slider: { min: 0.1, max: 3 } },
      { id: 's', value },
    ],
  }) as unknown as PlotSpec;

test('2754: a set keeps its samples until the flush, then shows those of main', async t => {
  for (const [name, value] of SWEEPS) {
    const inline = plotWith('main').plot;
    inline.set(sweep(value, 1));
    const worker = channelWorker();
    const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
    plot.set(sweep(value, 1));
    const layer = setLayerOf(plot, 's');
    t.equal(layer.lastSet, null, `${name}: nothing before the answer`);
    await settled(plot, `${name}: the first answer`);
    t.equal(plot.describe('s')?.evaluation, 'worker', `${name}: describe says worker`);
    t.deepEqual(
      [...layer.lastSet!.xs],
      [...setLayerOf(inline, 's').lastSet!.xs],
      `${name}: main's`
    );

    const old = layer.lastSet;
    plot.setValue('a', 2);
    inline.setValue('a', 2);
    t.equal(layer.lastSet, old, `${name}: the step keeps the old samples`);
    if (layer.filled !== undefined) t.equal(layer.filled, old, `${name}: and the old fill`);
    await landed(plot, counts);
    await settled(plot, `${name}: the step's answers`);
    const want = setLayerOf(inline, 's').lastSet!;
    t.notEqual(layer.lastSet, old, `${name}: then new samples`);
    t.deepEqual([...layer.lastSet!.xs], [...want.xs], `${name}: main's, x`);
    t.deepEqual([...layer.lastSet!.ys], [...want.ys], `${name}: and y`);
    if (layer.filled !== undefined) {
      t.equal(layer.filled, layer.lastSet, `${name}: the fill changed with the outline`);
    }
    plot.evaluation.destroy();
    worker.close();
  }
  t.end();
});

test('2754: a fitted view is the same through the worker', async t => {
  const value = '{ (3 + a*cos(t), -1 + sin(t)) : 0 <= t <= 2*pi }';
  const inline = plotWith('main').plot;
  inline.set(sweep(value, 1, {}));
  inline.setValue('a', 2.5);
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(sweep(value, 1, {}));
  await settled(plot, 'the first');
  plot.setValue('a', 2.5);
  await settled(plot, 'the second');
  t.deepEqual(plot.view.viewport.xRange, inline.view.viewport.xRange, 'the same x range');
  t.deepEqual(plot.view.viewport.yRange, inline.view.viewport.yRange, 'the same y range');
  const a = setLayerOf(plot, 's').lastSet!;
  const b = setLayerOf(inline, 's').lastSet!;
  t.deepEqual([...a.xs], [...b.xs], 'the same samples, x');
  t.deepEqual([...a.ys], [...b.ys], 'and y');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('2754: with a member selected whose width reads `selected`, the sweep runs on the main thread', async t => {
  const definition = {
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0.1, max: 3 } },
      {
        id: 's',
        value: '{ (u*cos(v), a*u*sin(v)) : 0 <= u <= 2, v in -pi..pi..pi/5 }',
        display: { 'line-width': 'if(selected, 3, 1) * (1 + u)' },
      },
    ],
  } as unknown as PlotSpec;
  const widths = (plot: Stubbed) => {
    const r = (
      plot.dataLayers.get('s') as unknown as { renderer: { setData: (...a: unknown[]) => unknown } }
    ).renderer;
    const calls: Float64Array[] = [];
    const setData = r.setData.bind(r);
    r.setData = (...a: unknown[]) => {
      calls.push((a[3] as { width: Float64Array }).width);
      return setData(...a);
    };
    return calls;
  };
  const inline = plotWith('main').plot;
  inline.set(definition);
  const want = widths(inline);
  inline.select('s', 2);
  inline.setValue('a', 2);

  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(definition);
  await settled(plot, 'the first');
  const got = widths(plot);
  plot.select('s', 2);
  const runs = worker.runs();
  plot.setValue('a', 2);
  t.equal(worker.runs(), runs, 'the worker receives no run');
  t.equal(plot.describe('s')?.evaluation, undefined, 'describe names no worker');
  t.deepEqual([...got.at(-1)!], [...want.at(-1)!], "the widths are main's, at once");
  t.ok(
    got.at(-1)!.some(w => w > 3),
    'the selected member is drawn wide'
  );
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test("2754: a region is busy while its boundary waits for the view's rest", t => {
  const { plot } = plotWith('main');
  plot.set(sweep(SWEEPS[3][1], 1));
  const layer = setLayerOf(plot, 's');
  t.notOk(layer.busy(), 'idle');
  layer.lines!.viewSamples.settle.poke();
  t.ok(layer.busy(), 'busy while the boundary waits');
  t.end();
});

/** A layer's wait for the view's rest, made due now. */
const flushRest = (plot: Stubbed, id: string) =>
  (
    plot.dataLayers.get(id) as unknown as { viewSamples: { settle: { flush(): void } } }
  ).viewSamples.settle.flush();

test('0853: a pan that ends while its run is out is contoured again for the resting view', async t => {
  // Dashed: where its polyline starts depends on the view, so a contour
  // made for another view is made again once the view rests.
  const definition = {
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [{ id: 'c', value: 'sin(x) * sin(y) = 0.3', display: { 'line-dash': 'dashed' } }],
  } as unknown as PlotSpec;
  const pan = (plot: Stubbed) => {
    plot.view.pan(-400, 0);
    frame(plot);
    plot.view.pan(-10, 0);
    frame(plot);
  };
  const inline = plotWith('main').plot;
  inline.set(definition);
  pan(inline);
  flushRest(inline, 'c');
  frame(inline);

  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(definition);
  await settled(plot, 'the first');
  pan(plot);
  t.ok(plot.client!.pending(), 'a run is out when the view comes to rest');
  await settled(plot, 'the pan');
  flushRest(plot, 'c');
  await settled(plot, 'the rest');
  t.deepEqual(plot.view.viewport.xRange, inline.view.viewport.xRange, 'the same view');
  const a = layerOf(plot, 'c').lastContour!;
  const b = layerOf(inline, 'c').lastContour!;
  t.deepEqual([...a.xs], [...b.xs], "the picture at rest is main's, x");
  t.deepEqual([...a.ys], [...b.ys], 'and y');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

interface CurveLayer {
  lastSamples: CurveOutput | null;
  resampleCount: number;
}
const curveLayerOf = (plot: Stubbed, id: string) =>
  plot.dataLayers.get(id) as unknown as CurveLayer;

/** The explicit curves ticket 2755 moves, each with a slider `a`. */
const CURVES: [string, string][] = [
  ['a curve', 'y = a * sum(sin(k * x) / k, k in 1..40)'],
  ['a family', '{ y = a * sin(x + k / 2) : k in 1..5 }'],
];
const curve = (
  value: string,
  a: number,
  view: object = { 'x-range': [-3, 3], 'y-range': [-3, 3] }
) =>
  ({
    view,
    cells: [
      { id: 'a', value: `a := ${a}`, slider: { min: 0.1, max: 3 } },
      { id: 'c', value },
    ],
  }) as unknown as PlotSpec;

test('2755: an explicit curve keeps its samples until the flush, then shows those of main', async t => {
  for (const [name, value] of CURVES) {
    const inline = plotWith('main').plot;
    inline.set(curve(value, 1));
    const worker = channelWorker();
    const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
    plot.set(curve(value, 1));
    const layer = curveLayerOf(plot, 'c');
    t.equal(layer.lastSamples, null, `${name}: nothing before the answer`);
    await settled(plot, `${name}: the first answer`);
    t.equal(plot.describe('c')?.evaluation, 'worker', `${name}: describe says worker`);
    t.deepEqual(
      [...layer.lastSamples!.ys],
      [...curveLayerOf(inline, 'c').lastSamples!.ys],
      `${name}: main's`
    );
    if (name === 'a family') t.ok(layer.lastSamples!.members, `${name}: has members`);

    const old = layer.lastSamples;
    plot.setValue('a', 2);
    inline.setValue('a', 2);
    t.equal(layer.lastSamples, old, `${name}: the step keeps the old samples`);
    await landed(plot, counts);
    await settled(plot, `${name}: the step's answers`);
    const want = curveLayerOf(inline, 'c').lastSamples!;
    t.notEqual(layer.lastSamples, old, `${name}: then new samples`);
    t.deepEqual([...layer.lastSamples!.xs], [...want.xs], `${name}: main's, x`);
    t.deepEqual([...layer.lastSamples!.ys], [...want.ys], `${name}: and y`);
    plot.evaluation.destroy();
    worker.close();
  }
  t.end();
});

test('2755: a fitted view is the same through the worker', async t => {
  const value = 'y = 4 + a * sin(x)';
  const inline = plotWith('main').plot;
  inline.set(curve(value, 1, {}));
  inline.setValue('a', 2.5);
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(curve(value, 1, {}));
  await settled(plot, 'the first');
  plot.setValue('a', 2.5);
  await settled(plot, 'the second');
  t.deepEqual(plot.view.viewport.xRange, inline.view.viewport.xRange, 'the same x range');
  t.deepEqual(plot.view.viewport.yRange, inline.view.viewport.yRange, 'the same y range');
  const a = curveLayerOf(plot, 'c').lastSamples!;
  const b = curveLayerOf(inline, 'c').lastSamples!;
  t.deepEqual([...a.xs], [...b.xs], 'the same samples, x');
  t.deepEqual([...a.ys], [...b.ys], 'and y');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('2755: a replan with an equal key samples nothing, nor does the next frame', async t => {
  const cells = (b: string) =>
    ({
      view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
      cells: [
        { id: 'c', value: 'y = sin(3 * x)' },
        { id: 'b', value: b },
      ],
    }) as unknown as PlotSpec;
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(cells('b := 1'));
  await settled(plot, 'the first');
  const layer = curveLayerOf(plot, 'c');
  const n = layer.resampleCount;
  const runs = worker.runs();
  plot.set(cells('b := 2'));
  frame(plot);
  t.equal(plot.dataLayers.get('c'), layer as unknown, 'the layer is kept');
  t.equal(layer.resampleCount, n, 'not sampled again');
  t.equal(worker.runs(), runs, 'the worker receives no run');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('2755: with a member selected whose width reads `selected`, the curve runs on the main thread', async t => {
  const definition = {
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0.1, max: 3 } },
      {
        id: 'c',
        value: '{ y = a * sin(x + k / 2) : k in 1..5 }',
        display: { 'line-width': 'if(selected, 3, 1) * (1 + x^2)' },
      },
    ],
  } as unknown as PlotSpec;
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(definition);
  await settled(plot, 'the first');
  plot.select('c', 2);
  const runs = worker.runs();
  plot.setValue('a', 2);
  t.equal(worker.runs(), runs, 'the worker receives no run');
  t.equal(plot.describe('c')?.evaluation, undefined, 'describe names no worker');
  const inline = plotWith('main').plot;
  inline.set(definition);
  inline.select('c', 2);
  inline.setValue('a', 2);
  t.deepEqual(
    [...curveLayerOf(plot, 'c').lastSamples!.ys],
    [...curveLayerOf(inline, 'c').lastSamples!.ys],
    "main's samples, at once"
  );
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('2842: with a member selected whose width reads `selected`, the contour runs on the main thread', async t => {
  const definition = {
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0.1, max: 3 } },
      {
        id: 'c',
        value: '{ x^2 + y^2 = a * k : k in 1..3 }',
        display: { 'line-width': 'if(selected, 3, 1) * (1 + x^2)' },
      },
    ],
  } as unknown as PlotSpec;
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(definition);
  await settled(plot, 'the first');
  t.ok(layerOf(plot, 'c').lastContour?.members, 'a family');
  plot.select('c', 2);
  const runs = worker.runs();
  plot.setValue('a', 2);
  t.equal(worker.runs(), runs, 'the worker receives no run');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0853: a slider dragged faster than the worker answers draws each answer as it lands', async t => {
  const worker = channelWorker();
  const { plot, counts } = plotWith({ worker: worker.factory, inlineMs: 0 });
  plot.set(circle(1));
  await settled(plot, 'the first');
  const layer = layerOf(plot, 'c');
  plot.setValue('r', 1.5);
  // The step's answer arrives, and before the frame that draws it the
  // slider moves on: a newer request is out.
  const was = counts.landed;
  await until(() => counts.landed > was, 'the first step');
  plot.setValue('r', 2);
  frame(plot);
  t.ok(radiusError(layer, 1.5) < 1e-3, 'the older step is drawn as it lands');
  await settled(plot, 'the second step');
  t.ok(radiusError(layer, 2) < 1e-3, 'then the newer');
  plot.evaluation.destroy();
  worker.close();
  t.end();
});

test('0853: with the clock held, whenIdle waits for the frame at a time, worker runs included', async t => {
  const worker = channelWorker();
  const { plot } = plotWith({ worker: worker.factory, inlineMs: 0 });
  const held = plot as Stubbed & {
    evaluator: unknown;
    runHostValues(ev: unknown, time: number): void;
  };
  held.set({
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [{ id: 'c', value: 'x^2 + y^2 = (1 + @time)^2' }],
  } as unknown as PlotSpec);
  await settled(plot, 'the first');
  // Seek the held clock, as `capture({ time })` does: the frame's run is quiet.
  held.runHostValues(held.evaluator, 0.5);
  const stop = drawFrames(plot, false, () => frame(plot));
  try {
    t.ok(plot.client!.pending() && !plot.client!.waiting(), 'the run is out, and quiet');
    await plot.whenIdle();
    t.ok(radiusError(layerOf(plot, 'c'), 1.5) < 1e-3, "idle once the frame's curve is drawn");
  } finally {
    stop();
  }
  plot.evaluation.destroy();
  worker.close();
  t.end();
});
