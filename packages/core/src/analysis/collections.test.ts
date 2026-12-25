/**
 * Ticket 1342: finite lists and sets are values (D53). A list `[…]` or a
 * set `{…}` can be named, indexed (a list), measured, summed, joined and
 * read by a comprehension; a set keeps its repeats.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, DiagnosticCode } from './input.js';
import type { Plan, Stage } from './plan.js';
import { stagesTriggeredBy } from './plan.js';
import { slotLayout } from './slot-layout.js';
import type { SymbolId } from './symbols.js';
import { referenceKernels } from '../evaluator/interpret.js';
import type { SweepKernel } from '../evaluator/kernels.js';
import { codegenPlan } from '../compiler/stage-codegen.js';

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
  return { ...analyzeAndPlan({ cells: list, axes: ['x', 'y'], complex }, ctx), ctx };
}

type Run = ReturnType<typeof run>;

const problems = (r: Run) =>
  r.diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

/** A point cell's coordinates, which fold to constants. */
function pointsOf(plan: Plan, cellId: string): number[][] {
  const s = plan.stages.find(x => x.kind === 'cpu-points' && x.cellId === cellId);
  if (s?.kind !== 'cpu-points') return [];
  return s.points.map(p => {
    if (!('x' in p)) throw new Error('a pair');
    return [p.x, p.y].map(c =>
      c.kind === 'constant' && typeof c.value === 'number' ? c.value : NaN
    );
  });
}

/** An expression cell folded to a literal. */
function literalOf(r: Run, cellId: string): unknown {
  const stmt = r.value.program.cells.get(cellId);
  if (stmt?.form !== 'expression') return `form ${stmt?.form}`;
  return stmt.body.op === 'literal' ? stmt.body.value : `op ${stmt.body.op}`;
}

/** What `describe` says of a cell with no drawing. */
const reason = (r: Run, cellId: string) => {
  const d = r.value.plan.cells[cellId].drawing.drawable;
  return 'reason' in d && typeof d.reason === 'string' ? d.reason : `drawn as ${d.kind}`;
};

/** The ticket's "What must work", as cells (one value per cell). */
const MUST_WORK: Record<string, string> = {
  L: 'L := [1, 4, 9]',
  ks: 'ks := 1..5',
  S: 'S := {1, 2, 3}',
  P: 'P := [ (k, k^2) : k in 1..5 ]',
  drawP: 'P',
  G: 'G := { (a, b) : a in 1..3, b in 1..2 }',
  drawG: 'G',
  fifteen: '{ (k, v) : k in ks, v in S }',
  lenS: 'length(S)',
  lenRep: 'length({1, 2, 2})',
  sumRep: 'sum({1, 2, 2})',
  setRep: 'length(set([1, 2, 2]))',
  L1: 'L[1]',
  P2: 'P[2]',
  P21: 'P[2][1]',
  lenL: 'length(L)',
  lenKs: 'length(ks)',
  lenP: 'length(P)',
  firstP: 'first(P)',
  lastP: 'last(P)',
  joined: 'join(L, [16, 25])',
  joinedLen: 'length(join(L, [16, 25]))',
  joinedP: 'join(P, [(6, 36)])',
  setL: 'set(L)',
  sumL: 'sum(L)',
  prodL: 'prod(L)',
  minL: 'min(L)',
  maxL: 'max(L)',
  sumS: 'sum(S)',
  centroid: 'sum(P) / length(P)',
  sumIn: 'sum(v^2, v in L)',
  plusOne: 'sum([ L[k] + 1 : k in 0..length(L)-1 ])',
  p: 'p := (3, 4)',
  sumP: 'sum(p)',
  maxP: 'max(p)',
  lenp: 'length(p)',
  doubled: 'sum([ 2 * c : c in p ])',
  emptyList: '[]',
  emptySet: '{}',
  sumEmpty: 'sum([])',
  prodEmpty: 'prod({})',
  nested: '[[1, 2], [3, 4]][1][0]',
};

test('1342: every line of "What must work" plans without a problem', t => {
  const r = run(MUST_WORK);
  t.deepEqual(problems(r), [], 'no errors or warnings');
  t.end();
});

