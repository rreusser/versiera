import test from 'tape';
import { constraintToNumericType, refineTypeViaConstraint } from './type-inference.js';
import { simplify } from './simplify.js';
import { createCASContext } from './context.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { tokenize, parse } from '../parser/main.js';
import {
  createConstraint,
  createRange,
  pointRange,
  realConstraint,
  imaginaryConstraint,
  unboundedConstraint,
  type Constraint,
} from '@versiera/mathlib';

test('constraintToNumericType classifies by zero-ness of real/imag ranges', t => {
  // imag ≡ 0, real nonzero → real
  t.equal(
    constraintToNumericType(createConstraint(createRange(0, true, 5, true), pointRange(0))),
    'real',
    'imag zero → real'
  );
  // real ≡ 0, imag nonzero → imaginary
  t.equal(
    constraintToNumericType(createConstraint(pointRange(0), createRange(0, true, 5, true))),
    'imaginary',
    'real zero → imaginary'
  );
  // both nonzero → complex
  t.equal(
    constraintToNumericType(
      createConstraint(createRange(0, true, 5, true), createRange(0, true, 5, true))
    ),
    'complex',
    'both nonzero → complex'
  );
  // identically zero → real (by convention)
  t.equal(
    constraintToNumericType(createConstraint(pointRange(0), pointRange(0))),
    'real',
    'identically zero → real'
  );
  t.end();
});

test('refineTypeViaConstraint narrows complex→real when constraint proves it', t => {
  const realProving = createConstraint(createRange(0, true, 10, true), pointRange(0));

  t.equal(
    refineTypeViaConstraint('complex', realProving),
    'real',
    'complex narrows to real when imag ≡ 0'
  );
  t.equal(
    refineTypeViaConstraint('unknown', realProving),
    'real',
    'unknown narrows to real when imag ≡ 0'
  );

  // Never widens.
  t.equal(refineTypeViaConstraint('real', undefined), 'real', 'no constraint → unchanged');
  t.equal(
    refineTypeViaConstraint('unknown', unboundedConstraint()),
    'unknown',
    'unbounded constraint (proves only complex) → unknown stays unknown'
  );
  t.equal(
    refineTypeViaConstraint('real', createConstraint(pointRange(0), createRange(0, true, 5, true))),
    'real',
    'concrete real is left as-is even if constraint suggests imaginary'
  );
  t.end();
});

test('end-to-end: x ** 2 narrows to real under a real constraint', t => {
  const registry = composeRegistry();

  const run = (expr: string): string => {
    const ctx = createCASContext(
      registry,
      new Map([['x', realConstraint(-Infinity, false, Infinity, false)]])
    );
    const ast = simplify(parse(tokenize(expr)), ctx) as {
      expression?: { numericType?: string };
      numericType?: string;
    };
    const inner = ast.expression ?? ast;
    return inner.numericType ?? 'unset';
  };

  t.equal(run('x ** 2'), 'real', 'x**2 with x:real → real (was conservatively complex)');
  t.equal(run('x * x'), 'real', 'x*x → real');
  t.equal(run('x ** 2 + 1'), 'real', 'x**2 + 1 → real (literal-fallback keeps the sum real)');
  t.equal(run('x ** 2 + y'), 'unknown', 'x**2 + y → unknown (y unconstrained)');
  t.end();
});

// Ticket 0121: integer powers of imaginary and complex bases.
function simplifyUnder(
  expr: string,
  x: Constraint
): { numericType?: string; constraint: Constraint } {
  const ctx = createCASContext(composeRegistry(), new Map([['x', x]]));
  const ast = simplify(parse(tokenize(expr)), ctx) as unknown as {
    expression?: { numericType?: string; constraint: Constraint };
    numericType?: string;
    constraint: Constraint;
  };
  return ast.expression ?? ast;
}

const isZero = (r: { min: { value: number }; max: { value: number } }): boolean =>
  r.min.value === 0 && r.max.value === 0;

