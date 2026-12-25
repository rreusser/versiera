/**
 * Value Constraint System
 *
 * Tracks constraints on complex values using rectangular bounds on the complex plane.
 * Enables reasoning about value ranges and purity (real/imaginary) without verbose type unions.
 *
 * Examples:
 * - Pure real: {real: [-∞, +∞], imag: [0, 0]}
 * - Pure imaginary: {real: [0, 0], imag: [-∞, +∞]}
 * - cos(x) for real x: {real: [-1, 1], imag: [0, 0]}
 * - Unknown complex: {real: [-∞, +∞], imag: [-∞, +∞]}
 */

/**
 * Bound represents a single endpoint of a range
 * @property value - The numeric value of the bound
 * @property inclusive - Whether the bound includes the value (true) or excludes it (false)
 */
export interface Bound {
  value: number;
  inclusive: boolean;
}

/**
 * Range represents an interval [min, max] or (min, max) or combinations
 * Uses -Infinity and +Infinity for unbounded ranges
 */
export interface Range {
  min: Bound;
  max: Bound;
}

/**
 * Constraint represents rectangular bounds on the complex plane
 * Tracks both real and imaginary components independently
 */
export interface Constraint {
  real: Range;
  imag: Range;
  /**
   * Every value is a whole number: a `sum`'s index (D53 §6, ticket 1010),
   * and sums and products of one with whole numbers. Set only from an
   * index, so constraints of literals alone never carry it.
   */
  integer?: true;
}

/** A real constraint whose every value is a whole number: flagged, or one integer point. */
export function isIntegerValued(c: Constraint): boolean {
  if (!(c.imag.min.value === 0 && c.imag.max.value === 0)) return false;
  if (c.integer) return true;
  return c.real.min.value === c.real.max.value && Number.isInteger(c.real.min.value);
}

/** `out`, flagged `integer` when an operand is an index and both are whole numbers. */
function keepInteger(out: Constraint, a: Constraint, b: Constraint): Constraint {
  if (!(a.integer || b.integer) || !isIntegerValued(a) || !isIntegerValued(b)) return out;
  return { ...out, integer: true };
}

/* ============================================================================
 * Constructor functions
 * ============================================================================ */

/**
 * Create a bound
 */
export function createBound(value: number, inclusive: boolean): Bound {
  return { value, inclusive };
}

/**
 * Create a range from min and max bounds
 */
export function createRange(
  minValue: number,
  minInclusive: boolean,
  maxValue: number,
  maxInclusive: boolean
): Range {
  return {
    min: createBound(minValue, minInclusive),
    max: createBound(maxValue, maxInclusive),
  };
}

/**
 * Create a constraint from real and imaginary ranges
 */
export function createConstraint(real: Range, imag: Range): Constraint {
  return { real, imag };
}

/**
 * Create an unbounded range (-∞, +∞)
 */
export function unboundedRange(): Range {
  return createRange(-Infinity, false, Infinity, false);
}

/**
 * Create a point range [value, value] (single value)
 */
export function pointRange(value: number): Range {
  return createRange(value, true, value, true);
}

/**
 * Create an unbounded complex constraint (unknown value)
 */
export function unboundedConstraint(): Constraint {
  return createConstraint(unboundedRange(), unboundedRange());
}

/**
 * Create a constraint for a pure real value with known range
 */
export function realConstraint(
  minValue: number,
  minInclusive: boolean,
  maxValue: number,
  maxInclusive: boolean
): Constraint {
  return createConstraint(
    createRange(minValue, minInclusive, maxValue, maxInclusive),
    pointRange(0)
  );
}

/**
 * Create a constraint for a pure imaginary value with known range
 */
export function imaginaryConstraint(
  minValue: number,
  minInclusive: boolean,
  maxValue: number,
  maxInclusive: boolean
): Constraint {
  return createConstraint(
    pointRange(0),
    createRange(minValue, minInclusive, maxValue, maxInclusive)
  );
}

/**
 * Create a constraint for a known real literal value
 */
export function realLiteralConstraint(value: number): Constraint {
  return createConstraint(pointRange(value), pointRange(0));
}

