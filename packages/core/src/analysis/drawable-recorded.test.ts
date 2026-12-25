/**
 * Ticket 0053: the analysis layer's `inferDrawables` (docs/compiler.md
 * §2.8) against what the old planner's `inferDrawable` (ticket 0035)
 * drew on its own test inputs. The docs corpus gets the same comparison
 * in packages/docs/test/drawable-equivalence.test.ts, with the extended library loaded.
 *
 * Ticket 0060 deleted the planner. Its side is recorded in
 * `recorded/drawables.json` (per case, per cell: the drawing, its error
 * messages, its drawable problems), written from the last commit that
 * had the planner. Change an entry only for an intended change, naming
 * its ticket (ticket 1005: `ineq`, `and` and `not` are regions).
 *
 * Equal means: the same kind, reason, axes and dependent/independent
 * names for every cell, and the same drawable problem diagnostics. One
 * difference is allowed and reported as a comment: the old planner
 * left an unknown callee to codegen and still inferred a drawing, while
 * `resolve` excludes the cell. Both report an error for that cell.
 *
 * Intended differences are listed in `CHANGED` with both drawings, and
 * asserted exactly.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze } from './analyze.js';
import { EXCLUDED_REASON, type Drawable as NewDrawable } from './drawable.js';
import type { SymbolTable } from './symbols.js';

interface Case {
  cells: Record<string, string>;
  axes?: string[];
  complex?: string | null;
  /** Cells whose drawing differs on purpose: both sides, and the new problems. */
  changed?: Record<string, Changed>;
}

interface Changed {
  why: string;
  old: Summary;
  new: Summary;
  /** The new pipeline's drawable problems (`key` form). */
  problems: string[];
}

/** Ticket 0333: a real value read through `z` is a scalar field, like `x * y`. */
const REAL_OF_Z: Changed = {
  why: 'ticket 0333: real, so a scalar field (0268 had kept the complex field)',
  old: { kind: 'complex-field', reason: 'a complex expression over the plane (via z)' },
  new: { kind: 'scalar-field', reason: 'a real expression in both x and y' },
  problems: [],
};

/** Tickets 0053/0268: an equation between real values of `z` is typed real, so a curve. */
const REAL_EQ_OF_Z: Changed = {
  why: 'ticket 0053: sides typed real, so an implicit curve where the planner gave an error',
  old: { kind: 'none', reason: 'an equation with a complex side is not drawn' },
  new: {
    kind: 'implicit-curve',
    reason: 'an equation between real expressions in x and y',
    axes: ['x', 'y'],
  },
  problems: [],
};

/** Ticket 0213 (D30 §4): a right-hand side whose imaginary part is never 0 says so. */
const NEVER_REAL_RHS: Changed = {
  why: 'ticket 0213: a never-real right-hand side names the value and its imaginary part',
  old: { kind: 'none', reason: 'x is real but the right-hand side is complex' },
  new: {
    kind: 'none',
    reason: 'x is real but `i` is never real (its imaginary part is always 1)',
  },
  problems: ['error/type'],
};

/** Ticket 1348 (D54 §1): a lone complex number is a point. */
const LONE_COMPLEX: Changed = {
  why: 'ticket 1348, D54 §1: a lone complex number is a point',
  old: { kind: 'none', reason: 'a complex constant is not drawn' },
  new: { kind: 'point', reason: 'a point (a complex number)' },
  problems: [],
};

/** Ticket 1348 (D54 §1): a value that reads one axis is drawn. */
const ONE_AXIS = 'ticket 1348, D54 §1: a value that reads one axis is drawn';
const COMPLEX_IN_X: Changed = {
  why: ONE_AXIS,
  old: { kind: 'none', reason: 'a complex expression in x alone is not drawn' },
  new: { kind: 'complex-field', reason: 'a complex expression in x' },
  problems: [],
};
function graphOver(axis: string, old: string): Changed {
  return {
    why: ONE_AXIS,
    old: { kind: 'none', reason: old },
    new: {
      kind: 'explicit-curve',
      reason: `a real expression in ${axis} is drawn as \`x = …\``,
      independent: axis,
      dependent: 'x',
      independentAxis: 1,
    },
    problems: [],
  };
}

