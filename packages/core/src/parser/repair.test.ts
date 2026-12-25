/**
 * Fixes that work (ticket 1452): every edit the parser offers leaves a
 * text that parses. The wording is pinned by the message cases
 * (`packages/docs/messages/parse.json`).
 */
import test from 'tape';
import { parseProgram } from '../analysis/parse.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { applyEdits } from './repair.js';

const registry = composeRegistry();

/** The code of the one problem of `source`, and what each fix makes of it. */
function offered(source: string): [string | undefined, ...string[]] {
  const { diagnostics } = parseProgram(
    { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
    registry
  );
  const [d, ...more] = diagnostics;
  if (more.length > 0) throw new Error(`${source}: more than one problem`);
  return [d?.code, ...(d?.fixes ?? []).map(f => applyEdits(source, f.edits ?? []))];
}

test('repair: edits are made from the last range to the first', t => {
  const edits = [
    { range: [0, 1] as [number, number], text: 'long' },
    { range: [2, 3] as [number, number], text: '' },
    { range: [3, 3] as [number, number], text: '!' },
  ];
  t.equal(applyEdits('abcd', edits), 'longb!d');
  t.end();
});

test('repair: one fix mends every place with the mistake', t => {
  t.deepEqual(offered('y = 2x + 3y'), ['missing-operator', 'y = 2 * x + 3 * y']);
  t.deepEqual(offered('y = cos x + sin x'), ['call-without-parentheses', 'y = cos(x) + sin(x)']);
  t.deepEqual(offered('y = 3 sin 2x'), ['missing-operator', 'y = 3 * sin(2 * x)']);
  t.end();
});

test('repair: a fix that leaves an error, or a guess about meaning, is not offered', t => {
  t.deepEqual(
    offered('y = sin x^2'),
    ['call-without-parentheses', 'y = sin(x^2)', 'y = sin(x)^2'],
    'two readings'
  );
  t.deepEqual(offered('y = x ~ 2'), ['unknown-character'], 'nothing is known of ~');
  t.deepEqual(offered('y = 1, 5'), ['loose-comma'], 'y is not a list');
  t.deepEqual(offered('{ (t, t : t in 1..2 }'), ['misplaced-colon']);
  t.end();
});

test('repair: two readings are two fixes', t => {
  t.deepEqual(offered('[a b]'), ['missing-operator', '[a * b]', '[a, b]']);
  t.deepEqual(offered('[1 2 3]'), ['missing-operator', '[1, 2, 3]']);
  t.deepEqual(offered('P := 1, 2'), ['loose-comma', 'P := (1, 2)', 'P := [1, 2]']);
  t.end();
});

test('repair: a set written without its braces is offered them (ticket 2760)', t => {
  const cases: [string, ...string[]][] = [
    ['y = sin(k*x) : k in 1..10', '{ y = sin(k*x) : k in 1..10 }'],
    ['k : k in 1..3', '{ k : k in 1..3 }'],
    ['a := k^2 : k in 1..3', 'a := { k^2 : k in 1..3 }'],
    ['f(x) := k*x : k in 1..3', 'f(x) := { k*x : k in 1..3 }'],
    ['(u, v) : (u, v) in P', '{ (u, v) : (u, v) in P }'],
    ['(cos(t), sin(t)) : 0 <= t <= 1', '{ (cos(t), sin(t)) : 0 <= t <= 1 }'],
    // In braces it would draw nothing.
    ['y = x^2 : 0 <= x <= 1'],
    ['y = x : 2'],
  ];
  for (const [source, ...fixed] of cases) {
    t.deepEqual(offered(source), ['misplaced-colon', ...fixed], source);
  }
  t.end();
});

test('repair: a `!` after a value is said, never a bug in Versiera', t => {
  for (const source of ['n!', 'n! + 1', '(n!)', 'y = 5!']) {
    t.deepEqual(offered(source), ['misplaced-not'], source);
  }
  t.end();
});
