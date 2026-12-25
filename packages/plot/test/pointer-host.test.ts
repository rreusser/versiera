/**
 * Ticket 1391: the host values `pointer`, `pointerOver` and `pressed`.
 * The listener's state from pointer events, and the viewer writing it
 * as uniforms: the two-cell switch between an animated point and the
 * pointer, with nothing built.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { attachPointerHost, type PointerState } from '../src/render/pointer-host.js';
import { newLog, stubPlot } from './gpu-stub.js';

type Handler = (e: Partial<PointerEvent>) => void;

test('1391: pointer events give where the pointer is, over and pressed', t => {
  const handlers = new Map<string, Handler>();
  const canvas = {
    addEventListener: (type: string, h: Handler) => handlers.set(type, h),
    removeEventListener: (type: string) => handlers.delete(type),
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
  } as unknown as HTMLCanvasElement;
  const states: PointerState[] = [];
  // The plot area: canvas pixels 0..200 by 0..100.
  const detach = attachPointerHost(canvas, {
    inside: (x, y) => x >= 0 && x <= 200 && y >= 0 && y <= 100,
    change: s => states.push(s),
  });
  const fire = (type: string, e: Partial<PointerEvent>) =>
    handlers.get(type)?.({ pointerId: 1, button: 0, pointerType: 'mouse', ...e });
  const last = () => states[states.length - 1];

  fire('pointermove', { clientX: 60, clientY: 70 });
  t.deepEqual(last(), { x: 50, y: 50, over: true, pressed: false }, 'a mouse over the plot');
  fire('pointerdown', { clientX: 60, clientY: 70 });
  t.equal(last().pressed, true, 'pressed on the primary button');
  fire('pointermove', { clientX: 400, clientY: 70 });
  t.deepEqual(
    last(),
    { x: 390, y: 50, over: false, pressed: true },
    'a drag past the edge is still pressed and followed'
  );
  fire('pointerup', { clientX: 400, clientY: 70 });
  t.deepEqual(last(), { x: 390, y: 50, over: false, pressed: false }, 'released outside');
  fire('pointermove', { clientX: 60, clientY: 70 });
  fire('pointerleave', {});
  t.deepEqual(last(), { x: 50, y: 50, over: false, pressed: false }, 'left: keeps its position');
  const n = states.length;
  fire('pointermove', { clientX: 500, clientY: 500 });
  t.equal(states.length, n, 'moving outside changes nothing');
  fire('pointerdown', { clientX: 60, clientY: 70, button: 2 });
  t.equal(last().pressed, false, 'a right button is not a press');
  fire('pointerup', { clientX: 60, clientY: 70, button: 2 });

  fire('pointerdown', { clientX: 30, clientY: 40, pointerId: 5, pointerType: 'touch' });
  t.deepEqual(last(), { x: 20, y: 20, over: true, pressed: true }, 'a finger down: over, pressed');
  fire('pointerleave', { pointerId: 5, pointerType: 'touch' });
  t.equal(last().over, true, 'a finger stays over until it lifts');
  fire('pointerup', { clientX: 30, clientY: 40, pointerId: 5, pointerType: 'touch' });
  t.deepEqual(last(), { x: 20, y: 20, over: false, pressed: false }, 'lifted: neither');
  detach();
  t.equal(handlers.size, 0, 'detaching removes every listener');
  t.end();
});

interface Internals {
  evaluator: { display(cellId: string): Record<string, number> };
  pointerState: PointerState | null;
  runHostValues(ev: unknown, time: number): void;
  readsPointer(): boolean;
}

test('1391: the switch from an animated point to the pointer builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    view: { 'x-range': [-2, 2] },
    cells: [
      { id: 'a', value: '(cos(@time), sin(@time))', display: { omit: '@pointerOver' } },
      { id: 'b', value: '@pointer', display: { omit: '!@pointerOver' } },
      { id: 'l', value: "text('${@pointer}', @pointer)" },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  const p = plot as unknown as Internals;
  t.ok(p.readsPointer(), 'the plan reads the pointer');
  const omit = (id: string) => p.evaluator.display(id).omit;
  t.deepEqual([omit('a'), omit('b')], [0, 1], 'away: the animated point');
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  const r = (plot as unknown as { view: { plotRect: { x: number; y: number; width: number } } })
    .view.plotRect;
  p.pointerState = { x: r.x + r.width / 2, y: r.y, over: true, pressed: false };
  p.runHostValues(p.evaluator, 0);
  t.deepEqual([omit('a'), omit('b')], [1, 0], 'over: the pointer');
  p.pointerState = { ...p.pointerState, over: false };
  p.runHostValues(p.evaluator, 0);
  t.deepEqual([omit('a'), omit('b')], [0, 1], 'and back');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline is built'
  );

  plot.set({ cells: [{ id: 'c', value: 'y = sin(x)' }] } as unknown as PlotSpec);
  t.notOk(p.readsPointer(), 'a plot that reads none of them does not redraw for the pointer');
  t.end();
});
