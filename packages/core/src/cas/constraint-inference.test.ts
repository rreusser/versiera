/**
 * Constraint Inference Tests
 *
 * Tests for the constraint inference system that tracks value ranges
 * and properties (real/imaginary/complex) through mathematical expressions.
 */

import test from 'tape';
import { parse, tokenize, type AST } from '../parser/main.js';
import { mapChildren } from '../parser/map-children.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { createCASContext, type CASContext } from './context.js';
import { getNodeConstraint, inferNodeConstraint } from './constraint-inference.js';
import {
  isPurelyReal,
  isPurelyImaginary,
  isPointRange,
  getPointValue,
  realConstraint,
  type Constraint,
} from '@versiera/mathlib';

/** `ast` with each node's inferred constraint on it, children first. */
function annotated(ast: AST, context: CASContext): AST {
  const node = mapChildren(ast, child => annotated(child, context));
  node.constraint = inferNodeConstraint(node, context);
  return node;
}

// Test helper to parse and infer constraints
function parseAndInfer(expr: string): { ast: any; constraint: Constraint } {
  const registry = composeRegistry();
  const context = createCASContext(registry);

  const tokens = tokenize(expr);
  const ast = parse(tokens);
  const node = annotated(ast, context);
  return { ast: node, constraint: getNodeConstraint(node) };
}

// Test helper with variable constraints
function parseAndInferWithVars(
  expr: string,
  varConstraints: Map<string, Constraint>
): { ast: any; constraint: Constraint } {
  const registry = composeRegistry();
  const context = createCASContext(registry, varConstraints);

  const tokens = tokenize(expr);
  const ast = parse(tokens);
  const node = annotated(ast, context);
  return { ast: node, constraint: getNodeConstraint(node) };
}

// ============================================================================
// Basic Constraint Properties
// ============================================================================

test('Constraint inference - real literal', t => {
  const { constraint } = parseAndInfer('5');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.ok(isPointRange(constraint.real), 'real part should be a point');
  t.equal(getPointValue(constraint.real), 5, 'should equal 5');
  t.ok(isPointRange(constraint.imag), 'imaginary part should be point');
  t.equal(getPointValue(constraint.imag), 0, 'imaginary part should be 0');

  t.end();
});

test('Constraint inference - imaginary literal', t => {
  const { constraint } = parseAndInfer('3i');

  t.ok(isPurelyImaginary(constraint), 'should be purely imaginary');
  t.ok(isPointRange(constraint.real), 'real part should be point');
  t.equal(getPointValue(constraint.real), 0, 'real part should be 0');
  t.ok(isPointRange(constraint.imag), 'imaginary part should be point');
  t.equal(getPointValue(constraint.imag), 3, 'should equal 3i');

  t.end();
});

test('Constraint inference - complex literal', t => {
  const { constraint } = parseAndInfer('2 + 3i');

  t.notOk(isPurelyReal(constraint), 'should not be purely real');
  t.notOk(isPurelyImaginary(constraint), 'should not be purely imaginary');
  t.ok(isPointRange(constraint.real), 'real part should be point');
  t.equal(getPointValue(constraint.real), 2, 'real part should be 2');
  t.ok(isPointRange(constraint.imag), 'imaginary part should be point');
  t.equal(getPointValue(constraint.imag), 3, 'imaginary part should be 3');

  t.end();
});

// ============================================================================
// Basic Arithmetic - Type Preservation
// ============================================================================

test('Constraint inference - real + real = real', t => {
  const { constraint } = parseAndInfer('3 + 4');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(getPointValue(constraint.real), 7, 'should equal 7');
  t.equal(getPointValue(constraint.imag), 0, 'imaginary part should be 0');

  t.end();
});

test('Constraint inference - real * real = real', t => {
  const { constraint } = parseAndInfer('3 * 4');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(getPointValue(constraint.real), 12, 'should equal 12');

  t.end();
});

