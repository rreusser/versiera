/**
 * @versiera/core/compiler
 *
 * Multi-target compilation pipeline for mathematical expressions
 */

export { MissingEmitError, isMissingEmitError } from './errors.js';
export type { MissingEmitReason } from './errors.js';
export { EXTENDED_FUNCTION_NAMES, libraryHintFor } from '../registry/library-hints.js';

// Export constraint helpers
export {
  constraintSpecToConstraint,
  normalizeConstraintMap,
  getVariableConstraint,
  isRealConstrained,
  isImaginaryConstrained,
} from './constraint-helpers.js';
export type { ConstraintSpec, ConstraintMap } from './constraint-helpers.js';

// Stage code generation from the plan (docs/compiler.md §2.11, §5; ticket 0055)
export { codegenPlan, FIELD_ENTRY } from './stage-codegen.js';
export { SHADER_FRAGMENT_ENTRY, SHADER_VERTEX_ENTRY, SHADER_VIEW_BYTES } from './shader-module.js';
export type { StageCode, CompiledPlan } from './stage-codegen.js';
export {
  layoutUniforms,
  uniformDeclaration,
  USER_UNIFORM_GROUP,
  USER_UNIFORM_BINDING,
} from './uniform-layout.js';
export type { UniformLayout, UniformField } from './uniform-layout.js';
export { compileProgram } from './program.js';

// An expression as LaTeX, and a variable name as it prints one (ticket
// 1397), which axis labels use (ticket 1414).
export { latexName, toLatex } from './latex.js';
