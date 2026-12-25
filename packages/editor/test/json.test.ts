import test from 'tape';
import { readFileSync } from 'node:fs';
import { insertTab, lineColumn, parseDefinition } from '../src/main.js';

test('editor-json: valid JSON yields a definition', t => {
  const r = parseDefinition('{\n  "cells": [{ "id": "a", "value": "y = x" }]\n}');
  t.ok('definition' in r, 'definition returned');
  t.notOk('error' in r, 'no error');
  if ('definition' in r) t.deepEqual(r.definition, { cells: [{ id: 'a', value: 'y = x' }] });
  t.end();
});

test('editor-json: invalid JSON yields line and column, no definition', t => {
  const cases: [string, number, number][] = [
    ['{\n  "a": 1,\n}', 3, 1], // trailing comma
    ['{\n  "a": 1\n  "b": 2\n}', 3, 3], // missing comma
    ['{ a: 1 }', 1, 3], // unquoted key
    ['[1, 2', 1, 6], // unterminated
    ['', 1, 1], // empty
    ['{}\nx', 2, 1], // trailing garbage
    ['{ "s": "\\q" }', 1, 10], // bad escape
  ];
  for (const [text, line, column] of cases) {
    const r = parseDefinition(text);
    t.notOk('definition' in r, `${JSON.stringify(text)}: no definition`);
    if ('error' in r) {
      t.deepEqual(
        [r.error.line, r.error.column],
        [line, column],
        `${JSON.stringify(text)}: ${r.error.message}`
      );
      t.ok(r.error.message.length > 0, 'has a message');
    } else {
      t.fail('expected an error');
    }
  }
  t.end();
});

test('editor-json: lineColumn is 1-based', t => {
  t.deepEqual(lineColumn('ab\ncd', 0), { line: 1, column: 1 });
  t.deepEqual(lineColumn('ab\ncd', 4), { line: 2, column: 2 });
  t.end();
});

test('editor-json: Tab inserts spaces over the selection', t => {
  t.deepEqual(insertTab('ab', 1, 1), { text: 'a  b', caret: 3 });
  t.deepEqual(insertTab('abcd', 1, 3, 4), { text: 'a    d', caret: 5 });
  t.end();
});

test('editor-json: no @versiera imports', t => {
  const src = readFileSync(new URL('../src/json.ts', import.meta.url), 'utf8');
  t.notOk(
    /from\s+['"]@versiera|import\(\s*['"]@versiera/.test(src),
    'module does not import @versiera'
  );
  t.notOk(/from\s+['"]\.\/(?!code\.js)/.test(src), 'module imports no sibling but code.js');
  t.end();
});
