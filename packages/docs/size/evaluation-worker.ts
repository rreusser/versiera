/**
 * The plot's default evaluation worker (D42 W4, ticket 0856), measured by
 * `scripts/size-check.mjs` as a page loads it: a file of its own, fetched
 * when a costly stage first runs. The same module as
 * `@versiera/plot`'s `dist/evaluation-worker.js`, with the core libraries.
 */
import { serveEvaluation } from '@versiera/core/worker';

serveEvaluation({});
