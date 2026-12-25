/**
 * The image tests' case list (ticket 0525). The images themselves need a
 * browser (`npm run test:images`, `npm run test:smoke`); this checks,
 * with the unit tests, that `images/cases.json` names only corpus files
 * that exist, that its integration cases draw every stage kind and
 * renderer (D23 A4, ticket 2424), that the pixel suite keeps to its budget
 * (T3, ticket 2429), and that its helpers do what the runner relies on.
 */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusFiles } from './corpus-files.js';
import { RENDERERS, STAGE_KINDS, plannedKinds } from './perf/plan-kinds.js';
import {
  casesForChanges,
  createBudget,
  expandCases,
  mergePatch,
  CASES_PATH,
  smokeCases,
  smokeForChanges,
  type CaseEntry,
  type CasesFile,
  type SmokeChanges,
} from './image-cases.js';

const here = dirname(fileURLToPath(import.meta.url));
// Every home (ticket 0832): fixtures are drawn by slug like examples.
const files = corpusFiles();
const corpus: CaseEntry[] = files.map(f => ({ slug: f.slug, home: f.home }));
const file = JSON.parse(readFileSync(join(here, 'images', 'cases.json'), 'utf8')) as CasesFile;
const entries = (...slugs: string[]): CaseEntry[] =>
  slugs.map(slug => ({ slug, home: 'examples' }));
/** A cases file whose integration cases are `slugs`. */
const integrating = (...slugs: string[]): Record<string, string> =>
  Object.fromEntries(slugs.map(s => [s, 'why']));

/**
 * The pixel suite's budget (D23 A4 T3): the plot's test sheets, their
 * tiles (per sheet and in all) and the docs' integration cases. A little
 * above what epic 2423 left (12 sheets, at most 15 tiles in one, 133 in
 * all; 12 cases); past it, something is consolidated before something is
 * added (ticket 2461).
 */
const BUDGET = { sheets: 14, tilesPerSheet: 16, tiles: 150, integration: 12 };

const CONSOLIDATE =
  'Consolidate before adding: fold the variant into the closest tile, merge near-duplicate tiles, delete a tile that no longer pins anything (a guarded tile is moved or merged, never dropped). A new behavior is a variant in a tile (D23 A4 T2, T3).';

/** The test sheets and their tile counts: `packages/plot/test/sheets/*.json`, less the guard registry. */
function sheetSizes(
  dir = join(here, '..', '..', 'plot', 'test', 'sheets')
): { name: string; tiles: number }[] {
  return readdirSync(dir)
    .filter(f => f.endsWith('.json') && f !== 'guards.json')
    .sort()
    .map(f => ({
      name: f.slice(0, -5),
      tiles: (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { tiles: unknown[] }).tiles.length,
    }));
}

/** Problems with the pixel suite's size, or none. */
function overBudget(sheets: { name: string; tiles: number }[], integration: number): string[] {
  const out: string[] = [];
  if (sheets.length > BUDGET.sheets)
    out.push(
      `${sheets.length} test sheets, budget ${BUDGET.sheets}: merge two sheets (or tiles into an existing sheet) before adding one. ${CONSOLIDATE}`
    );
  for (const s of sheets) {
    if (s.tiles > BUDGET.tilesPerSheet)
      out.push(
        `sheet ${s.name} has ${s.tiles} tiles, budget ${BUDGET.tilesPerSheet} a sheet. ${CONSOLIDATE}`
      );
  }
  const tiles = sheets.reduce((n, s) => n + s.tiles, 0);
  if (tiles > BUDGET.tiles)
    out.push(`${tiles} tiles in all the sheets, budget ${BUDGET.tiles}. ${CONSOLIDATE}`);
  if (integration > BUDGET.integration)
    out.push(
      `${integration} integration cases, budget ${BUDGET.integration}: drop one before adding one. A new behavior is a variant in a test sheet's tile, not an image case (D23 A4 T2, T3).`
    );
  return out;
}

