/**
 * Ticket 0850 (D42 W2): `serveEvaluation` over an in-process
 * `MessageChannel`, its two ports as the two ends. A result equals what
 * an evaluator on this side gives with the same slots and record; a burst
 * collapses to its last request; a new plan drops the old one's requests.
 * Every port is closed at the end of each test, or the process stays up.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { StageId } from '../analysis/plan.js';
import { createEvaluator, type Evaluator } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { loadContour } from '../evaluator/contour-load.js';
import { serveEvaluation } from './serve.js';
import { registryFingerprint } from './fingerprint.js';
import { transferables } from './transfer.js';
import type { FromWorker, PortLike, ResultMessage, RunMessage, ToWorker } from './protocol.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: readonly string[]): CompiledPlan {
  const compiled = compileProgram(
    {
      cells: cells.map((source, i) => ({ id: `c${i}`, source })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message ?? 'no plan');
  return compiled.value;
}

const CELLS = [
  'y = sin(x) + x^2 / 8',
  'sin(x * y) = 0.5',
  '{ (cos(3 * t), sin(2 * t)) : 0 <= t <= 2 * pi }',
  '{ (x, y) : -1 <= x <= 1, x^2 <= y <= 1 }',
];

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
    if (a.constructor !== b.constructor) return `${path}: another kind of array`;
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

/** A served channel: what the main thread posts, and the answers as they come. */
function channel(libraries: readonly MultiTargetLibrary[] = []) {
  const { port1, port2 } = new MessageChannel();
  serveEvaluation({ port: port1, libraries });
  const answers: FromWorker[] = [];
  const waiting: (() => void)[] = [];
  const main: PortLike = port2;
  main.addEventListener('message', event => {
    answers.push(event.data as FromWorker);
    for (const w of waiting.splice(0)) w();
  });
  port2.start();
  /** The first answer from `from` on that passes `pass`, waiting for it. */
  const next = async (pass: (m: FromWorker) => boolean, from = 0): Promise<FromWorker> => {
    for (;;) {
      const found = answers.slice(from).find(pass);
      if (found) return found;
      await new Promise<void>(resolve => waiting.push(resolve));
    }
  };
  /** Wait until nothing more arrives for a while. */
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  const send = (m: ToWorker) => port2.postMessage(m);
  const close = () => {
    port1.close();
    port2.close();
  };
  return { answers, next, settle, send, close };
}

/** The main thread's side of one plan: its evaluator, with the shared values computed. */
function mainSide(compiled: CompiledPlan) {
  const ev = createEvaluator(compiled, ctx);
  ev.run(
    ev.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id),
    { ranges: {} }
  );
  const stageOf = (cellId: string) =>
    ev.plan.cells[cellId].stages.find(
      id => !ev.plan.stages.find(s => s.id === id)?.kind.startsWith('gpu')
    )!;
  return { ev, stageOf };
}

const run = (
  plan: number,
  stage: StageId,
  generation: number,
  ev: Evaluator,
  view: ViewRanges
): RunMessage => ({
  type: 'run',
  plan,
  stage,
  generation,
  slots: ev.slots.slice(),
  view,
  record: ev.record(stage),
});

const isResult = (m: FromWorker): m is ResultMessage => m.type === 'result';

test('0850: ready carries the registry fingerprint', async t => {
  const c = channel();
  const ready = await c.next(m => m.type === 'ready');
  t.deepEqual(ready, { type: 'ready', fingerprint: registryFingerprint(ctx.registry, []) });
  const library: MultiTargetLibrary = { name: 'more', priority: 100, operations: [] };
  t.notEqual(
    registryFingerprint(composeRegistry([library]), [library]),
    registryFingerprint(ctx.registry, []),
    'another library: another fingerprint'
  );
  t.equal(
    registryFingerprint(composeRegistry([]), []),
    registryFingerprint(ctx.registry, []),
    'two registries of the same libraries: the same'
  );
  c.close();
  t.end();
});

test('0850: a run answers what an evaluator here gives with the same slots and record', async t => {
  await loadContour();
  const compiled = compile(CELLS);
  const main = mainSide(compiled);
  const c = channel();
  c.send({ type: 'plan', plan: 1, compiled });
  const views = [viewOf(main.ev, [-4, 4], [-3, 3]), viewOf(main.ev, [1.5, 9.5], [-3, 3])];
  let generation = 0;
  for (const [k, name] of ['a curve', 'a contour', 'a sweep', 'a region'].entries()) {
    const stage = main.stageOf(`c${k}`);
    let failures = 0;
    for (const view of views) {
      const request = run(1, stage, ++generation, main.ev, view);
      const from = c.answers.length;
      c.send(request);
      const answer = await c.next(m => m.type !== 'ready', from);
      if (!isResult(answer)) {
        t.fail(`${name}: ${JSON.stringify(answer)}`);
        failures++;
        continue;
      }
      // What the main thread would have run inline, on an evaluator of its own.
      const inline = createEvaluator(compiled, ctx);
      inline.load(request.slots);
      inline.adopt(stage, main.ev.record(stage));
      const outputs = inline.run([stage], view);
      const d =
        difference(answer.outputs, outputs, 'outputs') ??
        difference(answer.record, inline.record(stage), 'record');
      if (d) {
        t.fail(`${name}: ${d}`);
        failures++;
      }
      t.equal(answer.generation, generation, `${name}: the request's generation`);
      t.ok(answer.ms >= 0, `${name}: its time`);
      // The main thread adopts the record that came back, as a client will.
      main.ev.adopt(stage, answer.record);
    }
    if (failures === 0) t.pass(`${name}: outputs and records equal an inline run's, two views`);
  }
  c.close();
  t.end();
});

