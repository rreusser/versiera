/**
 * Ticket 0487, ADR D36: `display.omit` on every drawing computed on the
 * CPU. A condition, true where the sample is left out, read at the drawn
 * point; folded into the root of the drawing's own stage after the
 * realness test when it varies, a slot when it reads only sliders, a
 * constant when it folds. D36's worked examples 1, 2, 5–9 and 11–15.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import { describeAlgorithms } from './algorithms.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 61,
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

/** The property's own diagnostics, as [severity, message]. */
const at = (diagnostics: readonly Diagnostic[], cellId = 'c') =>
  diagnostics
    .filter(d => d.cellId === cellId && d.path?.[2] === 'display' && d.path?.[3] === 'omit')
    .map(d => [d.severity, d.message]);

const errors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity === 'error');

function stageOf<K extends Stage['kind']>(compiled: CompiledPlan, kind: K) {
  return compiled.plan.stages.find((s): s is Extract<Stage, { kind: K }> => s.kind === kind)!;
}

/** Every stage's code, by kind, for comparing cells with and without `omit`. */
const codeOf = (compiled: CompiledPlan) =>
  compiled.plan.stages.map(s => {
    const c = compiled.code[s.id];
    return [s.kind, c?.kind === 'js' ? c.source : c?.kind === 'wgsl' ? c.module : null];
  });

const ROOT = 0.7390851332151607; // x² + sin²x = 1

test('display omit: 1, a gap in y = sin(x) bisected to the unit circle', t => {
  const r = compile({ c: { source: 'y = sin(x)', display: { omit: 'x^2 + y^2 < 1' } } });
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  t.deepEqual(r.value.plan.display.c, { omit: { kind: 'sample', stage: 's0' } });
  const stage = stageOf(r.value, 'cpu-sample-curve');
  t.ok(stage.omit !== undefined, 'folded into the curve stage');
  const code = r.value.code[stage.id];
  t.equal(
    code?.kind === 'js' ? code.source : '',
    '(t, u) => {\n  return sin(t);\n}',
    'the value is computed as without the condition (ticket 0770)'
  );
  t.equal(
    code?.kind === 'js' ? code.omit : '',
    '(t, $v, u) => {\n  let $omit;\n  {\n' +
      '    $omit = (((t ** 2) + ($v ** 2)) < 1);\n  }\n  return $omit ? 1 : 0;\n}',
    'the condition is a kernel of its own that reads the drawn value as y (D36 §3)'
  );

  // The adaptive sampler bisects to the edge of the NaN run (ticket 0192).
  const ev = createEvaluator(r.value, ctx);
  const curve = ev.run(ev.all(), { ranges: VIEW.ranges, pixels: { [X]: 600 } }).curves[stage.id];
  const drawn = curve.xs.filter((_, i) => Number.isFinite(curve.ys[i]));
  t.ok(
    drawn.every(x => x * x + Math.sin(x) ** 2 >= 1 - 1e-9),
    'every drawn sample is outside the disc'
  );
  const inner = drawn.filter(x => Math.abs(x) < 1.5).map(Math.abs);
  t.ok(Math.abs(Math.min(...inner) - ROOT) < 1e-3, `the gap ends at |x| ≈ ${ROOT.toFixed(4)}`);
  t.notOk(
    drawn.some(x => Math.abs(x) < ROOT - 1e-6),
    'and inside it nothing is drawn'
  );

  // The reference interpreter agrees.
  const planned = analyzeAndPlan(
    input({ c: { source: 'y = sin(x)', display: { omit: 'x^2 + y^2 < 1' } } }),
    ctx
  ).value;
  const ref = referenceKernels(planned.plan, planned.program, ctx)[stage.id];
  if (ref?.kind === 'sample' && ref.omit) {
    for (const x of [-2, -0.7, -0.5, 0, 0.5, 0.74, 2]) {
      const v = ref.run(x, new Float64Array(4));
      t.equal(v, Math.sin(x), `reference value at x = ${x}`);
      const expect = x * x + Math.sin(x) ** 2 < 1 ? 1 : 0;
      t.equal(ref.omit(x, v, new Float64Array(4)), expect, `reference condition at x = ${x}`);
    }
  } else t.fail('no reference kernel');
  t.end();
});

