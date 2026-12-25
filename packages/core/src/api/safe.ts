/**
 * `@versiera/core/safe` convenience entry point.
 *
 * SECURITY: this module imports ONLY {@link MathCore} (and, transitively,
 * the parser, the CAS and the analysis) and the plan's interpreter. It
 * never imports a code generator or the main `./math.js` entry, so the
 * capability to construct a function from a string is not present
 * anywhere in this entry point's import graph. An expression is planned
 * as a plot plans it, and `referenceKernels` walks the plan: no code is
 * generated or run (ticket 2827).
 *
 * Same surface and same `createMath` name as `@versiera/core`, minus the
 * codegen-only helpers (`latex`, `code`): switching the import is the
 * only change needed to move into a no-`new Function` environment.
 */

import { analyzeAndPlan } from '../analysis/analyze.js';
import type { ProgramInput } from '../analysis/input.js';
import { withinTheStack } from '../analysis/overflow.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { createStepCounter, INTERPRETED_STEPS_MAX } from '../evaluator/steps.js';
import { MathCore, type CoreOptions, type Prepared } from './core.js';

export type { Trust, CoreOptions, MathValue } from './core.js';
export type MathOptions = CoreOptions;
// The catalog (ticket 1433) reads the registry and prints LaTeX; it generates no code.
export * from '../catalog/main.js';

/** Interpret-backed math context. Cannot generate or execute code. */
export class SafeMath extends MathCore {
  protected override prepare(input: ProgramInput): Prepared {
    const ctx = { registry: this.ops };
    const { value, diagnostics } = withinTheStack(input, i => analyzeAndPlan(i, ctx));
    const steps = createStepCounter();
    const kernels = referenceKernels(value.plan, value.program, ctx, steps);
    return { plan: value.plan, kernels, steps, budget: INTERPRETED_STEPS_MAX, diagnostics };
  }
}

/**
 * Create a math context that evaluates by interpreting a plan and provably
 * cannot construct a function from a string.
 */
export function createMath(options?: MathOptions): SafeMath {
  return new SafeMath(options);
}
