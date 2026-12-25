/**
 * Ticket 0054: the analysis layer's `stage` (docs/compiler.md §2.10)
 * against what the old planner decided with `selectStrategy`, the
 * per-cell compile target and, for a field, `shader.uniforms`, on the
 * planner's own test inputs. The docs corpus gets the same comparison in
 * packages/docs/test/staging-equivalence.test.ts, with the extended library loaded.
 *
 * Equal means, per cell:
 *
 * - a complex field compiled to `wgsl` (the planner's per-cell target,
 *   ticket 0036; its `selectStrategy` approach is a stale `cpu-realtime`
 *   that nothing reads) is one `gpu-field` stage of `valueType: 'complex'`, reading the same sliders
 *   (and, with no derived slot, under the same slot ids);
 * - an explicit curve run `cpu-precompute` is one `cpu-sample-curve`
 *   stage over the same independent axis;
 * - a cell that draws nothing because of an error (in any phase: the
 *   planner finds some in codegen that `type` or `capability` find now)
 *   has no stage and an error in both;
 * - a cell that draws nothing without an error has no stage, whatever the
 *   planner chose for it.
 *
 * Two differences are intended and reported as comments
 * (compiler.md §2.10, "Details settled by ticket 0054"): a scalar field is
 * a `gpu-field` stage (the planner chose `cpu-precompute` at the JS
 * target; the plot has no renderer for it either way, ticket 0074), and an
 * implicit curve is a `cpu-contour` stage (ticket 0073; the planner chose
 * `cpu-precompute`).
 *
 * Ticket 0060 deleted the planner. Its side is recorded in
 * `recorded/stages.json` (per case, per cell: its summary below and its
 * shader's uniform slots), written from the last commit that had the
 * planner. Change an entry only for an intended change, naming its ticket
 * (ticket 1005: `ineq`, `and` and `not` are regions).
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import type { Plan, Stage } from './plan.js';
import type { SymbolTable } from './symbols.js';

interface Case {
  cells: Record<string, string>;
  /** Cells declared sliders (D28). */
  sliders?: string[];
  axes?: string[];
  complex?: string | null;
  /** Cells whose stage differs on purpose (ticket 1348, D54 §1): the stage now, and why. */
  changed?: Record<string, { why: string; now: Summary }>;
}

/** D54 §1 (ticket 1348): a value that reads one axis is drawn. */
const ONE_AXIS = 'ticket 1348, D54 §1: a value that reads one axis is drawn';

