/**
 * The main thread's half of evaluation off the main thread (D42 W2, W3,
 * W8; ticket 0851). It decides where each run of a stage happens, sends
 * the ones that go to the worker, and hands every result back through
 * one callback: before `request` returns for a run on the main thread,
 * from a later `flush()` for one in the worker. It draws nothing and
 * knows no layer.
 *
 * Two objects, because a plot makes a new evaluator at every replan and
 * the worker outlives it: an `Evaluation` for the plot's life, and an
 * `EvaluationClient` for each evaluator (`attach`).
 */
import type { Stage, StageId } from '../analysis/plan.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { MultiTargetLibrary, OperationRegistry } from '@versiera/mathlib';
import type { Evaluator } from '../evaluator/evaluator.js';
import type { StageOutputs, StageRecord } from '../evaluator/outputs.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { registryFingerprint } from './fingerprint.js';
import type { FromWorker, MessageEventLike, PortLike, RunMessage } from './protocol.js';

/** A worker's port as the client uses it: a DOM `Worker` is one. */
export interface WorkerLike extends PortLike {
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  terminate?(): void;
}

export interface EvaluationOptions {
  /**
   * Makes the worker's port. Absent: every stage runs on the main
   * thread. Called at most once, by the first request that goes to the
   * worker.
   */
  worker?: () => WorkerLike;
  /** The main thread's registry and libraries, for the parity check (D12). */
  registry: OperationRegistry;
  libraries: readonly MultiTargetLibrary[];
  /**
   * A run at or above this many milliseconds sends the stage's next run
   * to the worker. Default 4. `0`: every run, the first included.
   * `Infinity`: none.
   */
  inlineMs?: number;
  /** `false`: the worker makes no code from text (`CodeOptions`, ticket 0857). */
  unsafeEval?: boolean;
  /** A result landed: the owner asks for a frame, whose start calls `flush`. */
  onLanded?: () => void;
  /** The clock for inline timings. Default `performance.now`. */
  now?: () => number;
}

export interface Evaluation {
  /** For a new evaluator of a new plan. The previous client is detached: its callbacks never run. */
  attach(compiled: CompiledPlan, evaluator: Evaluator): EvaluationClient;
  /** Why every stage runs on the main thread, when the worker could not be used; `null` otherwise. */
  readonly fallback: string | null;
  /**
   * Every answer from the worker comes through here; the port's listener
   * calls it. A harness that measures from outside wraps it to read `ms`.
   */
  deliver(message: FromWorker): void;
  /** Terminate the worker and drop everything: no callback runs after it. */
  destroy(): void;
}

export interface RequestOptions {
  /** Run on the main thread whatever the cost (D42 W1: a result that must be on screen now). */
  pin?: boolean;
  /** Does not count for `waiting()`: a frame of an animation (D42 W5). */
  quiet?: boolean;
}

/** A run the worker could not do. */
export interface EvaluationFailure {
  stage: StageId;
  message: string;
}

export interface EvaluationClient {
  /**
   * Run `stage` for `view` at the evaluator's slot values as they are
   * now. On the main thread `done` is called before `request` returns;
   * in the worker, by a later `flush()`. `done` gets what
   * `evaluator.run([stage], view)` returns, after the evaluator has
   * adopted the run's record.
   */
  request(
    stage: StageId,
    view: ViewRanges,
    done: (outputs: StageOutputs) => void,
    options?: RequestOptions
  ): void;
  /**
   * Hand over the results that have landed, in plan order: each stage's
   * newest. Returns whether any `done` ran. The only place a worker's
   * result touches the evaluator or a caller.
   */
  flush(): boolean;
  /** `evaluator.onViewChange(view)` without the stages that are `pending`. */
  onViewChange(view: ViewRanges): readonly StageId[];
  /** `evaluator.onViewRest(view)` without the stages that are `pending`. */
  onViewRest(view: ViewRanges): readonly StageId[];
  /** A request for the stage (any stage, without one) is in the worker, or its result waits for `flush`. */
  pending(stage?: StageId): boolean;
  /** `pending()`, leaving out requests made with `quiet`. */
  waiting(): boolean;
  /** Where the stage's last run happened. */
  where(stage: StageId): 'main' | 'worker';
  /** The stages whose last answer from the worker was `failed`, and why: an error on the cell. */
  failures(): readonly EvaluationFailure[];
}

