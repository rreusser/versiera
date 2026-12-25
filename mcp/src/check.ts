/**
 * A definition's problems, with no browser and no GPU (ticket 2876): the
 * schema, then the whole compiler, as the plot runs them.
 */
import { compileProgram, composeRegistry } from '../../packages/core/dist/main.js';
import { createExtendedLibrary } from '../../packages/mathlib-extended/dist/main.js';
import { parsePlotSpecParts, type Diagnostic } from '../../packages/plot/dist/main.js';
import { identifyCells, planDefinition } from '../../packages/plot/dist/internals.js';

export const CONTEXT = { registry: composeRegistry([createExtendedLibrary()]) };

export function check(definition: unknown): Diagnostic[] {
  const { spec, problems, cellIndices } = parsePlotSpecParts(definition);
  const out: Diagnostic[] = problems.map(({ limit, path, ...p }) => ({
    severity: 'error',
    phase: 'schema',
    ...(limit ? { code: 'not-supported', limit } : {}),
    path: [...path],
    ...p,
  }));
  // Cells keep the ids the plot gives them, `cell-N` by position, though
  // the parse dropped a bad one before them.
  const cells = spec.cells ?? [];
  const flat: { id?: string }[] = Array.from(
    { length: Math.max(-1, ...cellIndices) + 1 },
    () => ({})
  );
  cells.forEach((c, i) => c.id !== undefined && (flat[cellIndices[i]] = { id: c.id }));
  const ids = identifyCells(flat);
  const planned = planDefinition(
    { ...spec, cells: cells.map((c, i) => ({ ...c, id: ids[cellIndices[i]].id })) },
    CONTEXT
  );
  for (const p of planned.displayProblems)
    out.push({ severity: 'error', phase: 'schema', path: ['display', p.key], message: p.message });
  for (const d of compileProgram(planned.input, CONTEXT).diagnostics) {
    // An inherited expression a cell cannot read is not that cell's error.
    const key = d.path?.[2] === 'display' ? String(d.path[3]) : undefined;
    if (key !== undefined && planned.inheritedKeys.get(d.cellId ?? '')?.has(key)) continue;
    out.push(d as Diagnostic);
  }
  return out;
}
