/**
 * What a perf scenario's definition makes the plot do, planned headless
 * (ticket 2252): the stage kinds of its plan, the drawable kinds of its
 * cells, and the host values it reads. The scenario list's test checks
 * each scenario's claims against this.
 */
import { compileProgram, composeRegistry } from '@versiera/core';
import { HOST_NAMES, analyze, type StageKind } from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { planDefinition, isShaderCell } from '@versiera/plot/internals';

/**
 * Every stage kind of the plan. Typed by `StageKind`, so a kind added to
 * math fails `test:types` here until it is listed; `scenarios.test.ts`
 * then fails until a perf scenario stresses it, and `image-cases.test.ts`
 * until an integration case draws it.
 */
export const STAGE_KINDS: Record<StageKind, true> = {
  'cpu-uniforms': true,
  'cpu-sample-curve': true,
  'cpu-sample-sweep': true,
  'cpu-contour': true,
  'cpu-bake-1d': true,
  'cpu-points': true,
  'cpu-drawings': true,
  'gpu-field': true,
  'gpu-shader': true,
};

/**
 * Each renderer file and the drawables that use it; `null` for those
 * every plot draws with (the axes, their tick labels, the grid's fade).
 */
export const RENDERERS: Record<string, readonly string[] | null> = {
  'axes-renderer': null,
  'faded-lines': null,
  'text-renderer': null,
  'data-lines': ['explicit-curve', 'implicit-curve', 'parametric-curve', 'trajectory', 'line'],
  points: ['point', 'point-set', 'trajectory'],
  shapes: ['circle', 'polygon', 'segment'],
  'mesh-fill': ['parametric-region'],
  'condition-region': ['condition-region'],
  'outline-renderer': ['tex'],
  'implicit-field': ['implicit-curve'],
  'scalar-field': ['scalar-field'],
  'range-fit': ['scalar-field', 'complex-field'],
  'adaptive-lines': ['scalar-field', 'complex-field'],
  'domain-coloring': ['complex-field'],
  oklab: ['complex-field'],
  'shader-renderer': ['shader'],
};

export interface PlannedKinds {
  stages: Set<string>;
  drawables: Set<string>;
  /** Host values a cell's source names (`time`, `width`, …), by a word match. */
  host: Set<string>;
  errors: string[];
}

const CONTEXT = { registry: composeRegistry([createExtendedLibrary()]) };

export function plannedKinds(definition: unknown): PlannedKinds {
  const { input, cells } = planDefinition(definition, CONTEXT);
  const host = new Set<string>();
  for (const cell of cells) {
    // A shader's WGSL (D31) reads `u.time`.
    const [text, prefix] = isShaderCell(cell) ? [cell.shader, 'u\\.'] : [cell.value, ''];
    for (const name of HOST_NAMES)
      if (new RegExp(`\\b${prefix}${name}\\b`).test(text)) host.add(name);
  }
  const compiled = compileProgram(input, CONTEXT);
  const stages = new Set<string>(compiled.value.plan.stages.map(s => s.kind));
  const drawables = new Set<string>(
    [...analyze(input, CONTEXT).value.drawings.values()].map(d => d.drawable.kind)
  );
  const errors = compiled.diagnostics
    .filter(d => d.severity === 'error')
    .map(d => `${d.cellId ?? 'definition'}: ${d.message}`);
  return { stages, drawables, host, errors };
}
