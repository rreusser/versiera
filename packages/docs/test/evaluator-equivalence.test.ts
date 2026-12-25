/**
 * Tickets 0056, 0302: on every docs example, the math evaluator running
 * codegen's kernels (`createEvaluator(compileProgram(...))`) against
 *
 * - the old pipeline's curve samples (`evaluatePlan`, deleted by ticket
 *   0057: the planner's compiled cell JS, bound to
 *   `registry.runtimeBindings()`, sampled by `sampleFunction1D`).
 *   Ticket 0060 deleted the planner: they are `recorded/curve-samples.json`
 *   (see `recorded.ts`), rounded to 12 significant digits;
 * - `referenceKernels`, the IR interpreter, as a cross-check: generated
 *   and interpreted kernels agree on every curve, at defaults and after
 *   every slider move;
 * - codegen's `uniformLayout`: every field's packed bytes are the slot
 *   mirror's values at the layout's offsets.
 *
 * Sliders: the old pipeline folded a slider's value into the code, so a
 * slider moved with `setUniform` is compared against the old pipeline on
 * the definition with that value written into its literal (D28 §1: the
 * same picture either way). `setUniform` clamps to the slider's range, so
 * the old pipeline got the clamped value.
 */

import test from 'tape';
import {
  OperationRegistry,
  compileProgram,
  createBuiltinRealLibrary,
  createComplexLibrary,
  type CompiledPlan,
} from '@versiera/core';
import {
  analyzeAndPlan,
  slotLayout,
  viewAxisOf,
  type CellInput,
  type SymbolId,
} from '@versiera/core/analysis';
import {
  createEvaluator,
  createEvaluatorFromKernels,
  referenceKernels,
  type Evaluator,
  type StageOutputs,
} from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { isShaderCell, isTextCell, identifyCells } from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';
import { decodeNumber, loadRecorded, type RecordedNumber } from './recorded.js';

const RANGE: [number, number] = [-3.7, 4.1];
const SAMPLES = 200;

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(createExtendedLibrary());
  return { registry };
}

const close = (a: number, b: number) =>
  (Number.isNaN(a) && Number.isNaN(b)) ||
  a === b ||
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

const RECORDED = loadRecorded<{ xs: RecordedNumber[]; ys: RecordedNumber[] } | null>(
  'curve-samples'
);

/** The old pipeline's samples for one curve cell, or undefined when the planner did not precompute it. */
function oldSamples(slug: string, key: string) {
  const r = RECORDED[slug]?.[key];
  if (!r) return undefined;
  return { xs: r.xs.map(v => decodeNumber(v)!), ys: r.ys.map(v => decodeNumber(v)!) };
}

const files = corpusFiles();

let compared = 0;
let crossChecked = 0;
let fieldsPacked = 0;

/** Every field's bytes equal the slot mirror at codegen's layout offsets. */
function checkFields(
  t: test.Test,
  label: string,
  compiled: CompiledPlan,
  ev: Evaluator,
  out: StageOutputs
): void {
  const { offsets } = slotLayout(compiled.plan);
  for (const [id, field] of Object.entries(out.fields)) {
    const code = compiled.code[id];
    if (code?.kind !== 'wgsl') {
      t.fail(`${label}: field ${id} has no WGSL code`);
      continue;
    }
    const layout = code.uniformLayout;
    if (layout.fields.length === 0) {
      t.equal(field.uniforms, undefined, `${label}: a field that reads no slot packs nothing`);
      continue;
    }
    const bytes = field.uniforms!;
    t.equal(bytes.byteLength, layout.size, `${label}: ${field.cellId} uniform size`);
    const f32 = new Float32Array(bytes);
    const want = new Float32Array(layout.size / 4);
    const type = new Map(compiled.plan.slots.map(s => [s.id, s.type]));
    for (const f of layout.fields) {
      if (f.slot === undefined) continue; // a shader's constant field (D31 S2)
      const o = offsets[f.slot];
      want[f.offset / 4] = ev.slots[o];
      if (f.type === 'vec2<f32>')
        want[f.offset / 4 + 1] = type.get(f.slot) === 'complex' ? ev.slots[o + 1] : 0;
    }
    t.deepEqual([...f32], [...want], `${label}: ${field.cellId} uniform bytes match the layout`);
    fieldsPacked++;
  }
}