/**
 * Create a constraint for a known imaginary literal value
 */
export function imaginaryLiteralConstraint(value: number): Constraint {
  return createConstraint(pointRange(0), pointRange(value));
}

/**
 * Create a constraint for a known complex literal value
 */
export function complexLiteralConstraint(real: number, imag: number): Constraint {
  return createConstraint(pointRange(real), pointRange(imag));
}

/* ============================================================================
 * Query functions
 * ============================================================================ */

/**
 * Check if a range is exactly zero
 */
export function isZeroRange(range: Range): boolean {
  return (
    range.min.value === 0 && range.max.value === 0 && range.min.inclusive && range.max.inclusive
  );
}

/**
 * Check if a range is unbounded
 */
export function isUnboundedRange(range: Range): boolean {
  return range.min.value === -Infinity && range.max.value === Infinity;
}

/**
 * Check if a range represents a single point value
 */
export function isPointRange(range: Range): boolean {
  return (
    range.min.value === range.max.value &&
    range.min.inclusive &&
    range.max.inclusive &&
    isFinite(range.min.value)
  );
}

/**
 * Get the point value from a point range, or undefined if not a point
 */
export function getPointValue(range: Range): number | undefined {
  if (isPointRange(range)) {
    return range.min.value;
  }
  return undefined;
}

/**
 * Check if constraint represents a purely real value (imaginary part is zero)
 */
export function isPurelyReal(constraint: Constraint): boolean {
  return isZeroRange(constraint.imag);
}

/**
 * Check if constraint represents a purely imaginary value (real part is zero)
 */
export function isPurelyImaginary(constraint: Constraint): boolean {
  return isZeroRange(constraint.real);
}

/**
 * Check if constraint represents a complex value (both components can be non-zero)
 */
export function isComplex(constraint: Constraint): boolean {
  return !isPurelyReal(constraint) && !isPurelyImaginary(constraint);
}

/**
 * Check if constraint is completely unbounded
 */
export function isUnbounded(constraint: Constraint): boolean {
  return isUnboundedRange(constraint.real) && isUnboundedRange(constraint.imag);
}

/**
 * Check if a range contains a specific value
 */
export function rangeContains(range: Range, value: number): boolean {
  const minOk = range.min.inclusive ? value >= range.min.value : value > range.min.value;
  const maxOk = range.max.inclusive ? value <= range.max.value : value < range.max.value;
  return minOk && maxOk;
}

/**
 * Check if two bounds are equal
 */
export function boundsEqual(a: Bound, b: Bound): boolean {
  return a.value === b.value && a.inclusive === b.inclusive;
}

/**
 * Check if two ranges are equal
 */
export function rangesEqual(a: Range, b: Range): boolean {
  return boundsEqual(a.min, b.min) && boundsEqual(a.max, b.max);
}

/* ============================================================================
 * Range arithmetic operations
 * ============================================================================ */

/**
 * Compute the intersection of two ranges (tighten constraints)
 * Returns the narrowest range that satisfies both constraints
 */
export function intersectRanges(a: Range, b: Range): Range {
  // Find max of mins
  let minValue: number;
  let minInclusive: boolean;
  if (a.min.value > b.min.value) {
    minValue = a.min.value;
    minInclusive = a.min.inclusive;
  } else if (a.min.value < b.min.value) {
    minValue = b.min.value;
    minInclusive = b.min.inclusive;
  } else {
    // Equal values - AND the inclusivity (both must include for intersection to include)
    minValue = a.min.value;
    minInclusive = a.min.inclusive && b.min.inclusive;
  }

  // Find min of maxs
  let maxValue: number;
  let maxInclusive: boolean;
  if (a.max.value < b.max.value) {
    maxValue = a.max.value;
    maxInclusive = a.max.inclusive;
  } else if (a.max.value > b.max.value) {
    maxValue = b.max.value;
    maxInclusive = b.max.inclusive;
  } else {
    // Equal values - AND the inclusivity
    maxValue = a.max.value;
    maxInclusive = a.max.inclusive && b.max.inclusive;
  }

  return createRange(minValue, minInclusive, maxValue, maxInclusive);
}