test('powers and probes under x: imaginary (0121)', t => {
  const X = imaginaryConstraint(-Infinity, false, Infinity, false);
  const cases: Array<[string, string, 'real' | 'imag']> = [
    ['i * x', 'real', 'imag'],
    ['i * x + 1', 'real', 'imag'],
    ['x + 2i', 'imaginary', 'real'],
    ['x * x', 'real', 'imag'],
    ['x ** 2', 'real', 'imag'],
    ['x ** 3', 'imaginary', 'real'],
    ['x ** 4', 'real', 'imag'],
    ['x ** -2', 'real', 'imag'],
  ];
  for (const [expr, type, zero] of cases) {
    const node = simplifyUnder(expr, X);
    t.equal(node.numericType, type, `${expr} → ${type}`);
    t.ok(isZero(node.constraint[zero]), `${expr}: ${zero} part is zero`);
  }
  t.ok(simplifyUnder('x ** 2', X).constraint.real.max.value <= 0, 'x ** 2 ≤ 0');
  t.ok(simplifyUnder('x ** 4', X).constraint.real.min.value >= 0, 'x ** 4 ≥ 0');

  // A bounded imaginary range: x ∈ [1, 2]·i, so x² ∈ [-4, -1], x³ ∈ [-8, -1]·i.
  const B = imaginaryConstraint(1, true, 2, true);
  const sq = simplifyUnder('x ** 2', B).constraint.real;
  t.deepEqual([sq.min.value, sq.max.value], [-4, -1], 'x ** 2 over [1, 2]i');
  const cube = simplifyUnder('x ** 3', B).constraint.imag;
  t.deepEqual([cube.min.value, cube.max.value], [-8, -1], 'x ** 3 over [1, 2]i');
  t.end();
});

test('x ** n over a bounded complex box is bounded (0121)', t => {
  const box = createConstraint(createRange(-1, true, 1, true), createRange(-1, true, 1, true));
  const sq = simplifyUnder('x ** 2', box).constraint;
  t.ok(
    isFinite(sq.real.min.value) && isFinite(sq.real.max.value) && isFinite(sq.imag.max.value),
    'x ** 2 is tighter than unbounded'
  );
  const big = simplifyUnder('x ** 17', box).constraint;
  t.equal(big.real.max.value, Infinity, 'past the multiply cap: unbounded');
  t.end();
});

// Ticket 0262: the typed builtin library's imaginary overloads are gone;
// builtin-complex's sin/cos rules keep what they proved.
test('sin and cos of an imaginary argument narrow through the complex rules (0262)', t => {
  const X = imaginaryConstraint(-1, true, 1, true);
  const sin = simplifyUnder('sin(x)', X);
  t.equal(sin.numericType, 'imaginary', 'sin(iy) = i·sinh(y) is imaginary');
  t.ok(isZero(sin.constraint.real), 'sin(iy) has real part 0');
  t.ok(Math.abs(sin.constraint.imag.max.value - Math.sinh(1)) < 1e-12, 'Im sin(iy) ≤ sinh(1)');

  const cos = simplifyUnder('cos(x)', X);
  t.equal(cos.numericType, 'real', 'cos(iy) = cosh(y) is real');
  t.ok(isZero(cos.constraint.imag), 'cos(iy) has imaginary part 0');
  t.equal(cos.constraint.real.min.value, 1, 'cos(iy) ≥ 1');

  t.equal(
    simplifyUnder('sin(x + 1)', X).numericType,
    'complex',
    'a complex argument stays complex'
  );
  t.end();
});

// Ticket 0122: builtin-real's range rules reach CAS constraint inference.
test('function ranges under x: real (0122)', t => {
  const X = realConstraint(-Infinity, false, Infinity, false);
  const range = (expr: string, x: Constraint = X) => {
    const c = simplifyUnder(expr, x).constraint;
    return {
      real: [c.real.min.value, c.real.max.value, c.real.min.inclusive, c.real.max.inclusive],
      imagZero: isZero(c.imag),
    };
  };
  t.deepEqual(
    range('sin(x) ** 2'),
    { real: [0, 1, true, true], imagZero: true },
    'sin(x) ** 2 ∈ [0, 1]'
  );
  // Mathematically 1 + exp(x) > 1, but in doubles 1 + exp(-40) is 1.
  t.deepEqual(
    range('1 + exp(x)'),
    { real: [1, Infinity, true, false], imagZero: true },
    '1 + exp(x) ≥ 1'
  );
  t.deepEqual(
    range('sqrt(1 + exp(x))'),
    { real: [1, Infinity, true, false], imagZero: true },
    'sqrt(1 + exp(x)) ≥ 1, so ≥ 0'
  );
  t.deepEqual(
    range('cosh(x)'),
    { real: [1, Infinity, true, false], imagZero: true },
    'cosh(x) ≥ 1'
  );
  t.deepEqual(
    range('abs(x)', realConstraint(-3, true, 2, true)).real,
    [0, 3, true, true],
    'abs over [-3, 2]'
  );

  // sqrt claims nothing unless its argument is provably ≥ 0.
  const unbounded = [-Infinity, Infinity, false, false];
  t.deepEqual(range('sqrt(x)').real, unbounded, 'sqrt(x), x: real, claims no range');
  t.deepEqual(
    range('sqrt(x)', unboundedConstraint()).real,
    unbounded,
    'sqrt(x), x unconstrained, claims no range'
  );
  t.deepEqual(
    range('sin(x)', unboundedConstraint()).real,
    unbounded,
    'sin(x), x unconstrained, claims no range'
  );
  t.end();
});
