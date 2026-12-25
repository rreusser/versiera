/**
 * Ticket 1106 (D47 N1): every key of a definition is kebab-case, and the
 * plot's `style` is one flat object. Read from the schema itself, so a
 * key added later is checked too.
 */

import test from 'tape';
import { definitionKeys } from '../src/declarative/spec.js';
import { DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import { STYLE_SCHEMA } from '../src/declarative/theme.js';

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

test('1106: no key of the definition schema has an upper-case letter', t => {
  const keys: [string, string][] = [];
  for (const [where, names] of Object.entries(definitionKeys())) {
    for (const name of names) keys.push([where, name]);
  }
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) keys.push([`display (${d.kind})`, p.name]);
  }
  for (const name of Object.keys(STYLE_SCHEMA)) keys.push(['style', name]);
  t.ok(keys.length > 100, `${keys.length} keys`);
  const bad = keys.filter(([, name]) => !KEBAB.test(name));
  t.deepEqual(bad, [], 'every one is kebab-case');
  t.end();
});

test('1106: style has no nested object', t => {
  for (const [name, leaf] of Object.entries(STYLE_SCHEMA)) {
    t.ok(
      ['color', 'colors', 'colormap', 'boolean', 'step', 'string', 'number'].includes(leaf.type),
      `${name} is a ${leaf.type}`
    );
  }
  t.end();
});
