import test from 'tape';
import type { Example } from '../src/examples/load.js';
import { titleOf } from '../src/examples/load.js';
import { readFileSync, readdirSync } from 'node:fs';
import {
  parseRoute,
  exampleHref,
  galleryHref,
  editorHref,
  sharedHref,
  docHref,
  savedHref,
  privacyHref,
  guideHref,
  languageHref,
  functionsHref,
  apiHref,
  definitionHref,
  displayHref,
  sectionHref,
  parseSection,
  pageKey,
  movedHref,
  href,
  routeOf,
  homeHref,
} from '../src/pages/routes.js';
import {
  groupOf,
  headerNavFor,
  headingId,
  outlineOf,
  pagerFor,
  shellGroups,
} from '../src/pages/shell.js';
import type { GuidePage, GuideTopic } from '../src/examples/guide.js';
import { guidePageFiles } from './corpus-files.js';
import {
  MIN_EDITOR_WIDTH,
  MIN_PLOT_WIDTH,
  STARTER_TEXT,
  clampWidth,
  parseStoredState,
} from '../src/pages/editor-state.js';
import {
  SEEN_IN_MAX,
  allTags,
  filterByTag,
  groupBySection,
  seenIn,
  sortExamples,
} from '../src/pages/gallery.js';
import { editKey } from '../src/pages/edited.js';
import { buildFunctionReference, callableNames, functionsCalled } from '../src/pages/functions.js';
import { allDocsLibraries } from '../src/libraries.js';
import { composeRegistry, compileProgram } from '@versiera/core';
import { planDefinition, identifyCells } from '@versiera/plot/internals';
import { corpusFile } from './corpus-files.js';
import { deflateRawSync } from 'node:zlib';
import { definedName } from '@versiera/editor';
import { plotPayload, readPlotPayload } from '../src/pages/plot-link.js';
import { loadSharedPlot, sharedPlotUrl } from '../src/pages/shared.js';
import {
  addSaved,
  createDoc,
  deleteDoc,
  deletePlot,
  exportSaved,
  mergeDocs,
  mergeSaved,
  parseDocs,
  parseSaved,
  plotTitle,
  putDoc,
  readDoc,
  savePlot,
  updateDoc,
} from '../src/pages/saved-plots.js';
import { createHash } from 'node:crypto';
import { DEFAULT_CONTACT, privacyText } from '../src/pages/privacy.js';
import { diagnosticLines, type DiagnosticLike } from '../src/pages/diagnostics.js';

const ex = (slug: string, tags: string[], order?: number): Example => ({
  slug,
  meta: { title: slug.toUpperCase(), tags, ...(order === undefined ? {} : { order }) },
  prose: '',
  definition: {},
  definitionText: '{}',
});

test('pages/routes: example URLs carry the slug and round-trip', t => {
  t.equal(exampleHref('sine-wave'), '/examples/sine-wave');
  t.deepEqual(parseRoute(exampleHref('sine-wave')), { page: 'example', slug: 'sine-wave' });
  t.deepEqual(parseRoute('#/examples/a%20b/'), { page: 'example', slug: 'a b' });
  t.end();
});

test('pages/routes: an address is a path under the base path (ticket 2513)', t => {
  t.equal(href('/examples/x'), '/examples/x', 'the base is / outside Vite');
  t.equal(href('#/examples/x'), '/examples/x', 'an old hash route');
  t.equal(routeOf('/examples/x', '?s=a'), '/examples/x?s=a');
  t.equal(routeOf('/'), '/');
  t.equal(routeOf('/guide/index.html'), '/guide/');
  t.equal(routeOf('/', '', '#/examples/x?s=a'), '/examples/x?s=a', 'an old hash address');
  t.equal(routeOf('/', '', '#lang-ranges'), '/', 'a plain fragment is not a route');
  t.deepEqual(parseRoute(routeOf('/examples/sine-wave/')!), { page: 'example', slug: 'sine-wave' });
  t.end();
});

test('pages/routes: the front page and the gallery (tickets 2513, 2514)', t => {
  for (const route of ['', '#', '#/', '/'])
    t.deepEqual(parseRoute(route), { page: 'home' }, JSON.stringify(route));
  t.deepEqual(parseRoute('/nonsense'), { page: 'gallery', tag: null });
  t.deepEqual(parseRoute(galleryHref()), { page: 'gallery', tag: null });
  t.deepEqual(parseRoute(galleryHref('2d')), { page: 'gallery', tag: '2d' });
  t.deepEqual(parseRoute('/?tag=2d'), { page: 'gallery', tag: '2d' }, 'an old gallery address');
  t.deepEqual(parseRoute('/examples?tag='), { page: 'gallery', tag: null });
  t.equal(galleryHref(), '/examples');
  t.equal(homeHref(), '/');
  t.end();
});

