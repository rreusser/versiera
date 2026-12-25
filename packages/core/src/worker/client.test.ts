/**
 * Ticket 0851 (D42 W2, W3): the evaluation client. Where a run happens,
 * when its `done` runs, and what the evaluator holds afterwards. Two
 * workers: `serveEvaluation` on the other end of an in-process
 * `MessageChannel`, and a fake port whose answers the test delivers,
 * where their order and their `ms` matter. Every evaluation is destroyed
 * at the end of its test, which closes the channel.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { StageId } from '../analysis/plan.js';
import { createEvaluator, type Evaluator } from '../evaluator/evaluator.js';
import type { StageOutputs } from '../evaluator/outputs.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { loadContour } from '../evaluator/contour-load.js';
import { serveEvaluation } from './serve.js';
import { registryFingerprint } from './fingerprint.js';
import { createEvaluation, type EvaluationOptions, type WorkerLike } from './client.js';
import type { MessageEventLike, ResultMessage, RunMessage } from './protocol.js';

const ctx = { registry: composeRegistry([]) };
const FINGERPRINT = registryFingerprint(ctx.registry, []);

function compile(cells: readonly string[]): CompiledPlan {
  const compiled = compileProgram(
    { cells: cells.map((source, i) => ({ id: `c${i}`, source })), axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message ?? 'no plan');
  return compiled.value;
}

const CELLS = ['y = sin(x) + x^2 / 8', 'sin(x * y) = 0.5'];

/** An evaluator with its shared values computed, and its stages by cell. */
function evaluatorOf(compiled: CompiledPlan): Evaluator {
  const ev = createEvaluator(compiled, ctx);
  ev.run(
    ev.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id),
    { ranges: {} }
  );
  return ev;
}
const stageOf = (ev: Evaluator, cellId: string, kind: string): StageId =>
  ev.plan.cells[cellId].stages.find(id => ev.plan.stages.find(s => s.id === id)?.kind === kind)!;

function viewOf(ev: Evaluator, x: [number, number], y: [number, number]): ViewRanges {
  const [ax, ay] = ev.plan.axes;
  return { ranges: { [ax]: x, [ay]: y }, pixels: { [ax]: 800, [ay]: 600 } };
}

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
    if (x.length !== y.length) return `${path}.length: ${x.length} ≠ ${y.length}`;
    for (let i = 0; i < x.length; i++) {
      const d = difference(x[i], y[i], `${path}[${i}]`);
      if (d) return d;
    }
    return undefined;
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

/** A port whose listeners the test calls, and what was posted to it. */
function fakePort() {
  const posted: unknown[] = [];
  const listeners: Record<string, ((event: MessageEventLike) => void)[]> = {};
  let terminated = 0;
  const port: WorkerLike = {
    postMessage(message) {
      posted.push(message);
    },
    addEventListener(type: string, listener: (event: MessageEventLike) => void) {
      (listeners[type] ??= []).push(listener);
    },
    terminate() {
      terminated++;
    },
  };
  return {
    port,
    posted,
    runs: () => posted.filter((m): m is RunMessage => (m as RunMessage).type === 'run'),
    emit: (type: string, data?: unknown) => listeners[type]?.forEach(l => l({ type, data })),
    terminated: () => terminated,
  };
}

/** What the worker answers to `m`: the real evaluator's run, as `serveEvaluation` does it. */
function answerTo(compiled: CompiledPlan, m: RunMessage, ms: number): ResultMessage {
  const ev = createEvaluator(compiled, ctx);
  ev.load(m.slots);
  ev.adopt(m.stage, m.record);
  const outputs = ev.run([m.stage], m.view);
  const { plan, stage, generation } = m;
  return { type: 'result', plan, stage, generation, outputs, record: ev.record(stage), ms };
}

