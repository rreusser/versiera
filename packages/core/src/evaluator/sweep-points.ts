/** A stepped set's points: one per member, in the set's order (D53 §3, D54 §1). */

import { assignments, cutShort, memberCount, parameterValues } from './assignments.js';
import type { ValuePlan } from '../analysis/plan.js';
import type { SweepAttributeKernel, SweepKernel } from './kernels.js';
import type { SetOutput } from './outputs.js';
import type { StageOf } from './stage-runner.js';

/** Points of one cell at most (tickets 0076, 2848): a longer set keeps its first ones. */
export const POINTS_MAX_EVALS = 1 << 20;

/**
 * The points of a sweep whose parameters are all stepped, with the
 * `attributes` computed at each. A point that is not finite is left out.
 *
 * A set may have a million members and is run again at every move of a
 * slider, so each column is written into an array made at its full length.
 */
export function sweepPoints(
  stage: StageOf<'cpu-sample-sweep'>,
  kernel: SweepKernel,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  attributes: readonly { property: string; run: SweepAttributeKernel }[] = []
): Omit<SetOutput, 'cellId'> {
  const params = stage.parameters;
  const all = params.map((_, i) => i);
  const count = memberCount(all, params, read);
  const most = Math.min(count, POINTS_MAX_EVALS);
  const xs = new Float64Array(most);
  const ys = new Float64Array(most);
  const members = new Uint32Array(most);
  const columns = attributes.map(() => new Float64Array(most));
  const breakBefore: number[] = [];
  const b = new Float64Array(params.length);
  const out = new Float64Array(2);
  let evals = 0;
  /** Points kept, the length of every column so far. */
  let kept = 0;
  /** Whether the member before was left out. */
  let gap = false;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const steps = (i: number) => parameterValues(params[i], read, POINTS_MAX_EVALS).values;
  assignments(all, params, steps, b, () => {
    if (evals >= most) return false;
    out[0] = NaN;
    out[1] = NaN;
    kernel(b, u, out);
    const member = evals++;
    const x = out[0];
    const y = out[1];
    if (!(Number.isFinite(x) && Number.isFinite(y))) {
      gap = true;
      return true;
    }
    if (gap && kept > 0) breakBefore.push(kept);
    gap = false;
    xs[kept] = x;
    ys[kept] = y;
    members[kept] = member;
    for (let k = 0; k < columns.length; k++) columns[k][kept] = attributes[k].run(b, u);
    kept++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    return true;
  });
  // A copy where points were left out: the output keeps no room it does not use.
  const trim = <T extends Float64Array | Uint32Array>(a: T): T =>
    kept === a.length ? a : (a.slice(0, kept) as T);
  return {
    kind: 'points',
    xs: trim(xs),
    ys: trim(ys),
    breakBefore,
    extent: kept > 0 ? { x: [x0, x1], y: [y0, y1] } : null,
    evals,
    ...cutShort(evals, count),
    members: trim(members),
    ...(attributes.length > 0
      ? {
          attributes: Object.fromEntries(attributes.map((a, k) => [a.property, trim(columns[k])])),
        }
      : {}),
  };
}
