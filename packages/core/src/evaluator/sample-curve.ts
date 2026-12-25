/**
 * Adaptive curve sampling (tickets 0071, 0255; moved here from
 * `packages/plot/src/evaluator/sample-curve.ts` by ticket 0301, which
 * keeps the plot's copy until ticket 0057 deletes it; the two are the
 * same code, and `packages/docs/test/curve-sampling-equivalence.test.ts`
 * checks they agree point for point).
 *
 * Curve sampling for explicit curves: a uniform grid,
 * refined where the curve bends sharply on screen, with line breaks at
 * discontinuities instead of connecting segments across them.
 *
 * Pure and GPU-free. The caller passes `f`, the independent range to
 * sample, and the screen scale (`pxPerX`, `pxPerY`): all tolerances are
 * in pixels, so the same curve is refined differently at different
 * zooms.
 *
 * Steps:
 *   1. Uniform grid (`sampleGrid`).
 *   2. Refinement passes. A point whose distance from the chord through
 *      its neighbors exceeds `REFINE_TOL_PX` flags both adjacent
 *      intervals (when longer than `MIN_REFINE_PX`); flagged intervals
 *      get their midpoint evaluated, worst first while the budget lasts.
 *   3. Breaks. A value is *valid* when finite and within `CLAMP_SCREENS`
 *      spans of the range covering the view and the grid's values;
 *      invalid values are treated alike, so a pole is clipped the way a
 *      domain edge is, and the f32 upload stays finite.
 *      a. Valid neighbors that jump more than `JUMP_PX`: bisect, keeping
 *         the half with the larger jump. A continuous curve's jump
 *         shrinks with the interval. If it does not shrink (a step), the
 *         line breaks between the two innermost points, which are
 *         inserted so each side runs up to the jump. The half not kept
 *         is then tested the same way when it still jumps (`sign(x)` is
 *         0 at 0: a point of its own, joined to neither side). If an
 *         invalid value turns up (a pole), it is inserted for step b.
 *      b. Valid next to invalid: bisect to the last valid x (a domain
 *         edge, ticket 0192, or the clamp) and insert it.
 *   4. Invalid values are dropped; the next valid point starts a new
 *      segment (`breakBefore`).
 *
 * Breaks whose invalid side is infinite or past the clamp (not NaN) are
 * also returned as `poles`, so a caller can keep them out of an
 * auto-fit (ticket 0255).
 *
 * Bound: at most `gridSamples + maxExtraEvals` evaluations of `f`, and
 * at most that many output points (each output point is an evaluation).
 */

export interface SampleCurveOptions {
  /** Uniform samples over `range` (inclusive). */
  gridSamples: number;
  /**
   * Budget of evaluations beyond the grid, shared by refinement and
   * break detection.
   */
  maxExtraEvals: number;
  /** Screen pixels per unit of the independent variable. */
  pxPerX: number;
  /** Screen pixels per unit of the dependent variable. */
  pxPerY: number;
  /**
   * Center of the visible dependent range. With `ySpan` and the grid's
   * finite values it sets the clamp: values further than
   * `CLAMP_SCREENS` spans from the union of the view and the grid's
   * values are treated as invalid. Default 0.
   */
  yCenter?: number;
  /** Visible dependent span, for the clamp. Default: 1000 / pxPerY. */
  ySpan?: number;
}

export interface CurveSamples {
  /** Strictly increasing independent values (finite ys only). */
  xs: Float64Array;
  /** f at each x, all finite. */
  ys: Float64Array;
  /** Indices into xs/ys that start a new line segment. */
  breakBefore: number[];
  /** Evaluations of f spent, grid included. */
  evals: number;
  /**
   * Independent values where a break is a pole (ticket 0255): the curve
   * runs off toward ±∞ (or past the clamp) rather than into a NaN hole
   * or a finite step. Unsorted; a pole may appear twice.
   */
  poles: number[];
}

