/**
 * Ticket 0452: axis bands. A drag in the band below the plot pans x
 * only, one in the band left of it pans y only; shift-drag scales one
 * axis about the drag's start; the wheel over a band zooms that axis.
 * Under an aspect lock one-axis scaling is off (rule (a)). Synthetic
 * pointer events drive `attachInteractions` against a real `View`.
 */
import test from 'tape';
import { View } from '../src/render/view.js';
import { attachInteractions, type Interaction } from '../src/render/interactions.js';
import { axisBandAt, axisMargins, AXIS_BAND_INSET } from '../src/render/axes/layout.js';

const g = globalThis as Record<string, unknown>;
g.window ??= { devicePixelRatio: 1 };

type Handler = (e: Record<string, unknown>) => void;

/** A canvas stand-in at the page origin that records listeners and capture. */
function fakeCanvas() {
  const handlers = new Map<string, Handler[]>();
  const captured = new Set<number>();
  const canvas = {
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
    setPointerCapture: (id: number) => captured.add(id),
    releasePointerCapture: (id: number) => captured.delete(id),
  };
  const fire = (type: string, e: Record<string, unknown>) => {
    for (const h of handlers.get(type) ?? []) {
      h({ button: 0, pointerId: 1, pointerType: 'mouse', preventDefault() {}, ...e });
    }
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, fire, captured, handlers };
}

function setup(spec: ConstructorParameters<typeof Object>[0] = {}, interactions?: Interaction[]) {
  const container = {
    getBoundingClientRect: () => ({ width: 640, height: 480 }),
  } as unknown as HTMLElement;
  // The plot's gutters at its default 13 px labels (ticket 0451).
  const view = new View(
    container,
    axisMargins({ labelSize: 13, labelsVisible: true, tickLength: 6 })
  );
  view.apply({ xRange: [-10, 10], yRange: [-2, 2], ...(spec as object) });
  const f = fakeCanvas();
  let changes = 0;
  const detach = attachInteractions(interactions ?? ['pan', 'zoom', 'reset'], {
    view,
    canvas: f.canvas,
    onChange: () => changes++,
  });
  return { view, ...f, detach, changes: () => changes };
}

