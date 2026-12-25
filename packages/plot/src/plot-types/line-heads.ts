/**
 * Heads on a curve's ends (D58 P3, ticket 2267): where `line-head` puts
 * a head on points joined in order and on a parametric curve, each
 * member of a set or family included.
 *
 * A head is drawn by the segment renderer with no line (`SegmentRenderer`
 * at width 0), one instance a head: from the point of the curve a head's
 * length back along it, on screen, to the end. Its point is the curve's
 * end, and it points along the stretch of curve it covers, so it follows
 * the curve's direction at its end. The curve is cut there, so the line
 * stops at the head's base as a segment's shaft stops inside its head:
 * no round cap shows past the point, and a translucent line does not
 * darken under its head.
 *
 * A head's length is in CSS pixels and the curve is in data units, so
 * the cut depends on the zoom, not on a pan: the layer places the heads
 * again when the scale changes. A piece shorter on screen than its heads
 * gives each head its share, as a short segment scales its heads down.
 *
 * Each piece the curve is drawn in has its ends: a member of a family,
 * and a stretch between two undefined ones, or `omit`. A piece that
 * closes (its ends meet on screen, as a full circle's do) has none
 * (D58's open question 1 asks the owner to confirm).
 */

import { LINE_HEADS, type LineHead } from '../render/webgpu/shapes.js';
import type { Display } from '../declarative/spec.js';

/** `line-head` (D58 P3): which ends of a line have a head; none by default. */
export function readLineHead(display: Display): LineHead {
  const a = display['line-head'];
  return typeof a === 'string' && (LINE_HEADS as readonly string[]).includes(a)
    ? (a as LineHead)
    : 'none';
}

/** A per-vertex array and how many numbers a vertex has (4 for a color). */
export interface VertexChannel {
  data: ArrayLike<number>;
  stride: number;
}

/** The heads of a curve, and the curve cut under them. */
export interface PlacedHeads {
  /** The curve's points, its ends under a head moved to the head's base. */
  xs: Float64Array;
  ys: Float64Array;
  breakBefore: number[];
  /** Each `VertexChannel` given, cut alike (interpolated at a cut). */
  channels: Float64Array[];
  /** Each head from its base `(x0, y0)` to its point `(x1, y1)`, data units. */
  x0: Float64Array;
  y0: Float64Array;
  x1: Float64Array;
  y1: Float64Array;
  /** The vertex of the input whose paint each head takes (its point). */
  vertex: Int32Array;
}

/**
 * Place the heads `ends` asks for on each piece of the polyline `xs, ys`
 * (broken before each index of `breakBefore`, and at a point that is not
 * finite), `size(i)` CSS pixels long at the end at vertex `i` (0 or
 * less: no head there). `sx`, `sy` are CSS pixels per data unit.
 */
export function placeHeads(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  breakBefore: readonly number[],
  ends: LineHead,
  size: (vertex: number) => number,
  sx: number,
  sy: number,
  channels: readonly VertexChannel[] = []
): PlacedHeads {
  const n = Math.min(xs.length, ys.length);
  const atStart = ends === 'start' || ends === 'both';
  const atEnd = ends === 'end' || ends === 'both';
  const outX: number[] = [];
  const outY: number[] = [];
  const breaks: number[] = [];
  const outC: number[][] = channels.map(() => []);
  const heads = { x0: [] as number[], y0: [] as number[], x1: [] as number[], y1: [] as number[] };
  const vertex: number[] = [];

  const finite = (i: number) => Number.isFinite(xs[i]) && Number.isFinite(ys[i]);
  /** Append vertex `i`, or the point a fraction `t` of the way to `i + 1`. */
  const push = (i: number, t = 0) => {
    const j = t > 0 ? i + 1 : i;
    outX.push(xs[i] + (xs[j] - xs[i]) * t);
    outY.push(ys[i] + (ys[j] - ys[i]) * t);
    channels.forEach((c, k) => {
      for (let m = 0; m < c.stride; m++) {
        const a = c.data[i * c.stride + m];
        const b = c.data[j * c.stride + m];
        outC[k].push(t > 0 ? a + (b - a) * t : a);
      }
    });
  };
  const head = (bx: number, by: number, tip: number) => {
    heads.x0.push(bx);
    heads.y0.push(by);
    heads.x1.push(xs[tip]);
    heads.y1.push(ys[tip]);
    vertex.push(tip);
  };

  const breakSet = new Set(breakBefore);
  let a = 0;
  while (a < n) {
    if (!finite(a)) {
      a++;
      continue;
    }
    let b = a + 1;
    while (b < n && finite(b) && !breakSet.has(b)) b++;
    piece(a, b);
    a = b;
  }

  /** One piece, vertices `[a, b)`. */
  function piece(a: number, b: number): void {
    // Screen arc length at each vertex.
    const arc = new Float64Array(b - a);
    for (let i = a + 1; i < b; i++) {
      const dx = (xs[i] - xs[i - 1]) * sx;
      const dy = (ys[i] - ys[i - 1]) * sy;
      arc[i - a] = arc[i - a - 1] + Math.hypot(dx, dy);
    }
    const length = arc[b - a - 1];
    // A closed piece (its ends within half a pixel) has no end to mark.
    const closed =
      b - a > 2 && Math.hypot((xs[b - 1] - xs[a]) * sx, (ys[b - 1] - ys[a]) * sy) < 0.5;
    let s0 = atStart && !closed ? Math.max(0, size(a)) : 0;
    let s1 = atEnd && !closed ? Math.max(0, size(b - 1)) : 0;
    if (!(length > 0) || s0 + s1 === 0) {
      // No direction, or no head: the piece as it is.
      if (outX.length > 0) breaks.push(outX.length);
      for (let i = a; i < b; i++) push(i);
      return;
    }
    if (s0 + s1 > length) {
      const k = length / (s0 + s1);
      s0 *= k;
      s1 *= k;
    }
    /** The segment `i` (from vertex `a + i` to the next) and fraction at arc `s`. */
    const at = (s: number): [number, number] => {
      let i = 0;
      while (i < b - a - 2 && arc[i + 1] < s) i++;
      const span = arc[i + 1] - arc[i];
      return [a + i, span > 0 ? Math.min(1, Math.max(0, (s - arc[i]) / span)) : 0];
    };
    const point = ([i, t]: [number, number]): [number, number] => [
      xs[i] + (xs[i + 1] - xs[i]) * t,
      ys[i] + (ys[i + 1] - ys[i]) * t,
    ];
    const from = at(s0);
    const to = at(length - s1);
    if (s0 > 0) head(...point(from), a);
    if (s1 > 0) head(...point(to), b - 1);
    if (length - s1 - s0 <= 0) return;
    if (outX.length > 0) breaks.push(outX.length);
    push(from[0], from[1]);
    for (let i = from[0] + 1; i <= to[0]; i++) {
      if (arc[i - a] > s0 && arc[i - a] < length - s1) push(i);
    }
    push(to[0], to[1]);
  }

  return {
    xs: Float64Array.from(outX),
    ys: Float64Array.from(outY),
    breakBefore: breaks,
    channels: outC.map(c => Float64Array.from(c)),
    x0: Float64Array.from(heads.x0),
    y0: Float64Array.from(heads.y0),
    x1: Float64Array.from(heads.x1),
    y1: Float64Array.from(heads.y1),
    vertex: Int32Array.from(vertex),
  };
}
