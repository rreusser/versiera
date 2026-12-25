/**
 * Ticket 1067, D45 B8: a missing last value at a drawing's root, reached
 * through conditionals and definitions only, is lifted into the stage's
 * omit kernel. The stage computes the value as though it were present,
 * and the drawing ends on the condition's edge by ticket 0770's
 * bisection, as `display.omit` does (`display-omit.test.ts` is the model).
 * Another cell that reads the value, a value deeper in the tree and a
 * field are unchanged.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import {
  createEvaluator,
  createEvaluatorFromKernels,
  type Evaluator,
} from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, ProgramInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';

await loadContour();

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const RANGES = { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] };
const HEADLESS = { ranges: RANGES, samples: 61 };
const ADAPTIVE = { ranges: RANGES, pixels: { [X]: 600, [Y]: 600 } };
const VIEWS = [
  { how: 'headless', view: HEADLESS },
  { how: 'adaptive', view: ADAPTIVE },
];

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

function compile(cells: Cells): CompiledPlan {
  const r = compileProgram(input(cells), ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  return r.value;
}

/** The generated kernels' evaluator, and the reference interpreter's. */
function evaluators(cells: Cells): { name: string; ev: Evaluator }[] {
  const planned = analyzeAndPlan(input(cells), ctx).value;
  return [
    { name: 'generated', ev: createEvaluator(compile(cells), ctx) },
    {
      name: 'reference',
      ev: createEvaluatorFromKernels(
        planned.plan,
        referenceKernels(planned.plan, planned.program, ctx)
      ),
    },
  ];
}

function stageOf<K extends Stage['kind']>(compiled: CompiledPlan, kind: K, cellId = 'c') {
  return compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: K }> => s.kind === kind && 'cellId' in s && s.cellId === cellId
  )!;
}

const source = (compiled: CompiledPlan, stage: Stage) => {
  const code = compiled.code[stage.id];
  return code?.kind === 'js' ? { source: code.source, omit: code.omit } : undefined;
};

/** The finite drawn points of a curve, set or contour's output. */
function drawn(out: { xs: ArrayLike<number>; ys: ArrayLike<number> }): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < out.xs.length; i++) {
    if (Number.isFinite(out.xs[i]) && Number.isFinite(out.ys[i]))
      points.push([out.xs[i], out.ys[i]]);
  }
  return points;
}

test('conditional edges: y = if(abs(x) < 1, sqrt(1 - x^2)) ends at ±1 (D45 row 2)', t => {
  const cells = { c: 'y = if(abs(x) < 1, sqrt(1 - x^2))' };
  const compiled = compile(cells);
  const stage = stageOf(compiled, 'cpu-sample-curve');
  t.deepEqual(stage.lifted, [stage.expr], 'the root is lifted');
  t.deepEqual(
    source(compiled, stage),
    {
      source: '(t, u) => {\n  return sqrt((1 + (-1 * (t ** 2))));\n}',
      omit:
        '(t, $v, u) => {\n  let $omit;\n  {\n    $omit = !((abs(t) < 1));\n  }\n' +
        '  return $omit ? 1 : 0;\n}',
    },
    'the stage computes the value, and the condition is its omit kernel'
  );
  for (const { name, ev } of evaluators(cells)) {
    for (const { how, view } of VIEWS) {
      const curve = ev.run(ev.all(), view).curves[stage.id];
      const xs = drawn(curve).map(p => p[0]);
      t.ok(
        xs.every(x => Math.abs(x) < 1),
        `${name}, ${how}: nothing drawn where |x| >= 1`
      );
      t.ok(
        Math.abs(Math.min(...xs) + 1) < 1e-6 && Math.abs(Math.max(...xs) - 1) < 1e-6,
        `${name}, ${how}: ends at ±1 (${Math.min(...xs) + 1}, ${Math.max(...xs) - 1})`
      );
      t.ok((curve.omitEvals ?? 0) > 0 || how === 'headless', `${name}, ${how}: bisected`);
    }
  }
  t.end();
});

test('conditional edges: a curve whose refinement uses its budget ends on the edge (ticket 0770)', t => {
  // sin(40x)·x bends often: refinement spends the sampler's whole budget,
  // which left the NaN-run bisection none (5.6e-4 from the circle before).
  const cells = { c: 'y = if(x^2 + (sin(40*x)*x)^2 >= 1, sin(40*x)*x)' };
  for (const { name, ev } of evaluators(cells)) {
    const curve = Object.values(ev.run(ev.all(), ADAPTIVE).curves)[0];
    const radii = drawn(curve).map(([x, y]) => Math.hypot(x, y));
    t.ok(
      radii.every(r => r >= 1 - 1e-9),
      `${name}: nothing inside the disc`
    );
    const near = Math.min(...radii);
    t.ok(Math.abs(near - 1) < 1e-6, `${name}: the gap ends on the circle (${near - 1})`);
  }
  t.end();
});

