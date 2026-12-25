/**
 * Ticket 0059: lookup tables. A field's JS-only subtree of one axis is a
 * `cpu-bake-1d` stage; codegen samples its texture in WGSL; the evaluator
 * fills the table over a window around the view and re-bakes it when
 * the view or a slider it reads outgrows it.
 */

import test from 'tape';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import {
  BAKE_MAX_RESOLUTION,
  BAKE_SAMPLES_PER_PX,
  BAKE_WINDOW_FACTOR,
  sampleBake,
} from './bake-stage.js';
import { createEvaluator } from './evaluator.js';

/**
 * J0 by its integral, (1/π) ∫₀^π cos(x sin θ) dθ: the trapezoid rule is
 * spectrally accurate on this periodic integrand (better than 1e-14 for
 * |x| ≤ 40 with 128 points). JavaScript only, as the extended library's `besselj0` is.
 */
function j0(x: number): number {
  const m = 128;
  let s = 0;
  for (let k = 0; k < m; k++) s += Math.cos(x * Math.sin((Math.PI * (k + 0.5)) / m));
  return s / m;
}

function context() {
  const library: MultiTargetLibrary = {
    name: 'special',
    priority: 100,
    operations: [
      {
        name: 'besselj0',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: (t: unknown) => j0(t as number) } },
          },
        ],
      },
    ],
  };
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(library);
  return { registry };
}

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;

function compile(cells: CellInput[]) {
  const ctx = context();
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return { ctx, compiled };
}

const WORKED = [
  { id: 'a', source: 'a := 1.3', slider: { min: 0, max: 6.28 } },
  { id: 'k', source: 'k := 1', slider: { min: 0.5, max: 4 } },
  { id: 'field', source: '3.3 * besselj0(k * x) * sin(y + a)' },
];

test('bake: the field module samples a texture at group 1 (§7 worked example)', t => {
  const { compiled } = compile(WORKED);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const plan = compiled.value.plan;
  const [bakeId, fieldId] = plan.cells.field.stages;
  const bake = compiled.value.code[bakeId];
  const field = compiled.value.code[fieldId];
  t.equal(bake?.kind, 'js', 'the table is a JS kernel');
  if (bake?.kind === 'js') t.ok(bake.source.includes('besselj0'), 'it calls besselj0');
  if (field?.kind !== 'wgsl') return t.end();
  t.deepEqual(field.textures, [{ binding: 't_s0', group: 1, index: 1 }]);
  t.deepEqual(
    field.uniformLayout.fields,
    [
      { bake: 's0', name: 't_s0_range', type: 'vec2<f32>', offset: 0 },
      { slot: 'u_a', name: 'u_a', type: 'f32', offset: 8 },
    ],
    'the range is a vec2 field; k is the table’s, not the field’s'
  );
  t.ok(field.module.includes('@group(1) @binding(1) var t_s0: texture_1d<f32>;'));
  t.ok(field.module.includes('fn versiera_bake_t_s0(v: f32) -> f32 {'));
  t.ok(field.module.includes('let _b0 = versiera_bake_t_s0(p.x);'), 'sampled at x');
  t.notOk(field.module.includes('besselj0'), 'no call to the JS-only function');
  t.notOk(field.module.includes('U.u_k'), 'k never reaches the shader');
  t.end();
});

