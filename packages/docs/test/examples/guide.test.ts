/**
 * The guide page format (D23 A2 G1 and G8, tickets 0833 and 2110): `src/examples/guide.ts`,
 * the guide's place in the corpus helper, its routes, and the rule that a
 * figure has a plot only while it is on screen (G4).
 */
import test from 'tape';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExampleFormatError } from '../../src/examples/load.js';
import {
  GUIDE_KINDS,
  LABEL_MAX,
  SUMMARY_MAX,
  loadGuidePage,
  type GuideTopic,
  type GuidePage,
} from '../../src/examples/guide.js';
import {
  createFigureMounter,
  keepTime,
  figureStart,
  guideIndexGroups,
  sortGuidePages,
} from '../../src/pages/guide.js';
import {
  displayHref,
  guideHref,
  movedHref,
  pageKey,
  parseRoute,
  parseSection,
  sectionHref,
} from '../../src/pages/routes.js';
import { headingId } from '../../src/pages/shell.js';
import { CORPUS_HOMES, corpusFiles, guidePageFiles } from '../corpus-files.js';

const FENCE = '```';

/** A page from frontmatter lines and body lines. */
const page = (front: string[], body: string[]): string =>
  ['---', ...front, '---', ...body].join('\n');

/** The frontmatter of a page titled P: three lines, so a body starts at line 6. */
const P = ['title: P', 'kind: how-to', 'topic: drawing', 'label: L', 'summary: Do a thing'];

const GOOD = page(
  [
    'title: Cells',
    'kind: explanation',
    'topic: drawing',
    'label: L',
    'summary: "How cells read each other"',
    'order: 5',
  ],
  [
    '', // 6
    'Intro.', // 7
    '', // 8
    '## First', // 9
    '', // 10
    'Before one.', // 11
    '', // 12
    `${FENCE}json id=one`, // 13
    '{ "cells": [{ "value": "y = x" }] }',
    FENCE,
    '',
    `${FENCE}json  id=two-b   expectError `, // 17
    '{ "cells": [{ "value": "y = xx" }] }',
    FENCE,
    '',
    'After.',
    '',
  ]
);

function throwsAt(t: test.Test, text: string, line: number, reason: RegExp, msg: string): void {
  try {
    loadGuidePage('guide/p.md', text);
    t.fail(`${msg}: did not throw`);
  } catch (e) {
    t.ok(e instanceof ExampleFormatError, `${msg}: an ExampleFormatError`);
    const err = e as ExampleFormatError;
    t.ok(err.message.startsWith(`guide/p.md:${line}: `), `${msg}: ${err.message}`);
    t.match(err.reason, reason, `${msg}: reason`);
  }
}

test('loadGuidePage: a page with two figures', t => {
  const p = loadGuidePage('guide/cells.md', GOOD);
  t.equal(p.slug, 'cells');
  t.deepEqual(p.meta, {
    title: 'Cells',
    kind: 'explanation',
    topic: 'drawing',
    label: 'L',
    summary: 'How cells read each other',
    order: 5,
  });
  t.deepEqual(
    p.parts.map(part => (part.kind === 'prose' ? part.markdown : `[${part.figure.slug}]`)),
    ['Intro.\n\n## First\n\nBefore one.', '[one]', '[two-b]', 'After.'],
    'prose split around the figures, in order'
  );
  t.deepEqual(
    p.figures.map(f => [f.slug, f.meta.title, f.prose, f.page, f.number, f.meta.expectError]),
    [
      ['one', 'Cells, figure 1', 'Before one.', 'cells', 1, undefined],
      ['two-b', 'Cells, figure 2', '', 'cells', 2, true],
    ],
    'each figure as an example: slug = id, title = page and position, prose = the paragraph before'
  );
  t.deepEqual(p.figures[1].definition, { cells: [{ value: 'y = xx' }] });
  t.equal(p.figures[0].definitionText, '{ "cells": [{ "value": "y = x" }] }', 'text as written');
  t.notOk('script' in p.figures[0], 'no script');
  t.equal(p.parts[1].kind === 'figure' && p.parts[1].figure, p.figures[0], 'the same objects');
  t.end();
});

