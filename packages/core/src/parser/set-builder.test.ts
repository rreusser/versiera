/**
 * Ticket 0295: tuples, set-builder `{ … : t in … }` and finite sets
 * `{ …, … }` (D52 §3, D53 §1, §3). The trees of ticket 0295's five
 * examples are fixtures (`set-builder-*`, `finite-set-*`, `tuple-*`); this file covers
 * the errors and the hashes; a brace is always a set (ticket 1337).
 */

import test from 'tape';
import { parse } from './parse.js';
import { tokenize } from './tokenize.js';
import { ParserError } from './error.js';
import { serialize } from './serialize.js';
import type { AST } from './ast.js';
import { collectFreeIdentifiers } from './free-identifiers.js';
import { createMath } from '../api/math.js';
import { substituteIdentifier } from '../api/inlining/substitute.js';
import {
  createBuiltinRealLibrary,
  createComplexLibrary,
  OperationRegistry,
} from '@versiera/mathlib';
import { analyze } from '../analysis/analyze.js';
const p = (src: string): AST => parse(tokenize(src));
const top = (src: string): AST => {
  const ast = p(src);
  return ast.type === 'ExpressionStatement' ? ast.expression : ast;
};

function parseError(src: string): ParserError {
  try {
    p(src);
  } catch (e) {
    if (e instanceof ParserError) return e;
    throw e;
  }
  throw new Error(`expected a parse error for ${src}`);
}

test('0295 tokens: `in` is a whole-word keyword, `:` and `∈` are punctuators', t => {
  const kinds = (src: string) => tokenize(src).map(tk => `${tk.type}:${tk.value}`);
  t.deepEqual(kinds('t in a'), ['Identifier:t', 'Keyword:in', 'Identifier:a']);
  t.deepEqual(kinds('t ∈ a'), ['Identifier:t', 'Punctuator:∈', 'Identifier:a']);
  t.deepEqual(kinds('inf + index + in_x'), [
    'Identifier:inf',
    'Punctuator:+',
    'Identifier:index',
    'Punctuator:+',
    'Identifier:in_x',
  ]);
  t.deepEqual(kinds('a := b : c'), [
    'Identifier:a',
    'Punctuator::=',
    'Identifier:b',
    'Punctuator::',
    'Identifier:c',
  ]);
  t.deepEqual(kinds('for'), ['Identifier:for'], '`for` is not a keyword');
  t.end();
});

test('0295 the five examples parse to their node types', t => {
  t.equal(top('{ (cos(t), sin(t)) : 0 <= t <= 2*pi }').type, 'SetBuilder');
  t.equal(top('{ (m, n) : m in 1..10..1, n in 1..10..1 }').type, 'SetBuilder');
  t.equal(top('{ exp(u + v*i) : -1 <= u <= 1, -pi <= v <= pi }').type, 'SetBuilder');
  t.equal(top('{ (0, 1), (1, 3), (2, 2) }').type, 'FiniteSet');
  t.equal(top('(a, sin(a))').type, 'Tuple');
  t.end();
});

test('1337 a brace is always a set (D53 §1); blocks and `return` were removed (D52 §5)', t => {
  const empty = top('{}');
  t.ok(empty.type === 'FiniteSet' && empty.elements.length === 0, '{} is the empty set');
  const spaced = top('{ }');
  t.ok(spaced.type === 'FiniteSet' && spaced.elements.length === 0, '{ } is the empty set');
  const one = top('{ e }');
  t.ok(one.type === 'FiniteSet' && one.elements.length === 1, '{ e } is a set of one');
  const point = top('{ (0, 1) }');
  t.ok(
    point.type === 'FiniteSet' && point.elements.length === 1 && point.elements[0].type === 'Tuple',
    '{ (0, 1) } is a set of one point'
  );
  t.equal(top('{ e, }').hash, one.hash, '{ e, } is { e }: the trailing comma means nothing');
  t.equal(top('{ a, b, }').hash, top('{ a, b }').hash, '{ a, b, } is { a, b }');
  t.equal(serialize(one), '{ e }', 'a set of one serializes without a comma');
  t.equal(serialize(empty), '{}', 'the empty set serializes as {}');
  t.equal(top('{ e : 0 <= t <= 1 }').type, 'SetBuilder', '{ e : … } as before');
  for (const src of ['{ s := 2; s * x }', '{ x := 1 }', '{ f(t) := t; f(1) }']) {
    t.equal(parseError(src).code, 'definition-inside', `${src}: blocks were removed`);
  }
  for (const src of ['{a; b}', '{a b}']) {
    t.ok(parseError(src), `${src} is a syntax error`);
  }
  for (const src of ['return 1', 'return x + 1']) {
    t.equal(parseError(src).code, 'return-keyword', `${src}: return was removed`);
  }
  t.end();
});

