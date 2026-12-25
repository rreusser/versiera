/**
 * Tests for the declarative PlotSpec schema. Focuses on:
 *   - Cells: required unique string ids, no string shorthand (D26).
 *   - Display cascade structure (plot-level + per-cell coexist).
 *   - Path-aware error messages.
 *   - Strict-keys rejection at the spec top level.
 *
 * Run with: npx tsx test/declarative-spec.test.ts | tap-spec
 */

import test from 'tape';
import {
  parsePlotSpec,
  parsePlotSpecParts,
  isShaderCell,
  isTextCell,
} from '../src/declarative/spec.js';
import { SchemaError } from '../src/declarative/schema.js';

test('cell: { id, value } parses to the same shape', t => {
  const spec = parsePlotSpec({
    cells: [
      { id: 'curve', value: 'y = sin(x)' },
      { id: 'a', value: 'a := 5' },
    ],
  });
  t.deepEqual(spec.cells, [
    { id: 'curve', value: 'y = sin(x)' },
    { id: 'a', value: 'a := 5' },
  ]);
  t.end();
});

/** The SchemaError `fn` throws; fails the test when it does not throw one. */
function schemaError(t: test.Test, fn: () => unknown): SchemaError | null {
  try {
    fn();
  } catch (e) {
    t.ok(e instanceof SchemaError, `throws SchemaError: ${(e as Error).message}`);
    return e instanceof SchemaError ? e : null;
  }
  t.fail('should have thrown');
  return null;
}

test('cell id: a cell without id is accepted, with no id (ticket 0419)', t => {
  const spec = parsePlotSpec({ cells: [{ id: 'a', value: 'a := 1' }, { value: 'y = a * x' }] });
  t.deepEqual(spec.cells, [{ id: 'a', value: 'a := 1' }, { value: 'y = a * x' }]);
  t.end();
});

test('cell id: a non-string id is a SchemaError at cells.N.id', t => {
  const e = schemaError(t, () => parsePlotSpec({ cells: [{ id: 3, value: 'y = x' }] }));
  t.deepEqual(e?.path, ['cells', 0, 'id']);
  t.end();
});

test('cell id: a bare string cell is a SchemaError at cells.N', t => {
  const e = schemaError(t, () => parsePlotSpec({ cells: ['y = sin(x)'] }));
  t.deepEqual(e?.path, ['cells', 0], 'path points at the string cell');
  t.match(e?.message ?? '', /expected object, got string/);
  t.end();
});

test('cell id: duplicate ids are a SchemaError at the second use', t => {
  const e = schemaError(t, () =>
    parsePlotSpec({
      cells: [
        { id: 'a', value: 'a := 1' },
        { id: 'y', value: 'y = a * x' },
        { id: 'a', value: 'a := 2' },
      ],
    })
  );
  t.deepEqual(e?.path, ['cells', 2, 'id'], 'path points at the duplicate');
  t.match(e?.message ?? '', /duplicate cell id "a" \(also used by cell 0\)/);
  t.end();
});

test('text cell: { id, text } is a note and keeps its shape (D27, ticket 0039)', t => {
  const spec = parsePlotSpec({
    cells: [
      { id: 'note', text: 'A damped wave.' },
      { id: 'wave', value: 'y = sin(x)' },
    ],
  });
  t.deepEqual(spec.cells, [
    { id: 'note', text: 'A damped wave.' },
    { id: 'wave', value: 'y = sin(x)' },
  ]);
  t.deepEqual(
    spec.cells?.map(isTextCell),
    [true, false],
    'isTextCell tells a note from an expression cell'
  );
  t.end();
});

