/**
 * `@versiera/core/worker` (D42 W2, W4; ticket 0850): evaluation in a
 * worker. The messages, `serveEvaluation` for the worker's module,
 * `createEvaluation` for the main thread (ticket 0851), and what both
 * sides share. Nothing in the math core imports it.
 */
export type {
  ToWorker,
  FromWorker,
  PlanMessage,
  RunMessage,
  ReadyMessage,
  ResultMessage,
  FailedMessage,
  PortLike,
  MessageEventLike,
} from './protocol.js';
export { serveEvaluation, type ServeOptions } from './serve.js';
export {
  createEvaluation,
  type Evaluation,
  type EvaluationClient,
  type EvaluationFailure,
  type EvaluationOptions,
  type RequestOptions,
  type WorkerLike,
} from './client.js';
export { registryFingerprint } from './fingerprint.js';
export { transferables } from './transfer.js';
