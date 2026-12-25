/**
 * The messages between the main thread and an evaluation worker (D42 W2,
 * ticket 0850). Every message is plain data that `structuredClone`
 * copies; a result's typed arrays are transferred (`transferables`).
 */
import type { StageId } from '../analysis/plan.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { StageOutputs, StageRecord } from '../evaluator/outputs.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';

/** A new plan: it replaces the worker's evaluator. */
export interface PlanMessage {
  type: 'plan';
  /** Counts up on the main thread, one per evaluator made. */
  plan: number;
  compiled: CompiledPlan;
  /** `false`: the worker makes no code from text either (`CodeOptions`, ticket 0857). */
  unsafeEval?: boolean;
}

/** Run one stage of a plan, as an evaluator with these slots and this record would. */
export interface RunMessage {
  type: 'run';
  plan: number;
  stage: StageId;
  /** Counts up per request on the main thread: an answer carries its request's. */
  generation: number;
  /** Every slot value, after the main thread ran `cpu-uniforms`. Copied, never transferred. */
  slots: Float64Array;
  view: ViewRanges;
  /** The stage's record before the run (`Evaluator.record`). */
  record: StageRecord;
}

/** Main thread → worker. */
export type ToWorker = PlanMessage | RunMessage;

/** The worker has composed its registry and can run stages. */
export interface ReadyMessage {
  type: 'ready';
  /** `registryFingerprint` of its registry: the main thread compares it with its own. */
  fingerprint: string;
}

/** A run's answer. */
export interface ResultMessage {
  type: 'result';
  plan: number;
  stage: StageId;
  generation: number;
  /** `run([stage], view)`, as the evaluator returned it. */
  outputs: StageOutputs;
  /** The stage's record after the run. */
  record: StageRecord;
  /** The run's time in the worker, by the worker's clock. */
  ms: number;
}

/** A run that threw, or could not run: no outputs. */
export interface FailedMessage {
  type: 'failed';
  plan: number;
  stage: StageId;
  generation: number;
  message: string;
}

/** Worker → main thread. */
export type FromWorker = ReadyMessage | ResultMessage | FailedMessage;

/**
 * One end of a message channel: a DOM `Worker` or `MessagePort`, a
 * worker's global scope, or Node's `MessagePort` and `parentPort`. The
 * one port type in the public surface, so that no `.d.ts` names the DOM's
 * types or Node's.
 */
export interface PortLike {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

/**
 * What a port's message listener receives: a `MessageEvent`, whose `data`
 * is the message. Written so that a listener of this type is also a DOM
 * `EventListener` (an `Event` has a `type` and may lack `data`), which is
 * what Node's `MessagePort` and the DOM's overloads take.
 */
export interface MessageEventLike {
  readonly type?: string;
  readonly data?: unknown;
}
