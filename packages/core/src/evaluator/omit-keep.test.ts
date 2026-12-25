/**
 * Ticket 2180: an explicit curve whose `display.omit` bounds its
 * parameter (`x < 0 || x > 3`) is sampled only where the condition keeps
 * it, at the window's density, and still ends exactly on the bounds.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import type { Stage } from '../analysis/plan.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator } from './evaluator.js';
import { keptWindow } from './omit-edges.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-5, 5] as [number, number], [Y]: [-2, 2] as [number, number] },
  pixels: { [X]: 600, [Y]: 400 },
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;
const compile = (cells: Cells): CompiledPlan => {
  const input: ProgramInput = {
    cells: Object.entries(cells).map(([id, c]) =>
      typeof c === 'string' ? { id, source: c } : { id, ...c }
    ),
    axes: ['x', 'y'],
    complex: 'z',
  };
  const r = compileProgram(input, ctx);
  return r.value;
};
const curveStage = (c: CompiledPlan) =>
  c.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'cpu-sample-curve' }> => s.kind === 'cpu-sample-curve'
  )!;
/** The plan without its `keep`: the curve sampled as before ticket 2180. */
const withoutKeep = (c: CompiledPlan): CompiledPlan => ({
  ...c,
  plan: {
    ...c.plan,
    stages: c.plan.stages.map(s => {
      if (s.kind !== 'cpu-sample-curve') return s;
      const { keep: _keep, ...rest } = s;
      return rest;
    }),
  },
});
const sample = (c: CompiledPlan) => {
  const ev = createEvaluator(c, ctx);
  return ev.run(ev.all(), VIEW).curves[curveStage(c).id];
};

test('keptWindow: the largest lower bound and the smallest upper one, non-finite ones ignored', t => {
  t.deepEqual(keptWindow([-10, 10], [0, -1, NaN], [3, 5, Infinity]), [0, 3]);
  t.deepEqual(keptWindow([-10, 10], [], []), [-10, 10], 'no bounds: the window');
  t.deepEqual(keptWindow([-10, 10], [-20], [20]), [-10, 10], 'bounds past the window');
  t.equal(keptWindow([-10, 10], [4], [3]), null, 'nothing kept');
  t.end();
});

test('omit keep: the bounds an or of comparisons puts on the parameter', t => {
  const keep = (omit: string, more: Cells = {}) =>
    curveStage(compile({ ...more, c: { source: 'y = sin(x)', display: { omit } } })).keep;
  t.deepEqual(keep('x < 0 || x > 3'), {
    lo: [{ kind: 'constant', value: 0 }],
    hi: [{ kind: 'constant', value: 3 }],
  });
  t.deepEqual(keep('0 > x || 3 <= x'), keep('x < 0 || x > 3'), 'either side, either strictness');
  t.deepEqual(
    keep('x < 0 || y > 1'),
    { lo: [{ kind: 'constant', value: 0 }], hi: [] },
    'a disjunct of another shape bounds nothing'
  );
  t.equal(keep('x < 0 && y > 1'), undefined, 'a conjunction bounds nothing');
  t.equal(keep('x^2 > 1'), undefined, 'nor a comparison of something else');
  const slid = keep('x > a', { a: { source: 'a := 2', slider: { min: 0, max: 4 } } });
  t.equal(slid?.hi[0]?.kind, 'slot', 'a slider bound is its slot');
  t.end();
});

test('omit keep: sampled only where kept, ending exactly on the bounds', t => {
  const c = compile({ c: { source: 'y = sin(3 * x)', display: { omit: 'x < 0 || x > 3' } } });
  const now = sample(c);
  const before = sample(withoutKeep(c));
  t.equal(now.xs[0], 0, 'starts at 0');
  t.equal(now.xs[now.xs.length - 1], 3, 'ends at 3');
  t.ok(Math.abs(before.xs[0]) < 1e-6 && Math.abs(before.xs[before.xs.length - 1] - 3) < 1e-6);
  t.ok(now.evals! < before.evals! / 2, `fewer evaluations: ${now.evals} against ${before.evals}`);
  const gap = (xs: Float64Array) => {
    let g = 0;
    for (let i = 1; i < xs.length; i++) g = Math.max(g, xs[i] - xs[i - 1]);
    return g;
  };
  t.ok(gap(now.xs) <= gap(before.xs) + 1e-12, 'no coarser than before');
  t.deepEqual(now.breakBefore, [], 'one piece');
  t.ok(
    now.ys.every((y, i) => Math.abs(y - Math.sin(3 * now.xs[i])) < 1e-12),
    'every point on the curve'
  );
  t.deepEqual(now.window, before.window, 'the window the policy reads is the whole one');
  t.end();
});

test('omit keep: a slider bound moves the end, and nothing kept draws nothing', t => {
  const c = compile({
    a: { source: 'a := 2', slider: { min: -4, max: 4 } },
    c: { source: 'y = x', display: { omit: 'x < 0 || x > a' } },
  });
  const id = curveStage(c).id;
  const ev = createEvaluator(c, ctx);
  let out = ev.run(ev.all(), VIEW).curves[id];
  t.deepEqual([out.xs[0], out.xs[out.xs.length - 1]], [0, 2], 'at a = 2');
  const stages = ev.setUniform(symbolId('def:a'), 1);
  t.ok(stages.includes(id), 'the slider resamples the curve');
  out = ev.run(stages, VIEW).curves[id];
  t.deepEqual([out.xs[0], out.xs[out.xs.length - 1]], [0, 1], 'at a = 1');
  out = ev.run(ev.setUniform(symbolId('def:a'), -1), VIEW).curves[id];
  t.deepEqual([out.xs.length, out.evals], [0, 0], 'a = -1 keeps nothing and evaluates nothing');
  t.end();
});
