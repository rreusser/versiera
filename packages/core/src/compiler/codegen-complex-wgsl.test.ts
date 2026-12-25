/**
 * Tests for complex-aware WGSL emission (Stage 4 binary-op router).
 *
 * Verifies that the codegen short-circuits to registry dispatch when
 * any operand of `+`, `-`, `*`, `/`, or `^` carries a complex type:
 *   - Real-only programs stay raw (no cmul/cdiv emitted).
 *   - Mixed real/complex programs coerce real args to vec2<f32>.
 *   - Pairwise reduction handles n-ary products.
 *   - Negative integer exponents on complex bases emit cinv.
 */

import test from 'tape';
import { generated } from '../fixtures/generated.js';
import {
  OperationRegistry,
  createComplexLibrary,
  createBuiltinRealLibrary,
  unboundedConstraint,
} from '@versiera/mathlib';
// `z` is any complex value. A point constraint such as exactly `i` is purely
// imaginary, which ticket 0251 emits from components instead of `cmul`.
import type { ConstraintMap } from './constraint-helpers.js';

const complexOnly = new OperationRegistry();
complexOnly.registerLibrary(createComplexLibrary());

/** Simplified first, so a signed literal is one node, as the plan's lowering writes it. */
const compileWgsl = (source: string, constraints?: ConstraintMap) =>
  generated(source, { target: 'wgsl', registry: complexOnly, constraints, simplify: true });

test('codegen-complex-wgsl — real-only stays raw (no cmul)', t => {
  const { code, helpers } = compileWgsl('x * y');
  t.notOk(code.includes('cmul'), `no cmul in: ${code}`);
  t.ok(code.includes('x') && code.includes('y') && code.includes('*'), 'raw multiply emitted');
  t.notOk(helpers.has('cmul'), 'no cmul helper collected');
  t.end();
});

test('codegen-complex-wgsl — Product of complex factors emits cmul + helper', t => {
  // An identifier with two general-complex literal factors: simplify
  // can't fully fold (general-complex × general-complex isn't a
  // simplifier rule), so the Product survives with multiple complex
  // factors and codegen routes through `multiply(complex, complex)`.
  const { code, helpers } = compileWgsl('z * (1 + 2i) * (3 + 4i)', {
    z: unboundedConstraint(),
  });
  t.ok(code.includes('cmul'), `cmul present in: ${code}`);
  t.ok(helpers.has('cmul'), 'cmul helper body collected');
  t.ok(code.includes('vec2'), 'vec2 literals emitted');
  t.end();
});

test('codegen-complex-wgsl — complex variable * real coerces real to vec2', t => {
  // `z` is constrained complex; `2 * z` should coerce 2 → vec2<f32>(2.0, 0.0)
  const { code, helpers } = compileWgsl('2 * z', {
    z: unboundedConstraint(), // any complex value
  });
  t.ok(code.includes('cmul'), `cmul present in: ${code}`);
  // The real `2` should be coerced.
  t.ok(
    code.includes('vec2<f32>(2.0, 0.0)') || code.includes('vec2<f32>(2, 0.0)'),
    `real coerced to vec2: ${code}`
  );
  t.ok(helpers.has('cmul'), 'cmul helper collected');
  t.end();
});

test('codegen-complex-wgsl — complex addition emits raw vec2 +, no helper', t => {
  const { code, helpers } = compileWgsl('z + 1', {
    z: unboundedConstraint(),
  });
  // Vec2 + vec2 works natively in WGSL — addition uses the inline impl.
  t.ok(code.includes('+'), `+ present in: ${code}`);
  t.ok(
    code.includes('vec2<f32>(1.0, 0.0)') || code.includes('vec2<f32>(1, 0.0)'),
    `real coerced to vec2: ${code}`
  );
  t.notOk(helpers.has('cmul'), 'no cmul helper for pure-add');
  t.end();
});

test('codegen-complex-wgsl — complex reciprocal emits cinv + helper', t => {
  const { code, helpers } = compileWgsl('z**-1', {
    z: unboundedConstraint(),
  });
  t.ok(code.includes('cinv'), `cinv present in: ${code}`);
  t.ok(helpers.has('cinv'), 'cinv helper collected');
  t.notOk(code.includes('1.0 / z'), 'raw reciprocal not emitted');
  t.end();
});

test('codegen-complex-wgsl — complex division emits cdiv + helper', t => {
  // `(z + 1) / z` — non-trivial numerator survives simplify; the Product
  // node carries the Power(z, -1) denominator and routes through cdiv.
  // (Note: bare `1/z` simplifies to z^-1, which correctly emits cinv —
  // see the reciprocal test above.)
  const { code, helpers } = compileWgsl('(z + 1) / z', {
    z: unboundedConstraint(),
  });
  t.ok(code.includes('cdiv'), `cdiv present in: ${code}`);
  t.ok(helpers.has('cdiv'), 'cdiv helper collected');
  t.end();
});