/**
 * Compute the union of two ranges (loosen constraints)
 * Returns the widest range that contains both ranges
 */
export function unionRanges(a: Range, b: Range): Range {
  // Find min of mins
  let minValue: number;
  let minInclusive: boolean;
  if (a.min.value < b.min.value) {
    minValue = a.min.value;
    minInclusive = a.min.inclusive;
  } else if (a.min.value > b.min.value) {
    minValue = b.min.value;
    minInclusive = b.min.inclusive;
  } else {
    // Equal values - OR the inclusivity (either can include for union to include)
    minValue = a.min.value;
    minInclusive = a.min.inclusive || b.min.inclusive;
  }

  // Find max of maxs
  let maxValue: number;
  let maxInclusive: boolean;
  if (a.max.value > b.max.value) {
    maxValue = a.max.value;
    maxInclusive = a.max.inclusive;
  } else if (a.max.value < b.max.value) {
    maxValue = b.max.value;
    maxInclusive = b.max.inclusive;
  } else {
    // Equal values - OR the inclusivity
    maxValue = a.max.value;
    maxInclusive = a.max.inclusive || b.max.inclusive;
  }

  return createRange(minValue, minInclusive, maxValue, maxInclusive);
}

/**
 * Add two ranges: result range = a + b
 * [a1, a2] + [b1, b2] = [a1+b1, a2+b2]
 */
export function addRanges(a: Range, b: Range): Range {
  const minValue = a.min.value + b.min.value;
  const maxValue = a.max.value + b.max.value;
  // Inclusivity: result is inclusive if both inputs are inclusive at that endpoint
  const minInclusive = a.min.inclusive && b.min.inclusive;
  const maxInclusive = a.max.inclusive && b.max.inclusive;

  return createRange(minValue, minInclusive, maxValue, maxInclusive);
}

/**
 * Negate a range: result range = -a
 * -[a1, a2] = [-a2, -a1]
 */
export function negateRange(a: Range): Range {
  return createRange(-a.max.value, a.max.inclusive, -a.min.value, a.min.inclusive);
}

/**
 * Subtract two ranges: result range = a - b
 * [a1, a2] - [b1, b2] = [a1-b2, a2-b1]
 */
export function subtractRanges(a: Range, b: Range): Range {
  return addRanges(a, negateRange(b));
}

/**
 * Multiply two ranges: result range = a * b
 * This is conservative - considers all four corner products
 */
export function multiplyRanges(a: Range, b: Range): Range {
  // Special case: if either range is exactly zero, result is zero
  if (isZeroRange(a) || isZeroRange(b)) {
    return pointRange(0);
  }

  // The four corner products. A corner is attained (an inclusive bound)
  // when both of its factors' bounds are, and it is finite; an infinite
  // bound is never inclusive. Ticket 0456: inclusivity is per corner, so
  // a finite end such as 2 · 0 = 0 stays closed when another corner is
  // infinite (it was made open, which wrongly excluded 0).
  const corners: [number, boolean][] = [
    [a.min.value * b.min.value, a.min.inclusive && b.min.inclusive],
    [a.min.value * b.max.value, a.min.inclusive && b.max.inclusive],
    [a.max.value * b.min.value, a.max.inclusive && b.min.inclusive],
    [a.max.value * b.max.value, a.max.inclusive && b.max.inclusive],
  ];
  const products = corners.map(c => c[0]);

  const minValue = Math.min(...products);
  const maxValue = Math.max(...products);
  const attained = (v: number) =>
    Number.isFinite(v) && corners.some(([p, inclusive]) => p === v && inclusive);
  const minInclusive = attained(minValue);
  const maxInclusive = attained(maxValue);

  return createRange(minValue, minInclusive, maxValue, maxInclusive);
}

/**
 * Compute reciprocal of a range: result range = 1/a
 * This is tricky when range includes zero
 */
