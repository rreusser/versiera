/**
 * Tickets 0970, 1355: per-sample display (`lineWidth`, `pointSize`) on
 * the two families of curves that draw a region's coordinate lines reads
 * both parameters, the stepped one and the continuous one, and is computed
 * at each drawn vertex in the family's own sweep, as a parametric curve's
 * is (ticket 0900). A slider in it re-runs the sweep with the same kernels.
 * These were the mapped grid's tests; ticket 1355 removed the grid.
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
/** Eleven circles, constant u, and eleven rays, constant v: the polar grid. */
const CIRCLES = '{ (u*cos(v), u*sin(v)) : u in 0..3..0.3, -pi <= v <= pi }';
const RAYS = '{ (u*cos(v), u*sin(v)) : 0 <= u <= 3, v in -pi..pi..pi/5 }';

test('two families: lineWidth in u is computed at every vertex (tickets 0970, 1355)', t => {
  for (const [source, lines] of [
    [CIRCLES, 'circles'],
    [RAYS, 'rays'],
  ] as const) {
    const r = compile({ c: { source, display: { lineWidth: 'u' } } });
    t.deepEqual(problems(r.diagnostics), [], `${lines}: no problems, not dropped with a warning`);
    const plan = r.value.plan;
    const sweep = plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
    if (sweep.kind !== 'cpu-sample-sweep') return t.end();
    t.equal(sweep.output.kind, 'curves', `${lines}: a family of curves`);
    t.deepEqual(plan.display.c, { lineWidth: { kind: 'sample', stage: sweep.id } });
    t.deepEqual(
      sweep.attributes?.map(a => a.property),
      ['lineWidth'],
      `${lines}: the family's sweep computes it`
    );
    for (const view of [HEADLESS, ADAPTIVE]) {
      const how = `${lines}, ${view === HEADLESS ? 'headless' : 'adaptive'}`;
      const ev = createEvaluator(r.value, ctx);
      const set = Object.values(ev.run(ev.all(), view).sets)[0];
      const values = set.attributes!.lineWidth;
      t.equal(values.length, set.xs.length, `${how}: one value per vertex`);
      let worst = 0;
      for (let i = 0; i < values.length; i++) {
        worst = Math.max(worst, Math.abs(values[i] - Math.hypot(set.xs[i], set.ys[i])));
      }
      t.ok(worst < 1e-9, `${how}: each value is the vertex's u (worst ${worst})`);
      // Each line is one run between breaks: a circle (constant u) has one
      // value, a ray (constant v) runs from 0 to 3.
      const starts = [0, ...set.breakBefore, set.xs.length];
      t.equal(starts.length - 1, 11, `${how}: eleven lines`);
      let ok = 0;
      for (let c = 0; c + 1 < starts.length; c++) {
        const line = [...values.slice(starts[c], starts[c + 1])];
        if (
          lines === 'circles'
            ? line.every(v => v === line[0])
            : Math.abs(line[0]) < 1e-12 && Math.abs(line[line.length - 1] - 3) < 1e-12
        )
          ok++;
      }
      t.equal(ok, 11, `${how}: every line ${lines === 'circles' ? 'has one u' : 'runs 0..3'}`);
    }
  }
  t.end();
});

test('two families: a slider in lineWidth re-runs the sweep (tickets 0970, 1355)', t => {
  const cells: Cells = {
    a: SLIDER,
    c: { source: RAYS, display: { lineWidth: '1 + a*u', pointSize: 'v' } },
  };
  const r = compile(cells);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const sweep = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  if (sweep.kind !== 'cpu-sample-sweep') return t.end();
  t.ok(
    sweep.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes(symbolId('def:a'))),
    'a slider in an attribute triggers the sweep'
  );
  const ev = createEvaluator(r.value, ctx);
  const set = ev.run(ev.all(), HEADLESS).sets[sweep.id];
  const vs = [...set.attributes!.pointSize];
  const ran = ev.setUniform(symbolId('def:a'), 2);
  t.ok(ran.includes(sweep.id), 'the slider re-runs the sweep');
  const moved = ev.run(ran, HEADLESS).sets[sweep.id];
  t.deepEqual([...moved.xs], [...set.xs], 'the geometry is the same');
  const widths = moved.attributes!.lineWidth;
  const before = set.attributes!.lineWidth;
  let worst = 0;
  for (let i = 0; i < widths.length; i++) {
    // 1 + 2u = 2(1 + u) - 1
    worst = Math.max(worst, Math.abs(widths[i] - (2 * before[i] - 1)));
  }
  t.ok(worst < 1e-9, `the widths follow the slider (worst ${worst})`);
  t.deepEqual([...moved.attributes!.pointSize], vs, 'the point sizes do not move');

  const ref = createEvaluatorFromKernels(
    r.value.plan,
    referenceKernels(r.value.plan, analyzeAndPlan(input(cells), ctx).value.program, ctx)
  );
  const refSet = ref.run(ref.all(), HEADLESS).sets[sweep.id];
  t.deepEqual(
    [...refSet.attributes!.lineWidth],
    [...set.attributes!.lineWidth],
    'the reference kernels agree'
  );
  t.end();
});

test('two families: with omit, the values stay aligned with the vertices kept (tickets 0970, 1355)', t => {
  const r = compile({
    c: { source: RAYS, display: { omit: 'x < 0', lineWidth: 'u' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), ADAPTIVE).sets)[0];
  const values = set.attributes!.lineWidth;
  t.equal(values.length, set.xs.length, 'aligned with the vertices kept');
  let worst = 0;
  for (let i = 0; i < values.length; i++) {
    worst = Math.max(worst, Math.abs(values[i] - Math.hypot(set.xs[i], set.ys[i])));
  }
  t.ok(worst < 1e-6, `u at each vertex, the clipped edges included (worst ${worst})`);
  t.end();
});

test('two families: what it cannot read says so (tickets 0970, 1355)', t => {
  const axis = compile({ c: { source: RAYS, display: { lineWidth: 'x' } } });
  t.equal(problems(axis.diagnostics).length, 1);
  t.equal(axis.diagnostics.find(d => d.severity === 'error')?.code, 'display-reads');
  t.end();
});