/**
 * Every program the planner's drawable, complex-field and planner tests
 * plan, plus the edge cases of compiler.md §2.8's table.
 */
const CASES: Case[] = [
  // inputs of the deleted planner/inference/drawable.test.ts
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
  },
  {
    cells: { a: 'a := 1 + 2i', c: 'y = a * x', yonly: 'sin(y)', eq: '3 = 4' },
    changed: {
      yonly: graphOver(
        'y',
        'a real expression in y alone is not drawn; write `x = …` for a curve over y'
      ),
    },
  },
  { cells: { bad: 'y = nope * x' } },
  { cells: { c: 'v = sin(u)', d: 'cos(u)' }, axes: ['u', 'v'], complex: null },
  // inputs of the deleted planner/complex-field-plan.test.ts
  { cells: { f: '(z - 1) / (z + 1)' } },
  { cells: { a: 'a := -1 + 0.5i', f: '(z - a) / (z + a)' } },
  { cells: { f: 'z * z', c: 'y = sin(x)' } },
  { cells: { f: 'z * z', g: 'z ** 3' } },
  { cells: { f: 'x + 1i * y' } },
  { cells: { c: 'y = sin(x)', s: 'sin(x)' } },
  { cells: { b: 'b := 0.5', f: '(z * z - b * i) / (z * z + 1)' } },
  { cells: { f: 'floor(z)', c: 'y = x' } },
  // compiler.md §2.8 rows and their edges
  { cells: { yx: 'y = x', xy: 'x = y', both: 'y = y + x', sides: 'sin(x) = y' } },
  {
    cells: { a: 'a := 2', rel: 'a = x', cx: 'x = 1i', zc: 'z = 1' },
    changed: { cx: NEVER_REAL_RHS },
  },
  {
    cells: { cz: '1i', cx: 'x * 1i', both: 'x * y + 1', and: 'x < 1 && y < 1', not: '!(x < 1)' },
    changed: { cz: LONE_COMPLEX, cx: COMPLEX_IN_X },
  },
  // inputs of the deleted planner/logical-operators.test.ts
  { cells: { a: 'y = (x > 0 && x < 1)', o: 'y = (x > 0 || x < -1)', c: 'y = x > 0' } },
  { cells: { w: 'w := x + 1', c: 'y = w * w', s: 'w * y' } },
  { cells: { z: 'z := 2', c: 'z * x' } },
  {
    cells: { c: 'sin(x)', d: 'v' },
    axes: ['x', 'v'],
    complex: 'w',
    changed: {
      d: graphOver(
        'v',
        'a real expression in v alone is not drawn; write `x = …` for a curve over v'
      ),
    },
  },
  // tickets 0268/0333: real functions of z
  {
    cells: {
      a: 'abs(z)',
      r: 're(z)',
      g: 'arg(z)',
      i: 'im(z)',
      w: 'w := abs(z)',
      u: 'w * 2',
      sc: 'x * y',
      eq: 'abs(z) = 1',
      rz: 'y = re(z)',
    },
    changed: {
      a: REAL_OF_Z,
      r: REAL_OF_Z,
      g: REAL_OF_Z,
      i: REAL_OF_Z,
      u: REAL_OF_Z,
      eq: REAL_EQ_OF_Z,
      rz: REAL_EQ_OF_Z,
    },
  },
];

function libraries(): OperationRegistry {
  const ops = new OperationRegistry();
  ops.registerLibrary(createBuiltinRealLibrary());
  ops.registerLibrary(createComplexLibrary());
  return ops;
}

/** A drawing as names, comparable across the two pipelines. */
interface Summary {
  kind: string;
  reason: string;
  independent?: string;
  dependent?: string;
  independentAxis?: number;
  axes?: string[];
}

/** What the planner gave one cell: its drawing, error messages and drawable problems. */
interface Recorded {
  drawing: Summary;
  errors: string[];
  problems: string[];
}

