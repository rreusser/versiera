/**
 * End-of-input recovery (ticket 0545): text incomplete only at its end is
 * read completed, with a warning at the insertion.
 */
import test from 'tape';
import { parseRecovering } from './recover.js';
import { parse } from './parse.js';
import { tokenize } from './tokenize.js';
import { serialize } from './serialize.js';
import { ParserError, TokenizerError } from './error.js';
import fixtures from '../fixtures/fixtures.js';
import { createMath } from '../api/math.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze } from '../analysis/analyze.js';

/** source → the text it is read as (null: stays the strict error). */
const TABLE: [string, string | null][] = [
  // A trailing operator takes its identity element.
  ['1 + ', '1 + 0'],
  ['1 - ', '1 - 0'],
  ['1 * ', '1 * 1'],
  ['1 / ', '1 / 1'],
  ['x^', 'x^1'],
  ['x **', 'x ** 1'],
  ['x > 0 &&', 'x > 0 && true'],
  ['x > 0 ||', 'x > 0 || false'],
  ['1 - -', '1 - -0'],
  ['y = sin(x) + ', 'y = sin(x) + 0'],
  // Open brackets and bars close, innermost first; an empty group takes
  // the identity of the operator before it.
  ['a * (', 'a * (1)'],
  ['a * (b + ', 'a * (b + 0)'],
  ['sin(x', 'sin(x)'],
  ['(1, 2', '(1, 2)'],
  ['[1, 2', '[1, 2]'],
  ['y = |x', 'y = |x|'],
  ['y = sin(x) + |', 'y = sin(x) + |0|'],
  ['|x - |y', '|x - |y||'],
  ['2 * (3 + |x', '2 * (3 + |x|)'],
  ['{ (t, t) : 0 <= t <= 1', '{ (t, t) : 0 <= t <= 1}'],
  // Trailing whitespace is not part of what is read.
  ['1 +   ', '1 + 0'],
  ['y = 1 + ', 'y = 1 + 0'],
  // No identity, nothing to complete: the strict error stands.
  ['y := ', null],
  ['y < ', null],
  ['(y = ', null],
  ['y = -', null],
  ['-', null],
  ['1 %', null],
  ['x ..', null],
  ['!', null],
  ['sin(', null],
  ['f(x, ', null],
  ['(1, ', null],
  ['(((', null],
  // A gap that is not at the end is never filled.
  ['1 + * 2', null],
  ['(1 + ) * 2', null],
];

test('recover: the table', t => {
  for (const [source, completed] of TABLE) {
    if (completed === null) {
      t.throws(
        () => parseRecovering(source),
        ParserError,
        `${JSON.stringify(source)} stays an error`
      );
      continue;
    }
    const { ast, recovery } = parseRecovering(source);
    if (!ast) {
      t.fail(`${JSON.stringify(source)} has an AST`);
      continue;
    }
    t.equal(recovery?.completed, completed, `${JSON.stringify(source)} reads as \`${completed}\``);
    const end = source.trimEnd().length;
    t.deepEqual(recovery?.range, [end, end], `${JSON.stringify(source)}: range at the insertion`);
    t.equal(
      serialize(ast),
      serialize(parse(tokenize(completed))),
      `${JSON.stringify(source)}: the same tree as the completed text`
    );
  }
  t.end();
});

test('recover: complete input is unchanged (every fixture)', t => {
  for (const f of fixtures) {
    if (f.skip) continue;
    const { ast, recovery } = parseRecovering(f.input);
    t.equal(recovery, undefined, `${f.filename}: no recovery`);
    t.equal(ast?.hash, parse(tokenize(f.input)).hash, `${f.filename}: same tree`);
  }
  t.end();
});

