/**
 * Ticket 0296: points, point sets and parametric curves
 * (D52 §3, D53, D54 §1), headless: resolve, elaborate, type, rate, drawable,
 * stage and the sweep kernel.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic, DiagnosticCode } from './input.js';
import type { Plan, Stage } from './plan.js';
import { stagesTriggeredBy } from './plan.js';
import { slotLayout } from './slot-layout.js';
import type { SymbolId } from './symbols.js';
import { codegenPlan } from '../compiler/stage-codegen.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import type { SweepKernel } from '../evaluator/kernels.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

function run(cells: CellInput[] | Record<string, string>, complex: string | null = 'z') {
  const ctx = context();
  const list = Array.isArray(cells)
    ? cells
    : Object.entries(cells).map(([id, source]) => ({ id, source }));
  const r = analyzeAndPlan({ cells: list, axes: ['x', 'y'], complex }, ctx);
  return { ...r, ctx };
}

const sym = (s: string) => s as SymbolId;

/** Ticket 0296's example cells. */
const EXAMPLE: CellInput[] = [
  { id: 'r', source: 'r := 1.5', slider: { min: 0.5, max: 3 } },
  { id: 'circle', source: '{ (r * cos(t), r * sin(t)) : 0 <= t <= 2*pi }' },
  { id: 'liss', source: '{ (cos(3*t), sin(2*t)) : 0 <= t <= 2*pi }' },
  { id: 'a', source: 'a := 1', slider: { min: -3, max: 3 } },
  { id: 'tracer', source: '(a, sin(a))' },
  { id: 'curve', source: 'y = sin(x)' },
  { id: 'roots', source: '{ exp(2*pi*i*k/7) : k in 0..6..1 }' },
  { id: 'data', source: '[(0, 1), (1, 3), (2, 2), (3, 5)]' },
  { id: 'joined', source: 'line((0, 1), (1, 3), (2, 2), (3, 5))' },
  { id: 'lattice', source: '{ (m, n) : m in 1..10..1, n in 1..10..1 }' },
  { id: 'polar', source: '{ exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }' },
];

function sweepOf(plan: Plan, cellId: string): Extract<Stage, { kind: 'cpu-sample-sweep' }> {
  const s = plan.stages.find(x => x.kind === 'cpu-sample-sweep' && x.cellId === cellId);
  if (s?.kind !== 'cpu-sample-sweep') throw new Error(`no sweep stage for ${cellId}`);
  return s;
}

test('0296: the eleven example cells plan to their kinds', t => {
  const r = run(EXAMPLE);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  t.deepEqual(errors, [], 'no errors');
  const kinds = Object.fromEntries(
    Object.values(r.value.plan.cells).map(c => [
      c.cellId,
      [c.drawing.drawable.kind, c.drawing.displayType],
    ])
  );
  t.deepEqual(kinds, {
    r: ['none', null],
    circle: ['parametric-curve', 'line'],
    liss: ['parametric-curve', 'line'],
    a: ['none', null],
    tracer: ['point', 'point'],
    curve: ['explicit-curve', 'line'],
    roots: ['point-set', 'points'],
    data: ['point-set', 'points'],
    joined: ['line', 'line'],
    lattice: ['point-set', 'points'],
    polar: ['parametric-curve', 'line'],
  });
  const reason = (id: string) => r.value.plan.cells[id].drawing.drawable.reason;
  t.equal(reason('circle'), 'a curve over 0 <= t <= 2 * pi; it follows r');
  t.equal(reason('tracer'), 'a point (a pair of real values that follow a)');
  t.equal(reason('data'), 'a list of 4 points');
  t.equal(reason('joined'), 'a line with 4 points');
  t.equal(reason('roots'), 'a set of 7 points, one per k in 0..6..1');
  t.equal(reason('polar'), 'a set of 11 curves over -pi <= v <= pi, one per u in -1..1..0.2');
  t.end();
});

