/**
 * Running a plan for the one value it computes (`Plan.value`, ticket
 * 2826): the inputs go into their slots, the uniform stage runs, and the
 * value is read out of the slots.
 */

import { limitMessage } from '../analysis/limits.js';
import type { Plan, ValueTree } from '../analysis/plan.js';
import { realSample } from '../analysis/realness.js';
import { slotLayout } from '../analysis/slot-layout.js';
import type { StageKernels } from './kernels.js';
import { overBudgetDetail, STAGE_STEPS_MAX, type StepCounter } from './steps.js';

/** A number, or an array of the items of a tuple, a list or a set. */
export type PlanValue = number | readonly PlanValue[];

/** An input: the name a call gives it, and the definition that holds it. */
export interface ValueInput {
  name: string;
  symbol: string;
}

/**
 * A function of the inputs, by name, that gives the plan's value. An
 * input a call leaves out is `NaN`. A call whose loops take more than
 * `budget` steps throws. The slots are the function's own, so
 * a call allocates nothing for a number.
 */
export function valueRunner(
  plan: Plan,
  kernels: StageKernels,
  steps: StepCounter,
  inputs: readonly ValueInput[],
  /** The steps the loops of one call may take. */
  budget = STAGE_STEPS_MAX
): (values?: Readonly<Record<string, number>>) => PlanValue {
  if (!plan.value) throw new Error('the plan computes no value');
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  const complex = new Set(plan.slots.filter(s => s.type === 'complex').map(s => s.id));
  const names: string[] = [];
  const at: number[] = [];
  for (const slot of plan.slots) {
    if (slot.source.kind === 'derived') continue;
    const { symbol } = slot.source;
    const input = inputs.find(i => i.symbol === symbol);
    if (!input) throw new Error(`the plan reads ${symbol}, which is no input`);
    names.push(input.name);
    at.push(offsets[slot.id]);
  }
  const reader = (tree: ValueTree): (() => PlanValue) => {
    if ('items' in tree) {
      const items = tree.items.map(reader);
      return () => items.map(read => read());
    }
    if (tree.kind === 'constant') {
      const v =
        typeof tree.value === 'number' ? tree.value : realSample(tree.value.re, tree.value.im);
      return () => v;
    }
    const o = offsets[tree.slot];
    return complex.has(tree.slot) ? () => realSample(u[o], u[o + 1]) : () => u[o];
  };
  const read = reader(plan.value);
  const stage = plan.stages.find(s => s.kind === 'cpu-uniforms');
  const kernel = stage && kernels[stage.id];
  const run = kernel?.kind === 'uniforms' ? kernel.run : undefined;
  return (values = {}) => {
    for (let k = 0; k < names.length; k++) u[at[k]] = values[names[k]];
    if (run) {
      steps.left = budget;
      steps.longest = undefined;
      run(u);
      if (steps.longest !== undefined) {
        throw new Error(limitMessage('stage-steps', overBudgetDetail(steps.longest, budget)));
      }
    }
    return read();
  };
}
