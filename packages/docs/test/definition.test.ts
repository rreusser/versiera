/**
 * The definition reference (ticket 0086) and the `Plot` API reference
 * (ticket 2123) cannot drift from the schema or the viewer: every
 * example parses, the documented keys are the keys the schema accepts,
 * every documented member exists on `Plot`, and every export of
 * `@versiera/plot` has an entry. The display properties' page is
 * `display.test.ts`.
 */
import test from 'tape';
import * as plotPackage from '@versiera/plot';
import { Plot, parsePlotSpec, parsePlotSpecParts } from '@versiera/plot';
import { readdirSync } from 'node:fs';
import { keyId } from '../src/pages/definition.js';
import { DEFINITION_SECTIONS } from './reference-files.js';
import {
  DISPLAY_SECTIONS,
  DISPLAY_RULES,
  DISPLAY_TYPES_ID,
  THEMES_ID,
} from '../src/pages/display.js';
import { API_ENTRIES, API_GROUPS } from './reference-files.js';
import { SUMMARY_MAX, summaryText, type ReferenceLink } from '../src/pages/reference-entry.js';
import { renderInline, renderMarkdown } from '../src/markdown.js';
import {
  parseRoute,
  parseSection,
  definitionHref,
  displayHref,
  apiHref,
  movedHref,
  sectionHref,
} from '../src/pages/routes.js';

const fields = DEFINITION_SECTIONS.flatMap(s => s.fields);
const documented = new Set(fields.map(f => f.path));

test('definition reference: the route round-trips', t => {
  t.deepEqual(parseRoute(definitionHref()), { page: 'definition' });
  t.deepEqual(parseRoute(apiHref()), { page: 'api' });
  t.end();
});

test("definition reference: the old page's sections still land (ticket 2123)", t => {
  t.equal(movedHref(sectionHref(definitionHref(), 'the-viewer')), apiHref(), 'the viewer is #/api');
  t.equal(
    movedHref(sectionHref(definitionHref(), 'the-definition')),
    sectionHref(definitionHref(), 'keys'),
    'the top-level keys are the table of keys'
  );
  const ids = new Set(['keys', ...fields.map(f => keyId(f.path))]);
  for (const old of ['view', 'cells', 'display', 'style']) {
    t.equal(movedHref(sectionHref(definitionHref(), old)), null, `${old} did not move`);
    t.ok(ids.has(old), `/definition?s=${old} is still a section`);
  }
  // The display and style properties went to `/display`.
  t.equal(movedHref(sectionHref(definitionHref(), 'display-properties')), displayHref());
  t.equal(
    movedHref(sectionHref(definitionHref(), 'display-types')),
    sectionHref(displayHref(), DISPLAY_TYPES_ID)
  );
  t.equal(
    movedHref(sectionHref(definitionHref(), 'style-properties')),
    sectionHref(displayHref(), 'style')
  );
  t.equal(movedHref(definitionHref()), null, 'the page itself did not move');
  t.equal(movedHref(sectionHref(apiHref(), 'the-viewer')), null, 'only #/definition moved');
  t.end();
});

