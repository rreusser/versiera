/**
 * Where on a drawing a position lies (D59 P1, ticket 2313): the nearest
 * point of a curve's samples or of a set's points to a position, for a
 * pick that has already named the cell and the member. Pure geometry on
 * what a stage output holds: no evaluation, no spatial index. Distances
 * are measured on the screen, through `scale` (pixels per data unit
 * along each axis), so a steep curve is not favored along its flat axis.
 */

/** Polylines or points, as a stage output holds them (`CurveOutput`, `ContourOutput`, `SetOutput`). */
export interface LocateSamples {
  /** Horizontal coordinates. */
  xs: ArrayLike<number>;
  /** Vertical coordinates. */
  ys: ArrayLike<number>;
  /** Indices that start a new polyline. */
  breakBefore?: readonly number[];
  /** The member each sample belongs to; absent: every sample is member 0. */
  members?: ArrayLike<number>;
  /** The curve's parameter at each sample, interpolated along a segment. */
  parameters?: ArrayLike<number>;
}

/** The nearest point found. */
export interface Located {
  /** In data coordinates. */
  point: [number, number];
  /** The parameter there, where the samples have one and it is finite. */
  parameter?: number;
  /** The index of the nearest sample (of a segment's ends, the nearer). */
  index: number;
  /** Distance from the position, in pixels. */
  distance: number;
}

/**
 * The nearest point to `(x, y)` on the polylines through `samples`,
 * among the samples of `member` (all of them when undefined), or null
 * when there are none. A segment with an end that is not finite is no
 * segment; a polyline of one sample is that point.
 */
export function nearestOnLines(
  samples: LocateSamples,
  x: number,
  y: number,
  scale: readonly [number, number],
  member?: number
): Located | null {
  const { xs, ys, members, parameters } = samples;
  const n = Math.min(xs.length, ys.length);
  const breaks = new Set(samples.breakBefore ?? []);
  const [sx, sy] = scale;
  const ok = (i: number) =>
    Number.isFinite(xs[i]) &&
    Number.isFinite(ys[i]) &&
    (member === undefined || (members ? members[i] : 0) === member);
  let best: Located | null = null;
  const consider = (i: number, j: number, f: number) => {
    const px = xs[i] + (xs[j] - xs[i]) * f;
    const py = ys[i] + (ys[j] - ys[i]) * f;
    const d = Math.hypot((px - x) * sx, (py - y) * sy);
    if (best && d >= best.distance) return;
    const t = parameters ? parameters[i] + (parameters[j] - parameters[i]) * f : NaN;
    best = {
      point: [px, py],
      ...(Number.isFinite(t) ? { parameter: t } : {}),
      index: f <= 0.5 ? i : j,
      distance: d,
    };
  };
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const joined = i + 1 < n && !breaks.has(i + 1) && ok(i + 1);
    const after = i > 0 && !breaks.has(i) && ok(i - 1);
    if (!joined) {
      // A lone sample is a point of the drawing.
      if (!after) consider(i, i, 0);
      continue;
    }
    const j = i + 1;
    // Project onto the segment on the screen.
    const ax = (xs[j] - xs[i]) * sx;
    const ay = (ys[j] - ys[i]) * sy;
    const bx = (x - xs[i]) * sx;
    const by = (y - ys[i]) * sy;
    const len2 = ax * ax + ay * ay;
    const f = len2 > 0 ? Math.min(1, Math.max(0, (ax * bx + ay * by) / len2)) : 0;
    consider(i, j, f);
  }
  return best;
}

/**
 * The sample of `samples` nearest `(x, y)` among those of `member` (all
 * of them when undefined), or null when there is none: a point of a set.
 */
export function nearestPoint(
  samples: LocateSamples,
  x: number,
  y: number,
  scale: readonly [number, number],
  member?: number
): Located | null {
  return nearestOnLines(
    { ...samples, breakBefore: allBreaks(samples.xs.length) },
    x,
    y,
    scale,
    member
  );
}

/** Every index a break: each sample its own polyline. */
function allBreaks(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
