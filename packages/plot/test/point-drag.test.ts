/**
 * Ticket 0494: drag a point to set the sliders it reads.
 *
 * The pure parts (`declarative/point-drag.ts`): which points are
 * draggable and on which axes, the hit test, the grab radius, and the
 * inversion of a drag to slider values (clamped, snapped to the step).
 * Then the gesture end to end on the stub device: synthetic pointer
 * events on the Plot's canvas drag a point, set its sliders through
 * `setValue` (the `value` event fires, `snapshot()` keeps the values),
 * do not pan, and build no shader module or pipeline.
 *
 * Ticket 0720 (the last tests): a point whose coordinates are computed
 * from sliders (`(2 * a, b)`, a polar point) drags them through
 * `solveDrag`.
 */

import './renderers.js';
import test from 'tape';
import { createBuiltinRealLibrary, createComplexLibrary, OperationRegistry } from '@versiera/core';
import { analyzeAndPlan, type CellInput } from '@versiera/core/analysis';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import {
  grabRadius,
  handleCursor,
  pickHandle,
  pointHandles,
  readAxis,
  roundToScreen,
  sliderValueAt,
  solveDrag,
  solvedPixelSizes,
  type SliderRange,
} from '../src/declarative/point-drag.js';
import { dataToCanvas } from '../src/render/viewport.js';
import type { View } from '../src/render/view.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import { newLog, settle, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import { RENDERERS, lazyRenderer, type RendererFactory } from '../src/plot-types/main.js';

function plan(cells: CellInput[]) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
  if (!r.value) throw new Error('no plan');
  return r.value.plan;
}

const SLIDERS: CellInput[] = [
  { id: 'a', source: 'a := 1', slider: { min: -3, max: 3 } },
  { id: 'b', source: 'b := 1', slider: { min: -3, max: 3 } },
];

/** Slot id → slider name, as the Plot builds it from its live sliders. */
const sliderOf = (p: ReturnType<typeof plan>) => (slot: string) => {
  const s = p.slots.find(x => x.id === slot);
  return s?.source.kind === 'slider' ? String(s.source.symbol).replace(/^def:/, '') : undefined;
};

test('1301: a point placed by view(u, v) drags its sliders; a fixed fraction has no handle', t => {
  const p = plan([
    ...SLIDERS,
    { id: 'direct', source: 'view(a, b)' },
    { id: 'P', source: 'P := view(a, b)' },
    { id: 'named', source: 'P' },
    { id: 'shifted', source: 'P + (0.5, 0)' },
    { id: 'fixed', source: 'view(0.9, 0.1)' },
  ]);
  const summary = pointHandles(p, sliderOf(p)).map(
    h => `${h.cellId} solve=${[...(h.solve ?? [])].sort().join(',')}`
  );
  t.deepEqual(
    summary,
    ['direct solve=a,b', 'named solve=a,b', 'shifted solve=a,b'],
    'each solves for a and b; the window is not a slider, so view(0.9, 0.1) is fixed'
  );
  t.end();
});

test('1341: a named point drags the sliders of its definition', t => {
  const p = plan([
    ...SLIDERS,
    { id: 'p', source: 'p := (a, b)' },
    { id: 'drawn', source: 'p' },
    { id: 'shifted', source: 'p + (1, 0)' },
    { id: 'uv', source: '(u, v) := p' },
    { id: 'swapped', source: '(v, u)' },
  ]);
  const summary = pointHandles(p, sliderOf(p)).map(
    h =>
      `${h.cellId} x=${h.x.editable ?? '-'} y=${h.y.editable ?? '-'}` +
      (h.solve ? ` solve=${h.solve.join(',')}` : '')
  );
  t.deepEqual(
    summary,
    ['drawn x=a y=b', 'shifted x=- y=b solve=b,a', 'swapped x=b y=a'],
    'the inlined definition keeps its sliders: p drags a and b, p + (1, 0) is (a + 1, b) and solves, (v, u) swaps them'
  );
  t.end();
});

test('0494: a coordinate that is a slider drags; a constant one is fixed', t => {
  const p = plan([
    ...SLIDERS,
    { id: 'P', source: '(a, b)' },
    { id: 'tracer', source: '(a, sin(a))' },
    { id: 'slide', source: '(a, 2)' },
    { id: 'scaled', source: '(2 * a, 1)' },
    { id: 'fixed', source: '(1, 2)' },
    { id: 'set', source: '{ (a, b), (b, a), (0, 0) }' },
  ]);
  const hs = pointHandles(p, sliderOf(p));
  const summary = hs.map(
    h =>
      `${h.cellId}[${h.index}] x=${h.x.editable ?? '-'} y=${h.y.editable ?? '-'}` +
      (h.solve ? ` solve=${h.solve.join(',')}` : '')
  );
  t.deepEqual(
    summary,
    [
      'P[0] x=a y=b',
      'tracer[0] x=a y=-',
      'slide[0] x=a y=-',
      'scaled[0] x=- y=- solve=a',
      'set[0] x=a y=b',
      'set[1] x=b y=a',
    ],
    'the point, the tracer (x only), the slide (x only), the computed point (ticket 0720) and the set elements that read sliders'
  );
  t.equal(hs[1].y.value.kind, 'slot', "the tracer's y is a derived slot, read for its position");
  t.deepEqual(
    pointHandles(p, sliderOf(p), new Set(['P'])).map(h => h.cellId),
    ['P'],
    'limited to the given cells'
  );
  t.deepEqual(
    pointHandles(p, () => undefined),
    [],
    'no slider, nothing draggable'
  );
  t.equal(handleCursor(hs[0]), 'move', 'both axes: move');
  t.equal(handleCursor(hs[1]), 'ew-resize', 'x only');
  t.equal(handleCursor({ x: { value: hs[1].y.value }, y: hs[1].x }), 'ns-resize', 'y only');
  t.end();
});

test('0494: the hit test takes the nearest point within its radius, the first on a tie', t => {
  const hs = [
    { px: 100, py: 100, radius: 7 },
    { px: 110, py: 100, radius: 7 },
    { px: 100, py: 100, radius: 7 },
  ];
  t.equal(pickHandle(hs, 103, 100), 0, 'nearer the first');
  t.equal(pickHandle(hs, 108, 101), 1, 'nearer the second');
  t.equal(pickHandle(hs, 100, 100), 0, 'a tie: the first listed (drawn on top)');
  t.equal(pickHandle(hs, 100, 108), null, 'outside every radius');
  t.equal(pickHandle([], 0, 0), null, 'nothing to pick');
  t.equal(grabRadius(6, false), 7, 'a 6 px marker: its radius plus 4 px for a mouse');
  t.equal(grabRadius(2, false), 6, 'a tiny marker still catches a mouse within 6 px');
  t.equal(grabRadius(6, true), 20, 'a finger gets at least 20 px');
  t.equal(grabRadius(40, true), 32, 'a big marker: its radius plus 12 px for a finger');
  t.end();
});

test('0494: a drag sets a slider within its range and on its step', t => {
  t.equal(sliderValueAt(0.37, { min: -3, max: 3 }), 0.37, 'no step: the value itself');
  t.equal(sliderValueAt(7, { min: -3, max: 3 }), 3, 'clamped to max');
  t.equal(sliderValueAt(-9, { min: -3, max: 3 }), -3, 'clamped to min');
  t.equal(sliderValueAt(0.37, { min: -3, max: 3, step: 0.5 }), 0.5, 'snapped to the step');
  t.equal(sliderValueAt(0.3, { min: 0, max: 1, step: 0.1 }), 0.3, 'no float noise (0.1 · 3)');
  t.equal(sliderValueAt(2.6751, { min: 0, max: 5, step: 0.01 }), 2.68, '2.675 with step 0.01');
  t.equal(sliderValueAt(3e-7, { min: 0, max: 1e-6, step: 1e-7 }), 3e-7, 'a step with an exponent');
  t.equal(sliderValueAt(1.2, { min: 0.25, max: 1.1, step: 0.5 }), 0.75, 'the top reachable step');
  t.equal(sliderValueAt(0.6, { min: 0.25, max: 1.1, step: 0.5 }), 0.75, 'steps count from min');
  // 2595: what 12 digits lost.
  const third = { min: 0, max: 1, step: 1 / 3 };
  t.equal(sliderValueAt(0.3, third), 1 / 3, 'a step of 1/3, to the last bit');
  t.equal(sliderValueAt(1, third), 1, 'its maximum is not passed');
  t.equal(sliderValueAt(1e12 + 3, { min: 0, max: 2e12, step: 1 }), 1e12 + 3, '1e12 + 3 stays');
  t.equal(
    sliderValueAt(1700000000123, { min: 0, max: 2e12, step: 1 }),
    1700000000123,
    'a timestamp in milliseconds stays'
  );
  t.equal(sliderValueAt(1e9, { min: 0, max: 3e9, step: 1e9 / 3 }), 1e9, 'a large step of thirds');
  t.end();
});

