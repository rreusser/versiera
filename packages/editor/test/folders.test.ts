/**
 * Folders in the cell editor (D61 F5, F6), headless: the list as
 * written, each move, ungroup and delete, where a drop lands, and the
 * style panel's rows over several cells. The rows on the page are
 * checked by `test:editor-layout`.
 */
import test from 'tape';
import { DISPLAY_PROPERTIES } from '@versiera/plot/internals';
import {
  cardSummary,
  type CellsEditor,
  type CellsPlot,
  connectCellsEditor,
  createCellsEditor,
  diagnosticPlace,
  dropItems,
  dropTarget,
  followLiterals,
  placeOf,
  type StyleSection,
  styleSections,
  styleWrites,
  switchState,
  toDocument,
  visibleKeys,
  type WrittenDocument,
  writtenList,
} from '../src/main.js';

/** `a, [b c], d, (e), f`: an open folder `[…]` and a closed one `(…)`. */
const listed = () => ({
  view: { 'x-range': [-1, 1] },
  cells: [
    { id: 'a', value: 'y = x' },
    {
      folder: 'Open',
      cells: [
        { id: 'b', value: 'y = 2 * x' },
        { id: 'c', value: 'k := 3' },
      ],
    },
    { id: 'd', value: 'y = 3 * x' },
    { collapsed: true, folder: 'Shut', cells: [{ id: 'e', value: 'y = 4 * x' }] },
    { id: 'f', text: 'a note' },
  ],
  display: { 'line-width': 2 },
});

/** The list in short, as above. */
function brief(d: WrittenDocument): string {
  const ids = (cells: readonly unknown[]) =>
    cells.map(c => (c as { id?: string }).id ?? '*').join(' ');
  return d.cells
    .map(c => {
      if (!('folder' in c)) return ids([c]);
      const inner = ids((c.cells ?? []) as unknown[]);
      return c.collapsed === true ? `(${inner})` : `[${inner}]`;
    })
    .join(' ');
}
const make = (definition: unknown = listed()) => {
  const ed = createCellsEditor({ definition, debounce: 0 });
  const sent: WrittenDocument[] = [];
  ed.onDefinition(d => sent.push(d));
  return { ed, sent };
};
const folderKeys = (ed: CellsEditor) =>
  ed.entries().flatMap(e => (e.kind === 'folder' ? [e.key] : []));

test('folders: a document is read and written back unchanged', t => {
  const bare = {
    cells: [
      { value: 'y = x' },
      { folder: '' },
      { id: 'mine', cells: [], folder: 'Empty', collapsed: false },
      { folder: 'Odd', cells: [{ text: 'n' }, { value: 'k := 1' }], value: 'kept' },
    ],
  };
  for (const d of [listed(), bare]) {
    const { ed, sent } = make(d);
    t.equal(JSON.stringify(ed.definition()), JSON.stringify(d), 'the same, key order included');
    t.equal(sent.length, 0, 'and nothing is emitted');
  }
  const { ed } = make();
  t.deepEqual(
    ed.cells().map(c => c.id),
    ['a', 'b', 'c', 'd', 'e', 'f'],
    'the cells are the flat list'
  );
  ed.editValue('b', 'y = 5 * x');
  t.equal((ed.definition().cells[1].cells as { value: string }[])[0].value, 'y = 5 * x');
  const refused = [
    { folder: 3 },
    { folder: '', id: 3 },
    { folder: '', cells: {} },
    { folder: '', cells: [{ folder: '' }] },
    { folder: '', cells: [{ value: 3 }] },
  ];
  for (const f of refused)
    t.ok('reason' in toDocument({ cells: [f] }), `left to the JSON tab: ${JSON.stringify(f)}`);
  t.end();
});

test('folders: a step goes in, out, and over a closed folder', t => {
  const { ed, sent } = make();
  const walk = (id: string, delta: number, n: number) =>
    Array.from({ length: n }, () => {
      ed.move(id, delta);
      return brief(ed.definition());
    });
  t.deepEqual(walk('a', 1, 7), [
    '[a b c] d (e) f',
    '[b a c] d (e) f',
    '[b c a] d (e) f',
    '[b c] a d (e) f',
    '[b c] d a (e) f',
    '[b c] d (e) a f',
    '[b c] d (e) f a',
  ]);
  t.equal(sent.length, 7, 'one definition a step');
  t.equal(ed.move('a', 1), false, 'the end stays');
  t.equal(sent.length, 7, 'and emits nothing');
  t.deepEqual(walk('a', -1, 7).at(-1), 'a [b c] d (e) f', 'and back the same way');
  const [open] = folderKeys(ed);
  ed.move(open, 1);
  t.equal(brief(ed.definition()), 'a d [b c] (e) f', 'a folder moves with its cells');
  ed.move(open, 1);
  t.equal(brief(ed.definition()), 'a d (e) [b c] f', 'and steps over another');
  t.equal(ed.move('a', -1), false, 'the first row stays');
  t.end();
});