test('0296: a set parameter is a `bound` symbol, real and per-sample', t => {
  const r = run(EXAMPLE);
  const { program } = r.value;
  const t_ = program.symbols.get(sym('bound:circle/t'));
  t.equal(t_.kind, 'bound', 'bound:circle/t');
  t.equal(t_.kind === 'bound' && t_.continuous, true, 'continuous');
  const k = program.symbols.get(sym('bound:roots/k'));
  t.equal(k.kind === 'bound' && k.continuous, false, 'stepped');

  const circle = program.cells.get('circle');
  if (circle?.form !== 'points') return t.fail('circle is a points statement');
  const [x] = circle.elements[0];
  t.equal(x.ann.type, 'real', 'a coordinate is real');
  t.deepEqual(
    x.ann.rate,
    { kind: 'sample', axes: ['bound:circle/t'], reads: ['def:r'] },
    'sample([bound:circle/t]), reading r'
  );
  const polar = program.cells.get('polar');
  if (polar?.form !== 'points') return t.fail('polar is a points statement');
  t.deepEqual(
    polar.elements[0][0].ann.rate,
    { kind: 'sample', axes: ['bound:polar/u', 'bound:polar/v'], reads: [] },
    'a family samples over both names'
  );
  t.equal(polar.elements[0][0].ann.type, 'complex', 'a complex element (D52 §3)');
  t.end();
});

test('1356: a set over two intervals is a filled region', t => {
  const r = run({ disc: '{ (u, v) : 0 <= u <= 1, 0 <= v <= 1 }' });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no error or warning (the limit of ticket 1355 is gone)'
  );
  const d = r.value.plan.cells.disc.drawing;
  t.equal(d.drawable.kind, 'parametric-region', 'a region');
  t.equal(d.displayType, 'region', 'drawn as a region');
  t.equal(
    d.drawable.kind !== 'none' ? d.drawable.reason : '',
    'a region, the image of 0 <= u <= 1 and 0 <= v <= 1'
  );
  t.deepEqual(
    sweepOf(r.value.plan, 'disc').output,
    { kind: 'region', along: ['bound:disc/u', 'bound:disc/v'] },
    'one sweep over the parameter rectangle'
  );
  t.end();
});

test('0296, 1355: polar is a family of circles in v, eleven values of u', t => {
  const r = run(EXAMPLE);
  const { plan, program } = r.value;
  const s = sweepOf(plan, 'polar');
  t.deepEqual(s.output, { kind: 'curves', along: 'bound:polar/v' }, 'curves in v');
  t.equal(s.parameters[0].count, 11, 'u in -1..1..0.2: eleven values');
  t.deepEqual(s.triggers, [], 'a constant set never re-samples');

  const compiled = codegenPlan(plan, program, r.ctx);
  t.deepEqual(compiled.diagnostics, [], 'codegen');
  const generated = instantiateKernels(compiled.value, r.ctx.registry);
  t.deepEqual(generated.diagnostics, [], 'the kernel instantiates');
  const reference = referenceKernels(plan, program, r.ctx);
  const u = new Float64Array(slotLayout(plan).length);
  for (const kernels of [generated.kernels, reference]) {
    const k = kernels[s.id];
    if (k?.kind !== 'sweep') return t.fail('a sweep kernel');
    const at = (uu: number, vv: number) => {
      const out = new Float64Array(2);
      (k.run as SweepKernel)(new Float64Array([uu, vv]), u, out);
      return out;
    };
    // Constant u: a circle of radius e^u.
    for (const v of [-3, -1, 0.5, 2]) {
      const [px, py] = at(0.5, v);
      t.ok(Math.abs(Math.hypot(px, py) - Math.exp(0.5)) < 1e-12, `u = 0.5, v = ${v}: |w| = e^u`);
    }
    // Constant v: a ray at angle v.
    for (const uu of [-1, 0, 0.7]) {
      const [px, py] = at(uu, 1.2);
      t.ok(Math.abs(Math.atan2(py, px) - 1.2) < 1e-12, `v = 1.2, u = ${uu}: arg w = v`);
    }
  }
  t.end();
});