test('codegen-complex-wgsl — n-ary product reduces pairwise to nested cmul', t => {
  // `z * z * z` with z complex → cmul(cmul(z, z), z)
  const { code, helpers } = compileWgsl('z * z * z', {
    z: unboundedConstraint(),
  });
  // Three operands → two cmul nestings
  const cmulCount = (code.match(/cmul\(/g) ?? []).length;
  t.ok(cmulCount >= 2, `at least 2 cmul calls (got ${cmulCount}): ${code}`);
  t.ok(helpers.has('cmul'), 'cmul helper collected once');
  t.end();
});

test('codegen-complex-wgsl — Möbius-shaped expression compiles end-to-end', t => {
  // ((z - A) * (B - M)) / ((z - B) * (A - M)) with literals folded for
  // A, B, M — the static-inlining path will hand us those at the
  // call site. Here we test the same expression using literals
  // directly so we can exercise codegen without the planner.
  const src = '((z - (-1 + 0.5i)) * ((1 - 0.5i) - 0)) / ((z - (1 - 0.5i)) * ((-1 + 0.5i) - 0))';
  const { code, helpers } = compileWgsl(src, {
    z: unboundedConstraint(),
  });
  // Möbius needs cmul + cdiv at minimum.
  t.ok(code.includes('cmul'), `cmul present: ${code.slice(0, 200)}…`);
  t.ok(code.includes('cdiv'), 'cdiv present');
  t.ok(helpers.has('cmul'), 'cmul helper');
  t.ok(helpers.has('cdiv'), 'cdiv helper');
  t.end();
});

// ── Complex elementary functions (ticket 0072) ──────────────────────

const Z = { z: unboundedConstraint() };

test('codegen-complex-wgsl — complex functions emit their helpers', t => {
  const cases: Array<[string, string, string[]]> = [
    ['sin(z)', 'csin(z)', ['csin']],
    ['exp(1/z)', 'cexp(cinv(z))', ['cexp', 'cinv']],
    ['sqrt(z)', 'csqrt(z)', ['cabs', 'csqrt']],
    ['log(z)', 'clog(z)', ['cabs', 'clog']],
    ['tan(z)', 'ctan(z)', ['ctan', 'ctanh']],
  ];
  for (const [src, code, helpers] of cases) {
    const out = compileWgsl(src, Z);
    t.equal(out.code, code, `${src} → ${out.code}`);
    for (const h of helpers) t.ok(out.helpers.has(h), `${src} collects ${h}`);
  }
  t.end();
});

test('codegen-complex-wgsl — abs/arg/re/im of a complex value are real', t => {
  // `2 * abs(sin(z))` multiplies two reals: raw `*`, no cmul and no vec2.
  const abs = compileWgsl('2 * abs(sin(z))', Z);
  t.equal(abs.code, '(2.0 * cabs(csin(z)))', abs.code);
  t.notOk(abs.helpers.has('cmul'), 'no cmul for a real product');
  // A real part added to a complex value is promoted back to vec2.
  const re = compileWgsl('conj(z) + re(z)', Z);
  t.ok(re.code.includes('vec2<f32>((z).x, 0.0)'), `re(z) is a real, promoted: ${re.code}`);
  const arg = compileWgsl('arg(z) * im(z)', Z);
  t.notOk(arg.helpers.has('cmul'), `arg(z) * im(z) is a real product: ${arg.code}`);
  t.end();
});

test('codegen-complex-wgsl — non-integer and complex powers emit cpow', t => {
  const half = compileWgsl('z ** 0.5', Z);
  t.equal(half.code, 'cpow(z, vec2<f32>(0.5, 0.0))', half.code);
  for (const h of ['cpow', 'cexp', 'clog', 'cmul', 'cabs']) {
    t.ok(half.helpers.has(h), `z ** 0.5 collects ${h}`);
  }
  const zz = compileWgsl('z ** z', Z);
  t.equal(zz.code, 'cpow(z, z)', zz.code);
  // Small integer exponents still use repeated multiplication.
  const sq = compileWgsl('z ** 2', Z);
  t.equal(sq.code, 'cmul(z, z)', sq.code);
  t.end();
});

test('codegen-complex-wgsl — leading real operands reduce to real before a complex one (ticket 0235)', t => {
  const z = { z: unboundedConstraint() };
  // Before 0235 these fell back to raw operators on vec2: `x + y + z`
  // broadcast x + y into the imaginary part, and `x * y / z` divided
  // component-wise.
  const sum = compileWgsl('x + y + z', z).code;
  t.equal(sum, '(vec2<f32>((x + y), 0.0) + z)', `sum: ${sum}`);
  const quotient = compileWgsl('x * y / z', z);
  t.equal(quotient.code, 'cdiv(vec2<f32>((x * y), 0.0), z)', `quotient: ${quotient.code}`);
  t.ok(quotient.helpers.has('cdiv'), 'cdiv helper collected');
  t.end();
});

// Ticket 0249: shader `pow(e1, e2)` is `exp2(e2 * log2(e1))`, NaN for a
// negative base. An integer power of a real is emitted without `pow`.
// This registry has no `pow(real, real)`, so a large or non-integer
// exponent falls back to the built-in; with builtin-real it calls
// `real_pow` (ticket 0304, the next test).
test('codegen-complex-wgsl — integer powers of a real avoid pow (0249)', t => {
  const X: ConstraintMap = { x: { domain: 'real' } };
  t.equal(compileWgsl('x^2', X).code, '(x * x)', 'x^2');
  t.equal(compileWgsl('x^3', X).code, '(x * x * x)', 'x^3');
  t.equal(compileWgsl('x^-1', X).code, '(1.0 / x)', 'x^-1');
  t.equal(compileWgsl('x^-2', X).code, '(1.0 / (x * x))', 'x^-2');
  t.equal(compileWgsl('x^10', X).code, 'pow(abs(x), 10.0)', 'large even n: abs');
  t.equal(compileWgsl('x^11', X).code, '(sign(x) * pow(abs(x), 11.0))', 'large odd n: sign');
  t.equal(compileWgsl('x^0.5', X).code, 'pow(x, 0.5)', 'non-integer exponent keeps pow');
  t.equal(compileWgsl('x^y', X).code, 'pow(x, y)', 'symbolic exponent keeps pow');

  // The reproduction: a real slider squared inside a complex field.
  const { code } = compileWgsl('z + a*a', {
    z: unboundedConstraint(),
    a: { domain: 'real' },
  });
  t.notOk(code.includes('pow'), code);
  t.ok(code.includes('a * a'), code);
  t.end();
});

// Ticket 0304: with builtin-real registered, a real power that is not a
// small integer literal (a slider exponent, x^10, x^0.5) calls its
// `pow(real, real)`: `real_pow`, which follows Math.pow for a negative
// base with an integer exponent, where the WGSL built-in is NaN on Metal.
test('codegen-complex-wgsl — real powers call real_pow (0304)', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createComplexLibrary());
  const X: ConstraintMap = { x: { domain: 'real' }, y: { domain: 'real' } };
  const wgsl = (source: string, constraints = X) =>
    generated(source, { target: 'wgsl', registry: reg, constraints, simplify: true });
  t.equal(wgsl('x^3').code, '(x * x * x)', 'small integer: still multiplication');
  t.equal(wgsl('x^10').code, 'real_pow(x, 10.0)', 'large even n');
  t.equal(wgsl('x^11').code, 'real_pow(x, 11.0)', 'large odd n');
  t.equal(wgsl('x^-11').code, 'real_pow(x, -11.0)', 'large negative n');
  t.equal(wgsl('x^0.5').code, 'real_pow(x, 0.5)', 'non-integer exponent');
  const symbolic = wgsl('x^y');
  t.equal(symbolic.code, 'real_pow(x, y)', 'symbolic exponent');
  t.ok(symbolic.helpers.has('real_pow'), 'real_pow helper collected');
  // Ticket 2651: the exponents a slider often rests on skip the long way.
  const helper = symbolic.helpers.get('real_pow') ?? '';
  t.ok(helper.includes('if (y == 1.0) { return x; }'), 'x^1 is x');
  t.ok(helper.includes('if (y == 2.0) { return x * x; }'), 'x^2 is x * x');
  t.ok(helper.includes('if (y == 0.5 && x > 0.0) { return sqrt(x); }'), 'x^0.5 is sqrt(x)');
  const field = wgsl('re(z)^n + z', { z: unboundedConstraint(), n: { domain: 'real' } });
  t.equal(field.code, '(vec2<f32>(real_pow((z).x, n), 0.0) + z)', 'a slider exponent in a field');
  t.end();
});

