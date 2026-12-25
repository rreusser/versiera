/**
 * The view an evaluator run samples for, and how much of the plane around
 * it the samples cover.
 */

import type { StageId } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import type { PlaneWindow } from './refine-for-view.js';

/**
 * The view a run samples for, by view axis symbol (`Plan.axes`). A stage
 * whose cell maps other names to the screen (`display.axes`, D33 §2)
 * reads each of its symbols' range from the view axis in the same screen
 * direction (`viewAxisOf`), so a cell-scoped `p` gets the horizontal one.
 */
export interface ViewRanges {
  /**
   * The range of each axis. Without `pixels`, the range a curve samples
   * its independent axis over. With `pixels`, the visible range: a curve
   * samples a window around its independent one, and its dependent one
   * sets the pixel tolerances.
   */
  ranges: Readonly<Record<SymbolId, readonly [number, number]>>;
  /**
   * Pixels across the plot along each axis (§6). A curve whose
   * independent axis has an entry is sampled adaptively (tickets 0071,
   * 0301); its dependent axis defaults to `FALLBACK_PLOT_PX`.
   */
  pixels?: Readonly<Record<SymbolId, number>>;
  /**
   * Axes whose range the view is fitting to the data. A curve whose
   * dependent axis is listed refines at the scale of its own grid values
   * inside the visible window (the provisional scale the auto-fit needs
   * to find poles, ticket 0255), not at `ranges[dependent]`.
   */
  fit?: readonly SymbolId[];
  /**
   * Contour stages whose caller draws a dense curve per pixel
   * (`StageCode.field`): contouring one stops when the curve proves
   * dense, and its output has no lines and `left`.
   */
  perPixel?: readonly StageId[];
  /**
   * Contours run only to see where the curve is (ticket 2584): one that
   * proves dense stops there (`ContourOutput.left`), and the run leaves no
   * record, so the window policy still answers for the last real one.
   */
  trial?: readonly StageId[];
  /**
   * Region stages whose caller draws no outline (its line is 0 wide and
   * has no halo): the sweep leaves the outline out, `xs` and `ys` empty.
   * Finding it is most of a region's cost.
   */
  noOutline?: readonly StageId[];
  /**
   * Grid samples per curve. Default 200 (the old `evaluatePlan`) for a
   * uniform curve, `CURVE_GRID_SAMPLES` for an adaptive one.
   */
  samples?: number;
}

/** The window is this many visible widths, centered on the view: a screen of panning each way. */
export const SAMPLE_WINDOW_FACTOR = 3;

/** Re-sample once the visible width shrinks below the sampled one divided by this. */
export const ZOOM_RESAMPLE_FACTOR = 2;

/** Plot size (px) assumed for an axis without a `pixels` entry. */
export const FALLBACK_PLOT_PX = 1000;

/** What a curve's samples depend on in the view: its ranges and pixels along the curve's axes. */
export function shownOf(
  view: ViewRanges,
  along: { independent: SymbolId; dependent: SymbolId }
): readonly number[] {
  return [along.independent, along.dependent].flatMap(axis => [
    ...(view.ranges[axis] ?? []),
    view.pixels?.[axis] ?? FALLBACK_PLOT_PX,
  ]);
}

/** Whether `now` is the view that `last` was sampled for; both are `shownOf`'s. */
export function sameView(now: readonly number[], last: readonly number[]): boolean {
  return now.length === last.length && now.every((v, k) => v === last[k]);
}

/** The visible part of the plane and its scale; undefined without ranges and pixels. */
export function planeOf(view: ViewRanges, axes: readonly SymbolId[]): PlaneWindow | undefined {
  const [x, y] = [view.ranges[axes[0]], view.ranges[axes[1]]];
  if (!x || !y || !view.pixels) return undefined;
  const px = (axis: SymbolId) => view.pixels?.[axis] ?? FALLBACK_PLOT_PX;
  const scale = [px(axes[0]) / (x[1] - x[0]), px(axes[1]) / (y[1] - y[0])] as const;
  return scale.every(s => s > 0 && Number.isFinite(s)) ? { x, y, scale } : undefined;
}

/** The view, `SAMPLE_WINDOW_FACTOR` times as wide and as tall. */
export function around({ x, y, scale }: PlaneWindow): PlaneWindow {
  const grow = ([lo, hi]: readonly [number, number]): [number, number] => {
    const more = ((hi - lo) * (SAMPLE_WINDOW_FACTOR - 1)) / 2;
    return [lo - more, hi + more];
  };
  return { x: grow(x), y: grow(y), scale };
}

export function samePlane(a: PlaneWindow | undefined, b: PlaneWindow): boolean {
  const of = (p: PlaneWindow) => [...p.x, ...p.y, ...p.scale];
  return a !== undefined && of(a).every((v, k) => v === of(b)[k]);
}