test('display omit: 2, each branch of an implicit curve starts on the unit circle (ticket 0489)', t => {
  const cells = { c: { source: 'x^2 - y^2 = 0.25', display: { omit: 'x^2 + y^2 < 1' } } };
  const r = compile(cells);
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const stage = stageOf(r.value, 'cpu-contour');
  t.ok(stage.omit !== undefined, 'the contour stage has the condition');
  const code = r.value.code[stage.id];
  t.ok(code?.kind === 'js' && code.omit !== undefined, 'compiled as a kernel of its own');
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run([stage.id], { ranges: VIEW.ranges, samples: 60 }).contours[stage.id];
  const radii = [...out.xs].map((x, i) => Math.hypot(x, out.ys[i]));
  t.ok(radii.length > 20, 'both branches are drawn');
  t.ok(
    radii.every(r => r >= 1),
    'no vertex inside the unit disc'
  );
  // Each branch (two of them per sheet) ends where it meets the circle:
  // x^2 = 0.625, y^2 = 0.375, to within 1e-3 of the view's span (6).
  const starts = [0, ...out.breakBefore];
  const ends = starts.flatMap((s, k) => [s, (starts[k + 1] ?? out.xs.length) - 1]);
  const inner = ends.filter(i => radii[i] < 1.5);
  t.equal(inner.length, 4, 'four branch ends near the circle');
  const tol = 1e-3 * 6;
  for (const i of inner) {
    const [x, y] = [out.xs[i], out.ys[i]];
    t.ok(
      Math.abs(Math.abs(x) - Math.sqrt(0.625)) < tol &&
        Math.abs(Math.abs(y) - Math.sqrt(0.375)) < tol,
      `a branch ends at (${x.toFixed(5)}, ${y.toFixed(5)}), on the circle`
    );
  }
  t.ok(out.omitEvals !== undefined && out.omitEvals > 0, 'the condition was evaluated');

  const planned = analyzeAndPlan(input(cells), ctx).value;
  const ref = referenceKernels(planned.plan, planned.program, ctx)[stage.id];
  const gen = createEvaluatorFromKernels(
    planned.plan,
    referenceKernels(planned.plan, planned.program, ctx)
  );
  const refOut = gen.run([stage.id], { ranges: VIEW.ranges, samples: 60 }).contours[stage.id];
  t.deepEqual([...refOut.xs], [...out.xs], 'the reference interpreter draws the same contour');
  t.ok(ref?.kind === 'plane' && ref.omit !== undefined, 'a plane kernel with its condition');
  t.end();
});

test('display omit: an implicit curve whose condition is never true draws the same segments (ticket 0489)', t => {
  const draw = (cell: Omit<CellInput, 'id'>) => {
    const r = compile({ c: cell });
    t.deepEqual(errors(r.diagnostics), [], `no errors (${JSON.stringify(cell.display ?? {})})`);
    const stage = stageOf(r.value, 'cpu-contour');
    const ev = createEvaluator(r.value, ctx);
    return ev.run([stage.id], { ranges: VIEW.ranges, samples: 60 }).contours[stage.id];
  };
  for (const source of ['x^2 - y^2 = 0.25', 'sin(x*y) = 0.3', 'y*tan(x) = 1']) {
    const whole = draw({ source });
    const omitted = draw({ source, display: { omit: 'x^2 + y^2 < -1' } });
    t.ok(
      omitted.omitEvals !== undefined && omitted.omitEvals > 0,
      `${source}: condition evaluated`
    );
    t.deepEqual([...omitted.xs], [...whole.xs], `${source}: same xs`);
    t.deepEqual([...omitted.ys], [...whole.ys], `${source}: same ys`);
    t.deepEqual(omitted.breakBefore, whole.breakBefore, `${source}: same breaks`);
  }
  t.end();
});

test('display omit: 5, a point set loses the one point in the disc', t => {
  const cells = {
    c: {
      // D36 writes `i` and `j`; `i` is the imaginary unit, so `m` and `n`.
      source: '{ (m, n) : m in -3..3..1, n in -3..3..1 }',
      display: { omit: 'x^2 + y^2 < 1' },
    },
  };
  const r = compile(cells);
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
  const points = [...set.xs]
    .map((x, i) => [x, set.ys[i]])
    .filter(([x, y]) => Number.isFinite(x + y));
  t.equal(points.length, 48, '48 of 49');
  t.notOk(
    points.some(([x, y]) => x === 0 && y === 0),
    '(0, 0) is left out'
  );
  t.end();
});