for (const { slug, load } of files) {
  // An example added after ticket 0060 deleted the planner has no recorded
  // baseline; corpus.test.ts and the new pipeline's own tests cover it.
  if (!(slug in RECORDED)) continue;
  test(`evaluator equivalence: ${slug}`, t => {
    const example = load();
    const spec = parsePlotSpec(example.definition);
    const cells = identifyCells(spec.cells ?? []).flatMap(c =>
      isTextCell(c) || isShaderCell(c) ? [] : [c]
    );
    const axes = spec.view?.axes;
    const complex = spec.view?.complex;
    const input: CellInput[] = cells.map(c =>
      c.slider
        ? {
            id: c.id,
            source: c.value,
            slider: { min: c.slider.min ?? 0, max: c.slider.max ?? 1 },
          }
        : {
            id: c.id,
            source: c.value,
            ...(Array.isArray(c.display?.axes)
              ? { axes: c.display.axes as readonly string[] }
              : {}),
          }
    );
    const ctx = context();
    const programInput = {
      cells: input,
      axes: axes ?? ['x', 'y'],
      complex: complex === undefined ? 'z' : complex,
    };
    const compiled = compileProgram(programInput, ctx).value;
    const plan = compiled.plan;
    const ev = createEvaluator(compiled, ctx);
    t.deepEqual(ev.diagnostics, [], 'every generated kernel instantiates');
    const { program, plan: refPlan } = analyzeAndPlan(programInput, ctx).value;
    const ref = createEvaluatorFromKernels(refPlan, referenceKernels(refPlan, program, ctx));
    t.deepEqual(
      refPlan.stages.map(s => s.id),
      plan.stages.map(s => s.id),
      'the reference plans the same stages'
    );
    checkFields(t, 'at defaults', compiled, ev, ev.run(ev.all(), { ranges: {} }));
    ref.run(ref.all(), { ranges: {} });

    // Fields: move every slider and check the packed bytes again.
    for (const slot of plan.slots) {
      if (slot.source.kind !== 'slider') continue;
      const symbol = slot.source.symbol as SymbolId;
      const rerun = ev.setUniform(symbol, slot.source.default + 0.375);
      checkFields(t, `${symbol} moved`, compiled, ev, ev.run(rerun, { ranges: {} }));
      ev.run(ev.setUniform(symbol, slot.source.default), { ranges: {} });
    }

    const curves = plan.stages.flatMap(s => (s.kind === 'cpu-sample-curve' ? [s] : []));
    if (curves.length === 0) t.comment('no curves');
    for (const stage of curves) {
      const label = `\`${cells.find(c => c.id === stage.cellId)?.value}\``;
      // Ranges are per screen direction (D33 §2): keyed by the view axis.
      const view = {
        ranges: { [viewAxisOf(stage, plan, stage.independent)]: RANGE },
        samples: SAMPLES,
      };
      const check = (what: string, stages: readonly string[]) => {
        const want = oldSamples(slug, `${stage.cellId} ${what}`);
        if (!want) {
          t.fail(`${label} ${what}: the planner does not precompute it`);
          return;
        }
        const got = ev.run(stages, view).curves[stage.id];
        const cross = ref.run(stages, view).curves[stage.id];
        const crossBad = [...got.ys].findIndex(
          (y, i) => !close(got.xs[i], cross.xs[i]) || !close(y, cross.ys[i])
        );
        t.equal(
          crossBad,
          -1,
          crossBad < 0
            ? `${label} ${what}: generated kernel equals referenceKernels`
            : `${label} ${what}: generated vs reference at x=${got.xs[crossBad]}: ${got.ys[crossBad]} vs ${cross.ys[crossBad]}`
        );
        crossChecked++;
        t.equal(got.xs.length, want.xs.length, `${label} ${what}: sample count`);
        const bad = [...want.ys].findIndex(
          (y, i) => !close(got.xs[i], want.xs[i]) || !close(got.ys[i], y)
        );
        t.equal(
          bad,
          -1,
          bad < 0
            ? `${label} ${what}: every sample matches`
            : `${label} ${what}: first mismatch at x=${want.xs[bad]}: ${got.ys[bad]} vs ${want.ys[bad]}`
        );
        compared++;
      };
      check('at defaults', ev.all());

      // Move each slider the curve reads, and compare with the old pipeline
      // recompiled at that value (recorded under `with <name> = <value>`).
      const read = stage.triggers.flatMap(x => (x.kind === 'uniform' ? x.symbols : []));
      for (const slot of plan.slots) {
        if (slot.source.kind !== 'slider' || !read.includes(slot.source.symbol)) continue;
        const symbol = slot.source.symbol as SymbolId;
        const name = program.symbols.get(symbol).name;
        const rerun = ev.setUniform(symbol, slot.source.default + 0.375);
        ref.setUniform(symbol, slot.source.default + 0.375);
        const v = ev.value(symbol)!;
        t.ok(rerun.includes(stage.id), `${label}: moving ${name} re-runs it`);
        check(`with ${name} = ${v}`, rerun);
        ev.run(ev.setUniform(symbol, slot.source.default), view);
        ref.run(ref.setUniform(symbol, slot.source.default), view);
      }
    }
    t.end();
  });
}

test('evaluator equivalence: the corpus has curves to compare', t => {
  t.ok(compared > 10, `${compared} curve comparisons`);
  t.equal(crossChecked, compared, 'each one cross-checked against referenceKernels');
  // 8 since ticket 2236 replaced riemann-zeta's slider window with a fixed view.
  t.ok(fieldsPacked >= 8, `${fieldsPacked} field uniform packings checked`);
  t.end();
});