test('text cell: both value and text, or neither, is a SchemaError at cells.N', t => {
  const both = schemaError(t, () =>
    parsePlotSpec({ cells: [{ id: 'c', value: 'y = x', text: 'a line' }] })
  );
  t.deepEqual(both?.path, ['cells', 0], 'both: path points at the cell');
  t.match(both?.message ?? '', /exactly one of .*; this one has `value` and `text`/);
  const neither = schemaError(t, () => parsePlotSpec({ cells: [{ id: 'c' }] }));
  t.deepEqual(neither?.path, ['cells', 0], 'neither: path points at the cell');
  t.match(neither?.message ?? '', /exactly one of `value` .*, `text` .* or `shader`/);
  const notString = schemaError(t, () => parsePlotSpec({ cells: [{ id: 'c', text: 3 }] }));
  t.deepEqual(notString?.path, ['cells', 0, 'text'], 'a non-string text is an error at text');
  t.end();
});

test('shader cell (D31, ticket 0067): { id, shader, display? } parses', t => {
  const spec = parsePlotSpec({
    cells: [
      {
        id: 'bands',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
        display: { 'shader-opacity': 0.5 },
      },
      { id: 'wave', value: 'y = sin(x)' },
    ],
  });
  t.deepEqual(spec.cells, [
    {
      id: 'bands',
      shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
      display: { 'shader-opacity': 0.5 },
    },
    { id: 'wave', value: 'y = sin(x)' },
  ]);
  t.deepEqual(spec.cells?.map(isShaderCell), [true, false], 'isShaderCell tells them apart');
  t.deepEqual(spec.cells?.map(isTextCell), [false, false], 'neither is a note');
  t.end();
});

test('shader cell: shape errors are schema errors', t => {
  for (const [other, extra] of [
    ['value', { value: 'y = x' }],
    ['text', { text: 'a note' }],
  ] as const) {
    const e = schemaError(t, () =>
      parsePlotSpec({
        cells: [
          {
            id: 's',
            shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
            ...extra,
          },
        ],
      })
    );
    t.deepEqual(e?.path, ['cells', 0], `shader with ${other}: at the cell`);
    t.match(e?.message ?? '', new RegExp(`this one has \`${other}\` and \`shader\``), e?.message);
  }
  const notString = schemaError(t, () => parsePlotSpec({ cells: [{ id: 's', shader: 3 }] }));
  t.deepEqual(notString?.path, ['cells', 0, 'shader'], 'a non-string shader: at shader');

  const { spec, problems } = parsePlotSpecParts({
    cells: [
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
        slider: { min: 0, max: 1 },
        color: 1,
      },
    ],
  });
  t.deepEqual(
    problems.map(p => [p.path, p.cellId]),
    [
      [['cells', 0, 'slider'], 's'],
      [['cells', 0, 'color'], 's'],
    ],
    'slider and an unknown key are reported on the shader cell'
  );
  t.match(
    problems[0]?.message ?? '',
    /a shader cell has no `slider`.*`u\.k`/,
    problems[0]?.message
  );
  t.match(
    problems[1]?.message ?? '',
    /A shader cell has `id`, `shader`, `display`/,
    'the unknown-key message lists the shader cell keys'
  );
  t.deepEqual(
    spec.cells,
    [
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
      },
    ],
    'and the cell is kept'
  );
  t.end();
});

test('text cell: ids are checked against expression cells for duplicates', t => {
  const e = schemaError(t, () =>
    parsePlotSpec({
      cells: [
        { id: 'a', text: 'note' },
        { id: 'a', value: 'a := 1' },
      ],
    })
  );
  t.deepEqual(e?.path, ['cells', 1, 'id']);
  t.end();
});

test('text cell: parsePlotSpecParts drops only the bad cell and names it', t => {
  const { spec, problems, cellIndices } = parsePlotSpecParts({
    cells: [
      { id: 'bad', value: 'y = x', text: 'both' },
      { id: 'note', text: 'fine' },
      { id: 'wave', value: 'y = x' },
    ],
  });
  t.deepEqual(
    spec.cells?.map(c => c.id),
    ['note', 'wave']
  );
  t.deepEqual(cellIndices, [1, 2]);
  t.equal(problems.length, 1);
  t.equal(problems[0]?.cellId, 'bad');
  t.deepEqual(problems[0]?.path, ['cells', 0]);
  t.end();
});