test('2420: a dragged value is rounded to the screen precision; a step wins', t => {
  t.equal(roundToScreen(1.2500000000000002, 0.013), 1.25, 'float noise is gone');
  t.equal(roundToScreen(1.0024718, 0.0013), 1.002, 'pixels 0.0013 apart: three decimals');
  t.equal(roundToScreen(1.0024718, 0.001), 1.002, 'a pixel of exactly 0.001: three decimals');
  t.equal(roundToScreen(-0.0004, 0.01), 0, 'no negative zero');
  t.equal(roundToScreen(1234.567, 37), 1230, 'coarser than one: tens');
  t.equal(roundToScreen(0.1 + 0.2, 1e-4), 0.3, 'prints as the decimal it is');
  t.equal(roundToScreen(1.234, 0), 1.234, 'no pixel size: the value itself');
  t.equal(roundToScreen(1.234, NaN), 1.234, 'a pixel that is not finite: the value itself');
  t.equal(roundToScreen(1e20, 1e-12), 1e20, 'finer than the double holds: the value itself');
  const free = { min: -Infinity, max: Infinity };
  t.equal(sliderValueAt(0.123456, free, 0.004), 0.123, 'no step: rounded to the pixel');
  t.equal(sliderValueAt(2.9996, { min: -3, max: 3 }, 0.004), 3, 'rounded, then clamped');
  t.equal(sliderValueAt(3.14159, { min: 0, max: 3.14159 }, 0.004), 3.14159, 'max is kept');
  t.equal(
    sliderValueAt(0.37, { min: -3, max: 3, step: 0.5 }, 0.004),
    0.5,
    'a declared step wins over the pixel'
  );
  // A polar point at r = 2: one CSS px per data unit along both axes.
  const sizes = solvedPixelSizes(
    {
      at: ([r, a]) => [r * Math.cos(a), r * Math.sin(a)],
      ranges: [free, free],
      scale: [100, 100],
    },
    [2, Math.PI / 4],
    2,
    1
  );
  t.ok(Math.abs(sizes[0] - 1 / 200) < 1e-6, `r: 1/200 per device px (${sizes[0]})`);
  t.ok(Math.abs(sizes[1] - 1 / 400) < 1e-6, `the angle: 1/400 at r = 2 (${sizes[1]})`);
  const held = solvedPixelSizes(
    { at: ([a]) => [0 * a, 0], ranges: [free], scale: [100, 100] },
    [1],
    1,
    0.25
  );
  t.deepEqual(held, [0.25], 'a value that does not move the point takes the fallback');
  // Ticket 2664: the foot of a ladder, at and near the ends of its travel.
  const turn = { min: 0, max: 6.28318530718 };
  for (const [what, range] of [
    ['in a range', turn],
    ['with none', { min: -Infinity, max: Infinity }],
  ] as const)
    for (const off of [0, 1e-9, 1e-5, 1e-3]) {
      const at = ([a]: readonly number[]): [number, number] => [2 * Math.cos(a), 0];
      const v = Math.PI + off;
      const [size] = solvedPixelSizes({ at, ranges: [range], scale: [150, 150] }, [v], 2, 1);
      const set = sliderValueAt(v, range, size);
      const px = Math.abs(at([set])[0] - at([v])[0]) * 300;
      t.ok(px <= 1, `${what}, ${off} past the end: ${set}, ${px.toFixed(2)} px off`);
    }
  t.end();
});

// ---- The gesture, end to end on the stub device ----

type Handler = (e: Record<string, unknown>) => void;

function setUp(spec: PlotSpec): {
  plot: Plot & Internals;
  log: GpuLog;
  view: View;
  canvas: { style: Record<string, string> };
  fire: (type: string, x: number, y: number, pointerType?: string, id?: number) => number;
  at: (x: number, y: number) => [number, number];
} {
  const log = newLog();
  const plot = stubPlot(log);
  const internals = plot as unknown as Record<string, unknown>;
  const handlers = new Map<string, Handler[]>();
  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    parentElement: null,
    offsetLeft: 0,
    offsetTop: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    addEventListener: (type: string, fn: Handler) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    removeEventListener: (type: string, fn: Handler) => {
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter(h => h !== fn)
      );
    },
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
  };
  internals.canvas = canvas;
  // Attach gestures on `set`, as a real Plot does.
  internals.detachInteractions = null;
  plot.set(spec);
  const view = internals.view as View;
  const fire = (type: string, x: number, y: number, pointerType = 'mouse', id = 1) => {
    let prevented = 0;
    for (const h of handlers.get(type) ?? []) {
      h({
        button: 0,
        pointerId: id,
        pointerType,
        clientX: x,
        clientY: y,
        shiftKey: false,
        preventDefault: () => prevented++,
      });
    }
    return prevented;
  };
  const at = (x: number, y: number) => dataToCanvas(x, y, view.viewport, view.plotRect);
  return { plot, log, view, canvas, fire, at };
}

const DRAG_SPEC = {
  view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
  cells: [
    { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } },
    { id: 'b', value: 'b := 1', slider: { min: -2, max: 2, step: 0.5 } },
    { id: 'P', value: '(a, b)', display: { 'point-size': 10 } },
    { id: 'field', value: 'x * a + y * b' },
  ],
} as unknown as PlotSpec;

test('0494: dragging a point sets its sliders, fires value, does not pan, builds nothing', t => {
  const s = setUp(DRAG_SPEC);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const events: string[] = [];
  s.plot.on('value', e => events.push(`${e.name}=${e.value}`));
  const selected: unknown[] = [];
  s.plot.on('select', hit => selected.push(hit && [hit.cellId, hit.member]));
  const before = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  const viewBefore = JSON.stringify(s.view.viewport);
  const [px, py] = s.at(1, 1);
  t.equal(s.canvas.style.touchAction, 'none', 'touch drags the canvas, not the page');

  // Hover: the point's cursor.
  s.fire('pointermove', px + 2, py - 1);
  t.equal(s.canvas.style.cursor, 'move', 'hovering the point shows the move cursor');
  s.fire('pointermove', px + 60, py);
  t.equal(s.canvas.style.cursor, 'grab', 'off the point: the pan cursor');

  // Grab 3 px right of the center; the offset is kept, so the point does not jump.
  t.equal(s.fire('pointerdown', px + 3, py), 0, 'the down is not canceled: it moves focus');
  t.equal(s.canvas.style.userSelect, 'none', 'and the drag selects no text');
  t.equal(s.canvas.style.cursor, 'grabbing', 'grabbing while dragging');
  const [tx, ty] = s.at(-1.25, 0.6);
  t.deepEqual(selected, [], 'a press alone selects nothing yet');
  s.fire('pointermove', px + 8, py);
  t.deepEqual(selected, [['P', 0]], 'its first move selects the point (ticket 2668)');
  events.length = 0;
  s.fire('pointermove', tx + 3, ty);
  s.fire('pointerup', tx + 3, ty);
  t.equal(selected.length, 1, 'once a drag');
  t.ok(Math.abs(s.plot.getValue('a')! - -1.25) < 1e-9, 'a follows x');
  t.equal(s.plot.getValue('b'), 0.5, "b follows y, snapped to b's step");
  t.deepEqual(events, ['a=' + s.plot.getValue('a'), 'b=0.5'], 'value fired once per slider');
  t.equal(JSON.stringify(s.view.viewport), viewBefore, 'the plot did not pan');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    before,
    '0 shader modules, 0 pipelines'
  );
  const snap = s.plot.snapshot() as { cells: { value: string }[] };
  t.equal(snap.cells[1].value, 'b := 0.5', 'snapshot keeps the dragged value');

  // Past the range: clamped, with no out-of-range warning.
  const [fx, fy] = s.at(9, 9);
  const [qx, qy] = s.at(s.plot.getValue('a')!, 0.5);
  s.fire('pointerdown', qx, qy);
  s.fire('pointermove', fx, fy);
  s.fire('pointerup', fx, fy);
  t.deepEqual([s.plot.getValue('a'), s.plot.getValue('b')], [3, 2], 'clamped to both ranges');
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity === 'warning'),
    [],
    'no clamp warning: the drag clamps first'
  );

  // Elsewhere, a drag pans as before, and selects nothing.
  s.plot.select(null);
  selected.length = 0;
  const [ex, ey] = s.at(-2, -2);
  s.fire('pointerdown', ex, ey);
  s.fire('pointermove', ex + 40, ey);
  s.fire('pointerup', ex + 40, ey);
  t.notEqual(JSON.stringify(s.view.viewport), viewBefore, 'a drag off the point pans');
  t.deepEqual(selected, [], 'and selects nothing');
  t.deepEqual([s.plot.getValue('a'), s.plot.getValue('b')], [3, 2], 'and sets nothing');
  t.end();
});

test('0494: touch drags a point; a second finger does not pinch it', t => {
  const s = setUp(DRAG_SPEC);
  const viewBefore = JSON.stringify(s.view.viewport);
  const [px, py] = s.at(1, 1);
  // A finger lands 12 px off a 10 px marker: within the touch radius.
  s.fire('pointerdown', px + 12, py, 'touch', 7);
  s.fire('pointerdown', px + 200, py + 100, 'touch', 8);
  const [tx, ty] = s.at(2, -1);
  s.fire('pointermove', px + 220, py + 120, 'touch', 8);
  s.fire('pointermove', tx + 12, ty, 'touch', 7);
  s.fire('pointerup', tx + 12, ty, 'touch', 7);
  s.fire('pointerup', px + 220, py + 120, 'touch', 8);
  t.ok(Math.abs(s.plot.getValue('a')! - 2) < 1e-9, 'a = 2');
  t.equal(s.plot.getValue('b'), -1, 'b = -1');
  t.equal(JSON.stringify(s.view.viewport), viewBefore, 'no pan or pinch');
  t.end();
});

