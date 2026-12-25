/**
 * Ticket 0465: drawings (ADR D34), headless — the constructor table,
 * resolve, elaborate, type, drawable, stage, the sweep kernel and the
 * evaluator's drawing outputs.
 */

import test from 'tape';
import { limitMessage } from './limits.js';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic, DiagnosticCode } from './input.js';
import type { Plan, Stage } from './plan.js';
import { stagesTriggeredBy, sweepStride } from './plan.js';
import type { SymbolId } from './symbols.js';
import { DRAWING_CONSTRUCTORS, DRAWING_KINDS, DRAWING_MESSAGES } from './drawings.js';
import { DRAWINGS } from './drawable.js';
import { codegenPlan } from '../compiler/stage-codegen.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import { slotLayout } from './slot-layout.js';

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
const A: CellInput = { id: 'a', source: 'a := 1.2', slider: { min: -2, max: 2 } };

/** D34's worked example (its cells; the view is the default). */
const EXAMPLE: CellInput[] = [
  A,
  { id: 'pt', source: '(2, sin(2))' },
  { id: 'peak', source: "text('peak', (2, sin(2)))" },
  { id: 'segment', source: 'segment((0, 0), (1, a))' },
  { id: 'tri', source: 'polygon([(3, 0), (5, 0), (4, 2)])' },
  { id: 'rings', source: '{ circle((k, -1), 0.2*k) : k in 1..5..1 }' },
];

function errorsOf(diagnostics: readonly Diagnostic[], cellId: string) {
  return diagnostics
    .filter(d => d.cellId === cellId && d.severity === 'error')
    .map(d => ({ phase: d.phase, message: d.message }));
}

function stageOf<K extends Stage['kind']>(
  plan: Plan,
  cellId: string,
  kind: K
): Extract<Stage, { kind: K }> {
  const s = plan.stages.find(x => x.kind === kind && 'cellId' in x && x.cellId === cellId);
  if (!s) throw new Error(`no ${kind} stage for ${cellId}`);
  return s as Extract<Stage, { kind: K }>;
}

test('0465: the table names every constructor, each its own value shape', t => {
  t.deepEqual([...DRAWING_KINDS], ['text', 'line', 'circle', 'polygon', 'segment', 'tex']);
  t.deepEqual(Object.keys(DRAWING_CONSTRUCTORS), [...DRAWING_KINDS], 'the table has every name');
  for (const kind of DRAWING_KINDS) {
    // D58 P4: a segment is drawn as a line; every other drawing as itself.
    const type = kind === 'segment' ? 'line' : kind;
    t.deepEqual(DRAWINGS[kind].types, [type], `${kind}: its only display.type (D34 §6)`);
    t.equal(DRAWINGS[kind].default, type);
  }
  t.deepEqual(DRAWING_CONSTRUCTORS.circle.slots, ['position', 'real']);
  t.deepEqual(DRAWING_CONSTRUCTORS.text.slots, ['string', 'position']);
  t.deepEqual(DRAWING_CONSTRUCTORS.polygon.vertices, { min: 3 });
  t.end();
});

test('2267: `arrow` is removed; a call names `segment` and `line-head` (D58 P4)', t => {
  t.notOk(DRAWING_KINDS.includes('arrow' as never), 'no arrow constructor');
  t.notOk(Object.hasOwn(DRAWINGS, 'arrow'), 'no arrow drawing');
  const r = run({ c: 'arrow((0, 0), (1, 1))' });
  const errors = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.match(errors[0]?.message ?? '', /segment\(p, q\)/, 'names segment');
  t.match(errors[0]?.message ?? '', /"line-head": "end"/, 'names line-head');
  t.end();
});