/** Chord deviation (px) that triggers refinement. */
export const REFINE_TOL_PX = 0.5;
/** Intervals shorter than this (px) are not refined. */
export const MIN_REFINE_PX = 1;
/** Maximum refinement passes (each halves the local spacing). */
export const MAX_REFINE_PASSES = 8;
/** A jump (px) between neighbors that is tested for a discontinuity. */
export const JUMP_PX = 2;
/** Bisection steps per jump test. */
export const MAX_JUMP_BISECTIONS = 48;
/** How many times the half a jump test did not follow is tested in its turn. */
export const MAX_NESTED_JUMPS = 3;
/** Values beyond this many spans of (view ∪ grid values) are dropped. */
export const CLAMP_SCREENS = 64;
/** Bisection steps cap for domain edges; 64 halvings exhaust an f64 interval. */
const MAX_EDGE_BISECTIONS = 64;

interface Pt {
  x: number;
  y: number;
  /** No segment from this point to the next. */
  brk?: boolean;
}

/** A uniform grid of f over range (inclusive), as `sampleGrid` returns it. */
export interface Grid {
  xs: Float64Array;
  ys: Float64Array;
}

/** Evaluate f at `samples` evenly spaced points over `range` (inclusive). */
export function sampleGrid(
  f: (x: number) => number,
  range: [number, number],
  samples: number
): Grid {
  const [lo, hi] = range;
  const n = Math.max(2, Math.floor(samples));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = i === n - 1 ? hi : lo + (i / (n - 1)) * (hi - lo);
    xs[i] = x;
    ys[i] = num(f(x));
  }
  return { xs, ys };
}

/**
 * Auto-fit leaves out samples closer to a pole than this fraction of the
 * visible width (ticket 0255). At 1/40, tan(x) on a width of 10 fits to
 * about ±4 (cot(0.25)) instead of ±782.
 */
export const POLE_MARGIN = 1 / 40;
/** The most poles `touchingPoles` looks for. */
const MAX_TOUCHING_POLES = 32;
/** Halvings of the grid's spacing with which it climbs a peak. */
const PEAK_HALVINGS = 24;

/**
 * Poles in `[lo, hi]` with the same sign on both sides, such as 1/x^2 at 0
 * (ticket 2584). The grid's values jump across an odd pole, which
 * `refineCurve` follows; an even one is only a tall sample. So the highest
 * and the lowest of the samples are climbed: at a pole the value keeps
 * growing as the steps shrink, and at a peak it stops. Each pole found is
 * left out with its margin, and the next extreme looked at. A smooth
 * extreme, where the samples beside it are about as high, is not climbed.
 */
export function touchingPoles(
  f: (x: number) => number,
  grid: Grid,
  [lo, hi]: readonly [number, number],
  known: readonly number[]
): { poles: number[]; evals: number } {
  const { xs, ys } = grid;
  const margin = POLE_MARGIN * (hi - lo);
  const poles: number[] = [];
  let evals = 0;
  const out = new Uint8Array(xs.length);
  const leave = (p: number) => {
    for (let i = 0; i < xs.length; i++) if (Math.abs(xs[i] - p) < margin) out[i] = 1;
  };
  for (let i = 0; i < xs.length; i++) if (!(xs[i] >= lo && xs[i] <= hi)) out[i] = 1;
  known.forEach(leave);
  while (poles.length < MAX_TOUCHING_POLES) {
    let low = -1;
    let high = -1;
    for (let i = 0; i < xs.length; i++) {
      if (out[i] || !Number.isFinite(ys[i])) continue;
      if (high < 0 || ys[i] > ys[high]) high = i;
      if (low < 0 || ys[i] < ys[low]) low = i;
    }
    if (high < 0 || high === low) break;
    const range = ys[high] - ys[low];
    let found: number | undefined;
    for (const [i, s] of [
      [high, 1],
      [low, -1],
    ]) {
      // How far it stands out over the samples two to either side.
      const beside = Math.max(s * ys[i - 2], s * ys[i + 2]);
      if (!(s * ys[i] - beside > 0.1 * range)) continue;
      const base = s * ys[s > 0 ? low : high];
      let x = xs[i];
      let top = s * ys[i];
      let step = (hi - lo) / 2;
      step = Math.min(step, xs[i + 1] - xs[i]);
      let before = top;
      for (let k = 1; k <= PEAK_HALVINGS && top < Infinity; k++) {
        step /= 2;
        const left = s * num(f(x - step));
        const right = s * num(f(x + step));
        evals += 2;
        if (left > top && !(right > left)) [x, top] = [x - step, left];
        else if (right > top) [x, top] = [x + step, right];
        if (k === PEAK_HALVINGS - 8) before = top;
      }
      if (top === Infinity || top - base > 1.5 * (before - base)) {
        found = x;
        break;
      }
    }
    if (found === undefined) break;
    poles.push(found);
    leave(found);
  }
  return { poles, evals };
}