test('display omit: 6, a spiral from radius 1 outwards, by the point or by its parameter', t => {
  const spiral = '{ (t*cos(t)/5, t*sin(t)/5) : 0 <= t <= 20 }';
  const drawn = (omit: string) => {
    const r = compile({ c: { source: spiral, display: { omit } } });
    t.deepEqual(errors(r.diagnostics), [], `${omit}: no errors`);
    const ev = createEvaluator(r.value, ctx);
    const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
    return [...set.xs].flatMap((x, i) => (Number.isFinite(x) ? [[x, set.ys[i]]] : []));
  };
  const byPoint = drawn('x^2 + y^2 < 1');
  t.ok(byPoint.length > 20, 'the spiral is drawn');
  t.ok(
    byPoint.every(([x, y]) => x * x + y * y >= 1 - 1e-9),
    'x^2 + y^2 < 1: nothing inside the unit circle'
  );
  const byParameter = drawn('t < 5');
  t.ok(
    byParameter.every(([x, y]) => x * x + y * y >= 1 - 1e-9),
    't < 5 (reading the set parameter, D36 §2): the same'
  );
  t.end();
});

test('display omit: 6, the spiral starts on the circle, bisected in t (ticket 0770)', t => {
  const spiral = '{ (t*cos(t)/5, t*sin(t)/5) : 0 <= t <= 20 }';
  const first = (omit: string, pixels: boolean) => {
    const r = compile({ c: { source: spiral, display: { omit } } });
    const ev = createEvaluator(r.value, ctx);
    const view = pixels ? { ranges: VIEW.ranges, pixels: { [X]: 600, [Y]: 600 } } : VIEW;
    const set = Object.values(ev.run(ev.all(), view).sets)[0];
    t.equal(set.breakBefore.length, 0, `${omit}: one piece`);
    t.ok((set.omitEvals ?? 0) > 0, `${omit}: the condition is counted`);
    return Math.hypot(set.xs[0], set.ys[0]);
  };
  for (const pixels of [false, true]) {
    const how = pixels ? 'adaptive' : 'headless';
    t.ok(Math.abs(first('x^2 + y^2 < 1', pixels) - 1) < 1e-6, `${how}: on the unit circle`);
    t.ok(Math.abs(first('t < 5', pixels) - 1) < 1e-6, `${how}: by its parameter, the same`);
    // r = t/5 = 1.3 at t = 6.5, between samples and no dyadic point of 0..20.
    t.ok(Math.abs(first('x^2 + y^2 < 1.69', pixels) - 1.3) < 1e-6, `${how}: on the circle r = 1.3`);
  }
  t.end();
});

test('display omit: a condition never true samples exactly as without it (ticket 0770)', t => {
  const never = 'x^2 + y^2 < -1';
  const pixels = { ranges: VIEW.ranges, pixels: { [X]: 600, [Y]: 600 } };
  for (const source of [
    '{ (t*cos(t)/5, t*sin(t)/5) : 0 <= t <= 20 }',
    '{ (u*cos(v), u*sin(v)) : 0 <= u <= 3, v in -pi..pi..pi/5 }',
  ]) {
    for (const view of [VIEW, pixels]) {
      const set = (display?: { omit: string }) => {
        const ev = createEvaluator(
          compile({ c: { source, ...(display ? { display } : {}) } }).value,
          ctx
        );
        const { xs, ys, breakBefore, evals } = Object.values(ev.run(ev.all(), view).sets)[0];
        return { xs: [...xs], ys: [...ys], breakBefore, evals };
      };
      t.deepEqual(
        set({ omit: never }),
        set(),
        `${source}, ${view === VIEW ? 'headless' : 'adaptive'}`
      );
    }
  }
  for (const view of [VIEW, pixels]) {
    const curve = (display?: { omit: string }) => {
      const ev = createEvaluator(
        compile({ c: { source: 'y = sin(40*x)*x', ...(display ? { display } : {}) } }).value,
        ctx
      );
      const { xs, ys, breakBefore, evals, poles } = Object.values(ev.run(ev.all(), view).curves)[0];
      return { xs: [...xs], ys: [...ys], breakBefore, evals, poles };
    };
    t.deepEqual(
      curve({ omit: never }),
      curve(),
      `y = sin(40x)·x, ${view === VIEW ? 'headless' : 'adaptive'}`
    );
  }
  t.end();
});