/** The stage kinds that may run in the worker (D42 W1). */
const ELIGIBLE = new Set<Stage['kind']>(['cpu-sample-curve', 'cpu-contour', 'cpu-sample-sweep']);
/** Worker runs in a row under `inlineMs / FAST_DIVISOR` that bring a stage back. */
const FAST_RUNS = 3;
const FAST_DIVISOR = 4;
const DEFAULT_INLINE_MS = 4;

const NO_WORKER_DIFFERS =
  "evaluating on the main thread: the worker's functions differ from the page's";
const NO_WORKER_START = 'evaluating on the main thread: the worker could not be started';
const NO_WORKER_ERROR = 'evaluating on the main thread: the worker failed';

/** Where a cell's stage of one kind runs, remembered across replans by `cellId:kind`. */
interface Cost {
  mode: 'main' | 'worker';
  /** The last run's time, wherever it ran. */
  ms: number;
  /** Worker runs in a row under `inlineMs / 4`. */
  fast: number;
}

/** A request out to the worker, or waiting for it to be ready. */
interface Outstanding {
  done: (outputs: StageOutputs) => void;
  quiet: boolean;
  view: ViewRanges;
}

/** A stage's answer that waits for `flush`. */
type Landed =
  | { kind: 'result'; generation: number; outputs: StageOutputs; record: StageRecord }
  | { kind: 'failed'; generation: number; message: string }
  /** To run on the main thread at the flush: the worker was given up while it was out. */
  | { kind: 'inline'; generation: number };

interface StageState {
  /** The last generation requested. */
  counter: number;
  /** The generation on screen: answers at or below it are stale. */
  applied: number;
  /** Requests not yet answered and flushed, by generation. */
  out: Map<number, Outstanding>;
  landed?: Landed;
  where: 'main' | 'worker';
}

