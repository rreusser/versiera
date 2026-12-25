/**
 * Ticket 1372: a member read by an index known only when it runs, and
 * `min`, `max`, `join` and comprehensions over a count known only when it
 * runs (D53 §5). `L[k]` with a slider `k` follows the slider; an index
 * that is not one of the list's indices gives `NaN` (D10).
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import type { SymbolId } from './symbols.js';
import { stagesTriggeredBy } from './plan.js';
import { slotLayout } from './slot-layout.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import type { StageKernels } from '../evaluator/kernels.js';
import { codegenPlan } from '../compiler/stage-codegen.js';

function run(cells: CellInput[]) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const ctx = { registry };
  return { ...analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx), ctx };
}

type Run = ReturnType<typeof run>;

const problems = (r: Run) =>
  r.diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

const slider = (id: string, source: string, min = 0, max = 10): CellInput => ({
  id,
  source,
  slider: { min, max, step: 1 },
});

/**
 * An explicit curve's value at `x` with the sliders set, by the reference
 * interpreter and by the generated JS kernels, which must agree.
 */
function curveAt(r: Run, cellId: string, sliders: Record<string, number>, x: number) {
  const { plan, program } = r.value;
  const compiled = codegenPlan(plan, program, r.ctx);
  const generated = instantiateKernels(compiled.value, r.ctx.registry);
  const layout = slotLayout(plan);
  const values = (kernels: StageKernels) => {
    const u = new Float64Array(layout.length);
    for (const [name, v] of Object.entries(sliders)) {
      const slot = plan.slots.find(s => s.id === `u_${name}`);
      if (!slot) throw new Error(`no slot for ${name}`);
      u[layout.offsets[slot.id]] = v;
    }
    for (const s of plan.stages) {
      const k = kernels[s.id];
      if (k?.kind === 'uniforms') k.run(u);
    }
    const stage = plan.stages.find(s => plan.cells[cellId].stages.includes(s.id));
    const k = stage ? kernels[stage.id] : undefined;
    if (k?.kind !== 'sample') throw new Error(`a sample kernel, got ${k?.kind}`);
    return k.run(x, u);
  };
  return {
    reference: values(referenceKernels(plan, program, r.ctx)),
    generated: values(generated.kernels),
    diagnostics: [...compiled.diagnostics, ...generated.diagnostics],
  };
}

/** Same number, `NaN` included. */
const same = (a: number, b: number) =>
  (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) < 1e-12;

function check(
  t: test.Test,
  r: Run,
  cellId: string,
  cases: readonly [Record<string, number>, number, number][]
) {
  t.deepEqual(problems(r), [], 'no problems');
  for (const [sliders, x, want] of cases) {
    const got = curveAt(r, cellId, sliders, x);
    t.deepEqual(got.diagnostics, [], 'codegen');
    const label = `${JSON.stringify(sliders)} at x = ${x}: ${want}`;
    t.ok(same(got.reference, want), `${label} (reference ${got.reference})`);
    t.ok(same(got.generated, want), `${label} (generated ${got.generated})`);
  }
}

test('1372: L[k] with a slider k follows the slider (the reproduction)', t => {
  const r = run([
    { id: 'L', source: 'L := [1, 4, 9]' },
    slider('k', 'k := 1'),
    { id: 'c', source: 'y = L[k] * x' },
  ]);
  check(t, r, 'c', [
    [{ k: 1 }, 2, 8],
    [{ k: 0 }, 2, 2],
    [{ k: 2 }, 2, 18],
    [{ k: 3 }, 2, NaN],
    [{ k: -1 }, 2, NaN],
    [{ k: 0.5 }, 2, NaN],
  ]);
  t.ok(
    stagesTriggeredBy(r.value.plan, { kind: 'uniform', symbol: 'def:k' as SymbolId }).length > 0,
    'the slider re-runs the curve'
  );
  t.end();
});