test('image cases: the pixel suite keeps to its budget (D23 A4 T3)', t => {
  const sheets = sheetSizes();
  const integration = Object.keys(file.integration).length;
  const tiles = sheets.reduce((n, s) => n + s.tiles, 0);
  const most = Math.max(...sheets.map(s => s.tiles));
  t.comment(
    `${sheets.length} test sheets, ${tiles} tiles (at most ${most} in one), ${integration} integration cases`
  );
  t.deepEqual(overBudget(sheets, integration), [], 'within the budget');
  t.ok(sheets.length > 0, 'the sheets are found');
  const sheet = (tiles: number) => ({ name: 'x', tiles });
  const many = (n: number, tiles: number) => Array.from({ length: n }, () => sheet(tiles));
  t.equal(overBudget(many(BUDGET.sheets + 1, 1), 0).length, 1, 'one sheet past the budget fails');
  t.match(overBudget(many(BUDGET.sheets + 1, 1), 0)[0]!, /merge/, 'and says to merge first');
  t.match(
    overBudget([sheet(BUDGET.tilesPerSheet + 1)], 0).join(),
    /sheet x has \d+ tiles[\s\S]*fold the variant into the closest tile/,
    'one sheet past its tiles fails, and says to consolidate'
  );
  t.match(
    overBudget(many(10, Math.ceil((BUDGET.tiles + 1) / 10)), 0).join(),
    /tiles in all the sheets, budget/,
    'the tiles in all past the budget fail'
  );
  t.end();
});

test('image cases: cases.json expands over the integration cases only', t => {
  const cases = expandCases(file, corpus);
  const dark = cases.filter(c => !c.state && c.theme === 'dark').map(c => c.example);
  t.deepEqual(
    dark,
    Object.keys(file.integration).sort(),
    'every integration case is a dark case, and nothing else'
  );
  t.deepEqual(
    Object.keys(file.fixtures).sort(),
    corpus
      .filter(e => e.home === 'fixtures')
      .map(e => e.slug)
      .sort(),
    'every fixture is listed with the test that reads it, and no fixture is drawn'
  );
  t.equal(cases.filter(c => c.name.endsWith('.light')).length, file.light.length, 'light cases');
  t.equal(cases.filter(c => c.state).length, file.states.length, 'one case per state');
  for (const c of cases.filter(c => c.state?.values)) {
    t.equal(createBudget(c.state), c.state?.maxCreates ?? 0, `${c.name}: a slider builds nothing`);
  }
  t.end();
});

test('image cases: the integration cases draw every stage kind and renderer (D23 A4 T3)', t => {
  const stages = new Set<string>();
  const drawables = new Set<string>();
  for (const slug of Object.keys(file.integration)) {
    const entry = files.find(f => f.slug === slug);
    t.ok(entry && entry.home !== 'fixtures', `${slug} is a gallery example or a guide figure`);
    t.ok(file.integration[slug]!.length > 20, `${slug} says what it is there for`);
    if (!entry) continue;
    const planned = plannedKinds(entry.load().definition);
    for (const k of planned.stages) stages.add(k);
    for (const d of planned.drawables) drawables.add(d);
  }
  for (const kind of Object.keys(STAGE_KINDS)) t.ok(stages.has(kind), `${kind} is planned`);
  for (const [renderer, uses] of Object.entries(RENDERERS)) {
    if (uses)
      t.ok(
        uses.some(d => drawables.has(d)),
        `${renderer} draws (${uses.join(', ')})`
      );
  }
  t.end();
});

test('image cases: the smoke run draws every entry and makes every move', t => {
  const cases = smokeCases(file, corpus);
  t.deepEqual(
    cases.map(c => c.example),
    corpus.map(e => e.slug).sort(),
    'every gallery example, guide figure and fixture, once'
  );
  const moves = cases.reduce((n, c) => n + (c.moves?.length ?? 0), 0);
  const fromStates = file.states.filter(
    s => (s.values || s.select) && !s.patch && !s.dpr && !s.face
  );
  t.equal(
    moves,
    (file.smoke ?? []).length + fromStates.length,
    'the smoke moves and the states that move'
  );
  for (const c of cases) {
    for (const m of c.moves ?? []) {
      t.equal(createBudget(m), m.maxCreates ?? 0, `${c.name}.${m.name}: a move builds nothing`);
    }
  }
  const bad: CasesFile = {
    ...file,
    smoke: [
      { name: 'patched', example: 'a', patch: { view: {} } },
      { name: 'k', example: 'gone', values: { k: 1 } },
    ],
    states: [],
  };
  t.throws(
    () => smokeCases(bad, entries('a')),
    /patched: sets values or select, and nothing else[\s\S]*no example named "gone"/
  );
  t.end();
});

test('image cases: a case naming no example is an error', t => {
  const bad: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: { absent: 'not in the corpus' },
    fixtures: {},
    light: ['nope'],
    states: [{ name: 'k-1', example: 'gone', values: { k: 1 } }],
    tolerance: { missing: { maxDiffPixels: 5 } },
  };
  t.throws(
    () => expandCases(bad, entries('sine-wave')),
    /"absent"[\s\S]*"nope"[\s\S]*"gone"[\s\S]*"missing"/
  );
  t.end();
});