test('0296: a stepped u makes a family of five circles and no rays', t => {
  const r = run({ fam: '{ exp(u + v*i) : u in -1..1..0.5, -pi <= v <= pi }' });
  const d = r.value.plan.cells.fam.drawing.drawable;
  t.equal(d.kind, 'parametric-curve', 'a parametric curve');
  if (d.kind === 'parametric-curve') t.equal(d.along, 'bound:fam/v', 'curves in v');
  const s = sweepOf(r.value.plan, 'fam');
  t.deepEqual(s.output, { kind: 'curves', along: 'bound:fam/v' }, 'curves, not a grid');
  t.equal(s.parameters[0].count, 5, 'five values of u');
  t.equal(s.parameters[0].continuous, false, 'u is stepped');
  t.equal(s.parameters[1].continuous, true, 'v is continuous');
  t.end();
});

test('0296: lattice is a point set of 100 points', t => {
  const r = run(EXAMPLE);
  const s = sweepOf(r.value.plan, 'lattice');
  t.deepEqual(s.output, { kind: 'points' }, 'one point per value');
  const total = s.parameters.reduce((n, p) => n * (p.count ?? NaN), 1);
  t.equal(total, 100, '10 × 10');
  t.end();
});

test("0296: circle's sweep re-samples on r and never on the view", t => {
  const r = run(EXAMPLE);
  const { plan } = r.value;
  const s = sweepOf(plan, 'circle');
  t.deepEqual(s.triggers, [{ kind: 'uniform', symbols: ['def:r'] }], 'uniform def:r only');
  t.ok(stagesTriggeredBy(plan, { kind: 'uniform', symbol: sym('def:r') }).includes(s.id), 'r');
  t.notOk(
    stagesTriggeredBy(plan, { kind: 'view', axes: [sym('axis:x'), sym('axis:y')] }).includes(s.id),
    'not the view'
  );
  t.deepEqual(plan.cells.circle.stages, [s.id], "the cell's stage");
  t.equal(s.parameters[0].end.kind, 'constant', '2*pi folds');

  // A range that reads a slider is a slot, and the slider re-samples it.
  const moved = run([
    { id: 'n', source: 'n := 2', slider: { min: 1, max: 5 } },
    { id: 'c', source: '{ (cos(t), sin(t)) : 0 <= t <= n*pi }' },
  ]);
  const m = sweepOf(moved.value.plan, 'c');
  t.equal(m.parameters[0].end.kind, 'slot', 'n*pi is a slot');
  t.deepEqual(m.triggers, [{ kind: 'uniform', symbols: ['def:n'] }], 'triggered by n');
  t.end();
});

/** A point cell's `cpu-points` stage (ticket 0077). */
function pointsOf(plan: Plan, cellId: string): Extract<Stage, { kind: 'cpu-points' }> {
  const s = plan.stages.find(x => x.kind === 'cpu-points' && x.cellId === cellId);
  if (s?.kind !== 'cpu-points') throw new Error(`no points stage for ${cellId}`);
  return s;
}

test("0296, 0077: tracer's coordinates are uniform slots reading def:a", t => {
  const r = run(EXAMPLE);
  const { plan } = r.value;
  const tracer = pointsOf(plan, 'tracer');
  const [p] = tracer.points;
  if (!('x' in p)) return t.fail('a pair');
  t.deepEqual(p.x, { kind: 'slot', slot: 'u_a' }, 'x is the slider a');
  if (p.y.kind !== 'slot') return t.fail('y is a slot');
  const slot = plan.slots.find(s => s.id === (p.y as { slot: string }).slot);
  t.equal(slot?.source.kind, 'derived', 'sin(a) is a derived slot');
  const uniforms = plan.stages.find(s => s.kind === 'cpu-uniforms');
  t.deepEqual(uniforms?.triggers, [{ kind: 'uniform', symbols: ['def:a'] }], 'moves with a');
  t.deepEqual(
    plan.cells.tracer.stages,
    [uniforms?.id, tracer.id],
    'the cell lists the uniform stage, then its points stage'
  );
  t.deepEqual(tracer.triggers, [{ kind: 'uniform', symbols: ['def:a'] }], 'a moves the point');
  t.deepEqual(tracer.reads, ['u_a', p.y.slot].sort(), 'it reads u_a and the derived slot');
  t.deepEqual(pointsOf(plan, 'data').triggers, [], 'constant points: no trigger');
  t.deepEqual(
    pointsOf(plan, 'data').points.map(q => ('x' in q ? [q.x, q.y] : [])),
    [
      [0, 1],
      [1, 3],
      [2, 2],
      [3, 5],
    ].map(([x, y]) => [
      { kind: 'constant', value: x },
      { kind: 'constant', value: y },
    ]),
    "data's points are constants"
  );
  t.end();
});