test('conditional edges: D45 example 24, the conditional and the omit spelling draw the same curve', t => {
  const curve = (cells: Cells, view: typeof HEADLESS | typeof ADAPTIVE) => {
    const ev = createEvaluator(compile(cells), ctx);
    const { xs, ys, breakBefore } = Object.values(ev.run(ev.all(), view).curves)[0];
    return { xs: [...xs], ys: [...ys], breakBefore };
  };
  for (const { how, view } of VIEWS) {
    t.deepEqual(
      curve({ c: 'y = if(x^2 + sin(x)^2 >= 1, sin(x))' }, view),
      curve({ c: { source: 'y = sin(x)', display: { omit: 'x^2 + y^2 < 1' } } }, view),
      `${how}: the same samples`
    );
  }
  t.end();
});

test('conditional edges: a definition read by another cell is unchanged for that reader', t => {
  const cells = { g: 'g := if(x > 0, log(x))', a: 'y = g', b: 'y = 2 * g' };
  const compiled = compile(cells);
  const own = stageOf(compiled, 'cpu-sample-curve', 'a');
  const reader = stageOf(compiled, 'cpu-sample-curve', 'b');
  t.deepEqual(own.lifted, [own.expr], '`y = g`: a definition that is a conditional is lifted');
  t.equal(reader.lifted, undefined, '`y = 2 * g`: the missing value is deeper, not lifted');
  t.deepEqual(
    source(compiled, reader),
    {
      source: '(t, u) => {\n  const _p0 = ((t > 0)) ? (log(t)) : (NaN);\n  return (2 * _p0);\n}',
      omit: undefined,
    },
    'the reader computes the conditional as before'
  );
  for (const { name, ev } of evaluators(cells)) {
    const out = ev.run(ev.all(), HEADLESS).curves;
    const b = drawn(out[reader.id]);
    t.ok(
      b.length > 0 && b.every(([x, y]) => x > 0 && Math.abs(y - 2 * Math.log(x)) < 1e-12),
      `${name}: the reader draws 2 log x for x > 0 only`
    );
    const a = drawn(out[own.id]).map(p => p[0]);
    t.ok(Math.min(...a) > 0, `${name}: y = g is drawn for x > 0 only`);
  }
  t.end();
});

test('conditional edges: a chain lifts its last missing value', t => {
  const cells = { c: 'y = if(x < -1, -1, x < 1, x)' };
  const compiled = compile(cells);
  const stage = stageOf(compiled, 'cpu-sample-curve');
  t.deepEqual(
    source(compiled, stage),
    {
      source: '(t, u) => {\n  const _p0 = ((t < -1)) ? (-1) : (t);\n  return _p0;\n}',
      omit:
        '(t, $v, u) => {\n  let $omit;\n  {\n    $omit = !((t < -1)) && (!((t < 1)));\n  }\n' +
        '  return $omit ? 1 : 0;\n}',
    },
    'the value computes the pieces; the omit is where no condition holds'
  );
  for (const { name, ev } of evaluators(cells)) {
    for (const { how, view } of VIEWS) {
      const points = drawn(ev.run(ev.all(), view).curves[stage.id]);
      const xs = points.map(p => p[0]);
      t.ok(Math.abs(Math.max(...xs) - 1) < 1e-6, `${name}, ${how}: ends at x = 1`);
      t.ok(
        points.every(([x, y]) => y === (x < -1 ? -1 : x)),
        `${name}, ${how}: the pieces`
      );
    }
  }
  t.end();
});

