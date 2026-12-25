/**
 * A stage gives the same output in a worker as on the main thread (D42
 * W2, W5), for the definitions people open. One Node `worker_threads`
 * worker serves evaluation with the docs libraries
 * (`evaluation-worker.ts`). For each plan, and each `cpu-sample-curve`,
 * `cpu-contour` and `cpu-sample-sweep` stage, the same request runs
 * inline on a fresh evaluator and through the worker, at the
 * definition's view and again panned by 0.6 of its width with the first
 * step's record. Outputs and records must be equal number for number
 * (`Object.is`, so `NaN` and `-0` count), typed arrays element by
 * element, except the work counters a sweep that reused its base may
 * count differently.
 *
 * Fresh evaluators on both sides: a kernel keeps the orbits and
 * trajectories it computed, and a kept orbit costs no steps the second
 * time, so an over-budget verdict can differ between a warm evaluator
 * and a cold one. That is not a difference of place.
 *
 * Entries: every guide figure and fixture, and every gallery example.
 */
import test from 'tape';
import { Worker } from 'node:worker_threads';
import { compileProgram, composeRegistry, createMath, type CompiledPlan } from '@versiera/core';
import {
  createEvaluator,
  loadContour,
  type Evaluator,
  type ViewRanges,
} from '@versiera/core/evaluator';
import {
  registryFingerprint,
  type FromWorker,
  type RunMessage,
  type ToWorker,
} from '@versiera/core/worker';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { corpusFiles, type CorpusFile } from './corpus-files.js';
import { programInputOf } from './corpus-program.js';

const libraries = [createExtendedLibrary()];
const ctx = { registry: composeRegistry(libraries) };
const math = createMath({ libraries });
const KINDS = ['cpu-sample-curve', 'cpu-contour', 'cpu-sample-sweep'] as const;
type Kind = (typeof KINDS)[number];
const PIXELS = { x: 701, y: 526 };
/** How long the worker may take to start or to answer one run. */
const PATIENCE_MS = 120_000;

/** The first place `a` and `b` differ: numbers by `Object.is`, typed arrays element by element. */
function difference(a: unknown, b: unknown, path = ''): string | undefined {
  if (typeof a === 'number' || typeof b === 'number') {
    return Object.is(a, b) ? undefined : `${path}: ${String(a)} ≠ ${String(b)}`;
  }
  if (a === b) return undefined;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return `${path}: ${String(a)} ≠ ${String(b)}`;
  }
  if (ArrayBuffer.isView(a) || Array.isArray(a)) {
    const x = a as unknown as ArrayLike<unknown>;
    const y = b as unknown as ArrayLike<unknown>;
    if (a.constructor !== b.constructor) return `${path}: another kind of array`;
    if (x.length !== y.length) return `${path}.length: ${x.length} ≠ ${y.length}`;
    for (let i = 0; i < x.length; i++) {
      const d = difference(x[i], y[i], `${path}[${i}]`);
      if (d) return d;
    }
    return undefined;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map && b instanceof Map)) return `${path}: a Map and not`;
    return difference(Object.fromEntries(a), Object.fromEntries(b), path);
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = difference(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
      `${path}.${k}`
    );
    if (d) return d;
  }
  return undefined;
}

/**
 * A worker that runs a TypeScript module, as this file runs under tsx:
 * tsx's loader does not reach a worker started with the parent's
 * `execArgv`, so a bootstrap registers it in the worker first.
 */