test('loadGuidePage: size= and show= (ticket 2111)', t => {
  const fig = (info: string) => [`${FENCE}json id=f${info}`, '{ "cells": [] }', FENCE];
  const one = (info: string) => loadGuidePage('guide/p.md', page(P, ['', ...fig(info)])).figures[0];
  t.deepEqual(
    [one('').size, one('').show],
    ['medium', 'cells'],
    'medium, on the cells, by default'
  );
  t.deepEqual(
    [one(' size=small').size, one(' size=large show=json').size, one(' show=json').show],
    ['small', 'large', 'json']
  );
  t.equal(one(' expectError size=small').meta.expectError, true, 'with expectError');
  throwsAt(
    t,
    page(P, ['', ...fig(' size=huge')]),
    9,
    /`size=huge`: `size` must be one of `small`, `medium`, `large`, `tall`/,
    'a bad size'
  );
  throwsAt(
    t,
    page(P, ['', ...fig(' show=code')]),
    9,
    /`show=code`: `show` must be one of `cells`, `json`/,
    'a bad face'
  );
  throwsAt(t, page(P, ['', ...fig(' size=small size=large')]), 9, /one `size`/, 'two sizes');
  throwsAt(t, page(P, ['', ...fig(' show=json show=json')]), 9, /one `show`/, 'two faces');
  t.end();
});

test("pages/guide: where a figure's editors start", t => {
  const text = '{ "cells": [{ "value": "a := 2" }] }';
  const figure = (show: 'cells' | 'json') =>
    loadGuidePage('guide/p.md', page(P, ['', `${FENCE}json id=f show=${show}`, text, FENCE]))
      .figures[0];
  t.equal(figureStart(figure('cells'), { edit: null }), undefined, 'as written, on the cells');
  t.deepEqual(
    figureStart(figure('json'), { edit: null }),
    { mode: 'json', text, definition: { cells: [{ value: 'a := 2' }] } },
    'show=json: the text as written'
  );
  t.deepEqual(
    figureStart(figure('json'), { edit: { mode: 'cells', text: '{ "cells": [] }' } }),
    { mode: 'cells', text: '{ "cells": [] }', definition: { cells: [] } },
    "the reader's edits win over show="
  );
  t.deepEqual(
    figureStart(figure('cells'), { edit: { mode: 'json', text: '{ "cells": [' } }),
    { mode: 'json', text: '{ "cells": [' },
    'a JSON edit that does not parse is kept as typed'
  );
  t.end();
});

test('loadGuidePage: a page with no figures, and CRLF', t => {
  const p = loadGuidePage(
    'x.md',
    page(
      ['title: X', 'kind: tutorial', 'topic: drawing', 'label: L', 'summary: S'],
      ['', 'Only prose.', '']
    ).replace(/\n/g, '\r\n')
  );
  t.deepEqual(p.figures, []);
  t.deepEqual(p.parts, [{ kind: 'prose', markdown: 'Only prose.' }]);
  t.end();
});

test('loadGuidePage: a json fence inside another fence is prose', t => {
  const p = loadGuidePage(
    'x.md',
    page(
      ['title: X', 'kind: reference', 'topic: drawing', 'label: L', 'summary: S'],
      ['', '````markdown', `${FENCE}json`, '{}', FENCE, '````', '']
    )
  );
  t.equal(p.figures.length, 0);
  t.end();
});

