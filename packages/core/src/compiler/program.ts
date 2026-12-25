/**
 * `compileProgram` (docs/compiler.md §2.11, ticket 0055): the whole
 * pipeline, input text to stage code. Pure: it returns source text and
 * never instantiates it. `Plot` switches to it in ticket 0057.
 */

import { analyzeAndPlan } from '../analysis/analyze.js';
import { ownDisplayDiagnostics } from '../analysis/display.js';
import { withReferences } from '../analysis/limits.js';
import { programNames } from '../analysis/program-names.js';
import type { CompileContext, PhaseResult, ProgramInput } from '../analysis/input.js';
import type { CompiledPlan } from './stage-codegen.js';
import { codegenPlan } from './stage-codegen.js';
import { withinTheStack } from '../analysis/overflow.js';

export function compileProgram(
  input: ProgramInput,
  ctx: CompileContext
): PhaseResult<CompiledPlan> {
  return withinTheStack(input, within => compileWithin(within, ctx));
}

function compileWithin(input: ProgramInput, ctx: CompileContext): PhaseResult<CompiledPlan> {
  const planned = analyzeAndPlan(input, ctx);
  const { program, plan } = planned.value;
  const compiled = codegenPlan(plan, program, ctx);
  return {
    value: { ...compiled.value, names: programNames(program, input) },
    diagnostics: [
      ...planned.diagnostics,
      ...ownDisplayDiagnostics(compiled.diagnostics).map(withReferences),
    ],
  };
}
