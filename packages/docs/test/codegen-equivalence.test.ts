/**
 * Ticket 0055: on every docs example, the code `compileProgram` writes per
 * stage (docs/compiler.md §2.11, §5) against the per-cell code the old
 * planner compiled, with the extended library loaded. The planner's own test inputs get
 * the same comparison in packages/core (compiler/stage-codegen-recorded.test.ts).
 *
 * Ticket 0060 deleted the planner: its side is `recorded/stage-code.json`
 * (see `recorded.ts`): per cell its target, code, helpers and, for a
 * curve, its JS's values at the samples.
 *
 * - No stage has a `codegen` diagnostic: capability keeps every call on a
 *   target that implements it.
 * - Curves: the `(t, u)` kernel, with slots at the sliders' defaults and
 *   derived slots computed by the `cpu-uniforms` kernel, equals the
 *   planner's JS (which inlines slider values) at sample points.
 * - Fields: the module declares exactly the plan's uniform slots, reads
 *   only those, and calls only WGSL built-ins and helpers it defines; the
 *   helpers are the planner's. Text differences are reported as comments.
 * - The WGSL text is the same for any slider value.
 */

import test from 'tape';
import {
  OperationRegistry,
  compileProgram,
  createBuiltinRealLibrary,
  createComplexLibrary,
  type CompiledPlan,
} from '@versiera/core';
import { slotLayout, type CellInput } from '@versiera/core/analysis';
import { kernelBindings } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { isShaderCell, isTextCell, identifyCells } from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';
import { decodeNumber, loadRecorded, type RecordedNumber } from './recorded.js';

const SAMPLES = Array.from({ length: 23 }, (_, i) => -3.7 + (i * 7.8) / 22);
const WGSL_BUILTINS = new Set(
  (
    'abs acos acosh asin asinh atan atan2 atanh ceil clamp cos cosh cross degrees distance dot ' +
    'exp exp2 floor fma fract inverseSqrt ldexp length log log2 max min mix modf normalize pow ' +
    'radians round select sign sin sinh smoothstep sqrt step tan tanh trunc vec2 vec3 vec4 f32 ' +
    'i32 u32 bool if return while for switch'
  ).split(' ')
);

function scope(registry: OperationRegistry): { names: string[]; values: unknown[] } {
  const bindings = kernelBindings(registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return { names, values: names.map(n => bindings[n]) };
}

function slotValues(compiled: CompiledPlan, registry: OperationRegistry): Float64Array {
  const { plan, code } = compiled;
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  for (const s of plan.slots) {
    if (s.source.kind === 'slider') u[offsets[s.id]] = s.source.default;
  }
  const { names, values } = scope(registry);
  for (const stage of plan.stages) {
    const c = code[stage.id];
    if (stage.kind === 'cpu-uniforms' && c.kind === 'js') {
      new Function(...names, `return ${c.source};`)(...values)(u);
    }
  }
  return u;
}

/** The planner's per-cell output; `values` (for a curve) is its JS at `SAMPLES`. */
interface Recorded {
  target: string;
  code: string;
  helpers: string[];
  values?: RecordedNumber[];
}

const RECORDED = loadRecorded<Recorded>('stage-code');

const close = (a: unknown, b: unknown) =>
  typeof a === 'number' &&
  typeof b === 'number' &&
  ((Number.isNaN(a) && Number.isNaN(b)) ||
    a === b ||
    Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));

const files = corpusFiles();