test('0296: a sweep kernel matches the reference interpreter', t => {
  const r = run(EXAMPLE);
  const { plan, program } = r.value;
  const compiled = codegenPlan(plan, program, r.ctx);
  const generated = instantiateKernels(compiled.value, r.ctx.registry);
  t.deepEqual(generated.diagnostics, [], 'every kernel instantiates');
  const reference = referenceKernels(plan, program, r.ctx);
  const { offsets, length: size } = slotLayout(plan);
  const u = new Float64Array(size);
  u[offsets.u_r] = 2;
  for (const id of ['circle', 'liss', 'roots', 'lattice']) {
    const s = sweepOf(plan, id);
    const g = generated.kernels[s.id];
    const ref = reference[s.id];
    if (g?.kind !== 'sweep' || ref?.kind !== 'sweep') {
      t.fail(`${id}: sweep kernels`);
      continue;
    }
    for (const b of [0.3, 1.7, 4]) {
      const args = new Float64Array(s.parameters.map(() => b));
      const a = new Float64Array(2);
      const c = new Float64Array(2);
      g.run(args, u, a);
      ref.run(args, u, c);
      t.ok(
        Math.abs(a[0] - c[0]) < 1e-12 && Math.abs(a[1] - c[1]) < 1e-12,
        `${id} at ${b}: ${a[0]}, ${a[1]}`
      );
    }
  }
  const circle = generated.kernels[sweepOf(plan, 'circle').id];
  if (circle?.kind === 'sweep') {
    const out = new Float64Array(2);
    circle.run(new Float64Array([Math.PI / 2]), u, out);
    t.ok(Math.abs(out[0]) < 1e-12 && Math.abs(out[1] - 2) < 1e-12, 'r = 2 at t = π/2 is (0, 2)');
  }
  t.end();
});

test('1337: `{ e }` is a set of one and `{}` the empty set; they draw as finite sets do', t => {
  const r = run({ one: '{ (0, 1) }', empty: '{}', n1: '{ 1 }', n2: '{ 1, 2 }' });
  const errors = (id: string) =>
    r.diagnostics.filter(d => d.cellId === id && d.severity === 'error');
  const kind = (id: string) => r.value.plan.cells[id]?.drawing.drawable.kind;
  t.deepEqual(errors('one'), [], '{ (0, 1) }: no error');
  t.equal(kind('one'), 'point-set', '{ (0, 1) } draws one point');
  // D54 §1 (ticket 1342): the empty set is a value with no drawing.
  t.equal(kind('empty'), 'none', '{} is the empty set, with nothing to draw');
  t.deepEqual(errors('empty'), [], '{}: no error');
  // A set of real numbers has no drawing (D54 §1, ticket 1342).
  t.deepEqual(errors('n1'), [], '{ 1 }: no error');
  t.deepEqual(errors('n2'), [], '{ 1, 2 }: no error');
  t.equal(kind('n1'), kind('n2'), '{ 1 } draws what { 1, 2 } draws');
  t.end();
});

test('0296: July cases stay errors', t => {
  const r = run({ lone: 'x := cos(t)', typo: '{ (cos(t), sin(tt)) : 0 <= t <= 1 }' });
  const errors = (id: string) =>
    r.diagnostics.filter(d => d.cellId === id && d.severity === 'error');
  t.ok(errors('lone').length > 0, 'x := cos(t)');
  t.match(
    errors('typo')[0]?.message ?? '',
    /`tt` is not defined/,
    'a typo is not a second parameter'
  );
  t.end();
});