test("0465: D34's worked example plans headless to its kinds", t => {
  const r = run(EXAMPLE);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  const kinds = Object.fromEntries(
    Object.values(r.value.plan.cells).map(c => [
      c.cellId,
      [c.drawing.drawable.kind, c.drawing.displayType, c.drawing.choices],
    ])
  );
  t.deepEqual(kinds, {
    a: ['none', null, undefined],
    pt: ['point', 'point', ['point']],
    peak: ['text', 'text', ['text']],
    segment: ['segment', 'line', ['line']],
    tri: ['polygon', 'polygon', ['polygon']],
    rings: ['circle', 'circle', ['circle']],
  });
  const reason = (id: string) => r.value.plan.cells[id].drawing.drawable.reason;
  t.equal(reason('peak'), 'text at (2, sin(2))', 'D34 §6: text');
  t.equal(reason('segment'), 'a segment from (0, 0) to (1, a); it follows a', 'D58 P4: segment');
  t.equal(reason('tri'), 'a polygon with 3 vertices');
  t.equal(reason('rings'), 'a set of 5 circles, one per k in 1..5..1', 'D34 §6: a set');
  t.end();
});

test('0465: describe reasons for a circle, a complex position and tex', t => {
  const r = run([
    A,
    { id: 'c', source: 'circle((0, 0), a)' },
    { id: 'w', source: "text('ω', exp(2*pi*i/3))" },
    { id: 'zero', source: 'circle(0, 1)' },
    { id: 'tx', source: "tex('\\int_0^x e^{-t^2}\\,dt', (1, 0.5))" },
    { id: 'two', source: '{ circle(0, 1), circle(0, 2), }' },
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const cell = (id: string) => r.value.plan.cells[id].drawing.drawable;
  t.equal(cell('c').reason, 'a circle with center (0, 0) and radius a; it follows a');
  t.equal(cell('zero').reason, 'a circle with center 0 and radius 1', 'a real position (D52 §3)');
  t.equal(cell('tx').kind, 'tex');
  t.equal(cell('tx').reason, 'a TeX formula at (1, 0.5)');
  t.equal(cell('two').reason, 'a set of 2 circles');
  const w = cell('w');
  if (w.kind !== 'text') return t.fail('w is text');
  t.equal(w.drawings[0].content, 'ω', 'the content, as written');
  t.ok('complex' in w.drawings[0].positions[0], 'a complex position');
  const tx = cell('tx');
  if (tx.kind !== 'tex') return t.fail('tx is tex');
  t.equal(tx.drawings[0].content, '\\int_0^x e^{-t^2}\\,dt', 'backslashes kept');
  t.end();
});

test("0465: the rejected neighbors give D34's diagnostics", t => {
  const NS = 'not-supported' as const;
  const cases: [string, string, Diagnostic['phase'], DiagnosticCode?][] = [
    ['plus', "text('a') + 1", 'type', 'drawing-arithmetic'],
    // Ticket 1343: a drawing is a value, named and returned like any other.
    ['named', "label := text('hi', (0, 1))", 'type'],
    ['fn', 'mark(p) := circle(p, 0.1)', 'type'],
    ['axis', 'circle((x, 0), 1)', 'resolve', NS],
    ['cont', '{ circle((t, 0), 0.1) : 0 <= t <= 1 }', 'type', NS],
    ['concat', 'text("a" + "b", (0, 0))', 'type'],
    ['inner', 'sin(circle(0, 1))', 'type', 'drawing-arithmetic'],
    ['mixed', "{ circle(0, 1), text('a', 0), }", 'type'],
    ['mixedSweep', '[ circle(0, 1), polygon([ (k, k ** 2) : k in 0..3 ]) ]', 'type', NS],
    // Ticket 2785: a point beside a drawing is its drawing.
    ['withpt', '{ (1, 2), circle(0, 1), }', 'type'],
    ['withtriple', '{ (1, 2, 3), circle(0, 1), }', 'type', 'mixed-members'],
    ['withfield', '[ z^2, circle(0, 1) ]', 'type', NS],
    ['hex', 'polygon([ (cos(t), sin(t)) : 0 <= t <= 2*pi ])', 'type', 'step-needed'],
    ['few', 'polygon([0, 1])', 'type', 'wrong-argument'],
    ['spelling', 'polygon(0, 1)', 'type', 'wrong-argument'],
    ['arity', 'circle(0)', 'type', 'wrong-argument-count'],
    ['bare', 'circle', 'type', 'function-without-arguments'],
    ['radius', 'circle((0, 0), 1i)', 'type', 'complex-value'],
    ['string', '"hi"', 'type'],
    ['pointset', '{ (1, 2), (3, 4) } ', 'type'],
  ];
  const r = run([
    A,
    { id: 'g', source: 'g := sin(x)' },
    { id: 'viag', source: 'circle((g, 0), 1)' },
    ...cases.map(([id, source]) => ({ id, source })),
  ]);
  for (const [id, source, phase, code] of cases) {
    const errors = errorsOf(r.diagnostics, id);
    if (code === undefined) {
      t.deepEqual(errors, [], `${source}: still fine`);
      continue;
    }
    t.equal(errors.length, 1, `${source}: one error`);
    t.equal(errors[0]?.phase, phase, `${source}: a ${phase} error`);
    const d = r.diagnostics.find(e => e.cellId === id && e.severity === 'error');
    t.equal(d?.code, code, `${source}: ${errors[0]?.message}`);
  }
  t.deepEqual(
    errorsOf(r.diagnostics, 'viag'),
    [{ phase: 'resolve', message: limitMessage('field-of-points', DRAWING_MESSAGES.axes('x')) }],
    'an axis read through a definition is the same error'
  );
  t.end();
});

test('0465: a number as a position needs the complex plane', t => {
  const r = run({ c: 'circle(0, 1)', ok: 'circle((0, 0), 1)' }, null);
  const error = r.diagnostics.find(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(error?.code, 'complex-value');
  t.ok(error?.message.includes('`(0, 0)`'), 'and gives the point to write');
  t.deepEqual(errorsOf(r.diagnostics, 'ok'), [], 'a tuple is fine');
  t.end();
});

test('0465: a user definition shadows a constructor with an info', t => {
  const r = run({ def: 'circle(p) := p^2', use: 'y = circle(x)' });
  const info = r.diagnostics.find(d => d.cellId === 'def' && d.phase === 'resolve');
  t.equal(info?.severity, 'info');
  t.equal(info?.code, 'name-replaced');
  t.deepEqual(errorsOf(r.diagnostics, 'use'), [], 'the definition is used');
  t.equal(r.value.plan.cells.use.drawing.drawable.kind, 'explicit-curve');
  t.end();
});

test('0465: composeRegistry refuses a library operation named like a drawing', t => {
  const library: MultiTargetLibrary = {
    name: 'shapes',
    priority: 10,
    operations: [
      {
        name: 'circle',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: () => 0 } },
          },
        ],
      },
    ],
  };
  t.throws(
    () => composeRegistry([library]),
    /"circle" is a drawing constructor, registered by library "shapes"/
  );
  t.doesNotThrow(() => composeRegistry([]), 'the core libraries collide with nothing');
  t.end();
});

