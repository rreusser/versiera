import test from 'tape';
import { tokenize } from './tokenize.js';
import { parse } from './parse.js';
import { serialize } from './serialize.js';
import { ProductNode, createComplexNode } from './ast.js';
import fixtures from '../fixtures/fixtures.js';

test('serialize AST', function (t) {
  fixtures.forEach(({ skip, filename, input, output }) => {
    const testName = `serialize ${filename.replace('.json', '')}: ${JSON.stringify(input)}`;
    if (skip) {
      t.skip(`(SKIP) ${testName}`);
      return;
    }

    const tokens = tokenize(input);
    const ast = parse(tokens);
    const serialized = serialize(ast);

    // Should match expected output
    t.equal(serialized, output, testName);
  });

  t.end();
});

test('serialize round-trip', function (t) {
  fixtures.forEach(({ skip, filename, output }) => {
    const testName = `serialize round-trip ${filename.replace('.json', '')}: ${JSON.stringify(output)}`;
    if (skip) {
      t.skip(`(SKIP) ${testName}`);
      return;
    }

    // Parse the output and serialize again - should be stable
    const tokens = tokenize(output);
    const ast = parse(tokens);
    const serialized = serialize(ast);

    t.equal(serialized, output, testName);
  });

  t.end();
});

/**
 * Ticket 0234: serialize → parse gives back the same tree (same structural
 * hash), not only a stable string. A serializer that drops the parentheses
 * a child needs prints text that parses as a different tree, and that text
 * can still be a string fixed point (`y = x > 0 && x < 1`).
 */
const ROUND_TRIP_SOURCES = [
  // Logical operators under a comparison
  'y = (x > 0 && x < 1)',
  'y = (x < 0 || x > 1)',
  'y = !(x > 0 && x < 1)',
  '(a && b) = c',
  'a == (b || c)',
  'a < (b && c)',
  // Mixed logical operators
  'a && (b || c)',
  '(a || b) && c',
  'a || b && c',
  '!(a || b)',
  '!(a == b)',
  '!(x > 0)',
  // Comparisons: left-associative chains and a comparison on the right
  'a < b < c',
  'a < (b < c)',
  'a = (b = c)',
  '(a = b) = c',
  'a == (b > c)',
  // Comparisons and ranges under arithmetic
  '(x > 0) * x',
  'x * (x > 0)',
  '(x > 0) + 1',
  '1 + (x > 0)',
  '1 - (x > 0)',
  '-(x > 0)',
  '(x > 0) ** 2',
  '2 ** (x > 0)',
  'x / (x > 0)',
  '(0..1) + 1',
  '(0..1)..2',
  '0..(1..2)',
  // Arithmetic whose existing parentheses must survive
  'a - (b + c)',
  'a - (b - c)',
  '-(a + b)',
  'a / (b * c)',
  'a / (b / c)',
  '(a ** b) ** c',
  'f(x > 0 && x < 1, a || b)',
  '{ (x > 0 && x < 1) }',
  '{}',
];

test('serialize → parse is the same tree (fixtures and operator cases)', function (t) {
  const sources = [...fixtures.filter(f => !f.skip).map(f => f.input), ...ROUND_TRIP_SOURCES];
  for (const source of sources) {
    const ast = parse(tokenize(source));
    const printed = serialize(ast);
    let again: string;
    try {
      again = parse(tokenize(printed)).hash;
    } catch {
      t.fail(`${JSON.stringify(source)} printed ${JSON.stringify(printed)}, which does not parse`);
      continue;
    }
    t.equal(again, ast.hash, `${JSON.stringify(source)} → ${JSON.stringify(printed)}`);
  }
  t.end();
});

test('a zero imaginary part keeps its i (ticket 2139)', function (t) {
  for (const [source, printed] of [
    ['q + 0i', 'q + 0i'],
    ['0.0i', '0i'],
    ['-0i', '-0i'],
    ['sqrt(q - 0i)', 'sqrt(q - 0i)'],
    ['rz(p, q) := sqrt(q + 0i)', 'rz(p, q) := sqrt(q + 0i)'],
  ]) {
    const ast = parse(tokenize(source));
    t.equal(serialize(ast), printed, `${source} prints as ${printed}`);
    t.equal(parse(tokenize(serialize(ast))).hash, ast.hash, `${source}: same tree`);
  }
  // A complex value folded with a zero imaginary part is still complex.
  t.equal(serialize(createComplexNode(3, 0)), '3 + 0i', 'complex 3 prints as 3 + 0i');
  t.equal(
    serialize(new ProductNode([createComplexNode(3, 0), createComplexNode(0, 2)])),
    '(3 + 0i) * 2i',
    'and is grouped as a sum'
  );
  t.end();
});