test('1372: members that are tuples, slider members and a complex index', t => {
  const r = run([
    slider('a', 'a := 2'),
    { id: 'P', source: 'P := [(1, a), (3, 4)]' },
    slider('k', 'k := 0'),
    { id: 'c', source: 'y = P[k][1] * x + (5, 6)[k]' },
  ]);
  check(t, r, 'c', [
    [{ a: 2, k: 0 }, 1, 7],
    [{ a: 3, k: 0 }, 1, 8],
    [{ a: 3, k: 1 }, 1, 10],
    [{ a: 3, k: 2 }, 1, NaN],
  ]);
  t.end();
});

test('1372: complex members, real ones promoted', t => {
  const r = run([
    slider('k', 'k := 0'),
    { id: 'c', source: 'y = re([1, 2i, 3][k] * (1 + i)) * x + im([1, 2i][k])' },
  ]);
  check(t, r, 'c', [
    [{ k: 0 }, 1, 1],
    [{ k: 1 }, 1, -2 + 2],
    [{ k: 2 }, 1, NaN],
  ]);
  t.end();
});

test('1372: P[k] over a list built from a range is NaN off its indices', t => {
  const r = run([
    { id: 'P', source: 'P := [ (j, j^2) : j in 0..7 ]' },
    slider('k', 'k := 3', -2, 10),
    { id: 'c', source: 'y = P[k][1] * x' },
  ]);
  check(t, r, 'c', [
    [{ k: 3 }, 1, 9],
    [{ k: 7 }, 1, 49],
    [{ k: 8 }, 1, NaN],
    [{ k: -1 }, 1, NaN],
    [{ k: 2.5 }, 1, NaN],
  ]);
  const n = run([
    slider('n', 'n := 3'),
    slider('j', 'j := 1'),
    { id: 'c', source: 'y = [ k^2 : k in 1..n ][j] + 0 * x' },
  ]);
  check(t, n, 'c', [
    [{ n: 3, j: 1 }, 0, 4],
    [{ n: 3, j: 2 }, 0, 9],
    [{ n: 3, j: 3 }, 0, NaN],
    [{ n: 5, j: 3 }, 0, 16],
  ]);
  t.end();
});

test('1372: max and min over a count known only when it runs follow the slider', t => {
  const r = run([
    slider('n', 'n := 3'),
    { id: 'c', source: 'y = max([ k^2 : k in 1..n ]) + 0 * x' },
  ]);
  check(t, r, 'c', [
    [{ n: 3 }, 0, 9],
    [{ n: 5 }, 0, 25],
    [{ n: 0 }, 0, NaN],
  ]);
  const m = run([
    slider('n', 'n := 3'),
    { id: 'c', source: 'y = min([ (k - 2)^2 + 1 : k in 0..n ]) + x' },
  ]);
  check(t, m, 'c', [
    [{ n: 3 }, 0, 1],
    [{ n: 1 }, 0, 2],
  ]);
  t.end();
});

test('1372: max and min over a stepped range follow the slider (with 1369)', t => {
  const r = run([
    slider('n', 'n := 10'),
    { id: 'c', source: 'y = max([ k : k in 0..n..2 ]) + 0 * x' },
  ]);
  check(t, r, 'c', [
    [{ n: 10 }, 0, 10],
    [{ n: 7 }, 0, 6],
    [{ n: 1 }, 0, 0],
  ]);
  const m = run([
    slider('n', 'n := 10'),
    { id: 'c', source: 'y = min([ (k - 3)^2 : k in 0..n..0.5 ]) + x' },
  ]);
  check(t, m, 'c', [
    [{ n: 10 }, 0, 0],
    [{ n: 2 }, 0, 1],
  ]);
  t.end();
});