test('pages/routes: the editor (ticket 1375)', t => {
  t.equal(editorHref(), '/editor');
  t.deepEqual(parseRoute(editorHref()), { page: 'editor' });
  t.equal(movedHref('/editor'), null, 'it has not moved');
  t.end();
});

test('pages/routes: a page that left the site lands where its matter went (ticket 2740)', t => {
  t.equal(movedHref('/reference'), null, 'the list of references is back (ticket 2804)');
  t.deepEqual(parseRoute('/reference'), { page: 'reference' });
  t.equal(movedHref('/libraries'), '/api');
  t.equal(movedHref('/analysis'), '/guide');
  t.equal(movedHref('/gpu-check'), '/guide');
  t.equal(
    movedHref('/guide/fix-a-cell?s=read-the-messages-from-code'),
    '/guide/editor',
    'a section of a page that left'
  );
  t.equal(movedHref('/guide/diagnostics'), '/guide/editor', 'two moves are followed');
  t.equal(movedHref('/guide/omit'), null, 'a page that stayed');
  t.end();
});

test('pages/routes: a shared plot (ticket 2631)', t => {
  const id = 'abcdefghij_klmnopq-rstu';
  t.equal(sharedHref(id), `/p/${id}`);
  t.deepEqual(parseRoute(sharedHref(id)), { page: 'shared', id });
  t.deepEqual(parseRoute(`/p/${id}/`), { page: 'shared', id });
  t.equal(sharedPlotUrl(id), `/plots/${id}.json`);
  t.end();
});

test('pages/shared: a saved plot loads as an example, or is missing', async t => {
  const id = 'abcdefghijklmnopqrstuv';
  const definition = {
    cells: [{ text: '# Witch\n\nOf Agnesi.' }, { value: 'y = 1/(1+x^2)' }],
    version: 1,
  };
  const answer = (status: number, body: string) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;
  const asked: string[] = [];
  const recording = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(definition), { status: 200 });
  }) as unknown as typeof fetch;
  const example = await loadSharedPlot(id, recording);
  t.deepEqual(asked, [`/plots/${id}.json`]);
  t.equal(example?.meta.title, 'Witch');
  t.deepEqual(example?.definition, definition);
  t.deepEqual(
    JSON.parse(example!.definitionText),
    definition,
    'the version is kept: it says how to read it'
  );
  t.equal(
    (await loadSharedPlot(id, answer(200, JSON.stringify({ cells: [] }))))?.meta.title,
    'A shared plot'
  );
  t.equal(await loadSharedPlot(id, answer(404, '<html>')), null);
  t.equal(await loadSharedPlot(id, answer(200, '[1]')), null);
  t.equal(await loadSharedPlot('../../etc', recording), null, 'not an id: nothing fetched');
  t.equal(asked.length, 1);
  try {
    await loadSharedPlot(id, answer(500, ''));
    t.fail('a server error throws');
  } catch {
    t.pass('a server error throws');
  }
  t.end();
});

test('pages/editor: stored state (ticket 1375)', t => {
  t.equal(parseStoredState(null), null, 'nothing stored');
  t.equal(parseStoredState('{'), null, 'not JSON');
  t.equal(parseStoredState('"text"'), null, 'not an object');
  t.equal(parseStoredState('{"mode":"table","text":"{}"}'), null, 'unknown mode');
  t.equal(parseStoredState('{"mode":"json"}'), null, 'no text');
  t.deepEqual(parseStoredState(JSON.stringify({ mode: 'cells', text: '{"cells":[]}' })), {
    mode: 'cells',
    text: '{"cells":[]}',
    definition: { cells: [] },
  });
  t.deepEqual(
    parseStoredState(JSON.stringify({ mode: 'json', text: '{ "cells": [' })),
    { mode: 'json', text: '{ "cells": [' },
    'unparsable text is kept, without a definition'
  );
  const starter = parseStoredState(JSON.stringify({ mode: 'cells', text: STARTER_TEXT }));
  t.ok(starter && starter.definition !== undefined, 'the starter parses');
  t.equal(
    titleOf(starter?.definition),
    'Untitled Plot',
    'its first note opens with the title, where a title goes (ticket 2701)'
  );
  t.end();
});