/** `serveEvaluation` on the other end of a channel, as a worker factory. */
function served() {
  let started = 0;
  let terminated = 0;
  const factory = (): WorkerLike => {
    started++;
    const { port1, port2 } = new MessageChannel();
    serveEvaluation({ port: port1 });
    port2.start();
    return {
      postMessage: (m, transfer) => port2.postMessage(m, transfer),
      addEventListener: (type: string, listener: (event: MessageEventLike) => void) =>
        port2.addEventListener(type, listener),
      terminate() {
        terminated++;
        port1.close();
        port2.close();
      },
    };
  };
  return { factory, started: () => started, terminated: () => terminated };
}

/** Wait until `pass()`, polling the event loop; fails after a few seconds. */
async function tick(pass: () => boolean, what = 'the channel'): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (pass()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error(`waited too long for ${what}`);
}

/** A clock that moves `step` milliseconds on every reading: an inline run measures `step`. */
function clock() {
  let t = 0;
  const c = { step: 0, now: () => (t += c.step) };
  return c;
}

function options(more: Partial<EvaluationOptions> = {}): EvaluationOptions {
  return { registry: ctx.registry, libraries: [], ...more };
}

test('0851: with no worker, done runs before request returns', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const evaluation = createEvaluation(options());
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  let got: StageOutputs | undefined;
  client.request(curve, view, out => (got = out));
  t.ok(got, 'done ran before request returned');
  t.equal(client.flush(), false, 'flush has nothing to hand over');
  const fresh = evaluatorOf(compiled);
  t.equal(difference(got, fresh.run([curve], view)), undefined, "the evaluator's outputs");
  t.equal(client.where(curve), 'main', 'on the main thread');
  t.equal(evaluation.fallback, null, 'no fallback: there is no worker to fall back from');
  evaluation.destroy();
  t.end();
});

test('0851: inlineMs 0 starts the worker; done waits for the flush after the answer', async t => {
  await loadContour();
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const worker = served();
  let landed = 0;
  const evaluation = createEvaluation(
    options({ worker: worker.factory, inlineMs: 0, onLanded: () => landed++ })
  );
  const client = evaluation.attach(compiled, ev);
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  for (const [name, stage] of [
    ['a curve', stageOf(ev, 'c0', 'cpu-sample-curve')],
    ['a contour', stageOf(ev, 'c1', 'cpu-contour')],
  ] as const) {
    const before = ev.record(stage);
    const slots = ev.slots.slice();
    let got: StageOutputs | undefined;
    client.request(stage, view, out => (got = out));
    t.equal(worker.started(), 1, `${name}: the worker was started once`);
    t.notOk(got, `${name}: done has not run`);
    t.ok(client.pending(stage) && client.waiting(), `${name}: pending and waiting`);
    const was = landed;
    await tick(() => landed > was);
    t.notOk(got, `${name}: landed, and done still waits for the flush`);
    t.equal(client.flush(), true, `${name}: the flush ran done`);
    const inline = createEvaluator(compiled, ctx);
    inline.load(slots);
    inline.adopt(stage, before);
    const outputs = inline.run([stage], view);
    t.equal(difference(got, outputs), undefined, `${name}: outputs equal an inline run's`);
    t.equal(
      difference(ev.record(stage), inline.record(stage)),
      undefined,
      `${name}: and the evaluator adopted the same record`
    );
    t.equal(client.where(stage), 'worker', `${name}: ran in the worker`);
    t.notOk(client.pending(), `${name}: nothing pending after the flush`);
  }
  evaluation.destroy();
  t.equal(worker.terminated(), 1, 'destroy terminated the worker');
  t.end();
});

