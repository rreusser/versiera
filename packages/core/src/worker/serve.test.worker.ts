/**
 * A worker module for `thread.test.ts` (ticket 0850): what a host's
 * evaluation worker is, on Node's `worker_threads`.
 */
import { parentPort } from 'node:worker_threads';
import { serveEvaluation } from './serve.js';

if (parentPort) serveEvaluation({ port: parentPort });
