/**
 * Where a far larger shape passes the canvas (ticket 2581): the offset
 * of a point from a line or a circle given by numbers of any size. The
 * offset is a sum of products whose terms cancel (two ends at ±1e17, one
 * line through the origin), so it is added without rounding, after a
 * scale by a power of two that keeps the products in range.
 */

/** `a * b` as `[rounded, error]`, exact (Dekker); `|a|, |b|` well under 1e150. */
function twoProduct(a: number, b: number): [number, number] {
  const p = a * b;
  const split = (v: number) => {
    const c = 134217729 * v;
    const hi = c - (c - v);
    return [hi, v - hi];
  };
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  return [p, al * bl - (p - ah * bh - al * bh - ah * bl)];
}

/**
 * The sum of the products `a * b`, rounded once or so: the terms are
 * added as an expansion of parts that do not overlap (Shewchuk), smallest
 * first, so however much cancels, what is left is right.
 */
export function sumOfProducts(pairs: readonly (readonly [number, number])[]): number {
  const parts: number[] = [];
  for (const [a, b] of pairs) {
    for (const term of twoProduct(a, b)) {
      let q = term;
      let kept = 0;
      for (const part of parts) {
        const sum = q + part;
        const v = sum - q;
        const error = q - (sum - v) + (part - v);
        if (error !== 0) parts[kept++] = error;
        q = sum;
      }
      parts.length = kept;
      parts.push(q);
    }
  }
  return parts.reduce((s, p) => s + p, 0);
}

/** A power of two about the size of `m`; 1 for 0. */
function powerNear(m: number): number {
  return m > 0 ? 2 ** Math.max(-1000, Math.min(1000, Math.floor(Math.log2(m)))) : 1;
}

/**
 * Pixels from which the offset needs the exact sum. Below it, a double's
 * rounding of a position is under a fifty-thousandth of a pixel, and the
 * plain difference, forty times as fast, will do.
 */
const EXACT_PX = 2 ** 36;

/** A line `dx * Y - dy * X + c = 0`, with (X, Y) measured from a center. */
export interface LineAbout {
  dx: number;
  dy: number;
  c: number;
}

/** The line from `(x0, y0)` to `(x1, y1)`, about `(cx, cy)`; `scale` is pixels per unit. */
export function lineAbout(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  scale = Infinity
): LineAbout {
  const size = Math.max(
    Math.abs(x0),
    Math.abs(y0),
    Math.abs(x1),
    Math.abs(y1),
    Math.abs(cx),
    Math.abs(cy)
  );
  if (size * scale < EXACT_PX) {
    const [dx, dy] = [x1 - x0, y1 - y0];
    return { dx, dy, c: dy * (x0 - cx) - dx * (y0 - cy) };
  }
  const m = powerNear(size);
  const [ax, ay, bx, by, px, py] = [x0 / m, y0 / m, x1 / m, y1 / m, cx / m, cy / m];
  const c = sumOfProducts([
    [ax, by],
    [-ay, bx],
    [bx, py],
    [-by, px],
    [px, ay],
    [-py, ax],
  ]);
  return { dx: bx - ax, dy: by - ay, c: c * m };
}

/**
 * How far `(cx, cy)` is outside the circle about `(x, y)` of radius `r`,
 * as `(distance / r)^2 - 1`: 0 on it, negative inside. `scale` is pixels
 * per unit.
 */
export function circleOffset(
  x: number,
  y: number,
  r: number,
  cx: number,
  cy: number,
  scale = Infinity
): number {
  const size = Math.max(Math.abs(x), Math.abs(y), r, Math.abs(cx), Math.abs(cy));
  if (size * scale < EXACT_PX) {
    const k = Math.hypot((cx - x) / r, (cy - y) / r);
    return (k - 1) * (k + 1);
  }
  const m = powerNear(size);
  const [a, b, s, px, py] = [x / m, y / m, r / m, cx / m, cy / m];
  const power = sumOfProducts([
    [a, a],
    [b, b],
    [-s, s],
    [-2 * a, px],
    [-2 * b, py],
    [px, px],
    [py, py],
  ]);
  return power / s / s;
}

