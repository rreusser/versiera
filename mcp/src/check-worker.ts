/** `check` in a thread of its own, which `checker.ts` can stop. */
import { parentPort } from 'node:worker_threads';
import { check } from './check.ts';

parentPort!.on('message', definition => {
  try {
    parentPort!.postMessage({ diagnostics: check(definition) });
  } catch (e) {
    parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
});
