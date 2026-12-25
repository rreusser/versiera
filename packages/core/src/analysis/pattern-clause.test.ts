/** A pattern before `in` (D53 §3, ticket 1910): `(u, v) in P` is `e in P, (u, v) := e`. */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { toLatex } from '../compiler/latex.js';
import { parse } from '../parser/parse.js';
import { serialize } from '../parser/serialize.js';
import { tokenize } from '../parser/tokenize.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from '../compiler/program.js';

const registry = composeRegistry([]);
const P = 'P := [(1, 2), (4, 5)]';

/** The last cell of a program: its errors, its infos, what it says it draws, and its points. */
function last(...sources: string[]) {
  const cells = sources.map((source, k) => ({
    id: `c${k}`,
    source: source.replace(/~$/, ''),
    ...(source.endsWith('~') ? { slider: { min: 0, max: 9 } } : {}),
  }));
  const id = `c${cells.length - 1}`;
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
  const own = r.diagnostics.filter(d => d.cellId === id);
  const infos = own.filter(d => d.severity === 'info');
  return {
    errors: own.filter(d => d.severity === 'error'),
    hides: infos.filter(d => d.phase === 'resolve').map(d => d.message),
    says: infos.filter(d => d.phase === 'plan').map(d => d.message),
    points: () => {
      const ev = createEvaluator(r.value, { registry });
      const stage = r.value.plan.cells[id].stages.at(-1)!;
      const set = ev.run(ev.all(), { ranges: {} }).sets[stage];
      return set ? Array.from(set.xs, (x, k) => [x, set.ys[k]]) : [];
    },
  };
}

test('1910: a pattern before `in` names the components of each member', t => {
  t.deepEqual(last(P, '[ (u + v, 0) : (u, v) in P ]').points(), [[3, 0], [9, 0]], 'a list'); // prettier-ignore
  t.deepEqual(last(P, '[ (v, u) : (u, v) in P ]').points(), [[2, 1], [5, 4]], 'swapped'); // prettier-ignore
  t.deepEqual(last(P, '(sum(u * v, (u, v) in P), prod(u, (u, v) ∈ P))').errors, [], 'sum, prod');
  t.deepEqual(last(P, '{ (sum(u * v, (u, v) in P), k) : k in 1..1 }').points(), [[22, 1]], 'sum');
  t.deepEqual(
    last('[ (a + n, b) : (a, b, n) in [(1, 2, 3), (4, 5, 6)] ]').points(),
    [[4, 2], [10, 5]], // prettier-ignore
    'three names'
  );
  t.deepEqual(
    last('n := 3~', '{ (v, u) : (u, v) in [ (k, k^2) : k in 1..n ] }').points(),
    [[1, 1], [4, 2], [9, 3]], // prettier-ignore
    'a list whose length follows a slider'
  );
  t.deepEqual(last(P, '{ (x, y) : (x, y) in P }').points(), [[1, 2], [4, 5]], 'axis names'); // prettier-ignore
  t.deepEqual(
    last(P, '{ (u, v) : (u, v) in P, 2 <= u <= 6 }').points(),
    [[4, 5]],
    'a chained comparison on a name of the pattern is a condition'
  );
  t.deepEqual(
    last('{ (u, 0) : k in 1..3, u := k / 2, 1 <= u <= 2 }').points(),
    [[1, 0], [1.5, 0]], // prettier-ignore
    'and so is one on a name a clause defines'
  );
  t.end();
});