const CASES: Case[] = [
  // the drawable-equivalence inputs (ticket 0053)
  { cells: { f: 'f(t) := sin(t) / t', m: 'm := 4', g: 'g := sin(x)' } },
  { cells: { eq: 'y = sin(x)', bare: 'sin(x)' } },
  { cells: { c: 'x = cos(y)' } },
  { cells: { curve: 'y = f(x + 1)', f: 'f(t) := exp(-t * t)', k: 'k := 3' } },
  {
    cells: {
      circle: 'x^2 + y^2 = 1',
      field: '1 / z',
      scalar: 'x * y',
      constant: '3 + 4',
      ineq: 'x < 1',
    },
    changed: {
      constant: {
        why: 'ticket 2686, D54 §1: every number is a point of the complex plane',
        now: { stage: 'cpu-points' },
      },
    },
  },
  {
    cells: { a: 'a := 1 + 2i', c: 'y = a * x', yonly: 'sin(y)', eq: '3 = 4' },
    changed: {
      yonly: { why: ONE_AXIS, now: { stage: 'cpu-sample-curve', independent: 'y' } },
    },
  },
  { cells: { bad: 'y = nope * x' } },
  { cells: { c: 'v = sin(u)', d: 'cos(u)' }, axes: ['u', 'v'], complex: null },
  { cells: { f: '(z - 1) / (z + 1)' } },
  { cells: { a: 'a := -1 + 0.5i', f: '(z - a) / (z + a)' } },
  { cells: { f: 'z * z', c: 'y = sin(x)' } },
  { cells: { f: 'z * z', g: 'z ** 3' } },
  { cells: { f: 'x + 1i * y' } },
  { cells: { b: 'b := 0.5', f: '(z * z - b * i) / (z * z + 1)' } },
  { cells: { f: 'floor(z)', c: 'y = x' } },
  { cells: { yx: 'y = x', xy: 'x = y', both: 'y = y + x', sides: 'sin(x) = y' } },
  { cells: { a: 'a := 2', rel: 'a = x', cx: 'x = 1i', zc: 'z = 1' } },
  {
    cells: { cz: '1i', cx: 'x * 1i', both: 'x * y + 1', and: 'x < 1 && y < 1', not: '!(x < 1)' },
    changed: {
      cz: {
        why: 'ticket 1348, D54 §1: a lone complex number is a point',
        now: { stage: 'cpu-points' },
      },
      cx: {
        why: ONE_AXIS,
        now: { stage: 'gpu-field', valueType: 'complex', sliders: [] },
      },
    },
  },
  { cells: { a: 'y = (x > 0 && x < 1)', o: 'y = (x > 0 || x < -1)', c: 'y = x > 0' } },
  { cells: { w: 'w := x + 1', c: 'y = w * w', s: 'w * y' } },
  {
    cells: { c: 'sin(x)', d: 'v' },
    axes: ['x', 'v'],
    complex: 'w',
    changed: { d: { why: ONE_AXIS, now: { stage: 'cpu-sample-curve', independent: 'v' } } },
  },
  // inputs of the deleted planner/cycles.test.ts
  { cells: { a: 'a := b', b: 'b := a', m: 'm := 3', line: 'y = m * x' } },
  // sliders (D28, ticket 0248)
  { cells: { a: 'a := 0.5', f: '(z - a) / (z + a)' }, sliders: ['a'] },
  {
    cells: { a: 'a := 0.5', b: 'b := 2', f: 'z * z - a', c: 'y = a * sin(b * x)' },
    sliders: ['a', 'b'],
  },
  { cells: { a: 'a := 1', k: 'k := 2 * a', f: 'z / k + a' }, sliders: ['a'] },
  { cells: { a: 'a := 1', f: 'z + 2', c: 'y = x * a' }, sliders: ['a'] },
  { cells: { fn: 'fn := 1', f: 'z * fn' }, sliders: ['fn'] },
];

function libraries(): OperationRegistry {
  const ops = new OperationRegistry();
  ops.registerLibrary(createBuiltinRealLibrary());
  ops.registerLibrary(createComplexLibrary());
  return ops;
}

/** What one cell runs, comparable across the two pipelines. */
type Summary =
  | { stage: 'none' }
  | { stage: 'cpu-sample-curve'; independent: string }
  | { stage: 'gpu-field'; valueType: 'real' | 'complex' | 'boolean'; sliders: string[] }
  | { stage: 'error' }
  | { stage: 'cpu-contour' }
  /** A stage the planner never chose, only under `changed` (ticket 1348). */
  | { stage: Exclude<Stage['kind'], 'cpu-sample-curve' | 'gpu-field' | 'cpu-contour'> };

/** What the planner decided for a cell, and its shader's uniform slots. */
interface Recorded {
  summary: Summary | 'scalar-field' | 'implicit-curve';
  slots: string[];
}

const RECORDED = JSON.parse(
  readFileSync(new URL('./recorded/stages.json', import.meta.url), 'utf8')
) as Record<string, Record<string, Recorded>>;

/** The case's key in the recorded file. */
function caseKey(c: Case): string {
  let k = Object.entries(c.cells)
    .map(([id, s]) => `${id}: ${s}`)
    .join('; ');
  if (c.axes) k += ` | axes ${c.axes.join(',')}`;
  if (c.complex !== undefined) k += ` | complex ${c.complex}`;
  if (c.sliders?.length) k += ` | sliders ${c.sliders.join(',')}`;
  return k;
}

