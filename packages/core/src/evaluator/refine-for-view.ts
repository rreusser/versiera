/**
 * A parametric curve's samples, refined where a view looks closely
 * (ticket 2576).
 *
 * `sampleParametric` draws a curve once, at the scale of its own extent,
 * and so does `integrateTrajectory` a flow's, whose points between come
 * from its dense output (ticket 2577).
 * Zoomed in, that polyline's chords are what shows. Here the intervals of
 * it that may cross the view are split until their chords are within
 * `VIEW_TOL_PX` of the curve at the view's scale; the rest stay as they
 * were, off screen.
 *
 * An interval carries a *margin*: how far the curve may be from its
 * chord, in the view's pixels. At first that is what the base sampling
 * allows, many pixels in a deep zoom. Each split measures it, and lets it
 * fall by no more than the factor 4 that halving a smooth curve's
 * interval gives. An interval further than its margin from the view is
 * done, and so is one whose margin is under the tolerance. So a zoom by
 * `R` costs a number of levels like `log R`, on the few intervals that
 * are still near the view.
 *
 * The intervals are split a level at a time, so that a budget that runs
 * out leaves the whole view a little coarse rather than a part of it.
 */

import { JUMP_PX, REFINE_TOL_PX } from './sample-curve.js';
import type { PlaneCurve } from './sample-parametric.js';

/** Pixels per unit, along x and along y. */
export type Scale = readonly [number, number];

/** How far a chord in the view may be from the curve, pixels. */
export const VIEW_TOL_PX = REFINE_TOL_PX / 2;
/**
 * How far past the base sampling's scale a view goes before it needs its
 * own samples. The base's chords are mostly within a quarter of its
 * tolerance, so a whole curve in an ordinary plot costs nothing more.
 */
export const VIEW_SCALE_SLACK = 4;
/** A chord in the view longer than this is split, so that `f32` ends far off screen do not tilt it. */
const MAX_VIEW_CHORD_PX = 4096;
/** Where the budget runs out with a chord this far off, the base's samples are kept: these are no better. */
const UNRESOLVED_PX = 8;
/** A half with more than this share of its interval's length may hold a jump. */
const JUMP_SHARE = 0.9;
/** Levels at most: past them a parameter's interval has no doubles left inside. */
const MAX_LEVELS = 80;

/** Part of the plane, and its scale in pixels per unit. */
export interface PlaneWindow {
  x: readonly [number, number];
  y: readonly [number, number];
  scale: Scale;
}

/** A curve's points, in order of its parameter. */
export interface CurvePoints {
  ts: ArrayLike<number>;
  xs: ArrayLike<number>;
  ys: ArrayLike<number>;
  breakBefore: readonly number[];
}

export interface RefinedSamples extends CurvePoints {
  /** 1 for each point this pass added; absent when it added none, and these are the base's. */
  added?: Uint8Array;
  evals: number;
}

/** How many times finer `scale` is than `base`, along the axis where it is finest. */
const finer = (scale: Scale, base: Scale): number =>
  Math.max(scale[0] / base[0], scale[1] / base[1]);

/** Whether a view at `scale` shows more than samples made at `base` hold. */
export function needsOwnSamples(scale: Scale, base: Scale): boolean {
  return finer(scale, base) > VIEW_SCALE_SLACK;
}

