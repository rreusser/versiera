/**
 * Viewport — the data-space window currently visible on the plot.
 *
 * Pan and zoom are pure data-space transformations of the viewport.
 * Mouse events translate to viewport mutations through these helpers.
 */

export interface Viewport {
  xRange: [number, number];
  yRange: [number, number];
}

/**
 * The pixel rectangle inside the canvas that the plot occupies. Axes
 * (tick labels, gridlines) live in the gutters between this rect and
 * the canvas edges.
 */
export interface PlotRect {
  /** Left edge in canvas pixels (relative to ctx scale, i.e. CSS pixels) */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where a view stops (ticket 2579). A double has about 16 digits, so a
 * view is right down to a width of 4e-13 of its distance from 0; a little
 * further in, what it draws is stepped, then gone. `VIEW_MIN_RELATIVE` of
 * that distance is the narrowest, some 4500 doubles across, and
 * `VIEW_MIN_SPAN` the narrowest at 0 itself. The widest is
 * `VIEW_MAX_SPAN`, short of where a width overflows.
 */
export const VIEW_MIN_RELATIVE = 1e-12;
export const VIEW_MIN_SPAN = 1e-300;
export const VIEW_MAX_SPAN = 1e300;

type Range = readonly [number, number];

/** The narrowest range about where this one is. */
export function narrowestSpan([lo, hi]: Range): number {
  return Math.max(VIEW_MIN_SPAN, VIEW_MIN_RELATIVE * Math.abs(lo / 2 + hi / 2));
}

/**
 * Whether a range can be drawn. Twice past either limit still can: a view
 * on the limit may be panned away from 0 or read back with its ends
 * rounded.
 */
export function drawableRange(range: Range): boolean {
  const span = range[1] - range[0];
  return span >= narrowestSpan(range) / 2 && !tooWide(range);
}

/** Whether a range is past the widest (or its width overflows), rather than too narrow. */
export const tooWide = ([lo, hi]: Range): boolean => !(hi - lo <= 2 * VIEW_MAX_SPAN);

/** The range, or the nearest drawable one with its center. */
export function clampRange(range: Range): [number, number] {
  if (drawableRange(range)) return [range[0], range[1]];
  const middle = range[0] / 2 + range[1] / 2;
  const center = Number.isFinite(middle) ? middle : 0;
  const half = (tooWide(range) ? VIEW_MAX_SPAN : narrowestSpan([center, center])) / 2;
  return [center - half, center + half];
}

/** Which limit a range is on: as narrow or as wide as a view gets. */
export function rangeLimit(range: Range): 'narrow' | 'wide' | undefined {
  const span = range[1] - range[0];
  if (span <= narrowestSpan(range) * (1 + 1e-6)) return 'narrow';
  if (span >= VIEW_MAX_SPAN * (1 - 1e-6)) return 'wide';
  return undefined;
}

/** `factor`, or as much of it as keeps a range zoomed about `anchor` within the limits. */
function factorWithin(range: Range, factor: number, anchor: number): number {
  const span = range[1] - range[0];
  if (factor < 1) return Math.max(factor, Math.min(1, span / VIEW_MAX_SPAN));
  const end = (v: number) => anchor + (v - anchor) / factor;
  return Math.min(factor, Math.max(1, span / narrowestSpan([end(range[0]), end(range[1])])));
}

/** A panned range, or the one it came from where that cannot be drawn. */
const reached = (panned: Range, from: Range): [number, number] => {
  const r = drawableRange(panned) ? panned : from;
  return [r[0], r[1]];
};

/** Map a data coordinate to a canvas pixel coordinate. */
export function dataToCanvas(
  dx: number,
  dy: number,
  viewport: Viewport,
  rect: PlotRect
): [number, number] {
  const px =
    rect.x + ((dx - viewport.xRange[0]) / (viewport.xRange[1] - viewport.xRange[0])) * rect.width;
  // Canvas y grows downward; data y is mathematical (up = high).
  const py =
    rect.y +
    rect.height -
    ((dy - viewport.yRange[0]) / (viewport.yRange[1] - viewport.yRange[0])) * rect.height;
  return [px, py];
}

/** Map a canvas pixel coordinate (relative to the canvas, in CSS px) to data space. */
export function canvasToData(
  px: number,
  py: number,
  viewport: Viewport,
  rect: PlotRect
): [number, number] {
  const x =
    viewport.xRange[0] + ((px - rect.x) / rect.width) * (viewport.xRange[1] - viewport.xRange[0]);
  const y =
    viewport.yRange[0] +
    ((rect.y + rect.height - py) / rect.height) * (viewport.yRange[1] - viewport.yRange[0]);
  return [x, y];
}

/**
 * Pan a viewport by a delta expressed in canvas pixels. The corresponding
 * data-space translation depends on the plot rect's pixel size.
 */
export function panViewportPx(
  viewport: Viewport,
  dxPx: number,
  dyPx: number,
  rect: PlotRect
): Viewport {
  const xWidth = viewport.xRange[1] - viewport.xRange[0];
  const yHeight = viewport.yRange[1] - viewport.yRange[0];
  // Drag right → see more of the left side → xRange shifts left (subtract).
  const dx = (dxPx / rect.width) * xWidth;
  // Drag down → see more of the top → yRange shifts up (add).
  const dy = (dyPx / rect.height) * yHeight;
  return {
    xRange: reached([viewport.xRange[0] - dx, viewport.xRange[1] - dx], viewport.xRange),
    yRange: reached([viewport.yRange[0] + dy, viewport.yRange[1] + dy], viewport.yRange),
  };
}

/**
 * Zoom a viewport by `factor` (e.g. 1.1 = zoom in slightly), keeping
 * the data point under `(anchorPx, anchorPy)` fixed in canvas space.
 *
 * factor > 1 zooms IN (smaller visible range). factor < 1 zooms OUT.
 * At a limit (ticket 2579) it takes what it can of the factor, the same
 * for both `axes`, so that their scales keep their ratio.
 */
export function zoomViewportAt(
  viewport: Viewport,
  factor: number,
  anchorPx: number,
  anchorPy: number,
  rect: PlotRect,
  axes: 'x' | 'y' | 'both' = 'both'
): Viewport {
  const [ax, ay] = canvasToData(anchorPx, anchorPy, viewport, rect);
  let within = factor;
  if (axes !== 'y') within = factorWithin(viewport.xRange, within, ax);
  if (axes !== 'x') within = factorWithin(viewport.yRange, within, ay);
  if (within === 1) {
    return { xRange: [...viewport.xRange], yRange: [...viewport.yRange] };
  }
  const inv = 1 / within;
  return {
    xRange: [ax + (viewport.xRange[0] - ax) * inv, ax + (viewport.xRange[1] - ax) * inv],
    yRange: [ay + (viewport.yRange[0] - ay) * inv, ay + (viewport.yRange[1] - ay) * inv],
  };
}

/**
 * Pan one axis by a canvas-pixel delta along it (ticket 0452): `x` takes
 * a horizontal delta, `y` a vertical one (canvas y down). The other
 * range is returned as it was.
 */
export function panViewportAxisPx(
  viewport: Viewport,
  axis: 'x' | 'y',
  dPx: number,
  rect: PlotRect
): Viewport {
  const panned = panViewportPx(viewport, axis === 'x' ? dPx : 0, axis === 'y' ? dPx : 0, rect);
  return axis === 'x'
    ? { xRange: panned.xRange, yRange: [viewport.yRange[0], viewport.yRange[1]] }
    : { xRange: [viewport.xRange[0], viewport.xRange[1]], yRange: panned.yRange };
}

/**
 * Zoom one axis by `factor` about the data coordinate under the canvas
 * point `(anchorPx, anchorPy)` (ticket 0452); only that axis's anchor
 * coordinate matters. The other range is returned as it was.
 */
export function zoomViewportAxisAt(
  viewport: Viewport,
  axis: 'x' | 'y',
  factor: number,
  anchorPx: number,
  anchorPy: number,
  rect: PlotRect
): Viewport {
  const zoomed = zoomViewportAt(viewport, factor, anchorPx, anchorPy, rect, axis);
  return axis === 'x'
    ? { xRange: zoomed.xRange, yRange: [viewport.yRange[0], viewport.yRange[1]] }
    : { xRange: [viewport.xRange[0], viewport.xRange[1]], yRange: zoomed.yRange };
}

/**
 * Compute the data-space → clip-space matrix as a 16-float
 * column-major Float32Array. Pure math — usable by the View (for the
 * custom-layer escape hatch) and by GPU renderers alike.
 *
 * Far from the origin the f32 translation loses precision; renderers
 * that need it fold a data origin into {@link dataToClipMatrix64}
 * instead (ticket 0165).
 */
export function dataToClipMatrix(
  viewport: Viewport,
  rect: PlotRect,
  cssWidth: number,
  cssHeight: number
): Float32Array {
  return new Float32Array(dataToClipMatrix64(viewport, rect, cssWidth, cssHeight));
}

/** {@link dataToClipMatrix} in float64, before rounding to f32. */
export function dataToClipMatrix64(
  viewport: Viewport,
  rect: PlotRect,
  cssWidth: number,
  cssHeight: number
): Float64Array {
  const [xLo, xHi] = viewport.xRange;
  const [yLo, yHi] = viewport.yRange;
  const sx = (2 * rect.width) / (cssWidth * (xHi - xLo));
  const tx = -xLo * sx + (rect.x * 2) / cssWidth - 1;
  const sy = (2 * rect.height) / (cssHeight * (yHi - yLo));
  const ty = -yLo * sy + 1 - ((rect.y + rect.height) * 2) / cssHeight;
  // prettier-ignore
  return new Float64Array([
    sx, 0,  0, 0,
    0,  sy, 0, 0,
    0,  0,  1, 0,
    tx, ty, 0, 1,
  ]);
}

/**
 * Compute the pixel-space → clip-space matrix as a 16-float
 * column-major Float32Array. Pixels are CSS pixels (top-left origin,
 * y-down); clip space has bottom-left at -1, top-right at +1.
 */
export function pixelToClipMatrix(cssWidth: number, cssHeight: number): Float32Array {
  const sx = 2 / cssWidth;
  const sy = -2 / cssHeight; // canvas y down → clip y up
  // prettier-ignore
  return new Float32Array([
    sx, 0,  0, 0,
    0,  sy, 0, 0,
    0,  0,  1, 0,
    -1, 1,  0, 1,
  ]);
}

/**
 * Build the inverse-of-view matrix as a 16-float column-major array.
 * Maps clip-space [−1, 1]² → data-space (Re, Im) but ONLY across the
 * plotRect — the rest of the canvas would map outside data-space, so
 * callers are expected to scissor to the plot rect.
 */
export function clipToDataInverse(
  viewport: Viewport,
  rect: PlotRect,
  cssWidth: number,
  cssHeight: number
): Float32Array {
  const [xLo, xHi] = viewport.xRange;
  const [yLo, yHi] = viewport.yRange;

  // Forward (data → clip): identical to dataToClipMatrix.
  const sx = (2 * rect.width) / (cssWidth * (xHi - xLo));
  const tx = -xLo * sx + (rect.x * 2) / cssWidth - 1;
  const sy = (2 * rect.height) / (cssHeight * (yHi - yLo));
  const ty = -yLo * sy + 1 - ((rect.y + rect.height) * 2) / cssHeight;

  // Inverse (clip → data): a clip vector (X, Y) corresponds to
  // (data_x, data_y) where data_x = (X - tx) / sx, data_y = (Y - ty) / sy.
  const isx = 1 / sx;
  const isy = 1 / sy;
  // prettier-ignore
  return new Float32Array([
    isx, 0,   0, 0,
    0,   isy, 0, 0,
    0,   0,   1, 0,
    -tx * isx, -ty * isy, 0, 1,
  ]);
}