function newSummary(
  plan: Plan,
  symbols: SymbolTable,
  id: string,
  hasError: boolean
): { summary: Summary; stage?: Stage } {
  const cell = plan.cells[id];
  if (!cell || cell.stages.length === 0) {
    // A cell fails by its own diagnostics only (ticket 0282).
    return { summary: { stage: hasError ? 'error' : 'none' } };
  }
  const stage = plan.stages.find(s => s.id === cell.stages[0])!;
  const name = (s: Parameters<SymbolTable['get']>[0]) => symbols.get(s).name;
  const sliders = (s: Stage) =>
    s.triggers
      .flatMap(t => (t.kind === 'uniform' ? t.symbols : []))
      .filter(sym => {
        const x = symbols.get(sym);
        return x.kind === 'definition' && x.slider !== undefined;
      })
      .map(name)
      .sort();
  switch (stage.kind) {
    case 'cpu-sample-curve':
      return { summary: { stage: stage.kind, independent: name(stage.independent) }, stage };
    case 'cpu-contour':
      return { summary: { stage: stage.kind }, stage };
    case 'gpu-field':
      return {
        summary: { stage: stage.kind, valueType: stage.valueType, sliders: sliders(stage) },
        stage,
      };
    default:
      // Compared only where `changed` names it; any other cell fails.
      return { summary: { stage: stage.kind }, stage };
  }
}

function compare(t: test.Test, c: Case): void {
  const registry = libraries();
  const sliders = new Set(c.sliders ?? []);
  const recorded = RECORDED[caseKey(c)];
  if (!recorded) {
    t.fail(`${caseKey(c)}: nothing recorded`);
    return;
  }
  const cells: CellInput[] = Object.entries(c.cells).map(([id, source]) =>
    sliders.has(id) ? { id, source, slider: { min: -10, max: 10 } } : { id, source }
  );
  const fresh = analyzeAndPlan(
    {
      cells,
      axes: c.axes ?? ['x', 'y'],
      complex: c.complex === undefined ? 'z' : c.complex,
    },
    { registry }
  );
  const { plan, program } = fresh.value;

  for (const [id, src] of Object.entries(c.cells)) {
    const label = `\`${src}\``;
    const hasError = fresh.diagnostics.some(d => d.cellId === id && d.severity === 'error');
    const before = recorded[id].summary;
    const { summary: after, stage } = newSummary(plan, program.symbols, id, hasError);
    const changed = c.changed?.[id];
    if (changed) {
      t.deepEqual(after, changed.now, `${label}: now ${after.stage} (${changed.why})`);
      continue;
    }
    if (before === 'scalar-field') {
      t.deepEqual(
        after,
        { stage: 'gpu-field', valueType: 'real', sliders: [] },
        `${label}: a scalar field is a real gpu-field stage`
      );
      t.comment(`${label}: intended: the planner chose cpu-precompute at the JS target`);
      continue;
    }
    if (before === 'implicit-curve') {
      t.deepEqual(after, { stage: 'cpu-contour' }, `${label}: an implicit curve is contoured`);
      t.comment(
        `${label}: intended: the planner chose cpu-precompute; cpu-contour is ticket 0073's`
      );
      continue;
    }
    t.deepEqual(after, before, `${label}: ${after.stage}`);
    // With no derived slot, the uniform struct is the planner's, slot for slot.
    if (stage?.kind === 'gpu-field') {
      const derived = stage.uniforms.some(
        u => plan.slots.find(s => s.id === u)?.source.kind === 'derived'
      );
      const oldSlots = recorded[id].slots;
      if (!derived) t.deepEqual([...stage.uniforms], oldSlots, `${label}: the same uniform slots`);
      else {
        t.comment(
          `${label}: intended: derived slots ${stage.uniforms.join(', ')} (O5); ` +
            `the planner computes ${oldSlots.join(', ')} arithmetic in the shader`
        );
      }
    }
  }
}

test("staging equivalence: stage matches the planner's recorded strategy on its inputs", t => {
  for (const c of CASES) compare(t, c);
  t.end();
});