test('0851: placement by cost, remembered across plans; pin runs inline', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const fake = fakePort();
  const time = clock();
  const evaluation = createEvaluation(options({ worker: () => fake.port, now: time.now }));
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  const noop = () => {};

  time.step = 10;
  client.request(curve, view, noop);
  t.equal(client.where(curve), 'main', 'a stage never seen runs inline (10 ms)');
  t.equal(fake.posted.length, 0, 'nothing posted');
  client.request(curve, view, noop);
  t.equal(fake.runs().length, 0, 'held until the worker is ready');
  fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
  t.deepEqual(
    fake.posted.map(m => (m as { type: string }).type),
    ['plan', 'run'],
    'then the plan, then the run'
  );
  t.ok(client.pending(curve), 'the next run went to the worker');

  let pinned = false;
  client.request(curve, view, () => (pinned = true), { pin: true });
  t.ok(pinned, 'pin: inline whatever the cost');

  // Three worker runs under inlineMs / 4 bring it back.
  for (let k = 0; k < 3; k++) {
    client.request(curve, view, noop);
    const m = fake.runs().at(-1)!;
    evaluation.deliver(answerTo(compiled, m, 0.5));
    client.flush();
    t.equal(client.where(curve), 'worker', `worker run ${k + 1} at 0.5 ms`);
  }
  const before = fake.runs().length;
  time.step = 0;
  client.request(curve, view, noop);
  t.equal(fake.runs().length, before, 'after three fast worker runs: inline again');
  t.equal(client.where(curve), 'main', 'on the main thread');

  // The cost of a cell and kind survives a new plan.
  time.step = 10;
  client.request(curve, view, noop, { pin: true });
  const ev2 = evaluatorOf(compiled);
  const client2 = evaluation.attach(compiled, ev2);
  client2.request(stageOf(ev2, 'c0', 'cpu-sample-curve'), view, noop);
  const last = fake.runs().at(-1)!;
  t.equal(last.plan, 2, "a new plan's first run of a costly cell goes to the worker");
  t.ok(
    fake.posted.some(
      m =>
        (m as { type: string; plan: number }).type === 'plan' && (m as { plan: number }).plan === 2
    ),
    'after its plan message'
  );
  evaluation.destroy();
  t.equal(fake.terminated(), 1, 'terminated once');
  t.end();
});

test('0851: three requests before any answer; answers for 1 then 3', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const fake = fakePort();
  const evaluation = createEvaluation(options({ worker: () => fake.port, inlineMs: 0 }));
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const views = [-1, 0, 1].map(d => viewOf(ev, [-4 + d, 4 + d], [-3, 3]));
  const ran: number[] = [];
  views.forEach((v, k) => client.request(curve, v, () => ran.push(k + 1)));
  fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
  const [m1, , m3] = fake.runs();
  t.deepEqual(
    fake.runs().map(m => m.generation),
    [1, 2, 3],
    'three requests posted, generations 1 to 3'
  );
  evaluation.deliver(answerTo(compiled, m1, 1));
  t.equal(client.flush(), true, 'the first flush hands over 1');
  t.deepEqual(ran, [1], 'done 1');
  t.ok(client.pending(curve), 'while 2 and 3 are still out');
  evaluation.deliver(answerTo(compiled, m3, 1));
  client.flush();
  t.deepEqual(ran, [1, 3], 'done 3 at the second flush; done 2 never');
  t.notOk(client.pending(curve), 'nothing out: 2 was dropped with 3');
  evaluation.deliver(answerTo(compiled, fake.runs()[1], 1));
  t.equal(client.flush(), false, 'an answer for 2 after 3 is stale');
  t.deepEqual(ran, [1, 3], 'and runs nothing');

  // A newer answer replaces an older one that is not flushed yet.
  views.forEach((v, k) => client.request(curve, v, () => ran.push(k + 4)));
  const [a, , c] = fake.runs().slice(-3);
  evaluation.deliver(answerTo(compiled, c, 1));
  evaluation.deliver(answerTo(compiled, a, 1));
  client.flush();
  t.deepEqual(ran, [1, 3, 6], 'answers for 6 then 4 before a flush: only 6');
  evaluation.destroy();
  t.end();
});