test('0494: only points with a slider coordinate drag; draggable: false opts out', t => {
  const spec = (draggable?: boolean) =>
    ({
      view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
      interactions: [],
      cells: [
        { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } },
        { id: 'fixed', value: '(-1, -1)' },
        {
          id: 'P',
          value: '(a, sin(a))',
          ...(draggable === undefined ? {} : { display: { 'point-draggable': draggable } }),
        },
      ],
    }) as unknown as PlotSpec;

  const s = setUp(spec());
  t.equal(
    s.canvas.style.touchAction,
    'none',
    'with interactions: [], a draggable point still drags'
  );
  const [fx, fy] = s.at(-1, -1);
  s.fire('pointermove', fx, fy);
  t.equal(s.canvas.style.cursor, '', 'a constant point: no drag cursor');
  const [px, py] = s.at(1, Math.sin(1));
  s.fire('pointermove', px, py);
  t.equal(s.canvas.style.cursor, 'ew-resize', 'the tracer drags along x only');
  const [tx] = s.at(-2, 0);
  s.fire('pointerdown', px, py);
  s.fire('pointermove', tx, py + 50);
  s.fire('pointerup', tx, py + 50);
  t.ok(Math.abs(s.plot.getValue('a')! - -2) < 1e-9, 'a follows x; the vertical move is ignored');

  const off = setUp(spec(false));
  t.notOk(off.canvas.style.touchAction, 'draggable: false and interactions: [] attach nothing');
  const [ox, oy] = off.at(1, Math.sin(1));
  off.fire('pointerdown', ox, oy);
  off.fire('pointermove', ox + 50, oy);
  off.fire('pointerup', ox + 50, oy);
  t.equal(off.plot.getValue('a'), 1, 'not dragged');
  t.end();
});

test('0494: a points layer that loads after the set still drags (lazy renderer)', async t => {
  const real = RENDERERS.points;
  const create = real.create!;
  let arrive: (f: RendererFactory) => void = () => {};
  const arrived = new Promise<RendererFactory>(resolve => (arrive = resolve));
  RENDERERS.points = lazyRenderer(() => arrived);
  try {
    const s = setUp(DRAG_SPEC);
    t.equal(s.plot.dataLayers.has('P'), false, 'no points layer while its module loads');
    t.notOk(s.canvas.style.cursor === 'move', 'nothing to drag yet');
    arrive(create);
    await settle();
    t.ok(s.plot.dataLayers.has('P'), 'the layer arrived');
    const [px, py] = s.at(1, 1);
    const [tx, ty] = s.at(-1, -1);
    s.fire('pointerdown', px, py);
    s.fire('pointermove', tx, ty);
    s.fire('pointerup', tx, ty);
    t.deepEqual([s.plot.getValue('a'), s.plot.getValue('b')], [-1, -1], 'dragged');
  } finally {
    RENDERERS.points = real;
  }
  t.end();
});

// ---- Ticket 0720: computed coordinates ----

test('0720: a computed coordinate names the sliders it reads; the tracer keeps x-only', t => {
  const p = plan([
    ...SLIDERS,
    { id: 'r', source: 'r := 1', slider: { min: 0, max: 3 } },
    { id: 't', source: 't := 0', slider: { min: -3.2, max: 3.2 } },
    { id: 'scaled', source: '(2 * a, b)' },
    { id: 'polar', source: '(r * cos(t), r * sin(t))' },
    { id: 'tracer', source: '(a, sin(a))' },
    { id: 'shear', source: '(a, a + b)' },
    { id: 'line', source: '(2 * a + 1, 1)' },
    { id: 'clock', source: '(sin(time), 1)' },
  ]);
  const hs = pointHandles(p, sliderOf(p));
  const by = new Map(hs.map(h => [h.cellId, h]));
  t.deepEqual(by.get('scaled')!.x.reads, ['a'], '2 * a reads a');
  t.deepEqual(by.get('scaled')!.solve, ['b', 'a'], '(2 * a, b) solves for b and a');
  t.deepEqual(by.get('polar')!.solve, ['r', 't'], 'the polar point solves for r and t');
  t.equal(by.get('tracer')!.solve, undefined, 'the tracer: x drives a (ticket 0494)');
  t.deepEqual(by.get('shear')!.solve, ['a', 'b'], '(a, a + b): b is not a coordinate');
  t.deepEqual(by.get('line')!.solve, ['a'], 'an affine coordinate');
  t.equal(handleCursor(by.get('line')!), 'ew-resize', 'its y is fixed');
  t.equal(handleCursor(by.get('polar')!), 'move', 'both axes move');
  t.notOk(by.has('clock'), 'a point that reads only time does not drag');
  t.end();
});

const R2: SliderRange[] = [
  { min: -3, max: 3 },
  { min: -3, max: 3 },
];
const POLAR: SliderRange[] = [
  { min: 0, max: 3 },
  { min: -Math.PI, max: Math.PI },
];
const polar = ([r, th]: readonly number[]): [number, number] => [
  r * Math.cos(th),
  r * Math.sin(th),
];
const near = (a: readonly number[], b: readonly number[], eps = 1e-6) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);

test('0720: solveDrag inverts an affine point and a polar point', t => {
  const scale = [50, 50] as const;
  const affine = solveDrag({
    at: ([a, b]) => [2 * a + 1, b],
    start: [0, 0],
    ranges: R2,
    target: [2, -0.5],
    scale,
  });
  t.ok(near(affine, [0.5, -0.5]), `(2a + 1, b) = (2, -0.5) at a = 0.5, b = -0.5: ${affine}`);
  const up = solveDrag({ at: polar, start: [1, 0], ranges: POLAR, target: [0, 2], scale });
  t.ok(near(up, [2, Math.PI / 2]), `polar (0, 2): r = 2, t = π/2: ${up}`);
  const out = solveDrag({ at: polar, start: [1, 0], ranges: POLAR, target: [5, 5], scale });
  t.ok(near(out, [3, Math.PI / 4], 1e-4), `past r's max: r = 3 on the pointer's ray: ${out}`);
  const origin = solveDrag({ at: polar, start: [0, 0], ranges: POLAR, target: [-1, 0.2], scale });
  t.ok(
    near(polar(origin), [-1, 0.2], 1e-6),
    `from r = 0, where t has no effect, another start reaches the pointer: ${origin}`
  );
  const fixed = solveDrag({
    at: ([a]) => [2 * a, 1],
    start: [0],
    ranges: [{ min: -3, max: 3 }],
    target: [1, -2],
    scale,
  });
  t.ok(near(fixed, [0.5]), `a fixed y does not pull x: ${fixed}`);
  const anisotropic = solveDrag({
    at: ([a]) => [a, a],
    start: [0],
    ranges: [{ min: -3, max: 3 }],
    target: [1, 0],
    scale: [100, 1],
  });
  t.ok(near(anisotropic, [(100 * 100) / (100 * 100 + 1)], 1e-6), 'the fit is measured in pixels');
  const nan = solveDrag({
    at: ([a]) => [Math.sqrt(a), 0],
    start: [1],
    ranges: [{ min: -3, max: 3 }],
    target: [1.5, 0],
    scale,
  });
  t.ok(near(nan, [2.25], 1e-6), `a NaN trial is never taken: ${nan}`);
  t.end();
});

test('2764: a slider with a step solves on its steps, where a point may be defined', t => {
  const scale = [50, 50] as const;
  const range = { min: 1, max: 8, step: 1 };
  const E = [2.338, 4.088, 5.521, 6.787, 7.944, 9.023, 10.04, 11.009];
  const level = (n: number) => (Number.isInteger(n) ? E[n - 1] : NaN);
  const nAt = (x: number, from: number, at = level) =>
    sliderValueAt(
      solveDrag({
        at: ([n]) => [at(n), at(n)],
        start: [from],
        ranges: [range],
        target: [x, x],
        scale,
      })[0],
      range
    );
  for (const from of [1, 3, 8]) {
    const got = E.map(x => nAt(x + 0.2, from));
    t.deepEqual(got, [1, 2, 3, 4, 5, 6, 7, 8], `defined at integers only, from n = ${from}`);
  }
  t.deepEqual([nAt(-5, 4), nAt(40, 4)], [1, 8], 'past either end: the end');
  t.equal(
    nAt(6.1, 2, n => Math.floor(n)),
    6,
    'a step function: the step under the pointer'
  );

  const ranges = [
    { min: 0, max: 1, step: 0.3 },
    { min: -3, max: 3 },
    { min: 0, max: 4, step: 2 },
  ];
  const off: string[] = [];
  const at = ([a, b, c]: readonly number[]): [number, number] => {
    if (![0, 0.3, 0.6, 0.9].includes(a) || ![0, 2, 4].includes(c)) off.push(`${a}, ${c}`);
    return [a + c, b];
  };
  const start = [0.9, 0, 0];
  const mixed = solveDrag({ at, start, ranges, target: [2.6, 1.5], scale });
  t.ok(
    near([mixed[0] + mixed[2], mixed[1]], [2.6, 1.5], 1e-5),
    `two steps and a free value: ${mixed}`
  );
  const sizes = solvedPixelSizes({ at, ranges, scale }, mixed, 2, 1);
  t.ok(near([sizes[1]], [0.01], 1e-6), `the free value keeps its pixel size: ${sizes[1]}`);
  t.deepEqual(off, [], 'the point is never read off the steps');
  t.end();
});