test('display omit: an explicit curve whose refinement uses its budget still ends on the edge (ticket 0770)', t => {
  // sin(40x)·x bends often: refinement spends the sampler's whole budget,
  // which left the NaN-run bisection of ticket 0192 none.
  const r = compile({ c: { source: 'y = sin(40*x)*x', display: { omit: 'x^2 + y^2 < 1' } } });
  const ev = createEvaluator(r.value, ctx);
  const curve = Object.values(
    ev.run(ev.all(), { ranges: VIEW.ranges, pixels: { [X]: 600, [Y]: 600 } }).curves
  )[0];
  const radii = [...curve.xs].map((x, i) => Math.hypot(x, curve.ys[i]));
  t.ok(
    radii.every(r => r >= 1 - 1e-9),
    'nothing inside the disc'
  );
  const near = Math.min(...radii);
  t.ok(Math.abs(near - 1) < 1e-6, `the gap ends on the circle (${near - 1})`);
  t.end();
});

test('display omit: 7, the rays of a polar grid on the annulus', t => {
  const r = compile({
    c: {
      source: '{ (u*cos(v), u*sin(v)) : 0 <= u <= 3, v in -pi..pi..pi/5 }',
      display: { omit: 'x^2 + y^2 < 1' },
    },
  });
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
  const radii = [...set.xs].flatMap((x, i) =>
    Number.isFinite(x) ? [Math.hypot(x, set.ys[i])] : []
  );
  t.ok(radii.length > 50, 'lines are drawn');
  t.ok(
    radii.every(r => r >= 1 - 1e-9),
    'none inside r = 1'
  );
  t.ok(
    radii.some(r => r > 2.9),
    'out to r = 3'
  );
  t.end();
});

test('display omit: 8, a point inside the disc is not drawn while the slider keeps it there', t => {
  const r = compile({
    a: { source: 'a := 0', slider: { min: -3, max: 3 } },
    c: { source: '(a, sin(a))', display: { omit: 'x^2 + y^2 < 1' } },
  });
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const stage = stageOf(r.value, 'cpu-points');
  t.ok(stage.omit !== undefined, 'the points stage carries the condition');
  t.ok(
    stage.triggers.some(tr => tr.kind === 'uniform'),
    'and re-runs when the slider moves'
  );
  const ev = createEvaluator(r.value, ctx);
  const count = (a: number) => {
    ev.setUniform(symbolId('def:a'), a);
    ev.run(ev.all(), VIEW);
    const set = ev.run([stage.id], VIEW).sets[stage.id];
    return set.xs.length;
  };
  t.equal(count(0), 0, 'a = 0: inside, not drawn');
  t.equal(count(0.7), 0, 'a = 0.7: inside');
  t.equal(count(0.75), 1, 'a = 0.75: outside, drawn');
  t.equal(count(-2), 1, 'a = −2: drawn');
  t.end();
});

test('display omit: 9, a condition of sliders shows or hides the whole curve without resampling', t => {
  const cells = {
    show: { source: 'show := 1', slider: { min: 0, max: 1 } },
    c: { source: 'y = sin(x)', display: { omit: 'show < 0.5' } },
  };
  const r = compile(cells);
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const plan = r.value.plan.display.c.omit;
  t.equal(plan.kind, 'slot', 'a uniform slot (D36 §4)');
  const curve = stageOf(r.value, 'cpu-sample-curve');
  t.equal(curve.omit, undefined, 'not folded into the curve');
  const without = compile({ show: cells.show, c: 'y = sin(x)' });
  t.equal(
    (r.value.code[curve.id] as { source: string }).source,
    (without.value.code[stageOf(without.value, 'cpu-sample-curve').id] as { source: string })
      .source,
    "the curve's kernel is the one without omit"
  );
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  t.equal(ev.display('c').omit, 0, 'show = 1: kept');
  const triggered = ev.setUniform(symbolId('def:show'), 0.2);
  t.notOk(triggered.includes(curve.id), 'moving show never resamples the curve');
  ev.run(triggered, VIEW);
  t.equal(ev.display('c').omit, 1, 'show = 0.2: left out');
  t.end();
});

test('display omit: 10, the value is selected as without it (D36 §5)', t => {
  const algorithms = (display?: Record<string, string>) =>
    (
      describeAlgorithms(
        input({ c: { source: 'y = sqrt(x)', ...(display ? { display } : {}) } }),
        ctx,
        'c'
      ) ?? []
    ).map(a => [a.text, a.algorithm]);
  t.deepEqual(algorithms(), [['sqrt(x)', 'real-or-nan']], 'without omit: ℝ⊥');
  t.deepEqual(
    algorithms({ omit: 'x^2 + y^2 < 1' }),
    [['sqrt(x)', 'real-or-nan']],
    'with omit: ℝ⊥ still'
  );
  t.end();
});

