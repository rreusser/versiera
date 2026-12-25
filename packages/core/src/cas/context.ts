/**
 * CAS Context
 *
 * Provides runtime configuration for CAS operations, including math libraries,
 * type system, variable constraints, and future extensibility.
 */

import type { OperationRegistry, Constraint } from '@versiera/mathlib';
import type { NumberSystem } from './rewrites.js';

/**
 * Context object passed through CAS functions
 * Contains runtime configuration and resources needed for CAS operations
 */
export interface CASContext {
  /**
   * Operation registry for function evaluation and multi-target compilation
   * Enables constant folding like: gamma(5) → 24
   * Also provides constraint rules for value range inference
   */
  registry: OperationRegistry;

  /**
   * Optional variable constraints map
   * Allows users to specify constraints on variables (e.g., "x is real-valued")
   * Example: { x: realConstraint(-Infinity, false, Infinity, false) }
   */
  variableConstraints?: Map<string, Constraint>;

  /**
   * The number system the expression computes in (D30): `complex` (the
   * default) or `real`, a cell with `"numbers": "real"` (ticket 0212).
   * `simplify` applies only the rewrites that hold in it, and folds
   * literal calls with its signatures (`rewrites.ts`, ticket 0220).
   */
  numbers?: NumberSystem;

  /**
   * Identifier names that may have no value (D45 B2, ticket 1063): the
   * pipeline lists a definition, or an opaque node, with a missing branch
   * of `if` below it (`analysis/simplify.ts`). A rule that drops or
   * cancels a term does not fire on them (`cas/conditional.ts`).
   */
  noValue?: ReadonlySet<string>;

  /**
   * Identifier names that may be undefined on an interval (ticket 2591):
   * the pipeline lists a definition, or an opaque node, that calls a
   * function off its domain (`cas/undefined.ts`). Cancelling one leaves
   * `0 * name`, which is undefined where the name is.
   */
  gaps?: ReadonlySet<string>;
}

/**
 * Create a default CAS context
 * @param registry - Operation registry for function evaluation and compilation
 * @param variableConstraints - Optional map of variable name to constraint
 * @param numbers - The number system, `complex` when omitted (D30)
 */
export function createCASContext(
  registry: OperationRegistry,
  variableConstraints?: Map<string, Constraint>,
  numbers?: NumberSystem
): CASContext {
  return numbers ? { registry, variableConstraints, numbers } : { registry, variableConstraints };
}

/** The context with a set's parameters free: no outer constraint on their names. */
export function withoutVariables(
  context: CASContext,
  bindings: readonly { variable: { name: string } }[]
): CASContext {
  const outer = context.variableConstraints;
  if (!outer || !bindings.some(b => outer.has(b.variable.name))) return context;
  const inner = new Map(outer);
  for (const b of bindings) inner.delete(b.variable.name);
  return { ...context, variableConstraints: inner };
}
