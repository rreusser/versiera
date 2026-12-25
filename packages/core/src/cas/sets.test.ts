/**
 * Ticket 0384: the AST-level CAS descends into tuples and sets (D52 §3, D53)
 * (simplify, type and constraint inference).
 */

import test from 'tape';
import { simplify } from './simplify.js';
import { createCASContext } from './context.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { realConstraint } from '@versiera/mathlib';
import { tokenize, parse, serialize } from '../parser/main.js';
import type { AST, RangeNode } from '../parser/ast.js';
import { isExpressionStatementNode, isSetBuilderNode, isTupleNode } from '../parser/ast.js';
import { createMath } from '../api/math.js';
import fixtures from '../fixtures/fixtures.js';
const registry = composeRegistry();
const context = createCASContext(registry);
const parseText = (s: string): AST => parse(tokenize(s));
const simplified = (s: string, ctx = context) => serialize(simplify(parseText(s), ctx));
/** The expression inside a statement wrapper. */
const bare = (ast: AST): AST => (isExpressionStatementNode(ast) ? ast.expression : ast);

test('0384: a tuple simplifies component by component', t => {
  const math = createMath();
  t.equal(serialize(math.simplify(math.parse('(1 + 1, 2)'))), '(2, 2)', 'the reproduction');
  t.equal(simplified('(3 * x - x, 2 ** 3)'), '(2 * x, 8)');
  t.end();
});

test('0384: a set-builder simplifies its element and its ranges', t => {
  t.equal(
    simplified('{ (t + t, 1) : 0 <= t <= 2*pi }'),
    '{ (2 * t, 1) : 0 <= t <= 2 * pi }',
    'the acceptance case'
  );
  t.equal(
    simplified('{ (m + m, n) : m in 1..2 + 3..1, n in 0..10..4 / 2 }'),
    '{ (2 * m, n) : m in 1..5..1, n in 0..10..2 }',
    'stepped ranges fold'
  );
  t.equal(
    simplified('{ (b, a) : 0 <= b <= 1, 0 <= a <= 1 }'),
    '{ (b, a) : 0 <= b <= 1, 0 <= a <= 1 }',
    "the bindings' names and order are kept"
  );
  t.end();
});

test('0384: a finite set simplifies each element', t => {
  t.equal(simplified('{ (1 + 1, 3 * 2), (x - x, 4) }'), '{ (2, 6), (0, 4) }');
  t.equal(simplified('{ 2 * i - i }'), '{ i }', 'a one-element set');
  t.end();
});

test("0384: a set's parameter is free inside the set", t => {
  // Outside, t is known nonnegative, so sqrt(t) is provably real.
  const outer = new Map([['t', realConstraint(0, true, Infinity, false)]]);
  const ctx = createCASContext(registry, outer);
  t.equal(bare(simplify(parseText('sqrt(t)'), ctx)).numericType, 'real', 'outside the set');
  const set = bare(simplify(parseText('{ (sqrt(t), 1) : -1 <= t <= 1 }'), ctx));
  if (!isSetBuilderNode(set) || !isTupleNode(set.element)) return t.fail('a set of tuples');
  t.notEqual(set.element.elements[0].numericType, 'real', 'inside, t is not the outer t');
  // A range is outside the set, so it still sees the outer t.
  const range = bare(simplify(parseText('{ (s, 1) : 0 <= s <= sqrt(t) }'), ctx));
  if (!isSetBuilderNode(range)) return t.fail('a set');
  t.equal(
    (range.bindings[0].domain as RangeNode).end.numericType,
    'real',
    'a range sees the outer constraint'
  );
  t.end();
});

test('0384: simplify is idempotent on every tuple and set fixture', t => {
  let count = 0;
  for (const f of fixtures) {
    if (!/^(set-builder|finite-set|tuple)-/.test(f.filename)) continue;
    let once: string;
    try {
      once = simplified(f.input);
    } catch {
      continue; // a fixture of a parse error
    }
    count++;
    t.equal(simplified(once), once, `${f.filename}: ${once}`);
  }
  t.ok(count > 0, `${count} fixtures`);
  t.end();
});