test('image cases: only integration cases are drawn, with one extra each', t => {
  const corpus: CaseEntry[] = [
    { slug: 'f', home: 'fixtures' },
    { slug: 'g', home: 'examples' },
    { slug: 'h', home: 'guide' },
    { slug: 'i', home: 'examples' },
  ];
  const base: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: { i: 'why' },
    light: [],
    states: [],
    fixtures: { f: 'read by a test' },
  };
  t.deepEqual(
    expandCases(base, corpus).map(c => c.name),
    ['i'],
    'the integration case; not the fixture, the other example or the figure'
  );
  t.throws(
    () => expandCases({ ...base, light: ['g'] }, corpus),
    /light: "g" is not an integration case/
  );
  t.throws(
    () => expandCases({ ...base, fixtures: {} }, corpus),
    /fixtures: "f" is not listed: say which test reads it, or pin its behavior in a test sheet's tile/
  );
  t.throws(
    () =>
      expandCases(
        { ...base, light: ['i'], states: [{ name: 's', example: 'i', values: { k: 1 } }] },
        corpus
      ),
    /integration i: at most one light copy or state/
  );
  t.throws(
    () => expandCases({ ...base, fixtures: { ...base.fixtures, h: 'why' } }, corpus),
    /fixtures: "h" is not a fixture/
  );
  t.end();
});

test('image cases: a state sets the pixel ratio (ticket 1026)', t => {
  const file: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: integrating('a'),
    fixtures: {},
    light: [],
    states: [{ name: 'dpr-2', example: 'a', dpr: 2 }],
  };
  t.deepEqual(
    expandCases(file, entries('a')).map(c => [c.name, c.dpr]),
    [
      ['a', 1],
      ['a.dpr-2', 2],
    ],
    'dpr 1 unless a state sets it; a state may set only dpr'
  );
  t.throws(
    () => expandCases({ ...file, states: [{ name: 'dpr-0', example: 'a', dpr: 0 }] }, entries('a')),
    /dpr is a number from 1 to 4/
  );
  t.throws(
    () => expandCases({ ...file, states: [{ name: 'nothing', example: 'a' }] }, entries('a')),
    /sets none of values, patch, select, dpr and face/
  );
  t.end();
});

test('image cases: a state selects a drawing, and builds nothing (ticket 2314)', t => {
  const state = { name: 'wave', example: 'a', select: { cell: 'wave' } };
  const file: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: integrating('a'),
    fixtures: {},
    light: [],
    states: [state],
  };
  t.deepEqual(
    expandCases(file, entries('a')).map(c => c.name),
    ['a', 'a.wave'],
    'a state may set only select'
  );
  t.equal(createBudget(state), 0, 'and creates no shader module or pipeline');
  t.end();
});

test('image cases: a state captures the JSON face (ticket 2128)', t => {
  const file: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: integrating('a'),
    fixtures: {},
    light: [],
    states: [{ name: 'json-face', example: 'a', face: 'json', theme: 'light' }],
  };
  t.deepEqual(
    expandCases(file, entries('a')).map(c => [c.name, c.theme, c.state?.face]),
    [
      ['a', 'dark', undefined],
      ['a.json-face', 'light', 'json'],
    ],
    'a state may set only face'
  );
  const bad = { ...file, states: [{ name: 'x', example: 'a', face: 'cells' as 'json' }] };
  t.throws(() => expandCases(bad, entries('a')), /face is "json"/);
  t.end();
});

test('image cases: tolerance overrides one case', t => {
  const cases = expandCases(
    {
      defaults: { threshold: 0.02, maxDiffPixels: 0 },
      integration: integrating('a', 'b'),
      fixtures: {},
      light: ['a'],
      states: [],
      tolerance: { 'a.light': { maxDiffPixels: 9 } },
    },
    entries('a', 'b')
  );
  t.deepEqual(
    cases.map(c => [c.name, c.tolerance.maxDiffPixels]),
    [
      ['a', 0],
      ['b', 0],
      ['a.light', 9],
    ]
  );
  t.end();
});