test('0295 trailing commas: `{ e, }` is a one-element set and `(e,)` a one-tuple', t => {
  const set = top('{ e, }');
  t.ok(set.type === 'FiniteSet' && set.elements.length === 1, '{ e, }');
  const tuple = top('(e,)');
  t.ok(tuple.type === 'Tuple' && tuple.elements.length === 1, '(e,)');
  t.equal(top('(e)').type, 'Identifier', '(e) stays a parenthesized expression');
  const set3 = top('{ 1, 2, 3, }');
  t.ok(set3.type === 'FiniteSet' && set3.elements.length === 3, '{ 1, 2, 3, }');
  t.end();
});

test('0295 `∈` and `in` parse to the same tree and hash; serialize writes `in`', t => {
  const a = p('{ t : t ∈ 0..1..0.5 }');
  const b = p('{ t : t in 0..1..0.5 }');
  t.equal(a.hash, b.hash);
  t.equal(serialize(a), '{ t : t in 0..1..0.5 }');
  t.end();
});

test('0295 hashes are structural and ordered', t => {
  t.notEqual(p('(1, 2)').hash, p('(2, 1)').hash, '(1, 2) and (2, 1) differ');
  t.notEqual(p('{ (1, 2), }').hash, p('(1, 2)').hash, 'a one-element set is not its element');
  t.notEqual(
    p('{ (u, v) : 0 <= u <= 1, 0 <= v <= 2 }').hash,
    p('{ (u, v) : 0 <= v <= 2, 0 <= u <= 1 }').hash,
    'bindings in another order differ'
  );
  t.notEqual(p('{ 1, 2 }').hash, p('(1, 2)').hash, 'a set is not a tuple');
  t.notEqual(p('{ t : 0 <= t <= 1 }').hash, p('{ t : t in 0..1..1 }').hash, 'a step matters');
  t.equal(p('( 1 ,  2 )').hash, p('(1, 2)').hash, 'whitespace does not');
  t.end();
});

test('0295 serialize round-trips the new forms', t => {
  for (const src of [
    '{ (cos(t), sin(t)) : 0 <= t <= 2 * pi }',
    '{ (m, n) : m in 1..10..1, n in 1..10..1 }',
    '{ exp(u + v * i) : -1 <= u <= 1, -pi <= v <= pi }',
    '{ (0, 1), (1, 3), (2, 2) }',
    '(a, sin(a))',
    '(1,)',
    '{ e }',
    '{}',
    '{ x = 1, y > 2 }',
    '{ (0, 1) }',
    '{ { t : 0 <= t <= 1 } }',
  ]) {
    t.equal(serialize(p(src)), src, src);
    t.equal(p(serialize(p(src))).hash, p(src).hash, `${src} hash`);
  }
  t.end();
});

test('0295 parse errors carry the offending range', t => {
  const at = (src: string, needle: string): [number, number] => {
    const i = src.indexOf(needle);
    return [i, i + needle.length];
  };

  const i = '{ (i, j) : i in 1..10..1, j in 1..10..1 }';
  const ie = parseError(i);
  t.equal(ie.code, 'i-taken', '`i` as a parameter names the imaginary unit (D53 §3)');
  t.deepEqual(ie.range, [11, 12], 'the range is the `i` binding');

  // `t in 5` parses (ticket 1342: any expression after `in`); that 5
  // is not a collection is the elaborator's type error.
  t.doesNotThrow(() => parse(tokenize('{ (1, 2) : t in 5 }')), '`in` takes an expression');

  const def = '{ a := 1 : t in 0..1 }';
  const de = parseError(def);
  t.equal(de.code, 'definition-inside');
  t.deepEqual(de.range, at(def, 'a := 1'));
  t.equal(parseError('{ f(x) := x, 1 }').code, 'definition-inside');

  const colon = '{ a, b : c }';
  const ce = parseError(colon);
  t.equal(ce.code, 'set-one-element');
  t.deepEqual(ce.range, at(colon, ':'));

  t.equal(parseError('{ t : 2 in 0..1 }').code, 'in-needs-name');
  t.equal(parseError('{ t : t 0..1 }').code, 'missing-in');
  t.equal(parseError('{ t : t in 0..1 ; }').code, 'misplaced-semicolon');
  t.equal(parseError('{ 1, 2 ; }').code, 'misplaced-semicolon');
  t.equal(parseError('(1, 2').code, 'unclosed-bracket');
  t.equal(parseError('in').code, 'misplaced-in', '`in` is not a name');
  t.end();
});