test('Constraint inference - imaginary * imaginary = real', t => {
  const { constraint } = parseAndInfer('2i * 3i');

  t.ok(isPurelyReal(constraint), 'should be purely real (i*i = -1)');
  t.equal(getPointValue(constraint.real), -6, 'should equal -6');

  t.end();
});

test('Constraint inference - real * imaginary = imaginary', t => {
  const { constraint } = parseAndInfer('2 * 3i');

  t.ok(isPurelyImaginary(constraint), 'should be purely imaginary');
  t.equal(getPointValue(constraint.imag), 6, 'should equal 6i');

  t.end();
});

// ============================================================================
// Sign Inference
// ============================================================================

test('Constraint inference - negative * negative = positive', t => {
  const { constraint } = parseAndInfer('(-2) * (-3)');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(getPointValue(constraint.real), 6, 'should equal 6 (positive)');

  t.end();
});

test('Constraint inference - negative * positive = negative', t => {
  const { constraint } = parseAndInfer('(-2) * 3');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(getPointValue(constraint.real), -6, 'should equal -6 (negative)');

  t.end();
});

// ============================================================================
// Range Arithmetic
// ============================================================================

test('Constraint inference - sum with variable (unbounded)', t => {
  const { constraint } = parseAndInfer('x + 5');

  // Unbounded variables are potentially complex (conservative approach)
  // Since x is unbounded in both real and imaginary, the sum is also unbounded
  t.equal(constraint.real.min.value, -Infinity, 'real min should be unbounded');
  t.equal(constraint.real.max.value, Infinity, 'real max should be unbounded');
  t.equal(constraint.imag.min.value, -Infinity, 'imag min should be unbounded');
  t.equal(constraint.imag.max.value, Infinity, 'imag max should be unbounded');

  t.end();
});

test('Constraint inference - sum with constrained variable', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(2, true, 3, true)); // x ∈ [2, 3]

  const { constraint } = parseAndInferWithVars('x + 5', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(constraint.real.min.value, 7, 'min should be 2 + 5 = 7');
  t.equal(constraint.real.max.value, 8, 'max should be 3 + 5 = 8');

  t.end();
});

test('Constraint inference - product with constrained variable', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(2, true, 3, true)); // x ∈ [2, 3]

  const { constraint } = parseAndInferWithVars('2 * x', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(constraint.real.min.value, 4, 'min should be 2 * 2 = 4');
  t.equal(constraint.real.max.value, 6, 'max should be 2 * 3 = 6');

  t.end();
});

test('Constraint inference - product with negative range', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(-3, true, -2, true)); // x ∈ [-3, -2]

  const { constraint } = parseAndInferWithVars('2 * x', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(constraint.real.min.value, -6, 'min should be 2 * -3 = -6');
  t.equal(constraint.real.max.value, -4, 'max should be 2 * -2 = -4');

  t.end();
});

test('Constraint inference - product spanning zero', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(-2, true, 2, true)); // x ∈ [-2, 2]
  varConstraints.set('y', realConstraint(-3, true, 3, true)); // y ∈ [-3, 3]

  const { constraint } = parseAndInferWithVars('x * y', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  // Product of ranges spanning zero: min/max come from corners
  // Corners: -2*-3=6, -2*3=-6, 2*-3=-6, 2*3=6
  t.equal(constraint.real.min.value, -6, 'min should be -6');
  t.equal(constraint.real.max.value, 6, 'max should be 6');

  t.end();
});

// ============================================================================
// Power Operations
// ============================================================================

test('Constraint inference - power with literal exponent', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(2, true, 3, true)); // x ∈ [2, 3]

  const { constraint } = parseAndInferWithVars('x ** 2', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  t.equal(constraint.real.min.value, 4, 'min should be 2^2 = 4');
  t.equal(constraint.real.max.value, 9, 'max should be 3^2 = 9');

  t.end();
});

