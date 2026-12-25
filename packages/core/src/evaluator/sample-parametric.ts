/**
 * Adaptive sampling of a parametric curve `t ↦ (X(t), Y(t))` (ticket
 * 0076): ticket 0071's sampler (`sample-curve.ts`) carried over
 * from a graph `y(x)` to a curve in the plane, with the same tolerances.
 *
 * The difference is the screen scale. An explicit curve refines at the
 * view's pixel scale and re-samples when the view outgrows it. A
 * comprehension's interval does not move with the view, so a curve is
 * sampled once per slider change and never on pan or zoom: it refines
 * at the scale of its own extent, `SWEEP_PLOT_PX` pixels across its
 * wider side, the size it has when auto-fit frames it. A view zoomed in
 * past that refines these samples where it looks (`refine-for-view.ts`,
 * ticket 2576).
 *
 * Steps:
 *   1. Uniform grid in t, of half the samples asked for.
 *   2. The scale: a robust box around the grid's finite points (the
 *      `ROBUST_QUANTILE` quantiles on each axis), so a few points near a
 *      pole do not shrink the rest of the curve to a dot. Points further
 *      than `CLAMP_SCREENS` box sizes from it are *invalid*, like NaN.
 *   3. Refinement, by looking inside each interval: one more point (its
 *      *probe*) a little off its middle, which is the other half of the
 *      samples. A probe further than `REFINE_TOL_PX` from the interval's
 *      chord splits the interval there, and each half is probed in turn,
 *      worst first while the budget lasts. Every probe is a point of the
 *      result, so nothing evaluated is thrown away.
 *      A probe is also off its chord when it is on it but far from where
 *      steady motion would put it (`SLIP_SHARE`), and a chord longer than
 *      `MAX_CHORD_PX` is split whatever its probe says. Then the points
 *      are read three at a time: a middle one off the chord of its
 *      neighbors splits the intervals beside it. These three are for a
 *      curve that turns within an interval and comes back to its chord,
 *      which one probe can miss.
 *      An interval whose error does not shrink as it is split, beside a
 *      flat half, holds a jump: after `STUCK_LEVELS` it is left to 4a.
 *
 *      (The first version read only the points it had, three at a time.
 *      A curve in step with the grid, `sin(255 t)` on 256 samples, was
 *      drawn as a line, and `(t, sin(1/t))` on [0.01, 1], sixteen
 *      oscillations, was 477 px off with a quarter of its budget spent.)
 *   4. Breaks. a. A segment much longer than its neighbors' typical
 *      length (`JUMP_RATIO` × the median, and more than `JUMP_PX`) is
 *      bisected in t, keeping the longer half: a continuous curve's piece
 *      shrinks with the interval; one that does not shrink is a jump, and
 *      the curve breaks there. b. Valid next to invalid: bisect to the
 *      last valid t (a domain edge, or the clamp) and insert it.
 *   5. Invalid points are dropped; the next valid one starts a new
 *      segment (`breakBefore`).
 *
 * Bound: at most `gridSamples + maxExtraEvals` evaluations, and at most
 * that many points.
 */

import {
  CLAMP_SCREENS,
  JUMP_PX,
  MAX_JUMP_BISECTIONS,
  MIN_REFINE_PX,
  REFINE_TOL_PX,
} from './sample-curve.js';

/** Pixels across a curve's wider side, the scale it is refined at. */
export const SWEEP_PLOT_PX = 1000;
/** The robust box is the [q, 1 − q] quantile range of the grid's points on each axis. */
export const ROBUST_QUANTILE = 0.02;
/** A segment this many times the median segment length is tested for a jump. */
export const JUMP_RATIO = 8;
/** How many times an interval of the grid is split at most. */
export const MAX_REFINE_DEPTH = 12;
/** An interval that keeps this share of its parent's error, beside a flat sibling, may hold a jump. */
export const STUCK_SHARE = 0.7;
/** After this many such levels in a row it is left for the jump test. */
export const STUCK_LEVELS = 4;
/**
 * A probe this share of a pixel off the chord for each pixel it is from
 * its expected place along the chord counts as off it: a quarter of the
 * chord's length out of place is 1/16 of the length in error.
 */