/**
 * The part of the segment from `a` to `b` in the box of half-size `half`
 * about 0; null when it misses the box. The ends are device pixels from
 * the canvas center, as far away as they are; `line` is the line through
 * them in the same pixels. An end in the box is kept as it is; `cut` is
 * the length cut off at `a`, 0 for none. `back(cut)` is how much of that
 * to give back, for dashes measured from `a`.
 */
export function clipSegment(
  a: readonly [number, number],
  b: readonly [number, number],
  line: LineAbout,
  half: readonly [number, number],
  back: (cut: number) => number = () => 0
): [number, number, number, number] | null {
  const length = Math.hypot(line.dx, line.dy);
  if (!(length > 0)) return null;
  const u = [line.dx / length, line.dy / length];
  // The line's point nearest the center; positions along it are from there.
  const q = [(line.c / length) * u[1], (-line.c / length) * u[0]];
  let [from, to] = [-Infinity, Infinity];
  for (let k = 0; k < 2; k++) {
    if (u[k] === 0) {
      if (Math.abs(q[k]) > half[k]) return null;
      continue;
    }
    const s = (-half[k] - q[k]) / u[k];
    const t = (half[k] - q[k]) / u[k];
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  const far = (v: number) => Math.max(-1e150, Math.min(1e150, v));
  const along = (p: readonly [number, number]) => far(p[0]) * u[0] + far(p[1]) * u[1];
  const [start, end] = [along(a), along(b)];
  if (!(Math.max(from, start) < Math.min(to, end))) return null;
  const at = (s: number): [number, number] => [q[0] + s * u[0], q[1] + s * u[1]];
  const p = start >= from ? a : at(from - back(from - start));
  const r = end <= to ? b : at(to);
  return [p[0], p[1], r[0], r[1]];
}

/** A polyline's points: those given, and the ends of the pieces cut. */
export interface CutLine {
  xs: number[];
  ys: number[];
  /** Indices into these points at which a new piece starts. */
  breaks: number[];
  /** Each point is `t` of the way from given point `from` to the next; 0 is the point itself. */
  from: number[];
  t: number[];
}

/**
 * Half-canvases past which a piece with both ends off the canvas is cut
 * (ticket 2646): shorter, and `f32` holds its ends to a tenth of a pixel.
 */
export const FAR_PIECE = 2 ** 10;

/** Half-canvases from the center to where a piece is cut. */
const CUT_AT = 4;

/** How far the view may move, in half-canvases, before the pieces are cut again. */
export const CUT_SLACK = 2;

/** Half-canvases from the center past which a point is not given to the GPU at all. */
const LOST = 2 ** 30;

/**
 * The polyline through `(xs, ys)` with its far pieces cut to a window
 * round the view: one whose ends are both off the canvas and more than
 * `FAR_PIECE` apart, or that has an end too far for `f32`. What is left
 * of it lies on the same line; one that misses the window is left out.
 * `view` is the canvas center and the half-canvases per unit. Null when
 * there is nothing to cut.
 */
export function cutFarPieces(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  n: number,
  breakBefore: ReadonlySet<number> | null,
  view: { cx: number; cy: number; sx: number; sy: number }
): CutLine | null {
  const { cx, cy, sx, sy } = view;
  const scale = Math.max(Math.abs(sx), Math.abs(sy));
  const at = (i: number): [number, number] => [(xs[i] - cx) * sx, (ys[i] - cy) * sy];
  const reach = (p: readonly number[]) => Math.max(Math.abs(p[0]), Math.abs(p[1]));
  const out: CutLine = { xs: [], ys: [], breaks: [], from: [], t: [] };
  let broken = false;
  let cuts = 0;
  const push = (x: number, y: number, from: number, t: number) => {
    if (broken && out.xs.length > 0) out.breaks.push(out.xs.length);
    broken = false;
    out.xs.push(x);
    out.ys.push(y);
    out.from.push(from);
    out.t.push(t);
  };
  let b = n > 0 ? at(0) : [0, 0];
  for (let i = 0; i < n; i++) {
    const a = b;
    if (breakBefore?.has(i)) broken = true;
    const lost = reach(a) > LOST;
    if (!lost) push(xs[i], ys[i], i, 0);
    if (i + 1 === n) break;
    b = at(i + 1);
    const length = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    const off = reach(a) > 1 && reach(b) > 1;
    const apart = breakBefore?.has(i + 1) || !Number.isFinite(length);
    if (apart || !(length > FAR_PIECE && (off || lost || reach(b) > LOST))) {
      if (lost) broken = true;
      continue;
    }
    cuts++;
    const l = lineAbout(xs[i], ys[i], xs[i + 1], ys[i + 1], cx, cy, scale);
    const [ux, uy] = [sx / scale, sy / scale];
    const line = { dx: l.dx * ux, dy: l.dy * uy, c: l.c * ux * sy };
    const kept = clipSegment(a as [number, number], b as [number, number], line, [CUT_AT, CUT_AT]);
    if (kept) {
      const k = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 1;
      const along = (v: number) => Math.max(0, Math.min(1, (v - a[k]) / (b[k] - a[k])));
      if (reach(a) > CUT_AT) {
        broken = true;
        push(cx + kept[0] / sx, cy + kept[1] / sy, i, along(kept[k]));
      }
      if (reach(b) > CUT_AT) push(cx + kept[2] / sx, cy + kept[3] / sy, i, along(kept[2 + k]));
    }
    if (!kept || reach(b) > CUT_AT) broken = true;
  }
  return cuts > 0 ? out : null;
}

/**
 * Triangles cut to a box, in f64 (ticket 2819): `points` are (x, y) pairs,
 * `triangles` three indices each, and the box is `half` its size each way
 * round `center`. The points come back relative to `center`, the triangles
 * in the winding they had. Two triangles that shared an edge share what is
 * left of it, by index: a cut is computed once for each edge, from its
 * end nearer the box's side.
 */
export function clipTriangles(
  points: ArrayLike<number>,
  triangles: ArrayLike<number>,
  center: readonly [number, number],
  half: readonly [number, number]
): { points: Float64Array; triangles: Uint32Array } {
  const out: number[] = [];
  const indices: number[] = [];
  const given = new Map<number, number>();
  const cuts = new Map<string, number>();
  const vertex = (v: number): number => {
    let i = given.get(v);
    if (i === undefined) {
      i = out.push(points[2 * v] - center[0], points[2 * v + 1] - center[1]) / 2 - 1;
      given.set(v, i);
    }
    return i;
  };
  // A side of the box: the axis it bounds, and which way is out.
  const beyond = (i: number, axis: 0 | 1, way: 1 | -1) => way * out[2 * i + axis] - half[axis];
  const cut = (a: number, b: number, axis: 0 | 1, way: 1 | -1): number => {
    const [i, j] = a < b ? [a, b] : [b, a];
    const key = `${i},${j},${axis},${way}`;
    let at = cuts.get(key);
    if (at === undefined) {
      const near = Math.abs(beyond(i, axis, way)) <= Math.abs(beyond(j, axis, way));
      const [p, q] = near ? [i, j] : [j, i];
      const side = way * half[axis];
      const other = 1 - axis;
      const t = (side - out[2 * p + axis]) / (out[2 * q + axis] - out[2 * p + axis]);
      const across = out[2 * p + other] + t * (out[2 * q + other] - out[2 * p + other]);
      at = out.push(...(axis === 0 ? [side, across] : [across, side])) / 2 - 1;
      cuts.set(key, at);
    }
    return at;
  };
  const sides = [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
  ] as const;
  for (let k = 0; k + 2 < triangles.length; k += 3) {
    const corners = [triangles[k], triangles[k + 1], triangles[k + 2]];
    // Most triangles are past one side: they add no point.
    const past = ([axis, way]: readonly [0 | 1, 1 | -1]) =>
      corners.every(v => way * (points[2 * v + axis] - center[axis]) >= half[axis]);
    if (sides.some(past)) continue;
    let ring = corners.map(vertex);
    for (const [axis, way] of sides) {
      const next: number[] = [];
      ring.forEach((b, n) => {
        const a = ring[(n + ring.length - 1) % ring.length];
        const [da, db] = [beyond(a, axis, way), beyond(b, axis, way)];
        if ((da > 0 && db < 0) || (da < 0 && db > 0)) next.push(cut(a, b, axis, way));
        if (db <= 0) next.push(b);
      });
      ring = next;
    }
    for (let n = 1; n + 1 < ring.length; n++) indices.push(ring[0], ring[n], ring[n + 1]);
  }
  return { points: Float64Array.from(out), triangles: Uint32Array.from(indices) };
}
