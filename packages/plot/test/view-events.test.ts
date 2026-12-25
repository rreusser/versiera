/**
 * Ticket 0043 / ADR D28: the `view` event and `plot.getView()`.
 *
 * GPU-free (make-plot.ts). Animation frames are queued and run by
 * `frame()`, so "at most one event per frame" is observable. Pan, zoom
 * and reset go through the real interaction handlers on a fake canvas.
 */

import './renderers.js';
import test, { type Test } from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View, type ViewDefinition } from '../src/render/view.js';
import { makePlot } from './make-plot.js';

type Handler = (e: Record<string, number>) => void;

interface Harness {
  plot: Plot;
  view: View;
  /** Run the queued animation frames. */
  frame(): void;
  /** What `destroy` released: `unconfigure`, `device` (ticket 0760). */
  released: string[];
  /** Dispatch a DOM-ish event to the canvas or window listeners. */
  fire(type: string, e?: Record<string, number>): void;
}

function setup(t: Test): Harness {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    raf: g.requestAnimationFrame,
    caf: g.cancelAnimationFrame,
  };
  const listeners = new Map<string, Handler[]>();
  const target = {
    devicePixelRatio: 1,
    remove() {},
    style: {} as Record<string, string>,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    addEventListener: (type: string, h: Handler) =>
      listeners.set(type, [...(listeners.get(type) ?? []), h]),
    removeEventListener: (type: string, h: Handler) =>
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter(x => x !== h)
      ),
  };
  let queue = new Map<number, () => void>();
  let next = 1;
  g.window = target;
  g.requestAnimationFrame = (cb: () => void) => {
    queue.set(next, cb);
    return next++;
  };
  g.cancelAnimationFrame = (id: number) => queue.delete(id);
  t.teardown(() => {
    g.requestAnimationFrame = saved.raf;
    g.cancelAnimationFrame = saved.caf;
    g.window = saved.window;
  });

  const view = new View(target as unknown as HTMLElement);
  view.apply({ xRange: [-1, 1] });
  // What `destroy` releases (ticket 0760), in order.
  const released: string[] = [];
  const plot = makePlot(
    { view, canvas: target },
    {
      detachInteractions: null,
      gpu: {
        context: { unconfigure: () => released.push('unconfigure') },
        device: { destroy: () => released.push('device') },
      },
    }
  );
  return {
    plot,
    view,
    released,
    frame() {
      const q = queue;
      queue = new Map();
      for (const cb of q.values()) cb();
    },
    fire(type, e = {}) {
      for (const h of listeners.get(type) ?? []) h({ preventDefault: () => {}, ...e } as never);
    },
  };
}

function record(plot: Plot): ViewDefinition[] {
  const events: ViewDefinition[] = [];
  plot.on('view', v => events.push(v));
  return events;
}

const definition = { view: { 'x-range': [-1, 3], 'y-range': [0.5, 3.5] }, cells: [] };

test('view events — a pan emits one event per frame whose payload reproduces the view', t => {
  const { plot, view, frame, fire } = setup(t);
  plot.set(definition);
  frame();
  const events = record(plot);

  // Pointer events since ticket 0452; (100, 100) is inside the plot rect.
  const pointer = { button: 0, pointerId: 1, pointerType: 'mouse' };
  fire('pointerdown', { ...pointer, clientX: 100, clientY: 100 });
  fire('pointermove', { ...pointer, clientX: 140, clientY: 90 });
  fire('pointermove', { ...pointer, clientX: 180, clientY: 80 });
  t.equal(events.length, 0, 'nothing is sent before the frame');
  frame();
  fire('pointerup', { ...pointer, clientX: 180, clientY: 80 });
  t.equal(events.length, 1, 'two moves in one frame → one event');

  const panned = view.viewport;
  t.notDeepEqual(panned.xRange, [-1, 3], 'the pan moved the view');
  t.deepEqual(events[0], plot.getView(), 'payload equals getView()');
  t.deepEqual(JSON.parse(JSON.stringify(events[0])), events[0], 'payload is plain JSON');

  // Pass the payload back: a fresh plot shows the same window.
  const other = setup(t);
  other.plot.set({ ...definition, view: events[0] });
  const reproduced = other.view.viewport;
  const close = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) < 1e-12);
  t.ok(close(reproduced.xRange, panned.xRange), 'x range reproduced');
  t.ok(close(reproduced.yRange, panned.yRange), 'y range reproduced');
  t.end();
});