export function reciprocalRange(a: Range): Range {
  // If range includes zero, result is unbounded (division by zero)
  if (rangeContains(a, 0)) {
    return unboundedRange();
  }

  // If range doesn't include zero, reciprocal flips and inverts order
  // 1/[a, b] = [1/b, 1/a] (when a, b have same sign). An excluded zero
  // endpoint sends its side to infinity with the range's own sign: `1/0`
  // is `+∞` even for `[-1, 0)`, whose reciprocals run to `-∞` (ticket 0257).
  const minRecip = a.max.value === 0 ? -Infinity : 1 / a.max.value;
  const maxRecip = a.min.value === 0 ? Infinity : 1 / a.min.value;

  return {
    min: soundBound(minRecip, a.max.inclusive),
    max: soundBound(maxRecip, a.min.inclusive),
  };
}

/**
 * Raise a range to a power: result range = a^n.
 *
 * For an integer `n` the result contains `v^n` for every finite `v^n`
 * with `v` in the range, and keeps an endpoint inclusive exactly when
 * it is attained (ticket 0250). A negative power is the reciprocal of
 * the positive one, so it is unbounded above near a zero of the base.
 * A non-integer exponent is handled the same way over a nonnegative
 * base (ticket 0258); over a base that reaches below zero the result
 * can be complex, so the range is unbounded.
 */
export function powerRange(base: Range, exponent: number): Range {
  // Special cases
  if (exponent === 0) {
    return pointRange(1); // x^0 = 1 for all x, including 0 in IEEE
  }

  if (exponent === 1) {
    return base; // x^1 = x
  }

  if (Number.isInteger(exponent)) {
    if (exponent < 0) return reciprocalPowerRange(powerRange(base, -exponent));
    const f = (v: number): number => Math.pow(v, exponent);
    // Odd: strictly increasing on ℝ. Even: strictly increasing on |x|.
    return monotoneRange(exponent % 2 === 0 ? absRange(base) : base, f, true);
  }

  // A fractional power of a negative base is complex (out of scope here).
  if (base.min.value < 0) return unboundedRange();

  // A fractional power is strictly monotone on [0, ∞), so each endpoint
  // keeps its inclusivity (ticket 0258). Endpoints are evaluated as
  // `v ** p` directly: `1 / v ** -p` can differ by an ulp and miss them.
  if (exponent > 0) return monotoneRange(base, v => Math.pow(v, exponent), true);
  // Decreasing: map through -v so the image is increasing. 0 ** p is +∞.
  return monotoneRange(negateRange(base), v => Math.pow(-v, exponent), true);
}

/**
 * `1/p` for `p` the range of a positive integer power. Unlike
 * `reciprocalRange` it keeps the bounded side when `p` only touches
 * zero: `1/[0, 4]` is `[1/4, ∞)`, since `1/0` is not a finite value.
 */
function reciprocalPowerRange(p: Range): Range {
  if (p.min.value < 0 && p.max.value > 0) return unboundedRange();
  if (p.max.value <= 0) {
    if (p.min.value === 0) return unboundedRange(); // p is [0, 0]
    return negateRange(reciprocalPowerRange(negateRange(p)));
  }
  // p ⊆ [0, ∞) and p.max > 0.
  const max: Bound =
    p.min.value === 0 ? createBound(Infinity, false) : soundBound(1 / p.min.value, p.min.inclusive);
  return { min: soundBound(1 / p.max.value, p.max.inclusive), max };
}

/* ============================================================================
 * Range images of elementary functions (ticket 0225)
 *
 * Each returns a range that contains f(v) for every v in the input
 * range. An infinite endpoint is always exclusive; a finite endpoint
 * whose attainment is not tracked is inclusive, which is the wider and
 * therefore sound choice.
 * ============================================================================ */

/** A bound at `value`, exclusive when infinite. */
function soundBound(value: number, inclusive: boolean): Bound {
  return createBound(value, isFinite(value) && inclusive);
}

/**
 * The image of a range under a non-decreasing function `f` (floor,
 * ceil, round). With `strict`, f is strictly increasing (exp, tanh,
 * atan) and each endpoint keeps its inclusivity; otherwise a finite
 * endpoint becomes inclusive, since a step function attains f(min) on an
 * open interval above min.
 */