test('folders: drops, copies and adds land in their place', t => {
  const { ed, sent } = make();
  const [open, shut] = folderKeys(ed);
  t.equal(ed.moveTo('a', { folder: shut, index: 1 }), true);
  t.equal(brief(ed.definition()), '[b c] d (e a) f', 'into a closed folder, which stays closed');
  t.equal(ed.moveTo('b', { folder: open, index: 0 }), false, 'where it was');
  ed.moveTo(shut, { folder: null, index: 0 });
  t.equal(brief(ed.definition()), '(e a) [b c] d f');
  t.equal(sent.length, 2, 'one definition a drop');

  const copy = ed.duplicate(open, { folder: null, index: 2 });
  t.equal(brief(ed.definition()), '(e a) [b c] [* *] d f', 'a copy has no written ids');
  t.equal(sent.length, 3, 'one definition a copy');
  t.ok(copy !== null && copy !== open, 'and its own key');
  t.equal(new Set(ed.cells().map(c => c.id)).size, 8, 'every row key differs');
  ed.add({ folder: shut, index: 2 }, { id: 'g', text: '' });
  ed.add(undefined, { id: 'h' });
  t.equal(brief(ed.definition()), '(e a g) [b c] [* *] d f h', 'added in a folder, and at the end');
  const key = ed.addFolder();
  t.deepEqual(ed.definition().cells.at(-1), { folder: '', cells: [] }, 'an empty, open folder');
  ed.renameFolder(key, 'New');
  t.equal(ed.definition().cells.at(-1)?.folder, 'New');
  t.end();
});

test('folders: open and close, ungroup, delete and put back', t => {
  const { ed, sent } = make();
  const before = JSON.stringify(ed.definition());
  const [open] = folderKeys(ed);
  t.deepEqual(visibleKeys(ed.entries()).length, 7, 'a closed folder shows its row alone');
  ed.setCollapsed(open, true);
  t.equal(sent.at(-1)?.cells[1].collapsed, true, 'written');
  ed.setCollapsed(open, false);
  t.equal(JSON.stringify(ed.definition()), before, 'and removed again');

  const out = ed.removeFolder(open);
  t.equal(brief(ed.definition()), 'a d (e) f', 'the cells go with it');
  if (out) ed.restoreFolder(out.folder, out.index);
  t.equal(JSON.stringify(ed.definition()), before, 'undo puts all of it back');
  t.deepEqual(folderKeys(ed)[0], open, 'with its key');

  const n = sent.length;
  ed.ungroup(open);
  t.equal(brief(ed.definition()), 'a b c d (e) f', 'ungrouped in place');
  t.equal(sent.length, n + 1, 'one definition');

  const made = ed.foldCell('b');
  t.equal(brief(ed.definition()), 'a [b] c d (e) f', 'a cell is put in a folder where it is');
  t.deepEqual([sent.length, ed.foldCell('b')], [n + 2, null], 'one definition; not twice');
  if (made) ed.ungroup(made);
  t.equal(brief(ed.definition()), 'a b c d (e) f', 'and ungroup takes it back');

  const place = placeOf(ed.entries(), 'e');
  const cell = ed.remove('e')?.cell;
  t.equal(brief(ed.definition()), 'a b c d () f', 'a folder may be empty');
  if (place && cell) ed.add(place, cell);
  t.equal(brief(ed.definition()), 'a b c d (e) f', 'a deleted cell goes back into its folder');
  t.end();
});

