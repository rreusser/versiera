/**
 * A corpus definition as the program input the plot compiles (ticket
 * 2253), for the planning benchmark and the tests that plan one, with
 * what the pipeline reports of it.
 */
import type { Diagnostic, ProgramInput } from '@versiera/core/analysis';
import { compileProgram, composeRegistry } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { planDefinition } from '@versiera/plot/internals';
import type { Example } from '../src/examples/load.js';

const WITH_EXTENDED = { registry: composeRegistry([createExtendedLibrary()]) };
const WITHOUT_LIBRARIES = { registry: composeRegistry() };

export function programInputOf(example: Pick<Example, 'definition'>): ProgramInput {
  return planDefinition(example.definition, WITH_EXTENDED).input;
}

/** What the pipeline reports of a definition, with the extended math library unless told (ticket 1452). */
export function diagnosticsOf(
  definition: Example['definition'],
  { extended = true }: { extended?: boolean } = {}
): readonly Diagnostic[] {
  const context = extended ? WITH_EXTENDED : WITHOUT_LIBRARIES;
  return compileProgram(planDefinition(definition, context).input, context).diagnostics;
}

/** The text a diagnostic's range covers: in its cell's value, display property or shader. */
export function markedText(definition: Example['definition'], d: Diagnostic): string | undefined {
  if (!d.range) return undefined;
  const { cells } = programInputOf({ definition });
  const cell = cells.find(c => c.id === d.cellId);
  const property = d.path?.[2] === 'display' ? String(d.path[3]) : undefined;
  const text = property === undefined ? cell?.source : cell?.display?.[property];
  return text?.slice(d.range[0], d.range[1]);
}