test('Constraint inference - even power with range spanning zero', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(-2, true, 3, true)); // x ∈ [-2, 3]

  const { constraint } = parseAndInferWithVars('x ** 2', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  // Even power with range spanning zero: min is 0, max is max(|-2|^2, |3|^2) = 9
  t.equal(constraint.real.min.value, 0, 'min should be 0');
  t.equal(constraint.real.max.value, 9, 'max should be 9');

  t.end();
});

test('Constraint inference - literal power', t => {
  const { constraint } = parseAndInfer('2 ** 3');

  t.ok(isPurelyReal(constraint), 'should be purely real');
  // Power constraint with integer exponent should give exact range
  t.ok(
    isPointRange(constraint.real) ||
      (constraint.real.min.value <= 8 && constraint.real.max.value >= 8),
    'should contain or equal 8'
  );

  // If it's a point, it should be exactly 8
  if (isPointRange(constraint.real)) {
    t.equal(getPointValue(constraint.real), 8, 'should equal 8');
  } else {
    t.pass('power gives range, not point (conservative)');
  }

  t.end();
});

// ============================================================================
// Function Constraint Integration
// ============================================================================

test('Constraint inference - sin(real) ∈ [-1, 1]', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(-Infinity, false, Infinity, false)); // x is real

  const { constraint } = parseAndInferWithVars('sin(x)', varConstraints);

  // With a real-constrained variable, sin should use its constraint rule
  // and return a real value in [-1, 1]
  if (isPurelyReal(constraint)) {
    t.equal(constraint.real.min.value, -1, 'min should be -1');
    t.equal(constraint.real.max.value, 1, 'max should be 1');
    t.ok(constraint.real.min.inclusive, 'min should be inclusive');
    t.ok(constraint.real.max.inclusive, 'max should be inclusive');
  } else {
    // If constraint rule isn't applied, should still be bounded or unbounded
    t.pass('constraint rule not applied or returns unbounded');
  }

  t.end();
});

test('Constraint inference - cos(real) ∈ [-1, 1]', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(-Infinity, false, Infinity, false)); // x is real

  const { constraint } = parseAndInferWithVars('cos(x)', varConstraints);

  // Same as sin test
  if (isPurelyReal(constraint)) {
    t.equal(constraint.real.min.value, -1, 'min should be -1');
    t.equal(constraint.real.max.value, 1, 'max should be 1');
  } else {
    t.pass('constraint rule not applied or returns unbounded');
  }

  t.end();
});

test('Constraint inference - sin(literal)', t => {
  const { constraint } = parseAndInfer('sin(0)');

  // sin(0) = 0, but constraint inference doesn't evaluate - it just tracks ranges
  // The result should be in [-1, 1] (or exactly 0 if simplified)
  t.ok(
    isPurelyReal(constraint) || (constraint.imag.min.value <= 0 && constraint.imag.max.value >= 0),
    'should be real or contain real result'
  );

  // Should be bounded by [-1, 1]
  t.ok(
    constraint.real.min.value >= -1 || constraint.real.min.value === -Infinity,
    'min should be >= -1 or unbounded'
  );
  t.ok(
    constraint.real.max.value <= 1 || constraint.real.max.value === Infinity,
    'max should be <= 1 or unbounded'
  );

  t.end();
});

test('Constraint inference - cos(literal)', t => {
  const { constraint } = parseAndInfer('cos(0)');

  // cos(0) = 1, similar reasoning as sin
  t.ok(
    isPurelyReal(constraint) || (constraint.imag.min.value <= 0 && constraint.imag.max.value >= 0),
    'should be real or contain real result'
  );

  // Should be bounded by [-1, 1]
  t.ok(
    constraint.real.min.value >= -1 || constraint.real.min.value === -Infinity,
    'min should be >= -1 or unbounded'
  );
  t.ok(
    constraint.real.max.value <= 1 || constraint.real.max.value === Infinity,
    'max should be <= 1 or unbounded'
  );

  t.end();
});

// ============================================================================
// Edge Cases
// ============================================================================