/** A reference's one line: at most 120 characters, as the reader sees it. */
function checkSummary(t: test.Test, name: string, summary: string): void {
  const text = summaryText(summary);
  t.ok(text.length <= SUMMARY_MAX, `${name}: its line is ${text.length} characters`);
  t.notOk(/`/.test(stripCode(renderInline(summary))), `${name}: no backtick shows`);
}

/** Rendered HTML without its code, so a backtick left is one that shows. */
function stripCode(html: string): string {
  return html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, '');
}

/** Guide pages a reference may link before they exist: their ticket is in flight. */
const PENDING_PAGES: Record<string, string> = { 'definition-and-viewer': '2116' };

/** Why an internal link from a reference does not resolve, or null. */
function brokenLink(link: ReferenceLink): string | null {
  const route = parseRoute(link.href);
  const section = parseSection(link.href);
  const guide = readdirSync(new URL('../guide/', import.meta.url))
    .filter(f => f.endsWith('.md'))
    .map(f => f.replace(/\.md$/, ''));
  if (route.page === 'guide') {
    if (route.slug === null || guide.includes(route.slug)) return null;
    return route.slug in PENDING_PAGES ? null : `no guide page ${route.slug}`;
  }
  if (section === null) return route.page === 'gallery' ? 'no page' : null;
  if (route.page === 'display') {
    const ids = new Set([
      DISPLAY_TYPES_ID,
      THEMES_ID,
      ...DISPLAY_SECTIONS.flatMap(s => [s.id, ...s.properties.map(p => p.name)]),
      ...DISPLAY_RULES.map(r => r.id),
    ]);
    return ids.has(section) ? null : `/display has no section ${section}`;
  }
  if (route.page === 'definition') {
    const ids = new Set(fields.map(f => keyId(f.path)));
    return ids.has(section) ? null : `/definition has no section ${section}`;
  }
  if (route.page === 'api') {
    return API_ENTRIES.some(e => e.id === section) ? null : `/api has no section ${section}`;
  }
  return null;
}

test('definition reference: every key opens the page in one line and has an entry (ticket 2123)', t => {
  const entries = fields;
  for (const f of entries) {
    checkSummary(t, f.path, f.summary);
    t.notOk(/`/.test(stripCode(renderMarkdown(f.description))), `${f.path}: no backtick shows`);
    for (const link of f.seeAlso ?? []) t.equal(brokenLink(link), null, `${f.path}: ${link.href}`);
  }
  const top = DEFINITION_SECTIONS.map(s => s.fields[0]?.path);
  t.deepEqual(
    top,
    DEFINITION_SECTIONS.map(s => s.id),
    "each section opens on its key's entry"
  );
  const ids = entries.map(f => keyId(f.path));
  t.equal(new Set(ids).size, ids.length, 'every entry has its own section id');
  for (const key of [
    'cells[].value',
    'cells[].text',
    'cells[].shader',
    'cells[].id',
    'cells[].slider',
    'cells[].numbers',
    'cells[].display',
    'view.x-range',
    'view.axes',
  ]) {
    t.ok(
      entries.some(f => f.path === key),
      `${key} has an entry`
    );
  }
  t.end();
});

test('definition reference: every field has a type, a default and an example that parses', t => {
  for (const f of fields) {
    t.ok(f.type && f.default && f.summary, `${f.path} is described`);
    t.doesNotThrow(() => parsePlotSpec(f.example), `${f.path}: example parses`);
    t.deepEqual(parsePlotSpecParts(f.example).problems, [], `${f.path}: example has no problems`);
  }
  t.end();
});