test('pages/plot-link: a plot in a link (ticket 2876)', async t => {
  const link = (text: string) => deflateRawSync(text).toString('base64url');
  const definition = { cells: [{ text: '# Ψ → 0' }, { value: 'y = sin(x)' }] };
  t.equal(plotPayload('#plot=abc'), 'abc');
  t.equal(plotPayload('#s'), null, 'another hash');
  t.equal(plotPayload(''), null, 'none');
  t.deepEqual(await readPlotPayload(link(JSON.stringify(definition))), definition, 'read back');
  const refused = async (payload: string, why: string) => {
    try {
      await readPlotPayload(payload);
      t.fail(why);
    } catch {
      t.pass(why);
    }
  };
  await refused(link(JSON.stringify(definition)).slice(0, -8), 'cut short');
  await refused(link('[1]'), 'not a definition');
  await refused(link('{"hello": 1}'), 'JSON of something else');
  await refused(link(`{"cells": ${'['.repeat(5000)}${']'.repeat(5000)}}`), 'nested too deep');
  const mistaken = { cells: [{ value: 'y = sin(' }, { valu: 1 }], display: { 'line-color': 7 } };
  t.deepEqual(
    await readPlotPayload(link(JSON.stringify(mistaken))),
    mistaken,
    'mistakes still open'
  );
  await refused('%%%', 'not base64');
  await refused(link(JSON.stringify({ x: ' '.repeat(300 * 1024) })), 'too large once inflated');
  t.end();
});

test('pages/editor: the divider keeps both panels usable (ticket 1375)', t => {
  t.equal(clampWidth(400, 1200), 400);
  t.equal(clampWidth(10, 1200), MIN_EDITOR_WIDTH);
  t.equal(clampWidth(5000, 1200), 1200 - MIN_PLOT_WIDTH);
  t.equal(clampWidth(Infinity, 1200), 1200 - MIN_PLOT_WIDTH);
  t.equal(clampWidth(300, 300), MIN_EDITOR_WIDTH, 'a narrow window favors the editor');
  t.equal(clampWidth(333.6, 1200), 334, 'whole pixels');
  t.end();
});

test('pages/gallery: sort, tags, filter', t => {
  const list = [ex('c', ['2d']), ex('b', ['3d', '2d'], 20), ex('a', [], 10)];
  t.deepEqual(
    sortExamples(list).map(e => e.slug),
    ['a', 'b', 'c'],
    'order first, unordered last'
  );
  t.deepEqual(allTags(list), ['2d', '3d']);
  t.deepEqual(
    filterByTag(list, '2d').map(e => e.slug),
    ['c', 'b']
  );
  t.deepEqual(filterByTag(list, 'none'), []);
  t.equal(filterByTag(list, null).length, 3);
  t.end();
});

// Ticket 2140.
test('pages/gallery: examples group by section, in page order', t => {
  const inSection = (slug: string, section: string | undefined, order: number): Example => {
    const e = ex(slug, [], order);
    return section === undefined ? e : { ...e, meta: { ...e.meta, section } };
  };
  const list = [
    inSection('w2', 'waves', 2),
    inSection('c1', 'complex', 1),
    inSection('none', undefined, 0),
    inSection('w1', 'waves', 1),
    inSection('typo', 'wavs', 5),
    inSection('g1', 'geometry', 9),
  ];
  t.deepEqual(
    groupBySection(list).map(g => [g.id, g.examples.map(e => e.slug)]),
    [
      ['geometry', ['g1']],
      ['waves', ['w1', 'w2']],
      ['complex', ['c1']],
      ['more', ['none', 'typo']],
    ],
    'sections in page order, sorted within, empty ones left out, the rest under More'
  );
  t.deepEqual(groupBySection([]), []);
  t.end();
});

test('pages/gallery: "Seen in" lists the examples that name a page, by order (ticket 2125)', t => {
  const naming = (slug: string, order: number, see: string[]): Example => {
    const e = ex(slug, [], order);
    return { ...e, meta: { ...e.meta, see } };
  };
  const list = [
    naming('d', 4, ['points']),
    naming('a', 1, ['points', 'view']),
    naming('x', 0, ['view']),
    naming('c', 3, ['points']),
    naming('b', 2, ['drawings', 'points']),
    ex('none', [], 0),
  ];
  t.deepEqual(
    seenIn('points', list).map(e => e.slug),
    ['a', 'b', 'c'],
    `by order, at most ${SEEN_IN_MAX}`
  );
  t.deepEqual(
    seenIn('view', list).map(e => e.slug),
    ['x', 'a']
  );
  t.deepEqual(seenIn('omit', list), [], 'a page no example names lists none');
  t.end();
});

