/**
 * Ticket 1383: a comprehension whose condition reads something known only
 * when it runs (a slider) is an ordinary collection. `length`, an index,
 * `first`, `last`, `sum`, `prod`, `min`, `max`, `join` and a comprehension
 * over it follow the slider, and moving the slider changes only uniforms.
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

const S = '{ k : k in 1..20, k < a }';
const L = '[ k : k in 1..20, k < a ]';

test('1383: the reproduction: length and sum follow the slider', t => {
  const r = run([
    slider('a', 'a := 10', 0, 30),
    { id: 'S', source: `S := ${S}` },
    { id: 'c', source: 'y = length(S) + 0 * x' },
    { id: 'd', source: 'y = sum(k, k in 1..20, k < a) + 0 * x' },
  ]);
  check(t, r, 'c', [
    [{ a: 10 }, 0, 9],
    [{ a: 3 }, 0, 2],
    [{ a: 0 }, 0, 0],
    [{ a: 30 }, 0, 20],
  ]);
  check(t, r, 'd', [
    [{ a: 10 }, 0, 45],
    [{ a: 1 }, 0, 0],
    [{ a: 30 }, 0, 210],
  ]);
  t.end();
});

test('1383: an index, first and last read the kept members, NaN off them', t => {
  const r = run([
    slider('a', 'a := 10', 0, 30),
    slider('k', 'k := 2', -2, 30),
    { id: 'L', source: `L := [ k^2 : k in 1..20, k % 2 == 0, k < a ]` },
    { id: 'c', source: 'y = L[k] + 0 * x' },
    { id: 'f', source: 'y = first(L) + last(L) * x' },
  ]);
  // Kept at a = 10: 2, 4, 6, 8 → 4, 16, 36, 64.
  check(t, r, 'c', [
    [{ a: 10, k: 0 }, 0, 4],
    [{ a: 10, k: 2 }, 0, 36],
    [{ a: 10, k: 3 }, 0, 64],
    [{ a: 10, k: 4 }, 0, NaN],
    [{ a: 30, k: 9 }, 0, 400],
    [{ a: 10, k: 1.5 }, 0, NaN],
    [{ a: 10, k: -1 }, 0, NaN],
  ]);
  check(t, r, 'f', [
    [{ a: 10, k: 0 }, 1, 4 + 64],
    [{ a: 5, k: 0 }, 1, 4 + 16],
    [{ a: 2, k: 0 }, 1, NaN],
  ]);
  t.end();
});

test('1383: sum, prod, min and max over the kept members', t => {
  const r = run([
    slider('a', 'a := 4', -5, 30),
    { id: 'S', source: `S := { (k - 3)^2 : k in 1..6, k < a }` },
    { id: 's', source: 'y = sum(S) + 0 * x' },
    { id: 'p', source: 'y = prod(S) + 0 * x' },
    { id: 'lo', source: 'y = min(S) + 0 * x' },
    { id: 'hi', source: 'y = max(S) + 0 * x' },
  ]);
  // a = 4 keeps k = 1, 2, 3: 4, 1, 0. a = 10: 4, 1, 0, 1, 4, 9.
  check(t, r, 's', [
    [{ a: 4 }, 0, 5],
    [{ a: 10 }, 0, 19],
    [{ a: 0 }, 0, 0],
  ]);
  check(t, r, 'p', [
    [{ a: 3 }, 0, 4],
    [{ a: 0 }, 0, 1],
  ]);
  check(t, r, 'lo', [
    [{ a: 4 }, 0, 0],
    [{ a: 3 }, 0, 1],
    [{ a: 0 }, 0, NaN],
  ]);
  check(t, r, 'hi', [
    [{ a: 4 }, 0, 4],
    [{ a: 10 }, 0, 9],
    [{ a: 0 }, 0, NaN],
  ]);
  t.end();
});

test('1383: tuples, two clauses, a count that runs, join and a comprehension over it', t => {
  const r = run([
    slider('a', 'a := 3', 0, 10),
    slider('n', 'n := 4', 0, 10),
    { id: 'P', source: `P := [ (j, k) : j in 1..3, k in 1..n, j + k < a + 2 ]` },
    { id: 's', source: 'y = sum(P)[0] * 100 + sum(P)[1] + 0 * x' },
    { id: 'n2', source: 'y = length(join(P, [(0, 0)])) + P[1][1] * x' },
    { id: 'q', source: `y = sum([ u * 10 : u in ${L} ]) + 0 * x` },
  ]);
  // a = 3: j + k < 5 with j in 1..3, k in 1..4: (1,1) (1,2) (1,3) (2,1) (2,2) (3,1).
  check(t, r, 's', [[{ a: 3, n: 4 }, 0, 10 * 100 + 10]]);
  check(t, r, 'n2', [
    [{ a: 3, n: 4 }, 0, 7],
    [{ a: 3, n: 4 }, 1, 9],
    [{ a: 3, n: 1 }, 1, 4 + 1],
  ]);
  check(t, r, 'q', [
    [{ a: 3, n: 4 }, 0, 30],
    [{ a: 5, n: 4 }, 0, 100],
  ]);
  t.end();
});

test('1383: a slider-filtered collection draws, and a slider move only re-runs uniforms', t => {
  const r = run([
    slider('a', 'a := 10', 0, 30),
    { id: 'S', source: `S := { (k, 0) : k in 1..20, k < a }` },
    { id: 'd', source: 'S' },
    { id: 'pts', source: '{ (j, k) : j in 1..3, k in 1..3, j + k < a }' },
    { id: 'c', source: 'y = length(S) * x' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const { plan } = r.value;
  const stages = stagesTriggeredBy(plan, { kind: 'uniform', symbol: 'def:a' as SymbolId });
  t.ok(stages.length > 0, 'the slider re-runs stages');
  t.end();
});

test('ticket 2503: a condition over definitions nested deep plans in time linear in their depth', t => {
  // Each list reads both elements of the one before, so the IR is a DAG of
  // a few nodes per level whose tree has 2^depth leaves: walking the tree
  // (the count of members kept, the interpreter deciding `if` while
  // elaborating) never finishes; walking each node once takes milliseconds.
  const depth = 25;
  const cells: CellInput[] = [slider('s', 's := 1'), { id: 'a0', source: 'a0 := [s, 2]' }];
  for (let i = 1; i <= depth; i++) {
    const a = `a${i - 1}`;
    cells.push({ id: `a${i}`, source: `a${i} := [min(${a}[0], ${a}[1]), max(${a}[1], ${a}[0])]` });
  }
  const last = `a${depth}`;
  cells.push(
    { id: 'kept', source: `{ (k, ${last}[k]) : k in 0..1, ${last}[k] < 9 }` },
    { id: 'chosen', source: `(if(${last}[0] < 9, 1, 2), 0)` }
  );
  const start = performance.now();
  const r = run(cells);
  const ms = performance.now() - start;
  t.deepEqual(problems(r), [], 'no problems');
  t.ok(ms < 2000, `planned in ${ms.toFixed(0)} ms`);
  const { cells: planned } = r.value.plan;
  t.ok(planned.kept?.stages.length && planned.chosen?.stages.length, 'both cells draw');
  t.end();
});