const SOLVE_SPEC = {
  view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
  cells: [
    { id: 'a', value: 'a := 0.5', slider: { min: -2, max: 2 } },
    { id: 'b', value: 'b := 1', slider: { min: -2, max: 2, step: 0.25 } },
    { id: 'r', value: 'r := 1', slider: { min: 0, max: 2.5 } },
    { id: 't', value: 't := 0', slider: { min: -3.2, max: 3.2 } },
    { id: 'P', value: '(2 * a, b)', display: { 'point-size': 10 } },
    { id: 'Q', value: '(r * cos(t), r * sin(t))', display: { 'point-size': 10 } },
    { id: 'F', value: '(2 * a, -2)', display: { 'point-size': 10 } },
    { id: 'field', value: 'x * a + y * b + r * t' },
  ],
} as unknown as PlotSpec;

test('0720: dragging computed points sets their sliders, fires value, builds nothing', t => {
  const s = setUp(SOLVE_SPEC);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const events: string[] = [];
  s.plot.on('value', e => events.push(e.name));
  const before = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  const viewBefore = JSON.stringify(s.view.viewport);

  // (2a, b) from (1, 1) to (-1.5, -0.5), grabbed 2 px off center.
  const [px, py] = s.at(1, 1);
  s.fire('pointermove', px + 2, py);
  t.equal(s.canvas.style.cursor, 'move', '(2a, b) drags both ways');
  s.fire('pointerdown', px + 2, py);
  const [tx, ty] = s.at(-1.5, -0.6);
  s.fire('pointermove', tx + 2, ty);
  s.fire('pointerup', tx + 2, ty);
  t.ok(Math.abs(s.plot.getValue('a')! - -0.75) < 1e-6, `a = -0.75: ${s.plot.getValue('a')}`);
  t.equal(s.plot.getValue('b'), -0.5, "b = -0.5, snapped to b's step");
  t.deepEqual([...new Set(events)].sort(), ['a', 'b'], 'value fired for a and b');

  // The polar point from (1, 0) to (0, 2): r = 2, t = π/2.
  events.length = 0;
  const [qx, qy] = s.at(1, 0);
  s.fire('pointerdown', qx, qy);
  const [ux, uy] = s.at(0, 2);
  s.fire('pointermove', ux, uy);
  s.fire('pointerup', ux, uy);
  t.ok(Math.abs(s.plot.getValue('r')! - 2) < 1e-6, `r = 2: ${s.plot.getValue('r')}`);
  // Ticket 2420: t is written to the screen's precision, 1.571.
  t.equal(s.plot.getValue('t'), 1.571, `t = π/2 to the screen's precision`);
  t.deepEqual([...new Set(events)].sort(), ['r', 't'], 'value fired for r and t');
  // And back down, through the left half-plane: (-1, -1).
  s.fire('pointerdown', ux, uy);
  const [vx, vy] = s.at(-1, -1);
  s.fire('pointermove', vx, vy);
  s.fire('pointerup', vx, vy);
  const [rr, tt] = [s.plot.getValue('r')!, s.plot.getValue('t')!];
  t.ok(
    Math.abs(rr * Math.cos(tt) - -1) < 0.01 && Math.abs(rr * Math.sin(tt) - -1) < 0.01,
    `the polar point lands on (-1, -1) within a pixel: r = ${rr}, t = ${tt}`
  );

  // (2a, -2): y is fixed, x follows.
  const [fx, fy] = s.at(2 * s.plot.getValue('a')!, -2);
  s.fire('pointermove', fx, fy);
  t.equal(s.canvas.style.cursor, 'ew-resize', 'a fixed y: x only');
  s.fire('pointerdown', fx, fy);
  const [gx] = s.at(3, 0);
  s.fire('pointermove', gx, fy - 80);
  s.fire('pointerup', gx, fy - 80);
  t.ok(Math.abs(s.plot.getValue('a')! - 1.5) < 1e-6, `a = 1.5: ${s.plot.getValue('a')}`);

  t.equal(JSON.stringify(s.view.viewport), viewBefore, 'the plot did not pan');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    before,
    '0 shader modules, 0 pipelines'
  );
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity === 'warning'),
    [],
    'no clamp warning'
  );
  t.end();
});

test('0750: a complex point reads its slot as two parts and solves for its sliders', t => {
  const p = plan([
    ...SLIDERS,
    { id: 'r', source: 'r := 1', slider: { min: 0, max: 3 } },
    { id: 't', source: 't := 0', slider: { min: -3.2, max: 3.2 } },
    { id: 'w', source: '{ a + b*i, }' },
    { id: 'polar', source: '{ r*exp(t*i), }' },
    { id: 'pair', source: '{ a + b*i, 1 + 2i }' },
    { id: 'clock', source: '{ exp(time*i), }' },
  ]);
  const hs = pointHandles(p, sliderOf(p));
  const by = new Map(hs.map(h => [h.cellId, h]));
  const w = by.get('w')!;
  t.deepEqual([w.x.part, w.y.part], [0, 1], 'x is the real part, y the imaginary');
  t.deepEqual(w.solve, ['a', 'b'], 'a + b*i solves for a and b');
  t.deepEqual(by.get('polar')!.solve, ['r', 't'], 'r*exp(t*i) solves for r and t');
  t.equal(handleCursor(w), 'move', 'both axes move');
  const pair = hs.filter(h => h.cellId === 'pair');
  t.deepEqual(
    pair.map(h => h.index),
    [0],
    'in a set, the element that reads sliders drags; the constant 1 + 2i does not'
  );
  t.notOk(by.has('clock'), 'a complex point that reads only time does not drag');

  // readAxis: a complex slot is two entries (re, im); a constant gives its parts.
  const offsets = { u_w: 1 } as Record<string, number>;
  const slot = { value: { kind: 'slot' as const, slot: 'u_w' as never } };
  t.equal(readAxis({ ...slot, part: 0 }, [9, 2, -3], offsets), 2, 'the real part');
  t.equal(readAxis({ ...slot, part: 1 }, [9, 2, -3], offsets), -3, 'the imaginary part');
  const c = { value: { kind: 'constant' as const, value: { re: 4, im: 5 } } };
  t.deepEqual(
    [readAxis({ ...c, part: 0 }, [], {}), readAxis({ ...c, part: 1 }, [], {})],
    [4, 5],
    'a complex constant'
  );
  t.equal(readAxis({ value: { kind: 'constant', value: 7 } }, [], {}), 7, 'a real constant');
  t.end();
});

const COMPLEX_SPEC = {
  view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
  cells: [
    { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
    { id: 'b', value: 'b := 1', slider: { min: -2, max: 2, step: 0.25 } },
    { id: 'r', value: 'r := 1', slider: { min: 0, max: 2.5 } },
    { id: 't', value: 't := 0', slider: { min: -3.2, max: 3.2 } },
    { id: 'W', value: '{ a + b*i, }', display: { 'point-size': 10 } },
    { id: 'Q', value: '{ r*exp(t*i), }', display: { 'point-size': 10 } },
    { id: 'field', value: 'x * a + y * b + r * t' },
  ],
} as unknown as PlotSpec;

test('0750: dragging complex points sets their sliders, fires value, builds nothing', t => {
  const s = setUp(COMPLEX_SPEC);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no errors or warnings'
  );
  const events: string[] = [];
  s.plot.on('value', e => events.push(e.name));
  const before = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  const viewBefore = JSON.stringify(s.view.viewport);

  // a + b i from 1 + i to -1.5 - 0.6i, grabbed 2 px off center.
  const [px, py] = s.at(1, 1);
  s.fire('pointermove', px + 2, py);
  t.equal(s.canvas.style.cursor, 'move', 'a + b*i drags both ways');
  s.fire('pointerdown', px + 2, py);
  const [tx, ty] = s.at(-1.5, -0.6);
  s.fire('pointermove', tx + 2, ty);
  s.fire('pointerup', tx + 2, ty);
  t.ok(Math.abs(s.plot.getValue('a')! - -1.5) < 1e-6, `a = -1.5: ${s.plot.getValue('a')}`);
  t.equal(s.plot.getValue('b'), -0.5, "b = -0.5, snapped to b's step");
  t.deepEqual([...new Set(events)].sort(), ['a', 'b'], 'value fired for a and b');

  // r e^{ti} from 1 to 2i: r = 2, t = π/2.
  events.length = 0;
  const [qx, qy] = s.at(1, 0);
  s.fire('pointerdown', qx, qy);
  const [ux, uy] = s.at(0, 2);
  s.fire('pointermove', ux, uy);
  s.fire('pointerup', ux, uy);
  t.ok(Math.abs(s.plot.getValue('r')! - 2) < 1e-6, `r = 2: ${s.plot.getValue('r')}`);
  // Ticket 2420: t is written to the screen's precision, 1.571.
  t.equal(s.plot.getValue('t'), 1.571, `t = π/2 to the screen's precision`);
  t.deepEqual([...new Set(events)].sort(), ['r', 't'], 'value fired for r and t');

  t.equal(JSON.stringify(s.view.viewport), viewBefore, 'the plot did not pan');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    before,
    '0 shader modules, 0 pipelines'
  );
  t.end();
});

// ---- Tickets 2225, 2228: a draggable point is drawn as a handle ----

const WHITE = [1, 1, 1, 1];
const EDGE = [22 / 255, 24 / 255, 29 / 255, 0.85];
const close = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

function pointsOf(spec: PlotSpec, id: string) {
  const { plot } = setUp(spec);
  const layer = (plot as unknown as { dataLayers: Map<string, PointsLayer> }).dataLayers.get(id)!;
  return { plot, layer, state: layer.markers.state, size: layer.markerSize };
}

