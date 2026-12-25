/**
 * Ticket 2785 (D68 L6, L7): in a list with a drawing in it, a point, a
 * curve or a region is taken as its drawing. Each kind is one stage, and
 * the curves of a list are one sweep.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { referenceKernels } from './interpret.js';

const ctx = { registry: composeRegistry([]) };
const VIEW = { ranges: { [symbolId('axis:x')]: [-9, 9], [symbolId('axis:y')]: [-9, 9] } } as const;

/** What cell `c`, the last of `sources`, draws: what each of its stages gives, in order. */
function run(...sources: string[]) {
  const input: ProgramInput = {
    cells: sources.map((source, k) => ({
      id: k === sources.length - 1 ? 'c' : `d${k}`,
      source,
      ...(/^a := /.test(source) ? { slider: { min: 0, max: 3 } } : {}),
    })),
    axes: ['x', 'y'],
    complex: 'z',
  };
  const compiled = compileProgram(input, ctx);
  const { plan } = compiled.value;
  const errors = compiled.diagnostics.filter(d => d.severity !== 'info');
  const { drawable } = plan.cells.c.drawing;
  const stages = plan.stages.filter(s => 'cellId' in s && s.cellId === 'c');
  const byId = new Map(stages.map(s => [s.id, s]));
  const ids = plan.cells.c.stages.filter(id => byId.has(id));
  const read = (ev: ReturnType<typeof createEvaluator>) => {
    const r = ev.run(ev.all(), VIEW);
    return ids.map(id => {
      const drawn = r.drawings[id];
      if (drawn) return { drawing: drawn.drawing, count: drawn.count, values: [...drawn.values] };
      const set = r.sets[id];
      const points = [...set.xs].flatMap((x, k) => [x, set.ys[k]]);
      return { set: set.kind, starts: [0, ...set.breakBefore], points };
    });
  };
  const made = read(createEvaluator(compiled.value, ctx));
  const reference = read(
    createEvaluatorFromKernels(
      plan,
      referenceKernels(plan, analyzeAndPlan(input, ctx).value.program, ctx)
    )
  );
  return {
    errors: errors.map(d => d.message),
    codes: errors.map(d => d.limit ?? d.code),
    drawable,
    kinds: 'kinds' in drawable ? drawable.kinds : undefined,
    made,
    reference,
  };
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;
type Drawn = ReturnType<typeof run>['made'][number];
/** The first and last point of line `k` of a stage's curves. */
const ends = (out: Drawn, k: number): number[] => {
  if (!('points' in out)) return [];
  const from = out.starts![k];
  const to = out.starts![k + 1] ?? out.points!.length / 2;
  return [...out.points!.slice(2 * from, 2 * from + 2), ...out.points!.slice(2 * to - 2, 2 * to)];
};

test('2785: a point beside a drawing is drawn, whatever makes the list', t => {
  const cases: string[][] = [
    ['[(1, 2), circle((1, 2), 0.1)]'],
    ['{(1, 2), circle((1, 2), 0.1)}'],
    ['[1 + 2i, circle(1 + 2i, 0.1)]'],
    ['L := [(1, 2), circle((1, 2), 0.1)]', 'L'],
    ['dot(p) := [p, circle(p, 0.1)]', 'dot((1, 2))'],
    ['join([(1, 2)], [circle((1, 2), 0.1)])'],
    ['[[(1, 2)], [circle((1, 2), 0.1)]]'],
    ['a := 1', '[a * (1, 2), circle((a, 2), 0.1)]'],
  ];
  for (const sources of cases) {
    const { errors, kinds, made, reference } = run(...sources);
    const name = sources.join('; ');
    t.deepEqual(errors, [], `${name}: no problem`);
    t.deepEqual(kinds, ['point-set', 'circle'], 'a stage for each kind, in order');
    const [points, circles] = made;
    t.deepEqual('points' in points && points.points!.slice(0, 2), [1, 2], 'the point');
    t.equal('count' in circles && circles.count, 1, 'the circle');
    t.deepEqual(made, reference, 'compiled as referenced');
  }
  t.end();
});

test('2785: kinds are drawn a kind at a time, through nesting', t => {
  const nested = run("[[(0, 0), text('a', (0, 0))], [(1, 0), text('b', (1, 0))]]");
  t.deepEqual(nested.kinds, ['point-set', 'text'], 'two kinds');
  t.deepEqual('points' in nested.made[0] && nested.made[0].points, [0, 0, 1, 0], 'both points');
  t.equal('count' in nested.made[1] && nested.made[1].count, 2, 'then both labels');
  const labeled = run("[ [(k, 0), text('a', (k, 0))] : k in 1..5 ]");
  t.equal(labeled.made.length, 2, 'five labeled points are two stages');
  t.match(labeled.drawable.reason, /a list of 10 drawings \(points and texts\)/);
  t.end();
});

test('2785: curves beside a drawing are one sweep, each over its own interval', t => {
  const r = run(
    'C := { (t, t) : 0 <= t <= 1 }',
    '[C, circle((0, 0), 1), { (s, -s) : 2 <= s <= 4 }]'
  );
  t.deepEqual(r.errors, []);
  t.deepEqual(r.kinds, ['parametric-curve', 'circle']);
  t.match(r.drawable.reason, /3 drawings \(curves and circles\)/, 'each is counted');
  const [curves] = r.made;
  t.equal('starts' in curves && curves.starts!.length, 2, 'two curves in it');
  t.ok(
    ends(curves, 0).every((v, k) => close(v, [0, 0, 1, 1][k])),
    'the first, end to end'
  );
  t.ok(
    ends(curves, 1).every((v, k) => close(v, [2, -2, 4, -4][k])),
    'the second'
  );
  t.deepEqual(r.made, r.reference, 'compiled as referenced');

  const cut = run('[circle(0, 1), { (t, 0) : 0 <= t <= 4, t < 2 }]');
  t.deepEqual(cut.errors, []);
  const { points } = cut.made[1] as { points: number[] };
  const xs = points.filter((v, k) => k % 2 === 0 && !Number.isNaN(v));
  t.ok(Math.max(...xs) <= 2, 'a condition still leaves out what it did');
  t.end();
});

test('2785: a list of curves draws each', t => {
  const r = run(
    'arc(r) := { (r * cos(t), r * sin(t)) : 0 <= t <= pi }',
    '[arc(1), arc(2), { (t, t) : 0 < t < 1 }]'
  );
  t.deepEqual(r.errors, []);
  t.equal(r.drawable.kind, 'parametric-curve');
  t.match(r.drawable.reason, /^a list of 3 curves/);
  t.equal('starts' in r.made[0] && r.made[0].starts!.length, 3, 'three curves');
  t.ok(
    ends(r.made[0], 1).every((v, k) => close(v, [2, 0, -2, 0][k])),
    'the second arc'
  );
  t.deepEqual(r.made, r.reference, 'compiled as referenced');
  t.end();
});

test('2785: a region has a name, and shares a list with a drawing', t => {
  const S = 'S := { (u, v) : 0 <= u <= 1, 0 <= v <= 1 }';
  const named = run(S, 'S');
  t.deepEqual(named.errors, []);
  t.equal(named.drawable.kind, 'parametric-region');
  const beside = run(S, '[S, circle((0, 0), 1)]');
  t.deepEqual(beside.errors, []);
  t.deepEqual(beside.kinds, ['parametric-region', 'circle']);
  t.end();
});

test('2785: a member read back is what it was', t => {
  const L = 'L := [(1, 2), circle((0, 0), 1), { (t, t) : 0 <= t <= 1 }]';
  t.equal(run(L, 'L[0]').drawable.kind, 'point');
  t.equal(run(L, 'L[1]').drawable.kind, 'circle');
  t.equal(run(L, 'L[2]').drawable.kind, 'parametric-curve');
  t.end();
});

test('2785: a list with no drawing keeps its type, and what stays an error', t => {
  t.deepEqual(run('[(0, 0), (1, 1)] + (1, 0)').errors, [], 'points have arithmetic');
  t.deepEqual(run("[(0, 0), 'a']").codes, ['mixed-members']);
  t.deepEqual(run('[(1, 2, 3), circle(0, 1)]').codes, ['mixed-members'], 'three numbers');
  t.deepEqual(run('[true, circle(0, 1)]').codes, ['mixed-members']);
  t.deepEqual(run('L := [(0, 0), circle(0, 1)]', 'L + 1').codes, ['drawing-arithmetic']);
  for (const member of ['z^2', 'sin(x)', 'x < 1', 'y = x']) {
    t.deepEqual(run(`[${member}, circle(0, 1)]`).codes, ['field-beside-drawing'], member);
  }
  t.end();
});

test('2785: `join` of drawings whose lengths follow a slider', t => {
  const circles = (r: number) => `[ circle((k, 0), ${r}) : k in 1..a ]`;
  const one = run('a := 3', `join(${circles(1)}, ${circles(2)})`);
  t.deepEqual(one.errors, [], 'one kind draws');
  t.equal('count' in one.made[0] && one.made[0].count, 6);
  const several = run('a := 3', `join([ (k, 0) : k in 1..a ], ${circles(1)})`);
  t.deepEqual(several.codes, ['drawing-choice-in-list'], 'several say so');
  t.end();
});

test('2785: `point(1, 2)` is answered with the point', t => {
  const { errors } = run('point(1, 2)');
  t.match(errors[0], /`\(1, 2\)` is the point/);
  t.end();
});