/** Create the evaluation of one plot: it holds the worker and the costs across replans. */
export function createEvaluation(options: EvaluationOptions): Evaluation {
  const inlineMs = options.inlineMs ?? DEFAULT_INLINE_MS;
  const now = options.now ?? (() => performance.now());
  const costs = new Map<string, Cost>();
  let port: WorkerLike | undefined;
  let state: 'idle' | 'starting' | 'ready' | 'failed' | 'destroyed' = 'idle';
  let fallback: string | null = null;
  let current: Client | undefined;
  let plans = 0;

  /** Give the worker up for good: every request out runs on the main thread at the next flush. */
  const giveUp = (reason: string) => {
    if (state === 'failed' || state === 'destroyed') return;
    state = 'failed';
    fallback = reason;
    try {
      port?.terminate?.();
    } catch {
      // A port that cannot be terminated is left alone: nothing more is posted to it.
    }
    port = undefined;
    current?.reroute();
  };

  /** Start the worker if it is not; false when it cannot be used. */
  const ensureWorker = (): boolean => {
    if (state === 'ready' || state === 'starting') return true;
    if (state !== 'idle' || !options.worker) return false;
    try {
      port = options.worker();
    } catch {
      giveUp(NO_WORKER_START);
      return false;
    }
    state = 'starting';
    port.addEventListener('message', event => evaluation.deliver(event.data as FromWorker));
    port.addEventListener('error', () =>
      giveUp(state === 'starting' ? NO_WORKER_START : NO_WORKER_ERROR)
    );
    return true;
  };

  const post = (message: unknown) => port?.postMessage(message, []);

  const costOf = (key: string): Cost | undefined => costs.get(key);
  const ranInline = (key: string, ms: number) => {
    const cost = costs.get(key) ?? { mode: 'main', ms, fast: 0 };
    cost.ms = ms;
    cost.fast = 0;
    if (ms >= inlineMs) cost.mode = 'worker';
    costs.set(key, cost);
  };
  const ranInWorker = (key: string, ms: number) => {
    const cost = costs.get(key) ?? { mode: 'worker', ms, fast: 0 };
    cost.ms = ms;
    cost.fast = ms < inlineMs / FAST_DIVISOR ? cost.fast + 1 : 0;
    if (cost.fast >= FAST_RUNS) {
      cost.mode = 'main';
      cost.fast = 0;
    }
    costs.set(key, cost);
  };

  /** Whether a request with this key goes to the worker (D42 W2's placement). */
  const toWorker = (kind: Stage['kind'], key: string, pin: boolean): boolean => {
    if (pin || !options.worker || fallback !== null || state === 'destroyed') return false;
    if (!ELIGIBLE.has(kind)) return false;
    if (inlineMs <= 0) return true;
    const cost = costOf(key);
    return cost?.mode === 'worker';
  };

  class Client implements EvaluationClient {
    readonly plan = ++plans;
    detached = false;
    private planPosted = false;
    /** Requests held until the worker is ready. */
    private held: RunMessage[] = [];
    private readonly stages = new Map<StageId, StageState>();
    private readonly failed = new Map<StageId, string>();
    private readonly byId: Map<StageId, Stage>;
    private readonly order: Map<StageId, number>;

    constructor(
      private readonly compiled: CompiledPlan,
      private readonly evaluator: Evaluator
    ) {
      this.byId = new Map(evaluator.plan.stages.map(s => [s.id, s]));
      this.order = new Map(evaluator.plan.stages.map((s, i) => [s.id, i]));
    }

    private stateOf(stage: StageId): StageState {
      let s = this.stages.get(stage);
      if (!s) {
        s = { counter: 0, applied: 0, out: new Map(), where: 'main' };
        this.stages.set(stage, s);
      }
      return s;
    }

    private keyOf(stage: StageId): string {
      const s = this.byId.get(stage);
      return s && 'cellId' in s ? `${s.cellId}:${s.kind}` : `:${stage}`;
    }

    /** Run on the main thread now, timed; the result is on screen at once. */
    private runInline(stage: StageId, view: ViewRanges, generation: number): StageOutputs {
      const s = this.stateOf(stage);
      const t0 = now();
      const outputs = this.evaluator.run([stage], view);
      ranInline(this.keyOf(stage), now() - t0);
      this.apply(s, generation);
      s.where = 'main';
      this.failed.delete(stage);
      return outputs;
    }

    /** Mark `generation` on screen: older requests will never be handed over. */
    private apply(s: StageState, generation: number) {
      s.applied = generation;
      for (const g of s.out.keys()) if (g <= generation) s.out.delete(g);
      if (s.landed && s.landed.generation <= generation) s.landed = undefined;
    }

    request(
      stage: StageId,
      view: ViewRanges,
      done: (outputs: StageOutputs) => void,
      options: RequestOptions = {}
    ): void {
      if (this.detached) return;
      const kind = this.byId.get(stage)?.kind;
      if (kind === undefined) return;
      const s = this.stateOf(stage);
      const generation = ++s.counter;
      if (!toWorker(kind, this.keyOf(stage), options.pin === true) || !ensureWorker()) {
        done(this.runInline(stage, view, generation));
        return;
      }
      s.out.set(generation, { done, quiet: options.quiet === true, view });
      const message: RunMessage = {
        type: 'run',
        plan: this.plan,
        stage,
        generation,
        slots: this.evaluator.slots.slice(),
        view,
        record: this.evaluator.record(stage),
      };
      if (state === 'ready') this.send(message);
      else this.held.push(message);
    }

    private send(message: RunMessage) {
      if (!this.planPosted) {
        const { unsafeEval } = options;
        post({
          type: 'plan',
          plan: this.plan,
          compiled: this.compiled,
          ...(unsafeEval === false ? { unsafeEval } : {}),
        });
        this.planPosted = true;
      }
      post(message);
    }

    /** The worker is ready: send what was held. */
    release() {
      const held = this.held;
      this.held = [];
      for (const m of held) this.send(m);
    }

    /** The worker was given up: each stage's newest request runs on the main thread at the next flush. */
    reroute() {
      this.held = [];
      let any = false;
      for (const s of this.stages.values()) {
        const newest = Math.max(0, ...s.out.keys());
        if (newest > s.applied && (!s.landed || s.landed.generation < newest)) {
          s.landed = { kind: 'inline', generation: newest };
          any = true;
        }
      }
      if (any) options.onLanded?.();
    }

    receive(message: FromWorker) {
      if (message.type === 'ready') return;
      const s = this.stages.get(message.stage);
      if (!s) return;
      if (message.type === 'result') ranInWorker(this.keyOf(message.stage), message.ms);
      if (message.generation <= s.applied) return;
      if (s.landed && s.landed.generation >= message.generation) return;
      s.landed =
        message.type === 'result'
          ? {
              kind: 'result',
              generation: message.generation,
              outputs: message.outputs,
              record: message.record,
            }
          : { kind: 'failed', generation: message.generation, message: message.message };
      options.onLanded?.();
    }

    flush(): boolean {
      if (this.detached) return false;
      let ran = false;
      const ready = [...this.stages]
        .filter(([, s]) => s.landed !== undefined)
        .sort(([a], [b]) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0));
      for (const [stage, s] of ready) {
        if (this.detached) break;
        const landed = s.landed;
        if (!landed) continue;
        s.landed = undefined;
        if (landed.generation <= s.applied) continue;
        const request = s.out.get(landed.generation);
        if (landed.kind === 'inline') {
          if (!request) continue;
          const outputs = this.runInline(stage, request.view, landed.generation);
          request.done(outputs);
          ran = true;
          continue;
        }
        this.apply(s, landed.generation);
        if (landed.kind === 'failed') {
          this.failed.set(stage, landed.message);
          continue;
        }
        this.evaluator.adopt(stage, landed.record);
        s.where = 'worker';
        this.failed.delete(stage);
        if (request) {
          request.done(landed.outputs);
          ran = true;
        }
      }
      return ran;
    }

    onViewChange(view: ViewRanges): readonly StageId[] {
      return this.evaluator.onViewChange(view).filter(id => !this.pending(id));
    }

    onViewRest(view: ViewRanges): readonly StageId[] {
      return this.evaluator.onViewRest(view).filter(id => !this.pending(id));
    }

    pending(stage?: StageId): boolean {
      if (stage !== undefined) {
        const s = this.stages.get(stage);
        return s !== undefined && (s.out.size > 0 || s.landed !== undefined);
      }
      for (const s of this.stages.values()) if (s.out.size > 0 || s.landed) return true;
      return false;
    }

    waiting(): boolean {
      for (const s of this.stages.values()) {
        for (const o of s.out.values()) if (!o.quiet) return true;
      }
      return false;
    }

    where(stage: StageId): 'main' | 'worker' {
      return this.stages.get(stage)?.where ?? 'main';
    }

    failures(): readonly EvaluationFailure[] {
      return [...this.failed].map(([stage, message]) => ({ stage, message }));
    }
  }

  const evaluation: Evaluation = {
    attach(compiled, evaluator) {
      if (current) current.detached = true;
      current = new Client(compiled, evaluator);
      if (state === 'destroyed') current.detached = true;
      return current;
    },
    get fallback() {
      return fallback;
    },
    deliver(message) {
      if (state === 'destroyed' || state === 'failed') return;
      if (message.type === 'ready') {
        if (state !== 'starting') return;
        if (message.fingerprint !== registryFingerprint(options.registry, options.libraries)) {
          giveUp(NO_WORKER_DIFFERS);
          return;
        }
        state = 'ready';
        current?.release();
        return;
      }
      if (current && !current.detached && message.plan === current.plan) current.receive(message);
    },
    destroy() {
      if (state === 'destroyed') return;
      if (current) current.detached = true;
      current = undefined;
      try {
        port?.terminate?.();
      } catch {
        // Nothing more is posted to it either way.
      }
      port = undefined;
      state = 'destroyed';
    },
  };
  return evaluation;
}
