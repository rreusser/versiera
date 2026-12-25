/**
 * What the evaluator keeps of a sweep's curves (ticket 2576): each one
 * sampled at its own scale, which every view shares, and the view they
 * were then refined for.
 */

import type { TrajectoryResult } from './integrate.js';
import { needsOwnSamples, type PlaneWindow, type Scale } from './refine-for-view.js';
import type { ParametricSamples } from './sample-parametric.js';
import { ZOOM_RESAMPLE_FACTOR } from './view-ranges.js';

/** What a sweep's curves were last sampled for (ticket 2576). */
export interface SweptCurves {
  /** Every slot's value then: `base` holds while they are the same. */
  slots: Float64Array;
  /** Each curve at its own scale, whatever the view. */
  base: ParametricSamples[];
  /** Each trajectory of a flow, integrated, with its dense output (ticket 2577). */
  flows: TrajectoryResult[];
  /** The coarsest of their scales along each axis. */
  scale: Scale;
  /** The view they were then refined for, and the part of the plane that covers. */
  refined?: { view: PlaneWindow; window: PlaneWindow };
  /** Where sampling them asked a function beyond its limit (`beyondLimits`), kept while `base` is. */
  beyond?: string;
}

/** Count a curve made at `scale` in. */
export function coarsest(swept: SweptCurves, scale: Scale): void {
  swept.scale = [Math.min(swept.scale[0], scale[0]), Math.min(swept.scale[1], scale[1])];
}

/** When nothing was refined for the view, these samples are every view's, up to their scale. */
export function unrefined(swept: SweptCurves): void {
  const view = swept.refined?.view;
  if (view && !needsOwnSamples(view.scale, swept.scale)) delete swept.refined;
}

/** Whether the view shows more of the curves than their samples hold. */
export function outgrown(last: SweptCurves, now: PlaneWindow): boolean {
  if (!needsOwnSamples(now.scale, last.scale)) return false;
  if (!last.refined) return true;
  const { window, view } = last.refined;
  return (
    !(now.x[0] >= window.x[0] && now.x[1] <= window.x[1]) ||
    !(now.y[0] >= window.y[0] && now.y[1] <= window.y[1]) ||
    now.scale.some((s, k) => s > view.scale[k] * ZOOM_RESAMPLE_FACTOR)
  );
}