test('2228: a handle is the defaults of the border and the halo on a draggable point', t => {
  const slider = { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } };
  const handled = pointsOf({ cells: [slider, { id: 'p', value: '(a, 0)' }] }, 'p');
  t.equal(handled.layer.handles, 'all', 'its one point is a handle');
  t.ok(close(handled.state.lineColor, WHITE), 'point-line-color: white');
  t.equal(handled.state.lineWidthPx, handled.state.radiusPx / 3, 'point-line-width: 2');
  t.ok(close(handled.state.haloColor, EDGE), 'point-halo-color: the dark edge');
  t.equal(handled.state.haloWidthPx, handled.state.radiusPx / 6, 'point-halo-width: 1');
  t.notOk(close(handled.state.fill, WHITE), 'its own color fills it');
  t.equal(
    handled.size,
    12 + 2 + 2,
    'a handle is 12 px, and the grab size counts the ring and the halo'
  );
  const fixed = pointsOf({ cells: [{ id: 'p', value: '(1, 0)' }] }, 'p');
  t.equal(fixed.layer.handles, 'none', 'a point no slider moves has no handle');
  t.equal(fixed.state.lineWidthPx, 0, 'no border');
  t.equal(fixed.state.haloWidthPx, 0, 'no halo');
  t.equal(fixed.size, 6, 'and the plain size (ticket 2551)');
  const written = pointsOf(
    {
      cells: [
        slider,
        {
          id: 'p',
          value: '(a, 0)',
          display: { 'point-line-width': 3, 'point-line-color': '#ff0000' },
        },
      ],
    },
    'p'
  );
  t.ok(close(written.state.lineColor, [1, 0, 0, 1]), 'a written border color is kept');
  t.equal(written.state.lineWidthPx, written.state.radiusPx / 2, 'a written width too');
  t.ok(close(written.state.haloColor, EDGE), 'the halo is still the default edge');
  const plain = pointsOf(
    { cells: [slider, { id: 'p', value: '(a, 0)', display: { 'point-halo-width': 0 } }] },
    'p'
  );
  t.equal(plain.state.haloWidthPx, 0, 'a written halo width of 0 drops the edge only');
  t.ok(close(plain.state.lineColor, WHITE), 'and keeps the ring');
  const off = pointsOf(
    { cells: [slider, { id: 'p', value: '(a, 0)', display: { 'point-draggable': false } }] },
    'p'
  );
  t.equal(off.layer.handles, 'none', 'point-draggable false has no handle');
  t.equal(off.state.lineWidthPx, 0, 'and is plain');
  t.end();
});

test('2858: point-draggable is a condition; !@playing drags once the clock is paused', t => {
  const s = setUp({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    interactions: [],
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } },
      { id: 'p', value: '(a, 0)', display: { 'point-draggable': '!@playing' } },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const inner = s.plot as unknown as {
    evaluator: unknown;
    runHostValues(ev: unknown, time: number): void;
    refreshDisplay(): void;
    dataLayers: Map<string, PointsLayer>;
  };
  const frame = () => {
    inner.runHostValues(inner.evaluator, s.plot.currentTime);
    inner.refreshDisplay();
  };
  const layer = inner.dataLayers.get('p')!;
  const drag = (to: number) => {
    const [px, py] = s.at(s.plot.getValue('a')!, 0);
    const [tx] = s.at(to, 0);
    s.fire('pointerdown', px, py);
    s.fire('pointermove', tx, py);
    s.fire('pointerup', tx, py);
  };
  frame();
  t.equal(s.plot.systemValues()['@playing'], true, '@playing is true while the clock runs');
  t.equal(layer.handles, 'none', 'playing: no handle');
  t.equal(s.plot.describe('p')?.fixed, '`!@playing` is false now', 'describe says why');
  t.equal(layer.markers.state.lineWidthPx, 0, 'and drawn plain');
  drag(-2);
  t.equal(s.plot.getValue('a'), 1, 'a drag moves nothing');
  const built = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  s.plot.pause();
  frame();
  t.equal(s.plot.systemValues()['@playing'], false, '@playing is false once paused');
  t.equal(layer.handles, 'all', 'paused: a handle');
  t.equal(s.plot.describe('p')?.fixed, undefined, 'and describe says no more');
  t.ok(layer.markers.state.lineWidthPx > 0, 'drawn with the ring');
  drag(-2);
  t.ok(Math.abs(s.plot.getValue('a')! - -2) < 1e-9, 'and the drag moves a');
  s.plot.play();
  frame();
  t.equal(layer.handles, 'none', 'playing again: fixed again');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    built,
    'the change builds no shader and no pipeline'
  );
  t.end();
});

test('2861: `editable` takes the same condition: a value editable only while paused', t => {
  const s = setUp({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    interactions: [],
    cells: [
      { id: 'a', value: 'a := 1', editable: '!@playing' },
      { id: 'p', value: '(a, 0)' },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problem'
  );
  const inner = s.plot as unknown as {
    evaluator: unknown;
    runHostValues(ev: unknown, time: number): void;
    refreshDisplay(): void;
  };
  const frame = () => {
    inner.runHostValues(inner.evaluator, s.plot.currentTime);
    inner.refreshDisplay();
  };
  const drag = (to: number) => {
    const [px, py] = s.at(s.plot.getValue('a') as number, 0);
    const [tx] = s.at(to, 0);
    s.fire('pointerdown', px, py);
    s.fire('pointermove', tx, py);
    s.fire('pointerup', tx, py);
  };
  frame();
  t.equal(s.plot.describe('a')?.editable?.enabled, false, 'playing: not enabled');
  drag(-2);
  t.equal(s.plot.getValue('a'), 1, 'a drag moves nothing');
  s.plot.pause();
  frame();
  t.equal(s.plot.describe('a')?.editable?.enabled, true, 'paused: enabled');
  drag(-2);
  t.ok(Math.abs((s.plot.getValue('a') as number) - -2) < 1e-9, 'and the drag moves a');
  t.end();
});

test('2858: a plot-level point-draggable is true or false', t => {
  const cells = [
    { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
    { id: 'p', value: '(a, 0)' },
  ];
  const off = pointsOf(
    { display: { 'point-draggable': false }, cells } as unknown as PlotSpec,
    'p'
  );
  t.equal(off.layer.handles, 'none', 'false is the default for every cell');
  const own = pointsOf(
    {
      display: { 'point-draggable': false },
      cells: [cells[0], { ...cells[1], display: { 'point-draggable': true } }],
    } as unknown as PlotSpec,
    'p'
  );
  t.equal(own.layer.handles, 'all', "a cell's own wins");
  const { plot } = setUp({
    display: { 'point-draggable': '!@playing' },
    cells,
  } as unknown as PlotSpec);
  t.ok(
    plot.diagnostics().some(d => /plot-level `point-draggable` is true or false/.test(d.message)),
    'a condition there is a diagnostic'
  );
  t.end();
});

test('2228: a set with some handles draws the handle per point', t => {
  const { layer, state } = pointsOf(
    {
      cells: [
        { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
        { id: 'p', value: '[(a, 0), (1, 1)]' },
      ],
    },
    'p'
  );
  t.equal(layer.handles, 'some', 'the first point only');
  t.equal(state.lineWidthPx, 0, 'the uniforms are the plain point');
  t.deepEqual([...layer.perPoint.sizes!], [12, 6], 'the handle is 12 px, the other the plain size');
  t.deepEqual([...layer.perPoint.lineWidths!], [2, 0], 'a border on the handle');
  t.deepEqual([...layer.perPoint.haloWidths!], [1, 0], 'and its edge');
  const lc = layer.perPoint.lineColors!;
  t.ok(close([...lc.subarray(0, 4)], WHITE), 'white on the handle');
  t.notOk(close([...lc.subarray(4, 8)], WHITE), 'the palette color on the other');
  t.ok(close(state.haloColor, EDGE), 'the halo color is the edge');
  t.end();
});

test('2228: `draggable` in a display expression, as a uniform and per point', t => {
  const slider = { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } };
  const one = pointsOf(
    {
      cells: [
        slider,
        { id: 'p', value: '(a, 0)', display: { 'point-size': 'if(draggable, 12, 4)' } },
        { id: 'q', value: '(1, 1)', display: { 'point-size': 'if(draggable, 12, 4)' } },
      ],
    },
    'p'
  );
  t.equal(one.state.radiusPx, 6, 'a handle reads it true');
  const q = (one.plot as unknown as { dataLayers: Map<string, PointsLayer> }).dataLayers.get('q')!;
  t.equal(q.markers.state.radiusPx, 2, 'a fixed point reads it false');
  const shaders = one.plot.diagnostics().filter(d => d.severity !== 'info');
  t.deepEqual(shaders, [], 'no problem');
  const mixed = pointsOf(
    {
      cells: [
        slider,
        {
          id: 'p',
          value: '[(a, 0), (1, 1)]',
          display: {
            'point-size': 'if(draggable, 12, 4)',
            'point-color': 'interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(draggable, 1, 0))',
          },
        },
      ],
    },
    'p'
  );
  t.deepEqual([...mixed.layer.perPoint.sizes!], [12, 4], 'per point in a set with both');
  const fill = mixed.layer.perPoint.colors!;
  t.ok(close([...fill.subarray(0, 4)], [1, 0, 0, 1]), 'ticket 2437: the handle is red');
  t.ok(close([...fill.subarray(4, 8)], [0, 0, 1, 1]), 'and the fixed point blue');
  t.deepEqual(
    mixed.plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'a color that reads it there is no problem'
  );
  t.end();
});

test('2437: a border color reads `draggable` per point; a halo color is still not-supported', t => {
  const { plot, log } = setUp({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
      {
        id: 'p',
        value: '[(a, 0), (1, 1), (2, a)]',
        display: {
          'point-line-width': 2,
          'point-line-color': 'interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(draggable, a, 0))',
          'point-halo-width': 2,
          'point-halo-color': 'interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(draggable, 1, 0))',
        },
      },
    ],
  } as unknown as PlotSpec);
  const layer = (plot as unknown as { dataLayers: Map<string, PointsLayer> }).dataLayers.get('p')!;
  const colors = () => {
    const c = layer.perPoint.lineColors!;
    return [0, 1, 2].map(i => [...c.subarray(4 * i, 4 * i + 3)].map(v => +v.toFixed(3)));
  };
  t.deepEqual(
    colors(),
    [
      [0.5, 0, 0.5],
      [0, 0, 1],
      [0.5, 0, 0.5],
    ],
    'the handles halfway to red'
  );
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 1);
  t.deepEqual(
    colors(),
    [
      [1, 0, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
    'a slider the color on reads moves it'
  );
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module and no pipeline'
  );
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.severity !== 'info')
      .map(d => `${d.code} ${d.path?.at(-1)}`),
    ['not-supported point-halo-color'],
    'the halo color, one for the set, is still not-supported'
  );
  t.end();
});

