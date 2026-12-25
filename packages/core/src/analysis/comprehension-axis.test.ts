/**
 * Ticket 1399 (D53 §3, as amended 2026-12-14): a comprehension, or a
 * `sum`/`prod` index, may bind or define a name that is an axis of the
 * view. Inside it the name is the comprehension's own, as a function's
 * parameter is; outside it the name is still the axis. Hiding an axis
 * gets no diagnostic.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from './analyze.js';
import type { Diagnostic } from './input.js';
import type { Plan, Stage } from './plan.js';
import { slotLayout } from './slot-layout.js';
import { codegenPlan } from '../compiler/stage-codegen.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { compileProgram } from '../compiler/program.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import { kernelBindings } from '../evaluator/kernels.js';

const ctx = { registry: composeRegistry([]) };

function run(cells: Record<string, string>) {
  return analyzeAndPlan(
    {
      cells: Object.entries(cells).map(([id, source]) => ({ id, source })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
}

/** Every diagnostic but the drawable phase's `info` saying what is drawn. */
const problems = (ds: readonly Diagnostic[]) =>
  ds.filter(d => d.severity !== 'info' || d.phase === 'resolve');

function sweepOf(plan: Plan, cellId: string): Extract<Stage, { kind: 'cpu-sample-sweep' }> {
  const s = plan.stages.find(x => x.kind === 'cpu-sample-sweep' && x.cellId === cellId);
  if (s?.kind !== 'cpu-sample-sweep') throw new Error(`no sweep stage for ${cellId}`);
  return s;
}

/** The JS kernel `(x, u) => y` of a cell drawn as an explicit curve on the CPU. */
function curveOf(compiled: CompiledPlan, cellId: string): (x: number, u: Float64Array) => number {
  const code = compiled.code[compiled.plan.cells[cellId].stages[0]];
  if (code.kind !== 'js') throw new Error(`${cellId} is not a CPU stage`);
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return new Function(...names, `return ${code.source};`)(...names.map(n => bindings[n]));
}

test('1399: the three programs of the ruling have no diagnostics', t => {
  for (const source of [
    '{ (x, x**2) : -1 <= x <= 1 }',
    '{ (t, y) : 0 <= t <= 1, y := t**2 }',
    'sum(x**2, x in 1..3)',
    '{ x : -3 < x < 3 }',
  ]) {
    const r = run({ c: source });
    t.deepEqual(problems(r.diagnostics), [], `${source}: no error, warning or resolve info`);
  }
  t.end();
});

test('1399: a curve whose parameter is x is the curve whose parameter is t', t => {
  const r = run({ a: '{ (x, x**2) : -1 <= x <= 1 }', b: '{ (t, t**2) : -1 <= t <= 1 }' });
  const { plan, program } = r.value;
  for (const id of ['a', 'b']) {
    const d = plan.cells[id].drawing;
    t.equal(d.drawable.kind, 'parametric-curve', `${id}: a curve given by a parameter`);
    t.equal(d.typeText, 'a curve', `${id}: described as a curve`);
  }
  const sa = sweepOf(plan, 'a');
  const sb = sweepOf(plan, 'b');
  t.deepEqual(sa.triggers, [], 'the x curve never re-samples on the view: it reads no axis');
  t.deepEqual(
    sa.parameters.map(p => ({ ...p, symbol: '' })),
    sb.parameters.map(p => ({ ...p, symbol: '' })),
    'the same parameter range'
  );
  t.equal(sa.parameters[0].symbol, 'bound:a/x', 'x is the set’s own parameter');
  const samples = Object.values(plan.nodes).flatMap(n =>
    n.rate.kind === 'sample' ? n.rate.axes.map(String) : []
  );
  t.ok(samples.includes('bound:a/x'), 'its nodes sample over its own x');
  t.notOk(samples.includes('axis:x'), 'no node reads the axis x');

  const compiled = codegenPlan(plan, program, ctx);
  t.deepEqual(compiled.diagnostics, [], 'codegen');
  const generated = instantiateKernels(compiled.value, ctx.registry);
  t.deepEqual(generated.diagnostics, [], 'the kernels instantiate');
  const reference = referenceKernels(plan, program, ctx);
  const u = new Float64Array(slotLayout(plan).length);
  for (const kernels of [generated.kernels, reference]) {
    const ka = kernels[sa.id];
    const kb = kernels[sb.id];
    if (ka?.kind !== 'sweep' || kb?.kind !== 'sweep') return t.fail('sweep kernels');
    for (const p of [-1, -0.3, 0.5, 1]) {
      const oa = new Float64Array(2);
      const ob = new Float64Array(2);
      ka.run(new Float64Array([p]), u, oa);
      kb.run(new Float64Array([p]), u, ob);
      t.deepEqual([...oa], [...ob], `at ${p}: the same point`);
      t.deepEqual([...oa], [p, p ** 2], `at ${p}: (p, p²)`);
    }
  }
  t.end();
});