test('loadGuidePage: malformed figures fail with file:line', t => {
  const fig = (info: string, json = '{}') => [`${FENCE}json${info}`, json, FENCE];
  throwsAt(t, page(P, ['', ...fig('')]), 9, /needs an id/, 'no id');
  throwsAt(t, page(P, ['', ...fig(' id=')]), 9, /not a slug/, 'an empty id');
  throwsAt(t, page(P, ['', ...fig(' id=Big_One')]), 9, /not a slug/, 'not a slug');
  throwsAt(t, page(P, ['', ...fig(' id=a id=b')]), 9, /one `id`/, 'two ids');
  throwsAt(
    t,
    page(P, ['', ...fig(' id=a expecterror')]),
    9,
    /unknown figure attribute `expecterror`/,
    'an unknown attribute'
  );
  throwsAt(
    t,
    page(P, ['', ...fig(' id=a'), '', ...fig(' id=a')]),
    13,
    /`a` is used twice \(first at line 9\)/,
    'a repeated id'
  );
  throwsAt(t, page(P, ['', ...fig(' id=a', '{ "cells": [ }')]), 10, /invalid JSON/, 'bad JSON');
  throwsAt(t, page(P, ['', ...fig(' id=a', '')]), 9, /is empty/, 'an empty block');
  throwsAt(t, page(P, ['', `${FENCE}json id=a`, '{}']), 9, /never closed/, 'unclosed');
  throwsAt(
    t,
    page(P, ['', ...fig(' id=a'), `${FENCE}js`, 'f();', FENCE]),
    12,
    /no `js` block/,
    'a js block'
  );
  throwsAt(t, page([...P, 'tags: [a]'], []), 7, /unknown frontmatter key `tags`/, 'tags');
  throwsAt(t, page(['order: 1'], []), 1, /title/, 'no title');
  t.end();
});

test('loadGuidePage: a page declares its kind and a summary (D23 G8)', t => {
  const four = /`tutorial`, `how-to`, `explanation`, `reference`/;
  throwsAt(t, page(['title: P', 'summary: S'], []), 1, /missing `kind`/, 'no kind');
  throwsAt(t, page(['title: P', 'summary: S'], []), 1, four, 'no kind: lists the four');
  throwsAt(t, page(['title: P', 'kind: guide', 'summary: S'], []), 3, /`kind` is `guide`/, 'kind');
  throwsAt(t, page(['title: P', 'kind: guide', 'summary: S'], []), 3, four, 'kind: lists the four');
  throwsAt(t, page(['title: P', 'kind: How-to', 'summary: S'], []), 3, four, 'kind is exact');
  throwsAt(t, page(['title: P', 'kind: [how-to]', 'summary: S'], []), 3, four, 'kind is one word');
  const TL = ['topic: drawing', 'label: L'];
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', ...TL], []),
    1,
    /missing a non-empty `summary`/,
    'none'
  );
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', 'summary: S'], []),
    1,
    /missing `topic`/,
    'no topic'
  );
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', 'topic: concepts', 'label: L', 'summary: S'], []),
    4,
    /`topic` is `concepts`: it must be one of `start`, `drawing`/,
    'a topic not on the list'
  );
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', 'topic: drawing', 'summary: S'], []),
    1,
    /missing a non-empty `label`/,
    'no label'
  );
  throwsAt(
    t,
    page(
      [
        'title: P',
        'kind: how-to',
        'topic: drawing',
        `label: ${'x'.repeat(LABEL_MAX + 1)}`,
        'summary: S',
      ],
      []
    ),
    5,
    /`label` is 19 characters: shorten it to 18 or fewer/,
    'a label is a word or two'
  );
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', 'topic: drawing', 'label: L', 'summary: ""'], []),
    6,
    /missing a non-empty `summary`/,
    'an empty summary'
  );
  const long = 'x'.repeat(SUMMARY_MAX + 1);
  throwsAt(
    t,
    page(['title: P', 'kind: how-to', 'topic: drawing', 'label: L', `summary: ${long}`], []),
    6,
    /`summary` is 141 characters: shorten it to 140 or fewer/,
    'a summary over the limit'
  );
  const p = loadGuidePage(
    'p.md',
    page(
      [
        'title: P',
        'kind: how-to',
        'topic: drawing',
        'label: L',
        `summary: ${'x'.repeat(SUMMARY_MAX)}`,
      ],
      []
    )
  );
  t.equal(p.meta.summary.length, SUMMARY_MAX, 'a summary at the limit loads');
  t.deepEqual(
    GUIDE_KINDS.map(
      kind =>
        loadGuidePage(
          'p.md',
          page(['title: P', `kind: ${kind}`, ...TL, 'summary: Why: because'], [])
        ).meta
    ),
    GUIDE_KINDS.map(kind => ({
      title: 'P',
      kind,
      topic: 'drawing',
      label: 'L',
      summary: 'Why: because',
    })),
    'each of the four kinds loads; a summary may hold a colon'
  );
  t.end();
});