test('display omit: 11, a comparison with a value that is not real is false (M5)', t => {
  const r = compile({ c: { source: 'y = 1', display: { omit: 'sqrt(x) < 1' } } });
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const ev = createEvaluator(r.value, ctx);
  const curve = Object.values(ev.run(ev.all(), VIEW).curves)[0];
  for (let i = 0; i < curve.xs.length; i++) {
    const x = curve.xs[i];
    const kept = Number.isFinite(curve.ys[i]);
    if (x < 0 || x >= 1) {
      if (!kept) return (t.fail(`x = ${x} should be drawn`), t.end());
    } else if (kept) return (t.fail(`x = ${x} should be left out`), t.end());
  }
  t.pass('drawn for x < 0 and x ≥ 1, left out for 0 ≤ x < 1');
  t.end();
});

test('display omit: 12, a constant false changes no code; a constant true draws nothing', t => {
  const plain = codeOf(compile({ c: 'y = sin(x)' }).value);
  for (const omit of ['false', '1 > 2']) {
    const r = compile({ c: { source: 'y = sin(x)', display: { omit } } });
    t.deepEqual(
      r.diagnostics.filter(d => d.path?.[2] === 'display'),
      [],
      `${omit}: nothing to say`
    );
    t.deepEqual(codeOf(r.value), plain, `${omit}: every stage's code unchanged`);
    t.deepEqual(r.value.plan.display.c, { omit: { kind: 'constant', value: 0 } });
  }
  const field = codeOf(compile({ c: 'sin(x) * y' }).value);
  t.deepEqual(
    codeOf(compile({ c: { source: 'sin(x) * y', display: { omit: 'false' } } }).value),
    field,
    'a field too'
  );
  const r = compile({ c: { source: 'y = sin(x)', display: { omit: '2 > 1' } } });
  t.deepEqual(
    r.diagnostics.filter(d => d.path?.[3] === 'omit').map(d => [d.severity, d.code]),
    [['info', 'omit-everything']]
  );
  t.deepEqual(r.value.plan.display.c, { omit: { kind: 'constant', value: 1 } });
  t.end();
});

test('display omit: 13, a number is not a condition', t => {
  const r = compile({ c: { source: 'y = sin(x)', display: { omit: 'x + 1' } } });
  t.equal(at(r.diagnostics).length, 1);
  const d = r.diagnostics.find(x => x.path?.[3] === 'omit');
  t.equal(d?.code, 'display-value');
  t.equal(d?.phase, 'resolve', 'a resolve error (D36 §6)');
  t.deepEqual(codeOf(r.value), codeOf(compile({ c: 'y = sin(x)' }).value), 'drawn whole');
  t.end();
});

test('display omit: 14, a shader cell gets display-not-applicable', t => {
  const r = compile({
    c: {
      source: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
      kind: 'shader',
      display: { omit: 'x < 0' },
    },
  });
  const d = r.diagnostics.filter(x => x.path?.[3] === 'omit');
  t.deepEqual(
    d.map(x => [x.severity, x.code, x.message]),
    [
      [
        'warning',
        'display-not-applicable',
        '`omit` does not apply to a shader cell; write the condition in WGSL',
      ],
    ]
  );
  t.end();
});

test('display omit: 15, the gap turns with the drawing under display.axes', t => {
  const r = compile({
    c: { source: 'y = sin(x)', axes: ['y', 'x'], display: { omit: 'x^2 + y^2 < 1' } },
  });
  t.deepEqual(errors(r.diagnostics), [], 'no errors');
  const stage = stageOf(r.value, 'cpu-sample-curve');
  const code = r.value.code[stage.id];
  t.ok(
    code?.kind === 'js' && code.omit?.includes('$omit = (((t ** 2) + ($v ** 2)) < 1);'),
    'x is the sample and y the drawn value, as in example 1'
  );
  t.end();
});

test('display omit: a field per sample is folded into its shader (ticket 0488)', t => {
  const r = compile({ c: { source: 'sin(x) * y', display: { omit: 'x^2 + y^2 < 1' } } });
  t.deepEqual(at(r.diagnostics), [], 'no diagnostic at the property');
  t.ok(stageOf(r.value, 'gpu-field').omit !== undefined, 'the field stage has it');
  t.notDeepEqual(
    codeOf(r.value),
    codeOf(compile({ c: 'sin(x) * y' }).value),
    'the module differs (display-omit-field.test.ts has the rest)'
  );
  // Uniform on a field works: the viewer skips the draw.
  const u = compile({
    s: { source: 's := 1', slider: { min: 0, max: 1 } },
    c: { source: 'sin(x) * y', display: { omit: 's < 0.5' } },
  });
  t.equal(u.value.plan.display.c.omit.kind, 'slot', 'a uniform condition is a slot on a field too');
  t.end();
});