test('1399: a local y defined by a clause draws (t, t²)', t => {
  const r = run({ c: '{ (t, y) : 0 <= t <= 1, y := t**2 }' });
  const { plan, program } = r.value;
  t.equal(plan.cells.c.drawing.drawable.kind, 'parametric-curve', 'a curve');
  const s = sweepOf(plan, 'c');
  t.deepEqual(s.triggers, [], 'it reads no axis');
  const k = referenceKernels(plan, program, ctx)[s.id];
  if (k?.kind !== 'sweep') return t.fail('a sweep kernel');
  const out = new Float64Array(2);
  k.run(new Float64Array([0.5]), new Float64Array(slotLayout(plan).length), out);
  t.deepEqual([...out], [0.5, 0.25], '(0.5, 0.25)');
  t.end();
});

test('1399: a sum indexed by x, and one beside the axis x in the same cell', t => {
  const r = compileProgram(
    {
      cells: [
        { id: 'c', source: 'c := sum(x**2, x in 1..3)' },
        { id: 'y', source: 'y = sum(x**k, k in 0..3) + sum(x, x in 1..2)' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(problems(r.diagnostics), [], 'no diagnostics');
  const plan = r.value.plan;
  const cNode = Object.values(plan.nodes).find(n => n.text === 'sum(x ** 2, x in 1..3)');
  t.ok(cNode === undefined || cNode.op !== 'axis', 'the sum is not read from the view');
  const drawn = plan.cells.y;
  t.equal(drawn.drawing.drawable.kind, 'explicit-curve', 'y = … is a curve in x');
  const stage = plan.stages.find(s => s.id === drawn.stages[0]);
  t.deepEqual(
    stage && 'triggers' in stage ? stage.triggers : null,
    [{ kind: 'view', axes: ['axis:x'] }],
    'the cell reads the axis x outside the sum'
  );
  const f = curveOf(r.value, 'y');
  const u = new Float64Array(slotLayout(plan).length);
  for (const x of [-2, -0.5, 0, 1.5]) {
    t.ok(Math.abs(f(x, u) - (1 + x + x ** 2 + x ** 3 + 3)) < 1e-12, `at x = ${x}`);
  }
  t.end();
});

test('1399: sum(x**2, x in 1..3) is 14', t => {
  const r = compileProgram(
    {
      cells: [{ id: 'y', source: 'y = x + sum(x**2, x in 1..3)' }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(problems(r.diagnostics), [], 'no diagnostics');
  const f = curveOf(r.value, 'y');
  const u = new Float64Array(slotLayout(r.value.plan).length);
  for (const x of [-1, 0, 2]) t.equal(f(x, u), x + 14, `at x = ${x}: x + 14`);
  t.end();
});

test('1399: nested bindings of both axes are nine points', t => {
  const r = run({ c: '{ (x, y) : x in 0..2, y in 0..2 }' });
  t.deepEqual(problems(r.diagnostics), [], 'no diagnostics');
  const d = r.value.plan.cells.c.drawing;
  t.equal(d.drawable.kind, 'point-set', 'a point set');
  t.equal(d.typeText, 'a set of 9 points', 'nine points');
  t.deepEqual(sweepOf(r.value.plan, 'c').triggers, [], 'it reads no axis');
  t.end();
});

test('1399: a single comparison tests the axis; a chained one binds a local', t => {
  const cond = run({ c: '{ (k, 0) : k in 1..3, x > 0 }' });
  const err = cond.diagnostics.find(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(err?.code, 'not-supported', '`x > 0` reads the axis: the limit it reports today');
  t.match(err?.message ?? '', /give `x` a range/, 'its message');

  const bound = run({ c: '{ (k, x) : k in 1..3, 0 < x < 1 }' });
  t.deepEqual(problems(bound.diagnostics), [], '`0 < x < 1` binds a local x');
  const d = bound.value.plan.cells.c.drawing;
  t.equal(d.drawable.kind, 'parametric-curve', 'curves');
  t.equal(d.typeText, 'a set of 3 curves', 'three of them');
  if (d.drawable.kind === 'parametric-curve') t.equal(d.drawable.along, 'bound:c/x', 'along x');
  t.end();
});

test('1399: what stays an error', t => {
  const errorsOf = (source: string) =>
    run({ c: source })
      .diagnostics.filter(d => d.severity === 'error')
      .map(d => d.code);
  t.deepEqual(errorsOf('y := sin(x)'), ['axis-defined'], 'a cell still cannot define an axis');
  t.deepEqual(errorsOf('{ x : x in 1..3, x in 4..5 }'), ['name-twice'], 'binding x twice');
  t.deepEqual(
    errorsOf('{ (x, y) : 0 <= x <= 1, y := x, y := 2*x }'),
    ['name-twice'],
    'defining y twice'
  );
  t.deepEqual(
    errorsOf('y = sum(sum(x, x in 1..2), x in 1..3)'),
    ['name-twice'],
    'a sum index that repeats an enclosing one'
  );
  t.deepEqual(
    run({ c: '{ i : 0 < i < 1 }' })
      .diagnostics.filter(d => d.severity === 'error')
      .map(d => d.code),
    ['i-taken'],
    '`i` cannot be bound'
  );
  t.end();
});
