/**
 * The shared values' stage (`cpu-uniforms`): the slots that other slots
 * give, and the fits whose argument is one of them.
 */

import type { FitPlan, SlotId } from '../analysis/plan.js';
import { fitRange, hasFitSlot } from '../color/fit-range.js';
import { fitEndsNow } from './fit-ends.js';
import type { KernelOf, RunContext, StageOf } from './stage-runner.js';

type UniformsKernel = KernelOf<'uniforms'>;

export class UniformsRunner {
  /**
   * The entries the stage's slots are computed from, but `time`'s (ticket
   * 2168), and what they held at its last full run: where only `time` has
   * changed since, a frame computes only the slots that read it.
   */
  private readonly watched: readonly number[];
  private watchedAt: Float64Array | undefined;
  /**
   * Ticket 1314: the fits whose argument is the same everywhere on their
   * drawing (`normalize(a)` with a slider `a`; ticket 1982 warns about
   * it), which no range pass measures.
   */
  private readonly fits: readonly FitPlan[];

  constructor(private readonly ctx: RunContext) {
    const { plan, slots } = ctx;
    this.watched = plan.slots
      .filter(
        ({ source }) =>
          source.kind !== 'derived' && !(source.kind === 'host' && source.name === 'time')
      )
      .flatMap(({ id }) => {
        const k = slots.offsets[id];
        return slots.isComplex(id) ? [k, k + 1] : [k];
      });
    this.fits = Object.values(plan.fits ?? {})
      .flat()
      .filter(f => hasFitSlot(f) && f.argument.kind !== 'sample');
  }

  run(kernel: UniformsKernel): void {
    this.compute(kernel);
    // A uniform argument's fit, then what derives from it.
    if (this.fitArguments()) this.compute(kernel);
  }

  /** The next run computes every shared value again, not only those that read `time`. */
  forget(): void {
    this.watchedAt = undefined;
  }

  /**
   * The stage at other slot values, `trial`, for a drag's next position:
   * all of its slots, or only those in `want` and what they read.
   */
  runOn(
    stage: StageOf<'cpu-uniforms'>,
    kernel: UniformsKernel,
    trial: Float64Array,
    want?: readonly SlotId[]
  ): void {
    const { select } = kernel;
    if (!want || !select) return kernel.run(trial);
    const need = new Uint8Array(stage.computes.length);
    const mark = (j: number): void => {
      if (need[j]) return;
      need[j] = 1;
      for (const k of select.deps[j]) mark(k);
    };
    stage.computes.forEach((c, j) => {
      if (want.includes(c.slot)) mark(j);
    });
    // A slot the kernel has no block for (ticket 2734): the whole stage.
    if (select.slots && need.some((n, j) => n && !select.slots!.has(j))) kernel.run(trial);
    else if (need.some(n => n)) select.run(trial, need);
  }

  private compute(kernel: UniformsKernel): void {
    const { values } = this.ctx.slots;
    const { watched, watchedAt } = this;
    const same =
      watchedAt !== undefined && watched.every((k, j) => Object.is(values[k], watchedAt[j]));
    if (same && kernel.frame) return kernel.frame(values);
    kernel.run(values);
    this.watchedAt = Float64Array.from(watched, k => values[k]);
  }

  /**
   * Set each of `fits` from its one value: `fitRange(fit, v, v, 1)`, which
   * makes the call ½. Whether a slot changed, so that the slots derived
   * from it are computed again in the same run.
   */
  private fitArguments(): boolean {
    const { slots } = this.ctx;
    let changed = false;
    for (const fit of this.fits) {
      const v = slots.leaf(fit.argument);
      const range = fitRange(fitEndsNow(fit, slots), v, v, 1);
      for (const end of ['lo', 'hi', 'm'] as const) {
        const slot = fit.slots[end];
        const value = range[end];
        if (slot === undefined || value === undefined || Number.isNaN(value)) continue;
        if (slots.write(slot, value)) changed = true;
      }
    }
    return changed;
  }
}