test('bake: windows, resolution, and what re-bakes', t => {
  const { ctx, compiled } = compile(WORKED);
  const ev = createEvaluator(compiled.value, ctx);
  const [bakeId, fieldId] = ev.plan.cells.field.stages;
  const view = (x: [number, number], y: [number, number], px = 800) => ({
    ranges: { [X]: x, [Y]: y },
    pixels: { [X]: px, [Y]: 600 },
  });

  const v0 = view([-10, 10], [-5, 5]);
  t.deepEqual(ev.onViewChange(v0), [bakeId], 'never baked: stale');
  const out = ev.run(ev.all(), v0);
  const table = out.bakes[bakeId];
  t.deepEqual(table.window, [-30, 30], `${BAKE_WINDOW_FACTOR} visible widths`);
  t.equal(table.values.length, 800 * BAKE_WINDOW_FACTOR * BAKE_SAMPLES_PER_PX);
  t.equal(table.values[0], Math.fround(j0(-30)), 'first sample at the window start');
  t.equal(table.values[table.values.length - 1], Math.fround(j0(30)), 'last at its end');
  const packed = new Float32Array(ev.packUniforms(fieldId));
  t.deepEqual([...packed.slice(0, 3)], [-30, 30, Math.fround(1.3)], 'range then a');

  t.deepEqual(ev.onViewChange(view([-10, 10], [40, 50])), [], 'a y pan does not re-bake');
  t.deepEqual(ev.onViewChange(view([5, 25], [-5, 5])), [], 'an x pan inside the window');
  t.deepEqual(ev.onViewChange(view([15, 35], [-5, 5])), [bakeId], 'out of the window');
  t.deepEqual(ev.onViewChange(view([-4, 4], [-5, 5])), [bakeId], 'zoomed in past 2×');
  t.deepEqual(ev.onViewChange(view([-10, 10], [-5, 5], 1000)), [bakeId], 'a wider plot');
  t.deepEqual(
    ev.onViewChange(view([-10, 10], [-5, 5], 5000)).length,
    1,
    'a very wide plot asks for more samples'
  );
  ev.run([bakeId], view([-10, 10], [-5, 5], 5000));
  t.equal(ev.runs[bakeId], 2);
  t.deepEqual(
    ev.run([bakeId], view([-10, 10], [-5, 5], 5000)).bakes[bakeId].values.length,
    BAKE_MAX_RESOLUTION,
    'capped at the guaranteed 1D texture size'
  );

  ev.run([bakeId], v0);
  t.deepEqual(ev.setUniform('def:a' as SymbolId, 2), [fieldId], 'a: redraw, no re-bake');
  t.deepEqual(ev.onViewChange(v0), [], 'a is not read by the table');
  t.deepEqual(ev.setUniform('def:k' as SymbolId, 2), [bakeId, fieldId], 'k: re-bake');
  t.deepEqual(ev.onViewChange(v0), [bakeId], 'the view policy sees the slot change too');
  const rebaked = ev.run([bakeId], v0).bakes[bakeId];
  t.equal(rebaked.values[0], Math.fround(j0(-60)), 'the table at the new k');
  t.deepEqual(ev.onViewChange(v0), [], 'and then it is current');

  const plain = ev.run([bakeId], { ranges: { [X]: [0, 1] } }).bakes[bakeId];
  t.deepEqual(
    [plain.window, plain.values.length],
    [[0, 1], 1024],
    'without pixels: the view, at the stage resolution'
  );
  t.end();
});

test('bake: linear interpolation agrees with direct evaluation within h²/8·max|f″|', t => {
  const { ctx, compiled } = compile([{ id: 'f', source: 'besselj0(x) * sin(y)' }]);
  const ev = createEvaluator(compiled.value, ctx);
  const [bakeId] = ev.plan.cells.f.stages;
  // J0″ is bounded by 1/2 (at 0), so with h the sample step the
  // interpolation error is at most h²/16, plus 32-bit rounding.
  for (const [lo, hi, px] of [
    [-10, 10, 800],
    [-40, 40, 400],
    [0, 1, 1200],
  ] as const) {
    const out = ev.run([bakeId], {
      ranges: { [X]: [lo, hi], [Y]: [-1, 1] },
      pixels: { [X]: px, [Y]: 600 },
    }).bakes[bakeId];
    const h = (out.window[1] - out.window[0]) / (out.values.length - 1);
    const bound = (h * h) / 16 + 4e-7;
    let worst = 0;
    const n = 20001;
    for (let k = 0; k < n; k++) {
      const x = lo + ((hi - lo) * k) / (n - 1);
      worst = Math.max(worst, Math.abs(sampleBake(out, x) - j0(x)));
    }
    t.ok(
      worst <= bound,
      `[${lo}, ${hi}] at ${px} px: max |error| ${worst.toExponential(2)} ≤ ${bound.toExponential(2)}`
    );
  }
  t.end();
});
