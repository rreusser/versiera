/**
 * Ticket 0459: two-finger pinch. A pinch zooms both axes by the ratio of
 * the finger distances about their midpoint and pans with it; one whose
 * first finger went down in an axis band scales that axis only, unless
 * the view has an aspect lock (rule (a) of ticket 0452). Lifting one
 * finger continues as a one-finger drag without a jump. Synthetic
 * pointer events drive `attachInteractions` against a real `View`.
 */
import test from 'tape';
import { View, type ViewSpec } from '../src/render/view.js';
import { attachInteractions, type Interaction } from '../src/render/interactions.js';
import { axisMargins } from '../src/render/axes/layout.js';

const g = globalThis as Record<string, unknown>;
g.window ??= { devicePixelRatio: 1 };

type Handler = (e: Record<string, unknown>) => void;

function setup(spec: Partial<ViewSpec> = {}, interactions?: Interaction[]) {
  const container = {
    getBoundingClientRect: () => ({ width: 640, height: 480 }),
  } as unknown as HTMLElement;
  const view = new View(
    container,
    axisMargins({ labelSize: 13, labelsVisible: true, tickLength: 6 })
  );
  view.apply({ xRange: [-10, 10], yRange: [-2, 2], ...spec });
  const handlers = new Map<string, Handler[]>();
  const canvas = {
    style: {} as Record<string, string>,
    parentElement: null,
    offsetLeft: 0,
    offsetTop: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
    addEventListener: (type: string, fn: Handler) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    removeEventListener: () => {},
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
  } as unknown as HTMLCanvasElement;
  let prevented = 0;
  const fire = (type: string, id: number, x: number, y: number) => {
    for (const h of handlers.get(type) ?? []) {
      h({
        button: 0,
        pointerId: id,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        shiftKey: false,
        preventDefault: () => prevented++,
      });
    }
  };
  let changes = 0;
  attachInteractions(interactions ?? ['pan', 'zoom', 'reset'], {
    view,
    canvas,
    onChange: () => changes++,
  });
  return { view, fire, changes: () => changes, prevented: () => prevented };
}

type P = [number, number];

/**
 * Two fingers down at a0, b0, moved in `steps` interleaved moves to a1, b1
 * (finger A then finger B each step); they stay down.
 */
function pinch(
  fire: ReturnType<typeof setup>['fire'],
  a0: P,
  b0: P,
  a1: P,
  b1: P,
  steps = 4
): void {
  fire('pointerdown', 1, ...a0);
  fire('pointerdown', 2, ...b0);
  const lerp = (p: P, q: P, t: number): P => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  for (let i = 1; i <= steps; i++) {
    fire('pointermove', 1, ...lerp(a0, a1, i / steps));
    fire('pointermove', 2, ...lerp(b0, b1, i / steps));
  }
}

const span = (r: [number, number]) => r[1] - r[0];
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** The data point under canvas pixel (px, py). */
function dataAt(view: View, px: number, py: number): P {
  const r = view.plotRect;
  const { xRange, yRange } = view.viewport;
  return [
    xRange[0] + ((px - r.x) / r.width) * span(xRange),
    yRange[1] - ((py - r.y) / r.height) * span(yRange),
  ];
}

/** Pixels per y unit over pixels per x unit. */
function pixelAspect(view: View): number {
  const r = view.plotRect;
  const { xRange, yRange } = view.viewport;
  return r.height / span(yRange) / (r.width / span(xRange));
}

test('pinch — doubling the finger distance halves both spans about the midpoint', t => {
  const s = setup();
  const r = s.view.plotRect;
  const m: P = [r.x + r.width * 0.3, r.y + r.height * 0.6];
  const before = dataAt(s.view, ...m);
  // A diagonal spread, 60 px → 120 px apart, midpoint fixed.
  pinch(
    s.fire,
    [m[0] - 18, m[1] - 24],
    [m[0] + 18, m[1] + 24],
    [m[0] - 36, m[1] - 48],
    [m[0] + 36, m[1] + 48]
  );
  const { xRange, yRange } = s.view.viewport;
  t.ok(near(span(xRange), 10), `x span 20 → ${span(xRange)}`);
  t.ok(near(span(yRange), 2), `y span 4 → ${span(yRange)}`);
  const after = dataAt(s.view, ...m);
  t.ok(
    near(after[0], before[0]) && near(after[1], before[1]),
    'the point under the midpoint stays'
  );
  t.ok(s.prevented() > 0, 'the pinch prevents the default (page zoom)');
  t.ok(s.changes() > 0, 'onChange fires');
  t.end();
});

test('pinch — the midpoint carries the data under it; pinching in zooms out', t => {
  const s = setup();
  const r = s.view.plotRect;
  const m0: P = [r.x + r.width / 2, r.y + r.height / 2];
  const m1: P = [m0[0] + 40, m0[1] - 30];
  const under = dataAt(s.view, ...m0);
  // Fingers 100 px apart → 50 px apart while the midpoint moves.
  pinch(s.fire, [m0[0] - 50, m0[1]], [m0[0] + 50, m0[1]], [m1[0] - 25, m1[1]], [m1[0] + 25, m1[1]]);
  const { xRange, yRange } = s.view.viewport;
  t.ok(near(span(xRange), 40), `x span 20 → ${span(xRange)}`);
  t.ok(near(span(yRange), 8), `y span 4 → ${span(yRange)}`);
  const now = dataAt(s.view, ...m1);
  t.ok(near(now[0], under[0]) && near(now[1], under[1]), 'the data point followed the midpoint');
  t.end();
});

