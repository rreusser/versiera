/**
 * Numeric type system for type-aware evaluation
 *
 * The value types are fixed (D21: real, complex, boolean; `imaginary` is a
 * dispatch tag for a value known to lie on the imaginary axis). This module
 * holds the one table of how they promote and what a promotion costs.
 */

/**
 * Numeric type names
 */
export type NumericType = 'real' | 'imaginary' | 'complex' | 'string' | 'boolean' | 'unknown';

/**
 * Type promotion rules (backward compatibility)
 * - real is the most specific (subset of complex)
 * - imaginary is also specific (subset of complex)
 * - complex is more general (can represent real or imaginary)
 * - unknown is the most general (unknown runtime type)
 */
const TYPE_HIERARCHY: Record<string, number> = {
  real: 0,
  imaginary: 1,
  complex: 2,
  unknown: Infinity,
};

/**
 * Promote a set of types to their common type
 * Uses the most general type in the set
 *
 * @example
 * promoteTypes(['real', 'real']) → 'real'
 * promoteTypes(['real', 'imaginary']) → 'complex'
 * promoteTypes(['complex', 'unknown']) → 'unknown'
 */
export function promoteTypes(types: NumericType[]): NumericType {
  if (types.length === 0) return 'unknown';

  let maxLevel = -1;
  let result: NumericType = 'real';

  for (const type of types) {
    const level = TYPE_HIERARCHY[type];
    if (level > maxLevel) {
      maxLevel = level;
      result = type;
    }
  }

  // Special case: real + imaginary = complex
  if (types.includes('real') && types.includes('imaginary')) {
    return 'complex';
  }

  return result;
}

/**
 * Infer the result type of a binary operation
 *
 * @param op - Operation name (add, subtract, multiply, divide, pow)
 * @param left - Left operand type
 * @param right - Right operand type
 */
export function inferBinaryOpType(op: string, left: NumericType, right: NumericType): NumericType {
  // If either operand is unknown, result is unknown
  if (left === 'unknown' || right === 'unknown') {
    return 'unknown';
  }

  switch (op) {
    case 'add':
    case 'subtract':
      // Addition/subtraction of real + imaginary → complex
      if (
        (left === 'real' && right === 'imaginary') ||
        (left === 'imaginary' && right === 'real')
      ) {
        return 'complex';
      }
      // Otherwise, promote to the more general type
      return promoteTypes([left, right]);

    case 'multiply':
    case 'divide':
      // real * imaginary → imaginary
      if (
        (left === 'real' && right === 'imaginary') ||
        (left === 'imaginary' && right === 'real')
      ) {
        return 'imaginary';
      }
      // imaginary * imaginary → real (i * i = -1)
      if (left === 'imaginary' && right === 'imaginary') {
        return 'real';
      }
      // Otherwise, promote to the more general type
      return promoteTypes([left, right]);

    case 'pow':
      // Power operations can produce complex results
      // e.g., (-1)^0.5 = i
      // For safety, if any operand is complex or if exponent could make result complex
      if (left === 'complex' || right === 'complex') {
        return 'complex';
      }
      // real^real could be complex if base is negative and exponent is fractional
      // Conservative: mark as complex
      if (left === 'real' && right === 'real') {
        return 'complex';
      }
      return promoteTypes([left, right]);

    case 'mod':
      // Modulo typically preserves the type of the dividend
      return left;

    default:
      // Unknown operation - be conservative
      return promoteTypes([left, right]);
  }
}

/**
 * Infer the result type of a function call (conservative fallback)
 *
 * This is a fallback for when the math library doesn't provide type information.
 * The actual function type should come from the math library registry.
 *
 * @param name - Function name (unused, kept for API compatibility)
 * @param argTypes - Argument types
 */
export function inferFunctionType(name: string, argTypes: NumericType[]): NumericType {
  // If any argument is unknown, result is unknown
  if (argTypes.includes('unknown')) {
    return 'unknown';
  }

  // Conservative fallback: if any argument is complex or imaginary, result is complex
  // Otherwise, promote all argument types
  const hasComplexArg = argTypes.some(t => t === 'complex' || t === 'imaginary');

  return hasComplexArg ? 'complex' : promoteTypes(argTypes);
}

/**
 * Check if a type is compatible with (can be used as) another type
 * e.g., 'real' is compatible with 'complex', but not vice versa
 */
export function isCompatible(actualType: NumericType, expectedType: NumericType): boolean {
  // Unknown is only compatible with unknown
  if (actualType === 'unknown' || expectedType === 'unknown') {
    return actualType === expectedType;
  }

  // Same type is always compatible
  if (actualType === expectedType) {
    return true;
  }

  // real is compatible with complex
  if (actualType === 'real' && expectedType === 'complex') {
    return true;
  }

  // imaginary is compatible with complex
  if (actualType === 'imaginary' && expectedType === 'complex') {
    return true;
  }

  return false;
}

/**
 * The cost of passing a value of type `actual` where `expected` is wanted,
 * for overload resolution: the rise in `TYPE_HIERARCHY` (real → complex
 * costs 2, imaginary → complex 1). Only meaningful when
 * `isCompatible(actual, expected)`.
 */
export function coercionCost(actual: NumericType, expected: NumericType): number {
  return Math.max(0, TYPE_HIERARCHY[expected] - TYPE_HIERARCHY[actual]);
}