test('display omit: a name the drawing does not have is an error at the property', t => {
  const r = compile({ c: { source: 'y = sin(x)', display: { omit: 't < 1' } } });
  t.equal(at(r.diagnostics)[0]?.[0], 'error', 't is not a parameter here');
  t.match(String(at(r.diagnostics)[0]?.[1]), /`t` is not defined/);
  t.end();
});

test('display omit: a set of drawings leaves out the elements where it holds (tickets 0467, 0468)', t => {
  const run = (cells: Cells) => {
    const r = compile(cells);
    const ev = createEvaluator(r.value, ctx);
    return { r, out: Object.values(ev.run(ev.all(), VIEW).drawings)[0] };
  };
  const rings = run({
    a: { source: 'a := 3', slider: { min: 0, max: 5 } },
    c: { source: '{ circle((k, 0), 0.2) : k in 1..5..1 }', display: { omit: 'k > a' } },
  });
  t.deepEqual(errors(rings.r.diagnostics), [], 'no errors');
  t.deepEqual(at(rings.r.diagnostics), [], 'nothing at the property');
  t.equal(rings.out.count, 3, 'k = 4 and 5 are left out');
  t.deepEqual(
    [...rings.out.values].filter((_, i) => i % 3 === 0),
    [1, 2, 3]
  );

  const segments = run({
    c: {
      source: '{ segment((m, 0), (m, 1)) : m in -2..2..1 }',
      display: { omit: 'm == 0' },
    },
  });
  t.equal(segments.out.count, 4, 'a segment is left out');

  const hex = run({
    c: {
      source: 'polygon([ (cos(t), sin(t)) : t in 0..2*pi..pi/3 ])',
      display: { omit: 't > 3' },
    },
  });
  t.equal(hex.out.count, 1, 'polygon(S) is one polygon');
  t.equal(hex.out.values.length, 6, 'with the vertices where t <= 3');

  const bad = compile({
    c: { source: '{ circle((k, 0), 0.2) : k in 1..5..1 }', display: { omit: 'x > 1' } },
  });
  // Ticket 0972: a warning, and the drawing is drawn whole.
  const warning = bad.diagnostics.find(
    d => d.cellId === 'c' && d.code === 'display-not-per-sample'
  );
  t.equal(warning?.severity, 'warning', 'a warning, not an error');
  const clip = compile({
    c: {
      source: 'polygon(join([ (t, t^2) : t in -1..1..0.5 ], [(1, 0), (-1, 0)]))',
      display: { omit: 'y > 0.5' },
    },
  });
  const w = clip.diagnostics.find(d => d.cellId === 'c' && d.code === 'display-not-per-sample');
  t.equal(w?.severity, 'warning', 'on a polygon with a vertex set, x and y are a warning');
  t.match(String(w?.message), /make the curve an edge of the polygon/);
  t.end();
});

test('display omit: a varying condition on a single drawing says what it may read (ticket 0580)', t => {
  const cases: [string, string, string][] = [
    ['circle((0, 0), 1)', 'x > 0', 'circle'],
    ['segment((0, 0), (1, 1))', 'y < 0', 'segment'],
    ['polygon([(0, 0), (1, 0), (0, 1)])', 'x > 0', 'polygon'],
    ["text('a', (0, 0))", 'x > 0', 'text'],
  ];
  for (const [source, omit, kind] of cases) {
    const r = compile({
      a: { source: 'a := 1', slider: { min: 0, max: 2 } },
      c: { source, display: { omit } },
    });
    const warnings = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'warning');
    t.equal(warnings.length, 1, `${source}: one warning`);
    const message = String(warnings[0]?.message);
    t.equal(warnings[0]?.code, 'display-not-per-sample', `${source}: coded`);
    t.doesNotMatch(message, /ticket/, `${source}: promises no ticket`);
    t.ok(message.includes(`a ${kind}`), `${source}: names the drawing`);
    const slider = compile({
      a: { source: 'a := 1', slider: { min: 0, max: 2 } },
      c: { source, display: { omit: 'a > 1' } },
    });
    t.deepEqual(at(slider.diagnostics), [], `${source}: a slider condition is fine`);
  }
  t.end();
});