test('1910: the pattern is the long form', t => {
  const pairs: [string, string][] = [
    ['{ (v, u) : (u, v) in P }', '{ (v, u) : m in P, (u, v) := m }'],
    ['{ (u + k, v) : (u, v) in P, k in 0..2 }', '{ (u + k, v) : m in P, (u, v) := m, k in 0..2 }'],
    ['{ (u, v) : (u, v) in Q }', '{ (u, v) : m in Q, (u, v) := m }'],
    ['{ (u, 0) : (u, v) in {} }', '{ (u, 0) : m in {}, (u, v) := m }'],
    ['[ u * v : (u, v) in P, u > 1 ]', '[ u * v : m in P, (u, v) := m, u > 1 ]'],
    ['s := sum(u, (u, v) in P)', 's := sum(u, m in P, (u, v) := m)'],
    ['{ circle((u, v), 1) : (u, v) in P }', '{ circle((u, v), 1) : m in P, (u, v) := m }'],
    [
      '{ (u + t, v) : (u, v) in P, 0 <= t <= 1 }',
      '{ (u + t, v) : m in P, (u, v) := m, 0 <= t <= 1 }',
    ],
    ['{ y = u * x + v : (u, v) in P }', '{ y = u * x + v : m in P, (u, v) := m }'],
    ['{ (u, j) : (u, v) in P, j in 0..u }', '{ (u, j) : m in P, (u, v) := m, j in 0..u }'],
  ];
  // What went wrong, without the clause it quotes.
  const kinds = (errors: readonly { phase: string; code?: string }[]) =>
    errors.map(e => [e.phase, e.code]);
  for (const [short, long] of pairs) {
    const [a, b] = [short, long].map(s => last(P, 'Q := {(1, 2), (3, 4)}', s));
    t.deepEqual(
      a.says,
      b.says.map(m =>
        m.replace(long, short).replace('per m =', 'per (u, v) =').replace(/of m$/, 'of (u, v)')
      ),
      short
    );
    t.deepEqual(kinds(a.errors), kinds(b.errors));
    if (/^. \([uv]/.test(short) && !/ t | j /.test(short)) t.deepEqual(a.points(), b.points());
  }
  t.end();
});

test('1910: what is wrong with a pattern is said about the clause as written', t => {
  const is = (source: string, clause: string) => {
    const [e, ...more] = last(P, source).errors;
    const at = source.indexOf(clause);
    t.deepEqual(
      [e?.phase, e?.code, e?.range, more.length],
      ['type', 'names-mismatch', [at, at + clause.length], 0],
      source
    );
  };
  is('{ u : (u, v) in 1..3 }', '(u, v) in 1..3');
  is('{ (1, 0) : (u, v) in 1..3 }', '(u, v) in 1..3');
  is('s := sum(u, (u, v) in 1..3)', '(u, v) in 1..3');
  is('{ u : (u, v) in [(1, 2, 3)] }', '(u, v) in [(1, 2, 3)]');
  // What the parser says is pinned by its code (`packages/docs/messages/parse.json`).
  const unread = (source: string, clause: string, code: string) => {
    const [e, ...more] = last(P, source).errors;
    const at = source.indexOf(clause);
    t.deepEqual([e?.code, e?.range, more.length], [code, [at, at + clause.length], 0], source);
  };
  const left = 'in-needs-name';
  unread('{ 1 : (u + 1, v) in P }', '(u + 1, v)', left);
  unread('{ 1 : (1, 2) in P }', '(1, 2)', left);
  unread('{ 1 : 2 in 0..1 }', '2', left);
  unread('s := sum(1, (1, 2) in P)', '(1, 2)', left);
  unread('{ 1 : ((a, 1), n) in P }', '((a, 1), n)', left);
  unread('{ 1 : (i, v) in P }', 'i', 'i-taken');
  t.deepEqual(
    last(P, '{ u : (u, u) in P }').errors.map(e => e.code),
    ['name-twice']
  );
  t.end();
});

test('1910: the names hide a definition as a bound name does; the member has no name', t => {
  const r = last(P, 'u := 3', '{ (u, v) : (u, v) in P }');
  t.deepEqual(r.hides, ['inside this set `u` is its own variable, not the definition `u`']);
  t.deepEqual(r.points(), [[1, 2], [4, 5]], 'bound, not compared with the definition'); // prettier-ignore
  t.deepEqual(last(P, 'u := 3', 's := sum(u, (u, v) in P)').hides, [
    'inside this sum `u` is its own variable, not the definition `u`',
  ]);
  // An editable `(a, b) := (1, 2)` has a hidden tuple of the same text.
  t.deepEqual(last(P, '(a, b) := (1, 2)~', '{ (c, b) : (c, b) in P }').hides.length, 1);
  t.notOk(last(P, '(a, b) := (1, 2)~', '{ (a, b) : (a, b) in P }').hides.some(m => /^\(/.test(m)));
  t.end();
});

test('1910: a pattern prints as written', t => {
  for (const s of [
    '[ u + v : (u, v) in P, u > 1 ]',
    '{ (u, v) : (u, v) in P, w := u }',
    'sum(u * v, (u, v) in P)',
    '{ u : (u,) in P }',
  ]) {
    t.equal(serialize(parse(tokenize(s))), s);
  }
  const tex = (s: string) => toLatex(parse(tokenize(s)));
  t.match(tex('{ u : (u, v) in P }'), / : \\left\(u, v\\right\) \\in P \\right/);
  t.match(tex('sum(u, (u, v) in P)'), /^\\sum_\{\\left\(u, v\\right\) \\in P\} u$/);
  t.end();
});

/** Patterns nest as tuples do (D52 §3, ticket 1911). */
const L = 'L := [((1, 2), 3), ((4, 5), 6)]';
const S = 's := ((0, 0), (1, 1))';

test('1911: a name of a nested pattern is its right side indexed along its path', t => {
  t.deepEqual(last(L, '[ (a + n, b) : ((a, b), n) in L ]').points(), [[4, 2], [10, 5]]); // prettier-ignore
  t.deepEqual(last(L, '{ (sum(a + n, ((a, b), n) in L), k) : k in 1..1 }').points(), [[14, 1]]);
  t.deepEqual(last(S, '((a, b), (c, d)) := s', '[(a + c, b + 2 * d)]').points(), [[1, 2]]);
  t.deepEqual(last(S, '((a, b), q) := s', '[q + (a, b)]').points(), [[1, 1]], 'mixed depths');
  t.deepEqual(
    last(
      'M := [((0, 0), (1, 1)), ((1, 0), (3, 1))]',
      '[ (c - a, d) : m in M, ((a, b), (c, d)) := m ]'
    ).points(),
    [[1, 1], [2, 1]], // prettier-ignore
    'as a clause'
  );
  const pairs: [string[], string[]][] = [
    [
      [S, '((a, b), (c, d)) := s', 'd'],
      [S, 'd := s[1][1]', 'd'],
    ],
    [
      [L, '[ a + n : ((a, b), n) in L ]'],
      [L, '[ m[0][0] + m[1] : m in L ]'],
    ],
    [
      [S, '((a, b), q) := s', 'q'],
      [S, 'q := s[1]', 'q'],
    ],
  ];
  for (const [named, indexed] of pairs) {
    const [a, b] = [last(...named), last(...indexed)];
    t.deepEqual([a.errors, a.says], [[], b.says], named.at(-1));
    t.deepEqual(a.points(), b.points());
  }
  const [nested, whole] = ['((a, b), r)', '(p, r)'].map(pattern =>
    last(L, `{ circle(${pattern === '(p, r)' ? 'p' : '(a, b)'}, r) : ${pattern} in L }`)
  );
  t.deepEqual(
    nested.says,
    whole.says.map(m => m.replace('(p, r)', '((a, b), r)')),
    'the same circles'
  );
  t.end();
});

test('1911: a level that does not fit is named, at its own place', t => {
  /** `at` is where the error is; with `|`, the text before it ends there. */
  const is = (source: string, at: string) => {
    const [e, ...more] = last(P, L, source).errors;
    const [before, level] = at.includes('|') ? at.split('|') : ['', at];
    const from = source.indexOf(before + level) + before.length;
    t.deepEqual(
      [e?.phase, e?.code, e?.range, more.length],
      ['type', 'names-mismatch', [from, from + level.length], 0],
      source
    );
  };
  is('((a, b), n) := (1, 2, 3)', '(a, b)');
  is('((a, b, c), n) := ((1, 2), 3)', '(a, b, c)');
  is('(a, b) := [1, 2]', '(a, b)');
  is('(a, b) := 5', '5');
  is('(a, b) := {1, 2}', '{1, 2}'); // prettier-ignore
  is('((a, b), n) := (1, 2)', '(a, b)');
  is('(m, (n, (a, b))) := (1, (2, 3))', '(a, b)');
  is('{ (a, b) : ((a, b), n) in [(1, 2, 3)] }', '(|(a, b)');
  is('{ (a, n) : m in L, ((a, b, c), n) := m }', '(a, b, c)');
  // A clause's list was read whole under each name.
  is('{ a : m in [[1, 2]], (a, b) := m }', ':= |m'); // prettier-ignore
  t.deepEqual(
    last(L, '{ a : ((a, b), a) in L }').errors.map(e => e.code),
    ['name-twice']
  );
  t.end();
});

test('1911: a function that reads a nested pattern is checked where it is called', t => {
  const F = 'F(((a, b), n)) := a + b + n';
  t.deepEqual(last(F, 'G(p) := F((p, 1))', 'G((1, 2))').errors, []);
  t.deepEqual(last('g(q) := sum(a + n, ((a, b), n) in [(q, 1)])', 'g((1, 2))').errors, []);
  const says = (call: string) => last(F, call).errors.map(e => e.code);
  t.deepEqual(says('F(((1, 2, 3), 4))'), ['names-mismatch']);
  t.deepEqual(says('F((1, 2))'), ['names-mismatch']);
  t.end();
});

test('1911: a nested pattern prints as written, and its nesting is its identity', t => {
  for (const s of [
    '((a, b), (c, d)) := s',
    '((a,), b) := s',
    '[ c - a : m in L, ((a, b), (c, d)) := m ]',
    '[ a + n : ((a, b), n) in L ]',
    'sum(a, ((a, b), n) in L)',
  ]) {
    t.equal(serialize(parse(tokenize(s))), s);
  }
  const tex = (s: string) => toLatex(parse(tokenize(s)));
  const nested = String.raw`\left(\left(\alpha, b\right), n_{1}\right)`;
  t.ok(tex('{ b : ((alpha, b), n1) in L }').includes(`${nested} \\in L`), 'before in');
  t.ok(tex('((alpha, b), n1) := s').startsWith(`${nested} \\coloneqq`), 'before :=');
  const hash = (s: string) => parse(tokenize(s)).hash;
  t.notEqual(hash('((a, b), c) := s'), hash('(a, (b, c)) := s'));
  t.notEqual(hash('((a, b), c) := s'), hash('(a, b, c) := s'));
  t.end();
});