/** One error case: the source, the phase, the code and the text its range covers. */
const ERRORS: {
  label: string;
  source: string;
  phase: Diagnostic['phase'];
  /** `not-supported` for a limit of the implementation (D55 §2, ticket 1336). */
  code: DiagnosticCode;
  covers: string;
  /** The view's complex variable, `z` unless given. */
  complex?: string | null;
}[] = [
  {
    label: 'a point inside an expression',
    source: '(1, 2) + 1',
    phase: 'type',
    code: 'tuple-arithmetic',
    covers: '(1, 2) + 1',
  },
  {
    label: 'a point as an argument, with no complex plane',
    source: 'sin((1, 2))',
    phase: 'type',
    code: 'number-needed',
    covers: '(1, 2)',
    complex: null,
  },
  {
    // Read once per member (D53 §7, ticket 1345): the member is a point.
    label: 'a set inside an expression',
    source: '1 + { (0, 1), }',
    phase: 'type',
    code: 'tuple-arithmetic',
    covers: '1 + { (0, 1), }',
  },
  {
    label: 'a set of curves over an interval (two intervals, ticket 1356)',
    source: '{ { (t, s) : 0 <= s <= 1 } : 0 <= t <= 1 }',
    phase: 'type',
    code: 'not-supported',
    covers: '{ { (t, s) : 0 <= s <= 1 } : 0 <= t <= 1 }',
  },
  {
    // A range may read another binding (D53 §3, ticket 1378); a stepped
    // one that reads an interval is a limit.
    label: 'a stepped range that reads an interval',
    source: '{ (t, k) : 0 <= t <= 1, k in 0..floor(3*t) }',
    phase: 'type',
    code: 'not-supported',
    covers: '0..floor(3*t)',
  },
  {
    label: 'three parameters with a continuous one',
    source: '{ (t, s + r) : 0 <= t <= 1, 0 <= s <= 1, r in 0..1..0.5 }',
    phase: 'type',
    code: 'not-supported',
    covers: '{ (t, s + r) : 0 <= t <= 1, 0 <= s <= 1, r in 0..1..0.5 }',
  },
  {
    label: 'a point on an axis',
    source: '(x, sin(x))',
    phase: 'resolve',
    code: 'not-supported',
    covers: 'x',
  },
  {
    label: "a finite set's element on an axis",
    source: '{ (0, 1), (y, 2) }',
    phase: 'resolve',
    code: 'not-supported',
    covers: 'y',
  },
  {
    label: "a set-builder's element on an axis",
    source: '{ (t, x) : 0 <= t <= 1 }',
    phase: 'resolve',
    code: 'not-supported',
    covers: 'x',
  },
  {
    label: 'a repeated parameter',
    source: '{ (t, t) : t in 0..1..0.5, t in 0..2..0.5 }',
    phase: 'resolve',
    code: 'name-twice',
    covers: 't',
  },
];

test('0296: each problem, with its code and range', t => {
  for (const c of ERRORS) {
    const r = run({ c: c.source }, c.complex === undefined ? 'z' : c.complex);
    const errors = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
    const d = errors.find(e => e.code === c.code);
    if (!d) {
      t.fail(`${c.label}: got ${JSON.stringify(errors.map(e => e.message))}`);
      continue;
    }
    t.equal(d.phase, c.phase, `${c.label}: a ${c.phase} error`);
    const covered = d.range ? c.source.slice(d.range[0], d.range[1]) : undefined;
    t.equal(covered, c.covers, `${c.label}: its range covers ${c.covers}`);
  }
  t.end();
});