export const SLIP_SHARE = 0.25;
/** A chord longer than this is split even when its probe is on it. */
export const MAX_CHORD_PX = 64;
/** Probe positions step through [0.4, 0.6] of their interval by the golden ratio's fraction. */
const PROBE_STEP = 0.6180339887498949;
/** Bisection steps cap for domain edges. */
const MAX_EDGE_BISECTIONS = 64;

/** A curve's point at `t`, written into `out[0]`, `out[1]`. */
export type PlaneCurve = (t: number, out: Float64Array) => void;

export interface ParametricOptions {
  /** Uniform samples over the range, both ends included. */
  gridSamples: number;
  /** Evaluations beyond the grid, shared by refinement and breaks. */
  maxExtraEvals: number;
  /** No refinement and no jump breaks: the grid, broken at invalid points only. */
  uniform?: boolean;
}

export interface ParametricSamples {
  /** Parameter values of the output points, increasing. */
  ts: Float64Array;
  xs: Float64Array;
  ys: Float64Array;
  /** Indices into the output that start a new segment. */
  breakBefore: number[];
  /** Evaluations spent, grid included. */
  evals: number;
  /** The scale it was refined at, pixels per unit along x and y; infinite for a curve that does not move. */
  scale: readonly [number, number];
}

interface Pt {
  t: number;
  x: number;
  y: number;
  /** No segment from this point to the next. */
  brk?: boolean;
}

/**
 * How far inside an open end (`0 < t`, D53 §3, ticket 1338) the first or
 * last sample moves, as a fraction of one grid interval. With `<` the
 * element is never evaluated at the end itself. A thousandth of an
 * interval is far below a pixel on any curve the sampler draws (an
 * interval is at most a few pixels of curve on screen) and far above the
 * floating-point spacing near the end, so the moved sample is a
 * different number from the end and the picture does not change.
 */
export const OPEN_END_FRACTION = 1e-3;

/**
 * `range` with each open end moved inside by `OPEN_END_FRACTION` of one
 * of `intervals` equal grid intervals (ticket 1338). Closed ends and an
 * empty or non-finite range are returned as they are.
 */
export function insetOpenEnds(
  range: readonly [number, number],
  open: { openStart?: boolean; openEnd?: boolean },
  intervals: number
): [number, number] {
  const [lo, hi] = range;
  if (!(open.openStart || open.openEnd) || !(Number.isFinite(lo) && Number.isFinite(hi))) {
    return [lo, hi];
  }
  const h = ((hi - lo) / Math.max(1, intervals)) * OPEN_END_FRACTION;
  return [open.openStart ? lo + h : lo, open.openEnd ? hi - h : hi];
}