test('folders: a diagnostic is placed by its path as written', t => {
  const { ed } = make();
  const all = [
    { severity: 'error' as const, message: 'one', path: ['cells', 1, 'cells', 1, 'value'] },
    { severity: 'error' as const, message: 'two', path: ['cells', 3, 'collapsed'] },
    {
      severity: 'warning' as const,
      message: 'three',
      cellId: 'e',
      path: ['cells', 3, 'cells', 0, 'display', 'line-color'],
    },
    { severity: 'error' as const, message: 'four', path: ['view', 'aspect'] },
  ];
  ed.setDiagnostics(all);
  const { byCell, byFolder, other } = ed.diagnostics();
  t.deepEqual([...byCell.keys()], ['c', 'e'], 'to the cell');
  t.deepEqual(byCell.get('e')?.[0].path, ['cells', 4, 'display', 'line-color'], 'flat inside');
  t.deepEqual([...byFolder], [[folderKeys(ed)[1], [all[1]]]], 'to the folder');
  t.deepEqual(
    other.map(d => d.message),
    ['four']
  );
  t.deepEqual(
    all.map(d => diagnosticPlace(d, listed().cells)),
    ['k', 'folder “Shut” collapsed', 'cell 5 display.line-color', 'view.aspect'],
    'named for the reader, cells by their number in the flat list'
  );
  t.end();
});

test('folders: where a drop lands', t => {
  const { ed } = make();
  const [open, shut] = folderKeys(ed);
  // Rows 20 tall: a 0, Open 20, b 40, c 60, adders 80, d 100, Shut 120, f 140.
  const tops: Record<string, number> = {
    a: 0,
    [open]: 20,
    b: 40,
    c: 60,
    d: 100,
    [shut]: 120,
    f: 140,
  };
  const span = (key: string, part: 'row' | 'end') => {
    const top = part === 'end' ? 80 : tops[key];
    return { top, bottom: top + 20 };
  };
  const at = (dragged: string, y: number, copy = false) => {
    const folder = dragged === open || dragged === shut;
    const target = dropTarget(dropItems(ed.entries(), copy ? null : dragged, folder, span), y);
    const { folder: f, index } = target?.place ?? { folder: null, index: -1 };
    return `${f === open ? 'open ' : f === shut ? 'shut ' : ''}${index}${target?.into ? ' lit' : ''}`;
  };
  t.equal(at('f', 25), '1', 'above the folder');
  t.equal(at('f', 35), 'open 0', 'below its title');
  t.equal(at('f', 55), 'open 1', 'between its rows');
  t.equal(at('f', 95), 'open 2', 'on its adders: the end');
  t.equal(at('f', 101), '2', 'below them: after it');
  t.equal(at('f', 130), 'shut 1 lit', 'on a closed folder: its end');
  t.equal(at('f', 121), '3', 'its top edge is above it');
  t.equal(at('a', 139), '3', 'and its bottom edge below');
  t.equal(at('a', 500), '4', 'past the end');
  t.equal(at('b', 65), 'open 0', 'the list is without the dragged row');
  t.equal(at('b', 65, true), 'open 1', 'a copy lands among all of them');
  t.equal(at(shut, 30), '1', 'a folder lands before another');
  t.equal(at(shut, 90), '2', 'or after it, never in it');
  t.equal(at(open, 135), '3', 'a closed one the same');
  t.equal(dropTarget([], 5), null, 'an empty list takes nothing');
  t.end();
});

test('folders: what reads a list, or follows the plot, sees the cells in them', t => {
  const d = {
    cells: [
      { folder: 'F', cells: [{ text: 'n' }, { value: 'k := 3', slider: { min: 0, max: 5 } }] },
      { text: 'm' },
    ],
  };
  t.equal(writtenList(d.cells).cells.length, 3);
  const { ed } = make({
    cells: [
      { value: 'y = x' },
      { folder: 'F', cells: [{ id: 'P', value: 'P := (1, 2)', editable: true }] },
    ],
  });
  const snapshot = {
    cells: [{ value: 'y = x' }, { folder: 'F', cells: [{ value: 'P := (3, 4)' }] }],
  };
  followLiterals(ed, { snapshot: () => snapshot } as unknown as CellsPlot);
  t.equal(ed.cells()[1].value, 'P := (3, 4)', 'a dragged point in a folder is followed');
  t.end();
});

// ---- The style panel over several cells (F6) ----

const properties = (kind: string) =>
  DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties ?? [];
