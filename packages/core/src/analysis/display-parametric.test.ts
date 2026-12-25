/**
 * Ticket 0900: a parametric curve's per-sample display (`lineWidth`,
 * `pointSize`) reads the curve's parameters and is computed at each drawn
 * vertex in the curve's own sweep, beside the geometry, as a stepped
 * point set's is per point (ticket 0540). A slider in it re-runs the
 * sweep with the same kernels.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic, PerSample, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const RANGES = { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] };
const HEADLESS = { ranges: RANGES, samples: 61 };
const ADAPTIVE = { ranges: RANGES, pixels: { [X]: 600, [Y]: 600 } };

/**
 * What the plot declares per sample (its `PER_SAMPLE_PROPERTIES`, in
 * part), and `pointSize`, a second per-vertex property (ticket 2077).
 */
const PER_SAMPLE: PerSample = {
  'explicit-curve': ['lineWidth'],
  'parametric-curve': ['lineWidth', 'pointSize'],
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, perSample: PER_SAMPLE, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[], cellId = 'c') =>
  diagnostics
    .filter(d => d.cellId === cellId && d.severity !== 'info')
    .map(d => [d.severity, d.message]);

const SLIDER = { source: 'a := 1', slider: { min: 0, max: 3 } };
const LISSAJOUS = '{ (cos(t), sin(2*t)) : 0 <= t <= 2*pi }';

test('parametric display: lineWidth in t is computed at every vertex (ticket 0900)', t => {
  const r = compile({ c: { source: LISSAJOUS, display: { lineWidth: 't' } } });
  t.deepEqual(problems(r.diagnostics), [], 'no problems: not dropped with a warning');
  const plan = r.value.plan;
  const sweep = plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  if (sweep.kind !== 'cpu-sample-sweep') return t.end();
  t.deepEqual(plan.display.c, { lineWidth: { kind: 'sample', stage: sweep.id } });
  t.deepEqual(
    sweep.attributes?.map(a => a.property),
    ['lineWidth'],
    "the curve's sweep computes it"
  );
  for (const view of [HEADLESS, ADAPTIVE]) {
    const how = view === HEADLESS ? 'headless' : 'adaptive';
    const ev = createEvaluator(r.value, ctx);
    const set = Object.values(ev.run(ev.all(), view).sets)[0];
    const values = set.attributes!.lineWidth;
    t.equal(values.length, set.xs.length, `${how}: one value per vertex`);
    let worst = 0;
    for (let i = 0; i < values.length; i++) {
      const tt = values[i];
      worst = Math.max(
        worst,
        Math.abs(Math.cos(tt) - set.xs[i]),
        Math.abs(Math.sin(2 * tt) - set.ys[i])
      );
    }
    t.ok(worst < 1e-9, `${how}: each value is the vertex's t (worst ${worst})`);
    t.equal(values[0], 0, `${how}: starts at t = 0`);
    t.ok(Math.abs(values[values.length - 1] - 2 * Math.PI) < 1e-12, `${how}: ends at 2π`);
  }
  t.end();
});

test('parametric display: a slider in lineWidth re-runs the sweep (ticket 0900)', t => {
  const r = compile({
    a: SLIDER,
    c: { source: LISSAJOUS, display: { lineWidth: '1 + a*t', pointSize: 'sin(t)' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const sweep = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  if (sweep.kind !== 'cpu-sample-sweep') return t.end();
  t.ok(
    sweep.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes(symbolId('def:a'))),
    'a slider in an attribute triggers the sweep'
  );
  const ev = createEvaluator(r.value, ctx);
  const set = ev.run(ev.all(), HEADLESS).sets[sweep.id];
  const ts = set.attributes!.pointSize.map(v => v);
  const ran = ev.setUniform(symbolId('def:a'), 2);
  t.ok(ran.includes(sweep.id), 'the slider re-runs the sweep');
  const moved = ev.run(ran, HEADLESS).sets[sweep.id];
  t.deepEqual([...moved.xs], [...set.xs], 'the geometry is the same');
  const widths = moved.attributes!.lineWidth;
  const before = set.attributes!.lineWidth;
  let worst = 0;
  for (let i = 0; i < widths.length; i++) {
    // 1 + 2t = 2(1 + t) - 1
    worst = Math.max(worst, Math.abs(widths[i] - (2 * before[i] - 1)));
  }
  t.ok(worst < 1e-9, `the widths follow the slider (worst ${worst})`);
  t.deepEqual([...moved.attributes!.pointSize], [...ts], 'the point sizes do not move');

  const ref = createEvaluatorFromKernels(
    r.value.plan,
    referenceKernels(
      r.value.plan,
      analyzeAndPlan(
        input({
          a: SLIDER,
          c: { source: LISSAJOUS, display: { lineWidth: '1 + a*t', pointSize: 'sin(t)' } },
        }),
        ctx
      ).value.program,
      ctx
    )
  );
  const refSet = ref.run(ref.all(), HEADLESS).sets[sweep.id];
  t.deepEqual(
    [...refSet.attributes!.lineWidth],
    [...set.attributes!.lineWidth],
    'the reference kernels agree'
  );
  t.end();
});

test('parametric display: with omit, the edge vertex has its own value (tickets 0770, 0900)', t => {
  // r = t/5: the width t is 5 r at every vertex, the bisected edge included.
  const r = compile({
    c: {
      source: '{ (t*cos(t)/5, t*sin(t)/5) : 0 <= t <= 20 }',
      display: { omit: 'x^2 + y^2 < 1', lineWidth: 't' },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  for (const view of [HEADLESS, ADAPTIVE]) {
    const how = view === HEADLESS ? 'headless' : 'adaptive';
    const ev = createEvaluator(r.value, ctx);
    const set = Object.values(ev.run(ev.all(), view).sets)[0];
    const values = set.attributes!.lineWidth;
    t.equal(values.length, set.xs.length, `${how}: aligned with the vertices kept`);
    let worst = 0;
    for (let i = 0; i < values.length; i++) {
      worst = Math.max(worst, Math.abs(values[i] - 5 * Math.hypot(set.xs[i], set.ys[i])));
    }
    t.ok(worst < 1e-9, `${how}: t at each vertex (worst ${worst})`);
    t.ok(Math.abs(values[0] - 5) < 1e-5, `${how}: the first, on the circle, is t = 5`);
  }
  t.end();
});

test('parametric display: a family reads its stepped parameter per vertex (ticket 0900)', t => {
  const r = compile({
    c: { source: '{ (s, k*s) : k in 1..3..1, 0 <= s <= 1 }', display: { lineWidth: 'k' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), HEADLESS).sets)[0];
  const values = set.attributes!.lineWidth;
  const starts = [0, ...set.breakBefore, set.xs.length];
  t.equal(starts.length, 4, 'three curves');
  for (let c = 0; c < 3; c++) {
    const member = [...values.slice(starts[c], starts[c + 1])];
    t.ok(
      member.every(v => v === c + 1),
      `curve ${c + 1}: every vertex has k = ${c + 1}`
    );
  }
  t.end();
});

test('parametric display: what it cannot read says so (ticket 0900)', t => {
  const axis = compile({ c: { source: LISSAJOUS, display: { lineWidth: 'x' } } });
  t.equal(problems(axis.diagnostics).length, 1);
  t.equal(axis.diagnostics.find(d => d.severity === 'error')?.code, 'display-reads');
  t.end();
});
