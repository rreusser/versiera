/**
 * The vertices of a `line` (D68 L1, ticket 2782): pairs, in order, where
 * a point that is not finite is a break. The analysis puts one between
 * two lines of a call; one computed is a gap, as it is in a curve.
 */

import { isFinitePoint } from './broken-vertices.js';

/** Appends the pairs of `xy`, each break as one `NaN` pair. */
export function pushLine(values: number[], xy: ArrayLike<number>, length: number): void {
  for (let k = 0; k + 1 < length; k += 2) {
    if (isFinitePoint(xy[k], xy[k + 1])) values.push(xy[k], xy[k + 1]);
    else if (values.length > 0 && !Number.isNaN(values[values.length - 1])) values.push(NaN, NaN);
  }
}

/** Takes off a break at the end of what follows `from`, and says whether a point is left. */
export function endLine(values: number[], from: number): boolean {
  while (values.length > from && Number.isNaN(values[values.length - 1])) values.length -= 2;
  return values.length > from;
}