test('pinch — from an axis band, one axis', t => {
  const s = setup();
  const r = s.view.plotRect;
  const bandY = r.y + r.height + 15;
  const cx = r.x + r.width / 2;
  const xAt = dataAt(s.view, cx, 0)[0];
  // First finger in the x band, second over the plot; horizontal spread
  // 80 → 160 px with some vertical wobble, which a one-axis pinch ignores.
  pinch(
    s.fire,
    [cx - 40, bandY],
    [cx + 40, bandY - 150],
    [cx - 80, bandY + 5],
    [cx + 80, bandY - 200]
  );
  let { xRange, yRange } = s.view.viewport;
  t.ok(near(span(xRange), 10), `x band: x span 20 → ${span(xRange)}`);
  t.ok(near(dataAt(s.view, cx, 0)[0], xAt), 'about the midpoint along x');
  t.deepEqual(yRange, [-2, 2], 'x band: y unchanged');
  s.fire('pointerup', 1, cx - 80, bandY + 5);
  s.fire('pointerup', 2, cx + 80, bandY - 200);

  const y = setup();
  const cy = r.y + r.height / 2;
  pinch(y.fire, [20, cy - 30], [300, cy + 30], [20, cy - 15], [300, cy + 15]);
  ({ xRange, yRange } = y.view.viewport);
  t.ok(near(span(yRange), 8), `y band, pinching in: y span 4 → ${span(yRange)}`);
  t.deepEqual(xRange, [-10, 10], 'y band: x unchanged');
  t.end();
});

test('pinch — under an aspect lock a band pinch zooms both axes (rule (a))', t => {
  const s = setup({ aspect: 1 });
  const aspect = pixelAspect(s.view);
  t.ok(near(aspect, 1, 1e-9), `locked pixel aspect ${aspect}`);
  const r = s.view.plotRect;
  const bandY = r.y + r.height + 15;
  const cx = r.x + r.width / 2;
  const x0 = span(s.view.viewport.xRange);
  const y0 = span(s.view.viewport.yRange);
  pinch(s.fire, [cx - 40, bandY], [cx + 40, bandY - 100], [cx - 80, bandY], [cx + 80, bandY - 100]);
  // The fingers' distance went from hypot(80, 100) to hypot(160, 100).
  const f = Math.hypot(160, 100) / Math.hypot(80, 100);
  t.ok(
    near(span(s.view.viewport.xRange), x0 / f),
    `x span ${x0} → ${span(s.view.viewport.xRange)}`
  );
  t.ok(
    near(span(s.view.viewport.yRange), y0 / f),
    `y span ${y0} → ${span(s.view.viewport.yRange)}`
  );
  t.ok(near(pixelAspect(s.view), 1, 1e-9), `pixel aspect holds: ${pixelAspect(s.view)}`);
  t.end();
});

test('pinch — lifting one finger continues as a one-finger pan without a jump', t => {
  const s = setup();
  const r = s.view.plotRect;
  const c: P = [r.x + r.width / 2, r.y + r.height / 2];
  pinch(s.fire, [c[0] - 50, c[1]], [c[0] + 50, c[1]], [c[0] - 100, c[1]], [c[0] + 100, c[1]]);
  const held = s.view.viewport;
  s.fire('pointerup', 2, c[0] + 100, c[1]);
  t.deepEqual(s.view.viewport, held, 'lifting a finger changes nothing');
  const under = dataAt(s.view, c[0] - 100, c[1]);
  s.fire('pointermove', 1, c[0] - 70, c[1] + 20);
  const now = dataAt(s.view, c[0] - 70, c[1] + 20);
  t.ok(near(now[0], under[0]) && near(now[1], under[1]), 'the remaining finger drags the plot');
  t.ok(near(span(s.view.viewport.xRange), 10), 'at the pinched scale');
  s.fire('pointerup', 1, c[0] - 70, c[1] + 20);

  // From a band, the remaining finger pans that axis.
  const b = setup();
  const bandY = r.y + r.height + 15;
  pinch(
    b.fire,
    [c[0] - 40, bandY],
    [c[0] + 40, bandY - 100],
    [c[0] - 80, bandY],
    [c[0] + 80, bandY - 100]
  );
  b.fire('pointerup', 1, c[0] - 80, bandY);
  const y = b.view.viewport.yRange;
  b.fire('pointermove', 2, c[0] + 120, bandY - 60);
  t.deepEqual(b.view.viewport.yRange, y, 'a band pinch continues as that axis’s pan');
  t.ok(near(span(b.view.viewport.xRange), 10), 'x keeps its pinched span');
  t.end();
});

test('pinch — only with zoom; a third finger and near fingers are harmless', t => {
  const p = setup({}, ['pan']);
  const r = p.view.plotRect;
  const c: P = [r.x + r.width / 2, r.y + r.height / 2];
  pinch(p.fire, [c[0] - 50, c[1]], [c[0] + 50, c[1]], [c[0] - 100, c[1]], [c[0] + 100, c[1]]);
  t.ok(near(span(p.view.viewport.xRange), 20), 'without zoom: no scaling');
  t.ok(near(p.view.viewport.xRange[0], -10 + (50 / r.width) * 20), 'the first finger pans');

  const s = setup();
  pinch(s.fire, [c[0] - 50, c[1]], [c[0] + 50, c[1]], [c[0] - 100, c[1]], [c[0] + 100, c[1]]);
  const held = s.view.viewport;
  s.fire('pointerdown', 3, 100, 100);
  s.fire('pointermove', 3, 200, 200);
  t.deepEqual(s.view.viewport, held, 'a third finger is ignored');

  const n = setup();
  pinch(n.fire, [c[0], c[1]], [c[0] + 2, c[1]], [c[0], c[1]], [c[0] + 30, c[1]]);
  const { xRange, yRange } = n.view.viewport;
  t.ok(
    [...xRange, ...yRange].every(Number.isFinite),
    'fingers starting 2 px apart give a finite view'
  );
  t.end();
});
