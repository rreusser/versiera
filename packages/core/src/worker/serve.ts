/**
 * The worker side of evaluation off the main thread (D42 W2, ticket
 * 0850). The worker runs the real evaluator: for each plan one made by
 * `createEvaluator`, and for each request `load`, `adopt`, `run` and
 * `record` (ticket 2753), so a result equals the main thread's by
 * construction.
 */
import type { StageId } from '../analysis/plan.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { createEvaluator, type Evaluator } from '../evaluator/evaluator.js';
import { provideContour } from '../evaluator/contour-stage.js';
// Imported statically and given to the evaluator, never through
// `loadContour`'s `import()`: a bundler then makes the worker one chunk,
// which Vite's default worker format, `iife`, requires (ticket 0852).
import * as contour from '../evaluator/contour.js';
import { registryFingerprint } from './fingerprint.js';
import { transferables } from './transfer.js';
import type { FromWorker, PlanMessage, PortLike, RunMessage, ToWorker } from './protocol.js';

export interface ServeOptions {
  /** The libraries the main thread's plot composes, in the same order (D12). */
  libraries?: readonly MultiTargetLibrary[];
  /** Where requests come from and answers go. Defaults to the worker's global scope. */
  port?: PortLike;
}

/** The plan the worker holds, or why it has none. */
type Held = { plan: number; evaluator: Evaluator } | { plan: number; problem: string };

/**
 * Serve evaluation requests on `port`: call it once, at the top of a
 * worker module. It answers `ready` with the registry's fingerprint on
 * a microtask, once it listens. A `plan` replaces the evaluator and drops
 * the requests of older plans that have not started. A `run` replaces a
 * request for the same stage of the same plan that has not started; runs
 * start on a macrotask, one each, so a burst of requests for one stage
 * runs once, with the last. A run that has started is never aborted.
 */
export function serveEvaluation(options: ServeOptions = {}): void {
  const port = options.port ?? (globalThis as unknown as PortLike);
  const libraries = options.libraries ?? [];
  const registry = composeRegistry(libraries);
  const post = (message: FromWorker, transfer: ArrayBuffer[] = []) =>
    port.postMessage(message, transfer);

  let held: Held | undefined;
  /** Requests not started, by plan and stage, oldest first. */
  const queue = new Map<string, RunMessage>();
  let ready = false;
  let scheduled = false;

  const schedule = () => {
    if (!ready || scheduled || queue.size === 0) return;
    scheduled = true;
    setTimeout(next, 0);
  };
  const next = () => {
    scheduled = false;
    const [key, request] = queue.entries().next().value ?? [];
    if (key === undefined || request === undefined) return;
    queue.delete(key);
    answer(request);
    schedule();
  };
  const failed = (r: RunMessage, message: string) =>
    post({ type: 'failed', plan: r.plan, stage: r.stage, generation: r.generation, message });

  const answer = (r: RunMessage) => {
    if (!held || held.plan !== r.plan) {
      // An older plan's answer is ignored on arrival; a plan never sent is an error.
      if (!held || r.plan > held.plan) failed(r, `no plan ${r.plan} in the worker`);
      return;
    }
    if ('problem' in held) return failed(r, held.problem);
    const ev = held.evaluator;
    try {
      if (!ev.plan.stages.some(x => x.id === r.stage)) {
        return failed(r, `no stage ${r.stage} in plan ${r.plan}`);
      }
      ev.load(r.slots);
      ev.adopt(r.stage, r.record);
      const t0 = performance.now();
      const outputs = ev.run([r.stage], r.view);
      const ms = performance.now() - t0;
      const missing = outputs.ran.includes(r.stage) ? undefined : kernelProblem(ev, r.stage);
      if (missing !== undefined) return failed(r, missing);
      const record = ev.record(r.stage);
      const { plan, stage, generation } = r;
      post(
        { type: 'result', plan, stage, generation, outputs, record, ms },
        transferables(outputs)
      );
    } catch (e) {
      failed(r, e instanceof Error ? e.message : String(e));
    }
  };

  const receive = (message: ToWorker) => {
    if (message.type === 'plan') {
      held = makeHeld(message);
      for (const [key, r] of queue) if (r.plan < message.plan) queue.delete(key);
      return;
    }
    if (message.type === 'run') {
      const key = `${message.plan}:${message.stage}`;
      queue.delete(key);
      queue.set(key, message);
      schedule();
    }
  };
  const makeHeld = ({ plan, compiled, unsafeEval }: PlanMessage): Held => {
    try {
      return { plan, evaluator: createEvaluator(compiled, { registry }, { unsafeEval }) };
    } catch (e) {
      return { plan, problem: e instanceof Error ? e.message : String(e) };
    }
  };

  provideContour(contour);
  port.addEventListener('message', event => receive(event.data as ToWorker));
  // On a microtask, as before the contour code was imported here: a
  // caller that listens after this call still hears it.
  void Promise.resolve().then(() => {
    ready = true;
    post({ type: 'ready', fingerprint: registryFingerprint(registry, libraries) });
    schedule();
  });
}

/**
 * Why a stage that did not run had no kernel: the evaluator's kernel
 * diagnostic for its cell. Undefined when there is none, as for a curve
 * with no range in the view, which an inline run also leaves out.
 */
function kernelProblem(ev: Evaluator, stage: StageId): string | undefined {
  const s = ev.plan.stages.find(x => x.id === stage);
  if (!s || !('cellId' in s)) return undefined;
  const d = ev.diagnostics.find(x => x.cellId === s.cellId && x.severity === 'error');
  return d?.message;
}