/** The keys an unknown-key message lists, e.g. "A cell has `id`, `value`". */
function allowedKeys(definition: unknown): string[] {
  const [problem] = parsePlotSpecParts(definition).problems;
  const list = /has (`.*`)$/.exec(problem?.message ?? '')?.[1] ?? '';
  return [...list.matchAll(/`([^`]+)`/g)].map(m => m[1]).sort();
}

test('definition reference: documented keys are the keys the schema accepts', t => {
  const top = fields.filter(f => !f.path.includes('.') && !f.path.includes('[')).map(f => f.path);
  t.deepEqual(top.sort(), ['cells', 'display', 'interactions', 'style', 'version', 'view']);
  for (const key of top) {
    t.equal(
      parsePlotSpecParts({ [key]: undefined }).problems.length,
      0,
      `top-level \`${key}\` is accepted`
    );
  }
  t.equal(parsePlotSpecParts({ nope: 1 }).problems.length, 1, 'an unknown top-level key is not');

  const cellKeys = (prefix: string) =>
    [...documented]
      .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('.'))
      .map(p => p.slice(prefix.length));
  const noteKeys = ['id', 'text'];
  const shaderKeys = ['display', 'id', 'shader'];
  // A folder's `visible` hides its cells (ticket 2681).
  const folderKeys = ['cells', 'collapsed', 'folder', 'id', 'visible'];
  const expressionKeys = cellKeys('cells[].').filter(
    k => k === 'id' || !['text', 'shader', ...folderKeys].includes(k)
  );
  t.deepEqual(
    allowedKeys({ cells: [{ id: 'a', value: 'y = x', nope: 1 }] }),
    expressionKeys.sort(),
    'expression cell keys'
  );
  t.deepEqual(allowedKeys({ cells: [{ folder: 'F', nope: 1 }] }), folderKeys, 'folder keys');
  for (const key of folderKeys) t.ok(documented.has(`cells[].${key}`), `a folder's ${key}`);
  t.deepEqual(
    allowedKeys({ cells: [{ id: 'a', text: 'hi', nope: 1 }] }),
    noteKeys.sort(),
    'note keys'
  );
  t.deepEqual(
    allowedKeys({
      cells: [
        {
          id: 'a',
          shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0); }',
          nope: 1,
        },
      ],
    }),
    shaderKeys,
    'shader cell keys'
  );
  t.ok(
    shaderKeys.every(k => cellKeys('cells[].').includes(k)),
    'every shader cell key is documented'
  );
  t.deepEqual(
    cellKeys('cells[].slider.').sort(),
    ['max', 'min', 'step', 'transform'],
    'slider keys are documented'
  );
  t.ok(
    parsePlotSpecParts({ cells: [{ id: 'k', value: 'k := 1', slider: { nope: 1 } }] }).problems
      .length === 1,
    'slider rejects other keys'
  );

  t.deepEqual(allowedKeys({ view: { nope: 1 } }), cellKeys('view.').sort(), 'view keys');
  t.end();
});

test('api reference: every documented member exists, and every public one is documented', t => {
  const members = API_ENTRIES.flatMap(e => (e.member ? [e.member] : []));
  for (const m of members) {
    if (m.getter) {
      const getter = Object.getOwnPropertyDescriptor(Plot.prototype, m.name)?.get;
      t.equal(typeof getter, 'function', `${m.name} is a getter`);
      continue;
    }
    const owner = m.static ? Plot : Plot.prototype;
    t.equal(typeof (owner as unknown as Record<string, unknown>)[m.name], 'function', m.name);
  }
  const documented = new Set(members.map(m => m.name));
  for (const name of [
    'set',
    'setValue',
    'getValue',
    'getView',
    'snapshot',
    'on',
    'diagnostics',
    'cellIds',
    'describe',
    'pause',
    'play',
    'paused',
    'currentTime',
    'playbackRate',
    'attachLayer',
    'setColorScheme',
    'setStyle',
    'colorScheme',
    'style',
    'whenIdle',
    'capture',
    'setFixedSize',
    'destroy',
    'create',
  ]) {
    t.ok(documented.has(name), `${name} is documented`);
  }
  t.end();
});

test('api reference: every export of @versiera/plot has an entry (ticket 2123)', t => {
  const named = new Map<string, string>();
  for (const e of API_ENTRIES) for (const x of e.exports ?? []) named.set(x, e.id);
  named.set('Plot', 'plot');
  for (const name of Object.keys(plotPackage).sort()) {
    t.ok(named.has(name), `${name} is on #/api`);
  }
  for (const name of named.keys()) t.ok(name in plotPackage, `${name} is exported`);
  t.end();
});

test('api reference: each entry is one line in the overview, with a sample and working links', t => {
  const ids = API_ENTRIES.map(e => e.id);
  t.equal(new Set(ids).size, ids.length, 'one section id each');
  for (const group of API_GROUPS)
    t.notOk(ids.includes(group.id), `${group.id}: a group's id is no entry's`);
  for (const e of API_ENTRIES) {
    checkSummary(t, e.name, e.summary);
    t.ok(e.sample, `${e.name} has a sample`);
    t.ok(e.signature, `${e.name} has a signature`);
    if (e.detail)
      t.notOk(/`/.test(stripCode(renderMarkdown(e.detail))), `${e.name}: no backtick shows`);
    for (const link of e.seeAlso ?? []) t.equal(brokenLink(link), null, `${e.name}: ${link.href}`);
  }
  t.end();
});