export function monotoneRange(a: Range, f: (x: number) => number, strict = false): Range {
  const lo = f(a.min.value);
  const hi = f(a.max.value);
  return {
    min: soundBound(lo, strict ? a.min.inclusive : true),
    max: soundBound(hi, strict ? a.max.inclusive : true),
  };
}

/** |a|: the range of the absolute value over `a`. */
export function absRange(a: Range): Range {
  if (a.min.value >= 0) return a;
  if (a.max.value <= 0) return negateRange(a);
  // Straddles zero: |x| reaches 0, and its largest value at the far end.
  const lo = -a.min.value;
  const hi = a.max.value;
  const max =
    lo > hi ? a.min : hi > lo ? a.max : createBound(hi, a.min.inclusive || a.max.inclusive);
  return { min: createBound(0, true), max: soundBound(Math.abs(max.value), max.inclusive) };
}

/** The lower of two bounds; at a tie the inclusive one (the wider). */
function lowerBound(a: Bound, b: Bound): Bound {
  if (a.value !== b.value) return a.value < b.value ? a : b;
  return createBound(a.value, a.inclusive || b.inclusive);
}

/** The higher of two bounds; at a tie the inclusive one (the wider). */
function upperBound(a: Bound, b: Bound): Bound {
  if (a.value !== b.value) return a.value > b.value ? a : b;
  return createBound(a.value, a.inclusive || b.inclusive);
}

/** The range of min(x, y) for x in `a`, y in `b`. */
export function minRanges(a: Range, b: Range): Range {
  return { min: lowerBound(a.min, b.min), max: lowerBound(a.max, b.max) };
}

/** The range of max(x, y) for x in `a`, y in `b`. */
export function maxRanges(a: Range, b: Range): Range {
  return { min: upperBound(a.min, b.min), max: upperBound(a.max, b.max) };
}

/* ============================================================================
 * Constraint arithmetic operations
 * ============================================================================ */

/**
 * Union two constraints (loosen both real and imaginary components)
 */
export function unionConstraints(a: Constraint, b: Constraint): Constraint {
  return createConstraint(unionRanges(a.real, b.real), unionRanges(a.imag, b.imag));
}

/**
 * Add two constraints: (a + bi) + (c + di) = (a+c) + (b+d)i
 */
export function addConstraints(a: Constraint, b: Constraint): Constraint {
  return keepInteger(createConstraint(addRanges(a.real, b.real), addRanges(a.imag, b.imag)), a, b);
}

/**
 * Negate a constraint: -(a + bi) = -a - bi
 */
export function negateConstraint(a: Constraint): Constraint {
  const out = createConstraint(negateRange(a.real), negateRange(a.imag));
  return a.integer ? { ...out, integer: true } : out;
}

/**
 * Multiply two constraints: (a + bi)(c + di) = (ac - bd) + (ad + bc)i
 * Conservative rectangular bounds
 */
export function multiplyConstraints(a: Constraint, b: Constraint): Constraint {
  // (a + bi)(c + di) = (ac - bd) + (ad + bc)i
  const ac = multiplyRanges(a.real, b.real);
  const bd = multiplyRanges(a.imag, b.imag);
  const ad = multiplyRanges(a.real, b.imag);
  const bc = multiplyRanges(a.imag, b.real);

  const realPart = subtractRanges(ac, bd);
  const imagPart = addRanges(ad, bc);

  return keepInteger(createConstraint(realPart, imagPart), a, b);
}

/**
 * Compute reciprocal of a constraint: 1/(a + bi)
 * Conservative: if constraint includes zero, return unbounded
 */