test('1342: what each line computes or draws', t => {
  const r = run(MUST_WORK);
  const { plan } = r.value;
  const values: [string, unknown, string][] = [
    ['lenS', 3, 'length(S)'],
    ['lenRep', 3, 'a set keeps its repeats: length({1, 2, 2}) is 3'],
    ['sumRep', 5, 'sum({1, 2, 2}) is 5'],
    ['setRep', 3, 'set([1, 2, 2]) has three members'],
    ['L1', 4, 'L[1]: indexes count from 0'],
    ['P21', 9, 'P[2][1]'],
    ['lenL', 3, 'length(L)'],
    ['lenKs', 5, 'length(ks)'],
    ['lenP', 5, 'length(P)'],
    ['joinedLen', 5, 'join(L, [16, 25]) has 5 members'],
    ['sumL', 14, 'sum(L)'],
    ['prodL', 36, 'prod(L)'],
    ['minL', 1, 'min(L)'],
    ['maxL', 9, 'max(L)'],
    ['sumS', 6, 'sum(S)'],
    ['sumIn', 98, 'sum(v^2, v in L)'],
    ['plusOne', 17, '[ L[k] + 1 : k in 0..length(L)-1 ] sums to 17'],
    ['sumP', 7, 'a tuple is a list of numbers: sum(p)'],
    ['maxP', 4, 'max(p)'],
    ['lenp', 2, 'length(p)'],
    ['doubled', 14, '[ 2 * c : c in p ] is [6, 8]'],
    ['sumEmpty', 0, 'sum([]) is 0'],
    ['prodEmpty', 1, 'prod({}) is 1'],
    ['nested', 3, 'collections hold any value'],
  ];
  for (const [id, want, what] of values) t.equal(literalOf(r, id), want, what);

  // Over ranges, drawn as the set written in the cell is (ticket 2837).
  t.match(reason(r, 'drawP'), /^a list of 5 points, one per /, 'P draws five points');
  t.match(reason(r, 'drawG'), /^a (list|set) of 6 points, one per /, 'G is six points');
  t.equal(pointsOf(plan, 'fifteen').length, 15, 'ks by S is 15 points');
  t.deepEqual(pointsOf(plan, 'P2'), [[3, 9]], 'P[2] draws (3, 9)');
  t.deepEqual(pointsOf(plan, 'firstP'), [[1, 1]], 'first(P)');
  t.deepEqual(pointsOf(plan, 'lastP'), [[5, 25]], 'last(P)');
  t.deepEqual(pointsOf(plan, 'centroid'), [[3, 11]], 'the centroid: tuples add');
  t.equal(pointsOf(plan, 'joinedP').length, 6, 'join(P, [(6, 36)]) is six points');

  t.match(reason(r, 'joined'), /^a list of 5 points/);
  t.match(reason(r, 'setL'), /^a set of 3 points/);
  t.match(reason(r, 'L'), /^defines L, a list of 3 numbers; definitions are not drawn/);
  t.match(reason(r, 'emptyList'), /^an empty list; it has no drawing/);
  t.match(reason(r, 'emptySet'), /^an empty set; it has no drawing/);
  t.end();
});

