/**
 * Ticket 2103 (D47 N6): one specification lists every display and style
 * property as plain data, and the tables the code reads are derived
 * from it.
 *
 * Run with: npx tsx test/properties.test.ts | tap-spec
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'tape';
import { PROPERTY_SPEC, type PropertyType } from '../src/declarative/properties.js';
import { DISPLAY_PROPERTIES, KIND_TYPES, TYPE_PREFIXES } from '../src/declarative/display.js';
import { STYLE_SCHEMA, DEFAULT_STYLE } from '../src/declarative/theme.js';
import * as pkg from '../src/properties.js';

const TYPES: readonly PropertyType[] = [
  'number',
  'color',
  'boolean',
  'enum',
  'string',
  'dash',
  'offset',
  'condition',
  'step',
  'colors',
  'colormap',
  'names',
];

const display = PROPERTY_SPEC.properties.filter(p => p.scope === 'display');
const style = PROPERTY_SPEC.properties.filter(p => p.scope === 'style');

test('2103: the specification is plain data, exported from the package', t => {
  t.equal(pkg.PROPERTY_SPEC, PROPERTY_SPEC, 'from its entry point');
  t.deepEqual(JSON.parse(JSON.stringify(PROPERTY_SPEC)), PROPERTY_SPEC, 'JSON round trip');
  const functions: string[] = [];
  const walk = (x: unknown, at: string) => {
    if (typeof x === 'function') functions.push(at);
    else if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) walk(v, `${at}.${k}`);
    }
  };
  walk(PROPERTY_SPEC, 'spec');
  t.deepEqual(functions, [], 'no functions anywhere');
  t.end();
});

test('2103: every entry is complete', t => {
  t.ok(
    display.length > 60 && style.length > 25,
    `${display.length} display, ${style.length} style`
  );
  for (const p of PROPERTY_SPEC.properties) {
    t.ok(TYPES.includes(p.type), `${p.name}: type ${p.type} is in the closed list`);
    t.ok(p.label.trim() !== '' && p.group.trim() !== '', `${p.name}: ${p.group} › ${p.label}`);
    t.ok(p.description.trim() !== '', `${p.name}: described`);
    t.notOk(p.label.includes(p.name), `${p.name}: the label is not the long name`);
    if (p.type === 'enum' && !p.perCell) t.ok((p.values ?? []).length > 0, `${p.name}: values`);
    for (const k of Object.keys(p.kinds ?? {})) {
      t.ok(
        PROPERTY_SPEC.drawings.some(d => d.kind === k && d.type === p.drawing),
        `${p.name}: variant ${k} draws ${p.drawing}`
      );
    }
  }
  const twice = (list: typeof display) =>
    list.map(p => p.name).filter((n, i, all) => all.indexOf(n) !== i);
  t.deepEqual(twice(display), [], 'no display name twice');
  t.deepEqual(twice(style), [], 'no style name twice');
  t.end();
});

test('2123: every entry has one line of at most 120 characters', t => {
  // The reference's index row and the editor's tooltip: `summary`, or
  // the description where that is short enough.
  const text = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');
  for (const p of PROPERTY_SPEC.properties) {
    const line = text(p.summary ?? p.description);
    t.ok(line.length <= 120, `${p.name}: its line is ${line.length} characters`);
    if (p.summary !== undefined) {
      t.ok(
        text(p.description).length > 120,
        `${p.name}: a summary only where the description is long`
      );
    }
  }
  t.end();
});

test('2103: a display entry is named by its drawing type, else bare (D47 N1, N2)', t => {
  const types = new Set(PROPERTY_SPEC.drawings.map(d => d.type));
  for (const p of display) {
    if (p.drawing === undefined) {
      t.ok(
        ['type', 'axes', 'omit', 'visible', 'readout'].includes(p.name),
        `${p.name}: a bare name`
      );
      continue;
    }
    t.ok(types.has(p.drawing), `${p.name}: ${p.drawing} is a drawing type`);
    t.ok(p.name.startsWith(`${TYPE_PREFIXES[p.drawing]}-`), `${p.name}: prefixed by ${p.drawing}`);
  }
  t.deepEqual(
    KIND_TYPES,
    Object.fromEntries(PROPERTY_SPEC.drawings.map(d => [d.kind, d.type])),
    'KIND_TYPES is the drawings table'
  );
  t.end();
});

test('2103: DISPLAY_PROPERTIES, STYLE_SCHEMA and the themes are derived from it', t => {
  t.deepEqual(
    DISPLAY_PROPERTIES.map(d => d.kind),
    PROPERTY_SPEC.drawings.map(d => d.kind),
    'one drawing per renderer kind'
  );
  const declared = new Set(DISPLAY_PROPERTIES.flatMap(d => d.properties.map(p => p.name)));
  t.deepEqual(
    [...declared].sort(),
    display
      .filter(p => !p.perCell)
      .map(p => p.name)
      .sort(),
    'the same display names, less those decided per cell'
  );
  t.deepEqual(
    display.filter(p => p.perCell).map(p => p.name),
    ['type', 'axes'],
    '`type` and `axes` are entries whose values are decided per cell (owner, 2026-12-15)'
  );
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      const spec = display.find(s => s.name === p.name)!;
      t.equal(p.label, spec.label, `${d.kind}.${p.name}: label`);
      t.equal(p.group, spec.group, `${d.kind}.${p.name}: group`);
    }
  }
  t.deepEqual(
    Object.keys(STYLE_SCHEMA),
    style.map(p => p.name),
    'the style schema, in order'
  );
  for (const name of ['light', 'dark'] as const) {
    t.deepEqual(Object.keys(DEFAULT_STYLE[name]), Object.keys(STYLE_SCHEMA), `${name}: every key`);
  }
  for (const p of style) {
    const light = (DEFAULT_STYLE.light as unknown as Record<string, unknown>)[p.name];
    if (p.default !== undefined) {
      t.deepEqual(light, p.default, `${p.name}: the default is the specification's`);
      t.deepEqual(
        (DEFAULT_STYLE.dark as unknown as Record<string, unknown>)[p.name],
        p.default,
        `${p.name}: in both schemes`
      );
    } else {
      t.ok(p.defaultRule, `${p.name}: the default theme's, in words`);
    }
  }
  t.end();
});

/**
 * "No second list": a file that quotes many property names holds a
 * table of them. The ones that may are named here with why; a new one
 * means a list that should be read from the specification.
 */