test('0851: a done that requests again completes its chain; waiting until its last done', async t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const worker = served();
  let landed = 0;
  const evaluation = createEvaluation(
    options({ worker: worker.factory, inlineMs: 0, onLanded: () => landed++ })
  );
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const steps: number[] = [];
  const step = (k: number) => () => {
    steps.push(k);
    if (k < 3) client.request(curve, viewOf(ev, [-4 * k, 4 * k], [-3, 3]), step(k + 1));
  };
  client.request(curve, viewOf(ev, [-4, 4], [-3, 3]), step(1));
  const states: boolean[] = [];
  while (steps.length < 3) {
    states.push(client.waiting());
    const was = landed;
    await tick(() => landed > was);
    client.flush();
  }
  t.deepEqual(steps, [1, 2, 3], 'the chain completed, each step after the last');
  t.ok(states.every(Boolean), 'waiting before each of its flushes');
  t.notOk(client.waiting(), 'not after its last done');

  // A chain whose second step runs inline completes inside the flush that runs the first.
  const done: string[] = [];
  client.request(curve, viewOf(ev, [-4, 4], [-3, 3]), () => {
    done.push('first');
    client.request(curve, viewOf(ev, [-4, 4], [-3, 3]), () => done.push('second'), { pin: true });
  });
  const was = landed;
  await tick(() => landed > was);
  client.flush();
  t.deepEqual(done, ['first', 'second'], 'both in one flush');
  evaluation.destroy();
  t.end();
});

test('0851: onViewChange leaves out a stage with a request in the worker', async t => {
  await loadContour();
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const worker = served();
  let landed = 0;
  const evaluation = createEvaluation(
    options({ worker: worker.factory, inlineMs: 0, onLanded: () => landed++ })
  );
  const client = evaluation.attach(compiled, ev);
  const contour = stageOf(ev, 'c1', 'cpu-contour');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  t.ok(ev.onViewChange(view).includes(contour), 'the evaluator: never contoured, so stale');
  client.request(contour, view, () => {});
  t.notOk(client.onViewChange(view).includes(contour), 'the client: left out while out');
  t.notOk(client.onViewRest(view).includes(contour), 'and from onViewRest');
  await tick(() => landed > 0);
  t.notOk(client.onViewChange(view).includes(contour), 'landed, not flushed: still left out');
  client.flush();
  t.notOk(client.onViewChange(view).includes(contour), 'flushed: the adopted window holds');
  const far = viewOf(ev, [40, 48], [-3, 3]);
  t.ok(client.onViewChange(far).includes(contour), 'a view outside it: stale again');
  evaluation.destroy();
  t.end();
});

test('0851: a quiet request does not make waiting() true', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const fake = fakePort();
  const evaluation = createEvaluation(options({ worker: () => fake.port, inlineMs: 0 }));
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  client.request(curve, view, () => {}, { quiet: true });
  t.ok(client.pending(), 'pending');
  t.notOk(client.waiting(), 'but not waiting');
  client.request(curve, view, () => {});
  t.ok(client.waiting(), 'another request: waiting');
  fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
  evaluation.deliver(answerTo(compiled, fake.runs().at(-1)!, 1));
  t.ok(client.waiting(), 'answered: waiting until flushed');
  client.flush();
  t.notOk(client.waiting(), 'flushed');
  evaluation.destroy();
  t.end();
});