test('0465: a drawing stages as cpu-drawings: constants and slots, nothing to compile', t => {
  const r = run(EXAMPLE);
  const { plan, program } = r.value;
  const peak = stageOf(plan, 'peak', 'cpu-drawings');
  t.deepEqual(peak.items, [
    {
      content: 'peak',
      positions: [
        { x: { kind: 'constant', value: 2 }, y: { kind: 'constant', value: Math.sin(2) } },
      ],
      reals: [],
    },
  ]);
  t.deepEqual(peak.triggers, [], 'a constant drawing never re-runs');
  const arrow = stageOf(plan, 'segment', 'cpu-drawings');
  t.equal(arrow.drawing, 'segment');
  t.deepEqual(arrow.items[0].positions[1], {
    x: { kind: 'constant', value: 1 },
    y: { kind: 'slot', slot: 'u_a' },
  });
  t.deepEqual(arrow.reads, ['u_a']);
  t.deepEqual(arrow.triggers, [{ kind: 'uniform', symbols: ['def:a'] }]);
  t.deepEqual(plan.cells.segment.stages, [arrow.id], 'a bare slider needs no uniform stage');
  const compiled = codegenPlan(plan, program, r.ctx);
  t.deepEqual(compiled.diagnostics, []);
  t.notOk(compiled.value.code[arrow.id], 'no code for a drawing');
  t.deepEqual(JSON.parse(JSON.stringify(plan)), plan, 'JSON round trip');
  t.end();
});

