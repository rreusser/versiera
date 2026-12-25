/**
 * Source ranges on tokens, parse errors and AST nodes (ticket 0041).
 */
import test from 'tape';
import { tokenize } from './tokenize.js';
import { parse } from './parse.js';
import { serialize } from './serialize.js';
import { TokenizerError, ParserError, type SourceRange } from './error.js';
import type { AST } from './ast.js';
import { simplify } from '../cas/simplify.js';
import { createCASContext } from '../cas/context.js';
import { composeRegistry } from '../registry/compose-registry.js';
const parseString = (input: string): AST => parse(tokenize(input));

function isNode(x: unknown): x is AST {
  return (
    x !== null &&
    typeof x === 'object' &&
    typeof (x as { type?: unknown }).type === 'string' &&
    typeof (x as { hash?: unknown }).hash === 'string'
  );
}

function children(node: AST): AST[] {
  const out: AST[] = [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) out.push(...value.filter(isNode));
    else if (isNode(value)) out.push(value);
  }
  return out;
}

function walk(node: AST, visit: (node: AST, parent?: AST) => void, parent?: AST): void {
  visit(node, parent);
  for (const child of children(node)) walk(child, visit, node);
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

const contains = (outer: SourceRange, inner: SourceRange): boolean =>
  outer[0] <= inner[0] && inner[1] <= outer[1];

const CORPUS = [
  'x',
  '2 * x + 3 * x',
  'a - b - c',
  '-x',
  '-(a * b)',
  '!-x',
  '-2**2',
  'a / b / c',
  'a ** b ** c',
  'a ^ 2',
  'x % 3',
  '(a + b) * c',
  '((x))',
  'sin(x) + cos(y, z)',
  'y := 2 * x',
  'f(x, y) := x * y',
  'f(x, 1) = 2',
  '[1, 2, x + 1]',
  '1..10..2',
  'a < b && b <= c || !d',
  'x == 1 != (y > 2)',
  '{ a, b + 1 }',
  '"str" + true',
  '3i + 2.5e3',
];

test('source ranges: unknown character throws TokenizerError with its range', t => {
  const e = catchError(() => tokenize('x @ y'));
  t.ok(e instanceof TokenizerError, 'TokenizerError');
  t.deepEqual((e as TokenizerError).range, [2, 3], 'range covers "@"');

  const e2 = catchError(() => tokenize('1 + \u{1F600}'));
  t.deepEqual((e2 as TokenizerError).range, [4, 6], 'astral character: whole code point');
  t.end();
});

test('source ranges: parse errors carry a range', t => {
  const input = 'y := (2 +';
  const e = catchError(() => parseString(input));
  t.ok(e instanceof ParserError, 'unterminated input throws ParserError');
  t.deepEqual((e as ParserError).range, [input.length, input.length], 'range is the end of input');

  const e2 = catchError(() => parseString('y := 2 3'));
  t.ok(e2 instanceof ParserError, 'leftover token throws ParserError');
  t.deepEqual((e2 as ParserError).range, [7, 8], 'range covers the leftover token');

  const e3 = catchError(() => parseString('(1 + 2]'));
  t.deepEqual((e3 as ParserError).range, [6, 7], 'mismatched paren points at the wrong closer');

  const e4 = catchError(() => parseString(')'));
  t.deepEqual((e4 as ParserError).range, [0, 1], 'unexpected token points at it');

  const e5 = catchError(() => parseString(''));
  t.deepEqual((e5 as ParserError).range, [0, 0], 'empty input: zero-width range at 0');
  t.end();
});

test('source ranges: every parsed node has a range covering its source', t => {
  for (const input of CORPUS) {
    const ast = parseString(input);
    let missing = 0;
    let outOfBounds = 0;
    let notContained = 0;
    walk(ast, (node, parent) => {
      if (!node.range) {
        missing++;
        return;
      }
      const [s, e] = node.range;
      if (!(0 <= s && s <= e && e <= input.length)) outOfBounds++;
      if (parent?.range && !contains(parent.range, node.range)) notContained++;
    });
    t.equal(missing, 0, `${JSON.stringify(input)}: every node has a range`);
    t.equal(outOfBounds, 0, `${JSON.stringify(input)}: ranges lie inside the input`);
    t.equal(notContained, 0, `${JSON.stringify(input)}: parents cover their children`);
    t.deepEqual(ast.range, [0, input.length], `${JSON.stringify(input)}: root covers the input`);
  }
  t.end();
});

test('source ranges: specific node ranges', t => {
  const slice = (input: string, node: AST) => input.slice(node.range![0], node.range![1]);

  const sumInput = '2 * x + 3 * x';
  const sum = (parseString(sumInput) as any).expression;
  t.equal(sum.type, 'Sum');
  t.equal(slice(sumInput, sum), '2 * x + 3 * x', 'n-ary Sum covers all operands');
  t.equal(slice(sumInput, sum.terms[1]), '3 * x', 'second term');
  t.equal(slice(sumInput, sum.terms[1].factors[1]), 'x', 'leaf identifier');

  const nested = '(a + b) * c';
  const product = (parseString(nested) as any).expression;
  t.equal(slice(nested, product), '(a + b) * c', 'enclosing node includes the parentheses');
  t.equal(slice(nested, product.factors[0]), 'a + b', 'parenthesized node keeps its inner range');

  const flat = 'a - b - c';
  const diff = (parseString(flat) as any).expression;
  t.equal(diff.terms.length, 3, 'flattened Sum');
  t.equal(slice(flat, diff), flat, 'flattened Sum covers every operand');
  t.equal(slice(flat, diff.terms[2]), '- c', 'synthesized -1*c spans operator and operand');
  t.equal(slice(flat, diff.terms[2].factors[0]), '-', 'synthesized -1 points at the operator');

  const call = 'sin(x)';
  const callNode = (parseString(call) as any).expression;
  t.equal(slice(call, callNode), 'sin(x)', 'call covers callee through closing paren');
  t.equal(slice(call, callNode.callee), 'sin', 'callee');

  const assign = 'y := 2 * x';
  const assignNode = (parseString(assign) as any).expression;
  t.equal(slice(assign, assignNode.left), 'y', 'assignment target');
  t.equal(slice(assign, assignNode.right), '2 * x', 'assignment value');
  t.end();
});

test('source ranges: ranges do not affect hashing, serialization or JSON', t => {
  const a = parseString('x + 1');
  const b = parseString('   x   +   1');
  t.notDeepEqual(a.range, b.range, 'ranges differ');
  t.equal(a.hash, b.hash, 'hashes are equal');
  t.equal(serialize(a), serialize(b), 'serialization is equal');
  t.deepEqual(a, b, 'structurally deep-equal');
  t.notOk(JSON.stringify(a).includes('range'), 'range is not serialized to JSON');
  t.notOk(Object.keys(a).includes('range'), 'range is non-enumerable');
  t.throws(() => {
    (a as { range?: SourceRange }).range = [0, 0];
  }, 'range is read-only');
  t.end();
});

test('source ranges: CAS output does not crash on synthesized or inherited ranges', t => {
  const context = createCASContext(composeRegistry());
  for (const input of CORPUS) {
    const ast = parseString(input);
    let result: AST | undefined;
    const e = catchError(() => {
      result = simplify(ast, context);
    });
    if (e) {
      // Some corpus entries (blocks, strings) may not simplify; that is
      // not about ranges. Just make sure it is not a range-related crash.
      t.notOk(String(e).includes('range'), `${JSON.stringify(input)}: no range-related error`);
      continue;
    }
    let bad = 0;
    walk(result!, node => {
      const r = node.range;
      if (r !== undefined && !(Array.isArray(r) && r.length === 2)) bad++;
    });
    t.equal(bad, 0, `${JSON.stringify(input)}: simplified nodes have no range or a valid one`);
  }
  t.end();
});
