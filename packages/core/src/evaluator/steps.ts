/**
 * The steps one stage run may take in its loops (ticket 2599).
 *
 * A `sum`, `prod`, `iterate`, `orbit` or `fold` is capped by itself
 * (`REDUCE_MAX`), but a stage runs it at thousands of points, and one may
 * hold another, so the caps multiply: without a budget a short definition
 * stops the page for seconds. The generated loops count here. One that
 * starts once the budget is spent gives `NaN` at once, so the rest of the
 * run costs little, and the evaluator drops what the run made.
 */

import { STAGE_STEPS_MAX } from '../analysis/limits.js';
import { REDUCE_ONCE_MAX } from '../analysis/type.js';

export { STAGE_STEPS_MAX };

/** What generated loops read and write, as `STEPS_NAME`; plain fields, so that counting costs little. */
export interface StepCounter {
  /** Steps left; none when 0 or less. */
  left: number;
  /** The most steps of one loop among those that ran out, or undefined while none has. */
  longest: number | undefined;
  /** An orbit was read past the most steps it takes (ticket 2605). */
  past: boolean;
  /** A function was asked for a value beyond its limit (ticket 2590): where it is computed. */
  beyond: string | undefined;
  /** A loop of `steps` has spent the last of them. */
  end(steps: number): void;
}

/** What the `stage-steps` limit says of a run whose longest loop took `loop` steps. */
export const overBudgetDetail = (loop: number, budget = STAGE_STEPS_MAX): string =>
  `its longest loop takes ${loop}, and all of them together may take ${budget}`;

/**
 * The steps of a run with no generated code (`interpret.ts`), where one
 * costs some hundred times more: the longest loop allowed, and as much again.
 */
export const INTERPRETED_STEPS_MAX = 2 * REDUCE_ONCE_MAX;

export function createStepCounter(): StepCounter {
  return {
    left: STAGE_STEPS_MAX,
    longest: undefined,
    past: false,
    beyond: undefined,
    end(steps) {
      this.longest = Math.max(this.longest ?? 0, steps);
    },
  };
}
