/**
 * Ticket 2856: what `@versiera/plot` promises, name by name.
 *
 * A failure here is a question, not a chore: does a page outside this
 * repository need the name? If so, add it to the list and to `/api`. If only
 * our site, tests or tools do, export it from `internals.ts`; if an editor
 * does, give it through `editor-support.ts`.
 */
import { readFileSync } from 'node:fs';
import test from 'tape';
import * as plot from '../src/main.js';
import * as properties from '../src/properties.js';

const VALUES = [
  'DEFAULT_INTERACTIONS',
  'DEFINITION_VERSION',
  'Plot',
  'SchemaError',
  'THEMES',
  'THEME_NAMES',
  'WebGPUNotSupportedError',
  'ZOrder',
  'applyFix',
  'isWebGPUSupported',
  'migrateDefinition',
  'parsePlotSpec',
  'parsePlotSpecParts',
];

test('2856: @versiera/plot exports these values and no other', t => {
  t.deepEqual(Object.keys(plot).sort(), VALUES);
  t.deepEqual(Object.keys(properties).sort(), [
    'PART_ATTRIBUTES',
    'PROPERTY_SPEC',
    'partPropertyName',
    'partPropertyNames',
  ]);
  const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  t.notOk(/^export \*/m.test(source), 'each is named: no `export *`');
  t.end();
});