test('pages/example: "In this example" lists the functions a definition calls (ticket 2125)', t => {
  const known = new Set(['sin', 'exp', 'text', 'dot', 'polygon']);
  t.deepEqual(
    functionsCalled(
      {
        cells: [
          { value: 'y = sin(x) * exp (-x)' },
          { value: "text('${sin(a)}', (0, 0))" },
          { value: 'dot(p, q) := p[0] * q[0]' },
          { value: 'dot((1, 2), (3, 4))' },
          { text: 'A note that says polygon(…)' },
          { value: 'k := 2', slider: { min: 0, max: 4 } },
        ],
      },
      known
    ),
    ['exp', 'sin', 'text'],
    'a call by name, once each, alphabetically; a function the definition defines is its own; a note is not read'
  );

  const names = callableNames(buildFunctionReference(allDocsLibraries()));
  const witch = corpusFile('witch-of-agnesi').load();
  const called = functionsCalled(witch.definition, names);
  t.ok(called.includes('tex'), `witch-of-agnesi calls tex: ${called.join(', ')}`);
  t.ok(
    called.every(n => names.has(n)),
    'each has an entry on the functions page'
  );
  t.ok(witch.meta.see?.includes('points'), 'witch-of-agnesi names the how-to on draggable points');
  t.end();
});

test('pages/edited: a slider, a drag, a checkbox or a folder opened is no edit (ticket 2524)', t => {
  const example = {
    cells: [
      { value: 'k := 2', slider: { min: 0, max: 5 } },
      { value: 'A = (0.5, -1)', editable: true },
      { value: 'on := true', checkbox: true },
      { folder: 'Curves', collapsed: true, cells: [{ value: 'y = sin(k x)' }] },
    ],
    view: { aspect: 1 },
  };
  const key = editKey(example);
  const moved = {
    view: { aspect: 1 },
    cells: [
      { value: 'k := 3.25', slider: { min: 0, max: 5 } },
      { value: 'A = (1.2e-3, 4)', editable: true },
      { value: 'on := false', checkbox: true },
      { folder: 'Curves', cells: [{ value: 'y = sin(k x)' }] },
    ],
  };
  t.equal(editKey(moved), key, 'moved controls, an opened folder and key order are not edits');
  const typed = structuredClone(moved);
  typed.cells[3].cells![0].value = 'y = sin(2 k x)';
  t.notEqual(editKey(typed), key, 'a cell typed in is');
  t.notEqual(editKey({ ...example, style: { theme: 'topology' } }), key, 'a plot setting is');
  t.notEqual(editKey({ ...example, cells: example.cells.slice(1) }), key, 'a cell removed is');
  t.notEqual(
    editKey({ ...example, cells: [example.cells[1], example.cells[0], ...example.cells.slice(2)] }),
    key,
    'a cell moved is'
  );
  t.end();
});

test('pages/diagnostics: errors and warnings are listed, info is not', t => {
  const definition = {
    cells: [
      { id: 'wave', value: 'y = sin(x)' },
      { id: 'f', value: 'f(x) := foo(x)' },
      { id: 'g', value: 'g := (1 +' },
      { id: 'cell-9', value: 'y = 2 * x', display: { 'line-width': '1 + ' } },
      { id: 'twin1', value: 'h := 1' },
      { id: 'twin2', value: 'h := 2' },
    ],
  };
  const lines = diagnosticLines(
    [
      { severity: 'info', message: 'draws an explicit curve', cellId: 'wave' },
      { severity: 'error', message: 'unknown function foo', cellId: 'f' },
      { severity: 'error', message: 'unexpected end of input', cellId: 'g', range: [7, 7] },
      { severity: 'error', message: 'unknown key', path: ['color'] },
      { severity: 'warning', message: 'planning failed' },
      {
        severity: 'error',
        message: 'unexpected end of input',
        cellId: 'cell-9',
        path: ['cells', 3, 'display', 'line-width'],
        range: [4, 4],
      },
      {
        severity: 'error',
        message: 'unexpected end of input',
        path: ['display', 'line-width'],
        range: [3, 3],
      },
      { severity: 'warning', message: 'clamped', cellId: 'wave', path: ['cells', 0, 'value'] },
      { severity: 'error', message: 'h is already defined', cellId: 'twin2' },
      { severity: 'error', message: 'gone', cellId: 'nowhere' },
    ],
    definition
  );
  t.deepEqual(
    lines.map(l => l.text),
    [
      'f: unknown function foo',
      'g at 7: unexpected end of input',
      'color: unknown key',
      'definition: warning: planning failed',
      'cell 4 display.line-width at 4: unexpected end of input',
      'display.line-width at 3: unexpected end of input',
      'cell 1: warning: clamped',
      'cell 6: h is already defined',
      'a cell: gone',
    ],
    'a cell is named by what it defines, or its position; a duplicated name by position'
  );
  t.deepEqual(
    lines.map(l => l.severity),
    ['error', 'error', 'error', 'warning', 'error', 'error', 'warning', 'error', 'error'],
    'each line keeps its severity, for its color'
  );
  t.end();
});

const CORE = { registry: composeRegistry() };

