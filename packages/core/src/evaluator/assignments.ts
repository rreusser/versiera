/**
 * A sweep's parameters, assigned in turn (D53 §4): every combination of
 * their values, the last fastest. A `paired` parameter (ticket 1347) is
 * not a dimension: it takes the position of the one it follows.
 */

import { pairedIndex, type ValuePlan } from '../analysis/plan.js';
import { steppedCount } from '../analysis/stepped.js';

/** What was drawn of a collection that has more members than one run computes (ticket 2605). */
export interface Cut {
  drawn: number;
  of: number;
}

/** A stepped parameter, as the plan writes it. */
interface SteppedParameter {
  values?: readonly ValuePlan[];
  start: ValuePlan;
  end: ValuePlan;
  step?: ValuePlan;
  count?: number;
  paired?: true;
}

/** How many values a stepped parameter takes, and the first `most` of them. */
export function parameterValues(
  p: SteppedParameter,
  read: (v: ValuePlan) => number,
  most: number
): { count: number; values: number[] } {
  if (p.values) return { count: p.values.length, values: p.values.map(read) };
  const start = read(p.start);
  const step = p.step ? read(p.step) : NaN;
  const count = p.count ?? steppedCount(start, read(p.end), step);
  const values = new Array<number>(Math.min(count, most));
  for (let k = 0; k < values.length; k++) values[k] = start + k * step;
  return { count, values };
}

/**
 * The members of the product of the parameters at `which`, as
 * `assignments` visits them, were none left out: 1 for no parameter.
 */
export function memberCount(
  which: readonly number[],
  params: readonly SteppedParameter[],
  read: (v: ValuePlan) => number
): number {
  const lead = pairedIndex(params);
  return which
    .filter((p, k) => Math.max(0, which.indexOf(lead[p])) === k)
    .reduce((n, p) => n * parameterValues(params[p], read, 0).count, 1);
}

/** The cut, where fewer members were drawn than there are. */
export function cutShort(drawn: number, of: number): { cut?: Cut } {
  return drawn < of ? { cut: { drawn, of } } : {};
}

/**
 * Every assignment of the parameters at `which` (indices into `params`,
 * with each paired one's lead among them), into `b`; `visit` returning
 * false stops.
 */
export function assignments(
  which: readonly number[],
  params: readonly { paired?: true }[],
  steps: (i: number) => readonly number[],
  b: Float64Array,
  visit: () => boolean
): void {
  const lists = which.map(steps);
  if (lists.some(l => l.length === 0)) return;
  const lead = pairedIndex(params);
  const at = which.map(p => Math.max(0, which.indexOf(lead[p])));
  const span = which.map((p, k) => (at[k] === k ? lists[k].length : 1));
  const n = which.length;
  const idx = which.map(() => 0);
  // A million members may be visited: no closure for each.
  for (;;) {
    for (let k = 0; k < n; k++) b[which[k]] = lists[k][idx[at[k]]];
    if (!visit()) return;
    let k = n - 1;
    while (k >= 0 && ++idx[k] >= span[k]) idx[k--] = 0;
    if (k < 0) return;
  }
}
