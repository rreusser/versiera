/**
 * Float literals on the shader targets (ticket 0478): an integer that
 * `String` writes with an exponent must not get a `.0` appended.
 */

import test from 'tape';
import { OperationRegistry, createComplexLibrary } from '@versiera/mathlib';
import { generated } from '../fixtures/generated.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { shaderFloatLiteral } from './codegen.js';
import { createMath } from '../main.js';

test('shaderFloatLiteral: integers, fractions and exponents', t => {
  t.equal(shaderFloatLiteral(2), '2.0');
  t.equal(shaderFloatLiteral(-3), '-3.0');
  t.equal(shaderFloatLiteral(0.5), '0.5');
  t.equal(shaderFloatLiteral(1e37), '1e+37');
  t.equal(shaderFloatLiteral(-3e38), '-3e+38');
  t.equal(shaderFloatLiteral(1e-37), '1e-37');
  t.equal(shaderFloatLiteral(1e20), '100000000000000000000.0');
  t.end();
});

test('wgsl writes large constants as valid float literals', t => {
  const math = createMath();
  const code = math.code('1e37 * x', { target: 'wgsl' });
  t.notOk(/e[+-]?\d+\.0/.test(code), code);
  t.ok(/\b1e\+?37\b/.test(code), 'it keeps the value');
  t.end();
});

test('js-eval: a negative literal base of ** is parenthesized (ticket 1011)', t => {
  const math = createMath();
  for (const [src, code] of [
    ['(-1)^x', '((-1) ** x)'],
    ['(-2)^(-x)', '((-2) ** (-1 * x))'],
  ] as const) {
    const out = math.code(src, { target: 'js-eval' });
    t.equal(out, code, `${src} → ${code}`);
    t.doesNotThrow(() => new Function('x', `return ${out};`), `${code} is valid JS`);
  }
  t.end();
});

test('a literal that is not a number or a boolean has no code (ticket 0364)', t => {
  for (const target of ['js-eval', 'wgsl'] as const) {
    t.throws(
      () => generated('"text"', { target, registry: composeRegistry() }),
      /Cannot compile a literal of a string/,
      `${target} throws`
    );
  }
  t.end();
});

test('a negative fractional power is a valid shader float literal', t => {
  // `x^(-1.3)` once emitted `pow(x, 1.3.0)`: the reciprocal path appended
  // `.0` to an exponent that already had a decimal point, and the field
  // that read it drew nothing.
  // builtin-complex has no `pow` of two reals, so the built-in is written.
  const registry = new OperationRegistry();
  registry.registerLibrary(createComplexLibrary());
  for (const exponent of ['1.3', '0.5']) {
    const { code } = generated(`x^(-${exponent})`, { target: 'wgsl', registry, simplify: true });
    t.equal(code, `(1.0 / pow(x, ${exponent}))`);
  }
  t.end();
});
