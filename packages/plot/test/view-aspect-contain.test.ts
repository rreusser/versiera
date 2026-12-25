/**
 * Ticket 0191: with `aspect` and both `x-range` and `y-range`, the View
 * keeps the whole requested region in view at the locked aspect
 * ("contain", matplotlib's adjustable='datalim'): the extent that is
 * too small for the plot rect's shape grows; neither ever shrinks. This
 * holds on the first frame and after any resize until the user pans or
 * zooms. GPU-free: a stub container whose size the test changes.
 */

import test from 'tape';
import { View } from '../src/render/view.js';

const g = globalThis as { window?: unknown };
if (g.window === undefined) g.window = { devicePixelRatio: 1 };

function makeView(size: { width: number; height: number }) {
  const container = { getBoundingClientRect: () => ({ ...size }) } as unknown as HTMLElement;
  return { view: new View(container), size };
}

/** Pixels-per-y-unit over pixels-per-x-unit for the current window. */
function pixelAspect(view: View): number {
  const { xRange, yRange } = view.viewport;
  const r = view.plotRect;
  return r.height / (yRange[1] - yRange[0]) / (r.width / (xRange[1] - xRange[0]));
}

function containsSquare(view: View, half: number): boolean {
  const { xRange, yRange } = view.viewport;
  const eps = 1e-9;
  return (
    xRange[0] <= -half + eps &&
    xRange[1] >= half - eps &&
    yRange[0] <= -half + eps &&
    yRange[1] >= half - eps
  );
}

const spec = {
  xRange: [-2.5, 2.5] as [number, number],
  yRange: [-2.5, 2.5] as [number, number],
  aspect: 1,
};

const shapes = [
  { name: 'wide', width: 900, height: 400 },
  { name: 'tall', width: 400, height: 900 },
  { name: 'square-ish', width: 500, height: 500 },
];

for (const shape of shapes) {
  test(`aspect contain — first frame, ${shape.name} container`, t => {
    const { view } = makeView({ width: shape.width, height: shape.height });
    view.apply(spec);
    t.ok(Math.abs(pixelAspect(view) - 1) < 1e-9, `aspect is 1 (got ${pixelAspect(view)})`);
    t.ok(containsSquare(view, 2.5), `whole 5×5 square visible: ${JSON.stringify(view.viewport)}`);
    const { xRange, yRange } = view.viewport;
    const minSpan = Math.min(xRange[1] - xRange[0], yRange[1] - yRange[0]);
    t.ok(Math.abs(minSpan - 5) < 1e-9, 'the tighter extent is exactly 5 (expanded, not padded)');
    t.end();
  });
}

test('aspect contain — survives resizes in both directions', t => {
  const { view, size } = makeView({ width: 900, height: 400 });
  view.apply(spec);
  for (const [w, h] of [
    [400, 900],
    [900, 400],
    [300, 300],
    [1200, 350],
  ]) {
    size.width = w;
    size.height = h;
    view.remeasure();
    t.ok(Math.abs(pixelAspect(view) - 1) < 1e-9, `${w}×${h}: aspect 1`);
    t.ok(
      containsSquare(view, 2.5),
      `${w}×${h}: whole square visible ${JSON.stringify(view.viewport)}`
    );
  }
  t.end();
});

test('aspect contain — getView round-trips to the same window', t => {
  const { view } = makeView({ width: 900, height: 400 });
  view.apply(spec);
  const before = view.viewport;
  const def = view.toDefinition();
  view.apply({ xRange: def['x-range'], yRange: def['y-range'], aspect: def.aspect });
  const after = view.viewport;
  const close = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  t.ok(close(before.xRange, after.xRange) && close(before.yRange, after.yRange), 'same window');
  t.end();
});

test('aspect contain — after a zoom, a resize keeps aspect without snapping back', t => {
  const { view, size } = makeView({ width: 900, height: 400 });
  view.apply(spec);
  const containedX = view.viewport.xRange;
  view.zoomAt(2, 300, 200); // factor > 1 zooms in
  const zoomedX = view.viewport.xRange;
  size.width = 800;
  view.remeasure();
  t.ok(Math.abs(pixelAspect(view) - 1) < 1e-9, 'aspect 1 after resize');
  t.ok(
    view.viewport.xRange[1] - view.viewport.xRange[0] < (containedX[1] - containedX[0]) / 1.5,
    'zoom kept (did not re-contain the 5×5 region)'
  );
  t.ok(
    Math.abs(view.viewport.xRange[1] - view.viewport.xRange[0] - (zoomedX[1] - zoomedX[0])) < 1e-9,
    'x extent preserved'
  );
  t.end();
});

test('2864: the view as asked for keeps its ranges until a pan or zoom', t => {
  const { view } = makeView({ width: 900, height: 400 });
  view.apply({ xRange: [-1, 1], yRange: [-1, 1], aspect: 1 });
  const live = view.toDefinition();
  t.ok(live['x-range']![1] > 1.5, `the window is wider than what was asked: ${live['x-range']}`);
  const asked = view.toDefinition(true);
  t.deepEqual(
    [asked['x-range'], asked['y-range']],
    [
      [-1, 1],
      [-1, 1],
    ],
    'asked for: as given'
  );
  t.equal(asked.aspect, 1);
  view.apply({ xRange: [-1, 1], aspect: 1 });
  const half = view.toDefinition(true);
  t.deepEqual(half['x-range'], [-1, 1], 'a range that was given');
  t.deepEqual(
    half['y-range'],
    view.toDefinition()['y-range'],
    'and the window for one that was not'
  );
  view.apply({ xRange: [-1, 1], yRange: [-1, 1], aspect: 1 });
  view.pan(40, 0);
  t.deepEqual(view.toDefinition(true), view.toDefinition(), 'after a pan: the window');
  view.reset();
  t.deepEqual(view.toDefinition(true)['x-range'], [-1, 1], 'a reset is the request again');
  t.end();
});