/** Grid, then refinement and breaks: `refineCurve(f, sampleGrid(...), ...)`. */
export function sampleCurve(
  f: (x: number) => number,
  range: [number, number],
  options: SampleCurveOptions
): CurveSamples {
  return refineCurve(f, sampleGrid(f, range, options.gridSamples), options);
}

/**
 * Refine a grid and break it at discontinuities (steps 2–4 above). Split
 * from the grid so a caller can let the view auto-fit to the grid before
 * choosing the pixel scales.
 */
export function refineCurve(
  f: (x: number) => number,
  grid: Grid,
  options: Omit<SampleCurveOptions, 'gridSamples'>
): CurveSamples {
  const sx = options.pxPerX;
  const sy = options.pxPerY;
  const ySpan = options.ySpan ?? 1000 / sy;
  const yCenter = options.yCenter ?? 0;
  // The clamp is taken around the view and every finite grid value, so
  // it never drops a grid point (the user may pan to any of them); it
  // only trims added points that run far past the grid toward a pole.
  let refLo = yCenter - ySpan / 2;
  let refHi = yCenter + ySpan / 2;
  for (const y of grid.ys) {
    if (!Number.isFinite(y)) continue;
    if (y < refLo) refLo = y;
    else if (y > refHi) refHi = y;
  }
  const refMid = refLo / 2 + refHi / 2;
  const refSpan = refHi - refLo;
  const clampLo = refMid - CLAMP_SCREENS * refSpan;
  const clampHi = refMid + CLAMP_SCREENS * refSpan;
  // Finite and inside the clamp; anything else is treated like NaN.
  const ok = (y: number): boolean => y >= clampLo && y <= clampHi;
  let budget = Math.max(0, Math.floor(options.maxExtraEvals));
  let evals = grid.xs.length;
  const ev = (x: number): number => {
    budget--;
    evals++;
    return num(f(x));
  };

  // Points are two parallel arrays, not an object each: a refinement
  // pass over thousands of samples then allocates nothing per point.
  // Every point is one evaluation, so `cap` bounds them all.
  const cap = grid.xs.length + budget;
  let X = new Float64Array(cap);
  let Y = new Float64Array(cap);
  let X2 = new Float64Array(cap);
  let Y2 = new Float64Array(cap);
  X.set(grid.xs);
  Y.set(grid.ys);
  let n = grid.xs.length;
  const score = new Float64Array(cap);

  // 2. Refinement passes.
  for (let pass = 0; pass < MAX_REFINE_PASSES && budget > 0; pass++) {
    score.fill(0, 0, n - 1);
    let flagged = 0;
    for (let i = 1; i + 1 < n; i++) {
      const ay = Y[i - 1];
      const by = Y[i];
      const cy = Y[i + 1];
      if (!(ay >= clampLo && ay <= clampHi)) continue;
      if (!(by >= clampLo && by <= clampHi)) continue;
      if (!(cy >= clampLo && cy <= clampHi)) continue;
      const ax = X[i - 1];
      const bx = X[i];
      const cx = X[i + 1];
      const d = chordDeviationPx(ax, ay, bx, by, cx, cy, sx, sy);
      if (!(d > REFINE_TOL_PX)) continue;
      if (d > score[i - 1] && lengthPx(ax, ay, bx, by, sx, sy) > MIN_REFINE_PX) {
        if (score[i - 1] === 0) flagged++;
        score[i - 1] = d;
      }
      if (d > score[i] && lengthPx(bx, by, cx, cy, sx, sy) > MIN_REFINE_PX) {
        if (score[i] === 0) flagged++;
        score[i] = d;
      }
    }
    if (flagged === 0) break;
    let cutoff = 0;
    if (flagged > budget) {
      // Spend what is left on the worst intervals.
      const worst = score
        .subarray(0, n - 1)
        .filter(v => v > 0)
        .sort();
      cutoff = worst[worst.length - budget];
    }
    let m = 0;
    for (let i = 0; i < n; i++) {
      X2[m] = X[i];
      Y2[m++] = Y[i];
      if (i < n - 1 && score[i] > 0 && score[i] >= cutoff && budget > 0) {
        const mx = X[i] + (X[i + 1] - X[i]) / 2;
        if (mx === X[i] || mx === X[i + 1]) continue;
        X2[m] = mx;
        Y2[m++] = ev(mx);
      }
    }
    [X, X2] = [X2, X];
    [Y, Y2] = [Y2, Y];
    n = m;
  }

  const poles: number[] = [];
  /** Points that end a segment (`brk`), by index; rebuilt by `splice`. */
  let brk = new Uint8Array(cap);
  /** Insert `inserts.get(i)` after point `i`. */
  const splice = (inserts: Map<number, Pt[]>): void => {
    if (inserts.size === 0) return;
    const B2 = new Uint8Array(cap);
    let m = 0;
    for (let i = 0; i < n; i++) {
      X2[m] = X[i];
      Y2[m] = Y[i];
      B2[m++] = brk[i];
      const ins = inserts.get(i);
      if (ins) {
        for (const p of ins) {
          X2[m] = p.x;
          Y2[m] = p.y;
          B2[m++] = p.brk ? 1 : 0;
        }
      }
    }
    [X, X2] = [X2, X];
    [Y, Y2] = [Y2, Y];
    brk = B2;
    n = m;
  };

  // 3a. Jumps between valid neighbors. A jump that stands alone, between
  // two quiet intervals, goes first: it is a step a reader sees, and a
  // crowd of jumps elsewhere (`floor(1/x)` near 0) can spend the whole
  // budget (ticket 2578). Then largest first, so poles win what is left.
  // Results are spliced in after the pass.
  const inserts = new Map<number, Pt[]>();
  const jumps: Array<{ i: number; px: number; alone: boolean }> = [];
  const quiet = (i: number): boolean =>
    i >= 0 && i + 1 < n && ok(Y[i]) && ok(Y[i + 1]) && Math.abs(Y[i + 1] - Y[i]) * sy <= JUMP_PX;
  for (let i = 0; i + 1 < n; i++) {
    if (!(ok(Y[i]) && ok(Y[i + 1]))) continue;
    const px = Math.abs(Y[i + 1] - Y[i]) * sy;
    if (px > JUMP_PX) jumps.push({ i, px, alone: quiet(i - 1) && quiet(i + 1) });
  }
  jumps.sort((p, q) => Number(q.alone) - Number(p.alone) || q.px - p.px);
  /**
   * The jump between two valid neighbors: what goes between them, and
   * whether the line breaks right after `end0`. Null when the curve is
   * continuous there. Bisection follows the half with the larger jump;
   * the other half is tested in its turn (`depth`), so a value of its
   * own on the jump (`sign(0)`) is not joined to either side.
   */
  const jumpBetween = (end0: Pt, end1: Pt, depth: number): { pts: Pt[]; brk0: boolean } | null => {
    let a = end0;
    let b = end1;
    let broken = false;
    let invalid: Pt | null = null;
    for (let k = 0; k < MAX_JUMP_BISECTIONS && budget > 0; k++) {
      const mx = a.x + (b.x - a.x) / 2;
      if (mx === a.x || mx === b.x) {
        // Ran out of doubles with the jump still there.
        broken = true;
        break;
      }
      const m: Pt = { x: mx, y: ev(mx) };
      if (!ok(m.y)) {
        // A pole or hole: the edge pass bisects to it from both sides.
        invalid = m;
        break;
      }
      if (Math.abs(m.y - a.y) >= Math.abs(b.y - m.y)) b = m;
      else a = m;
      if (Math.abs(b.y - a.y) * sy <= JUMP_PX) break; // continuous here
      if (k === MAX_JUMP_BISECTIONS - 1) broken = true;
    }
    if (invalid) {
      if (!Number.isNaN(invalid.y)) poles.push(invalid.x);
      return {
        pts: sideOf(end0, a, sx, sy).concat(invalid, sideOf(end1, b, sx, sy)),
        brk0: false,
      };
    }
    if (!broken) return null;
    const flank = (p: Pt, q: Pt) =>
      depth < MAX_NESTED_JUMPS && budget > 0 && Math.abs(q.y - p.y) * sy > JUMP_PX
        ? jumpBetween(p, q, depth + 1)
        : null;
    const pts: Pt[] = [];
    let brk0 = true;
    if (sideOf(end0, a, sx, sy).length) {
      const inner = flank(end0, a);
      if (inner) pts.push(...inner.pts);
      brk0 = inner ? inner.brk0 : false;
      a.brk = true;
      pts.push(a);
    }
    if (sideOf(end1, b, sx, sy).length) {
      const inner = flank(b, end1);
      if (inner?.brk0) b.brk = true;
      pts.push(b);
      if (inner) pts.push(...inner.pts);
    }
    return { pts, brk0 };
  };
  for (const { i } of jumps) {
    if (budget <= 0) break;
    const found = jumpBetween({ x: X[i], y: Y[i] }, { x: X[i + 1], y: Y[i + 1] }, 0);
    if (!found) continue;
    if (found.brk0) brk[i] = 1;
    inserts.set(i, found.pts);
  }
  splice(inserts);

  // 3b. Edges of the valid region (domain edges, ticket 0192, and the
  // clamp): bisect to the last valid x and insert it.
  inserts.clear();
  for (let i = 0; i + 1 < n; i++) {
    const aOk = ok(Y[i]);
    if (aOk === ok(Y[i + 1])) continue;
    // Infinite or past the clamp, not NaN: the valid side approaches a
    // pole rather than a domain edge.
    const bad = aOk ? i + 1 : i;
    if (!Number.isNaN(Y[bad])) poles.push(X[bad]);
    if (budget <= 0) continue;
    let fin = aOk ? X[i] : X[i + 1];
    let inf = X[bad];
    let finY = NaN;
    for (let k = 0; k < MAX_EDGE_BISECTIONS && budget > 0; k++) {
      const mid = fin + (inf - fin) / 2;
      if (mid === fin || mid === inf) break;
      const y = ev(mid);
      if (ok(y)) {
        fin = mid;
        finY = y;
      } else {
        inf = mid;
      }
    }
    if (ok(finY)) inserts.set(i, [{ x: fin, y: finY }]);
  }
  splice(inserts);

  // 4. Assemble: drop invalid values, mark segment starts.
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  let count = 0;
  const breakBefore: number[] = [];
  let pending = false;
  for (let i = 0; i < n; i++) {
    const y = Y[i];
    if (!(y >= clampLo && y <= clampHi)) {
      pending = true;
      continue;
    }
    if (pending && count > 0) breakBefore.push(count);
    xs[count] = X[i];
    ys[count++] = y;
    pending = brk[i] === 1;
  }

  return { xs: xs.slice(0, count), ys: ys.slice(0, count), breakBefore, evals, poles };
}

function num(y: unknown): number {
  return typeof y === 'number' ? y : Number(y);
}

/** `[side]` when the bisection moved `side` off `end` far enough to draw, else `[]`. */
function sideOf(end: Pt, side: Pt, sx: number, sy: number): Pt[] {
  return side !== end && lengthPx(end.x, end.y, side.x, side.y, sx, sy) > 1e-3 ? [side] : [];
}

function lengthPx(ax: number, ay: number, bx: number, by: number, sx: number, sy: number): number {
  return Math.sqrt(((bx - ax) * sx) ** 2 + ((by - ay) * sy) ** 2);
}

/** Distance (px) of b from the chord a–c. */
function chordDeviationPx(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  sx: number,
  sy: number
): number {
  const ux = (cx - ax) * sx;
  const uy = (cy - ay) * sy;
  const vx = (bx - ax) * sx;
  const vy = (by - ay) * sy;
  const len = Math.sqrt(ux * ux + uy * uy);
  if (len === 0) return Math.sqrt(vx * vx + vy * vy);
  return Math.abs(ux * vy - uy * vx) / len;
}
