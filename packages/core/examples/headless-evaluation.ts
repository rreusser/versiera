// Evaluation alone (ticket 0083, vision goal 3): analyze, plan and sample a
// plot definition with the engine and no renderer, no DOM and no GPU.
// This is what `Plot` does between `set()` and drawing, run by hand.
// Run: npx tsx examples/headless-evaluation.ts
//
// From another package the imports are `@versiera/core` (composeRegistry,
// compileProgram) and `@versiera/core/evaluator` (createEvaluator, and
// loadContour for the implicit curve: its contour code loads on demand).
import { compileProgram, composeRegistry } from '../src/main.js';
import { createEvaluator, loadContour } from '../src/evaluator/main.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

// The same registry `Plot.create()` and `createMath()` build.
const ctx = { registry: composeRegistry() };

// The cells of a definition, as the viewer hands them to the compiler: a
// scalar field, a slider, a curve that reads it, and an implicit curve.
const compiled = compileProgram(
  {
    cells: [
      { id: 'field', source: 'sin(x) * cos(y)' },
      { id: 'a', source: 'a := 2', slider: { min: 0, max: 4 } },
      { id: 'wave', source: 'y = sin(a * x) / x' },
      { id: 'circle', source: 'x^2 + y^2 = 4' },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  },
  ctx
);
const errors = compiled.diagnostics.filter(d => d.severity === 'error');
console.log('errors:', errors.length); // => errors: 0
if (errors.length > 0) throw new Error(errors.map(e => e.message).join('\n'));
console.log('DOM:', typeof (globalThis as { document?: unknown }).document); // => DOM: undefined

// The plan: which stage computes each cell, and where it runs.
const { plan } = compiled.value;
for (const stage of plan.stages) console.log(`stage ${stage.id}: ${stage.kind}`);
// => stage s0: gpu-field / s1: cpu-sample-curve / s2: cpu-contour

// The evaluator runs the CPU stages. Ranges are keyed by the view's axis
// symbols, in view order.
const ev = createEvaluator(compiled.value, ctx);
const [X, Y] = plan.axes;
const view = { ranges: { [X]: [-4, 4], [Y]: [-3, 3] } as const, samples: 9 };
const out = ev.run(ev.all(), view);

const round = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
const curve = Object.values(out.curves)[0];
if (!curve || curve.xs.length === 0) throw new Error('the curve has no samples');
console.log(`curve "${curve.cellId}": ${curve.xs.length} samples`);
for (let i = 0; i < curve.xs.length; i++) {
  console.log(`  x = ${round(curve.xs[i])}\ty = ${round(curve.ys[i])}`);
}
// => 11 samples: 9 evenly spaced, and at x = 0, where sin(2x)/x is 0/0 (NaN,
//    not drawn), the sampler bisects to the edge on each side: y = 2 there.

const contour = Object.values(out.contours)[0];
const segments = contour.breakBefore.length + (contour.xs.length > 0 ? 1 : 0);
const radius = Math.hypot(contour.xs[0], contour.ys[0]);
console.log(
  `contour "${contour.cellId}": ${contour.xs.length} vertices in ${segments} polyline(s), |p| = ${round(radius)}`
);
// => contour "circle": 21 vertices in 1 polyline(s), |p| = 2

// A GPU stage is not run here: the evaluator hands its uniforms to whoever
// draws it, and its WGSL is in the compiled code.
const fieldStage = plan.stages.find(s => s.kind === 'gpu-field')!;
const code = compiled.value.code[fieldStage.id];
console.log(`field "${fieldStage.cellId}": ${code.kind}, not run without a GPU`);

// Moving a slider re-runs only the stages that read it.
const slider = plan.slots.find(s => s.source.kind === 'slider')!;
if (slider.source.kind !== 'slider') throw new Error('unreachable');
const rerun = ev.setUniform(slider.source.symbol, 3);
console.log(
  'a = 3 re-runs:',
  rerun.map(id => plan.stages.find(s => s.id === id)!.kind)
);
// => a = 3 re-runs: [ 'cpu-sample-curve' ] (the contour and the field do not read a)
const moved = Object.values(ev.run(rerun, view).curves)[0];
console.log(`  y(4) = ${round(moved.ys[moved.ys.length - 1])}`); // => sin(12) / 4 = -0.134
