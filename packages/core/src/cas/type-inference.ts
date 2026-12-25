/**
 * Type inference utilities for normalized AST nodes
 *
 * Provides pure functions for inferring and manipulating numeric types
 * on AST nodes without polluting normalization logic.
 */

import type { AST } from '../parser/main.js';
import { isValueNode } from '../parser/ast.js';
import {
  type OperationRegistry,
  type NumericType,
  promoteTypes,
  inferBinaryOpType,
  inferFunctionType,
  type Constraint,
  isPurelyReal,
  isPurelyImaginary,
} from '@versiera/mathlib';
import { isRealValue, isComplexValue, isStringValue, isBooleanValue } from '../values/main.js';
import { conditionalValues, isConditionalCall } from './conditional.js';

/**
 * Get the numeric type from a node.
 *
 * Reads the precomputed `.numericType` annotation if present. Otherwise,
 * for literal `Value` nodes, derives the type inline from the value
 * class. Same rationale as `getNodeConstraint`'s fallback: fold passes
 * synthesize unannotated `ValueNode`s, and reading them as `unknown`
 * poisons the parent's inference. See docs/decisions.md D6.
 */
export function getNodeType(node: AST): NumericType {
  const nt = (node as { numericType?: NumericType }).numericType;
  if (nt) return nt;

  if (isValueNode(node)) {
    const value = node.value;
    if (isRealValue(value)) return 'real';
    if (isComplexValue(value)) {
      if (value.im === 0) return 'real';
      if (value.re === 0) return 'imaginary';
      return 'complex';
    }
    // Boolean / string have no numeric type.
  }

  return 'unknown';
}

/**
 * Infer the numeric type of a node based on its structure
 * Assumes child nodes already have types inferred
 *
 * @param node - AST node to infer type for
 * @param registry - Optional operation registry for function type lookup
 */
export function inferNodeType(node: AST, registry?: OperationRegistry): NumericType {
  switch (node.type) {
    // Value nodes have intrinsic types based on their value class
    case 'Value': {
      if (!isValueNode(node)) return 'unknown';

      const value = node.value;

      if (isRealValue(value)) {
        return 'real';
      }

      if (isComplexValue(value)) {
        // Check if it's purely real or imaginary
        if (value.im === 0) return 'real';
        if (value.re === 0) return 'imaginary';
        return 'complex';
      }

      if (isBooleanValue(value) || isStringValue(value)) {
        return 'unknown';
      }

      // Other value types
      return 'unknown';
    }

    // Variables are unknown at compile time
    case 'Identifier':
      return 'unknown';

    // Unary operations
    case 'LogicalNot':
    case 'LogicalAnd':
    case 'LogicalOr':
      // Boolean operation, not numeric
      return 'unknown';

    // N-ary operations
    case 'Sum': {
      const sumTermTypes = (node as unknown as { terms: AST[] }).terms.map(getNodeType);
      // Sum of multiple terms - check for real+imaginary = complex
      if (sumTermTypes.includes('real') && sumTermTypes.includes('imaginary')) {
        return 'complex';
      }
      return promoteTypes(sumTermTypes);
    }

    case 'Product': {
      const productTypes = (node as unknown as { factors: AST[] }).factors.map(getNodeType);
      // Special rules for multiplication
      if (productTypes.length === 2) {
        return inferBinaryOpType('multiply', productTypes[0], productTypes[1]);
      }
      // For multiple factors, apply pairwise
      return productTypes.reduce((acc: NumericType, t: NumericType) =>
        inferBinaryOpType('multiply', acc, t)
      );
    }

    case 'Power': {
      const terms = (node as unknown as { terms: AST[] }).terms;
      if (terms.length < 2) return 'unknown';
      // Right-associative: a^(b^c)
      // Evaluate from right to left
      let powerType = getNodeType(terms[terms.length - 1]);
      for (let i = terms.length - 2; i >= 0; i--) {
        const baseType = getNodeType(terms[i]);
        powerType = inferBinaryOpType('pow', baseType, powerType);
      }
      return powerType;
    }

    // Function calls
    case 'CallExpression': {
      // The conditional's values join (D45 B3): one type, or ℂ for numbers.
      if (isConditionalCall(node)) {
        const types = new Set(conditionalValues(node).map(getNodeType));
        if (types.size === 1) return [...types][0];
        return [...types].every(t => t === 'real' || t === 'imaginary' || t === 'complex')
          ? 'complex'
          : 'unknown';
      }
      const funcName = (node as unknown as { callee: { name: string } }).callee.name;
      const argTypes = (node as unknown as { args: AST[] }).args.map(getNodeType);

      // Try to get type from registry if available
      if (registry) {
        const operation = registry.findOperation(funcName, argTypes);
        if (operation) {
          return operation.returnType;
        }
      }

      // Fallback to conservative type inference
      return inferFunctionType(funcName, argTypes);
    }

    // Statements and containers
    case 'ExpressionStatement':
      return getNodeType((node as unknown as { expression: AST }).expression);

    case 'ArrayExpression':
      // Arrays don't have a single numeric type
      return 'unknown';

    // Tuples and collections (ticket 0384): a tuple or a set is not a
    // number (D52 §1), so it has no numeric type; its components have theirs.
    case 'Tuple':
    case 'FiniteSet':
    case 'SetBuilder':
    case 'Binding':
    case 'Range':
      return 'unknown';

    // D53 §6: a sum or product has its body's type.
    case 'Reduce':
      return getNodeType((node as unknown as { body: AST }).body);

    case 'AssignmentExpression':
      return getNodeType((node as unknown as { right: AST }).right);

    default:
      return 'unknown';
  }
}

/**
 * Classify a constraint into the numeric type it proves.
 *
 * Per the constraint-is-source-of-truth principle (see docs/decisions.md
 * D11): a zero imaginary range proves real; a zero real range proves
 * imaginary; an identically-zero constraint is called real; anything else
 * is complex.
 */
export function constraintToNumericType(constraint: Constraint): 'real' | 'imaginary' | 'complex' {
  // isPurelyReal checks imag ≡ 0 (covers both real-only and identically-zero).
  if (isPurelyReal(constraint)) return 'real';
  if (isPurelyImaginary(constraint)) return 'imaginary';
  return 'complex';
}

/**
 * Refine a numeric type using constraint information.
 *
 * Type inference is necessarily conservative: `x ** 2` with `x: real`
 * infers `complex` because, in general, real^real can produce complex
 * (negative base + fractional exponent). Constraint inference, however,
 * derives `x ** 2 ≥ 0` — provably real.
 *
 * This bridges the gap: given a (possibly conservative) numeric type and
 * a constraint, return the tightest type both agree on. The constraint
 * never *widens* the type — it only narrows. Only `complex` and `unknown`
 * are eligible for refinement; concrete `real`/`imaginary` types are left
 * as-is, and `string`/`boolean` are never numeric.
 *
 * See docs/decisions.md D6.
 */
export function refineTypeViaConstraint(
  type: NumericType,
  constraint: Constraint | undefined
): NumericType {
  if (!constraint) return type;
  if (type !== 'complex' && type !== 'unknown') return type;

  const fromConstraint = constraintToNumericType(constraint);
  // Don't widen: if the constraint only proves `complex`, keep the
  // original (e.g. an unconstrained `unknown` stays `unknown`).
  if (fromConstraint === 'complex') return type;
  return fromConstraint;
}
