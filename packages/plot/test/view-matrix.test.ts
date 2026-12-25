/**
 * dataToClipMatrix / pixelToClipMatrix — the pure view math behind the
 * custom-layer escape hatch's `viewMatrix`. Verified against the
 * scalar dataToCanvas mapping: data → (matrix) → clip must agree with
 * data → (dataToCanvas) → CSS pixel → clip.
 */

import test from 'tape';
import {
  dataToCanvas,
  dataToClipMatrix,
  pixelToClipMatrix,
  type Viewport,
  type PlotRect,
} from '../src/render/viewport.js';

/** Apply a column-major mat4 to (x, y, 0, 1); return (x', y'). */
function apply(m: Float32Array, x: number, y: number): [number, number] {
  return [m[0] * x + m[4] * y + m[12], m[1] * x + m[5] * y + m[13]];
}

/** CSS pixel (top-left origin, y-down) → clip space. */
function pxToClip(px: number, py: number, cssW: number, cssH: number): [number, number] {
  return [(px / cssW) * 2 - 1, 1 - (py / cssH) * 2];
}

const viewport: Viewport = { xRange: [-2, 3], yRange: [-1, 4] };
const rect: PlotRect = { x: 48, y: 12, width: 580, height: 440 };
const cssW = 640;
const cssH = 480;

test('dataToClipMatrix agrees with dataToCanvas + pixel→clip', t => {
  const m = dataToClipMatrix(viewport, rect, cssW, cssH);
  const samples: Array<[number, number]> = [
    [-2, -1], // viewport min corner
    [3, 4], // viewport max corner
    [0.5, 1.5], // viewport center
    [1, 0],
    [-7, 11], // outside the viewport — the map is affine, still exact
  ];
  for (const [dx, dy] of samples) {
    const [cx, cy] = apply(m, dx, dy);
    const [px, py] = dataToCanvas(dx, dy, viewport, rect);
    const [ex, ey] = pxToClip(px, py, cssW, cssH);
    t.ok(Math.abs(cx - ex) < 1e-5, `x of (${dx},${dy}): ${cx} ≈ ${ex}`);
    t.ok(Math.abs(cy - ey) < 1e-5, `y of (${dx},${dy}): ${cy} ≈ ${ey}`);
  }
  t.end();
});

test('dataToClipMatrix maps viewport corners to plotRect corners', t => {
  const m = dataToClipMatrix(viewport, rect, cssW, cssH);
  // Data-space min corner (xLo, yLo) lands at the plot rect's bottom-left.
  const [blx, bly] = apply(m, viewport.xRange[0], viewport.yRange[0]);
  const [eblx, ebly] = pxToClip(rect.x, rect.y + rect.height, cssW, cssH);
  t.ok(Math.abs(blx - eblx) < 1e-5, 'bottom-left x');
  t.ok(Math.abs(bly - ebly) < 1e-5, 'bottom-left y');
  // Max corner (xHi, yHi) lands at the rect's top-right.
  const [trx, try_] = apply(m, viewport.xRange[1], viewport.yRange[1]);
  const [etrx, etry] = pxToClip(rect.x + rect.width, rect.y, cssW, cssH);
  t.ok(Math.abs(trx - etrx) < 1e-5, 'top-right x');
  t.ok(Math.abs(try_ - etry) < 1e-5, 'top-right y');
  t.end();
});

test('pixelToClipMatrix maps CSS pixels to clip space', t => {
  const m = pixelToClipMatrix(cssW, cssH);
  const cases: Array<[number, number]> = [
    [0, 0],
    [cssW, cssH],
    [cssW / 2, cssH / 2],
    [48, 12],
  ];
  for (const [px, py] of cases) {
    const [cx, cy] = apply(m, px, py);
    const [ex, ey] = pxToClip(px, py, cssW, cssH);
    t.ok(Math.abs(cx - ex) < 1e-5, `x of (${px},${py})`);
    t.ok(Math.abs(cy - ey) < 1e-5, `y of (${px},${py})`);
  }
  t.end();
});