test('view events — zoom and reset emit; a frame with no change emits nothing', t => {
  const { plot, frame, fire } = setup(t);
  plot.set(definition);
  frame();
  const events = record(plot);

  fire('wheel', { deltaY: -100, clientX: 320, clientY: 240 });
  frame();
  t.equal(events.length, 1, 'zoom emits');
  t.ok(events[0]['x-range'][1] - events[0]['x-range'][0] < 4, 'zoomed in');

  fire('dblclick');
  frame();
  t.equal(events.length, 2, 'reset emits');
  t.deepEqual(events[1]['x-range'], [-1, 3], 'reset returns to the definition x-range');
  t.deepEqual(events[1]['y-range'], [0.5, 3.5], 'and its y-range');

  fire('dblclick');
  frame();
  t.equal(events.length, 2, 'a reset that changes nothing emits nothing');
  t.end();
});

test('view events — a set that changes view emits one event; one that does not emits none', t => {
  const { plot, view, frame } = setup(t);
  const events = record(plot);

  plot.set(definition);
  frame();
  t.equal(events.length, 1, 'first set with a view emits once');
  t.deepEqual(
    events[0],
    { 'x-range': [-1, 3], 'y-range': [0.5, 3.5] },
    'payload is the definition view, as ranges'
  );

  plot.set(definition);
  plot.set({ cells: [] });
  frame();
  t.equal(events.length, 1, 'unchanged or absent view → no event');

  plot.set({ ...definition, view: { 'x-range': [-5, 5], 'y-range': [-5, 5], aspect: 1 } });
  frame();
  t.equal(events.length, 2, 'a changed view emits once');
  const { width, height } = view.plotRect;
  // Ticket 0191: with aspect and both extents the 10×10 region is
  // contained, so the plot rect widens x to keep aspect 1.
  t.deepEqual(
    events[1],
    { 'x-range': [(-5 * width) / height, (5 * width) / height], 'y-range': [-5, 5], aspect: 1 },
    'with aspect: the region contained at aspect 1'
  );
  t.end();
});

test('view events — resize and auto-fit emit when they move the view', t => {
  const { plot, view, frame } = setup(t);
  plot.set({ view: { 'x-range': [-2, 2] }, cells: [] });
  frame();
  const events = record(plot);

  const layer = {};
  view.reportExtent(layer, { yRange: [-3, 3] });
  frame();
  t.equal(events.length, 1, 'auto-fit emits');
  const fitted = events[0]['y-range'][1] - events[0]['y-range'][0];
  t.ok(Math.abs(fitted - 6.6) < 1e-9, 'with the fitted height');

  view.remeasure();
  frame();
  t.equal(events.length, 1, 'a resize that moves nothing emits nothing');
  t.end();
});

test('view events — unsubscribe and destroy stop delivery', t => {
  const { plot, view, frame } = setup(t);
  const kept: ViewDefinition[] = [];
  const dropped: ViewDefinition[] = [];
  plot.on('view', v => kept.push(v));
  const off = plot.on('view', v => dropped.push(v));

  view.pan(10, 0);
  frame();
  t.equal(dropped.length, 1, 'subscribed handler called');
  off();
  view.pan(10, 0);
  frame();
  t.equal(dropped.length, 1, 'unsubscribed handler not called');
  t.equal(kept.length, 2, 'other handler still called');

  view.pan(10, 0);
  plot.destroy();
  frame();
  view.pan(10, 0);
  frame();
  t.equal(kept.length, 2, 'destroy removes every handler and cancels the queued event');
  t.end();
});

test('view events — destroy releases the device it made, once (ticket 0760)', t => {
  const { plot, released } = setup(t);
  plot.destroy();
  t.deepEqual(released, ['unconfigure', 'device'], 'context unconfigured, then device destroyed');
  plot.destroy();
  t.deepEqual(released, ['unconfigure', 'device'], 'a second destroy releases nothing');
  t.end();
});

test('view events — on() rejects an unknown event', t => {
  const { plot } = setup(t);
  t.throws(() => plot.on('nope' as 'view', () => {}), /unknown event/);
  t.end();
});