test('1342: the type errors', t => {
  const L = 'L := [1, 4, 9]';
  const S = 'S := {1, 2, 3}';
  const cases: [string, string[], DiagnosticCode][] = [
    // A number beside a point is a point (ticket 2097); not beside a 3-tuple.
    ['mixed members', ['[1, (2, 3, 4)]'], 'mixed-members'],
    ['a set has no index', [S, 'S[0]'], 'no-order'],
    ['first of a set', [S, 'first(S)'], 'no-order'],
    ['last of a set', [S, 'last(S)'], 'no-order'],
    ['a list from a set', ['ks := 1..5', S, '[ (k, v) : k in ks, v in S ]'], 'no-order'],
    ['a list from a literal set', ['[ v : v in {1, 2} ]'], 'no-order'],
    ['past the end', [L, 'L[3]'], 'member-index'],
    ['negative', [L, 'L[-1]'], 'member-index'],
    ['not whole', [L, 'L[0.5]'], 'member-index'],
    ['product of tuples', ['P := [ (k, k^2) : k in 1..5 ]', 'prod(P)'], 'tuple-arithmetic'],
    ['join takes lists', [L, S, 'join(L, S)'], 'no-order'],
  ];
  for (const [label, cells, code] of cases) {
    const r = run(cells.map((source, i) => ({ id: `c${i}`, source })));
    const last = `c${cells.length - 1}`;
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${label}: one error`);
    t.equal(errors[0]?.cellId, last, `${label}: on the last cell`);
    t.equal(errors[0]?.phase, 'type', `${label}: a type error`);
    t.equal(errors[0]?.code, code, `${label}: ${errors[0]?.message}`);
  }
  t.end();
});

test('1346: lifting a set into a relation draws a family', t => {
  for (const sources of [
    ['a := {1, 2, 3}', 'y = a*x'],
    ['P := {(1, 2), (3, 4)}', 'y = abs(P) * x'],
  ]) {
    const r = run(sources.map((source, i) => ({ id: `c${i}`, source })));
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.deepEqual(errors, [], `${sources.join('; ')}: no error`);
  }
  t.end();
});

test('1342: length(1..n) and sum(k, k in 1..n) follow a slider without a re-plan', t => {
  const r = run([
    { id: 'n', source: 'n := 4', slider: { min: 1, max: 10, step: 1 } },
    {
      id: 'c',
      source: '{ (t, length(1..n) + sum(k, k in 1..n) + sum([ k^2 : k in 1..n ])) : 0 <= t <= 1 }',
    },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const { plan, program } = r.value;
  const s = plan.stages.find(x => x.kind === 'cpu-sample-sweep' && x.cellId === 'c') as Extract<
    Stage,
    { kind: 'cpu-sample-sweep' }
  >;
  t.ok(s, 'a sweep');
  t.ok(
    stagesTriggeredBy(plan, { kind: 'uniform', symbol: 'def:n' as SymbolId }).includes(s.id),
    'the slider re-runs the stage'
  );
  const kernels = referenceKernels(plan, program, r.ctx);
  const k = kernels[s.id];
  if (k?.kind !== 'sweep') return t.fail('a sweep kernel');
  const uniforms = plan.stages.find(x => x.kind === 'cpu-uniforms');
  const layout = slotLayout(plan);
  const u = new Float64Array(layout.length);
  const slider = plan.slots.find(x => x.id === 'u_n');
  if (!slider) return t.fail('a slot for n');
  for (const n of [1, 4, 7]) {
    u[layout.offsets[slider.id]] = n;
    const hoist = uniforms ? kernels[uniforms.id] : undefined;
    if (hoist?.kind === 'uniforms') hoist.run(u);
    const out = new Float64Array(2);
    (k.run as SweepKernel)(new Float64Array([0.5]), u, out);
    const want = n + (n * (n + 1)) / 2 + (n * (n + 1) * (2 * n + 1)) / 6;
    t.equal(out[1], want, `n = ${n}: ${want}`);
  }
  t.end();
});

test('1342: a field reading L[2] and sum(L) with slider members compiles to WGSL', t => {
  const r = run([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'L', source: 'L := [a, 2 * a, 3 * a]' },
    { id: 'f', source: 'sin(L[2] * x) + sum(L) * y' },
    // The same expression as a curve: a CPU stage, which the JS reference runs.
    { id: 'g', source: 'sin(L[2] * x) + sum(L) * y = 0' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const { plan, program } = r.value;
  const compiled = codegenPlan(plan, program, r.ctx);
  t.deepEqual(compiled.diagnostics, [], 'codegen');
  const field = plan.stages.find(s => plan.cells.f.stages.includes(s.id));
  if (!field) return t.fail('a stage for the field');
  const code = compiled.value.code[field.id];
  t.equal(code?.kind, 'wgsl', 'the field is a WGSL stage');
  t.ok(code?.kind === 'wgsl' && code.module.includes('versiera_field'), 'with its entry');

  // The JS reference: the same plan, with its uniforms run first.
  const kernels = referenceKernels(plan, program, r.ctx);
  const layout = slotLayout(plan);
  const u = new Float64Array(layout.length);
  const slider = plan.slots.find(x => x.id === 'u_a');
  if (!slider) return t.fail('a slot for a');
  for (const a of [0.5, 1.5]) {
    u[layout.offsets[slider.id]] = a;
    for (const s of plan.stages) {
      const k = kernels[s.id];
      if (k?.kind === 'uniforms') k.run(u);
    }
    const curve = plan.stages.find(s => plan.cells.g.stages.includes(s.id));
    const k = curve ? kernels[curve.id] : undefined;
    if (k?.kind !== 'plane') return t.fail(`a plane kernel, got ${k?.kind}`);
    const [x, y] = [0.3, -0.7];
    const want = Math.sin(3 * a * x) + 6 * a * y;
    t.ok(Math.abs(k.run(x, y, u) - want) < 1e-12, `a = ${a}: sin(3a x) + 6a y`);
  }
  t.end();
});

test('1342: P[k] with a slider k reads a list built from one range', t => {
  const r = run([
    { id: 'P', source: 'P := [ (j, j^2) : j in 0..7 ]' },
    { id: 'k', source: 'k := 3', slider: { min: 0, max: 7, step: 1 } },
    { id: 'd', source: 'P[k]' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  t.equal(r.value.plan.cells.d.drawing.drawable.kind, 'point', 'a point');
  t.ok(
    stagesTriggeredBy(r.value.plan, { kind: 'uniform', symbol: 'def:k' as SymbolId }).length > 0,
    'that follows k'
  );
  t.end();
});

test('2106: true or false is never a number: a mix is a type error at the collection', t => {
  const cases: [string, string[]][] = [
    ['a list', ['L := [1, true]']],
    ['a set cell', ['{x > 0, 2}']],
    ['a list cell', ['[2, x > 0]']],
    ['a named condition', ['c := x > 1', '[c, 2]']],
    ['a conditional of booleans', ['[if(x > 0, true, false), 1]']],
  ];
  for (const [label, cells] of cases) {
    const r = run(cells.map((source, i) => ({ id: `c${i}`, source })));
    const last = `c${cells.length - 1}`;
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${label}: one error`);
    t.equal(errors[0]?.cellId, last, `${label}: on the cell that writes it`);
    t.equal(errors[0]?.phase, 'type', `${label}: a type error`);
    t.equal(errors[0]?.code, 'mixed-members', `${label}: ${errors[0]?.message}`);
  }
  t.end();
});