test('2437: a selected point of a set with some handles reads its own `draggable`', t => {
  const { plot } = setUp({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
      {
        id: 'p',
        value: '[(a, 0), (1, 1), (2, a)]',
        display: { 'point-size': 'if(selected, 20, 10) + if(draggable, 2, 0)' },
      },
    ],
  } as unknown as PlotSpec);
  const layer = (plot as unknown as { dataLayers: Map<string, PointsLayer> }).dataLayers.get('p')!;
  t.deepEqual([...layer.perPoint.sizes!], [12, 10, 12], 'none selected: the handles 2 px larger');
  plot.select('p', 0);
  t.deepEqual(
    [...layer.perPoint.sizes!],
    [22, 10, 12],
    'a selected handle: selected and draggable'
  );
  plot.select('p', 1);
  t.deepEqual([...layer.perPoint.sizes!], [12, 20, 12], 'a selected fixed point: selected only');
  t.end();
});

test('2219: point-drags lists the sliders a handle drives; the others are held', t => {
  const p = plan([
    ...SLIDERS,
    { id: 't', source: 't := 1', slider: { min: -3, max: 3 } },
    { id: 'c', source: 'c := 0.5', slider: { min: 0.1, max: 2 } },
    { id: 'tracer', source: '(t, c * t^2)' },
    { id: 'free', source: '(a, b)' },
    { id: 'scaled', source: '(2 * a, b)' },
    { id: 'complex', source: '{ c * exp(t * i) }' },
    { id: 'none', source: '(2 * a, b)' },
    { id: 'all', source: '(t, c * t^2)' },
  ]);
  const drags = new Map<string, readonly string[]>([
    ['tracer', ['t']],
    ['free', ['a']],
    ['scaled', ['a']],
    ['complex', ['t']],
    ['none', ['c']],
  ]);
  const by = new Map(pointHandles(p, sliderOf(p), undefined, drags).map(h => [h.cellId, h]));
  t.deepEqual(by.get('all')!.solve, ['t', 'c'], 'unlisted: every slider the point reads');
  t.equal(by.get('tracer')!.solve, undefined, '(t, c t²) with [t]: x drives t, as a tracer');
  t.equal(by.get('tracer')!.x.editable, 't', 'its x is the slider t');
  t.deepEqual(by.get('tracer')!.y.reads, ['t'], 'its y reads t only');
  t.equal(by.get('free')!.y.editable, undefined, '(a, b) with [a]: y is fixed');
  t.equal(handleCursor(by.get('free')!), 'ew-resize', 'so it drags along x');
  t.deepEqual(by.get('scaled')!.solve, ['a'], '(2a, b) with [a] solves for a');
  t.equal(handleCursor(by.get('scaled')!), 'ew-resize', 'and b holds its line');
  t.deepEqual(by.get('complex')!.solve, ['t'], 'a complex point solves for the listed slider');
  t.notOk(by.has('none'), 'a point that reads no listed slider has no handle');
  t.end();
});

test('2219: a drag with point-drags moves the listed slider only; a bad name is reported', t => {
  const s = setUp({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    cells: [
      { id: 't', value: 't := 1', slider: { min: -3, max: 3 } },
      { id: 'c', value: 'c := 0.5', slider: { min: 0.1, max: 2 } },
      { id: 'P', value: '(t, c * t^2)', display: { 'point-size': 10, 'point-drags': ['t'] } },
      { id: 'm', value: 'm := 2' },
      { id: 's', value: 's := t + 1' },
      { id: 'Q', value: '(t, -c)', display: { 'point-drags': ['t', 'k', 'm', 's'] } },
      { id: 'R', value: '(t, -2)', display: { 'point-drags': 't' } },
    ],
  } as unknown as PlotSpec);
  const about = s.plot.diagnostics().filter(d => d.path?.at(-1) === 'point-drags');
  t.deepEqual(
    about.map(d => `${d.cellId} ${d.severity}`).sort(),
    ['Q error', 'Q error', 'Q error', 'R error'],
    'a name no drag can move is an error; a value that is not a list is a schema error'
  );
  // Ticket 2861: each says which of the three it is.
  const said = about.filter(d => d.cellId === 'Q').map(d => d.message);
  t.ok(
    said.some(m => /`k` is not defined by any cell/.test(m)),
    'a name no cell defines'
  );
  t.ok(
    said.some(m => /`m` is a constant: add `"editable": true` to its cell/.test(m)),
    'a written-out value that is not editable'
  );
  t.ok(
    said.some(m => /`s` is computed from other values/.test(m)),
    'a computed value'
  );
  t.equal(s.plot.describe('m')?.canEdit, true, 'describe says `m` could be editable');
  t.equal(s.plot.describe('s')?.canEdit, undefined, 'and `s` could not');
  t.equal(s.plot.describe('t')?.canEdit, true, 'a slider is');
  const [px, py] = s.at(1, 0.5);
  s.fire('pointerdown', px, py);
  const [tx, ty] = s.at(2, 0);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  t.ok(Math.abs(s.plot.getValue('t')! - 2) < 1e-6, `t = 2: ${s.plot.getValue('t')}`);
  t.equal(s.plot.getValue('c'), 0.5, 'c is held');
  t.end();
});

// ---- Ticket 2377 (D60 E3, E4): editable values, no slider ----

/** Slot id → the editable value it holds, as the Plot names it: a slider's name, `P[0]`. */
const editableOf = (p: ReturnType<typeof plan>) => (slot: string) => {
  const s = p.slots.find(x => x.id === slot);
  if (s?.source.kind !== 'slider') return undefined;
  const name = String(s.source.symbol).replace(/^def:/, '');
  return name.startsWith('number(') ? undefined : name;
};

test('2377: an editable point, list or complex number names its numbers; a computed point solves for them', t => {
  const p = plan([
    { id: 'P', source: 'P := (1, 2)', editable: true },
    { id: 'Q', source: 'Q := (3, 4)', editable: true },
    { id: 'L', source: 'L := [(0, 0), (1, 1)]', editable: true },
    { id: 'w', source: 'w := 1 + 2i', editable: true },
    { id: 'ab', source: '(a, b) := (1, 2)', editable: true },
    { id: 'dot', source: 'P' },
    { id: 'list', source: 'L' },
    { id: 'mid', source: '(P + Q) / 2' },
    { id: 'wd', source: 'w' },
    { id: 'tracer', source: '(a, sin(a))' },
  ]);
  const summary = pointHandles(p, editableOf(p)).map(
    h =>
      `${h.cellId}[${h.index}] x=${h.x.editable ?? '-'} y=${h.y.editable ?? '-'}` +
      (h.solve ? ` solve=${[...h.solve].sort().join(',')}` : '')
  );
  t.deepEqual(
    summary,
    [
      'dot[0] x=P[0] y=P[1]',
      'list[0] x=L[0][0] y=L[0][1]',
      'list[1] x=L[1][0] y=L[1][1]',
      'mid[0] x=- y=- solve=P[0],P[1],Q[0],Q[1]',
      'wd[0] x=- y=- solve=im(w),re(w)',
      'tracer[0] x=(a, b)[0] y=-',
    ],
    'a drawn point and each list member drag their own numbers; the midpoint and w solve'
  );
  t.end();
});

test('2377: solveDrag takes values with no range', t => {
  const free = { min: -Infinity, max: Infinity };
  const v = solveDrag({
    at: ([p0, p1, q0, q1]) => [(p0 + q0) / 2, (p1 + q1) / 2],
    start: [0, 0, 2, 2],
    ranges: [free, free, free, free],
    target: [3, -1],
    scale: [50, 50],
  });
  t.ok(Math.abs((v[0] + v[2]) / 2 - 3) < 1e-6, `midpoint x reaches 3: ${v}`);
  t.ok(Math.abs((v[1] + v[3]) / 2 - -1) < 1e-6, 'midpoint y reaches -1');
  t.ok(Math.abs(v[0] - v[2] - -2) < 1e-6, 'P and Q move together, keeping their offset');
  const polar = solveDrag({
    at: ([r, th]) => [r * Math.cos(th), r * Math.sin(th)],
    start: [1, 0],
    ranges: [free, free],
    target: [0, 2],
    scale: [50, 50],
  });
  t.ok(
    Math.hypot(polar[0] * Math.cos(polar[1]), polar[0] * Math.sin(polar[1]) - 2) < 1e-6,
    'an unbounded polar point reaches the pointer'
  );
  t.equal(sliderValueAt(1.2345, free), 1.2345, 'no range: the value itself');
  t.end();
});

