/**
 * Polygons that are not drawn because a vertex has no place (ticket
 * 2581): drawn without it, a quadrilateral would be a triangle, and
 * nothing would say so. A written vertex must be finite. Of a list built
 * over a range, an undefined point is left out, as `omit` and an `if`
 * with no value there ask, and an infinite one breaks the polygon. One
 * with no finite vertex has no value, and is only not drawn.
 */

import { RING_BREAK } from '../analysis/drawings.js';

export interface BrokenPolygons {
  /** How many polygons are not drawn. */
  count: number;
  /** The first one's first such vertex, counted from 1 in its ring, and its coordinates. */
  vertex: number;
  /** That ring, counted from 1; absent for the first (ticket 2783). */
  ring?: number;
  x: number;
  y: number;
}

export const isFinitePoint = (x: number, y: number): boolean =>
  Number.isFinite(x) && Number.isFinite(y);

/** Whether a coordinate is infinite. */
export const isInfinitePoint = (x: number, y: number): boolean =>
  Math.abs(x) === Infinity || Math.abs(y) === Infinity;

/** Counts a stage's broken polygons, and keeps where the first one broke. */
export class BrokenVertices {
  private found: BrokenPolygons | undefined;
  /** The ring and the vertex of it reached so far, each counted from 1. */
  private ring = 1;
  private vertex = 0;

  /** Another polygon begins. */
  start(): void {
    [this.ring, this.vertex] = [1, 0];
  }

  /** Its next vertex, whose first coordinate is `x`, or the break before the next ring. */
  step(x: number): void {
    if (x !== RING_BREAK) this.vertex++;
    else if (this.vertex > 0) [this.ring, this.vertex] = [this.ring + 1, 0];
  }

  /** The vertex just stepped to breaks the polygon. */
  note(x: number, y: number): void {
    if (this.found) this.found.count++;
    else {
      const ring = this.ring > 1 ? { ring: this.ring } : {};
      this.found = { count: 1, vertex: this.vertex, ...ring, x, y };
    }
  }

  /**
   * Whether the written vertices `xy` (pairs) make a polygon; one that is
   * broken is noted. `padded`: undefined ones at the end of a ring are
   * only past the end of a shorter list.
   */
  whole(xy: ArrayLike<number>, length: number, padded = false): boolean {
    let first = -1;
    let finite = false;
    // The first undefined vertex of a run that may be only padding.
    let past = -1;
    for (let k = 0; k < length && first < 0; k += 2) {
      if (xy[k] === RING_BREAK) past = -1;
      else if (isFinitePoint(xy[k], xy[k + 1])) {
        finite = true;
        first = past;
      } else if (!padded || !Number.isNaN(xy[k]) || !Number.isNaN(xy[k + 1])) {
        first = past >= 0 ? past : k;
      } else if (past < 0) past = k;
    }
    for (let k = first; k >= 0 && k < length && !finite; k += 2) {
      finite = xy[k] !== RING_BREAK && isFinitePoint(xy[k], xy[k + 1]);
    }
    if (finite && first >= 0) {
      this.start();
      for (let k = 0; k <= first; k += 2) this.step(xy[k]);
      this.note(xy[first], xy[first + 1]);
    }
    return finite && first < 0;
  }

  /** The output's field; absent when none broke. */
  get output(): { broken?: BrokenPolygons } {
    return this.found ? { broken: this.found } : {};
  }
}

/**
 * Closes the polygon whose vertices follow `from`: a break between two
 * rings as one `NaN` pair, a ring's last vertex left out when it equals
 * its first (D68 L3), and a ring with none left out. Says whether a
 * vertex is left.
 */
export function endRings(values: number[], from: number): boolean {
  let to = from;
  let first = from;
  const close = () => {
    const [x, y] = [values[first], values[first + 1]];
    while (to - first > 2 && values[to - 2] === x && values[to - 1] === y) to -= 2;
  };
  const end = values.length;
  for (let k = from; k < end; k += 2) {
    if (values[k] !== RING_BREAK) {
      [values[to], values[to + 1]] = [values[k], values[k + 1]];
      to += 2;
    } else if (to > first) {
      close();
      values[to] = values[to + 1] = NaN;
      first = to += 2;
    }
  }
  if (to > first) close();
  else if (to > from) to -= 2;
  values.length = to;
  return to > from;
}