test('2106: a collection of true or false is described as booleans, and still chooses', t => {
  const r = run({
    L: 'L := [true, false]',
    pick: 'if(L[0], x, -x)',
    listed: '[true, false]',
    conditions: '{1 > 0, 2 < 1}',
    numbers: 'N := [1, 2]',
    numbersCell: '[1, 2]',
  });
  t.deepEqual(problems(r), [], 'no problems');
  t.match(reason(r, 'L'), /^defines L, a list of 2 booleans; definitions are not drawn/);
  t.match(reason(r, 'listed'), /^a list of 2 booleans \(true, false\); it has no drawing/);
  t.match(reason(r, 'conditions'), /^a set of 2 booleans/);
  t.match(reason(r, 'numbers'), /^defines N, a list of 2 numbers; definitions are not drawn/);
  t.match(reason(r, 'numbersCell'), /^a list of 2 points/);
  t.notEqual(r.value.plan.cells.pick.drawing.drawable.kind, 'none', 'if(L[0], …) draws');
  t.end();
});

test('2186: sum, prod, min and max of a long list of a range loop, with the same values', t => {
  // Folded: the loop gives what the member-by-member form gave.
  const r = run({
    s: 'sum([ k : k in 0..100 ])',
    m: 'max([ (k / 50 - 1)^2 : k in 0..100 ])',
    n: 'min([ (k / 50 - 0.3)^2 : k in 0..100 ])',
    p: 'prod([ 1 + 1 / (k + 1) : k in 0..39 ])',
  });
  t.deepEqual(problems(r), []);
  t.equal(literalOf(r, 's'), 5050, 'sum');
  t.equal(literalOf(r, 'm'), 1, 'max');
  t.ok(Math.abs((literalOf(r, 'n') as number) - 0) < 1e-12, 'min');
  t.ok(Math.abs((literalOf(r, 'p') as number) - 41) < 1e-9, 'prod');
  // Read by a slider: the code no longer grows with the list (it was
  // ~340k characters for 801 members).
  const cells = [
    { id: 'a', source: 'a := 5', slider: { min: 1, max: 10, step: 1 } },
    { id: 'f', source: 'f(u) := sum(u^k / k, k in 1..a)' },
    { id: 'M', source: 'M := max([ f(-1 + k / 400) : k in 0..800 ])' },
    { id: 'S', source: 'S := sum([ f(-1 + k / 400) : k in 0..800 ])' },
    { id: 't', source: "tex('${M} ${S}', (0, 0))" },
  ];
  const big = run(cells);
  t.deepEqual(problems(big), []);
  const code = JSON.stringify(codegenPlan(big.value.plan, big.value.program, big.ctx)).length;
  t.ok(code < 20000, `compact code (${code} characters)`);
  t.end();
});