test('conditional edges: what is not lifted', t => {
  const plain = (cells: Cells, cellId = 'c') => {
    const compiled = compile(cells);
    const stage = compiled.plan.stages.find(s => 'cellId' in s && s.cellId === cellId)!;
    return { compiled, stage };
  };
  t.equal(
    (plain({ c: 'y = if(x > 0, x) + 1' }).stage as { lifted?: unknown }).lifted,
    undefined,
    'a missing value deeper in the tree keeps the sampler edge'
  );
  {
    const { compiled, stage } = plain({
      n: { source: 'n := 1', slider: { min: 0, max: 1 } },
      c: 'y = if(n > 0.5, sin(x))',
    });
    t.equal(
      (stage as { lifted?: unknown }).lifted,
      undefined,
      'a uniform condition: no edge to find'
    );
    t.equal(
      source(compiled, stage)?.omit,
      undefined,
      'and its kernel still computes only the taken branch (D45 B5)'
    );
  }
  t.equal(
    (plain({ c: 'y = if(x < 0, if(x > -1, 1) + 1, x > -1, 1)' }).stage as { lifted?: unknown })
      .lifted,
    undefined,
    'a lifted pick that also occurs off the path (in a value) is not lifted'
  );
  t.equal(
    (
      plain({ c: '{ if(t >= 6.5, (t*cos(t)/5, t*sin(t)/5)) : t in 0..20..1 }' }).stage as {
        lifted?: unknown;
      }
    ).lifted,
    undefined,
    'points: no edge to find'
  );
  {
    const { compiled, stage } = plain({ c: 'if(x^2 + y^2 < 4, sqrt(x * y))' });
    t.equal(stage.kind, 'gpu-field', 'a field');
    t.equal((stage as { lifted?: unknown }).lifted, undefined, 'a field is untouched');
    const code = compiled.code[stage.id];
    t.ok(
      code?.kind === 'wgsl' && /select\(/.test(code.module),
      'its edge is per pixel, by the select of ticket 1062'
    );
  }
  t.end();
});

test('conditional edges: a family member is read by the condition', t => {
  const cells = { a: 'a := { j : j in 1..3 }', c: 'y = if(x > a, sqrt(x - a))' };
  const compiled = compile(cells);
  const stage = stageOf(compiled, 'cpu-sample-curve');
  t.deepEqual(stage.lifted, [stage.expr], 'lifted');
  for (const { name, ev } of evaluators(cells)) {
    const curve = ev.run(ev.all(), ADAPTIVE).curves[stage.id];
    const starts = [0, ...(curve.breakBefore ?? [])].map(i => curve.xs[i]).sort((p, q) => p - q);
    t.deepEqual(
      starts.map(x => Math.round(x * 1e6) / 1e6),
      [1, 2, 3],
      `${name}: each member starts on its own edge`
    );
  }
  t.end();
});

test('conditional edges: an implicit curve ends on the circle (its sides are lifted)', t => {
  const cells = { c: 'if(x^2 + y^2 >= 1, x^2 - y^2) = 0.25' };
  const compiled = compile(cells);
  const stage = stageOf(compiled, 'cpu-contour');
  t.equal(stage.lifted?.length, 1, 'the left side is lifted');
  const omitted = compile({
    c: { source: 'x^2 - y^2 = 0.25', display: { omit: 'x^2 + y^2 < 1' } },
  });
  for (const { how, view } of VIEWS) {
    const contour = (c: CompiledPlan) => {
      const ev = createEvaluator(c, ctx);
      const { xs, ys, breakBefore } = Object.values(ev.run(ev.all(), view).contours)[0];
      return { xs: [...xs], ys: [...ys], breakBefore };
    };
    const lifted = contour(compiled);
    t.deepEqual(lifted, contour(omitted), `${how}: the same segments as the omit spelling`);
    const radii = drawn(lifted).map(([x, y]) => Math.hypot(x, y));
    t.ok(Math.abs(Math.min(...radii) - 1) < 1e-6, `${how}: on the unit circle`);
  }
  const [, reference] = evaluators(cells);
  const out = Object.values(reference.ev.run(reference.ev.all(), HEADLESS).contours)[0];
  const radii = drawn(out).map(([x, y]) => Math.hypot(x, y));
  t.ok(Math.abs(Math.min(...radii) - 1) < 1e-6, 'reference: on the unit circle');
  t.end();
});

test('conditional edges: a parametric curve starts on its edge, bisected in t', t => {
  // r = t/5 = 1.3 at t = 6.5, between samples (1.33 before, headless).
  for (const cells of [
    { c: '{ if(t >= 6.5, (t*cos(t)/5, t*sin(t)/5)) : 0 <= t <= 20 }' },
    { c: '{ (t*cos(t)/5, if(t >= 6.5, t*sin(t)/5)) : 0 <= t <= 20 }' },
    { c: '{ if(t >= 6.5, t*exp(i*t)/5) : 0 <= t <= 20 }' },
  ]) {
    const compiled = compile(cells);
    const stage = stageOf(compiled, 'cpu-sample-sweep');
    t.ok((stage.lifted?.length ?? 0) > 0, `${cells.c}: lifted`);
    for (const { name, ev } of evaluators(cells)) {
      for (const { how, view } of VIEWS) {
        const set = Object.values(ev.run(ev.all(), view).sets)[0];
        t.equal(set.breakBefore.length, 0, `${name}, ${how}: one piece`);
        const r = Math.hypot(set.xs[0], set.ys[0]);
        t.ok(Math.abs(r - 1.3) < 1e-6, `${name}, ${how}: starts at r = 1.3 (${r - 1.3})`);
      }
    }
  }
  t.end();
});
