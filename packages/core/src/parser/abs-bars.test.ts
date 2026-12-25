/**
 * Absolute-value bars (ticket 0546): `|e|` parses to `abs(e)`.
 *
 * Rule: a bar in operand position opens; a bar in operator position closes
 * the innermost bar open in the same bracket. `||` splits into two bars
 * where it opens or closes; elsewhere it is the logical or.
 */
import test from 'tape';
import { parse } from './parse.js';
import { tokenize } from './tokenize.js';
import { serialize } from './serialize.js';
import { ParserError } from './error.js';
import { createMath } from '../api/math.js';

const read = (src: string): string => serialize(parse(tokenize(src)));

test('abs bars: simple, nested, adjacent', t => {
  const cases: [string, string][] = [
    ['|x|', 'abs(x)'],
    ['y = |x|', 'y = abs(x)'],
    ['|z| = 1', 'abs(z) = 1'],
    ['|x - |y||', 'abs(x - abs(y))'],
    ['||x||', 'abs(abs(x))'],
    ['| |x| |', 'abs(abs(x))'],
    ['|a * |b| * c|', 'abs(a * abs(b) * c)'],
    ['|x| * |y|', 'abs(x) * abs(y)'],
    ['2 * |x|', '2 * abs(x)'],
    ['-|x|^2', '-(abs(x) ** 2)'],
    ['|x|^2', 'abs(x) ** 2'],
    ['|(x)|', 'abs(x)'],
    ['abs(|x|)', 'abs(abs(x))'],
    ['sin(|x|)', 'sin(abs(x))'],
    ['[|x|, 1]', '[abs(x), 1]'],
    ['(|x|, |y|)', '(abs(x), abs(y))'],
    ['f(t) := |t|', 'f(t) := abs(t)'],
  ];
  for (const [src, expected] of cases) t.equal(read(src), expected, `${src} → ${expected}`);
  t.end();
});

test('abs bars: `||` outside bars is still the logical or', t => {
  t.equal(read('x || y'), 'x || y');
  t.equal(read('|x| || |y|'), 'abs(x) || abs(y)');
  t.equal(read('x > 0 || |x| < 1'), 'x > 0 || abs(x) < 1');
  t.end();
});

test('abs bars: errors', t => {
  const errors: [string, string, [number, number]][] = [
    // No implicit multiplication: a bar after an operand closes nothing.
    ['2|x|', 'missing-operator', [1, 2]],
    ['|x||y|', 'missing-operator', [3, 4]],
    ['x|', 'unopened-bracket', [1, 2]],
    // `|a|b|c|` reads `|a|`, then `b` with no operator.
    ['|a|b|c|', 'missing-operator', [3, 4]],
    // A bar never closes across a bracket.
    ['|(a|b)|', 'missing-operator', [3, 4]],
    ['|x)', 'wrong-closer', [2, 3]],
    ['|x', 'unclosed-bracket', [0, 1]],
  ];
  for (const [src, code, range] of errors) {
    try {
      parse(tokenize(src));
      t.fail(`${src} should not parse`);
    } catch (e) {
      t.ok(e instanceof ParserError, `${src}: a ParserError`);
      t.equal((e as ParserError).code, code, `${src}: ${code}`);
      t.deepEqual((e as ParserError).range, range, `${src}: range ${JSON.stringify(range)}`);
    }
  }
  t.end();
});

test('abs bars: the node is the ordinary abs call', t => {
  const math = createMath();
  t.equal(math.compile('|x - 3|')({ x: 1 }), 2);
  t.equal(math.parse('|x|').hash, math.parse('abs(x)').hash, 'same hash as abs(x)');
  t.equal(math.latex('|x - 1|'), '\\left|x - 1\\right|');
  t.end();
});

test('abs bars: the call covers the bars in its source range', t => {
  const ast = parse(tokenize('1 + |x|')) as unknown as {
    expression: { terms: { range: [number, number] }[] };
  };
  t.deepEqual(ast.expression.terms[1].range, [4, 7]);
  t.end();
});