test('cell object form preserves id, value and display (including display.type)', t => {
  const spec = parsePlotSpec({
    cells: [
      {
        value: '1 / z',
        id: 'main',
        display: { type: 'complex-field', 'complex-field-shading-strength': 0.8 },
      },
    ],
  });
  t.deepEqual(spec.cells![0], {
    id: 'main',
    value: '1 / z',
    display: { type: 'complex-field', 'complex-field-shading-strength': 0.8 },
  });
  t.end();
});

test('a cell `type` is a schema error that points to display.type (D22)', t => {
  for (const type of ['explicit2D', { kind: 'explicit2D', independent: 'x' }, 'spline']) {
    try {
      parsePlotSpec({ cells: [{ id: 'c', value: 'y = sin(x)', type }] });
      t.fail('should have thrown');
    } catch (e) {
      t.ok(e instanceof SchemaError, `throws SchemaError for ${JSON.stringify(type)}`);
      t.deepEqual((e as SchemaError).path, ['cells', 0, 'type'], 'at the cell type');
      t.match((e as Error).message, /display\.type/, 'names display.type');
    }
  }
  const { spec, problems } = parsePlotSpecParts({
    cells: [
      { id: 'a', value: 'y = x', type: 'explicit2D' },
      { id: 'b', value: 'y = 2 * x' },
    ],
  });
  t.equal(problems.length, 1, 'parsePlotSpecParts reports it as one problem');
  t.equal(problems[0]?.cellId, 'a', 'on the cell');
  t.deepEqual(
    spec.cells,
    [
      { id: 'a', value: 'y = x' },
      { id: 'b', value: 'y = 2 * x' },
    ],
    'the key is left out and the cell kept, so it draws what inference says (ticket 0264)'
  );
  t.end();
});

test('an unknown cell key is reported and left out (ticket 0264)', t => {
  // The ticket's reproduction.
  const { spec, problems } = parsePlotSpecParts({
    cells: [{ id: 'a', value: 'y = x', dispaly: { color: 'red' } }],
  });
  t.deepEqual(spec.cells, [{ id: 'a', value: 'y = x' }], 'the cell is kept without the key');
  t.equal(problems.length, 1);
  t.deepEqual(problems[0].path, ['cells', 0, 'dispaly'], 'at cells.0.dispaly');
  t.equal(problems[0].cellId, 'a', 'naming the cell id');
  t.match(problems[0].message, /unknown key `dispaly` \(did you mean `display`\?\)/);
  t.match(problems[0].message, /A cell has `id`, `value`, `display`, `slider`/, 'lists the keys');

  const slidr = parsePlotSpecParts({
    cells: [{ id: 'k', value: 'k := 3', slidr: { max: 5 }, banana: 1 }],
  }).problems;
  t.deepEqual(
    slidr.map(p => p.path.join('.')),
    ['cells.0.slidr', 'cells.0.banana'],
    'every unknown key is reported'
  );
  t.match(slidr[0].message, /did you mean `slider`/);
  t.notOk(/did you mean/.test(slidr[1].message), 'no suggestion when nothing is close');

  const note = parsePlotSpecParts({
    cells: [{ id: 'n', text: 'hello', display: { color: 'red' }, txet: 'x' }],
  });
  t.deepEqual(note.spec.cells, [{ id: 'n', text: 'hello' }], 'a note keeps only id and text');
  t.deepEqual(
    note.problems.map(p => p.path.join('.')),
    ['cells.0.display', 'cells.0.txet'],
    'display on a note, and a misspelling'
  );
  t.match(note.problems[0].message, /a note has only `id` and `text`/);
  t.match(note.problems[1].message, /did you mean `text`/);

  t.throws(
    () => parsePlotSpec({ cells: [{ id: 'a', value: 'y = x', dispaly: {} }] }),
    /at cells\.0\.dispaly: unknown key `dispaly`/,
    'strict parsing throws the same problem'
  );
  t.end();
});