test('guide/*.md: every page has a kind and a summary a reader can use', t => {
  const pages = guidePageFiles().map(f => f.page);
  t.ok(pages.length >= 16, `${pages.length} pages load`);
  for (const p of pages) {
    const { summary } = p.meta;
    t.ok([...summary].length <= SUMMARY_MAX, `${p.slug}: at most ${SUMMARY_MAX} characters`);
    t.notOk(
      /\b(ADR|tickets?|D\d+|G\d+)\b/.test(summary),
      `${p.slug}: cites no ADR or ticket (D23 G11)`
    );
    t.notOk(/[`*_[\]]|\.$/.test(summary), `${p.slug}: plain text, no full stop: ${summary}`);
  }
  const kindOf = Object.fromEntries(pages.map(p => [p.slug, p.meta.kind]));
  // A page that will be split takes the kind of the page that keeps its slug.
  for (const [slug, kind] of Object.entries({
    view: 'how-to',
    shaders: 'how-to',
  })) {
    t.equal(kindOf[slug], kind, `${slug} is ${kind}`);
  }
  t.end();
});

/**
 * The page `page`'s matter is on now: itself, or where it went when it
 * left the site too (ticket 2740).
 */
const pageNow = (page: string, kept: ReadonlySet<string>): string =>
  kept.has(page) ? `/guide/${page}` : pageKey(movedHref(guideHref(page)) ?? '');

test("guide/beyond-expressions: the split page's address and sections still land (ticket 2121)", t => {
  const old = guideHref('beyond-expressions');
  t.equal(movedHref(old), guideHref('shaders'), 'the page goes to shaders');
  const pages = new Map(guidePageFiles().map(f => [f.page.slug, f.page]));
  t.notOk(pages.has('beyond-expressions'), 'the old page is gone');
  const sections = (slug: string): Set<string> => {
    const ids = new Set<string>();
    const text = (pages.get(slug)?.parts ?? [])
      .map(p => (p.kind === 'prose' ? p.markdown : ''))
      .join('\n');
    for (const m of text.matchAll(/^#{2,3}\s+(.*)$/gm)) headingId(m[1].replace(/[`*_]/g, ''), ids);
    return ids;
  };
  for (const [section, page] of [
    ['a-shader-cell', 'shaders'],
    ['animation', 'shaders'],
    ['a-function-with-no-gpu-form', 'cpu-functions'],
    ['the-renderer-alone', 'headless'],
    ['evaluation-alone', 'headless'],
  ]) {
    const to = movedHref(sectionHref(old, section)) ?? '';
    const now = pageNow(page, new Set(pages.keys()));
    t.equal(pageKey(to), now, `?s=${section} goes to ${now}`);
    if (!pages.has(page)) continue;
    const id = parseSection(to);
    t.ok(id !== null && sections(page).has(id), `${page} has #${id}`);
  }
  t.equal(
    movedHref(sectionHref(old, 'no-such-section')),
    guideHref('shaders'),
    'any other section lands on the page'
  );
  t.equal(movedHref(guideHref('shaders')), null, 'the new pages did not move');
  t.end();
});