test('0295 source ranges cover the whole form', t => {
  const src = 'y := { (t, t) : 0 <= t <= 1 }';
  const ast = top(src);
  t.ok(ast.type === 'AssignmentExpression');
  if (ast.type !== 'AssignmentExpression') return t.end();
  const set = ast.right;
  t.deepEqual(set.range, [5, src.length]);
  if (set.type === 'SetBuilder') {
    t.deepEqual(set.element.range, [7, 13], 'the tuple spans its parentheses');
    t.deepEqual(set.bindings[0].range, [16, 27], 'a binding spans its clause');
    t.deepEqual(set.bindings[0].variable.range, [21, 22]);
  }
  t.end();
});

test('0295 free identifiers: a binding is bound in its element and its clauses', t => {
  const free = (src: string) => [...collectFreeIdentifiers(p(src))].sort();
  t.deepEqual(free('{ (r * cos(t), r * sin(t)) : 0 <= t <= T }'), ['T', 'r']);
  t.deepEqual(
    free('{ (u, v) : 0 <= u <= 1, 0 <= v <= u }'),
    [],
    'a domain sees the other bindings (D53 §3, ticket 1378)'
  );
  t.deepEqual(free('(a, b)'), ['a', 'b']);
  t.end();
});

test('0295 substitution respects a set’s parameters', t => {
  const set = p('{ (a, t) : 0 <= t <= a }');
  t.equal(serialize(substituteIdentifier(set, 'a', top('2'))), '{ (2, t) : 0 <= t <= 2 }');
  t.equal(
    serialize(substituteIdentifier(set, 't', top('9'))),
    '{ (a, t) : 0 <= t <= a }',
    'a bound name is not substituted'
  );
  // `a` -> `t` must not be captured by the binding `t`.
  t.equal(serialize(substituteIdentifier(set, 'a', top('t'))), '{ (t, t_1) : 0 <= t_1 <= t }');
  t.end();
});

test('0295 the facade: latex and simplify do not crash on the new forms', t => {
  const math = createMath();
  t.equal(
    math.latex('{ (t, 2*t) : 0 <= t <= 1 }'),
    '\\left\\{ \\left(t, 2 t\\right) : 0 \\le t \\le 1 \\right\\}'
  );
  t.ok(math.latex('{ (m, m) : m in 0..4..1 }').includes('\\ldots'), 'a stepped domain');
  t.ok(
    math
      .latex('[ a : j in L, a := 2*j, a > 2, a < 30 ]')
      .endsWith(': j \\in L, a \\coloneqq 2 j, 2 < a < 30 \\right]'),
    'definitions and conditions (ticket 2539)'
  );
  t.equal(
    math.latex('sum(j, j in L, j > 2)'),
    '\\sum_{j \\in L,\\, j > 2} j',
    'what a sum keeps, under it'
  );
  t.doesNotThrow(() => math.simplify(math.parse('(1 + 1, 2)')));
  t.end();
});

test('0295 analysis: the forms reach analysis (their meaning is ticket 0296)', t => {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const ctx = { registry };
  const cells = [
    { id: 'curve', source: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }' },
    { id: 'set', source: '{ (0, 1), (1, 3) }' },
    { id: 'point', source: '(1, 2)' },
    { id: 'one', source: '{ (0, 1) }' },
    { id: 'empty', source: '{}' },
    { id: 'ok', source: 'y = sin(x)' },
  ];
  const result = analyze({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = (id: string) =>
    result.diagnostics.filter(d => d.cellId === id && d.severity === 'error');
  for (const id of ['curve', 'set', 'point', 'one', 'empty']) {
    t.deepEqual(errors(id), [], `${id}: no error`);
  }
  t.deepEqual(errors('ok'), [], 'other cells are unaffected');
  t.end();
});

test("2732: a range is a list or set literal's only member, or none of them", t => {
  t.doesNotThrow(() => parse(tokenize('{1..3}')), 'a set of one range');
  t.doesNotThrow(() => parse(tokenize('[1..3..0.5]')), 'a list of one range');
  t.doesNotThrow(() => parse(tokenize('{[1..2], [5..6]}')), 'lists of ranges');
  t.doesNotThrow(() => parse(tokenize('(1..2, 3)')), 'a tuple is not a collection');
  const fixed = (src: string): string => {
    const e = parseError(src);
    t.equal(e.code, 'range-among-members', `${src}: range-among-members`);
    const edits = [...(e.fixes?.[0].edits ?? [])].sort((a, b) => b.range[0] - a.range[0]);
    return edits.reduce((s, x) => s.slice(0, x.range[0]) + x.text + s.slice(x.range[1]), src);
  };
  t.equal(fixed('{1..2, 5..6}'), 'set(join(1..2, 5..6))');
  t.equal(fixed('[0, 1, 1..3, 7]'), 'join([0, 1], 1..3, [7])');
  t.equal(fixed('x*y = {1..2, 5}'), 'x*y = set(join(1..2, [5]))');
  const e = parseError('{0, 1..3}');
  t.deepEqual(e.range, [4, 8], 'at the range');
  t.end();
});
