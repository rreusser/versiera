import type { OperationRegistry } from '@versiera/mathlib';
import { createCASContext } from '../cas/context.js';
import { simplify } from '../cas/simplify.js';
import { codegen, type CodeTarget, type GeneratedCode } from '../compiler/codegen.js';
import { normalizeConstraintMap, type ConstraintMap } from '../compiler/constraint-helpers.js';
import { isExpressionStatementNode } from '../parser/ast.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';

/**
 * One written operation through the code generator alone, with no plan
 * around it: what a call or a sum is written as. A whole expression is
 * `createMath().code` or `shader`.
 */
export function generated(
  source: string,
  options: {
    target: CodeTarget;
    registry: OperationRegistry;
    constraints?: ConstraintMap;
    /** Simplified first, which folds signed literals and annotates each node. */
    simplify?: boolean;
  }
): GeneratedCode {
  const { target, registry } = options;
  const constraints = normalizeConstraintMap(options.constraints);
  const parsed = parse(tokenize(source));
  const ast = options.simplify
    ? simplify(parsed, createCASContext(registry, constraints, 'real'))
    : parsed;
  return codegen(isExpressionStatementNode(ast) ? ast.expression : ast, {
    target,
    registry,
    constraints,
  });
}
