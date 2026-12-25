/**
 * Runs `check` in a worker (ticket 2876). Compiling is synchronous and a
 * definition can make it arbitrarily long, so it must be possible to stop
 * it without stopping the server.
 */
import { Worker } from 'node:worker_threads';
import type { Diagnostic } from '../../packages/plot/dist/main.js';
import { serial } from './queue.ts';

type Reply = { diagnostics: Diagnostic[] } | { error: string };

export function createChecker(
  script: URL,
  timeoutMs = 15_000
): (definition: unknown) => Promise<Diagnostic[]> {
  const queue = serial();
  let worker: Worker | undefined;
  const run = (definition: unknown) =>
    new Promise<Diagnostic[]>((resolve, reject) => {
      const w = (worker ??= new Worker(script));
      // Waiting for work does not keep the server alive.
      w.unref();
      const done = () => {
        clearTimeout(timer);
        w.off('message', onReply);
        w.off('error', stop);
      };
      const stop = (error: Error) => {
        done();
        worker = undefined;
        void w.terminate();
        reject(error);
      };
      const onReply = (reply: Reply) => {
        done();
        if ('error' in reply) reject(new Error(reply.error));
        else resolve(reply.diagnostics);
      };
      const timer = setTimeout(
        () => stop(new Error(`the plot did not compile in ${timeoutMs / 1000} s: make it smaller`)),
        timeoutMs
      );
      w.on('message', onReply);
      w.on('error', stop);
      w.postMessage(definition);
    });
  return definition => queue(() => run(definition));
}