/** Sample `f` over `range` (steps 1–5 above). */
export function sampleParametric(
  f: PlaneCurve,
  range: readonly [number, number],
  options: ParametricOptions
): ParametricSamples {
  const out = new Float64Array(2);
  let evals = 0;
  let budget = options.uniform ? 0 : Math.max(0, Math.floor(options.maxExtraEvals));
  const [lo, hi] = range;
  const grid = Math.max(2, Math.floor(options.gridSamples));
  if (!(Number.isFinite(lo) && Number.isFinite(hi))) {
    return {
      ts: new Float64Array(0),
      xs: new Float64Array(0),
      ys: new Float64Array(0),
      breakBefore: [],
      evals,
      scale: [Infinity, Infinity],
    };
  }
  // Points are parallel arrays, not an object each (as `refineCurve`).
  // Every point is one evaluation, so `cap` bounds them all.
  const cap = grid + budget;
  // The arrays are kept between calls (`scratch`): a family samples a
  // curve per member, and allocating a dozen arrays of the whole budget
  // for each cost more than a smooth curve's evaluations. Nothing is
  // read before this call writes it.
  const pool = scratch(cap);
  let { T, X, Y, T2, X2, Y2 } = pool;
  let n = 0;
  /** Evaluate at `t`; the point is left in `out`. */
  const at = (t: number): void => {
    out[0] = NaN;
    out[1] = NaN;
    f(t, out);
    evals++;
  };
  const ev = (t: number): Pt => {
    budget--;
    at(t);
    return { t, x: out[0], y: out[1] };
  };

  // 1. Grid. Refining, half the samples are the grid and the other half
  // each interval's probe (step 3), so a curve that needs no refinement
  // costs what the grid alone would.
  const first = options.uniform ? grid : Math.max(2, Math.ceil((grid + 1) / 2));
  if (lo === hi) {
    at(lo);
    T[0] = lo;
    X[0] = out[0];
    Y[0] = out[1];
    n = 1;
  } else {
    for (let i = 0; i < first; i++) {
      const t = i === first - 1 ? hi : lo + (i / (first - 1)) * (hi - lo);
      at(t);
      T[i] = t;
      X[i] = out[0];
      Y[i] = out[1];
    }
    n = first;
    if (!options.uniform) budget += grid - first;
  }

  // 2. Scale and clamp.
  const box = robustBox(X, Y, n);
  const span = box ? Math.max(box.x[1] - box.x[0], box.y[1] - box.y[0]) : 0;
  const scale = span > 0 && Number.isFinite(span) ? SWEEP_PLOT_PX / span : 1;
  const reach = (span > 0 && Number.isFinite(span) ? span : 1) * CLAMP_SCREENS;
  const cx = box ? (box.x[0] + box.x[1]) / 2 : 0;
  const cy = box ? (box.y[0] + box.y[1]) / 2 : 0;
  const okXY = (x: number, y: number): boolean =>
    Math.abs(x - cx) <= reach && Math.abs(y - cy) <= reach;
  const ok = (p: Pt): boolean => okXY(p.x, p.y);
  const okAt = (i: number): boolean => okXY(X[i], Y[i]);
  const len = (a: Pt, b: Pt): number => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2) * scale;
  const lenAt = (i: number): number =>
    Math.sqrt((X[i + 1] - X[i]) ** 2 + (Y[i + 1] - Y[i]) ** 2) * scale;

  // 3. Refinement. The points are a linked list while it runs: `next[i]`
  // is the point after `i`, and an interval is named by its left point.
  if (budget > 0 && n > 1) {
    const { next, probe, error, depth, stuck, heap } = pool;
    depth.fill(0, 0, n);
    stuck.fill(0, 0, n);
    for (let i = 0; i < n; i++) next[i] = i + 1 < n ? i + 1 : -1;
    /** An interval's probe, a point not yet linked in; its distance from the chord. */
    /** Levels in a row an interval kept its parent's error while its sibling was flat. */
    // A max-heap of intervals by error.
    let heapSize = 0;
    const push = (i: number): void => {
      let k = heapSize++;
      while (k > 0) {
        const parent = (k - 1) >> 1;
        if (error[heap[parent]] >= error[i]) break;
        heap[k] = heap[parent];
        k = parent;
      }
      heap[k] = i;
    };
    const pop = (): number => {
      const top = heap[0];
      const last = heap[--heapSize];
      let k = 0;
      for (;;) {
        let child = 2 * k + 1;
        if (child >= heapSize) break;
        if (child + 1 < heapSize && error[heap[child + 1]] > error[heap[child]]) child++;
        if (error[last] >= error[heap[child]]) break;
        heap[k] = heap[child];
        k = child;
      }
      heap[k] = last;
      return top;
    };
    /**
     * Evaluate inside interval `a` and link the point in, unless it is
     * off the chord and the interval may still be split: then it waits
     * for the caller to queue or `settle`. Returns the waiting probe's
     * error, 0 when none waits.
     */
    const look = (a: number, level: number, atLeast = 0): number => {
      const b = next[a];
      if (b < 0 || budget <= 0 || !(okAt(a) && okAt(b))) return 0;
      // Off-center by up to a tenth, differently for each interval, so a
      // periodic curve cannot stay in step with the samples.
      const share = 0.4 + 0.2 * ((n * PROBE_STEP) % 1);
      const t = T[a] + (T[b] - T[a]) * share;
      if (!(t > T[a] && t < T[b])) return 0;
      budget--;
      at(t);
      const j = n++;
      T[j] = t;
      X[j] = out[0];
      Y[j] = out[1];
      depth[j] = level;
      depth[a] = level;
      stuck[j] = 0;
      // Off the chord, or on it and far from where steady motion along
      // it would be: a chord many pixels long can hide a turn and back
      // that happens to end on it.
      const ux = X[b] - X[a];
      const uy = Y[b] - Y[a];
      const slip =
        Math.sqrt((X[j] - X[a] - share * ux) ** 2 + (Y[j] - Y[a] - share * uy) ** 2) *
        scale *
        SLIP_SHARE;
      // And a long chord is split whatever its probe says: one look
      // inside many pixels of curve is not enough to trust.
      const long = Math.sqrt(ux * ux + uy * uy) * scale > MAX_CHORD_PX ? 2 * REFINE_TOL_PX : 0;
      const e = okAt(j)
        ? Math.max(atLeast, slip, long, segmentDistance(X[a], Y[a], X[b], Y[b], X[j], Y[j]) * scale)
        : 0;
      if (e > REFINE_TOL_PX && level < MAX_REFINE_DEPTH) {
        probe[a] = j;
        error[a] = e;
        return e;
      }
      next[j] = b;
      next[a] = j;
      return 0;
    };
    /** Link interval `a`'s waiting probe in: the interval is not split further. */
    const settle = (a: number): void => {
      next[probe[a]] = next[a];
      next[a] = probe[a];
    };
    for (let i = 0, grid0 = n; i + 1 < grid0; i++) if (look(i, 0) > 0) push(i);
    /** Split the queued intervals, worst first, while the budget lasts. */
    const drain = (): void => {
      while (heapSize > 0 && budget > 0) {
        const a = pop();
        const j = probe[a];
        const parent = error[a];
        const held = stuck[a];
        const level = depth[a] + 1;
        settle(a);
        const ea = look(a, level);
        const eb = look(j, level);
        // A jump does not shrink with its interval, and the half without
        // it is flat. After `STUCK_LEVELS` of that the interval is left to
        // step 4a, which breaks the curve there; an oscillation the
        // samples have not resolved yet is rough on both halves.
        if (ea > 0) {
          stuck[a] = ea >= STUCK_SHARE * parent && eb === 0 ? held + 1 : 0;
          if (stuck[a] >= STUCK_LEVELS) settle(a);
          else push(a);
        }
        if (eb > 0) {
          stuck[j] = eb >= STUCK_SHARE * parent && ea === 0 ? held + 1 : 0;
          if (stuck[j] >= STUCK_LEVELS) settle(j);
          else push(j);
        }
      }
    };
    drain();
    // A probe can sit on its chord by chance, most easily where the
    // curve swings many pixels within one: so the points are also read
    // three at a time, as the first sampler did. A middle point off the
    // chord of its neighbors splits both intervals beside it, and the
    // queue runs again, until no point is.
    for (let round = 0; round < MAX_REFINE_DEPTH && budget > 0; round++) {
      let flagged = 0;
      let a = 0;
      let b = next[0];
      // The deviation at the interval's left end, carried along.
      let before = 0;
      while (b >= 0 && budget > 0) {
        const c = next[b];
        const after =
          c >= 0 && okAt(a) && okAt(b) && okAt(c)
            ? chordDeviation(X[a], Y[a], X[b], Y[b], X[c], Y[c]) * scale
            : 0;
        const d = Math.max(before, after);
        const far = Math.sqrt((X[b] - X[a]) ** 2 + (Y[b] - Y[a]) ** 2) * scale > MIN_REFINE_PX;
        if (d > REFINE_TOL_PX && far && depth[a] < MAX_REFINE_DEPTH) {
          if (look(a, depth[a] + 1, d) > 0) {
            push(a);
            flagged++;
          }
        }
        before = after;
        a = b;
        b = c;
      }
      if (flagged === 0) break;
      drain();
    }
    // Out of budget: what waits is still a point of the curve.
    for (let k = 0; k < heapSize; k++) settle(heap[k]);
    let m = 0;
    for (let i = 0; i >= 0; i = next[i]) {
      T2[m] = T[i];
      X2[m] = X[i];
      Y2[m++] = Y[i];
    }
    [T, T2] = [T2, T];
    [X, X2] = [X2, X];
    [Y, Y2] = [Y2, Y];
    n = m;
  }

  /** Points that end a segment (`brk`), by index; rebuilt by `splice`. */
  let brk = pool.brk.fill(0, 0, n);
  let brk2 = pool.brk2;
  /** Insert `inserts.get(i)` after point `i`. */
  const splice = (inserts: Map<number, Pt[]>): void => {
    if (inserts.size === 0) return;
    const B2 = brk2;
    let m = 0;
    for (let i = 0; i < n; i++) {
      T2[m] = T[i];
      X2[m] = X[i];
      Y2[m] = Y[i];
      B2[m++] = brk[i];
      const ins = inserts.get(i);
      if (ins) {
        for (const p of ins) {
          T2[m] = p.t;
          X2[m] = p.x;
          Y2[m] = p.y;
          B2[m++] = p.brk ? 1 : 0;
        }
      }
    }
    [T, T2] = [T2, T];
    [X, X2] = [X2, X];
    [Y, Y2] = [Y2, Y];
    brk2 = brk;
    brk = B2;
    n = m;
  };

  // 4a. Jumps: segments far longer than typical, longest first.
  const lengths = new Float64Array(Math.max(0, n - 1));
  let nLengths = 0;
  for (let i = 0; i + 1 < n; i++) {
    if (okAt(i) && okAt(i + 1)) lengths[nLengths++] = lenAt(i);
  }
  const typical = median(lengths.subarray(0, nLengths));
  const threshold = Math.max(JUMP_PX, typical * JUMP_RATIO);
  const inserts = new Map<number, Pt[]>();
  const jumps: { i: number; px: number }[] = [];
  for (let i = 0; i + 1 < n; i++) {
    if (!(okAt(i) && okAt(i + 1))) continue;
    const px = lenAt(i);
    if (px > threshold) jumps.push({ i, px });
  }
  jumps.sort((p, q) => q.px - p.px);
  for (const { i } of jumps) {
    if (budget <= 0) break;
    const end0: Pt = { t: T[i], x: X[i], y: Y[i] };
    const end1: Pt = { t: T[i + 1], x: X[i + 1], y: Y[i + 1] };
    let a = end0;
    let b = end1;
    let broken = false;
    let invalid: Pt | null = null;
    for (let k = 0; k < MAX_JUMP_BISECTIONS && budget > 0; k++) {
      const mt = a.t + (b.t - a.t) / 2;
      if (mt === a.t || mt === b.t) {
        broken = true;
        break;
      }
      const m = ev(mt);
      if (!ok(m)) {
        invalid = m;
        break;
      }
      if (len(a, m) >= len(m, b)) b = m;
      else a = m;
      if (len(a, b) <= JUMP_PX) break; // continuous here
      if (k === MAX_JUMP_BISECTIONS - 1) broken = true;
    }
    if (invalid) {
      inserts.set(i, sides(end0, a).concat(invalid, sides(end1, b)));
    } else if (broken) {
      const left = sides(end0, a);
      if (left.length) left[0].brk = true;
      else brk[i] = 1;
      inserts.set(i, left.concat(sides(end1, b)));
    }
  }
  splice(inserts);

  // 4b. Edges of the valid region.
  inserts.clear();
  for (let i = 0; i + 1 < n && budget > 0; i++) {
    const aOk = okAt(i);
    if (aOk === okAt(i + 1)) continue;
    let fin = aOk ? T[i] : T[i + 1];
    let inf = aOk ? T[i + 1] : T[i];
    let last: Pt | null = null;
    for (let k = 0; k < MAX_EDGE_BISECTIONS && budget > 0; k++) {
      const mid = fin + (inf - fin) / 2;
      if (mid === fin || mid === inf) break;
      const p = ev(mid);
      if (ok(p)) {
        fin = mid;
        last = p;
      } else {
        inf = mid;
      }
    }
    if (last) inserts.set(i, [last]);
  }
  splice(inserts);

  // 5. Assemble.
  const ts = new Float64Array(n);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let count = 0;
  const breakBefore: number[] = [];
  let pending = false;
  for (let i = 0; i < n; i++) {
    if (!okAt(i)) {
      pending = true;
      continue;
    }
    if (pending && count > 0) breakBefore.push(count);
    ts[count] = T[i];
    xs[count] = X[i];
    ys[count++] = Y[i];
    pending = brk[i] === 1;
  }
  return {
    ts: ts.slice(0, count),
    xs: xs.slice(0, count),
    ys: ys.slice(0, count),
    breakBefore,
    evals,
    scale: span > 0 ? [scale, scale] : [Infinity, Infinity],
  };
}

