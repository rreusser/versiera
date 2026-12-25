/** A fit's written ends (D40), at the slots' values now. */

import type { ColorLeafPlan, FitPlan } from '../analysis/plan.js';
import type { SlotValues } from './slot-values.js';

/** A fit's written ends as numbers (`Evaluator.fitEnds`, ticket 1314). */
export type FitEnds =
  | { kind: 'normalize'; lo: number | 'auto'; hi: number | 'auto' }
  | { kind: 'centered'; center: number };

export function fitEndsNow(fit: FitPlan, slots: SlotValues): FitEnds {
  if (fit.kind === 'centered') {
    return { kind: 'centered', center: fit.center ? slots.leaf(fit.center) : 0 };
  }
  const end = (e: ColorLeafPlan | 'auto' | undefined) =>
    e === undefined || e === 'auto' ? 'auto' : slots.leaf(e);
  return { kind: 'normalize', lo: end(fit.lo), hi: end(fit.hi) };
}
