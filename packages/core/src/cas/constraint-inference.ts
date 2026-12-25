/**
 * Constraint Inference
 *
 * Infers value constraints for AST nodes based on their structure and child constraints.
 * Mirrors the structure of type-inference.ts but tracks range information instead of just types.
 */

import type { AST } from '../parser/main.js';
import { isValueNode } from '../parser/ast.js';
import type { CASContext } from './context.js';
import {
  type Constraint,
  unboundedConstraint,
  realLiteralConstraint,
  imaginaryLiteralConstraint,
  complexLiteralConstraint,
  addConstraints,
  multiplyConstraints,
  powerConstraint,
  isPurelyReal,
  unionConstraints,
} from '@versiera/mathlib';
import { conditionalValues, isConditionalCall } from './conditional.js';
import { isRealValue, isComplexValue, isBooleanValue, isStringValue } from '../values/main.js';

/**
 * Get the constraint from a node.
 *
 * Reads the precomputed `.constraint` annotation if present. Otherwise,
 * for literal `Value` nodes, derives the constraint inline from the
 * value. This fallback matters because the optimizer's fold passes
 * synthesize fresh `ValueNode`s (e.g. during coefficient extraction in
 * `simplify.ts`) that never go through the single-node annotation pass;
 * without it, an unannotated literal reads as unbounded and pessimism
 * propagates up the tree, defeating the type-narrowing system. See
 * docs/decisions.md D6.
 */
export function getNodeConstraint(node: AST): Constraint {
  const precomputed = (node as { constraint?: Constraint }).constraint;
  if (precomputed) return precomputed;

  if (isValueNode(node)) {
    const value = node.value;
    if (isRealValue(value)) return realLiteralConstraint(value.value);
    if (isComplexValue(value)) {
      if (value.im === 0) return realLiteralConstraint(value.re);
      if (value.re === 0) return imaginaryLiteralConstraint(value.im);
      return complexLiteralConstraint(value.re, value.im);
    }
    // Boolean / string values have no meaningful numeric range.
  }

  return unboundedConstraint();
}

/**
 * Attach a constraint to a node
 * Returns a new node with the constraint field set
 */
export function withConstraint<T extends AST>(node: T, constraint: Constraint): T {
  return { ...node, constraint };
}

/**
 * Infer the constraint of a node based on its structure
 * Assumes child nodes already have constraints inferred
 *
 * @param node - AST node to infer constraint for
 * @param context - CAS context with optional variable constraints
 */
export function inferNodeConstraint(node: AST, context: CASContext): Constraint {
  switch (node.type) {
    // Value nodes have exact constraints based on their value
    case 'Value': {
      if (!isValueNode(node)) return unboundedConstraint();

      const value = node.value;

      if (isRealValue(value)) {
        return realLiteralConstraint(value.value);
      }

      if (isComplexValue(value)) {
        const { re, im } = value;
        if (im === 0) {
          return realLiteralConstraint(re);
        } else if (re === 0) {
          return imaginaryLiteralConstraint(im);
        } else {
          return complexLiteralConstraint(re, im);
        }
      }

      if (isBooleanValue(value) || isStringValue(value)) {
        return unboundedConstraint();
      }

      // Other value types
      return unboundedConstraint();
    }

    // Variables: look up in context or return unbounded
    case 'Identifier': {
      const name = (node as { name: string }).name;
      if (context.variableConstraints?.has(name)) {
        return context.variableConstraints.get(name)!;
      }
      return unboundedConstraint();
    }

    // Unary operations
    case 'LogicalNot':
      // Boolean operation, not numeric
      return unboundedConstraint();

    // N-ary operations
    case 'Sum': {
      const sumTerms = (node as { terms: AST[] }).terms;
      if (sumTerms.length === 0) {
        return realLiteralConstraint(0);
      }

      // Sum of constraints: add all constraints together
      let result = getNodeConstraint(sumTerms[0]);
      for (let i = 1; i < sumTerms.length; i++) {
        const termConstraint = getNodeConstraint(sumTerms[i]);
        result = addConstraints(result, termConstraint);
      }
      return result;
    }

    case 'Product': {
      const productFactors = (node as { factors: AST[] }).factors;
      if (productFactors.length === 0) {
        return realLiteralConstraint(1);
      }

      // Product of constraints: multiply all constraints together
      let result = getNodeConstraint(productFactors[0]);
      for (let i = 1; i < productFactors.length; i++) {
        const factorConstraint = getNodeConstraint(productFactors[i]);
        result = multiplyConstraints(result, factorConstraint);
      }
      return result;
    }

    case 'Power': {
      const powerTerms = (node as { terms: AST[] }).terms;
      if (powerTerms.length < 2) {
        return unboundedConstraint();
      }

      // For now, only handle simple case: base^exponent where exponent is a literal
      if (powerTerms.length === 2) {
        const baseConstraint = getNodeConstraint(powerTerms[0]);
        const exponentNode = powerTerms[1];

        // If exponent is a numeric value (real), we can compute constraint
        if (isValueNode(exponentNode)) {
          const value = exponentNode.value;

          if (isRealValue(value)) {
            return powerConstraint(baseConstraint, value.value);
          }

          if (isComplexValue(value)) {
            if (value.im !== 0) {
              return unboundedConstraint(); // Complex exponent - too complex for now
            }
            return powerConstraint(baseConstraint, value.re);
          }
        }
      }

      // For complex power expressions, be conservative
      return unboundedConstraint();
    }

    // Function calls
    case 'CallExpression': {
      // The conditional's constraint is the hull of its values' (D45 B3).
      if (isConditionalCall(node)) {
        return conditionalValues(node).map(getNodeConstraint).reduce(unionConstraints);
      }
      const funcName = (node as { callee: { name: string } }).callee.name;
      const args = (node as { args: AST[] }).args;
      const argConstraints = args.map(getNodeConstraint);

      // Try to get constraint rule from registry
      if (context.registry) {
        // Get arg types to find the right operation. An untyped argument
        // whose constraint proves it real looks up the real signature, so
        // the real rule reads its range (ticket 1150: `exp(x)` > 0, not
        // the complex `exp`'s rule, which claims nothing).
        const argTypes = args.map((arg, i) => {
          const type = (arg as { numericType?: string }).numericType;
          return type ?? (isPurelyReal(argConstraints[i]) ? 'real' : 'unknown');
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const operation = context.registry.findOperation(funcName, argTypes as any[]);

        if (operation?.constraintRule) {
          return operation.constraintRule(argConstraints);
        }
      }

      return unboundedConstraint();
    }

    // Comparison operations
    case 'Comparison':
      // Comparisons return boolean, not numeric
      return unboundedConstraint();

    // Logical operations
    case 'LogicalAnd':
    case 'LogicalOr':
      // Logical operations return boolean, not numeric
      return unboundedConstraint();

    // Statements and containers
    case 'ExpressionStatement':
      return getNodeConstraint((node as { expression: AST }).expression);

    case 'ArrayExpression':
      // Arrays don't have a single constraint
      return unboundedConstraint();

    // Tuples and collections (ticket 0384): not numbers, so no numeric
    // constraint of their own.
    case 'Tuple':
    case 'FiniteSet':
    case 'SetBuilder':
    case 'Binding':
    case 'Range':
    case 'Reduce':
      return unboundedConstraint();

    case 'AssignmentExpression':
      return getNodeConstraint((node as { right: AST }).right);

    default:
      return unboundedConstraint();
  }
}