function typeScriptWorker(module: URL, workerData: unknown): Worker {
  const api = import.meta.resolve('tsx/esm/api');
  const source = [
    `import { register } from ${JSON.stringify(api)};`,
    'register();',
    `await import(${JSON.stringify(module.href)});`,
  ].join('\n');
  return new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`), {
    workerData,
  });
}

/** The main thread's end of one worker: send, and wait for an answer. */
function connect(withLibraries: boolean) {
  const worker = typeScriptWorker(new URL('./evaluation-worker.ts', import.meta.url), {
    libraries: withLibraries,
  });
  const answers: FromWorker[] = [];
  const waiting: (() => void)[] = [];
  let error: Error | undefined;
  worker.on('message', (m: FromWorker) => {
    answers.push(m);
    for (const w of waiting.splice(0)) w();
  });
  worker.on('error', e => {
    error = e;
    for (const w of waiting.splice(0)) w();
  });
  const next = async (pass: (m: FromWorker) => boolean): Promise<FromWorker> => {
    const deadline = Date.now() + PATIENCE_MS;
    for (;;) {
      if (error) throw error;
      const i = answers.findIndex(pass);
      if (i >= 0) return answers.splice(i, 1)[0];
      if (Date.now() > deadline) throw new Error('the worker did not answer');
      await new Promise<void>(resolve => {
        waiting.push(resolve);
        setTimeout(resolve, 1000);
      });
    }
  };
  const send = (m: ToWorker) => worker.postMessage(m);
  return { next, send, end: () => worker.terminate() };
}
type Connection = ReturnType<typeof connect>;

/** A number from a view range's end: a number, or a closed expression such as `"-pi"`. */
const end = (v: number | string) => (typeof v === 'number' ? v : (math.compile(v)({}) as number));

/** The definition's view, `[-5, 5]` across when it gives none, and y in the plot's shape. */
function viewOf(entry: CorpusFile, ev: Evaluator): ViewRanges {
  const view = parsePlotSpec(entry.load().definition).view;
  const x = view?.['x-range']?.map(end) ?? [-5, 5];
  const half = ((x[1] - x[0]) * PIXELS.y) / PIXELS.x / 2;
  const y = view?.['y-range']?.map(end) ?? [-half, half];
  const [X, Y] = ev.plan.axes;
  return {
    ranges: { [X]: [x[0], x[1]], [Y]: [y[0], y[1]] },
    pixels: { [X]: PIXELS.x, [Y]: PIXELS.y },
  };
}

function pan(view: ViewRanges, ev: Evaluator): ViewRanges {
  const X = ev.plan.axes[0];
  const [a, b] = view.ranges[X];
  const by = 0.6 * (b - a);
  return { ...view, ranges: { ...view.ranges, [X]: [a + by, b + by] } };
}

function planOf(entry: CorpusFile): CompiledPlan | undefined {
  try {
    return compileProgram(programInputOf(entry.load()), ctx).value;
  } catch {
    return undefined;
  }
}

/** One stage both ways, two steps. A difference, a failure, or undefined when equal. */
async function compare(
  c: Connection,
  compiled: CompiledPlan,
  plan: number,
  stage: string,
  first: ViewRanges,
  ids: { generation: number }
): Promise<string | undefined> {
  const shared = createEvaluator(compiled, ctx);
  shared.run(
    shared.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id),
    { ranges: {} }
  );
  const slots = shared.slots.slice();
  const inline = createEvaluator(compiled, ctx);
  inline.load(slots);
  let record = shared.record(stage);
  for (const [step, view] of [first, pan(first, shared)].entries()) {
    const request: RunMessage = {
      type: 'run',
      plan,
      stage,
      generation: ++ids.generation,
      slots,
      view,
      record,
    };
    c.send(request);
    inline.adopt(stage, record);
    const outputs = inline.run([stage], view);
    const answer = await c.next(m => m.type !== 'ready' && m.generation === request.generation);
    const where = step === 0 ? 'the view' : 'the pan';
    if (answer.type !== 'result') return `${where}: ${JSON.stringify(answer)}`;
    const d =
      difference(answer.outputs, outputs, 'outputs') ??
      difference(answer.record, inline.record(stage), 'record');
    if (d) return `${where}: ${d}`;
    record = answer.record;
  }
  return undefined;
}

/** Plan each entry, then compare each eligible stage. Counts by kind, and the differences. */
async function sweep(c: Connection, entries: readonly CorpusFile[], stopAtFirst = false) {
  const counts: Record<Kind, number> = {
    'cpu-sample-curve': 0,
    'cpu-contour': 0,
    'cpu-sample-sweep': 0,
  };
  const differences: string[] = [];
  const ids = { generation: 0 };
  let plan = 0;
  let planned = 0;
  for (const entry of entries) {
    const compiled = planOf(entry);
    if (!compiled) continue;
    planned++;
    const stages = compiled.plan.stages.filter(s => (KINDS as readonly string[]).includes(s.kind));
    if (stages.length === 0) continue;
    c.send({ type: 'plan', plan: ++plan, compiled });
    const view = viewOf(entry, createEvaluator(compiled, ctx));
    for (const s of stages) {
      const d = await compare(c, compiled, plan, s.id, view, ids);
      counts[s.kind as Kind]++;
      if (d) {
        differences.push(`${entry.label} ${s.id} (${s.kind}): ${d}`);
        if (stopAtFirst) return { counts, differences, planned };
      }
    }
  }
  return { counts, differences, planned };
}

test('0855: every corpus stage gives the same output in a worker as inline', async t => {
  const started = performance.now();
  await loadContour();
  const c = connect(true);
  try {
    const ready = await c.next(m => m.type === 'ready');
    t.deepEqual(
      ready,
      { type: 'ready', fingerprint: registryFingerprint(ctx.registry, libraries) },
      'the worker composes the docs registry'
    );
    const entries = corpusFiles();
    const { counts, differences, planned } = await sweep(c, entries);
    t.deepEqual(differences, [], 'no stage differs');
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    t.ok(
      total > 0,
      `${planned} of ${entries.length} entries planned; compared ${total} stages: ` +
        KINDS.map(k => `${counts[k]} ${k}`).join(', ')
    );
    t.comment(`${((performance.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await c.end();
  }
  t.end();
});