/** Every diagnostic `compileProgram` gives for a definition, as the plot passes cells. */
function programDiagnostics(definition: unknown): DiagnosticLike[] {
  const { input } = planDefinition(definition, CORE);
  return compileProgram(input, CORE).diagnostics.map(d => ({
    ...d,
    path: d.path ? [...d.path] : undefined,
  }));
}

// Ticket 0418: the panel never shows a cell's id. Ids that are also the
// name a cell defines (`k := 2` with id `k`) may appear as that name.
test('pages/diagnostics: the error examples and the 0417 reproduction show no ids', t => {
  const load = (slug: string) => {
    return corpusFile(slug).load().definition as {
      cells: { id?: string; value?: string; display?: Record<string, unknown> }[];
    };
  };
  const cells = (...values: string[]): ReturnType<typeof load> => ({
    cells: values.map(value => ({ value })),
  });
  const repro = load('per-sample-display');
  const wave = repro.cells.find(c => c.value === 'y = a * sin(x)');
  // A field (ticket 0400 lets an implicit curve keep the wave's display).
  if (wave) wave.value = 'a * sin(x) * y';
  const cases: [string, ReturnType<typeof load>][] = [
    ['definition-cycle', cells('a := b', 'b := a', 'm := 3', 'y = m * x')],
    ['library-shadow', cells('e := 2.5', 'y = e * x')],
    ['unknown-function', cells('k := 2', 'y = nosuchfn(x)', 'y = k * sin(x)')],
    ['unresolved-name', cells('y = cos(xx)')],
    ['0417 reproduction', repro],
  ];
  for (const [name, definition] of cases) {
    const diagnostics = programDiagnostics(definition);
    const lines = diagnosticLines(diagnostics, definition);
    t.ok(
      lines.length > 0,
      `${name}: ${lines.length} message(s): ${lines.map(l => l.text).join(' | ')}`
    );
    const shown = new Set(definition.cells.map(c => definedName(c.value ?? '')));
    // The ids the viewer assigns (ticket 0419) must not show either.
    for (const { id } of identifyCells(definition.cells)) {
      if (shown.has(id)) continue;
      const pattern = new RegExp(`(^|[^A-Za-z0-9_-])${id}($|[^A-Za-z0-9_-])`);
      t.notOk(
        lines.some(l => pattern.test(l.text)),
        `${name}: no line names the id ${JSON.stringify(id)}`
      );
    }
  }
  t.end();
});

const guidePage = (slug: string, topic: GuideTopic, order?: number, markdown = ''): GuidePage => ({
  slug,
  meta: {
    title: slug.toUpperCase(),
    kind: 'how-to',
    topic,
    label: slug,
    summary: `About ${slug}`,
    ...(order === undefined ? {} : { order }),
  },
  parts: markdown === '' ? [] : [{ kind: 'prose', markdown }],
  figures: [],
});

test('pages/routes: section links (ticket 2112)', t => {
  t.equal(sectionHref(languageHref(), 'lang-ranges'), '/language?s=lang-ranges');
  t.equal(sectionHref(guideHref('view'), 'points'), '/guide/view?s=points');
  t.equal(
    sectionHref('/language?s=old', 'new'),
    '/language?s=new',
    'a section replaces the section'
  );
  t.equal(parseSection('#/language?s=lang-ranges'), 'lang-ranges');
  t.equal(parseSection('#/language'), null);
  t.equal(parseSection('#/language?s='), null);
  // A section does not change the page; the old URLs still open theirs.
  for (const href of [
    languageHref(),
    functionsHref(),
    definitionHref(),
    apiHref(),
    guideHref('view'),
  ]) {
    t.deepEqual(parseRoute(sectionHref(href, 'x')), parseRoute(href), href);
    t.equal(pageKey(sectionHref(href, 'x')), pageKey(href), `${href}: same page`);
  }
  t.equal(pageKey('#/language/'), pageKey('#/language'));
  t.notEqual(pageKey(guideHref('a')), pageKey(guideHref('b')));
  t.notEqual(pageKey(galleryHref('2d')), pageKey(galleryHref()));
  t.end();
});

test('pages/shell: the sidebar lists every guide page and reference once (ticket 2112)', t => {
  const pages = guidePageFiles().map(f => f.page);
  const groups = shellGroups(pages);
  const hrefs = groups.flatMap(g => [
    ...(g.index ? [g.index.href] : []),
    ...g.pages.map(p => p.href),
  ]);
  t.equal(new Set(hrefs).size, hrefs.length, 'no page twice');
  for (const page of pages) {
    const listed = !page.meta.unlisted;
    t.equal(
      hrefs.includes(guideHref(page.slug)),
      listed,
      `${listed ? 'lists' : 'leaves out'} ${page.slug}`
    );
  }
  for (const href of [
    languageHref(),
    functionsHref(),
    definitionHref(),
    apiHref(),
    displayHref(),
  ]) {
    t.ok(hrefs.includes(href), `lists ${href}`);
  }
  t.equal(groupOf(groups, languageHref())?.topic, 'reference', 'a reference is in its group');
  t.equal(groupOf(groups, guideHref()), null, 'the documentation index is in none');
  t.end();
});