export function refineForView(
  f: PlaneCurve,
  base: CurvePoints & { scale: Scale },
  window: PlaneWindow,
  maxEvals: number
): RefinedSamples {
  const [sx, sy] = window.scale;
  const cx = (window.x[0] + window.x[1]) / 2;
  const cy = (window.y[0] + window.y[1]) / 2;
  const halfW = ((window.x[1] - window.x[0]) / 2) * sx;
  const halfH = ((window.y[1] - window.y[0]) / 2) * sy;
  const n = base.ts.length;
  /** The points, the base's first; `next` is the one after each, in order of the parameter. */
  const { T, X, Y, next } = scratch(n + maxEvals);
  let count = n;
  T.set(base.ts);
  X.set(base.xs);
  Y.set(base.ys);
  for (let i = 0; i < n; i++) next[i] = i + 1 < n ? i + 1 : -1;
  /** No segment from this point to the next. */
  const brk = new Set<number>();
  for (const i of base.breakBefore) brk.add(i - 1);
  const out = new Float64Array(2);
  let evals = 0;

  const ok = (i: number): boolean => Number.isFinite(X[i]) && Number.isFinite(Y[i]);
  const length = (a: number, b: number): number =>
    Math.hypot((X[b] - X[a]) * sx, (Y[b] - Y[a]) * sy);
  /** The distance in pixels from point `j` to the chord of `a` and `b`. */
  const offChord = (a: number, b: number, j: number): number => {
    const ux = (X[b] - X[a]) * sx;
    const uy = (Y[b] - Y[a]) * sy;
    const vx = (X[j] - X[a]) * sx;
    const vy = (Y[j] - Y[a]) * sy;
    const uu = ux * ux + uy * uy;
    const s = uu > 0 ? Math.max(0, Math.min(1, (vx * ux + vy * uy) / uu)) : 0;
    return Math.hypot(vx - s * ux, vy - s * uy);
  };
  /** Whether the chord of `a` and `b` comes within `margin` pixels of the window (its box grown by it). */
  const near = (a: number, b: number, margin: number): boolean =>
    crosses(
      (X[a] - cx) * sx,
      (Y[a] - cy) * sy,
      (X[b] - cx) * sx,
      (Y[b] - cy) * sy,
      halfW + margin,
      halfH + margin
    );

  /** The intervals to split, by their left point, and the margin of each. */
  let queue: number[] = [];
  let margins: number[] = [];
  const consider = (a: number, b: number, margin: number): void => {
    const [aOk, bOk] = [ok(a), ok(b)];
    if (!aOk && !bOk) return;
    if (!(aOk && bOk)) {
      // The edge of where the curve is defined: found to the last double.
      const v = aOk ? a : b;
      if (!near(v, v, margin)) return;
    } else {
      if (!near(a, b, margin)) return;
      const px = length(a, b);
      // Under a pixel long, what is left of the margin is rounding.
      const done = margin <= VIEW_TOL_PX || (px <= 1 && margin <= 4);
      if (done && px <= MAX_VIEW_CHORD_PX) return;
    }
    queue.push(a);
    margins.push(margin);
  };

  const held = REFINE_TOL_PX * finer(window.scale, base.scale);
  /** What the point says of the intervals beside it: how far it is off its neighbors' chord. */
  const bend = (i: number): number =>
    i > 0 && i + 1 < n && !brk.has(i - 1) && !brk.has(i) ? offChord(i - 1, i + 1, i) : 0;
  for (let i = 0; i + 1 < n; i++) {
    if (brk.size > 0 && brk.has(i)) continue;
    // A bend is at most the interval's length, so most are far enough as they are.
    const most = held + (ok(i) && ok(i + 1) ? length(i, i + 1) : 0);
    if (ok(i) && Math.abs(X[i] - cx) * sx > halfW + 2 * most) continue;
    if (ok(i) && Math.abs(Y[i] - cy) * sy > halfH + 2 * most) continue;
    consider(i, i + 1, Math.max(held, bend(i), bend(i + 1)));
  }
  if (queue.length === 0) return { ...pointsOf(base), evals };

  for (let level = 0; level < MAX_LEVELS && queue.length > 0 && evals < maxEvals; level++) {
    const now = queue;
    const given = margins;
    queue = [];
    margins = [];
    for (let k = 0; k < now.length; k++) {
      const a = now[k];
      if (evals >= maxEvals) {
        margins.push(given[k]);
        continue;
      }
      const b = next[a];
      // Off the middle, so that a curve in step with the halves is seen.
      const share = level % 2 === 0 ? 0.47 : 0.54;
      let t = T[a] + (T[b] - T[a]) * share;
      if (!(t > T[a] && t < T[b])) t = T[a] + (T[b] - T[a]) / 2;
      if (!(t > T[a] && t < T[b])) {
        // No parameter between them, and still apart: a jump.
        if (ok(a) && ok(b) && length(a, b) > JUMP_PX) brk.add(a);
        continue;
      }
      out[0] = NaN;
      out[1] = NaN;
      f(t, out);
      evals++;
      const j = count++;
      T[j] = t;
      X[j] = out[0];
      Y[j] = out[1];
      next[j] = b;
      next[a] = j;
      const margin = ok(a) && ok(b) && ok(j) ? Math.max(offChord(a, b, j), given[k] / 4) : given[k];
      // A half with nearly the whole length may hold a jump, whose points
      // lie on its chord however long it is: the split shows nothing of it.
      const whole = length(a, b);
      const of = (p: number, q: number): number =>
        whole > JUMP_PX && length(p, q) > JUMP_SHARE * whole ? given[k] : margin;
      consider(a, j, of(a, j));
      consider(j, b, of(j, b));
    }
  }

  // More curve in the view than the budget can follow: chords between
  // points far apart on it would be lines that are not there.
  if (evals >= maxEvals && margins.some(m => m > UNRESOLVED_PX)) {
    return { ...pointsOf(base), evals };
  }

  const ts = new Float64Array(count);
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const added = new Uint8Array(count);
  let m = 0;
  const breakBefore: number[] = [];
  let pending = false;
  for (let i = n > 0 ? 0 : -1; i >= 0; i = next[i]) {
    if (!ok(i)) {
      pending = true;
      continue;
    }
    if (pending && m > 0) breakBefore.push(m);
    ts[m] = T[i];
    xs[m] = X[i];
    ys[m] = Y[i];
    added[m++] = i < n ? 0 : 1;
    pending = brk.has(i);
  }
  return {
    ts: ts.subarray(0, m),
    xs: xs.subarray(0, m),
    ys: ys.subarray(0, m),
    breakBefore,
    added: added.subarray(0, m),
    evals,
  };
}

