/**
 * `line`'s drawings as the polylines a set-lines layer draws (D68 L1,
 * ticket 2782): each drawing's points in order, broken where a drawing
 * ends and at each `NaN` pair in it, which is where one line of a call
 * ends or a point has no place.
 */

import type { DrawingOutput, SetOutput } from '@versiera/core/evaluator';

/** A `line` output as polylines: what the layer uploads, and which drawing each point is of. */
export interface LineSet {
  set: SetOutput;
  /** The drawing (an index into `out.starts`) of each point of `set`. */
  drawingOf: Uint32Array;
}

export function lineSet(out: DrawingOutput): LineSet {
  const { values, starts, count } = out;
  const xs: number[] = [];
  const ys: number[] = [];
  const drawingOf: number[] = [];
  const breakBefore: number[] = [];
  for (let k = 0; k < count; k++) {
    // A point with a neighbor on neither side joins nothing.
    let from = xs.length;
    const end = () => {
      if (xs.length - from === 1) xs.length = ys.length = drawingOf.length = from;
      if (xs.length > from && from > 0) breakBefore.push(from);
      from = xs.length;
    };
    for (let i = starts[k]; i + 1 < starts[k + 1]; i += 2) {
      if (Number.isNaN(values[i])) {
        end();
        continue;
      }
      xs.push(values[i]);
      ys.push(values[i + 1]);
      drawingOf.push(k);
    }
    end();
  }
  const { attributes, members } = out;
  const set: SetOutput = {
    cellId: out.cellId,
    kind: 'lines',
    xs: Float64Array.from(xs),
    ys: Float64Array.from(ys),
    breakBefore,
    extent: xs.length > 0 ? { x: extentOf(xs), y: extentOf(ys) } : null,
    evals: out.evals,
    ...(out.cut ? { cut: out.cut } : {}),
    ...(members ? { members: Uint32Array.from(drawingOf, k => members[k]) } : {}),
    ...(attributes ? { attributes: perPoint(attributes, drawingOf) } : {}),
  };
  return { set, drawingOf: Uint32Array.from(drawingOf) };
}

/** Attributes with a value per drawing, as one per point. */
export function perPoint(
  attributes: Readonly<Record<string, Float64Array>>,
  drawingOf: ArrayLike<number>
): Record<string, Float64Array> {
  return Object.fromEntries(
    Object.entries(attributes).map(([name, v]) => [name, Float64Array.from(drawingOf, k => v[k])])
  );
}

function extentOf(v: readonly number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of v) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return [lo, hi];
}
