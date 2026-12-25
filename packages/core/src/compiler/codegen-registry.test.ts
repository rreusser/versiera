/**
 * Tests for registry-driven function codegen (Stage 4).
 *
 * Verifies that codegen consults `operationRegistry.getAnyTargetImpl`
 * before falling back to the hardcoded path, and that custom shader
 * implementations (with helpers) are picked up correctly.
 */

import test from 'tape';
import { OperationRegistry, complexLiteralConstraint } from '@versiera/mathlib';
import { generated } from '../fixtures/generated.js';
import { MissingEmitError } from './errors.js';
import { toLatex } from './latex.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';

const latex = (source: string, registry: OperationRegistry) =>
  toLatex(parse(tokenize(source)), { registry });

test('codegen — registry latex impl overrides hardcoded fallback', t => {
  const registry = new OperationRegistry();
  registry.registerOperation({
    name: 'sin',
    signatures: [
      {
        argTypes: ['real'],
        returnType: 'real',
        targets: {
          'js-runtime': { evaluate: ((x: number) => Math.sin(x)) as never },
          // Distinct LaTeX impl — should win over the hardcoded `\sin`.
          latex: {
            codegen: (arg: string) => `\\Sin{${arg}}`,
          },
        },
      },
    ],
  });

  const code = latex('sin(x)', registry);

  t.ok(code.includes('\\Sin{x}'), 'registry impl emitted');
  t.notOk(code.includes('\\sin('), 'hardcoded fallback was bypassed');
  t.end();
});

test('codegen — registry shader impl emits helpers via context.helpers', t => {
  const registry = new OperationRegistry();
  registry.registerOperation({
    name: 'csquare',
    signatures: [
      {
        argTypes: ['complex'],
        returnType: 'complex',
        targets: {
          'js-runtime': { evaluate: ((z: unknown) => z) as never }, // dummy
          wgsl: {
            codegen: (arg: string) => ({ code: `c_square(${arg})` }),
            helpers: {
              c_square:
                'fn c_square(z: vec2<f32>) -> vec2<f32> {\n  return vec2<f32>(z.x*z.x - z.y*z.y, 2.0*z.x*z.y);\n}',
            },
          },
        },
      },
    ],
  });

  // Shader lookup is by signature (ticket 0017): x must be complex to hit
  // csquare(complex) directly. An untyped x is treated as real and promoted.
  const result = generated('csquare(x)', {
    target: 'wgsl',
    registry,
    constraints: { x: complexLiteralConstraint(0, 1) },
  });

  t.ok(result.code.includes('c_square(x)'), 'call site uses the impl-emitted form');

  const promoted = generated('csquare(x)', { target: 'wgsl', registry });
  t.ok(
    promoted.code.includes('c_square(vec2<f32>(x, 0.0))'),
    `real argument promoted to the complex signature: ${promoted.code}`
  );
  // Helpers map should contain c_square (collected by codegen).
  t.ok(result.helpers.has('c_square'), 'helper body collected for emission');
  t.end();
});

test('codegen — fallback path still works when registry has no impl for target', t => {
  const registry = new OperationRegistry();
  // Operation only has js-runtime; no latex.
  registry.registerOperation({
    name: 'foo',
    signatures: [
      {
        argTypes: ['real'],
        returnType: 'real',
        targets: { 'js-runtime': { evaluate: (() => 0) as never } },
      },
    ],
  });

  const code = latex('foo(x)', registry);

  // Falls back to a named operator (ticket 0320): \operatorname{foo}(x)
  t.equal(code, '\\operatorname{foo}(x)', `fallback emitted: ${code}`);
  t.end();
});

test('codegen — empty registry: shader call is a MissingEmitError, not a bare emit (D4)', t => {
  // Before ticket 0017 this emitted bare `sin(x)` and relied on the shader
  // language happening to have a built-in of that name.
  const registry = new OperationRegistry();
  t.throws(
    () => generated('sin(x)', { target: 'wgsl', registry }),
    (e: unknown) => e instanceof MissingEmitError && e.reason === 'not-registered',
    'throws MissingEmitError'
  );
  t.end();
});

test('codegen — builtin-real LaTeX impls (Stage 4b migration, ticket 0262)', async t => {
  // builtin-real carries the LaTeX emits (moved from the deleted typed
  // builtin library), so sin/cos/sqrt/abs flow through the registry path.
  const { composeRegistry } = await import('../registry/compose-registry.js');
  const registry = composeRegistry();

  const cases: Array<[string, string]> = [
    ['sin(x)', '\\sin(x)'],
    ['cos(x)', '\\cos(x)'],
    ['tan(x)', '\\tan(x)'],
    ['exp(x)', '\\exp(x)'],
    ['log(x)', '\\ln(x)'],
    ['sqrt(x)', '\\sqrt{x}'],
    ['abs(x)', '\\left|x\\right|'],
    ['asin(x)', '\\arcsin(x)'],
  ];

  for (const [src, expected] of cases) {
    const code = latex(src, registry);
    t.ok(code.includes(expected), `${src} → contains ${expected} (got: ${code})`);
  }
  t.end();
});