test('schema problems carry their location in path, not in message (ticket 0266)', t => {
  const { problems } = parsePlotSpecParts({
    banana: 1,
    view: { aspect: true },
    display: { color: 'red' },
    cells: [{ id: 'a', value: 'y = x', dispaly: {} }, { id: 'a', value: 'y = 2 * x' }, 'y = x'],
  });
  t.ok(problems.length >= 5, `one problem per mistake (${problems.length})`);
  for (const p of problems) {
    const where = p.path.join('.');
    t.ok(where.length > 0, `has a path: ${where}`);
    t.notOk(/^at /.test(p.message), `${where}: message does not lead with "at …": ${p.message}`);
    t.notOk(p.message.includes(`${where}:`), `${where}: message does not repeat the path`);
  }
  t.end();
});

test('strict parsePlotSpec still throws a SchemaError that names the path (ticket 0266)', t => {
  try {
    parsePlotSpec({ display: { 'line-widht': 2 } });
    t.fail('should throw');
  } catch (e) {
    t.ok(e instanceof SchemaError, 'a SchemaError');
    const err = e as SchemaError;
    t.equal(
      err.message,
      'at display.line-widht: unknown display property `line-widht` (did you mean `line-width`?)',
      'message names the path'
    );
    t.equal(
      err.detail,
      'unknown display property `line-widht` (did you mean `line-width`?)',
      'detail is bare'
    );
    t.deepEqual(err.path, ['display', 'line-widht'], 'path');
  }
  t.end();
});

test('cells with and without optional fields in same array', t => {
  const spec = parsePlotSpec({
    cells: [
      { id: 'a', value: 'a := -1 + 0.5i' },
      { id: 'm', value: 'mobius(z)', display: { 'complex-field-shading-strength': 0.8 } },
    ],
  });
  t.equal(spec.cells![0].display, undefined, 'absent display stays absent');
  t.equal(spec.cells![0].value, 'a := -1 + 0.5i');
  t.equal(spec.cells![1].value, 'mobius(z)');
  t.deepEqual(spec.cells![1].display, { 'complex-field-shading-strength': 0.8 });
  t.end();
});

test('view with aspect as a number', t => {
  const spec = parsePlotSpec({
    view: { 'x-range': [-2, 2], aspect: 1 },
  });
  // Schema normalizes to a fully-populated shape — omitted optional
  // fields appear as undefined rather than missing keys, which makes
  // downstream property access predictable.
  t.deepEqual(spec.view, {
    'x-range': [-2, 2],
    'y-range': undefined,
    aspect: 1,
    axes: undefined,
    complex: undefined,
    'time-range': undefined,
    'time-loop': undefined,
  });
  t.end();
});

test('plot-level display + cell-level display coexist', t => {
  const spec = parsePlotSpec({
    cells: [{ id: 'c6', value: 'mobius(z)', display: { 'complex-field-shading-strength': 0.8 } }],
    display: { 'complex-field-shading-strength': 1.0, 'complex-field-shading-exponent': 4 },
  });
  t.deepEqual(spec.display, {
    'complex-field-shading-strength': 1.0,
    'complex-field-shading-exponent': 4,
  });
  t.deepEqual(spec.cells![0].display, { 'complex-field-shading-strength': 0.8 });
  t.end();
});

test('interactions: only known literals accepted', t => {
  const spec = parsePlotSpec({ interactions: ['pan', 'zoom', 'reset'] });
  t.deepEqual(spec.interactions, ['pan', 'zoom', 'reset']);

  t.throws(
    () => parsePlotSpec({ interactions: ['hover'] }),
    /interactions\.0/,
    'unknown interaction is rejected with path-aware message'
  );
  t.end();
});