test('image cases: --changed picks every integration case on a source change, else by file', t => {
  const file: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: integrating('a', 'b'),
    fixtures: {},
    light: ['a'],
    states: [],
  };
  const cases = expandCases(file, entries('a', 'b'));
  const paths = new Map([
    ['a', 'packages/docs/examples/a.md'],
    ['b', 'packages/docs/guide/page.md'],
  ]);
  const names = (changed: string[]) =>
    casesForChanges(cases, changed, paths).cases.map(c => c.name);
  t.deepEqual(
    names(['packages/plot/src/render/webgpu/points.ts']),
    ['a', 'b', 'a.light'],
    'plot source'
  );
  t.deepEqual(names(['packages/docs/src/pages/example.ts']), ['a', 'b', 'a.light'], 'docs source');
  t.deepEqual(names(['packages/docs/examples/a.md']), ['a', 'a.light'], "an entry's file");
  t.deepEqual(names(['packages/docs/test/images/b.png']), ['b'], 'a baseline');
  t.deepEqual(
    names(['docs/conventions.md', 'packages/plot/test/sheets/lines.json']),
    [],
    'nothing drawn'
  );
  t.equal(
    casesForChanges(cases, ['packages/core/src/cas/simplify.ts'], paths).because,
    'packages/core/src/cas/simplify.ts',
    'says which file'
  );
  t.end();
});

test('image cases: the smoke run --changed draws what a change can move (ticket 2470)', t => {
  const file: CasesFile = {
    defaults: { threshold: 0.02, maxDiffPixels: 0 },
    integration: {},
    fixtures: {},
    light: [],
    states: [],
    smoke: [{ name: 'k', example: 'c', values: { k: 2 } }],
  };
  const cases = smokeCases(file, entries('a', 'b', 'c', 'd'));
  const kinds: Record<string, string[] | null> = {
    a: ['explicit-curve'],
    b: ['scalar-field', 'point'],
    c: ['complex-field'],
    d: null,
  };
  const inputs = (moved: string[] | null = ['c']): SmokeChanges => ({
    files: new Map([
      ['a', 'packages/docs/examples/a.md'],
      ['b', 'packages/docs/guide/page.md'],
      ['c', 'packages/docs/guide/page.md'],
      ['d', 'packages/docs/fixtures/d.md'],
    ]),
    renderers: { points: ['point', 'point-set'], 'axes-renderer': null },
    drawables: slug => (kinds[slug] ? new Set(kinds[slug]) : null),
    movedEntries: () => (moved ? new Set(moved) : null),
  });
  const names = (changed: string[], moved?: string[] | null) =>
    smokeForChanges(cases, changed, inputs(moved)).cases.map(c => c.name);
  t.deepEqual(names(['packages/docs/examples/a.md']), ['a'], "an entry's file");
  t.deepEqual(names(['packages/docs/guide/page.md']), ['b', 'c'], 'a guide page: its figures');
  t.deepEqual(
    names(['packages/plot/src/render/webgpu/points.ts']),
    ['b', 'd'],
    'a renderer: the entries that plan to its drawables, and those not planned'
  );
  t.deepEqual(
    names(['packages/plot/src/render/webgpu/axes-renderer.ts']),
    ['a', 'b', 'c', 'd'],
    'a renderer every plot draws with: every entry'
  );
  t.deepEqual(
    names(['packages/plot/src/render/webgpu/pick.ts']),
    ['a', 'b', 'c', 'd'],
    'a renderer file no drawable is listed for: every entry'
  );
  t.deepEqual(names([CASES_PATH]), ['c'], 'the cases file: the entries whose moves changed');
  t.deepEqual(names([CASES_PATH], null), ['a', 'b', 'c', 'd'], 'and every entry when unknown');
  t.deepEqual(names(['packages/core/src/cas/simplify.ts']), ['a', 'b', 'c', 'd'], 'math source');
  t.deepEqual(names(['docs/conventions.md', 'tickets/2470-x.md']), [], 'nothing drawn');
  t.deepEqual(
    smokeForChanges(
      cases,
      ['packages/docs/examples/a.md', 'docs/x.md', 'packages/docs/fixtures/d.md'],
      inputs()
    ).because,
    ['packages/docs/examples/a.md', 'packages/docs/fixtures/d.md'],
    'says which files'
  );
  t.end();
});

test('image cases: mergePatch', t => {
  const definition = {
    view: { 'x-range': [-1, 1], 'y-range': [0, 1] },
    cells: [{ value: 'y = x' }, { value: 'k := 1', slider: { min: 0, max: 2 } }],
  };
  t.deepEqual(
    mergePatch(definition, {
      view: { 'x-range': [-2, 2], 'y-range': null },
      cells: { 0: { display: { 'line-color': 'red' } } },
    }),
    {
      view: { 'x-range': [-2, 2] },
      cells: [
        { value: 'y = x', display: { 'line-color': 'red' } },
        { value: 'k := 1', slider: { min: 0, max: 2 } },
      ],
    },
    'objects merge, null deletes, arrays replace, numeric keys edit an entry'
  );
  t.deepEqual(definition.cells[0], { value: 'y = x' }, 'the target is not changed');
  t.throws(() => mergePatch(definition, { cells: { 5: {} } }), /no entry 5/);
  t.end();
});