test('1372: join, first and last over counts known only when they run', t => {
  const r = run([
    slider('n', 'n := 2'),
    { id: 'L', source: 'L := join([10, 20], [ k : k in 1..n ], [7])' },
    slider('j', 'j := 0'),
    { id: 'a', source: 'y = L[j] + 0 * x' },
    { id: 'b', source: 'y = max(L) + last(L) + length(L) + x' },
    { id: 'c', source: 'y = sum([ v^2 : v in L ]) + x' },
  ]);
  check(t, r, 'a', [
    [{ n: 2, j: 0 }, 0, 10],
    [{ n: 2, j: 1 }, 0, 20],
    [{ n: 2, j: 2 }, 0, 1],
    [{ n: 2, j: 3 }, 0, 2],
    [{ n: 2, j: 4 }, 0, 7],
    [{ n: 2, j: 5 }, 0, NaN],
    [{ n: 0, j: 2 }, 0, 7],
  ]);
  check(t, r, 'b', [
    [{ n: 2, j: 0 }, 0, 20 + 7 + 5],
    [{ n: 30, j: 0 }, 0, 30 + 7 + 33],
  ]);
  check(t, r, 'c', [[{ n: 2, j: 0 }, 0, 100 + 400 + 1 + 4 + 49]]);
  t.end();
});

test('1372: a comprehension over two counts known only when they run', t => {
  const r = run([
    slider('n', 'n := 2'),
    slider('m', 'm := 3'),
    { id: 'C', source: 'C := [ 10 * a + b : a in 1..n, b in 1..m ]' },
    slider('j', 'j := 0'),
    { id: 'c', source: 'y = C[j] + length(C) * x' },
  ]);
  check(t, r, 'c', [
    [{ n: 2, m: 3, j: 0 }, 0, 11],
    [{ n: 2, m: 3, j: 4 }, 0, 22],
    [{ n: 2, m: 3, j: 5 }, 1, 23 + 6],
    [{ n: 2, m: 3, j: 6 }, 0, NaN],
    [{ n: 3, m: 1, j: 2 }, 0, 31],
  ]);
  t.end();
});