test('pages/shell: previous and next run through the sidebar in order (ticket 2740)', t => {
  const groups = shellGroups([
    guidePage('lesson-2', 'start', 2),
    guidePage('lesson-1', 'start', 1),
    guidePage('how-a', 'drawing', 1),
    guidePage('keys', 'reference'),
  ]);
  const titles = (href: string) => {
    const { previous, next } = pagerFor(groups, href);
    return [previous?.href ?? null, next?.href ?? null];
  };
  t.deepEqual(titles(guideHref('lesson-1')), [null, guideHref('lesson-2')]);
  t.deepEqual(titles(guideHref('lesson-2')), [guideHref('lesson-1'), guideHref('how-a')]);
  t.deepEqual(
    titles(guideHref('how-a')),
    [guideHref('lesson-2'), languageHref()],
    'into the next group'
  );
  t.deepEqual(titles(languageHref()), [guideHref('how-a'), functionsHref()]);
  t.deepEqual(titles(apiHref()), [definitionHref(), guideHref('keys')]);
  t.deepEqual(titles(guideHref('keys')), [apiHref(), null]);
  t.deepEqual(titles(guideHref('nowhere')), [null, null]);
  t.deepEqual(
    groups.map(g => g.pages.map(p => p.title)),
    [
      ['lesson-1', 'lesson-2'],
      ['how-a'],
      ['Language', 'Functions', 'Display properties', 'Definition', 'Plot API', 'keys'],
    ],
    'the sidebar shows labels'
  );
  t.end();
});

test('pages/shell: the header marks what the reader is on (ticket 2112)', t => {
  t.equal(headerNavFor({ page: 'gallery', tag: null }), 'examples');
  t.equal(headerNavFor({ page: 'example', slug: 'x' }), 'examples');
  t.equal(headerNavFor({ page: 'guide', slug: null }), 'docs');
  t.equal(headerNavFor({ page: 'guide', slug: 'a' }, 'tutorial'), 'docs');
  t.equal(headerNavFor({ page: 'guide', slug: 'a' }, 'how-to'), 'docs');
  for (const page of [
    'reference',
    'language',
    'functions',
    'definition',
    'api',
    'display',
  ] as const) {
    t.equal(headerNavFor({ page } as never), 'reference', page);
  }
  t.equal(headerNavFor({ page: 'blog', slug: null }), 'blog');
  t.equal(headerNavFor({ page: 'editor' }), 'editor');
  t.equal(headerNavFor({ page: 'saved' }), null);
  t.end();
});

test('pages/shell: heading ids are plain and unique; the outline nests h3 under h2', t => {
  const taken = new Set(['app']);
  t.equal(headingId('Equal scales', taken), 'equal-scales');
  t.equal(headingId('Equal scales', taken), 'equal-scales-2');
  t.equal(headingId("The grid's step", taken), 'the-grid-s-step');
  t.equal(headingId('Café — f(x)', taken), 'cafe-f-x');
  t.equal(headingId('App', taken), 'app-2', 'clear of ids already on the page');
  t.equal(headingId('∑', taken), 'section');
  t.deepEqual(
    outlineOf([
      { level: 3, id: 'a', title: 'A' },
      { level: 2, id: 'b', title: 'B' },
      { level: 3, id: 'c', title: 'C' },
      { level: 2, id: 'd', title: 'D' },
    ]),
    [
      { id: 'a', title: 'A', children: [] },
      { id: 'b', title: 'B', children: [{ id: 'c', title: 'C', children: [] }] },
      { id: 'd', title: 'D', children: [] },
    ]
  );
  t.end();
});

test('pages: no page but an example links back to "All examples" (ticket 2112)', t => {
  for (const file of ['language', 'functions', 'definition', 'api']) {
    const source = readFileSync(new URL(`../src/pages/${file}.ts`, import.meta.url), 'utf8');
    t.notOk(source.includes('All examples'), `${file}.ts`);
  }
  t.end();
});