const RECORDED = JSON.parse(
  readFileSync(new URL('./recorded/drawables.json', import.meta.url), 'utf8')
) as Record<string, Record<string, Recorded | null>>;

/** The case's key in the recorded file. */
function caseKey(c: Case): string {
  let k = Object.entries(c.cells)
    .map(([id, s]) => `${id}: ${s}`)
    .join('; ');
  if (c.axes) k += ` | axes ${c.axes.join(',')}`;
  if (c.complex !== undefined) k += ` | complex ${c.complex}`;
  return k;
}

function newSummary(d: NewDrawable, symbols: SymbolTable): Summary {
  const n = (id: Parameters<SymbolTable['get']>[0]) => symbols.get(id).name;
  switch (d.kind) {
    case 'explicit-curve':
      return {
        kind: d.kind,
        reason: d.reason,
        independent: n(d.independent),
        dependent: n(d.dependent),
        independentAxis: d.independentAxis,
      };
    case 'implicit-curve':
      return { kind: d.kind, reason: d.reason, axes: d.axes.map(n) };
    default:
      return { kind: d.kind, reason: d.reason };
  }
}

/** The diagnostics drawable inference itself produces (not `info`, not display.type). */
const isDrawableProblem = (d: { severity: string; phase: string }) =>
  (d.phase === 'type' && d.severity === 'error') ||
  (d.phase === 'plan' && d.severity === 'warning');

/** What a problem is, without its wording, which is free to improve. */
const key = (d: { severity: string; phase: string }) => `${d.severity}/${d.phase}`;
const recordedKey = (problem: string) => problem.split(':')[0];

function compare(t: test.Test, c: Case): void {
  const registry = libraries();
  const recorded = RECORDED[caseKey(c)];
  if (!recorded) {
    t.fail(`${caseKey(c)}: no recorded drawings`);
    return;
  }
  const fresh = analyze(
    {
      cells: Object.entries(c.cells).map(([id, source]) => ({ id, source })),
      axes: c.axes ?? ['x', 'y'],
      complex: c.complex === undefined ? 'z' : c.complex,
    },
    { registry }
  );

  for (const [id, src] of Object.entries(c.cells)) {
    const label = `\`${src}\``;
    const old = recorded[id];
    const after = fresh.value.drawings.get(id)?.drawable;
    if (!old || !after) {
      t.fail(`${label}: a drawing from each pipeline (old ${!!old}, new ${!!after})`);
      continue;
    }
    const before = old.drawing;
    if (after.reason === EXCLUDED_REASON && before.reason !== EXCLUDED_REASON) {
      // The old planner reported this cell's error later (codegen).
      t.ok(
        old.errors.length > 0,
        `${label}: excluded by the new pipeline, an error in the old one`
      );
      t.comment(`${label}: old drew ${before.kind}, then: ${old.errors.join('; ')}`);
      continue;
    }
    const changed = c.changed?.[id];
    if (changed) {
      t.deepEqual(before, changed.old, `${label}: the planner drew ${before.kind}`);
      t.deepEqual(
        newSummary(after, fresh.value.symbols),
        changed.new,
        `${label}: now ${after.kind} (${changed.why})`
      );
      const problems = fresh.diagnostics
        .filter(d => d.cellId === id && isDrawableProblem(d))
        .map(key);
      t.deepEqual(problems, changed.problems, `${label}: the new problems`);
      continue;
    }
    t.deepEqual(
      newSummary(after, fresh.value.symbols),
      before,
      `${label}: ${after.kind}, "${after.reason}"`
    );
    const newProblems = fresh.diagnostics
      .filter(d => d.cellId === id && isDrawableProblem(d))
      .map(key)
      .sort();
    t.deepEqual(newProblems, old.problems.map(recordedKey).sort(), `${label}: the same problems`);
  }
}

test("drawable equivalence: inferDrawables matches the planner's recorded drawings", t => {
  for (const c of CASES) compare(t, c);
  t.end();
});
