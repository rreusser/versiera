import test from 'tape';
import { parse } from './parse.js';
import { tokenize } from './tokenize.js';
import { ParserError } from './error.js';
import fixtures from '../fixtures/fixtures.js';
import { serialize } from './serialize.js';
import { createMath } from '../api/math.js';

test('parse', function (t) {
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

  fixtures.forEach(({ skip, tokens, filename, input, ast: expectedAST }) => {
    const testName = `parse ${filename.replace('.json', '')}: ${JSON.stringify(input)}`;
    if (skip) {
      t.skip(`(SKIP) ${testName}`);
      return;
    }
    const computedAST = parse(tokens);

    // Strip computed properties before comparison (hash, numericType, constraint)
    // These are non-enumerable in the class-based system but present in old fixtures
    const strippedComputed = stripTypesAndHashes(computedAST);
    const strippedExpected = stripTypesAndHashes(expectedAST);

    t.deepEqual(strippedComputed, strippedExpected, testName);

    if (JSON.stringify(strippedComputed) !== JSON.stringify(strippedExpected)) {
      console.log('Computed AST (stripped):', JSON.stringify(strippedComputed, null, 2));
      console.log('Expected AST (stripped):', JSON.stringify(strippedExpected, null, 2));
    }
  });

  t.end();
});

test('parse - rejects trailing tokens instead of truncating (#0089)', function (t) {
  const cases: [string, string, number][] = [
    ['1+2i+3j+4k', 'missing-operator', 6],
    ['y := 2 3', 'missing-operator', 7],
    ['sin(x) )', 'unopened-bracket', 7],
    ['3j', 'missing-operator', 1],
    ['1 2', 'missing-operator', 2],
    ['x + 1 )', 'unopened-bracket', 6],
  ];
  for (const [input, code, offset] of cases) {
    try {
      parse(tokenize(input));
      t.fail(`${input} should throw`);
    } catch (e) {
      t.ok(e instanceof ParserError, `${input} throws ParserError`);
      t.equal((e as ParserError).code, code, `${input}: ${code}`);
      t.deepEqual((e as ParserError).range, [offset, offset + 1], `${input}: at ${offset}`);
    }
  }

  for (const input of ['f(x, y) := x + y']) {
    t.doesNotThrow(() => parse(tokenize(input)), `${input} still parses`);
  }

  t.end();
});

test('parse - a parenthesized power base keeps its parentheses (#0204)', function (t) {
  const math = createMath();
  t.equal(math.compile('(2 ** 3) ** 2')({}), 64, '(2 ** 3) ** 2 = 64');
  t.equal(math.compile('(2 ^ 3) ^ 2')({}), 64, '(2 ^ 3) ^ 2 = 64');
  t.equal(math.compile('2 ** 3 ** 2')({}), 512, '2 ** 3 ** 2 = 512');
  t.equal(math.compile('(x ** 2) ** 3')({ x: 2 }), 64, '(x ** 2) ** 3 at x = 2');
  t.equal(
    serialize(parse(tokenize('(a ** b) ** c'))),
    '(a ** b) ** c',
    '(a ** b) ** c round-trips'
  );
  t.equal(serialize(parse(tokenize('a ** b ** c'))), 'a ** b ** c', 'a ** b ** c round-trips');
  t.equal(
    serialize(parse(tokenize('((a ** b) ** c) ** d'))),
    '((a ** b) ** c) ** d',
    'nested left'
  );
  t.equal(
    math.code('(x ** 2) ** 3', { target: 'latex' }),
    '\\left(x^{2}\\right)^{3}',
    'LaTeX parenthesizes a power base'
  );
  t.end();
});

// Ticket 2172: an indexed object that already has a subscript is braced,
// as `L_{1}_{k}` is a double subscript that KaTeX refuses; one that is
// not an atom is parenthesized.
test('LaTeX: indexing a subscripted or compound object', t => {
  const math = createMath();
  const tex = (s: string) => math.code(s, { target: 'latex' });
  t.equal(tex('P[k]'), 'P_{k}', 'a plain name is unchanged');
  t.equal(tex('L1[k]'), '{L_{1}}_{k}', 'a name with a digit');
  t.equal(tex('P[k][0]'), '{P_{k}}_{0}', 'an index of an index');
  t.equal(tex('(a + b)[0]'), '\\left(a + b\\right)_{0}', 'a sum');
  t.end();
});

// Ticket 2186: `max(body, k in C)` points to the list form.
test('a clause in max or min points to the list form', t => {
  const found = (s: string) => {
    try {
      parse(tokenize(s));
    } catch (e) {
      const { code, fixes } = e as ParserError;
      return [code, fixes?.[0]?.edits?.[0].text];
    }
    return [];
  };
  const code = 'in-outside-sum';
  t.deepEqual(found('max(k^2, k in 1..3)'), [code, 'max([k^2 : k in 1..3])'], 'max');
  t.deepEqual(found('min(k^2, k in 1..3)'), [code, 'min([k^2 : k in 1..3])'], 'min');
  t.deepEqual(found('f(k, k in 1..3)'), [code, undefined], 'not another function');
  t.end();
});

test('a run of one operator is one node, built once (2609)', t => {
  const read = (src: string) => {
    const ast = parse(tokenize(src));
    return ast.type === 'ExpressionStatement' ? ast.expression : ast;
  };
  // Built anew at each operator, twenty thousand terms took over ten seconds.
  const long = read('x' + Array.from({ length: 20000 }, (_, k) => ` - ${k}`).join(''));
  t.equal(long.type === 'Sum' && long.terms.length, 20001, 'a term for each operand');
  for (const [src, type, count] of [
    ['a + b - c', 'Sum', 3],
    ['(a + b) - c + (d + e)', 'Sum', 5],
    ['a * b / c * (d * e)', 'Product', 5],
    ['a && b && c', 'LogicalAnd', 3],
    ['a || b || c', 'LogicalOr', 3],
  ] as const) {
    const node = read(src);
    const parts = 'terms' in node ? node.terms : 'factors' in node ? node.factors : [];
    t.deepEqual([node.type, parts.length, node.range], [type, count, [0, src.length]], src);
  }
  const mixed = read('a + b = c - d - e + 1');
  t.equal(mixed.type, 'Comparison', 'another operator ends the run');
  t.deepEqual(mixed.type === 'Comparison' && mixed.left.range, [0, 5], 'at its last operand');
  t.deepEqual(mixed.type === 'Comparison' && mixed.right.range, [8, 21], 'and starts a new one');
  t.end();
});

test('2598: two names side by side inside brackets are reported as that', t => {
  try {
    parse(tokenize('re(e^(i pi))'));
    t.fail('an error');
  } catch (e) {
    const { message } = e as Error;
    t.match(message, /nothing between `i` and `pi`/, message);
    t.notOk(/parenthes/i.test(message), 'not as a missing bracket');
  }
  t.end();
});