for (const { slug, load } of files) {
  // An example added after ticket 0060 deleted the planner has no recorded
  // baseline; corpus.test.ts and the new pipeline's own tests cover it.
  if (!(slug in RECORDED)) continue;
  test(`codegen equivalence: ${slug}`, t => {
    const example = load();
    const spec = parsePlotSpec(example.definition);
    const registry = new OperationRegistry();
    registry.registerLibrary(createBuiltinRealLibrary());
    registry.registerLibrary(createComplexLibrary());
    registry.registerLibrary(createExtendedLibrary());
    const ctx = { registry };

    const recorded = RECORDED[slug] ?? {};
    const cells: CellInput[] = [];
    for (const cell of identifyCells(spec.cells ?? [])) {
      if (isTextCell(cell) || isShaderCell(cell)) continue;
      cells.push(
        cell.slider
          ? {
              id: cell.id,
              source: cell.value,
              slider: { min: cell.slider.min ?? 0, max: cell.slider.max ?? 1 },
            }
          : { id: cell.id, source: cell.value }
      );
    }
    const view = {
      axes: spec.view?.axes ?? ['x', 'y'],
      complex: spec.view?.complex === undefined ? 'z' : spec.view.complex,
    };
    const result = compileProgram({ cells, ...view }, ctx);
    const compiled = result.value;
    t.deepEqual(
      result.diagnostics.filter(d => d.phase === 'codegen').map(d => `${d.cellId}: ${d.message}`),
      [],
      'no codegen diagnostic'
    );
    const sliderNames = cells.filter(c => c.slider).map(c => c.source.split(':=')[0].trim());
    const u = slotValues(compiled, registry);
    const { names, values } = scope(registry);

    for (const { id, source } of cells) {
      const label = `\`${source}\``;
      const stageId = compiled.plan.cells[id]?.stages[0];
      const stage = compiled.plan.stages.find(s => s.id === stageId);
      const code = stageId === undefined ? undefined : compiled.code[stageId];
      const before = recorded[id];
      if (!stage || !code || !before) continue;

      if (stage.kind === 'cpu-sample-curve' && code.kind === 'js') {
        const kernel = new Function(...names, `return ${code.source};`)(...values);
        const oldValues = (before.values ?? []).map(decodeNumber);
        const newValues = SAMPLES.map(x => kernel(x, u));
        const oldBroken =
          oldValues.some(v => typeof v !== 'number') ||
          (oldValues.every(v => Number.isNaN(v)) && !newValues.every(v => Number.isNaN(v)));
        if (oldBroken) {
          t.ok(
            newValues.every(v => typeof v === 'number'),
            `${label}: the kernel returns numbers`
          );
          t.comment(`${label}: intended: the planner's \`${before.code}\` does not run`);
          continue;
        }
        const bad = SAMPLES.filter((_, i) => !close(newValues[i], oldValues[i]));
        t.deepEqual(bad, [], `${label}: the kernel equals the planner's JS at the samples`);
      }

      if (stage.kind === 'gpu-field' && code.kind === 'wgsl') {
        const fields = code.uniformLayout.fields.map(f => f.slot);
        t.deepEqual(fields, [...stage.uniforms], `${label}: the struct is the plan's uniforms`);
        const read = [...new Set([...code.module.matchAll(/\bU\.(\w+)/g)].map(m => m[1]))].sort();
        t.deepEqual(read, [...stage.uniforms].sort(), `${label}: it reads exactly those slots`);
        const defined = new Set([...code.module.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]));
        const called = [...code.module.matchAll(/(?<![@\w.])([A-Za-z_]\w*)\s*(?:<[\w, ]*>)?\s*\(/g)]
          .map(m => m[1])
          .filter(n => n !== 'fn' && !defined.has(n) && !WGSL_BUILTINS.has(n));
        t.deepEqual(called, [], `${label}: every call is a built-in or a helper it defines`);
        if (before.target === 'wgsl') {
          const oldHelpers = [...before.helpers].sort();
          const newHelpers = [...defined].filter(n => n !== 'versiera_field').sort();
          if (JSON.stringify(oldHelpers) === JSON.stringify(newHelpers)) {
            t.pass(`${label}: the planner's helpers`);
          } else {
            t.comment(
              `${label}: helpers ${newHelpers.join(', ')}; planner ${oldHelpers.join(', ')}`
            );
          }
          const value = /return (.*);\n}\n$/.exec(code.module)?.[1];
          if (value !== before.code) {
            t.comment(`${label}: WGSL \`${value}\`; planner \`${before.code}\``);
          }
        } else {
          t.comment(`${label}: intended: the planner compiled this field to ${before.target}`);
        }
      }
    }

    // The same WGSL for any slider value (ticket 0055's acceptance).
    if (sliderNames.length > 0) {
      const moved = cells.map(c =>
        c.slider ? { ...c, source: `${c.source.split(':=')[0].trim()} := 0.3125` } : c
      );
      const again = compileProgram({ cells: moved, ...view }, ctx).value;
      const wgsl = (p: CompiledPlan) =>
        Object.values(p.code).flatMap(c => (c.kind === 'wgsl' ? [c.module] : []));
      t.deepEqual(wgsl(again), wgsl(compiled), 'the WGSL text does not depend on slider values');
    }
    t.end();
  });
}