test("guide: the concept pages' old addresses land on a section that exists (ticket 2120)", t => {
  const pages = new Map(guidePageFiles().map(f => [f.page.slug, f.page]));
  const sections = (slug: string): Set<string> => {
    const ids = new Set<string>();
    const text = (pages.get(slug)?.parts ?? [])
      .map(p => (p.kind === 'prose' ? p.markdown : ''))
      .join('\n');
    for (const m of text.matchAll(/^#{2,3}\s+(.*)$/gm)) headingId(m[1].replace(/[`*_]/g, ''), ids);
    return ids;
  };
  for (const old of ['lists-and-sets', 'reading-collections']) {
    t.notOk(pages.has(old), `${old} is gone`);
    t.equal(
      pageKey(movedHref(guideHref(old)) ?? ''),
      pageNow('collections', new Set(pages.keys())),
      `${old} goes where collections went`
    );
  }
  const moved: Array<[string, string, string]> = [
    ['lists-and-sets', 'a-list-of-points-indexed-by-a-slider', 'collections'],
    ['lists-and-sets', 'a-sum-over-a-list', 'collections'],
    ['lists-and-sets', 'conditions-and-local-names', 'collections'],
    ['lists-and-sets', 'two-parameters-a-region-and-its-coordinate-lines', 'collections'],
    ['lists-and-sets', 'curves-are-values', 'values'],
    ['reading-collections', 'a-family-of-lines', 'collections'],
    ['reading-collections', 'two-sets-make-a-lattice', 'collections'],
    ['reading-collections', 'lists-pair-by-position', 'collections'],
    ['reading-collections', 'set-turns-pairs-into-a-product', 'collections'],
    ['reading-collections', 'a-display-expression-reads-the-member', 'collections'],
    ['what-a-cell-draws', 'a-complex-number-is-a-point', 'what-a-cell-draws'],
    ['what-a-cell-draws', 'a-complex-value-as-a-scalar-field', 'complex-fields'],
    ['what-a-cell-draws', 'the-argument', 'complex-fields'],
    ['what-a-cell-draws', 'a-real-value-as-a-complex-field', 'complex-fields'],
    ['what-a-cell-draws', 'a-function-of-x-as-a-scalar-field', 'color-fields'],
    ['what-a-cell-draws', 'contour-levels-that-follow-the-zoom', 'color-fields'],
    ['draw-another-way', 'choose-where-a-field-s-level-lines-fall', 'color-fields'],
    ['color-fields', 'color-a-complex-field', 'complex-fields'],
    ['color-fields', 'draw-a-complex-value-as-a-heatmap', 'complex-fields'],
    ['color-fields', 'choose-where-a-field-s-level-lines-fall', 'color-fields'],
    ['animate', 'set-the-speed-with-a-slider', 'animate'],
    ['piecewise', 'choose-by-light-or-dark', 'display'],
    ['curves', 'corners-and-ends', 'display'],
    ['trajectories', 'the-state-is-a-value', 'values'],
    ['color', 'a-color-is-a-value', 'values'],
    ['drawings', 'drawings-are-values', 'values'],
  ];
  for (const [from, section, page] of moved) {
    const to = movedHref(sectionHref(guideHref(from), section)) ?? '';
    const now = pageNow(page, new Set(pages.keys()));
    t.equal(pageKey(to), now, `${from}?s=${section} goes to ${now}`);
    if (!pages.has(page)) continue;
    const id = parseSection(to);
    t.ok(id !== null && sections(page).has(id), `${page} has #${id}`);
  }
  for (const [old, to] of [
    ['diagnostics', guideHref('editor')],
    ['draw-another-way', guideHref('color-fields')],
    ['painting', sectionHref(displayHref(), 'how-names-are-built')],
  ]) {
    t.notOk(pages.has(old), `${old} is gone`);
    t.equal(movedHref(guideHref(old)), to, `${old} goes to ${to}`);
  }
  t.equal(
    movedHref(sectionHref(guideHref('real-and-complex'), 'a-complex-function-with-real-limits')),
    '/examples/voigt-line-shape',
    'the Faddeeva section went to the gallery'
  );
  t.end();
});

test('guide: every page that left in ticket 2740 lands on a page that exists', t => {
  const slugs = new Set(guidePageFiles().map(f => f.page.slug));
  for (const old of [
    'cells',
    'values',
    'collections',
    'curves',
    'what-a-cell-draws',
    'real-and-complex',
    'definition-and-viewer',
    'cpu-functions',
    'headless',
    'attach-a-layer',
    'first-page',
    'fix-a-cell',
  ]) {
    t.notOk(slugs.has(old), `${old} is gone`);
    const to = movedHref(guideHref(old)) ?? '';
    const r = parseRoute(to);
    t.ok(
      to !== '' &&
        r.page !== 'gallery' &&
        (r.page !== 'guide' || r.slug === null || slugs.has(r.slug)),
      `${old} goes to ${to}`
    );
  }
  t.end();
});

test('corpusFiles: figure ids share the namespace; a broken page is one failing entry', t => {
  const root = mkdtempSync(join(tmpdir(), 'versiera-guide-'));
  try {
    const examples = join(root, 'examples');
    const guide = join(root, 'guide');
    mkdirSync(examples);
    mkdirSync(guide);
    writeFileSync(
      join(examples, 'shared.md'),
      ['---', 'title: S', '---', `${FENCE}json`, '{}', FENCE].join('\n')
    );
    writeFileSync(
      join(guide, 'p.md'),
      ['---', ...P, '---', `${FENCE}json id=shared`, '{}', FENCE].join('\n')
    );
    t.throws(
      () => corpusFiles({ examples, guide }),
      /"shared" is in both examples\/shared\.md and guide\/p\.md#shared/,
      'a figure id that is an example slug throws, naming both'
    );
    writeFileSync(
      join(guide, 'p.md'),
      ['---', ...P, '---', `${FENCE}json`, '{}', FENCE].join('\n')
    );
    const entries = corpusFiles({ examples, guide });
    const broken = entries.find(e => e.home === 'guide');
    t.equal(broken?.slug, 'guide/p', 'the broken page is one entry');
    t.throws(() => broken?.load(), /^ExampleFormatError: guide\/p\.md:8: /, 'its load throws');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  t.ok(CORPUS_HOMES.guide.endsWith('guide'), 'the guide is a home');
  t.end();
});

test('pages/routes: the guide', t => {
  t.deepEqual(parseRoute('#/guide'), { page: 'guide', slug: null });
  t.deepEqual(parseRoute('#/guide/'), { page: 'guide', slug: null });
  t.deepEqual(parseRoute(guideHref('fix-a-cell')), { page: 'guide', slug: 'fix-a-cell' });
  t.equal(guideHref(), '/guide');
  t.equal(guideHref('a b'), '/guide/a%20b');
  t.deepEqual(parseRoute('#/guide/a/b'), { page: 'gallery', tag: null }, 'too deep');
  t.end();
});

const indexPage = (slug: string, topic: GuideTopic, order?: number): GuidePage => ({
  slug,
  meta: {
    title: slug.toUpperCase(),
    kind: 'how-to',
    topic,
    label: slug,
    summary: `About ${slug}`,
    ...(order === undefined ? {} : { order }),
  },
  parts: [],
  figures: [],
});

test('pages/guide: pages sort by topic, then order within the topic, then title', t => {
  const p = indexPage;
  t.deepEqual(
    sortGuidePages([
      p('f', 'reference', 1),
      p('e', 'motion'),
      p('d', 'motion', 30),
      p('c', 'drawing'),
      p('b', 'drawing', 20),
      p('a', 'drawing', 10),
      p('z', 'start', 99),
    ]).map(x => x.slug),
    ['z', 'a', 'b', 'c', 'd', 'e', 'f']
  );
  t.end();
});

test('pages/guide: the index and the sidebar group pages by topic (ticket 2740)', t => {
  const groups = guideIndexGroups([
    indexPage('keys', 'reference'),
    indexPage('move', 'motion'),
    indexPage('second', 'drawing', 20),
    indexPage('first', 'drawing', 10),
    indexPage('lesson', 'start'),
  ]);
  t.deepEqual(
    groups.map(g => [g.topic, g.heading]),
    [
      ['start', 'Start'],
      ['drawing', 'Drawing'],
      ['motion', 'Motion'],
      ['reference', 'Reference'],
    ],
    'the topics with a page, in order'
  );
  t.deepEqual(
    groups.map(g => g.entries.map(e => e.href)),
    [
      ['/guide/lesson'],
      ['/guide/first', '/guide/second'],
      ['/guide/move'],
      ['/language', '/functions', '/display', '/definition', '/api', '/guide/keys'],
    ],
    'pages by order; the references come before a reference page'
  );
  t.deepEqual(
    groups[1].entries[0],
    { href: '/guide/first', title: 'FIRST', label: 'first', summary: 'About first' },
    'a page is its title, its label and its summary'
  );
  t.deepEqual(
    guideIndexGroups([]).map(g => g.topic),
    ['reference'],
    'a topic with no page is not shown'
  );

  const real = guideIndexGroups(guidePageFiles().map(f => f.page));
  t.deepEqual(
    real.map(g => g.topic),
    ['start', 'drawing', 'color', 'motion', 'sharing', 'reference'],
    'every topic has a page'
  );
  const entries = real.flatMap(g => g.entries);
  t.equal(new Set(entries.map(e => e.href)).size, entries.length, 'every page appears once');
  t.equal(entries.length, guidePageFiles().length + 5, 'every guide page and the five references');
  t.equal(new Set(entries.map(e => e.label)).size, entries.length, 'no two labels are the same');
  for (const e of entries) {
    t.ok(e.summary !== '' && [...e.summary].length <= SUMMARY_MAX, `${e.href} has a summary`);
    t.notOk(/\b(ADR|tickets?|D\d+)\b|[`.]$/.test(e.summary), `${e.href}: reader copy`);
    t.ok([...e.label].length <= LABEL_MAX, `${e.href}: a short label`);
  }
  t.end();
});

test('pages/guide: a figure has a plot only while shown (G4)', t => {
  const log: string[] = [];
  const m = createFigureMounter(id => {
    log.push(`mount ${id}`);
    return () => log.push(`destroy ${id}`);
  });
  m.show('a');
  m.show('a');
  m.show('b');
  t.deepEqual(m.mounted(), ['a', 'b'], 'shown twice, mounted once');
  m.hide('a');
  m.hide('a');
  m.hide('never');
  t.deepEqual(m.mounted(), ['b']);
  m.show('a');
  m.destroy();
  t.deepEqual(m.mounted(), []);
  t.deepEqual(log, ['mount a', 'mount b', 'destroy a', 'mount a', 'destroy b', 'destroy a']);
  t.end();
});

test('guide figures: an animation scrolled away and back goes on (ticket 2241)', t => {
  const memory: { time: number | null } = { time: null };
  const plot = () => ({ whenIdle: () => Promise.resolve(), currentTime: 0 });
  const first = plot();
  const leave = keepTime(first, memory);
  t.equal(first.currentTime, 0, 'the first plot starts at 0');
  first.currentTime = 7.5;
  leave();
  const second = plot();
  keepTime(second, memory);
  t.equal(second.currentTime, 7.5, 'the next goes on from there');
  t.end();
});