export function reciprocalConstraint(a: Constraint): Constraint {
  // If constraint could be zero, reciprocal is unbounded
  if (rangeContains(a.real, 0) && rangeContains(a.imag, 0)) {
    return unboundedConstraint();
  }

  // For purely real, use real reciprocal
  if (isPurelyReal(a)) {
    return createConstraint(reciprocalRange(a.real), pointRange(0));
  }

  // For purely imaginary, 1/(bi) = -i/b
  if (isPurelyImaginary(a)) {
    return createConstraint(pointRange(0), negateRange(reciprocalRange(a.imag)));
  }

  // General complex: 1/(a + bi) = (a − bi)/(a² + b²), in interval
  // arithmetic, which only widens, so it stays sound. Zero is excluded
  // above, so a² + b² has a positive lower bound. `1/(k + i)` keeps an
  // imaginary part away from 0, so `abs` of it is positive and `log` of
  // that is real (ticket 2164).
  const inverseModulusSquared = reciprocalRange(
    addRanges(powerRange(a.real, 2), powerRange(a.imag, 2))
  );
  return createConstraint(
    multiplyRanges(a.real, inverseModulusSquared),
    negateRange(multiplyRanges(a.imag, inverseModulusSquared))
  );
}

/**
 * Raise constraint to a power (conservative for real exponent)
 */
export function powerConstraint(base: Constraint, exponent: number): Constraint {
  // Special cases
  if (exponent === 0) {
    return realLiteralConstraint(1);
  }

  if (exponent === 1) {
    return base;
  }

  // For purely real base with integer exponent. First: tighter than the
  // general complex rule below.
  if (isPurelyReal(base) && Number.isInteger(exponent)) {
    return createConstraint(powerRange(base.real, exponent), pointRange(0));
  }

  // A fractional power of a nonnegative real base is real and monotone
  // (ticket 2218): `(m1^(3/5) * m2^(1/5))^(5/3)` over positive sliders.
  if (isPurelyReal(base) && base.real.min.value >= 0) {
    return createConstraint(powerRange(base.real, exponent), pointRange(0));
  }

  if (!Number.isInteger(exponent)) return unboundedConstraint();

  // A negative power is the reciprocal of the positive one (ticket 0121).
  // `reciprocalConstraint` is unbounded when the base can be zero.
  if (exponent < 0) {
    // A purely real or imaginary positive power that only touches zero
    // keeps its kind: `1/0` is not a finite value to contain (ticket 0250).
    const positive = powerConstraint(base, -exponent);
    if (isPurelyReal(positive)) {
      return createConstraint(reciprocalPowerRange(positive.real), pointRange(0));
    }
    if (isPurelyImaginary(positive)) {
      return createConstraint(pointRange(0), negateRange(reciprocalPowerRange(positive.imag)));
    }
    return isUnbounded(positive) ? positive : reciprocalConstraint(positive);
  }

  // Imaginary base `b·i`: `(b·i)^n = b^n · i^n`, and `i^n` cycles through
  // 1, i, -1, -i with `n mod 4` (ticket 0121).
  if (isPurelyImaginary(base)) {
    const magnitude = powerRange(base.imag, exponent);
    switch (exponent % 4) {
      case 0:
        return createConstraint(magnitude, pointRange(0));
      case 1:
        return createConstraint(pointRange(0), magnitude);
      case 2:
        return createConstraint(negateRange(magnitude), pointRange(0));
      default:
        return createConstraint(pointRange(0), negateRange(magnitude));
    }
  }

  // General complex base, small integer power: repeated multiplication.
  // Interval arithmetic loses the dependency between factors, which only
  // widens the result, so it stays sound (ticket 0121).
  if (exponent <= COMPLEX_POWER_MULTIPLY_MAX) {
    let result = base;
    for (let k = 1; k < exponent; k++) result = multiplyConstraints(result, base);
    return result;
  }

  // Beyond the cap: conservative, unbounded complex.
  return unboundedConstraint();
}

/** Largest integer power of a complex base `powerConstraint` multiplies out. */
const COMPLEX_POWER_MULTIPLY_MAX = 16;

/**
 * The modulus |z| for z in the box `c`: a real constraint from the
 * box's distance to the origin up to its farthest corner (ticket 0225).
 */
export function modulusConstraint(c: Constraint): Constraint {
  const re = absRange(c.real);
  const im = absRange(c.imag);
  const lo = Math.hypot(re.min.value, im.min.value);
  const hi = Math.hypot(re.max.value, im.max.value);
  return createConstraint({ min: soundBound(lo, true), max: soundBound(hi, true) }, pointRange(0));
}
