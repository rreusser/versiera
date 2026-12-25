/**
 * Tests for Stage 0 parser hygiene & range syntax.
 *
 *  - `^` is an alias for `**` (Power)
 *  - Tokenizer errors on unknown characters (no more silent truncation)
 *  - `1..10` and `1..10..2` parse as RangeNode
 *  - Round-trip via serialize works
 */

import test from 'tape';
import { tokenize } from './tokenize.js';
import { parse } from './parse.js';
import { toLatex } from '../compiler/latex.js';
import { serialize } from './serialize.js';
import { isRangeNode, isPowerNode, isExpressionStatementNode } from './ast.js';
import { TokenizerError } from './error.js';

test('tokenizer - errors on truly unknown characters', t => {
  // `?` isn't a valid token; should throw rather than silently absorb.
  t.throws(() => tokenize('x ? y'), TokenizerError, '? throws TokenizerError');
  t.throws(() => tokenize('x @ y'), TokenizerError, '@ throws TokenizerError');
  t.throws(() => tokenize('1 ` 2'), TokenizerError, '` throws TokenizerError');
  t.end();
});

test('tokenizer - `^` is now a valid Punctuator', t => {
  const tokens = tokenize('x^2');
  t.equal(tokens.length, 3, 'three tokens');
  t.deepEqual(
    tokens.map(tk => ({ type: tk.type, value: tk.value })),
    [
      { type: 'Identifier', value: 'x' },
      { type: 'Punctuator', value: '^' },
      { type: 'Numeric', value: '2' },
    ],
    'x ^ 2 tokenizes as identifier + punctuator + numeric'
  );
  t.end();
});

test('tokenizer - `..` is a single Punctuator (longest match)', t => {
  const tokens = tokenize('1..10');
  t.equal(tokens.length, 3, 'three tokens, not four');
  t.deepEqual(
    tokens.map(tk => ({ type: tk.type, value: tk.value })),
    [
      { type: 'Numeric', value: '1' },
      { type: 'Punctuator', value: '..' },
      { type: 'Numeric', value: '10' },
    ],
    '1 .. 10 tokenizes as a single `..` punctuator'
  );
  t.end();
});

test('parser - `^` parses as Power (same AST as `**`)', t => {
  const astHat = parse(tokenize('x^2'));
  const astStar = parse(tokenize('x**2'));

  t.equal(astHat.hash, astStar.hash, '`x^2` and `x**2` produce identical AST hashes');
  // Drill in to confirm
  if (isExpressionStatementNode(astHat)) {
    t.ok(isPowerNode(astHat.expression), 'inner is a Power node');
  }
  t.end();
});

test('parser - serialize canonicalizes `^` to `**`', t => {
  const ast = parse(tokenize('x^2 + y^2'));
  t.equal(serialize(ast), 'x ** 2 + y ** 2', 'round-trip uses `**`');
  t.end();
});

test('parser - `1..10` parses as RangeNode without a step', t => {
  const ast = parse(tokenize('1..10'));
  t.ok(isExpressionStatementNode(ast), 'wraps in ExpressionStatement');
  if (isExpressionStatementNode(ast)) {
    t.ok(isRangeNode(ast.expression), 'inner is a RangeNode');
    if (isRangeNode(ast.expression)) {
      t.equal(ast.expression.step, undefined, 'no step provided');
    }
  }
  t.equal(serialize(ast), '1..10', 'serializes back to `1..10`');
  t.end();
});

test('parser - `1..10..2` parses as RangeNode with a step', t => {
  const ast = parse(tokenize('1..10..2'));
  if (isExpressionStatementNode(ast) && isRangeNode(ast.expression)) {
    t.ok(ast.expression.step, 'step is defined');
  } else {
    t.fail('expected ExpressionStatement(RangeNode)');
  }
  t.equal(serialize(ast), '1..10..2', 'serializes back to `1..10..2`');
  t.end();
});

test('parser - range precedence: additive binds tighter', t => {
  // `1+2..3+4` should parse as `(1+2)..(3+4)`, not `1+(2..3)+4`.
  const ast = parse(tokenize('1+2..3+4'));
  // Round-trip serialize is the easiest check
  t.equal(serialize(ast), '1 + 2..3 + 4', 'serializes with addition inside the range bounds');
  t.end();
});

test('parser - range precedence: equality binds looser', t => {
  // `n = 1..10` should parse as `n = (1..10)`, not `(n = 1)..10`.
  const ast = parse(tokenize('n = 1..10'));
  t.equal(serialize(ast), 'n = 1..10', 'range is on the right side of comparison');
  t.end();
});

test('parser - range as array element', t => {
  const ast = parse(tokenize('[[1..10], [20]]'));
  t.equal(serialize(ast), '[[1..10], [20]]', 'range nests inside array');
  // Beside another member, a range is an error (D53 §2, ticket 2732).
  t.throws(() => parse(tokenize('[1..10, 20]')), /join them/);
  t.end();
});

test('parser - range as call argument', t => {
  const ast = parse(tokenize('f(1..10)'));
  t.equal(serialize(ast), 'f(1..10)', 'range nests inside call');
  t.end();
});

test('a range in LaTeX uses the ellipsis form', t => {
  const code = toLatex(parse(tokenize('1..10')));
  t.ok(code.includes('\\ldots'), 'an ellipsis');
  t.ok(code.includes('1') && code.includes('10'), 'bounds preserved');
  t.end();
});
