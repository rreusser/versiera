import test from 'tape';
import { simplify } from './simplify.js';
import { createCASContext } from './context.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { OperationRegistry } from '@versiera/mathlib';
import { tokenize, parse, serialize } from '../parser/main.js';
import { createMath } from '../api/math.js';
import type { AST } from '../parser/ast.js';
import fixtures from '../fixtures/fixtures.js';

test('simplify', function (t) {
  const registry = composeRegistry();
  const context = createCASContext(registry);

  // Helper to strip numericType, hash, and constraint fields for fixture comparison
  const stripTypesAndHashes = (obj: unknown): unknown => {
    if (obj === null || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(stripTypesAndHashes);

    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'numericType' || key === 'hash' || key === 'constraint') continue;
      result[key] = stripTypesAndHashes(value);
    }
    return result;
  };

  fixtures.forEach(({ skip, filename, input, simplified_ast: expected }) => {
    const testName = `simplify ${filename.replace('.json', '')}: ${JSON.stringify(input)}`;
    if (skip) {
      t.skip(`(SKIP) ${testName}`);
      return;
    }

    // Parse the input fresh to get proper Value class instances
    const tokens = tokenize(input);
    const ast = parse(tokens);

    // Simplify the AST (constant folding)
    const simplified = simplify(ast, context);
    const strippedSimplified = stripTypesAndHashes(simplified);
    const strippedExpected = stripTypesAndHashes(expected);

    t.deepEqual(strippedSimplified, strippedExpected, testName);

    if (JSON.stringify(strippedSimplified) !== JSON.stringify(strippedExpected)) {
      console.log('simplified AST (stripped):', JSON.stringify(strippedSimplified, null, 2));
      console.log('expected AST (stripped):', JSON.stringify(strippedExpected, null, 2));
    }
  });

  t.end();
});

// Ticket 0263: a call with a complex argument folds with the argument's
// complex value, or not at all; it used to fold as its real part.
test('simplify folds complex-argument calls with their imaginary part', function (t) {
  const context = createCASContext(composeRegistry());
  const unwrap = (node: AST): AST =>
    node.type === 'ExpressionStatement' ? (node as { expression: AST }).expression : node;
  const fold = (src: string) => unwrap(simplify(parse(tokenize(src)), context));
  const value = (src: string) => {
    const node = fold(src) as { type: string; value?: { re?: number; im?: number } };
    t.equal(node.type, 'Value', `${src} folds to a literal`);
    return node.value ?? {};
  };

  const a = value('sin(2i)');
  t.ok(Math.abs((a.re ?? NaN) - 0) < 1e-12, 'sin(2i) has real part 0');
  t.ok(Math.abs((a.im ?? NaN) - Math.sinh(2)) < 1e-12, 'sin(2i) = i sinh 2');

  const b = value('sin(1+2i)');
  t.ok(Math.abs((b.re ?? NaN) - Math.sin(1) * Math.cosh(2)) < 1e-12, 'Re sin(1+2i)');
  t.ok(Math.abs((b.im ?? NaN) - Math.cos(1) * Math.sinh(2)) < 1e-12, 'Im sin(1+2i)');

  // A registry with only a real signature leaves a complex call unfolded.
  const realOnly = new OperationRegistry();
  realOnly.registerLibrary({
    name: 'real-only',
    priority: 0,
    operations: [
      {
        name: 'sin',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: (x: unknown) => Math.sin(x as number) } },
          },
        ],
      },
    ],
  });
  const realContext = createCASContext(realOnly);
  const unfolded = unwrap(simplify(parse(tokenize('sin(2i)')), realContext));
  t.equal(unfolded.type, 'CallExpression', 'sin(2i) stays a call without a complex signature');
  t.end();
});

test('simplify: `!` of a constant condition (ticket 2571)', t => {
  // It negated the boxed value, which is an object, so it was always false.
  const m = createMath();
  for (const [source, want] of [
    ['!(3 < 1)', 'true'],
    ['!(1 < 3)', 'false'],
    ['!(!(3 < 1))', 'false'],
    ['3 < 1 || !(3 < 1)', 'true'],
    ['if(!(3 < 1), x, 0)', 'x'],
  ]) {
    t.equal(serialize(m.simplify(m.parse(source))), want, source);
  }
  t.equal(m.evaluate('!(3 < 1)'), 1, 'evaluate');
  t.end();
});

test('simplify: like terms whose factors are in another order (ticket 2746)', t => {
  const m = createMath();
  for (const [source, want] of [
    ['2 * (x + 1) * x + 3 * x * (x + 1)', '5 * (1 + x) * x'],
    ['x * y + y * x', '2 * x * y'],
    ['a * b * c - c * a * b', '0'],
    ['x * sin(x) + 2 * sin(x) * x + y', '3 * x * sin(x) + y'],
    // Not the same factors: a power is not its base, a factor more is another term.
    ['x * y + x * y * z', 'x * y + x * y * z'],
    ['x^2 * y + y * x', 'x ** 2 * y + y * x'],
  ]) {
    t.equal(serialize(m.simplify(m.parse(source))), want, source);
  }
  // `u - u` keeps its gap where `u` may have no value, in either order.
  t.equal(
    serialize(m.simplify(m.parse('x * if(x > 0, 1) - if(x > 0, 1) * x'))),
    'x * if(x > 0, 1) - if(x > 0, 1) * x',
    'a difference that may have no value is kept'
  );
  t.end();
});

test('simplify: a literal the registry cannot multiply stays a factor', t => {
  // `2 * 3` was 1 and `x^(-1.3)` was x: a product of both was made one
  // factor, which is no number, and then dropped.
  const context = createCASContext(new OperationRegistry());
  for (const [source, want] of [
    ['2 * 3', '2 * 3'],
    ['y * (2 * 3)', '2 * 3 * y'],
    ['x^(-1.3)', 'x ** (-1.3)'],
  ]) {
    t.equal(serialize(simplify(parse(tokenize(source)), context)), want, source);
  }
  t.end();
});