interface Scratch {
  size: number;
  T: Float64Array;
  X: Float64Array;
  Y: Float64Array;
  T2: Float64Array;
  X2: Float64Array;
  Y2: Float64Array;
  error: Float64Array;
  next: Int32Array;
  probe: Int32Array;
  heap: Int32Array;
  depth: Uint8Array;
  stuck: Uint8Array;
  brk: Uint8Array;
  brk2: Uint8Array;
}
let kept: Scratch | null = null;
/** Working arrays of at least `cap` entries, the same ones each call while they are large enough. */
function scratch(cap: number): Scratch {
  if (kept && kept.size >= cap) return kept;
  const f = () => new Float64Array(cap);
  const i = () => new Int32Array(cap);
  const b = () => new Uint8Array(cap);
  kept = {
    size: cap,
    T: f(),
    X: f(),
    Y: f(),
    T2: f(),
    X2: f(),
    Y2: f(),
    error: f(),
    next: i(),
    probe: i(),
    heap: i(),
    depth: b(),
    stuck: b(),
    brk: b(),
    brk2: b(),
  };
  return kept;
}

/** The [q, 1 − q] quantile box of the first `n` points that are finite; null when there are none. */
function robustBox(
  X: Float64Array,
  Y: Float64Array,
  n: number
): { x: [number, number]; y: [number, number] } | null {
  // Typed arrays: their `sort()` is numeric and native, several times
  // faster than a comparator sort of a `number[]`.
  let xs = new Float64Array(n);
  let ys = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(X[i]) && Number.isFinite(Y[i])) {
      xs[k] = X[i];
      ys[k++] = Y[i];
    }
  }
  if (k === 0) return null;
  xs = xs.subarray(0, k).sort();
  ys = ys.subarray(0, k).sort();
  const q = (v: Float64Array, f: number) =>
    v[Math.min(v.length - 1, Math.floor(f * (v.length - 1)))];
  const lo = ROBUST_QUANTILE;
  const hi = 1 - ROBUST_QUANTILE;
  // Few points: no quantile is robust, so take them all.
  if (xs.length < 1 / ROBUST_QUANTILE) {
    return { x: [xs[0], xs[xs.length - 1]], y: [ys[0], ys[ys.length - 1]] };
  }
  return { x: [q(xs, lo), q(xs, hi)], y: [q(ys, lo), q(ys, hi)] };
}

