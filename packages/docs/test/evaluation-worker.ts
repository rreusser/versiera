/**
 * The worker module for `worker-equivalence.test.ts`: a docs plot's
 * evaluation worker on Node's `worker_threads`, with the libraries the
 * docs compose. `workerData.libraries === false` starts it with none, to
 * check that the test notices a worker whose registry is not the page's.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { serveEvaluation } from '@versiera/core/worker';
import { createExtendedLibrary } from '@versiera/mathlib-extended';

const libraries =
  (workerData as { libraries?: boolean } | undefined)?.libraries === false
    ? []
    : [createExtendedLibrary()];
if (parentPort) serveEvaluation({ port: parentPort, libraries });