test('0465: a slider moves a drawing through cpu-uniforms only, with no new plan', t => {
  const cells: CellInput[] = [
    A,
    { id: 'c', source: 'circle((a^2, 1), sqrt(a))' },
    { id: 'arr', source: 'segment((0, 0), (1, a))' },
  ];
  const ctx = context();
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const { plan } = compiled.value;
  const kinds = (ids: readonly string[]) => ids.map(id => plan.stages.find(s => s.id === id)!.kind);
  const triggered = stagesTriggeredBy(plan, { kind: 'uniform', symbol: sym('def:a') });
  t.deepEqual(
    kinds(triggered),
    ['cpu-uniforms', 'cpu-drawings', 'cpu-drawings'],
    'the uniform stage and the drawings, nothing that compiles or samples'
  );
  t.deepEqual(stagesTriggeredBy(plan, { kind: 'view', axes: [sym('axis:x')] }), [], 'no pan');
  t.deepEqual(plan.cells.c.stages.length, 2, 'derived slots: cpu-uniforms first');

  const ev = createEvaluator(compiled.value, ctx);
  const view: ViewRanges = { ranges: { [sym('axis:x')]: [-3, 3], [sym('axis:y')]: [-2, 2] } };
  const first = ev.run(ev.all(), view);
  const c = plan.cells.c.stages.at(-1)!;
  t.deepEqual(Array.from(first.drawings[c].values), [1.44, 1, Math.sqrt(1.2)]);
  const again = ev.run(ev.setUniform(sym('def:a'), 0.25), view);
  t.deepEqual(Array.from(again.drawings[c].values), [0.0625, 1, 0.5], 'moved');
  t.equal(ev.plan, plan, 'the same plan');
  const neg = ev.run(ev.setUniform(sym('def:a'), -1), view);
  t.equal(neg.drawings[c].count, 0, 'sqrt(-1) is not real: the circle is left out (D10)');
  t.end();
});