const MAY_QUOTE: Readonly<Record<string, string>> = {
  'declarative/properties.ts': 'the specification',
  'declarative/display.ts': "D47_RENAMES, the old names' table (D47 N4)",
  'declarative/theme.ts': "D47_STYLE_RENAMES (D47 N4) and the themes' colors",
  'plot-types/complex-field.ts': 'the renderer reads each of its properties',
  'plot-types/scalar-field.ts': 'the renderer reads each of its properties',
};

test('2515: a property that applies under a condition names a property and a value of its drawing', t => {
  const conditional = PROPERTY_SPEC.properties.filter(e => e.when !== undefined);
  t.ok(conditional.length > 0, 'some entries have a condition');
  for (const entry of conditional) {
    const when = entry.when;
    if (!when) continue;
    const on = PROPERTY_SPEC.properties.find(e => e.name === when.property);
    t.equal(on?.drawing, entry.drawing, `${entry.name}: ${when.property} is of the same drawing`);
    const values: readonly unknown[] = on?.type === 'boolean' ? [true, false] : (on?.values ?? []);
    t.ok(values.includes(when.equals), `${entry.name}: ${String(when.equals)} is a value of it`);
    t.equal(on?.when, undefined, `${entry.name}: its condition has none of its own`);
  }
  const families = DISPLAY_PROPERTIES.find(d => d.kind === 'complexField')?.properties ?? [];
  t.deepEqual(
    families.find(p => p.name === 'complex-field-re-contour-width')?.when,
    { property: 'complex-field-coordinates', equals: 'cartesian' },
    'DISPLAY_PROPERTIES carries it'
  );
  t.end();
});

test('2103: no other file of the plot package lists the properties', t => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const names = new Set(PROPERTY_SPEC.properties.map(p => p.name));
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(f => {
      const path = join(dir, f);
      return statSync(path).isDirectory() ? walk(path) : path.endsWith('.ts') ? [path] : [];
    });
  for (const file of walk(root)) {
    const rel = file.slice(root.length).replace(/\\/g, '/');
    const quoted = new Set(
      [...readFileSync(file, 'utf8').matchAll(/['"]([a-z][a-z0-9-]*)['"]/g)]
        .map(m => m[1])
        .filter(n => names.has(n))
    );
    if (quoted.size > 12)
      t.ok(Object.hasOwn(MAY_QUOTE, rel), `${rel}: quotes ${quoted.size} names`);
  }
  t.end();
});
