/**
 * Ticket 2786 (D68 L5): an interval may be written from its upper end, or
 * in two parts, and the near misses beside it say what to write.
 */

import test from 'tape';
import { createMath } from '../api/math.js';
import { toLatex } from '../compiler/latex.js';
import { serialize } from '../parser/serialize.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { codegenPlan } from '../compiler/stage-codegen.js';
import { analyzeAndPlan } from './analyze.js';

function plan(source: string, others: readonly string[] = []) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const ctx = { registry };
  const cells = [source, ...others].map((s, k) => ({ id: k === 0 ? 'c' : `d${k}`, source: s }));
  const { value, diagnostics } = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const { code } = codegenPlan(value.plan, value.program, ctx).value;
  const { drawing } = value.plan.cells.c;
  return {
    drawing: { kind: drawing.drawable.kind, reason: drawing.drawable.reason, code },
    kind: drawing.drawable.kind,
    reason: drawing.drawable.reason,
    errors: diagnostics.filter(d => d.severity === 'error'),
  };
}

const SAME: readonly (readonly [string, string])[] = [
  ['{ (t, t^2) : 1 >= t >= 0 }', '{ (t, t^2) : 0 <= t <= 1 }'],
  ['{ (t, t^2) : 0 <= t, t <= 1 }', '{ (t, t^2) : 0 <= t <= 1 }'],
  ['{ (t, t^2) : t <= 1, 0 <= t }', '{ (t, t^2) : 0 <= t <= 1 }'],
  ['{ (t, t^2) : 0 <= t && t <= 1 }', '{ (t, t^2) : 0 <= t <= 1 }'],
  ['{ (t, t^2) : t >= 0 && 1 >= t }', '{ (t, t^2) : 0 <= t <= 1 }'],
  ['{ (x, y) : 0 <= x <= 1 && 0 <= y <= x }', '{ (x, y) : 0 <= x <= 1, 0 <= y <= x }'],
  // Each end stays open or closed.
  ['{ (t, 1/t) : 1 >= t > 0 }', '{ (t, 1/t) : 0 < t <= 1 }'],
  ['{ (t, t) : 1 > t >= 0 }', '{ (t, t) : 0 <= t < 1 }'],
  ['{ (t, t) : 0 < t, t <= 1 }', '{ (t, t) : 0 < t <= 1 }'],
  ['{ (t, t) : 1 > t && 0 <= t }', '{ (t, t) : 0 <= t < 1 }'],
  // The first of each end binds; the rest are conditions.
  ['{ (t, t) : 0 <= t, 1 <= t, t <= 2 }', '{ (t, t) : 0 <= t <= 2, 1 <= t }'],
  // Beside other clauses, and read through a definition.
  ['{ (k, t) : k in 1..3, 0 <= t, t <= k }', '{ (k, t) : k in 1..3, 0 <= t <= k }'],
  ['{ p : 0 <= t, t <= 1, p := (t, t) }', '{ p : 0 <= t <= 1, p := (t, t) }'],
  ['[ (t, t) : 0 <= t && t <= 1 ]', '[ (t, t) : 0 <= t <= 1 ]'],
];

test('2786: each way of writing an interval plans as `lo <= t <= hi` does', t => {
  for (const [written, canonical] of SAME) {
    const [a, b] = [plan(written), plan(canonical)];
    t.deepEqual(a.errors, [], written);
    t.notEqual(a.kind, 'none', `${written}: draws`);
    t.deepEqual(a.drawing, b.drawing, `${written}: as ${canonical}`);
  }
  t.end();
});

test('2786: what was written is what prints', t => {
  const math = createMath();
  for (const [written, tex] of [
    ['{ (t, t) : 1 >= t > 0 }', '1 \\ge t > 0'],
    ['{ (t, t) : 0 <= t <= 1 && 0 <= s <= t }', '\\land'],
    // TeX prints two bounds on one name as a chain, as anywhere.
    ['{ (t, t) : 0 <= t, t <= 1 }', '0 \\le t \\le 1'],
  ]) {
    t.equal(serialize(math.parse(written)), written, written);
    const printed = toLatex(math.parse(written));
    t.ok(printed.includes(tex), `${written}: ${printed}`);
  }
  t.end();
});

test('2786: two parts bind only a name nothing else defines', t => {
  const defined = plan('{ (s, t) : 0 <= s <= 1, 0 <= t, t <= 1 }', ['t := 0.5']);
  t.equal(defined.kind, 'parametric-curve', 'with `t` a cell, they are conditions');
  t.match(defined.reason, /over 0 <= s <= 1/, defined.reason);
  t.equal(plan('{ (x, y) : x > -1, x < 1 }').kind, 'condition-region', 'an axis is defined');
  const bound = plan('{ (k, 1) : k in 1..9, 2 <= k, k <= 5 }');
  t.equal(bound.kind, 'point-set', 'so is a name the comprehension binds');
  t.end();
});

test('2786: one end asks for the other', t => {
  const [lower] = plan('{ (t, t^2) : 0 <= t }').errors;
  t.equal(lower?.code, 'interval-end');
  t.match(lower?.message ?? '', /`t` has no upper end/);
  t.deepEqual(lower?.range, [13, 19], 'at the end it has');
  t.match(plan('{ (t, t^2) : t <= 1 }').errors[0]?.message ?? '', /`t` has no lower end/);
  // `||` separates nothing.
  t.equal(plan('{ (t, t) : 0 <= t || t <= 1 }').errors[0]?.code, 'undefined-name');
  // A name only a condition reads is one somebody forgot to define.
  const forgotten = plan('{ (k, 1) : k in 1..9, k < n }').errors;
  t.deepEqual(
    forgotten.map(d => d.code),
    ['undefined-name'],
    'not an interval of `n`'
  );
  t.end();
});

test('2786: near misses in the axes say what to write', t => {
  const said = (source: string, others: string[] = []) => {
    const { errors } = plan(source, others);
    t.equal(errors.length, 1, `${source}: one error`);
    return errors[0]?.message ?? '';
  };
  t.match(said('{ (x^2, y) : y < x }'), /give `x` and `y` a range/);
  t.match(said('{ (x^2, y) : 0 <= x <= 1, y < x }'), /give `y` a range/);
  t.match(said('{ (x^2, y) }'), /give `x` and `y` a range/);
  t.match(said('(y, -x)'), /vector field/);
  t.match(said('F(x, y)', ['F(x, y) := (y, -x)']), /vector field/);
  const grid = /`(\{.*\})`/.exec(said('(y, -x)'))?.[1] ?? '';
  t.deepEqual(plan(grid).errors, [], `${grid} draws`);

  const [equal] = plan('(x + 1) == y').errors;
  t.match(equal?.message ?? '', /for the curve, write `x \+ 1 = y`/);
  t.deepEqual(equal?.fixes?.[0].edits, [{ range: [8, 10], text: '=' }], 'its fix');
  t.end();
});