const pointsOf = ({ ts, xs, ys, breakBefore }: CurvePoints): CurvePoints => ({
  ts,
  xs,
  ys,
  breakBefore,
});

/**
 * Which points of a polyline cut from `fine` (by `display.omit`) this pass
 * added, as `fine.added` says it of its own.
 */
export function addedAmong(fine: RefinedSamples, ts: ArrayLike<number>): Uint8Array | undefined {
  if (!fine.added || ts === fine.ts) return fine.added;
  const out = new Uint8Array(ts.length);
  for (let i = 0, k = 0; i < ts.length; i++) {
    while (k < fine.ts.length && fine.ts[k] < ts[i]) k++;
    if (k < fine.ts.length && fine.ts[k] === ts[i]) out[i] = fine.added[k];
  }
  return out;
}

let kept: { T: Float64Array; X: Float64Array; Y: Float64Array; next: Int32Array } | null = null;
/** Working arrays of at least `size` entries, the same ones each call while they are large enough. */
function scratch(size: number) {
  if (!kept || kept.T.length < size) {
    kept = {
      T: new Float64Array(size),
      X: new Float64Array(size),
      Y: new Float64Array(size),
      next: new Int32Array(size),
    };
  }
  return kept;
}

/** Whether a segment meets the box of half sizes `w`, `h` about the origin. */
function crosses(x0: number, y0: number, x1: number, y1: number, w: number, h: number): boolean {
  let lo = 0;
  let hi = 1;
  for (const [p, q, half] of [
    [x0, x1, w],
    [y0, y1, h],
  ]) {
    const d = q - p;
    if (d === 0) {
      if (Math.abs(p) > half) return false;
      continue;
    }
    const s = (-half - p) / d;
    const e = (half - p) / d;
    lo = Math.max(lo, Math.min(s, e));
    hi = Math.min(hi, Math.max(s, e));
    if (lo > hi) return false;
  }
  return true;
}