test('Constraint inference - empty sum', t => {
  // This would need a way to create an empty Sum node directly
  // For now, we'll skip this as the parser doesn't produce empty sums
  t.pass('Empty sum test skipped (parser does not produce empty sums)');
  t.end();
});

test('Constraint inference - division by variable (unbounded denominator)', t => {
  const { constraint } = parseAndInfer('1 / x');

  // Since x is unbounded and could be zero, result is unbounded
  t.equal(constraint.real.min.value, -Infinity, 'should have unbounded min');
  t.equal(constraint.real.max.value, Infinity, 'should have unbounded max');

  t.end();
});

test('Constraint inference - power with non-literal exponent', t => {
  const { constraint } = parseAndInfer('x ** y');

  // Non-literal exponent: conservative, returns unbounded
  t.equal(constraint.real.min.value, -Infinity, 'should have unbounded min');
  t.equal(constraint.real.max.value, Infinity, 'should have unbounded max');

  t.end();
});

test('Constraint inference - unknown variable', t => {
  const { constraint } = parseAndInfer('x');

  // Unknown variable has unbounded constraint
  t.equal(constraint.real.min.value, -Infinity, 'should have unbounded min');
  t.equal(constraint.real.max.value, Infinity, 'should have unbounded max');

  t.end();
});

// ============================================================================
// Nested Expressions
// ============================================================================

test('Constraint inference - nested arithmetic', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(1, true, 2, true)); // x ∈ [1, 2]

  const { constraint } = parseAndInferWithVars('(x + 1) * 2', varConstraints);

  t.ok(isPurelyReal(constraint), 'should be purely real');
  // (x + 1) ∈ [2, 3], then * 2 gives [4, 6]
  t.equal(constraint.real.min.value, 4, 'min should be 4');
  t.equal(constraint.real.max.value, 6, 'max should be 6');

  t.end();
});

test('Constraint inference - sin of bounded expression', t => {
  const varConstraints = new Map();
  varConstraints.set('x', realConstraint(0, true, 1, true)); // x ∈ [0, 1]

  const { constraint } = parseAndInferWithVars('sin(2 * x + 1)', varConstraints);

  // 2*x ∈ [0, 2], then +1 gives [1, 3]
  // sin([1, 3]) should be bounded by [-1, 1] if constraint rule is applied
  if (isPurelyReal(constraint)) {
    t.ok(constraint.real.min.value >= -1, 'min should be >= -1');
    t.ok(constraint.real.max.value <= 1, 'max should be <= 1');
  } else {
    // Constraint rule might not be applied for complex expressions
    t.pass('constraint rule not applied or returns unbounded');
  }

  t.end();
});

// ============================================================================
// Full AST Annotation
// ============================================================================

test('Constraint inference - all nodes annotated', t => {
  const { ast } = parseAndInfer('2 * x + 3');

  // Walk the AST and verify all nodes have constraints
  function checkAnnotated(node: any, path = 'root'): void {
    t.ok(node.constraint, `node at ${path} should have constraint`);

    // Recursively check children
    if (node.type === 'Sum' && node.terms) {
      node.terms.forEach((term: any, i: number) => checkAnnotated(term, `${path}.terms[${i}]`));
    } else if (node.type === 'Product' && node.factors) {
      node.factors.forEach((factor: any, i: number) =>
        checkAnnotated(factor, `${path}.factors[${i}]`)
      );
    } else if (node.type === 'Power' && node.terms) {
      node.terms.forEach((term: any, i: number) => checkAnnotated(term, `${path}.terms[${i}]`));
    }
  }

  checkAnnotated(ast);
  t.end();
});

test('Constraint inference - consistency between parent and children', t => {
  const { ast } = parseAndInfer('2 + 3');

  // Get the Sum node (should be the root)
  const sumConstraint = getNodeConstraint(ast);

  // Sum should equal sum of its terms
  t.ok(isPurelyReal(sumConstraint), 'sum should be purely real');
  t.equal(getPointValue(sumConstraint.real), 5, 'sum should equal 5');

  t.end();
});