// Ticket 0120: with `x` imaginary, `i * x` is real. The product emits real
// code from the vec2's components instead of `cmul`.
test('codegen-complex-wgsl — a provably real product takes the real path (0120)', t => {
  const X: ConstraintMap = { x: { domain: 'imaginary' } };
  const ix = compileWgsl('i * x', X);
  t.equal(ix.code, '(-1.0 * x.y)', ix.code);
  t.notOk(ix.helpers.has('cmul'), 'no cmul helper');

  t.equal(compileWgsl('i * x + 1', X).code, '(1.0 + (-1.0 * x.y))', 'stays real inside a sum');
  t.equal(
    compileWgsl('2i * x * 3', X).code,
    '(-6.0 * x.y)',
    'literal parts fold into the coefficient'
  );
  t.equal(
    compileWgsl('x * y', { x: { domain: 'imaginary' }, y: { domain: 'imaginary' } }).code,
    '(-1.0 * x.y * y.y)',
    'two imaginary identifiers'
  );
  // A simplify-annotated compound factor: `x + 2i` is imaginary.
  t.equal(
    compileWgsl('(x + 2i) * i', X).code,
    '(-1.0 * (vec2(0.0, 2.0) + x).y)',
    'compound factor'
  );

  // An odd count of imaginary factors is imaginary, not real: complex path.
  t.ok(
    compileWgsl('i * x * y', {
      x: { domain: 'imaginary' },
      y: { domain: 'imaginary' },
    }).code.includes('cmul'),
    'odd'
  );
  // Without constraints, the complex path as before.
  t.equal(
    compileWgsl('i * x').code,
    'cmul(vec2(0.0, 1.0), vec2<f32>(x, 0.0))',
    'unconstrained: complex path'
  );
  t.end();
});