test('1372: a field reading L[k] compiles to WGSL once, and k is a uniform', t => {
  const r = run([
    { id: 'L', source: 'L := [1, 4, 9]' },
    slider('k', 'k := 1'),
    { id: 'f', source: 'sin(L[k] * x) + y' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const { plan, program } = r.value;
  const compiled = codegenPlan(plan, program, r.ctx);
  t.deepEqual(compiled.diagnostics, [], 'codegen');
  const codes = Object.values(compiled.value.code).filter(c => c?.kind === 'wgsl');
  t.ok(codes.length > 0, 'a WGSL stage');
  t.ok(
    stagesTriggeredBy(plan, { kind: 'uniform', symbol: 'def:k' as SymbolId }).every(id =>
      plan.stages.find(s => s.id === id)
    ),
    'k re-runs stages; it is not folded into the shader'
  );
  t.ok(
    plan.slots.some(s => s.id === 'u_k'),
    'k has a uniform slot'
  );
  t.end();
});

test('1372: members that cannot be chosen yet are a limit, never a type error', t => {
  const curves = '[{ (t, t) : 0 <= t <= 1 }, { (t, 0) : 0 <= t <= 1, t != 0.5 }]';
  const r = run([slider('k', 'k := 1'), { id: 's', source: `s := ${curves}[k]` }]);
  const [err] = r.diagnostics.filter(d => d.severity === 'error');
  t.equal(err?.code, 'not-supported', 'not-supported');
  t.equal(err?.limit, 'pick-member');
  t.end();
});

/** Every kernel's source, as one text. */
const sources = (r: Run) =>
  JSON.stringify(codegenPlan(r.value.plan, r.value.program, r.ctx).value.code);

test('2220: an index computed from numbers known now reads the member', t => {
  const list = { id: 'L', source: 'L := [ a, 2 * a, 3 * a, 4 * a ]' };
  const r = run([
    slider('a', 'a := 1'),
    list,
    { id: 'M', source: 'M := [ L[2 * u + k] : u in 0..1, k in 0..1 ]' },
    { id: 'c', source: 'y = M[0] + 10 * M[3] + x' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const at = curveAt(r, 'c', { a: 2 }, 0.5);
  t.equal(at.reference, 82.5);
  t.equal(at.generated, 82.5);
  t.notOk(/_g\d+ = \d/.test(sources(r)), 'no member is looked up at a number');

  // Off the list there is no value, as at an index that runs.
  const off = run([
    slider('a', 'a := 1'),
    list,
    { id: 'M', source: 'M := [ L[k - 1] : k in 0..2 ]' },
    { id: 'c', source: 'y = M[0] + x' },
  ]);
  t.deepEqual(problems(off), [], 'off the list: no problems');
  t.ok(Number.isNaN(curveAt(off, 'c', { a: 2 }, 0).generated), 'off the list: NaN');
  t.end();
});

test('2220: lists built one from another are computed once, not once per read', t => {
  // Min-max squaring: the widest step of the best path between two points.
  const n = 5;
  const at = [0, 1, 3, 4, 9];
  const squared = (k: number): CellInput => ({
    id: `U${k}`,
    source: `U${k} := [ min([ max(U${k - 1}[${n} * u + k], U${k - 1}[${n} * k + v]) : k in 0..${n - 1} ]) : u in 0..${n - 1}, v in 0..${n - 1} ]`,
  });
  const program = (levels: number) =>
    run([
      ...at.map((p, i) => slider(`p${i}`, `p${i} := ${p}`)),
      { id: 'P', source: `P := [${at.map((_, i) => `p${i}`).join(', ')}]` },
      { id: 'U0', source: `U0 := [ abs(P[u] - P[v]) : u in 0..${n - 1}, v in 0..${n - 1} ]` },
      ...Array.from({ length: levels }, (_, i) => squared(i + 1)),
      {
        id: 'c',
        source: `y = ${Array.from({ length: n * n }, (_, i) => `x^${i} * U${levels}[${i}]`).join(' + ')}`,
      },
    ]);
  // The same, by hand.
  const byHand = (p: readonly number[], levels: number) => {
    let d = p.flatMap(a => p.map(b => Math.abs(a - b)));
    for (let l = 0; l < levels; l++) {
      d = d.map((_, i) =>
        Math.min(...p.map((_, k) => Math.max(d[n * Math.floor(i / n) + k], d[n * k + (i % n)])))
      );
    }
    return d.reduce((a, b) => a + b, 0);
  };
  const r = program(4);
  t.deepEqual(problems(r), [], 'no problems');
  for (const p of [at, [5, 1, 3, 10, 9]]) {
    const v = curveAt(r, 'c', Object.fromEntries(p.map((x, i) => [`p${i}`, x])), 1);
    t.equal(v.reference, byHand(p, 4), `reference at ${p}`);
    t.equal(v.generated, byHand(p, 4), `generated at ${p}`);
  }
  const [two, four] = [sources(program(2)).length, sources(r).length];
  t.ok(four < 2.5 * two, `code grows with the lists, not with the paths: ${two}, then ${four}`);
  t.end();
});

test('2220: a member of a list a slider filters is found in one pass', t => {
  const r = run([
    slider('n', 'n := 4', 0, 100),
    { id: 'L', source: 'L := [ k^2 : k in 0..50, k < n, mod(k, 2) == 1 ]' },
    slider('q', 'q := 1'),
    { id: 'c', source: 'y = L[q] + x' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  for (const [n, i, want] of [
    [4, 0, 1],
    [4, 1, 9],
    [4, 2, NaN],
    [51, 24, 49 ** 2],
    [0, 0, NaN],
  ]) {
    const v = curveAt(r, 'c', { n, q: i }, 0);
    t.ok(
      Object.is(v.generated, want) && Object.is(v.reference, want),
      `n = ${n}: L[${i}] is ${want}`
    );
  }
  const source = Object.values(codegenPlan(r.value.plan, r.value.program, r.ctx).value.code)
    .map(c => (c?.kind === 'js' ? c.source : ''))
    .join('\n');
  // A loop inside another is indented under its `for`.
  const nested = /^( *)for \([^\n]*\n(?:\1 +[^\n]*\n)*?\1 +for \(/m.test(source);
  t.ok(/for \(/.test(source), 'a loop finds it');
  t.notOk(nested, 'no loop inside a loop');
  t.end();
});
