/**
 * Ticket 2264: an equation or an explicit curve lifted over a list or a
 * set written in the cell itself (`x^2 + y^2 = {1, 2, 4}`, D53 §7, D54
 * §1) draws one curve per member. The member's uniform slot was named by
 * the collection's source text, which is not an identifier, so the
 * stage's generated code did not parse.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator } from './evaluator.js';
import { loadContour } from './contour-load.js';

await loadContour();

const ctx = { registry: composeRegistry([]) };
const view = { ranges: { [symbolId('axis:x')]: [-3, 3], [symbolId('axis:y')]: [-3, 3] } } as const;

function evaluate(value: string, extra: CellInput[] = []) {
  const compiled = compileProgram(
    { cells: [...extra, { id: 'c', source: value }], axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  const ev = createEvaluator(compiled.value, ctx);
  const stage = compiled.value.plan.cells.c.stages[0];
  return { compiled, ev, stage };
}

/** Which of `radii` each contour point lies on; throws on a point on none. */
function radiiDrawn(xs: Float64Array, ys: Float64Array, radii: readonly number[]): Set<number> {
  const hit = new Set<number>();
  for (let i = 0; i < xs.length; i++) {
    const r = Math.hypot(xs[i], ys[i]);
    const on = radii.find(k => Math.abs(r - k) < 1e-2);
    if (on === undefined) throw new Error(`a point at radius ${r}`);
    hit.add(on);
  }
  return hit;
}

const circles: [string, CellInput[], number[]][] = [
  ['x^2 + y^2 = {1, 2, 4}', [], [1, 2, 4]],
  ['x^2 + y^2 = [1, 2, 4]', [], [1, 2, 4]],
  ['x^2 + y^2 - {1, 2, 4} = 0', [], [1, 2, 4]],
  ['f(x, y) = {1, 4}', [{ id: 'f', source: 'f(x, y) := x^2 + y^2' }], [1, 4]],
  ['x^2 + y^2 = {1, 2} + [1, 2]', [], [2, 3, 4]],
];

for (const [value, extra, squares] of circles) {
  test(`written collection: \`${value}\` draws a circle per member`, t => {
    const { compiled, ev, stage } = evaluate(value, extra);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
      [],
      'plans with no problem'
    );
    t.deepEqual(
      ev.diagnostics.map(d => d.message),
      [],
      'the stage compiles'
    );
    const contour = ev.run(ev.all(), view).contours[stage];
    const radii = squares.map(Math.sqrt);
    t.deepEqual(
      [...radiiDrawn(contour.xs, contour.ys, radii)].sort((p, q) => p - q),
      radii,
      'every member drawn'
    );
    t.end();
  });
}

for (const value of ['y = {1, 2} * x', 'y = [1, 2] * x']) {
  test(`written collection: \`${value}\` draws a line per member`, t => {
    const { compiled, ev, stage } = evaluate(value);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
      [],
      'plans with no problem'
    );
    t.deepEqual(
      ev.diagnostics.map(d => d.message),
      [],
      'the stage compiles'
    );
    const curve = ev.run(ev.all(), view).curves[stage];
    const slopes = new Set<number>();
    for (let i = 0; i < curve.xs.length; i++) {
      if (Math.abs(curve.xs[i]) < 1e-9 || !Number.isFinite(curve.ys[i])) continue;
      slopes.add(Math.round((curve.ys[i] / curve.xs[i]) * 1e6) / 1e6);
    }
    t.deepEqual(
      [...slopes].sort((p, q) => p - q),
      [1, 2],
      'a line of slope 1 and of slope 2'
    );
    t.end();
  });
}

test('written collection: a member read from a slider follows it', t => {
  const a = symbolId('def:a');
  const { ev, stage } = evaluate('x^2 + y^2 = {1, a}', [
    { id: 'a', source: 'a := 4', slider: { min: 1, max: 9 } },
  ]);
  t.deepEqual(
    ev.diagnostics.map(d => d.message),
    [],
    'the stage compiles'
  );
  const first = ev.run(ev.all(), view).contours[stage];
  t.deepEqual(
    [...radiiDrawn(first.xs, first.ys, [1, 2])].sort((p, q) => p - q),
    [1, 2],
    'radii 1 and 2'
  );
  const rerun = ev.setUniform(a, 2.25);
  t.ok(rerun.includes(stage), 'the slider re-runs the contour');
  const second = ev.run(rerun, view).contours[stage];
  t.deepEqual(
    [...radiiDrawn(second.xs, second.ys, [1, 1.5])].sort((p, q) => p - q),
    [1, 1.5],
    'radii 1 and 1.5'
  );
  t.end();
});

// A graph lifted over a comprehension whose members read the axes
// (ticket 2540): member `i` is a formula, not a number to list, over
// several clauses, over written lists and sets, and where a condition
// removed members. Each case lists the (k, a) of the curves `a sin(x - k)`.
const grid = (ks: number[], as: number[], keep = (_k: number, _a: number) => true) =>
  ks.flatMap(k => as.filter(a => keep(k, a)).map(a => [k, a] as const));
const lifted: [string, (readonly [number, number])[]][] = [
  ['y = {a * sin(x - k) : k in 1..3, a in 1..3}', grid([1, 2, 3], [1, 2, 3])],
  ['y = [a * sin(x - k) : k in 1..3, a in 1..3]', grid([1, 2, 3], [1, 2, 3])],
  ['y = {a * sin(x - k) : k in [1, 2, 3], a in [4, 5, 6]}', grid([1, 2, 3], [4, 5, 6])],
  ['y = {a * sin(x - k) : k in {1, 2, 3}, a in {4, 5, 6}}', grid([1, 2, 3], [4, 5, 6])],
  ['y = {a * sin(x - k) : k in [1, 2, 3], a in 1..2}', grid([1, 2, 3], [1, 2])],
  ['y = {sin(x - k) : k in [1, 2, 3]}', grid([1, 2, 3], [1])],
  ['y = {sin(x - k) : k in 1..5, k != 3}', grid([1, 2, 4, 5], [1])],
  [
    'y = {a * sin(x - k) : k in 1..3, a in 1..3, a != k}',
    grid([1, 2, 3], [1, 2, 3], (k, a) => a !== k),
  ],
  [
    'y = {a * sin(x - k) : k in [1, 2, 3], a in [4, 5, 6], a > k + 3}',
    grid([1, 2, 3], [4, 5, 6], (k, a) => a > k + 3),
  ],
];

for (const [value, pairs] of lifted) {
  test(`written collection: \`${value}\` draws a curve per member`, t => {
    const { compiled, ev, stage } = evaluate(value);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
      [],
      'plans with no problem'
    );
    t.deepEqual(
      ev.diagnostics.map(d => d.message),
      [],
      'the stage compiles'
    );
    const curve = ev.run(ev.all(), view).curves[stage];
    // Every point lies on a wanted curve, and each wanted curve has a
    // point on no other: no member is missing and none is extra.
    const all = grid([1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6]);
    const hit = new Set<string>();
    for (let i = 0; i < curve.xs.length; i++) {
      const [x, y] = [curve.xs[i], curve.ys[i]];
      if (!Number.isFinite(y)) continue;
      const on = all.filter(([k, a]) => Math.abs(a * Math.sin(x - k) - y) < 1e-6);
      if (on.length === 1) hit.add(on[0].join(','));
    }
    t.deepEqual(
      [...hit].sort(),
      pairs.map(p => p.join(',')).sort(),
      'each member drawn, and nothing else'
    );
    t.end();
  });
}