test('strict: unknown top-level key is rejected', t => {
  t.throws(
    () => parsePlotSpec({ cells: [], lyaers: [] /* typo */ }),
    /lyaers/,
    'typo at top level surfaces clearly'
  );
  t.end();
});

test('aspect must be a number or an expression, not a boolean', t => {
  t.equal(
    parsePlotSpec({ view: { aspect: 'sqrt(3)' } }).view?.aspect,
    'sqrt(3)',
    'an expression is kept for resolution (ticket 0064)'
  );
  try {
    parsePlotSpec({ view: { aspect: true } });
    t.fail('should have thrown');
  } catch (e) {
    t.ok(e instanceof SchemaError, 'throws SchemaError');
    t.match((e as Error).message, /view\.aspect/, 'path includes view.aspect');
    t.match((e as Error).message, /expected finite number/, 'message names the expected type');
  }
  t.end();
});

test('cells: number is rejected, error path points to the bad index', t => {
  try {
    parsePlotSpec({ cells: [{ id: 'c', value: 'y = sin(x)' }, 42] });
    t.fail('should have thrown');
  } catch (e) {
    t.ok(e instanceof SchemaError);
    t.match((e as Error).message, /cells\.1/, 'path includes cells.1');
  }
  t.end();
});

test('empty spec is valid', t => {
  const spec = parsePlotSpec({});
  t.deepEqual(spec, {
    version: undefined,
    view: undefined,
    cells: undefined,
    display: undefined,
    interactions: undefined,
    style: undefined,
  });
  t.end();
});

test('an unknown view key is reported with a suggestion; the rest applies (ticket 0273)', t => {
  const { spec, problems } = parsePlotSpecParts({ view: { xrange: [0, 4], 'y-range': [1, 2] } });
  t.equal(problems.length, 1, 'one problem');
  t.deepEqual(problems[0].path, ['view', 'xrange']);
  t.match(problems[0].message, /unknown key `xrange` \(did you mean `x-range`\?\)/);
  t.deepEqual(spec.view?.['y-range'], [1, 2], 'the rest of the view applies');
  t.equal(spec.view?.['x-range'], undefined, 'the misspelled key is not read');

  const zz = parsePlotSpecParts({ view: { zz: 1 } }).problems;
  t.deepEqual(
    zz.map(p => p.path),
    [['view', 'zz']],
    'a key with no near match is still reported'
  );
  t.notOk(zz[0].message.includes('did you mean'), 'with no suggestion');

  t.throws(
    () => parsePlotSpec({ view: { xrange: [0, 4] } }),
    /view\.xrange: unknown key `xrange` \(did you mean `x-range`\?\)/,
    'strict parsing throws it'
  );
  t.end();
});

test('display values are declared and typed (ticket 0038)', t => {
  const spec = parsePlotSpec({
    display: { 'complex-field-shading-strength': 0.8, 'line-color': 'steelblue', 'line-width': 3 },
  });
  t.deepEqual(spec.display, {
    'complex-field-shading-strength': 0.8,
    'line-color': 'steelblue',
    'line-width': 3,
  });

  t.throws(
    () => parsePlotSpec({ display: { 'complex-field-shading-strength': { nested: 1 } } }),
    /display\.complex-field-shading-strength/,
    'nested objects in display are rejected'
  );
  t.throws(
    () => parsePlotSpec({ display: { clip: true } }),
    /display\.clip: unknown display property `clip`/,
    'an undeclared property is rejected'
  );
  t.end();
});

test('cell id is preserved when provided', t => {
  const spec = parsePlotSpec({
    cells: [{ value: 'y = sin(x)', id: 'sine-curve' }],
  });
  t.equal(spec.cells![0].id, 'sine-curve');
  t.end();
});