test('0296: errors that need types and rates', t => {
  const r = run({
    g: 'g := sin(x)',
    via: '(g, 1)',
    complexCoord: '{ (exp(i*t), 1) : 0 <= t <= 1 }',
    realAlone: '{ t : 0 <= t <= 1 }',
    axisRange: '{ (t, t) : 0 <= t <= x }',
    complexRange: '{ (t, t) : 0 <= t <= i }',
  });
  const message = (id: string) =>
    r.diagnostics.find(d => d.cellId === id && d.severity === 'error');
  t.match(
    message('via')?.message ?? '',
    /whose position reads the axes is not supported yet \(this point reads x\)/,
    'via g'
  );
  t.equal(message('via')?.code, 'not-supported', 'via g: a limit');
  t.equal(message('via')?.phase, 'resolve', 'a resolve error');
  t.match(message('complexCoord')?.message ?? '', /coordinates are real/, 'complex coordinate');
  t.equal(message('complexCoord')?.phase, 'type', 'a type error');
  // A set of real numbers is a value with no drawing (D54 §1, ticket 1342).
  t.equal(message('realAlone'), undefined, 'a real element alone: no error');
  t.match(
    message('axisRange')?.message ?? '',
    /is not supported yet \(a set's range reads x\)/,
    'x in a range'
  );
  t.equal(message('axisRange')?.code, 'not-supported', 'x in a range: a limit');
  t.equal(message('axisRange')?.phase, 'type', 'a type error');
  t.match(message('complexRange')?.message ?? '', /are real numbers/, 'a complex range end');

  const none = run({ w: '{ exp(i*t) : 0 <= t <= pi }' }, null);
  t.equal(
    none.diagnostics.find(d => d.cellId === 'w' && d.severity === 'error')?.code,
    'complex-value',
    'a complex element needs the complex plane (D52 §3)'
  );
  t.end();
});

test('0296: a parameter that hides a definition is an info', t => {
  const r = run({ t: 't := 3', c: '{ (cos(t), sin(t)) : 0 <= t <= 1 }' });
  const info = r.diagnostics.find(
    d => d.cellId === 'c' && d.phase === 'resolve' && d.severity === 'info'
  );
  t.equal(info?.code, 'name-hidden', 'the info');
  t.notOk(
    r.diagnostics.some(d => d.cellId === 'c' && d.severity === 'error'),
    'and no error'
  );
  t.equal(r.value.plan.cells.c.drawing.drawable.kind, 'parametric-curve', 'it still draws');
  t.end();
});

test("1399: a parameter named after an axis is the set's own", t => {
  const r = run({ c: '{ (x, 1) : 0 <= x <= 1 }' });
  t.notOk(
    r.diagnostics.some(d => d.cellId === 'c' && d.severity !== 'info'),
    'no error or warning'
  );
  t.notOk(
    r.diagnostics.some(d => d.cellId === 'c' && d.phase === 'resolve'),
    'hiding an axis is not reported'
  );
  t.equal(r.value.plan.cells.c.drawing.drawable.kind, 'parametric-curve', 'a curve in x');
  t.end();
});

test('0296: the plan is plain JSON', t => {
  const r = run(EXAMPLE);
  t.deepEqual(JSON.parse(JSON.stringify(r.value.plan)), r.value.plan, 'round trip');
  t.end();
});

test('0535: a quoted range reads as the source does', t => {
  const r = run([
    { id: 'a', source: 'a := 2', slider: { min: 1, max: 3 } },
    { id: 'ring', source: '{ (cos(t), sin(t)) : t in 0..2*pi..pi/3 }' },
    { id: 'neg', source: '{ (t, t^2) : -a <= t <= a/2 - 1 }' },
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const reason = (id: string) => r.value.plan.cells[id].drawing.drawable.reason;
  t.equal(reason('ring'), 'a set of points, one per t in 0..2 * pi..pi / 3', 'a quotient');
  t.match(reason('neg'), /over -a <= t <= a \/ 2 - 1/, 'a negation and a difference');
  t.end();
});

test('2485: a function whose result is a set of points over a range that reads a slider draws', t => {
  const r = run([
    { id: 'a', source: 'a := 0', slider: { min: 0, max: 1 } },
    { id: 'f', source: 'f(v) := { (m, t) : m in 0..2, t in a..3..1 }' },
    { id: 'call', source: 'f(1)' },
    { id: 'flows', source: 'g(v) := { flow((y, -x), (m, v), t) : m in 0..2, t in a..3..1 }' },
    { id: 'traj', source: 'g(0.5)' },
  ]);
  const drawing = (id: string) => r.value.plan.cells[id].drawing;
  t.equal(drawing('call').drawable.kind, 'point-set', 'the call draws its points');
  t.match(
    drawing('call').drawable.reason,
    /one per m in 0\.\.2\.\.1 and t in a\.\.3\.\.1/,
    'one per binding'
  );
  t.equal(
    drawing('traj').drawable.kind,
    'trajectory',
    'a flow read through a call is a trajectory'
  );
  t.end();
});
