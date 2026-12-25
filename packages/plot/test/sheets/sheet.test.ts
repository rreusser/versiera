/**
 * Ticket 2425: the test sheets without a browser. Every sheet in this
 * directory parses, covers files that exist and has a baseline; the
 * layout, `--changed`'s choice and the split across browsers.
 */
import test from 'tape';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAPTION_HEIGHT,
  GAP,
  GUARDS_FILE,
  baselineName,
  guardProblems,
  isSheetFile,
  parseSheet,
  selectSheets,
  sheetLayout,
  sheetThemes,
  sheetsForChanges,
  splitTiles,
  type Sheet,
} from './sheet.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..');

const sheets: Sheet[] = readdirSync(here)
  .filter(isSheetFile)
  .map(f => parseSheet(f.slice(0, -5), JSON.parse(readFileSync(join(here, f), 'utf8'))));

const tile = { caption: 'a', definition: { cells: [{ value: 'y = x' }] } };

test('sheets: every sheet parses, covers files that exist, and has its baselines', t => {
  t.ok(
    sheets.some(s => s.name === 'lines'),
    'the lines sheet is there'
  );
  for (const sheet of sheets) {
    for (const entry of sheet.covers) {
      t.ok(existsSync(join(repoRoot, entry)), `${sheet.name} covers ${entry}, which exists`);
    }
    for (const theme of sheetThemes(sheet)) {
      const png = join(here, 'images', `${baselineName(sheet, theme)}.png`);
      t.ok(existsSync(png), `${sheet.name} has images/${baselineName(sheet, theme)}.png`);
    }
  }
  t.end();
});

test('sheets: a sheet file names every problem it has', t => {
  t.throws(
    () => parseSheet('x', { title: 'X', covers: [], tiles: [], colour: 1 }),
    /covers[\s\S]*tiles[\s\S]*unknown key "colour"|unknown key "colour"[\s\S]*covers/
  );
  t.throws(
    () => parseSheet('x', { title: 'X', covers: ['a/'], tiles: [tile, tile] }),
    /caption "a" appears twice/
  );
  t.throws(
    () => parseSheet('x', { title: 'X', covers: ['a/'], tiles: [{ ...tile, steps: 2 }] }),
    /steps needs moves/
  );
  t.throws(
    () =>
      parseSheet('x', {
        title: 'X',
        covers: ['a/'],
        tiles: [{ ...tile, dpr: 3, select: { cell: 1 } }],
      }),
    /dpr, 1 or 2[\s\S]*select, /
  );
  t.doesNotThrow(
    () =>
      parseSheet('x', {
        title: 'X',
        covers: ['a/'],
        tiles: [{ ...tile, dpr: 2, select: { cell: 'c', member: 1 }, maxCreates: 0 }],
      }),
    'dpr 2, and a selection with its budget'
  );
  const s = parseSheet('x', { title: 'X', covers: ['a/'], tiles: [tile] });
  t.deepEqual([s.theme, s.columns, s.size, s.pick], ['dark', 3, [400, 300], false], 'defaults');
  t.end();
});

test('sheets: the layout puts each caption over its plot, in a grid', t => {
  const s = parseSheet('x', {
    title: 'X',
    covers: ['a/'],
    columns: 2,
    size: [200, 100],
    tiles: ['a', 'b', 'c'].map(caption => ({ ...tile, caption })),
  });
  const layout = sheetLayout(s);
  t.equal(layout.width, GAP + 2 * (200 + GAP));
  t.equal(layout.height, GAP + 2 * (CAPTION_HEIGHT + 100 + GAP));
  t.deepEqual(layout.tiles[2]!.plot, {
    x: GAP,
    y: GAP + CAPTION_HEIGHT + 100 + GAP + CAPTION_HEIGHT,
    width: 200,
    height: 100,
  });
  t.end();
});