const EDITABLE_VIEW = { 'x-range': [-4, 4], 'y-range': [-3, 3] };

test('2377: an editable point with no slider drags under the pointer, fires value once, builds nothing', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'P', value: 'P := (1, 1)', editable: true },
      { id: 'dot', value: 'P', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.equal(s.plot.describe('P')?.editable?.control, 'drag', 'describe: a drag controls it');
  const events: unknown[] = [];
  s.plot.on('value', e => events.push([e.name, e.value]));
  const before = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  const [px, py] = s.at(1, 1);
  s.fire('pointermove', px, py);
  t.equal(s.canvas.style.cursor, 'move', 'both axes move');
  s.fire('pointerdown', px + 2, py);
  const [tx, ty] = s.at(-1.25, 0.6);
  s.fire('pointermove', tx + 2, ty);
  s.fire('pointerup', tx + 2, ty);
  const [x, y] = s.plot.getValue('P') as number[];
  t.ok(Math.abs(x - -1.25) < 1e-9 && Math.abs(y - 0.6) < 1e-9, `P follows the pointer: ${x}, ${y}`);
  t.deepEqual(events, [['P', [x, y]]], 'value fires once, for P, with the point');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    before,
    '0 shader modules, 0 pipelines'
  );
  const snap = s.plot.snapshot() as { cells: { value: string; editable?: unknown }[] };
  t.equal(snap.cells[0].value, `P := (${x}, ${y})`, 'snapshot writes the dragged literal');
  t.equal(snap.cells[0].editable, true, 'and keeps editable');
  t.end();
});

test('2420: a drag writes no more digits than the screen resolves, at any zoom', t => {
  for (const [range, digits] of [
    [[-4, 4], 2],
    [[0.9, 1.1], 4],
  ] as const) {
    const s = setUp({
      view: { 'x-range': range, 'y-range': range },
      cells: [
        { id: 'P', value: 'P := (1, 1)', editable: true },
        { id: 'Q', value: 'Q := (1, 1)', editable: true },
        { id: 'dot', value: 'P', display: { 'point-size': 10 } },
        { id: 'mid', value: '(P + 3 * Q) / 4', display: { 'point-size': 10 } },
      ],
    } as unknown as PlotSpec);
    const w = range[1] - range[0];
    const pixel = w / s.view.plotRect.width;
    const decimals = (v: number) => (String(v).split('.')[1] ?? '').length;
    const [px, py] = s.at(1, 1);
    s.fire('pointerdown', px, py);
    // Off any decimal: 0.3712 of the way across, 0.1234 up.
    const [tx, ty] = s.at(range[0] + 0.3712 * w, range[0] + 0.1234 * w);
    s.fire('pointermove', tx + 0.37, ty - 0.21);
    s.fire('pointerup', tx + 0.37, ty - 0.21);
    const P = s.plot.getValue('P') as number[];
    t.ok(
      P.every(v => decimals(v) <= digits),
      `view ${range}: P is written with at most ${digits} decimals: ${P}`
    );
    const [ex, ey] = s.plot.getValue('P') as number[];
    const [fx, fy] = s.at(ex, ey);
    t.ok(
      Math.abs(fx - tx - 0.37) <= 1 && Math.abs(fy - ty + 0.21) <= 1,
      'and lies within a pixel of the pointer'
    );
    const snap = s.plot.snapshot() as { cells: { value: string }[] };
    t.equal(snap.cells[0].value, `P := (${P[0]}, ${P[1]})`, 'the snapshot reads the same digits');
    t.ok(pixel > 10 ** -digits, 'one pixel is coarser than the last digit written');

    // A solved point: the values it reads take the same precision.
    const [mx, my] = s.at((P[0] + 3) / 4, (P[1] + 3) / 4);
    s.fire('pointerdown', mx, my);
    s.fire('pointermove', mx + 7.3, my + 5.1);
    s.fire('pointerup', mx + 7.3, my + 5.1);
    const Q = s.plot.getValue('Q') as number[];
    const P2 = s.plot.getValue('P') as number[];
    t.ok(
      [...Q, ...P2].every(v => decimals(v) <= digits + 1),
      `view ${range}: a solve writes P ${P2} and Q ${Q} to the screen's precision`
    );
  }
  t.end();
});

test('2377: in an editable list of six points, a drag moves only the member grabbed', t => {
  const L = [
    [-3, -2],
    [-2, 1],
    [-1, -1],
    [0, 2],
    [1, 0],
    [2, -2],
  ];
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'L', value: `L := [${L.map(p => `(${p})`).join(', ')}]`, editable: true },
      { id: 'sites', value: 'L', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const events: unknown[] = [];
  s.plot.on('value', e => events.push(e.name));
  const [px, py] = s.at(0, 2);
  s.fire('pointerdown', px, py);
  const [tx, ty] = s.at(0.5, -1.5);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  const now = s.plot.getValue('L') as number[][];
  now.forEach((p, k) => {
    if (k === 3) return;
    t.deepEqual(p, L[k], `member ${k} is unchanged`);
  });
  t.ok(
    Math.abs(now[3][0] - 0.5) < 1e-9 && Math.abs(now[3][1] - -1.5) < 1e-9,
    `member 3 follows the pointer: ${now[3]}`
  );
  t.deepEqual(events, ['L'], 'value fires once, for L');
  t.end();
});

test('2377: the midpoint of two editable points drags and moves both', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'P', value: 'P := (-1, 0)', editable: true },
      { id: 'Q', value: 'Q := (1, 0)', editable: true },
      { id: 'mid', value: '(P + Q) / 2', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const events: unknown[] = [];
  s.plot.on('value', e => events.push(e.name));
  const before = { shaders: s.log.shaders.length, pipelines: s.log.pipelines };
  const [px, py] = s.at(0, 0);
  s.fire('pointerdown', px, py);
  const [tx, ty] = s.at(1, 1);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  const P = s.plot.getValue('P') as number[];
  const Q = s.plot.getValue('Q') as number[];
  t.ok(
    Math.abs((P[0] + Q[0]) / 2 - 1) < 1e-6 && Math.abs((P[1] + Q[1]) / 2 - 1) < 1e-6,
    `the midpoint reaches the pointer: P ${P}, Q ${Q}`
  );
  t.ok(P[1] > 0.5 && Q[1] > 0.5, 'both points moved');
  t.ok(Math.abs(Q[0] - P[0] - 2) < 1e-6, 'keeping their offset (the least change)');
  t.deepEqual([...new Set(events)].sort(), ['P', 'Q'], 'value fires for P and Q');
  t.deepEqual(
    { shaders: s.log.shaders.length, pipelines: s.log.pipelines },
    before,
    'builds nothing'
  );
  t.end();
});

test('2377: a value whose editable is false now is not moved, directly or by a solve', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'on', value: 'on := false', editable: true },
      { id: 'P', value: 'P := (-1, 0)', editable: 'on' },
      { id: 'Q', value: 'Q := (1, 0)', editable: true },
      { id: 'dotP', value: 'P + (0, 2)', display: { 'point-size': 10 } },
      { id: 'mid', value: '(P + Q) / 2', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const [px, py] = s.at(-1, 2);
  s.fire('pointermove', px, py);
  t.equal(s.canvas.style.cursor, 'grab', 'a point reading only P is not grabbed while P is off');
  s.fire('pointerdown', px, py);
  s.fire('pointermove', px + 40, py + 40);
  s.fire('pointerup', px + 40, py + 40);
  t.deepEqual(s.plot.getValue('P'), [-1, 0], 'P holds');
  const [mx, my] = s.at(0, 0);
  s.fire('pointerdown', mx, my);
  const [tx, ty] = s.at(1, 1);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  t.deepEqual(s.plot.getValue('P'), [-1, 0], 'the midpoint drag holds P');
  const Q = s.plot.getValue('Q') as number[];
  t.ok(Math.abs(Q[0] - 3) < 1e-6 && Math.abs(Q[1] - 2) < 1e-6, `and moves Q alone: ${Q}`);
  s.plot.setValue('on', true);
  s.fire('pointermove', ...s.at(-1, 2));
  t.equal(s.canvas.style.cursor, 'move', 'switched on, P drags again');
  t.end();
});

test('2377: point-draggable false hides the handle; the value stays editable', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'P', value: 'P := (1, 1)', editable: true },
      { id: 'dot', value: 'P', display: { 'point-size': 10, 'point-draggable': false } },
    ],
  } as unknown as PlotSpec);
  const [px, py] = s.at(1, 1);
  s.fire('pointerdown', px, py);
  s.fire('pointermove', px + 40, py);
  s.fire('pointerup', px + 40, py);
  t.deepEqual(s.plot.getValue('P'), [1, 1], 'not dragged');
  t.equal(s.plot.describe('P')?.editable?.control, null, 'no control but the host');
  s.plot.setValue('P', [2, 2]);
  t.deepEqual(s.plot.getValue('P'), [2, 2], 'the host still sets it');
  t.end();
});

