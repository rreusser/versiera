/**
 * Base value types for the extensible runtime type system
 *
 * All values are first-class objects with class constructors,
 * enabling runtime type discrimination and extensibility.
 */

// =============================================================================
// Numeric Value Classes
// =============================================================================

/**
 * Real number value
 */
export class RealValue {
  constructor(public value: number) {}

  toString(): string {
    return String(this.value);
  }
}

/**
 * Complex number value with real and imaginary components
 */
export class ComplexValue {
  constructor(
    public re: number,
    public im: number
  ) {}

  toString(): string {
    if (this.im === 0) return String(this.re);
    if (this.re === 0) {
      if (this.im === 1) return 'i';
      if (this.im === -1) return '-i';
      return `${this.im}i`;
    }
    if (this.im >= 0) {
      const imagStr = this.im === 1 ? 'i' : `${this.im}i`;
      return `${this.re} + ${imagStr}`;
    } else {
      const imagStr = this.im === -1 ? 'i' : `${-this.im}i`;
      return `${this.re} - ${imagStr}`;
    }
  }
}

// =============================================================================
// Non-Numeric Value Classes
// =============================================================================

/**
 * String value
 */
export class StringValue {
  constructor(public value: string) {}

  toString(): string {
    return `"${this.value}"`;
  }
}

/**
 * Boolean value
 */
export class BooleanValue {
  constructor(public value: boolean) {}

  toString(): string {
    return String(this.value);
  }
}

// =============================================================================
// Value Type Union
// =============================================================================

/**
 * Union of all value types (closed, D21)
 */
export type Value = RealValue | ComplexValue | StringValue | BooleanValue;

// =============================================================================
// Type Guards
// =============================================================================

export function isRealValue(value: Value): value is RealValue {
  return value instanceof RealValue;
}

export function isComplexValue(value: Value): value is ComplexValue {
  return value instanceof ComplexValue;
}

export function isStringValue(value: Value): value is StringValue {
  return value instanceof StringValue;
}

export function isBooleanValue(value: Value): value is BooleanValue {
  return value instanceof BooleanValue;
}

// =============================================================================
// Helper Constructors
// =============================================================================

/**
 * Create a real value
 */
export function real(value: number): RealValue {
  return new RealValue(value);
}

/**
 * Create a complex value
 */
export function complex(re: number, im: number): ComplexValue {
  return new ComplexValue(re, im);
}

/**
 * Create a string value
 */
export function string(value: string): StringValue {
  return new StringValue(value);
}

/**
 * Create a boolean value
 */
export function boolean(value: boolean): BooleanValue {
  return new BooleanValue(value);
}