/** A drag from (x0, y0) by (dx, dy) in four moves. */
function drag(
  fire: (type: string, e: Record<string, unknown>) => void,
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  shiftKey = false
): void {
  fire('pointerdown', { clientX: x0, clientY: y0, shiftKey });
  for (let i = 1; i <= 4; i++) {
    fire('pointermove', { clientX: x0 + (dx * i) / 4, clientY: y0 + (dy * i) / 4, shiftKey });
  }
  fire('pointerup', { clientX: x0 + dx, clientY: y0 + dy, shiftKey });
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const rangeNear = (a: [number, number], b: [number, number]) =>
  near(a[0], b[0]) && near(a[1], b[1]);

test('axis bands — geometry', t => {
  const rect = { x: 55, y: 12, width: 572, height: 438 };
  const at = (x: number, y: number) => axisBandAt(x, y, rect, 640, 480);
  t.equal(at(300, 465), 'x', 'below the plot: x');
  t.equal(at(300, 450 - AXIS_BAND_INSET), 'x', 'just inside the bottom frame edge: x');
  t.equal(at(300, 440), null, 'further inside: the plot');
  t.equal(at(20, 200), 'y', 'left of the plot: y');
  t.equal(at(55 + AXIS_BAND_INSET, 200), 'y', 'just inside the left frame edge: y');
  t.equal(at(20, 470), null, 'the bottom-left corner below both: neither');
  t.equal(at(630, 200), null, 'the right gutter: neither');
  t.equal(at(300, 5), null, 'the top gutter: neither');
  t.end();
});

test('axis bands — drag in the x band pans x only; in the y band, y only', t => {
  const s = setup();
  const r = s.view.plotRect;
  const y0 = s.view.viewport.yRange;
  // 57.2 px is a tenth of the 572 px plot width: 2 units of the 20-wide x range.
  drag(s.fire, 300, r.y + r.height + 15, r.width / 10, 0);
  t.ok(rangeNear(s.view.viewport.xRange, [-12, 8]), `xRange ${s.view.viewport.xRange}`);
  t.ok(rangeNear(s.view.viewport.yRange, y0), 'yRange unchanged');
  t.equal(s.changes(), 4, 'one change per move');

  const x1 = s.view.viewport.xRange;
  // Down a quarter of the plot height in the y band: the y range moves up by 1.
  drag(s.fire, 20, 200, 30, r.height / 4);
  t.ok(rangeNear(s.view.viewport.yRange, [-1, 3]), `yRange ${s.view.viewport.yRange}`);
  t.ok(rangeNear(s.view.viewport.xRange, x1), 'xRange unchanged, the horizontal motion ignored');

  drag(s.fire, 300, 200, r.width / 10, r.height / 4);
  t.ok(rangeNear(s.view.viewport.xRange, [-14, 6]), 'inside the plot both axes pan');
  t.ok(rangeNear(s.view.viewport.yRange, [0, 4]), 'both');
  t.equal(s.captured.size, 0, 'pointer capture released');
  t.end();
});

test('axis bands — shift-drag scales one axis about the drag start', t => {
  const s = setup();
  const r = s.view.plotRect;
  // Start at x = 5 in data (three quarters across).
  const ax = r.x + 0.75 * r.width;
  drag(s.fire, ax, r.y + r.height + 15, 100 * Math.log(2), 0, true);
  const [lo, hi] = s.view.viewport.xRange;
  t.ok(near(hi - lo, 10), `dragging right by ln 2 × 100 px halves the x span (${hi - lo})`);
  t.ok(near(lo + 0.75 * (hi - lo), 5), 'the start point stays at x = 5');
  t.ok(rangeNear(s.view.viewport.yRange, [-2, 2]), 'yRange unchanged');

  // In the y band: up zooms in, about the start (y = 0 at mid-height).
  drag(s.fire, 20, r.y + r.height / 2, 0, -100 * Math.log(4), true);
  t.ok(rangeNear(s.view.viewport.yRange, [-0.5, 0.5]), `yRange ${s.view.viewport.yRange}`);
  t.ok(near(s.view.viewport.xRange[1] - s.view.viewport.xRange[0], 10), 'x untouched');

  // Down zooms back out.
  drag(s.fire, 20, r.y + r.height / 2, 0, 100 * Math.log(4), true);
  t.ok(rangeNear(s.view.viewport.yRange, [-2, 2]), 'the inverse drag restores it');
  t.end();
});

test('axis bands — the wheel over a band zooms that axis only', t => {
  const s = setup();
  const r = s.view.plotRect;
  s.fire('wheel', { clientX: r.x + r.width / 2, clientY: r.y + r.height + 10, deltaY: -100 });
  const span = s.view.viewport.xRange[1] - s.view.viewport.xRange[0];
  t.ok(near(span, 20 / Math.exp(0.15)), 'x zoomed by exp(0.15)');
  t.ok(rangeNear(s.view.viewport.yRange, [-2, 2]), 'y unchanged');
  s.fire('wheel', { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, deltaY: -100 });
  t.ok(
    near(s.view.viewport.yRange[1] - s.view.viewport.yRange[0], 4 / Math.exp(0.15)),
    'inside the plot both axes zoom'
  );
  t.end();
});

test('axis bands — reset, view events and the definition form follow one-axis changes', t => {
  const s = setup();
  const r = s.view.plotRect;
  let notified = 0;
  s.view.subscribe(() => notified++);
  drag(s.fire, 300, r.y + r.height + 15, r.width / 10, 0);
  t.equal(notified, 4, 'the view notifies per move');
  t.deepEqual(s.view.toDefinition()['y-range'], [-2, 2], 'the definition form keeps y');
  t.ok(rangeNear(s.view.toDefinition()['x-range'], [-12, 8]), 'and has the panned x');
  s.fire('dblclick', {});
  t.deepEqual(s.view.viewport, { xRange: [-10, 10], yRange: [-2, 2] }, 'reset restores both');
  t.end();
});

test('axis bands — under an aspect lock one-axis scaling is off (rule (a))', t => {
  const s = setup({ aspect: 1 });
  const r = s.view.plotRect;
  const ratio = () => {
    const v = s.view.viewport;
    const sx = r.width / (v.xRange[1] - v.xRange[0]);
    const sy = r.height / (v.yRange[1] - v.yRange[0]);
    return sy / sx;
  };
  t.ok(near(ratio(), 1), 'locked at 1');
  const y0 = s.view.viewport.yRange;
  const x0 = s.view.viewport.xRange;
  drag(s.fire, 300, r.y + r.height + 15, 100, 0, true);
  t.ok(near(ratio(), 1), 'a shift-drag in the x band keeps the aspect');
  t.ok(near(s.view.viewport.xRange[1] - s.view.viewport.xRange[0], x0[1] - x0[0]), 'same x span');
  t.ok(s.view.viewport.xRange[0] < x0[0], 'it panned x instead');
  t.ok(rangeNear(s.view.viewport.yRange, y0), 'y unchanged');
  s.fire('wheel', { clientX: 300, clientY: r.y + r.height + 10, deltaY: -100 });
  t.ok(near(ratio(), 1), 'the wheel over a band zooms both axes, keeping the aspect');
  t.notOk(rangeNear(s.view.viewport.yRange, y0), 'y zoomed too');
  t.equal(s.view.zoomAxisAt('x', 2, 300, 300), false, 'View.zoomAxisAt declines');
  t.end();
});

test('axis bands — enabled gestures only; teardown removes the listeners', t => {
  const s = setup({}, ['zoom']);
  const r = s.view.plotRect;
  drag(s.fire, 300, r.y + r.height + 15, 100, 0);
  t.deepEqual(
    s.view.viewport.xRange,
    [-10, 10],
    'without pan, a plain drag in a band does nothing'
  );
  drag(s.fire, 300, r.y + r.height + 15, 100, 0, true);
  t.notDeepEqual(s.view.viewport.xRange, [-10, 10], 'zoom alone still scales an axis');

  const p = setup({}, ['pan']);
  drag(p.fire, 300, r.y + r.height + 15, 100, 0, true);
  const span = p.view.viewport.xRange[1] - p.view.viewport.xRange[0];
  t.ok(near(span, 20), 'pan alone: a shift-drag pans the axis, never scales it');

  s.detach();
  const total = [...s.handlers.values()].reduce((n, hs) => n + hs.length, 0);
  t.equal(total, 0, 'no listeners after teardown');
  t.equal(s.canvas.style.cursor, '', 'cursor cleared');
  t.end();
});

test('axis bands — hover sets the resize cursor; touch drags pan without hover (pinch: interactions-pinch.test.ts)', t => {
  const s = setup();
  const r = s.view.plotRect;
  s.fire('pointermove', { clientX: 300, clientY: r.y + r.height + 15 });
  t.equal(s.canvas.style.cursor, 'ew-resize', 'x band: ew-resize');
  s.fire('pointermove', { clientX: 20, clientY: 200 });
  t.equal(s.canvas.style.cursor, 'ns-resize', 'y band: ns-resize');
  s.fire('pointermove', { clientX: 300, clientY: 200 });
  t.equal(s.canvas.style.cursor, 'grab', 'the plot: grab');
  s.fire('pointermove', { clientX: 20, clientY: 200 });
  s.fire('pointerleave', {});
  t.equal(s.canvas.style.cursor, 'grab', 'leaving clears the band');

  const touch = { pointerType: 'touch', pointerId: 7 };
  s.fire('pointerdown', { ...touch, clientX: 300, clientY: r.y + r.height + 15 });
  s.fire('pointermove', { ...touch, clientX: 300 + r.width / 10, clientY: 300 });
  s.fire('pointerup', { ...touch, clientX: 300 + r.width / 10, clientY: 300 });
  t.ok(rangeNear(s.view.viewport.xRange, [-12, 8]), 'a one-finger drag from the x band pans x');
  t.ok(rangeNear(s.view.viewport.yRange, [-2, 2]), 'only x');
  t.end();
});