test('pages/routes: the site builds no hash address (ticket 2513)', t => {
  const root = new URL('../', import.meta.url);
  const files = [
    'index.html',
    'render-alone.html',
    ...readdirSync(new URL('src/', root), { recursive: true })
      .map(String)
      .filter(f => f.endsWith('.ts'))
      .map(f => `src/${f}`),
  ];
  for (const file of files) {
    const text = readFileSync(new URL(file, root), 'utf8');
    for (const line of text.split('\n'))
      if (/["'`(]#\/[a-z]/.test(line) && !/^\s*(\/\/|\*)/.test(line))
        t.fail(`${file} writes a hash address: ${line.trim()}`);
  }
  t.pass(`${files.length} files read`);
  t.end();
});

test('pages/saved-plots: the list, merging, import and titles (ticket 2632)', t => {
  const a = {
    id: 'a'.repeat(22),
    tokens: ['x'.repeat(43)],
    title: 'A',
    savedAt: '2026-12-01T00:00:00Z',
  };
  const b = {
    id: 'b'.repeat(22),
    tokens: ['y'.repeat(43)],
    title: 'B',
    savedAt: '2026-12-02T00:00:00Z',
  };
  t.deepEqual(parseSaved(null), [], 'nothing stored');
  t.equal(parseSaved('{'), null, 'not JSON');
  t.deepEqual(
    parseSaved(JSON.stringify([a, { id: 'bad' }, b])),
    [b, a],
    'newest first, bad entries dropped'
  );
  t.deepEqual(parseSaved(exportSaved([a])), [a], 'an export reads back');
  const again = { ...a, tokens: ['z'.repeat(43)], savedAt: '2026-12-03T00:00:00Z' };
  const list = addSaved([a, b], again);
  t.equal(list.length, 2);
  t.deepEqual(list[0].tokens, ['x'.repeat(43), 'z'.repeat(43)], 'a second save keeps both tokens');
  t.equal(list[0].savedAt, again.savedAt);
  t.deepEqual(
    mergeSaved([a], [b, a]).map(p => p.id),
    [b.id, a.id]
  );
  t.equal(plotTitle({ cells: [{ text: '# Hello' }, { value: 'y = x' }] }), 'Hello');
  t.equal(plotTitle({ cells: [{ value: 'y = x' }] }), 'y = x');
  t.equal(
    plotTitle({
      cells: [{ text: 'No heading.' }, { value: 'k := 2', slider: {} }, { value: 'y = k x' }],
    }),
    'y = k x',
    'not a slider'
  );
  t.equal(plotTitle({}), 'Untitled plot');
  t.end();
});

test('pages/saved-plots: save and delete requests (ticket 2632)', async t => {
  const calls: { url: string; init: RequestInit }[] = [];
  const api = (status: number, body: unknown) =>
    (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  const definition = { cells: [{ value: 'y = x' }] };
  const out = await savePlot(
    definition,
    api(200, { id: 'i'.repeat(22), deleteToken: 't'.repeat(43), url: '/plots/x.json' }),
    () => new Date('2026-12-19T00:00:00Z')
  );
  t.deepEqual(out, {
    plot: {
      id: 'i'.repeat(22),
      tokens: ['t'.repeat(43)],
      title: 'y = x',
      savedAt: '2026-12-19T00:00:00.000Z',
    },
  });
  t.equal(calls[0].url, '/api/plots');
  t.equal(calls[0].init.method, 'POST');
  const body = calls[0].init.body as string;
  t.equal(
    (calls[0].init.headers as Record<string, string>)['x-amz-content-sha256'],
    createHash('sha256').update(body).digest('hex'),
    'the body’s hash goes with it'
  );
  t.match(
    ((await savePlot(definition, api(429, { error: 'too-many' }))) as { error: string }).error,
    /Too many/
  );
  t.match(
    ((await savePlot(definition, api(400, { error: '`cells`: not a list' }))) as { error: string })
      .error,
    /`cells`/
  );
  const plot = {
    id: 'i'.repeat(22),
    tokens: ['t'.repeat(43), 'u'.repeat(43)],
    title: 'P',
    savedAt: '',
  };
  calls.length = 0;
  t.deepEqual(await deletePlot(plot, api(204, undefined)), {});
  t.deepEqual(
    calls.map(c => (c.init.headers as Record<string, string>)['x-delete-token']),
    plot.tokens,
    'each token'
  );
  t.equal(calls[0].url, `/api/plots/${plot.id}`);
  t.deepEqual(
    await deletePlot(plot, api(401, { error: 'not an owner' })),
    {},
    'already gone counts as deleted'
  );
  t.ok((await deletePlot(plot, api(500, {}))).error);
  t.end();
});

test('pages/routes: a saved document (ticket 2666)', t => {
  const id = 'abcdefghij_klmnopq-rstu';
  t.equal(docHref(id), `/d/${id}`);
  t.deepEqual(parseRoute(docHref(id)), { page: 'doc', id });
  t.deepEqual(parseRoute(`/d/${id}/`), { page: 'doc', id });
  t.end();
});

test('pages/saved-plots: the list of documents, and an export of both lists (ticket 2666)', t => {
  const d = (n: string, savedAt: string, title = n) => ({
    id: n.repeat(22),
    key: 'k'.repeat(43),
    title,
    savedAt,
    thumb: 'h'.repeat(22),
  });
  const a = d('a', '2026-12-01T00:00:00Z');
  const b = d('b', '2026-12-02T00:00:00Z');
  t.deepEqual(parseDocs(null), [], 'nothing stored');
  t.equal(parseDocs('{'), null, 'not JSON');
  t.deepEqual(parseDocs(JSON.stringify([a, { id: 'bad' }, b])), [b, a], 'newest first');
  const later = d('a', '2026-12-03T00:00:00Z', 'A edited');
  t.deepEqual(putDoc([a, b], later), [later, b], 'a save replaces it, and it moves up');
  t.deepEqual(putDoc([later, b], a), [later, b], 'an older copy does not win');
  t.deepEqual(mergeDocs([a], [b, later]), [later, b]);
  const shared = { id: 's'.repeat(22), tokens: ['t'.repeat(43)], title: 'S', savedAt: '' };
  const text = exportSaved([shared], [a]);
  t.deepEqual(parseDocs(text), [a], 'an export holds the documents');
  t.deepEqual(parseSaved(text), [shared], 'and the shared plots');
  t.deepEqual(parseDocs(exportSaved([shared])), [], 'an older export has none');
  t.end();
});

test('pages/saved-plots: document requests send the key, and the body’s hash (ticket 2666)', async t => {
  const calls: { url: string; init: RequestInit }[] = [];
  const api = (status: number, body: unknown) =>
    (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  const header = (i: number, name: string) =>
    (calls[i].init.headers as Record<string, string>)[name];
  const now = () => new Date('2026-12-20T00:00:00Z');
  const created = await createDoc(
    { cells: [{ value: 'y = x' }] },
    api(200, { id: 'i'.repeat(22), key: 'k'.repeat(43), thumb: 'h'.repeat(22) }),
    now
  );
  const doc = {
    id: 'i'.repeat(22),
    key: 'k'.repeat(43),
    thumb: 'h'.repeat(22),
    title: 'y = x',
    savedAt: '2026-12-20T00:00:00.000Z',
  };
  t.deepEqual(created, { doc });
  t.equal(calls[0].url, '/api/docs');
  t.equal(calls[0].init.method, 'POST');
  t.equal(
    header(0, 'x-amz-content-sha256'),
    createHash('sha256')
      .update(calls[0].init.body as string)
      .digest('hex')
  );
  const later = () => new Date('2026-12-21T00:00:00Z');
  const updated = await updateDoc(
    doc,
    { cells: [{ value: 'y = 2 * x' }] },
    api(200, { id: doc.id, thumb: 'g'.repeat(22) }),
    later
  );
  t.deepEqual(updated, {
    doc: { ...doc, thumb: 'g'.repeat(22), title: 'y = 2 * x', savedAt: later().toISOString() },
  });
  t.equal(calls[1].url, `/api/docs/${doc.id}`);
  t.equal(calls[1].init.method, 'PUT');
  t.equal(header(1, 'x-doc-key'), doc.key);
  t.ok(header(1, 'x-amz-content-sha256'), 'a PUT is signed too');
  t.match(
    ((await updateDoc(doc, {}, api(401, { error: 'no' }))) as { error: string }).error,
    /deleted/
  );
  t.deepEqual(await readDoc(doc, api(200, { cells: [] })), { cells: [] });
  t.equal(header(3, 'x-doc-key'), doc.key);
  t.equal(await readDoc(doc, api(401, { error: 'no' })), null, 'gone, or not its key');
  t.deepEqual(await deleteDoc(doc, api(204, undefined)), {});
  t.equal(calls[5].init.method, 'DELETE');
  t.deepEqual(await deleteDoc(doc, api(401, { error: 'no' })), {}, 'already gone');
  t.ok((await deleteDoc(doc, api(500, {}))).error);
  t.end();
});

test('pages/routes: the saved plots page (ticket 2632)', t => {
  t.equal(savedHref(), '/saved');
  t.deepEqual(parseRoute('/saved/'), { page: 'saved' });
  t.end();
});

test('pages/privacy: the route and the contact (ticket 2637)', t => {
  t.equal(privacyHref(), '/privacy');
  t.deepEqual(parseRoute('/privacy'), { page: 'privacy' });
  t.match(privacyText(DEFAULT_CONTACT), /open an issue at \[https:\/\/github\.com\//);
  t.match(
    privacyText('owner@example.com'),
    /write to \[owner@example\.com\]\(mailto:owner@example\.com\)/
  );
  t.match(
    privacyText('not a contact'),
    /the person who runs this copy/,
    'neither an address nor a URL'
  );
  t.match(privacyText(null), /public to anyone who has its link/);
  t.end();
});