const drawings: Record<string, [drawnAs: string, kind: string]> = {
  line: ['line', 'explicit2D'],
  point: ['point', 'points'],
  text: ['text', 'text'],
};
/** The sections of cells given as `[drawing, display]`, ids `c0`, `c1`, … */
const sectionsOf = (
  cells: [keyof typeof drawings, Record<string, unknown>][],
  plotDisplay: Record<string, unknown> = {},
  diagnostics: Parameters<typeof styleSections>[0][0]['input']['diagnostics'] = []
): StyleSection[] =>
  styleSections(
    cells.map(([as, display], index) => {
      const [drawnAs, kind] = drawings[as];
      return {
        id: `c${index}`,
        input: {
          index,
          display,
          plotDisplay,
          description: {
            drawnAs,
            reason: '',
            displayTypes: [drawnAs],
            properties: properties(kind),
          },
          diagnostics,
          support: { properties: DISPLAY_PROPERTIES },
        },
      };
    })
  );
const rowOf = (s: StyleSection, name: string) => s.rows.find(r => r.name === name);

test('folder style: a row shows what the cells share', t => {
  const width = (displays: Record<string, unknown>[], plotDisplay?: Record<string, unknown>) => {
    const cells = displays.map(d => ['line', d] as ['line', Record<string, unknown>]);
    const r = rowOf(sectionsOf(cells, plotDisplay)[0], 'line-width');
    return [r?.value, r?.source, r?.inheritedText === 'mixed', r?.written];
  };
  const w = (v: unknown) => ({ 'line-width': v });
  t.deepEqual(width([w(3), w(3)]), [3, 'cell', false, 2], 'the same value');
  t.deepEqual(width([w('1 + x'), w('1 + x')])[0], '1 + x', 'the same text');
  t.deepEqual(width([{}, {}]), [undefined, 'default', false, 0], 'the same default');
  t.deepEqual(width([{}, {}], w(5)), [undefined, 'plot', false, 0], "the plot's");
  t.deepEqual(width([w(3), w(4)]), [undefined, 'mixed', true, 2], 'two values');
  t.deepEqual(width([w(3), {}]), [undefined, 'mixed', true, 1], 'one value');
  t.end();
});

test('folder style: sections, and what is left out', t => {
  const sections = sectionsOf([
    ['point', { type: 'point' }],
    ['text', {}],
    ['point', { 'point-drags': ['a'] }],
    ['line', {}],
  ]);
  t.deepEqual(
    sections.map(s => s.title),
    ['Points · 2', 'Text · 1', 'Line · 1'],
    'by type, in the order each first appears'
  );
  const names = sections.flatMap(s => s.rows.map(r => r.name));
  for (const own of ['type', 'axes', 'point-drags', 'numbers'])
    t.notOk(names.includes(own), `no ${own}`);
  t.equal(new Set(sections[0].rows.map(r => r.name)).size, sections[0].rows.length, 'no row twice');
  t.end();
});

test('folder style: a change goes to each cell that has the property', t => {
  const [lines] = sectionsOf([
    ['line', { 'line-width': 3 }],
    ['line', {}],
    ['point', {}],
  ]);
  const row = rowOf(lines, 'line-width');
  t.deepEqual(styleWrites(row, 2), [
    { id: 'c0', name: 'line-width', value: 2 },
    { id: 'c1', name: 'line-width', value: 2 },
  ]);
  t.deepEqual(
    styleWrites(row, undefined),
    [{ id: 'c0', name: 'line-width', value: undefined }],
    'and clearing to each that writes it'
  );
  const { ed, sent } = make();
  ed.setDisplays([
    { id: 'a', name: 'line-width', value: 4 },
    { id: 'b', name: 'line-width', value: 4 },
  ]);
  t.equal(sent.length, 1, 'one definition for all');
  t.deepEqual(
    ed.cells().map(c => (c.display as Record<string, unknown> | undefined)?.['line-width']),
    [4, 4, undefined, undefined, undefined, undefined]
  );
  ed.setAllHidden(['a', 'b'], true);
  t.equal(sent.length, 2, 'the eye too');
  t.deepEqual(ed.cells()[1].display, { 'line-width': 4, visible: false });
  ed.setAllHidden(['a', 'b'], false);
  t.deepEqual(ed.cells()[0].display, { 'line-width': 4 });
  t.end();
});