test('1911: a point drag writes the parts of a nested editable pattern it moves', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'pn', value: '(n, (a, b)) := (1, (-2, -1))', editable: true },
      { id: 'dot', value: '(a, b)', display: { 'point-size': 10 } },
      { id: 'qn', value: '(m, q) := (1, (1, 1))', editable: true },
      { id: 'whole', value: 'q', display: { 'point-size': 10 } },
      { id: 'tracer', value: '(b, 2)', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const events: string[] = [];
  s.plot.on('value', e => events.push(e.name));
  const drag = (from: [number, number], to: [number, number]) => {
    const [px, py] = s.at(...from);
    s.fire('pointerdown', px, py);
    const [tx, ty] = s.at(...to);
    s.fire('pointermove', tx, ty);
    s.fire('pointerup', tx, ty);
  };
  const near = (value: unknown, want: number[]) =>
    (value as number[]).every((v, k) => Math.abs(v - want[k]) < 1e-9);
  drag([1, 1], [2, 0.5]);
  t.ok(near(s.plot.getValue('q'), [2, 0.5]), 'q follows the pointer');
  t.deepEqual(events.splice(0), ['q'], 'value names q');
  drag([-1, 2], [-2, 2]);
  t.ok(near([s.plot.getValue('b')], [-2]), 'b follows the pointer');
  t.deepEqual(events.splice(0), ['b'], 'value names b');
  t.equal(s.plot.getValue('n'), 1, 'n is kept');
  t.equal(s.plot.getValue('a'), -2, 'a is kept');
  t.end();
});

test('2377: a drawn editable complex number is written directly; a destructure name drags as itself', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'w', value: 'w := 1 + 1i', editable: true },
      { id: 'wd', value: 'w', display: { 'point-size': 10 } },
      { id: 'ab', value: '(a, b) := (-2, -1)', editable: true },
      { id: 'tracer', value: '(a, a / 2)', display: { 'point-size': 10 } },
      { id: 'both', value: '(b, a)', display: { 'point-size': 10 } },
    ],
  } as unknown as PlotSpec);
  const events: unknown[] = [];
  s.plot.on('value', e => events.push([e.name, e.value]));
  const [px, py] = s.at(1, 1);
  s.fire('pointerdown', px, py);
  const [tx, ty] = s.at(-0.75, 2.5);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  const w = s.plot.getValue('w') as number[];
  t.ok(Math.abs(w[0] - -0.75) < 1e-12 && Math.abs(w[1] - 2.5) < 1e-12, `w is the pointer: ${w}`);
  t.deepEqual(events.splice(0), [['w', w]], 'value fires for w');

  const [ax, ay] = s.at(-2, -1);
  s.fire('pointerdown', ax, ay);
  const [bx] = s.at(-3, 0);
  s.fire('pointermove', bx, ay);
  s.fire('pointerup', bx, ay);
  t.ok(Math.abs((s.plot.getValue('a') as number) - -3) < 1e-9, 'the tracer drags a');
  t.deepEqual(
    events.map(e => (e as unknown[])[0]),
    ['a'],
    'value names a, the part set'
  );
  t.equal(s.plot.getValue('b'), -1, 'b is unchanged');
  events.length = 0;

  const [cx, cy] = s.at(-1, -3);
  s.fire('pointerdown', cx, cy);
  const [dx, dy] = s.at(1, 0.5);
  s.fire('pointermove', dx, dy);
  s.fire('pointerup', dx, dy);
  const ab = s.plot.getValue('(a, b)') as number[];
  t.ok(Math.abs(ab[0] - 0.5) < 1e-9 && Math.abs(ab[1] - 1) < 1e-9, `(b, a) drags both: ${ab}`);
  t.deepEqual(events, [['(a, b)', ab]], 'value names the tuple when both parts move');
  t.end();
});

test('2377: point-drags names an editable value: its numbers drive, the others are held', t => {
  const s = setUp({
    view: EDITABLE_VIEW,
    cells: [
      { id: 'P', value: 'P := (-1, 0)', editable: true },
      { id: 'Q', value: 'Q := (1, 0)', editable: true },
      { id: 'mid', value: '(P + Q) / 2', display: { 'point-size': 10, 'point-drags': ['Q'] } },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    s.plot.diagnostics().filter(d => d.path?.at(-1) === 'point-drags'),
    [],
    'an editable name is no problem'
  );
  const [mx, my] = s.at(0, 0);
  s.fire('pointerdown', mx, my);
  const [tx, ty] = s.at(1, 1);
  s.fire('pointermove', tx, ty);
  s.fire('pointerup', tx, ty);
  t.deepEqual(s.plot.getValue('P'), [-1, 0], 'P is held');
  const Q = s.plot.getValue('Q') as number[];
  t.ok(Math.abs(Q[0] - 3) < 1e-6 && Math.abs(Q[1] - 2) < 1e-6, `Q moves: ${Q}`);
  t.end();
});

test('2855: a drag reaches every decade of a logarithmic slider', t => {
  // The point is where the decade is: (log10(a), 0), seven decades from the start.
  const at = ([a]: readonly number[]) => [Math.log10(a), 0] as const;
  const ranges = [{ min: 1e-6, max: 1e6, transform: 'log' }];
  for (const [from, to] of [
    [1e5, -4],
    [1e-5, 5],
    [1, 0.5],
  ]) {
    const [a] = solveDrag({ at, start: [from], ranges, target: [to, 0], scale: [50, 50] });
    t.ok(Math.abs(Math.log10(a) - to) < 1e-3, `${from} to 10^${to}: ${a}`);
    const [size] = solvedPixelSizes({ at, ranges, scale: [50, 50] }, [a], 1, 1);
    t.ok(size > a / 1000 && size < a, `a pixel is a share of the value: ${size}`);
  }
  t.end();
});

test('2860: describe says why no point of a cell can be dragged', t => {
  const P = { id: 'P0', value: 'P := (1, 1)', editable: true };
  const L = { id: 'L0', value: 'L := [(0, 0), (1, 1)]', editable: true };
  const a = { id: 'a', value: 'a := 1', slider: { min: -3, max: 3 } };
  const why = (cells: object[], display = {}) => {
    const { plot } = setUp({ cells, display } as unknown as PlotSpec);
    return plot.describe('p');
  };
  const p = (value: string, display = {}) => ({ id: 'p', value, display });
  const handle = why([P, p('P')]);
  t.equal(handle?.fixed, undefined, 'a handle: nothing to say');
  t.equal(handle?.defaults?.['point-size'], 12, "its defaults are the handle's");
  t.match(why([p('(1, 1)')])?.fixed ?? '', /read no editable value/);
  t.equal(why([p('(1, 1)')])?.defaults?.['point-size'], undefined, 'a plain point has its own');
  t.equal(why([P, p('P', { 'point-draggable': false })])?.fixed, '`point-draggable` is false');
  t.match(why([P, p('P')], { 'point-draggable': false })?.fixed ?? '', /in the plot's `display`/);
  t.equal(why([P, a, p('P', { 'point-draggable': 'a > 2' })])?.fixed, '`a > 2` is false now');
  t.equal(why([P, a, p('P', { 'point-draggable': 'a > 0' })])?.fixed, undefined);
  t.match(why([P, a, p('P', { 'point-drags': ['a'] })])?.fixed ?? '', /`point-drags` lists/);
  t.match(why([L, p('[L[j] : j in 0..1]')])?.fixed ?? '', /computed as a set/);
  t.equal(why([L, p('L')])?.fixed, undefined);
  t.equal(why([a, p('y = a * x')])?.fixed, undefined, 'a line has no points to drag');
  t.end();
});

// ---- Ticket 2866: a drag that was asked for and cannot happen ----
test('2866: a cell that asks for a drag none of its points can have says why', t => {
  const s = setUp({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    cells: [
      { id: 't', value: 't := 1', slider: { min: -3, max: 3 } },
      { id: 'c', value: 'c := 0.5', slider: { min: 0.1, max: 2 } },
      // A comprehension: computed as a set.
      { id: 'set', value: '{ (k, t) : k in 1..3 }', display: { 'point-drags': ['t'] } },
      { id: 'when', value: '{ (k, -t) : k in 1..3 }', display: { 'point-draggable': '!@playing' } },
      // Lists a value it does not read.
      { id: 'other', value: '(t, 1)', display: { 'point-drags': ['c'] } },
      // Asks, and reads nothing editable.
      { id: 'fixed', value: '(2, 2)', display: { 'point-draggable': true } },
      // These ask for nothing, or can be dragged.
      { id: 'plain', value: '{ (k, 2 * t) : k in 1..3 }' },
      { id: 'still', value: '(-2, 2)' },
      { id: 'off', value: '(-2, -2)', display: { 'point-draggable': false } },
      { id: 'fine', value: '(t, -1)', display: { 'point-drags': ['t'], 'point-draggable': true } },
    ],
  } as unknown as PlotSpec);
  const said = Object.fromEntries(
    s.plot
      .diagnostics()
      .filter(d => d.severity === 'error')
      .map(d => [d.cellId, d])
  );
  t.deepEqual(Object.keys(said).sort(), ['fixed', 'other', 'set', 'when'], 'the four that ask');
  t.equal(said.set.code, 'not-supported', 'a comprehension is a limit');
  t.equal(said.set.limit, 'drag-computed-points');
  t.match(said.set.message, /dragging points that are computed as a set is not supported yet/);
  t.deepEqual(said.set.path?.slice(-2), ['display', 'point-drags'], 'at the property that asked');
  t.deepEqual(said.when.path?.slice(-2), ['display', 'point-draggable']);
  t.equal(said.when.limit, 'drag-computed-points');
  t.match(said.other.message, /read none of the values that `point-drags` lists/);
  t.equal(said.other.code, undefined, 'a mistake, not a limit');
  t.match(said.fixed.message, /read no editable value/);
  t.end();
});