// Ticket 0251: `x * x` simplifies to `x ** 2`, a Power. With `x`
// imaginary it is real (≤ 0), so the power emits `±(x.y)ⁿ` from the
// imaginary component instead of `cmul`; an odd power is `vec2(0, ±…)`.
test('codegen-complex-wgsl — integer powers of an imaginary base take the component path (0251)', t => {
  const X: ConstraintMap = { x: { domain: 'imaginary' } };
  for (const src of ['x * x', 'x ** 2']) {
    const { code, helpers } = compileWgsl(src, X);
    t.equal(code, '(-1.0 * (x.y * x.y))', `${src}: real scalar ${code}`);
    t.notOk(code.includes('cmul') || code.includes('vec2'), `${src}: no cmul, no vec2`);
    t.notOk(helpers.has('cmul'), `${src}: no cmul helper`);
  }
  t.equal(compileWgsl('x ** 4', X).code, '(x.y * x.y * x.y * x.y)', 'i⁴ = 1');
  t.equal(compileWgsl('x ** 3', X).code, 'vec2<f32>(0.0, (-1.0 * (x.y * x.y * x.y)))', 'i³ = -i');
  t.equal(compileWgsl('x ** 5', X).code, 'vec2<f32>(0.0, (x.y * x.y * x.y * x.y * x.y))', 'i⁵ = i');
  t.equal(compileWgsl('x ** -2', X).code, '(-1.0 * (1.0 / (x.y * x.y)))', 'i⁻² = -1');
  t.equal(compileWgsl('x ** -1', X).code, 'vec2<f32>(0.0, (-1.0 * (1.0 / x.y)))', 'i⁻¹ = -i');
  t.equal(
    compileWgsl('x ** 12', X).code,
    'pow(abs(x.y), 12.0)',
    'large exponent reuses the real-power helper'
  );

  // A surrounding sum stays real: getOperandShaderType agrees.
  t.equal(compileWgsl('x ** 2 + 1', X).code, '(1.0 + (-1.0 * (x.y * x.y)))', 'inside a sum');
  // A product with another real factor stays real too.
  t.equal(compileWgsl('x ** 2 * y', X).code, '((-1.0 * (x.y * x.y)) * y)', 'inside a product');

  // Unconstrained and complex-constrained bases keep the cmul path.
  t.equal(compileWgsl('x ** 2').code, '(x * x)', 'unconstrained real: unchanged');
  const z = compileWgsl('z ** 2', Z).code;
  t.ok(z.includes('cmul'), `complex base keeps cmul: ${z}`);
  t.end();
});

// Ticket 0288: a string-returning emit still declares its signature's helpers.
test('codegen-complex-wgsl — a string-returning call emit declares its helpers (0288)', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createComplexLibrary());
  reg.registerLibrary({
    name: 'helper-string',
    priority: 100,
    operations: [
      {
        name: 'h',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: {
              wgsl: {
                codegen: (x: string) => `h_impl(${x})`,
                helpers: { h_impl: 'fn h_impl(x: f32) -> f32 { return x; }' },
              },
            },
          },
        ],
      },
    ],
  });
  const result = generated('h(x)', { target: 'wgsl', registry: reg });
  t.equal(result.code, 'h_impl(x)', 'emits the string');
  t.equal(
    result.helpers.get('h_impl'),
    'fn h_impl(x: f32) -> f32 { return x; }',
    'the helper is collected'
  );
  t.end();
});