test('0850: five runs of one stage in one turn answer once, with the last', async t => {
  const compiled = compile(CELLS);
  const main = mainSide(compiled);
  const c = channel();
  await c.next(m => m.type === 'ready');
  c.send({ type: 'plan', plan: 1, compiled });
  const curve = main.stageOf('c0');
  const contour = main.stageOf('c1');
  const view = viewOf(main.ev, [-4, 4], [-3, 3]);
  for (let g = 1; g <= 5; g++) c.send(run(1, curve, g, main.ev, view));
  await c.next(m => isResult(m) && m.generation === 5);
  await c.settle();
  t.deepEqual(
    c.answers.filter(isResult).map(m => m.generation),
    [5],
    'one result, of the last generation'
  );

  const from = c.answers.length;
  c.send(run(1, curve, 6, main.ev, view));
  c.send(run(1, contour, 7, main.ev, view));
  await c.next(m => isResult(m) && m.generation === 6, from);
  await c.next(m => isResult(m) && m.generation === 7, from);
  t.deepEqual(
    c.answers
      .slice(from)
      .filter(isResult)
      .map(m => m.stage)
      .sort(),
    [curve, contour].sort(),
    'two stages in one turn: both answer'
  );
  c.close();
  t.end();
});

test('0850: a plan between two runs drops the first; a throw answers failed', async t => {
  const compiled = compile(CELLS);
  const main = mainSide(compiled);
  const c = channel();
  await c.next(m => m.type === 'ready');
  const curve = main.stageOf('c0');
  const view = viewOf(main.ev, [-4, 4], [-3, 3]);
  c.send({ type: 'plan', plan: 1, compiled });
  c.send(run(1, curve, 1, main.ev, view));
  c.send({ type: 'plan', plan: 2, compiled });
  c.send(run(2, curve, 2, main.ev, view));
  await c.next(m => isResult(m) && m.generation === 2);
  await c.settle();
  t.deepEqual(
    c.answers.filter(m => m.type !== 'ready').map(m => [m.type, 'plan' in m ? m.plan : 0]),
    [['result', 2]],
    'only the new plan answers'
  );

  let from = c.answers.length;
  c.send({ ...run(2, curve, 3, main.ev, view), slots: new Float64Array(main.ev.slots.length + 1) });
  const thrown = await c.next(m => m.type === 'failed', from);
  t.equal(thrown.type, 'failed', 'slots of another length: failed');
  t.ok(thrown.type === 'failed' && /slot values/.test(thrown.message), 'with the error');
  t.ok(thrown.type === 'failed' && thrown.generation === 3, "and the request's generation");

  from = c.answers.length;
  c.send(run(9, curve, 4, main.ev, view));
  const unknown = await c.next(m => m.type === 'failed', from);
  t.ok(unknown.type === 'failed' && /no plan 9/.test(unknown.message), 'a plan never sent');

  from = c.answers.length;
  c.send({ type: 'plan', plan: 3, compiled });
  c.send(run(2, curve, 5, main.ev, view));
  c.send(run(3, curve, 6, main.ev, view));
  await c.next(m => isResult(m) && m.generation === 6, from);
  await c.settle();
  t.deepEqual(
    c.answers.slice(from).map(m => m.type),
    ['result'],
    'a request of an older plan, after a new one, gets no answer'
  );
  c.close();
  t.end();
});

test('0850: transferables detach the outputs in the sender, and skip a view into a shared buffer', t => {
  const compiled = compile(CELLS);
  const main = mainSide(compiled);
  const view = viewOf(main.ev, [-4, 4], [-3, 3]);
  const out = main.ev.run(main.ev.all(), view);
  const curve = out.curves[main.stageOf('c0')];
  const region = out.sets[main.stageOf('c3')];
  const list = transferables(out);
  t.ok(list.includes(curve.xs.buffer as ArrayBuffer), "a curve's xs");
  t.ok(list.includes(region.mesh!.triangles.buffer as ArrayBuffer), "a region's triangles");
  t.equal(new Set(list).size, list.length, 'each buffer once');

  const { port1, port2 } = new MessageChannel();
  const n = curve.xs.length;
  t.ok(n > 0, 'the curve has samples');
  (port1 as PortLike).postMessage(out, list);
  t.equal(curve.xs.byteLength, 0, 'detached in the sender after the post');
  t.equal(region.mesh!.triangles.length, 0, 'every listed buffer');

  const shared = new Float64Array(8);
  const part = {
    ...out,
    curves: { s: { ...curve, xs: shared.subarray(2, 4), ys: new Float64Array(2) } },
  };
  const partList = transferables(part as typeof out);
  t.notOk(partList.includes(shared.buffer), 'a view into part of a buffer is left out');
  port1.close();
  port2.close();
  t.end();
});