test('recover: an equation with nothing after `=` draws nothing, with a warning', t => {
  // Owner, 2026-12-12: "I think `y =` should probably draw nothing".
  for (const source of ['y = ', 'x =', 'f(x) = ']) {
    const { ast, recovery } = parseRecovering(source);
    const end = source.trimEnd().length;
    t.equal(ast, null, `${JSON.stringify(source)}: no AST`);
    t.equal(recovery?.emptySide, true, `${JSON.stringify(source)}: emptySide`);
    t.deepEqual(recovery?.range, [end, end], `${JSON.stringify(source)}: range at the end`);
  }
  t.throws(() => createMath().parse('y = ', { recover: true }), ParserError, 'no AST for the API');
  t.end();
});

test('recover: a token cut off at the end is read whole (ticket 0551)', t => {
  /** source → [read as, warning range]. */
  const table: [string, string, [number, number]][] = [
    ['y = 1.', 'y = 1', [5, 6]],
    ['1.', '1', [1, 2]],
    ['y = 1.  ', 'y = 1', [5, 6]],
    ['2 * 3.', '2 * 3', [5, 6]],
    ['y = 2 * (1.', 'y = 2 * (1)', [10, 11]],
    ['y = "ab', 'y = "ab"', [7, 7]],
    ["text('ω = ", "text('ω = ')", [10, 10]],
    ["text('a', (0, 0)) + 'b", "text('a', (0, 0)) + 'b'", [22, 22]],
    ["'a\\", "'a\\\\'", [3, 3]],
    ["'a\\\\", "'a\\\\'", [4, 4]],
  ];
  for (const [source, completed, range] of table) {
    let result: ReturnType<typeof parseRecovering> | undefined;
    try {
      result = parseRecovering(source);
    } catch (e) {
      t.fail(`${JSON.stringify(source)}: ${(e as Error).message}`);
      continue;
    }
    t.equal(
      result.recovery?.completed,
      completed,
      `${JSON.stringify(source)} reads as ${completed}`
    );
    t.deepEqual(result.recovery?.range, range, `${JSON.stringify(source)}: range`);
    t.equal(
      result.ast && serialize(result.ast),
      serialize(parse(tokenize(completed))),
      `${JSON.stringify(source)}: the same tree as the completed text`
    );
  }
  // Not at the end, or not after a number: the tokenizer's error stands.
  for (const source of ['y = 1 . 2', 'y = 1. + 2', 'y = .', '.', 'y = 1 .', 'a.b', '1 # 2']) {
    t.throws(() => parseRecovering(source), TokenizerError, `${source} stays an error`);
  }
  t.end();
});

test('recover: math.parse is strict unless asked', t => {
  const math = createMath();
  t.throws(() => math.parse('1 + '), ParserError, 'strict by default');
  t.equal(serialize(math.parse('1 + ', { recover: true })), '1 + 0', 'recover: true');
  t.equal(serialize(math.parse('a * (', { recover: true })), 'a * 1');
  t.end();
});

test('recover: a cell reads completed, with a parse warning', t => {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const result = analyze(
    {
      cells: [
        { id: 'c', source: 'y = sin(x) + ' },
        { id: 'bad', source: 'y = ' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    { registry }
  );
  const warning = result.diagnostics.find(d => d.cellId === 'c');
  t.deepEqual(
    warning && {
      severity: warning.severity,
      phase: warning.phase,
      code: warning.code,
      range: warning.range,
      fixes: warning.fixes?.map(f => f.edits),
    },
    {
      severity: 'warning',
      phase: 'parse',
      code: 'incomplete-input',
      range: [12, 12],
      fixes: undefined,
    }
  );
  t.equal(result.value.drawings.get('c')?.drawable.kind, 'explicit-curve', 'the curve still draws');
  const bad = result.diagnostics.filter(d => d.cellId === 'bad' && d.severity !== 'info');
  t.deepEqual(
    bad.map(d => [d.severity, d.phase, d.code, d.range]),
    [['warning', 'parse', 'incomplete-input', [3, 3]]],
    '`y = ` is a warning, not an error'
  );
  t.equal(
    result.value.drawings.get('bad')?.drawable.reason,
    'not drawn: nothing after `=` yet',
    '`y = ` draws nothing, and says why'
  );
  t.end();
});
