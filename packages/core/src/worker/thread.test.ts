/**
 * Ticket 0850 (D42 W2): a real worker. A `worker_threads` worker whose
 * module calls `serveEvaluation` contours `tan(x * y) = 1` zoomed out, and
 * the answer equals the same run on this thread. The worker is ended in
 * every path: the unit runner has no timeout per file, and an open port
 * keeps the process up.
 */
import test from 'tape';
import { Worker } from 'node:worker_threads';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { loadContour } from '../evaluator/contour-load.js';
import { registryFingerprint } from './fingerprint.js';
import type { FromWorker, ToWorker } from './protocol.js';

const ctx = { registry: composeRegistry([]) };

/**
 * A worker that runs a TypeScript module, as this file runs under tsx:
 * tsx's loader does not reach a worker started with the parent's
 * `execArgv`, so a bootstrap registers it in the worker, then imports the
 * module.
 */
function typeScriptWorker(module: URL): Worker {
  const api = import.meta.resolve('tsx/esm/api');
  const source = [
    `import { register } from ${JSON.stringify(api)};`,
    'register();',
    `await import(${JSON.stringify(module.href)});`,
  ].join('\n');
  return new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`));
}
/** How long the worker may take to start and answer, at most. */
const PATIENCE_MS = 60_000;

test('0850: a worker_threads worker contours tan(x y) = 1 as this thread does', async t => {
  await loadContour();
  const compiled = compileProgram(
    { cells: [{ id: 'c', source: 'tan(x * y) = 1' }], axes: ['x', 'y'], complex: 'z' },
    ctx
  ).value!;
  const ev = createEvaluator(compiled, ctx);
  const stage = ev.plan.cells.c.stages.find(
    id => ev.plan.stages.find(s => s.id === id)?.kind === 'cpu-contour'
  )!;
  const [X, Y] = ev.plan.axes;
  const view: ViewRanges = {
    ranges: { [X]: [-15, 16], [Y]: [-11, 12] },
    pixels: { [X]: 701, [Y]: 526 },
  };

  const worker = typeScriptWorker(new URL('./serve.test.worker.ts', import.meta.url));
  try {
    const answers: FromWorker[] = [];
    const arrived = (pass: (m: FromWorker) => boolean) =>
      new Promise<FromWorker>((resolve, reject) => {
        const found = answers.find(pass);
        if (found) return resolve(found);
        const timer = setTimeout(() => reject(new Error('the worker did not answer')), PATIENCE_MS);
        const listen = (m: FromWorker) => {
          answers.push(m);
          if (!pass(m)) return;
          clearTimeout(timer);
          worker.off('message', listen);
          resolve(m);
        };
        worker.on('message', listen);
        worker.once('error', e => {
          clearTimeout(timer);
          reject(e);
        });
      });
    const send = (m: ToWorker) => worker.postMessage(m);

    const ready = await arrived(m => m.type === 'ready');
    t.deepEqual(
      ready,
      { type: 'ready', fingerprint: registryFingerprint(ctx.registry, []) },
      'ready, with the same fingerprint as this thread'
    );
    send({ type: 'plan', plan: 1, compiled });
    send({
      type: 'run',
      plan: 1,
      stage,
      generation: 1,
      slots: ev.slots.slice(),
      view,
      record: ev.record(stage),
    });
    const answer = await arrived(m => m.type !== 'ready');
    if (answer.type !== 'result') return t.fail(JSON.stringify(answer));
    const inline = ev.run([stage], view).contours[stage];
    const theirs = answer.outputs.contours[stage];
    t.ok(inline.xs.length > 1000, `the contour has ${inline.xs.length} points`);
    const same = (a: Float64Array, b: Float64Array) =>
      a.length === b.length && a.every((v, k) => Object.is(v, b[k]));
    t.ok(same(theirs.xs, inline.xs) && same(theirs.ys, inline.ys), 'the same points, bit for bit');
    t.deepEqual(theirs.breakBefore, inline.breakBefore, 'the same breaks');
    t.deepEqual(answer.record, ev.record(stage), 'the same record after');
  } finally {
    await worker.terminate();
  }
  t.end();
});