test('folder style: the switch is on, off or between', t => {
  const stateOf = (...opacity: (number | undefined)[]) => {
    const [s] = sectionsOf(
      opacity.map(o => ['point', o === undefined ? {} : { 'point-halo-opacity': o }])
    );
    const group = rowOf(s, 'point-halo-opacity')?.group;
    const rows = s.rows.filter(r => r.group === group);
    return { now: switchState(rows), summary: cardSummary(rows) };
  };
  const off = stateOf(0, 0);
  t.equal(off.now?.state, 'off');
  t.equal(off.summary.off, true);
  t.deepEqual(
    off.now?.writes.map(w => w.id),
    ['c0', 'c1'],
    'a click turns every one on'
  );
  const on = stateOf(0.5, 0.8);
  t.equal(on.now?.state, 'on');
  t.deepEqual(
    on.now?.writes.map(w => [w.id, w.value]),
    [
      ['c0', 0],
      ['c1', 0],
    ],
    'a click turns every one off'
  );
  const mixed = stateOf(0.5, 0);
  t.equal(mixed.now?.state, 'mixed');
  t.deepEqual(
    mixed.now?.writes.map(w => [w.id, w.value, w.from]),
    [['c0', 0, 0.5]],
    'a click on a mixed one turns off those that are on'
  );
  t.notOk(mixed.summary.off);
  t.match(mixed.summary.text, /mixed/, 'and the summary says so');
  t.end();
});

test('folder style: a problem on one cell marks the row', t => {
  const [s] = sectionsOf(
    [
      ['line', { 'line-width': 'bad(' }],
      ['line', {}],
    ],
    {},
    [{ severity: 'error', message: 'no', path: ['cells', 0, 'display', 'line-width'] }]
  );
  t.match(rowOf(s, 'line-width')?.reported ?? '', /^1 of 2 cells reports/);
  t.equal(rowOf(s, 'line-width')?.invalid, undefined, 'explained in the cell’s own panel');
  t.end();
});

test('2680: folder style: a problem every cell has is stated on the row', t => {
  const bad = (i: number) => ({
    severity: 'error' as const,
    message: 'no such color',
    path: ['cells', i, 'display', 'line-color'],
  });
  const [s] = sectionsOf(
    [
      ['line', { 'line-color': 'b' }],
      ['line', { 'line-color': 'b' }],
    ],
    {},
    [bad(0), bad(1)]
  );
  t.equal(rowOf(s, 'line-color')?.invalid, 'no such color');
  t.equal(rowOf(s, 'line-color')?.reported, undefined);
  t.end();
});

test('2681: hiding a folder writes its own `visible` and no cell’s', t => {
  const cells = [
    { id: 'a', value: 'y = x', display: { visible: false } },
    { id: 'b', value: 'y = 2 * x' },
  ];
  const definition = { cells: [{ folder: 'Lines', cells }] };
  const ed = createCellsEditor({ definition, debounce: 0 });
  const folder = ed.entries().find(e => e.kind === 'folder');
  const key = folder?.kind === 'folder' ? folder.key : '';
  ed.setFolderHidden(key, true);
  t.deepEqual(ed.definition(), { cells: [{ folder: 'Lines', visible: false, cells }] });
  ed.setFolderHidden(key, false);
  t.deepEqual(ed.definition(), definition, 'shown again, as it was');
  ed.destroy();
  t.end();
});

test('no value is asked for in a closed folder, until it is opened (ticket 2806)', t => {
  const ed = createCellsEditor({ definition: listed(), debounce: 0 });
  let asked: string[] = [];
  const among = new Set<string>();
  const plot = {
    set() {},
    setValue() {},
    getValue: () => undefined,
    diagnostics: () => [],
    describe(id: string, options?: { value?: boolean; among?: readonly string[] }) {
      if (options?.value) asked.push(id);
      for (const other of options?.among ?? []) among.add(other);
      return { type: 'number', ...(options?.value ? { value: { text: id } } : {}) };
    },
    on: () => () => {},
  } as unknown as CellsPlot;
  const connection = connectCellsEditor(ed, plot);
  connection.push();
  t.deepEqual(asked, ['a', 'b', 'c', 'd', 'f'], 'all but the closed one');
  t.deepEqual([...among], ['a', 'b', 'c', 'd', 'f'], 'which the plot is told');
  t.equal(ed.description('e')?.type, 'number', 'it is described all the same');
  asked = [];
  const shut = ed.entries().find(e => e.kind === 'folder' && e.cells.some(c => c.id === 'e'));
  ed.setCollapsed(shut?.kind === 'folder' ? shut.key : '', false);
  t.ok(asked.includes('e'), 'asked for once its folder is open');
  t.equal(ed.description('e')?.value?.text, 'e', 'and shown');
  connection.disconnect();
  ed.destroy();
  t.end();
});