test('sheets: --changed picks the sheets covering a changed file, and says why', t => {
  const lines = parseSheet('lines', {
    title: 'Lines',
    covers: ['packages/plot/src/render/webgpu/data-lines.ts', 'packages/core/src/evaluator/'],
    tiles: [tile],
  });
  const fields = parseSheet('fields', {
    title: 'F',
    covers: ['packages/plot/src/x.ts'],
    tiles: [tile],
  });
  const pick = (changed: string[]) =>
    sheetsForChanges([lines, fields], changed).map(p => `${p.sheet.name}: ${p.because}`);
  t.deepEqual(pick(['packages/plot/src/render/webgpu/data-lines.ts']), [
    'lines: packages/plot/src/render/webgpu/data-lines.ts',
  ]);
  t.deepEqual(pick(['packages/core/src/evaluator/sample-curve.ts']), [
    'lines: packages/core/src/evaluator/sample-curve.ts',
  ]);
  t.deepEqual(pick(['packages/plot/test/sheets/lines.json']), [
    'lines: packages/plot/test/sheets/lines.json',
  ]);
  t.deepEqual(pick(['README.md']), [], 'nothing covered');
  t.deepEqual(pick(['packages/plot/test/sheets/run.ts']).length, 2, 'the harness runs them all');
  t.deepEqual(
    pick(['packages/plot/src/declarative/properties.ts']).length,
    2,
    'and so do the declared defaults'
  );
  t.deepEqual(
    selectSheets([lines, fields], ['line'], null).sheets.map(s => s.name),
    ['lines'],
    'a word in the name'
  );
  t.end();
});

test('sheets: a sheet splits across browsers, two tiles a page at least', t => {
  t.deepEqual(splitTiles(5, 4), [[0, 3], [1, 4], [2]]);
  t.deepEqual(splitTiles(5, 1), [[0, 1, 2, 3, 4]]);
  t.end();
});

test('sheets: a guard is a ticket number on a tile whose pins says what broke', t => {
  const pins = 'A level crossed along the other axis was once taken for a touch.';
  t.doesNotThrow(
    () =>
      parseSheet('x', { title: 'X', covers: ['a/'], tiles: [{ ...tile, pins, guard: '2432' }] }),
    'a guard with its sentence'
  );
  t.throws(
    () => parseSheet('x', { title: 'X', covers: ['a/'], tiles: [{ ...tile, pins, guard: 2432 }] }),
    /guard, a ticket number as a string/
  );
  t.throws(
    () => parseSheet('x', { title: 'X', covers: ['a/'], tiles: [{ ...tile, guard: '2432' }] }),
    /pins says what broke/,
    'no pins'
  );
  t.throws(
    () =>
      parseSheet('x', {
        title: 'X',
        covers: ['a/'],
        tiles: [{ ...tile, pins: 'Dashes.', guard: '2432' }],
      }),
    /pins says what broke/,
    'a pins too short to say what broke'
  );
  t.end();
});

test('sheets: every guard in guards.json is on exactly one tile, and every tile guard is listed', t => {
  const registry = JSON.parse(readFileSync(join(here, GUARDS_FILE), 'utf8')) as Record<
    string,
    string
  >;
  for (const [id, what] of Object.entries(registry)) {
    t.ok(/^\d+$/.test(id) && typeof what === 'string' && what.length > 0, `guard ${id}: ${what}`);
  }
  t.deepEqual(guardProblems(sheets, registry), [], 'the registry and the tiles agree');

  const guarded = (guard: string) => ({ ...tile, caption: guard, pins: 'x', guard });
  const a = { name: 'a', tiles: [guarded('1'), guarded('2')] };
  const b = { name: 'b', tiles: [guarded('2'), guarded('3')] };
  const problems = guardProblems([a, b], { '1': 'one', '2': 'two', '4': 'four' });
  t.equal(problems.length, 3, 'a duplicate, a dropped guard and an unlisted one');
  t.match(problems.join('\n'), /guard 2 is on 2 tiles/);
  t.match(
    problems.join('\n'),
    /guard 4 \(four\) is on no tile[\s\S]*owner/,
    'dropping is the owner’s'
  );
  t.match(problems.join('\n'), /guard 3 on b tile 2 "3" is not in guards\.json/);
  t.end();
});
