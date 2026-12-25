/**
 * Where a plot evaluates its expensive stages (D42 W2, W4; ticket 0852):
 * the `evaluation` option of `Plot.create`, made into the engine's
 * `Evaluation` (`@versiera/core/worker`).
 */
import type { MultiTargetLibrary, OperationRegistry } from '@versiera/core';
import { createEvaluation, type Evaluation, type WorkerLike } from '@versiera/core/worker';

/**
 * `'auto'` (the default): the plot's own worker when it is given no
 * libraries and the page has `Worker`; otherwise the main thread.
 * `'main'`: the main thread, always. An object: `worker` makes the
 * worker (a `Worker`, or one end of a `MessageChannel`), and must serve
 * the plot's libraries; `inlineMs` is the run time at which a stage
 * moves to it (default 4; 0: every run that may).
 */
export type EvaluationSetting = 'auto' | 'main' | { worker?: () => WorkerLike; inlineMs?: number };

export interface PlotEvaluationContext {
  registry: OperationRegistry;
  libraries: readonly MultiTargetLibrary[];
  /** The plot's `unsafeEval`, for its worker (ticket 0857). */
  unsafeEval?: boolean;
  /** A result landed: the plot asks for a frame. */
  onLanded: () => void;
  /** The clock for inline timings; tests pass one. */
  now?: () => number;
}

/**
 * The plot's own worker. Inside a function, never at a module's top
 * level: the docs site's prerender loads the plot with no `Worker`. The
 * `new Worker(new URL('literal', import.meta.url), { type: 'module' })`
 * form is the one Vite, webpack 5 and Rollup's worker plugins bundle. A
 * page with no bundler cannot resolve the worker's bare import of
 * `@versiera/core/worker` (import maps do not reach workers): its `error`
 * event then sends the plot back to the main thread.
 */
function defaultWorker(): WorkerLike {
  return new Worker(new URL('../evaluation-worker.js', import.meta.url), { type: 'module' });
}

/** The `Evaluation` a setting asks for. */
export function createPlotEvaluation(
  setting: EvaluationSetting | undefined,
  context: PlotEvaluationContext
): Evaluation {
  const { registry, libraries, unsafeEval, onLanded, now } = context;
  const common = { registry, libraries, unsafeEval, onLanded, ...(now ? { now } : {}) };
  if (setting === 'main') return createEvaluation(common);
  if (setting === undefined || setting === 'auto') {
    const own = libraries.length === 0 && typeof Worker !== 'undefined';
    return createEvaluation(own ? { ...common, worker: defaultWorker } : common);
  }
  return createEvaluation({
    ...common,
    ...(setting.worker ? { worker: setting.worker } : {}),
    ...(setting.inlineMs !== undefined ? { inlineMs: setting.inlineMs } : {}),
  });
}
