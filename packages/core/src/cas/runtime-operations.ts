/**
 * Literal arithmetic for the CAS, through the operation registry.
 *
 * `simplify` folds literal sums, products and powers by calling the
 * `add`, `multiply` and `pow` operations of the registry its context
 * was given, the same registry that folds function calls. There is no
 * arithmetic of its own here: a registry without the operation for the
 * operands' types folds nothing, and the caller keeps the node
 * (ticket 0061; "layers never register math impls").
 *
 * Each fold takes the number system (D30, ticket 0220). In `real` the
 * registry's match for the operands' types is used, so `sqrt(-4)` is
 * `NaN`. In `complex` (the default) the signature is chosen as the type
 * phase chooses it: a real signature with a declared real domain
 * (`realDomain.nonRealOutside`) is kept only when the literals are inside
 * that domain, and otherwise the complex signature of the same name runs
 * on the promoted operands, so `sqrt(-4)` is `2i`.
 */

import type { AST } from '../parser/ast.js';
import { createBooleanNode, isValueNode, ValueNode } from '../parser/ast.js';
import {
  type OperationRegistry,
  type NumericType,
  realLiteralConstraint,
  realDomainStatus,
} from '@versiera/mathlib';
import { ComplexValue, RealValue, isComplexValue, isRealValue } from '../values/main.js';
import type { NumberSystem } from './rewrites.js';

/** A literal as the registry takes it: its numeric type and its value. */
export type Operand = { type: NumericType; value: number | { re: number; im: number } };

/**
 * A literal node as a registry operand: a real as `real` and a number,
 * any other number (`2i`, `1 + 2i`) as `complex` and `{re, im}`. Null
 * for anything that is not a numeric literal.
 */
export function toOperand(node: AST): Operand | null {
  if (!isValueNode(node)) return null;
  const v = node.value;
  if (isRealValue(v)) return { type: 'real', value: v.value };
  if (isComplexValue(v)) return { type: 'complex', value: { re: v.re, im: v.im } };
  return null;
}

/** An operation's result as a literal node, or null if it is not a number or a boolean. */
export function fromResult(result: unknown): AST | null {
  // A predicate (`inpolygon`, ticket 0510) folds to its boolean.
  if (typeof result === 'boolean') return createBooleanNode(result);
  if (typeof result === 'number') return new ValueNode(new RealValue(result));
  if (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as { re?: unknown }).re === 'number' &&
    typeof (result as { im?: unknown }).im === 'number'
  ) {
    const { re, im } = result as { re: number; im: number };
    return new ValueNode(new ComplexValue(re, im));
  }
  return null;
}

/**
 * `name(...operands)` evaluated with the signature the number system
 * takes for them, or null if the registry has none (or it throws, or
 * the result is not a number).
 */
function evaluateIn(
  name: string,
  operands: readonly Operand[],
  registry: OperationRegistry,
  numbers: NumberSystem
): AST | null {
  const match = registry.findSignatureMatch(
    name,
    operands.map(o => o.type)
  );
  if (!match) return null;
  let signature = match.signature;
  let values = operands.map(o => o.value);
  const domain = signature.realDomain;
  if (
    numbers === 'complex' &&
    domain?.nonRealOutside &&
    signature.argTypes.every(t => t === 'real') &&
    operands.every(o => o.type === 'real') &&
    realDomainStatus(
      domain,
      operands.map(o => realLiteralConstraint(o.value as number))
    ) !== 'inside'
  ) {
    const complex = registry.findSignatureMatch(
      name,
      operands.map(() => 'complex')
    );
    if (complex && complex.signature.argTypes.every(t => t === 'complex')) {
      signature = complex.signature;
      values = operands.map(o => ({ re: o.value as number, im: 0 }));
    }
  }
  // Left as a call, so that running it reports the limit (ticket 2596).
  if (signature.limit?.beyond(...values)) return null;
  const evaluate = signature.targets['js-runtime']?.evaluate;
  if (!evaluate) return null;
  try {
    return fromResult(evaluate(...values));
  } catch {
    // Everything: this runs a library's own code. The call is left as written, so running it says why.
    return null;
  }
}

function evalBinary(
  op: string,
  left: AST,
  right: AST,
  registry: OperationRegistry,
  numbers: NumberSystem
): AST | null {
  const a = toOperand(left);
  const b = toOperand(right);
  if (!a || !b) return null;
  return evaluateIn(op, [a, b], registry, numbers);
}

/** `left + right` for two literals, or null if the registry cannot. */
export function evalAdd(
  left: AST,
  right: AST,
  registry: OperationRegistry,
  numbers: NumberSystem = 'complex'
): AST | null {
  return evalBinary('add', left, right, registry, numbers);
}

/** `left * right` for two literals, or null if the registry cannot. */
export function evalMultiply(
  left: AST,
  right: AST,
  registry: OperationRegistry,
  numbers: NumberSystem = 'complex'
): AST | null {
  return evalBinary('multiply', left, right, registry, numbers);
}

/** `base ** exponent` for two literals, or null if the registry cannot. */
export function evalPower(
  base: AST,
  exponent: AST,
  registry: OperationRegistry,
  numbers: NumberSystem = 'complex'
): AST | null {
  return evalBinary('pow', base, exponent, registry, numbers);
}

/**
 * `name(...args)` for literal arguments, or null if any argument is not
 * a numeric literal or the registry has no signature their types reach.
 * A complex argument is passed whole, so only a complex signature can
 * answer it (ticket 0263).
 */
export function evalCall(
  name: string,
  args: AST[],
  registry: OperationRegistry,
  numbers: NumberSystem = 'complex'
): AST | null {
  const operands: Operand[] = [];
  for (const arg of args) {
    const operand = toOperand(arg);
    if (!operand) return null;
    operands.push(operand);
  }
  return evaluateIn(name, operands, registry, numbers);
}