/**
 * The median of `values` (the element a sort would leave in the middle),
 * which it reorders. By selection, not a sort: sorting a refined curve's
 * few thousand segment lengths was an eighth of the whole sample.
 */
function median(values: Float64Array): number {
  const k = Math.floor(values.length / 2);
  let lo = 0;
  let hi = values.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const pivot = values[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap = values[i];
        values[i++] = values[j];
        values[j--] = swap;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return values[k];
}

/** `[side]` when bisection moved off `end`, else `[]`. */
function sides(end: Pt, side: Pt): Pt[] {
  return side !== end && side.t !== end.t ? [side] : [];
}

/** Distance of p from the segment a–b, in data units. */
function segmentDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number
): number {
  const ux = bx - ax;
  const uy = by - ay;
  const vx = px - ax;
  const vy = py - ay;
  const l2 = ux * ux + uy * uy;
  const h = l2 > 0 ? Math.min(1, Math.max(0, (vx * ux + vy * uy) / l2)) : 0;
  const dx = vx - h * ux;
  const dy = vy - h * uy;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Distance of b from the chord a–c, in data units. */
function chordDeviation(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): number {
  const ux = cx - ax;
  const uy = cy - ay;
  const vx = bx - ax;
  const vy = by - ay;
  const l = Math.sqrt(ux * ux + uy * uy);
  if (l === 0) return Math.sqrt(vx * vx + vy * vy);
  return Math.abs(ux * vy - uy * vx) / l;
}
