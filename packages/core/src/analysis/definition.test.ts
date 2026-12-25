/**
 * `readDefinition` (ticket 0057): what a cell's text defines, read in
 * math so the viewer never parses. And the extended hint on an undefined
 * name (ticket 0080) in the new pipeline's resolve phase.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { readDefinition } from './definition.js';
import { checkboxCellId, checkboxName, parseProgram } from './parse.js';
import { analyze } from './analyze.js';

test('readDefinition: the shapes a cell can have', t => {
  t.deepEqual(readDefinition('k := 3'), {
    kind: 'value',
    name: 'k',
    body: [5, 6],
    canEdit: true,
    literal: { value: 3, range: [5, 6] },
  });
  t.deepEqual(readDefinition('k := -2.5'), {
    kind: 'value',
    name: 'k',
    body: [5, 9],
    canEdit: true,
    literal: { value: -2.5, range: [5, 9] },
  });
  t.deepEqual(
    readDefinition('k := 2 * pi'),
    { kind: 'value', name: 'k', body: [5, 11] },
    'computed'
  );
  t.deepEqual(
    readDefinition('k := 2i'),
    { kind: 'value', name: 'k', body: [5, 7], canEdit: true },
    'complex'
  );
  t.deepEqual(
    readDefinition('P  :=  (1, 2)'),
    { kind: 'value', name: 'P', body: [7, 13], canEdit: true },
    'ticket 2376: the right-hand side, where snapshot() writes an editable value'
  );
  t.deepEqual(readDefinition('f(t) := t^2'), { kind: 'function', name: 'f' });
  t.deepEqual(
    readDefinition('(a, b) := (1, 2)'),
    {
      kind: 'destructure',
      pattern: '(a, b)',
      names: ['a', 'b'],
      paths: [[0], [1]],
      body: [10, 16],
      canEdit: true,
    },
    'ticket 2376: a destructure, its names and its right-hand side'
  );
  t.deepEqual(readDefinition('y = sin(x)'), { kind: 'other' });
  t.deepEqual(readDefinition('sin(x)'), { kind: 'other' });
  t.deepEqual(readDefinition('y = sin('), { kind: 'unparsed' });
  t.end();
});

test('resolve: an undefined extended name says how to load the extended library (ticket 0080)', t => {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const run = (source: string) =>
    analyze(
      { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
      { registry }
    ).diagnostics.filter(d => d.severity === 'error');
  const [d] = run('y = besselj0(x)');
  t.equal(d?.code, 'library-not-loaded');
  t.ok(d?.message.includes('createExtendedLibrary()'), 'and how to pass it');
  const [typo] = run('y = nosuchfn(x)');
  t.notOk(typo?.message.includes('mathlib-extended'), 'a name in no library gets no hint');
  t.end();
});

test('2261: a checkbox cell is a hidden 0..1 slider and a condition on it', t => {
  t.deepEqual(
    readDefinition('on := true'),
    {
      kind: 'value',
      name: 'on',
      body: [6, 10],
      canEdit: true,
      boolean: { value: true, range: [6, 10] },
    },
    'readDefinition reads the boolean literal'
  );
  const parsed = parseProgram({
    cells: [
      { id: 'on', source: 'on := true', checkbox: true },
      { id: 'n', source: 'n := 3', checkbox: true },
      { id: 'e', source: 'x + 1', checkbox: true },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  });
  t.deepEqual(
    parsed.value.cells.map(c => [
      c.id,
      c.form?.kind === 'definition' ? c.form.name : null,
      c.slider,
    ]),
    [
      [checkboxCellId('on'), checkboxName('on'), { min: 0, max: 1, step: 1 }],
      ['on', 'on', undefined],
      ['n', 'n', undefined],
      ['e', null, undefined],
    ],
    'the hidden slider comes first; a cell that is not a boolean definition is read as written'
  );
  t.deepEqual(
    parsed.diagnostics.map(d => [d.cellId, d.code]),
    [
      ['n', 'checkbox-value'],
      ['e', 'checkbox-value'],
    ],
    'and is an error'
  );
  t.end();
});

test('2861: canEdit is set for a written-out value, and not for a computed one', t => {
  const can = (source: string) => 'canEdit' in readDefinition(source);
  for (const source of ['k := 2', 'P := (1, 2)', 'L := [(0, 0), (1, 2)]', 'on := false'])
    t.ok(can(source), source);
  for (const source of ['k := a + 1', 'P := (a, 2)', 'f(x) := 2', 'y = 2'])
    t.notOk(can(source), source);
  t.end();
});
