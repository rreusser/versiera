/**
 * The definition's format version (D66, ticket 2633): `migrateDefinition`
 * brings an older definition forward step by step, and refuses a version
 * it cannot read without throwing.
 */
import test from 'tape';
import {
  DEFINITION_VERSION,
  MIGRATIONS,
  migrateDefinition,
  type Migration,
} from '../src/declarative/version.js';
import { parsePlotSpecParts } from '../src/declarative/spec.js';

test('the current version is one past the last migration', t => {
  t.equal(DEFINITION_VERSION, MIGRATIONS.length + 1);
  t.equal(DEFINITION_VERSION, 3, '3: a polygon starts filled (D68 L4)');
  t.end();
});

test('no version, or the current one, is left as it is', t => {
  for (const input of [{ cells: [] }, { version: DEFINITION_VERSION, cells: [] }, 42, null, []]) {
    const out = migrateDefinition(input);
    t.equal(out.definition, input, `${JSON.stringify(input)}: the same object`);
    t.deepEqual([out.notes, out.problems], [[], []], `${JSON.stringify(input)}: nothing to say`);
  }
  t.end();
});

test('a version that is not a whole number from 1 is a problem, read as current', t => {
  for (const version of [0, -1, 1.5, '1', null, true]) {
    const out = migrateDefinition({ version, cells: ['y = x'] });
    t.deepEqual(out.definition, { cells: ['y = x'] }, `${JSON.stringify(version)}: dropped`);
    t.equal(out.problems.length, 1);
    t.deepEqual(out.problems[0].path, ['version']);
    t.match(out.problems[0].message, /whole number from 1/);
  }
  t.end();
});

test('a newer version is a problem, read as current', t => {
  const out = migrateDefinition({ version: DEFINITION_VERSION + 1, cells: [] });
  t.deepEqual(out.definition, { cells: [] });
  t.deepEqual(out.problems[0].path, ['version']);
  t.match(out.problems[0].message, /newer format \(4\) than this version of Versiera reads \(3\)/);
  t.end();
});

test('an older version runs each step in order, with notes', t => {
  // Two made-up steps: 1 → 2 renames `a` to `b`, 2 → 3 doubles `b`.
  const steps: Migration[] = [
    d => {
      const { a, ...rest } = d;
      return { definition: { ...rest, b: a }, notes: [{ path: ['a'], message: '`a` is now `b`' }] };
    },
    d => ({ definition: { ...d, b: (d.b as number) * 2 }, notes: [] }),
  ];
  const input = { version: 1, a: 21 };
  const out = migrateDefinition(input, steps);
  t.deepEqual(out.definition, { version: 3, b: 42 }, 'both steps, and the current version');
  t.deepEqual(out.notes, [{ path: ['a'], message: 'written in format 1: `a` is now `b`' }]);
  t.deepEqual(out.problems, []);
  t.deepEqual(input, { version: 1, a: 21 }, 'the input is left alone');
  t.deepEqual(
    migrateDefinition({ version: 2, b: 1 }, steps).definition,
    { version: 3, b: 2 },
    'from 2, only the last step'
  );
  t.end();
});

test('the parser accepts the current version and refuses others', t => {
  t.deepEqual(parsePlotSpecParts({ version: DEFINITION_VERSION }).problems, []);
  t.equal(parsePlotSpecParts({ version: DEFINITION_VERSION }).spec.version, DEFINITION_VERSION);
  const newer = parsePlotSpecParts({
    version: DEFINITION_VERSION + 1,
    cells: [{ value: 'y = x' }],
  });
  t.deepEqual(
    newer.problems.map(p => p.path),
    [['version']]
  );
  t.equal(newer.spec.cells?.length, 1, 'the cells are still read');
  t.end();
});
