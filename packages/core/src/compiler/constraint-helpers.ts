/**
 * Constraint Helper Utilities
 *
 * Provides user-friendly APIs for specifying constraints on variables during compilation.
 * Converts shorthand constraint specifications to full Constraint objects.
 */

import {
  type Constraint,
  realConstraint,
  imaginaryConstraint,
  complexLiteralConstraint as _complexLiteralConstraint,
  unboundedConstraint,
  createConstraint as _createConstraint,
  pointRange as _pointRange,
  createRange as _createRange,
  intersectRanges,
} from '@versiera/mathlib';

/**
 * User-friendly constraint specification
 * Allows simple domain/bounds specification without full Constraint objects
 */
export interface ConstraintSpec {
  /** Domain constraint (common case shortcuts) */
  domain?: 'real' | 'nonnegative' | 'positive' | 'integer' | 'complex' | 'imaginary';

  /** Numeric bounds (for real numbers) */
  bounds?: {
    min?: number;
    minInclusive?: boolean;
    max?: number;
    maxInclusive?: boolean;
  };

  /** Purity constraint (for complex numbers) */
  pure?: 'real' | 'imaginary';

  /** Full constraint object (overrides all other fields if provided) */
  constraint?: Constraint;
}

/**
 * Map of variable names to constraints
 * Can be either Map<string, Constraint> or plain object with ConstraintSpec
 */
export type ConstraintMap = Map<string, Constraint> | Record<string, ConstraintSpec | Constraint>;

/**
 * Convert user-friendly ConstraintSpec to full Constraint object
 *
 * @param spec - User constraint specification
 * @returns Full Constraint object
 */
export function constraintSpecToConstraint(spec: ConstraintSpec | Constraint): Constraint {
  // If already a Constraint object (has real and imag fields), return as-is
  if (
    typeof spec === 'object' &&
    spec !== null &&
    'real' in spec &&
    'imag' in spec &&
    typeof spec.real === 'object' &&
    typeof spec.imag === 'object'
  ) {
    return spec as Constraint;
  }

  const constraintSpec = spec as ConstraintSpec;

  // If full constraint provided, use it
  if (constraintSpec.constraint) {
    return constraintSpec.constraint;
  }

  // Bounds given with a real domain narrow it: `{ domain: 'nonnegative', bounds: { max: 1 } }`.
  if (constraintSpec.domain && constraintSpec.bounds) {
    const domain = constraintSpecToConstraint({ domain: constraintSpec.domain });
    if (!isRealConstrained(domain)) return domain;
    const bounds = constraintSpecToConstraint({ bounds: constraintSpec.bounds });
    return _createConstraint(intersectRanges(domain.real, bounds.real), _pointRange(0));
  }

  // Handle domain shortcuts
  if (constraintSpec.domain) {
    switch (constraintSpec.domain) {
      case 'real':
        return realConstraint(-Infinity, false, Infinity, false);

      case 'nonnegative':
        return realConstraint(0, true, Infinity, false);

      case 'positive':
        return realConstraint(0, false, Infinity, false);

      case 'integer':
        // Integers are real numbers (no imaginary part)
        // Note: We can't perfectly represent "integers only" with ranges
        // This just marks it as real-valued
        return realConstraint(-Infinity, false, Infinity, false);

      case 'imaginary':
        return imaginaryConstraint(-Infinity, false, Infinity, false);

      case 'complex':
        return unboundedConstraint();
    }
  }

  // Handle pure real/imaginary
  if (constraintSpec.pure) {
    if (constraintSpec.pure === 'real') {
      // Use bounds if provided, otherwise unbounded real
      if (constraintSpec.bounds) {
        const {
          min = -Infinity,
          minInclusive = false,
          max = Infinity,
          maxInclusive = false,
        } = constraintSpec.bounds;
        return realConstraint(min, minInclusive, max, maxInclusive);
      }
      return realConstraint(-Infinity, false, Infinity, false);
    } else {
      // pure === 'imaginary'
      if (constraintSpec.bounds) {
        const {
          min = -Infinity,
          minInclusive = false,
          max = Infinity,
          maxInclusive = false,
        } = constraintSpec.bounds;
        return imaginaryConstraint(min, minInclusive, max, maxInclusive);
      }
      return imaginaryConstraint(-Infinity, false, Infinity, false);
    }
  }

  // Handle bounds only (assumes real)
  if (constraintSpec.bounds) {
    const {
      min = -Infinity,
      minInclusive = false,
      max = Infinity,
      maxInclusive = false,
    } = constraintSpec.bounds;
    return realConstraint(min, minInclusive, max, maxInclusive);
  }

  // Default: unbounded complex
  return unboundedConstraint();
}

/**
 * Convert ConstraintMap (user API) to Map<string, Constraint> (internal)
 *
 * @param constraintMap - User-provided constraint map
 * @returns Normalized Map<string, Constraint>
 */
export function normalizeConstraintMap(
  constraintMap?: ConstraintMap
): Map<string, Constraint> | undefined {
  if (!constraintMap) {
    return undefined;
  }

  // Already a Map<string, Constraint>
  if (constraintMap instanceof Map) {
    // Convert any ConstraintSpec values to Constraint objects
    const normalized = new Map<string, Constraint>();
    for (const [key, value] of constraintMap) {
      normalized.set(key, constraintSpecToConstraint(value as any));
    }
    return normalized;
  }

  // Plain object - convert to Map
  const normalized = new Map<string, Constraint>();
  for (const [key, value] of Object.entries(constraintMap)) {
    if (value !== undefined) {
      normalized.set(key, constraintSpecToConstraint(value));
    }
  }

  return normalized.size > 0 ? normalized : undefined;
}

/**
 * Get constraint for a variable from constraint map
 *
 * @param varName - Variable name
 * @param constraintMap - Constraint map
 * @returns Constraint if found, undefined otherwise
 */
export function getVariableConstraint(
  varName: string,
  constraintMap?: ReadonlyMap<string, Constraint>
): Constraint | undefined {
  return constraintMap?.get(varName);
}

/**
 * Check if a constraint is purely real (imaginary part is zero)
 *
 * @param constraint - Constraint to check
 * @returns True if purely real
 */
export function isRealConstrained(constraint: Constraint): boolean {
  return constraint.imag.min.value === 0 && constraint.imag.max.value === 0;
}

/**
 * Check if a constraint is purely imaginary (real part is zero)
 *
 * @param constraint - Constraint to check
 * @returns True if purely imaginary
 */
export function isImaginaryConstrained(constraint: Constraint): boolean {
  return constraint.real.min.value === 0 && constraint.real.max.value === 0;
}