test('0851: the fallback — a different fingerprint, a port error, a factory that throws', t => {
  const compiled = compile(CELLS);
  for (const how of ['fingerprint', 'error', 'throws'] as const) {
    const ev = evaluatorOf(compiled);
    const fake = fakePort();
    let landed = 0;
    const evaluation = createEvaluation(
      options({
        worker: () => {
          if (how === 'throws') throw new Error('no workers here');
          return fake.port;
        },
        inlineMs: 0,
        onLanded: () => landed++,
      })
    );
    const client = evaluation.attach(compiled, ev);
    const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
    const view = viewOf(ev, [-4, 4], [-3, 3]);
    let first: StageOutputs | undefined;
    client.request(curve, view, out => (first = out));
    if (how === 'fingerprint') fake.emit('message', { type: 'ready', fingerprint: 'another' });
    if (how === 'error') fake.emit('error');
    t.ok(
      evaluation.fallback?.startsWith('evaluating on the main thread'),
      `${how}: ${evaluation.fallback}`
    );
    if (how === 'throws') {
      t.ok(first, `${how}: the request ran inline at once`);
    } else {
      t.notOk(first, `${how}: the waiting request has not run in the event`);
      t.equal(landed, 1, `${how}: it landed`);
      t.equal(client.flush(), true, `${how}: and completes inline at the next flush`);
      t.ok(first, `${how}: done ran`);
      t.equal(fake.terminated(), 1, `${how}: the worker was terminated`);
    }
    t.equal(client.where(curve), 'main', `${how}: on the main thread`);
    let later = false;
    client.request(curve, view, () => (later = true));
    t.ok(later, `${how}: a later request is inline`);
    const posted = fake.posted.length;
    fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
    client.request(curve, view, () => {});
    t.equal(fake.posted.length, posted, `${how}: the worker is never tried again`);
    evaluation.destroy();
  }
  t.end();
});

test('0851: an old plan calls nothing after attach; nothing after destroy', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const fake = fakePort();
  let landed = 0;
  const evaluation = createEvaluation(
    options({ worker: () => fake.port, inlineMs: 0, onLanded: () => landed++ })
  );
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  let old = false;
  client.request(curve, view, () => (old = true));
  fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
  const stale = fake.runs()[0];
  const ev2 = evaluatorOf(compiled);
  const client2 = evaluation.attach(compiled, ev2);
  evaluation.deliver(answerTo(compiled, stale, 1));
  t.equal(landed, 0, "the old plan's answer does not land");
  t.equal(client.flush(), false, 'the old client flushes nothing');
  t.equal(client2.flush(), false, 'nor the new one');
  t.notOk(old, "the old plan's done never ran");

  let late = false;
  client2.request(stageOf(ev2, 'c0', 'cpu-sample-curve'), view, () => (late = true));
  const m = fake.runs().at(-1)!;
  t.equal(m.plan, 2, 'the new plan is posted');
  evaluation.destroy();
  evaluation.deliver(answerTo(compiled, m, 1));
  t.equal(landed, 0, 'after destroy: no landing');
  t.equal(client2.flush(), false, 'no flush');
  t.notOk(late, 'no done');
  evaluation.destroy();
  t.equal(fake.terminated(), 1, 'terminate was called once');
  t.end();
});

test('0851: a failed answer calls no done and is reported until a run succeeds', t => {
  const compiled = compile(CELLS);
  const ev = evaluatorOf(compiled);
  const fake = fakePort();
  const evaluation = createEvaluation(options({ worker: () => fake.port, inlineMs: 0 }));
  const client = evaluation.attach(compiled, ev);
  const curve = stageOf(ev, 'c0', 'cpu-sample-curve');
  const view = viewOf(ev, [-4, 4], [-3, 3]);
  let ran = 0;
  client.request(curve, view, () => ran++);
  fake.emit('message', { type: 'ready', fingerprint: FINGERPRINT });
  const m = fake.runs()[0];
  evaluation.deliver({
    type: 'failed',
    plan: m.plan,
    stage: m.stage,
    generation: m.generation,
    message: 'no members',
  });
  t.equal(client.flush(), false, 'the flush runs no done');
  t.equal(ran, 0, 'done never ran');
  t.deepEqual(client.failures(), [{ stage: curve, message: 'no members' }], 'reported');
  t.notOk(client.waiting(), 'not waiting on it any more');
  client.request(curve, view, () => ran++);
  evaluation.deliver(answerTo(compiled, fake.runs().at(-1)!, 1));
  client.flush();
  t.equal(ran, 1, 'the next request answers');
  t.deepEqual(client.failures(), [], 'and the failure is cleared');
  evaluation.destroy();
  t.end();
});