test('0465: a set of drawings is a sweep over stepped parameters', t => {
  const r = run([
    A,
    ...EXAMPLE.slice(1),
    { id: 'labels', source: "{ text('k', exp(i*k*a)) : k in 0..2..1 }" },
    {
      id: 'field',
      source: '{ segment((m, n), (m - n/4, n + m/4)) : m in -1..1..1, n in -1..1..1 }',
    },
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const { plan, program } = r.value;
  const rings = stageOf(plan, 'rings', 'cpu-sample-sweep');
  t.deepEqual(rings.output, { kind: 'drawings', drawing: 'circle', stride: 3 });
  t.equal(rings.drawing?.kind, 'circle');
  t.equal(rings.parameters[0].count, 5);
  t.deepEqual(rings.triggers, [], 'constant ranges and element: never re-run');
  const labels = stageOf(plan, 'labels', 'cpu-sample-sweep');
  t.deepEqual(labels.output, { kind: 'drawings', drawing: 'text', stride: 2 });
  t.equal(labels.drawing?.content, 'k');
  t.deepEqual(labels.triggers, [{ kind: 'uniform', symbols: ['def:a'] }]);
  const field = stageOf(plan, 'field', 'cpu-sample-sweep');
  t.equal(sweepStride(field), 4, 'a segment is four numbers');

  // The generated and reference kernels agree on every component.
  const compiled = codegenPlan(plan, program, r.ctx);
  const generated = instantiateKernels(compiled.value, r.ctx.registry);
  t.deepEqual(generated.diagnostics, [], 'every kernel instantiates');
  const reference = referenceKernels(plan, program, r.ctx);
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  u[offsets.u_a] = 0.5;
  for (const s of [rings, labels, field]) {
    const g = generated.kernels[s.id];
    const ref = reference[s.id];
    if (g?.kind !== 'sweep' || ref?.kind !== 'sweep') return t.fail('sweep kernels');
    const b = new Float64Array(s.parameters.map(() => 1));
    const outG = new Float64Array(sweepStride(s));
    const outR = new Float64Array(sweepStride(s));
    g.run(b, u, outG);
    ref.run(b, u, outR);
    t.deepEqual(Array.from(outG), Array.from(outR), `${s.cellId}: generated = reference`);
  }
  t.end();
});

test('0465: the evaluator gives each drawing its numbers', t => {
  const cells: CellInput[] = [
    A,
    { id: 'rings', source: '{ circle((k, -1), 0.2*k) : k in 1..3..1 }' },
    { id: 'hex', source: 'polygon([ (cos(t), sin(t)) : t in 0..2*pi..pi/2 ])' },
    { id: 'quad', source: 'polygon([(0, 0), (1, 0), (1, 1), (0, 1)])' },
    { id: 'two', source: '{ circle(a, 1), circle(0, 2*a), }' },
    { id: 'peak', source: "text('peak', (2, 1))" },
  ];
  const ctx = context();
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const ev = createEvaluator(compiled.value, ctx);
  const out = ev.run(ev.all(), { ranges: {} });
  const of = (id: string) => out.drawings[compiled.value.plan.cells[id].stages.at(-1)!];
  const round = (v: Float64Array) => Array.from(v, x => Math.round(x * 1e9) / 1e9 + 0);
  t.deepEqual(round(of('rings').values), [1, -1, 0.2, 2, -1, 0.4, 3, -1, 0.6]);
  t.deepEqual(of('rings').starts, [0, 3, 6, 9]);
  const hex = of('hex');
  t.equal(hex.drawing, 'polygon');
  t.equal(hex.count, 1, 'one polygon');
  t.deepEqual(round(hex.values), [1, 0, 0, 1, -1, 0, 0, -1, 1, 0], 'its vertices in order');
  const quad = of('quad');
  t.equal(quad.count, 1);
  t.deepEqual(Array.from(quad.values), [0, 0, 1, 0, 1, 1, 0, 1]);
  t.deepEqual(round(of('two').values), [1.2, 0, 1, 0, 0, 2.4], 'a real slider as a position');
  t.deepEqual(of('peak').contents, ['peak']);
  t.end();
});

test('0465: display.axes and display.type on a drawing', t => {
  const r = run([
    { id: 'm', source: 'circle((1, 2), 1)', axes: ['y', 'x'] },
    { id: 't', source: 'circle((1, 2), 1)', displayType: 'line' },
  ]);
  t.equal(errorsOf(r.diagnostics, 'm').length, 1, 'display.axes does not apply');
  const warning = r.diagnostics.find(d => d.cellId === 't' && d.severity === 'warning');
  t.equal(warning?.code, 'display-type-fallback');
  t.ok(warning?.message.includes('may be "circle"'), warning?.message);
  t.equal(r.value.plan.cells.t.drawing.displayType, 'circle');
  t.end();
});

test('0535: a drawing quotes its arguments as the source does', t => {
  const r = run([
    A,
    { id: 'c', source: 'circle((-a, 0), 1/a)' },
    { id: 'hex', source: 'polygon([ (cos(t), sin(t)) : t in 0..2*pi..pi/3 ])' },
    { id: 'sq', source: 'circle((0, 0), (a + 1) / (2 * a) ** 2 - 1)' },
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const reason = (id: string) => r.value.plan.cells[id].drawing.drawable.reason;
  t.equal(reason('c'), 'a circle with center (-a, 0) and radius 1 / a; it follows a');
  t.match(reason('hex'), /t in 0\.\.2 \* pi\.\.pi \/ 3/, 'a quotient in a range');
  t.match(reason('sq'), /radius \(a \+ 1\) \/ \(2 \* a\) \*\* 2 - 1/, 'parentheses where needed');
  t.end();
});
