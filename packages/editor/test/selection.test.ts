/**
 * Ticket 2316 (D59 P3, P4): the selection between the cell editor and the
 * plot, and the editor's own display of it, which is never written out.
 * `test:pick` checks both directions in a browser.
 */
import test from 'tape';
import { createCellsEditor } from '../src/cells.js';
import { connectCellsEditor, type CellsPlot } from '../src/connect.js';
import { clickClears } from '../src/deselect.js';
import { EditorDisplay, editorPlot, selectionDisplay } from '../src/selection.js';

type Selection = { cellId: string; member?: number } | null;

/** A plot of `ids`, of which those in `draws` draw, that records what it is asked to select. */
function selectable(ids: string[], draws: string[]) {
  const asked: (string | null)[] = [];
  let now: Selection = null;
  let tell: (s: Selection) => void = () => {};
  const plot = {
    asked,
    click(s: Selection) {
      now = s;
      tell(s);
    },
    set() {},
    setValue() {},
    getValue: () => undefined,
    diagnostics: () => [],
    describe: (id: string) => ({ drawnAs: draws.includes(id) ? 'curve' : null, reason: '' }),
    cellIds: () => ids,
    select(cellId: string | null) {
      asked.push(cellId);
      plot.click(cellId === null ? null : { cellId, member: 0 });
    },
    selection: () => now,
    on(event: string, handler: never) {
      if (event === 'select') tell = handler;
      return () => {
        if (event === 'select') tell = () => {};
      };
    },
  };
  return plot;
}

test('2316: a drawing selected in the plot marks its cell, and a cell selects its drawing', t => {
  const ed = createCellsEditor({
    definition: {
      cells: [{ value: 'a := 2' }, { cells: [{ value: 'y = x' }] }, { value: '[(0, 0), (1, 1)]' }],
    },
  });
  const [a, line, dots] = ed.cells().map(c => c.id);
  const plot = selectable(['p0', 'p1', 'p2'], ['p1', 'p2']);
  const connection = connectCellsEditor(ed, plot as unknown as CellsPlot);
  const marks: (string | null)[] = [];
  ed.onMark(id => marks.push(id));

  plot.click({ cellId: 'p2', member: 1 });
  t.equal(ed.marked(), dots, 'a click marks the cell, by position');
  ed.select(dots);
  t.deepEqual(plot.asked, [], 'the marked cell keeps the member that was clicked');
  ed.select(line);
  t.deepEqual(plot.asked, ['p1'], 'a cell in a folder selects its drawing');
  t.equal(ed.marked(), line, 'and is marked');
  ed.select(a);
  t.deepEqual(plot.asked, ['p1', null], 'moving to a cell that draws nothing clears it');
  ed.select(line);
  ed.select(null);
  t.deepEqual(plot.asked, ['p1', null, 'p1', null], "and so does moving to a folder's row");
  ed.select(line);
  plot.click(null);
  t.deepEqual(
    marks,
    [dots, line, null, line, null, line, null],
    'a click on empty space clears the mark'
  );
  connection.disconnect();
  plot.click({ cellId: 'p1' });
  ed.select(line);
  t.equal(ed.marked(), null, 'nothing after it is disconnected');
  ed.destroy();
  t.end();
});

test('2861: a drawing picked in a closed folder opens the folder', t => {
  const ed = createCellsEditor({
    definition: {
      cells: [
        { folder: 'Lines', collapsed: true, cells: [{ value: 'y = x' }] },
        { value: 'y = 2' },
      ],
    },
  });
  const folder = () => ed.entries().find(e => e.kind === 'folder')!;
  const plot = selectable(['p0', 'p1'], ['p0', 'p1']);
  const connection = connectCellsEditor(ed, plot as unknown as CellsPlot);
  plot.click({ cellId: 'p1' });
  t.equal((folder() as { props: { collapsed?: boolean } }).props.collapsed, true, 'another cell');
  plot.click({ cellId: 'p0' });
  t.notOk((folder() as { props: { collapsed?: boolean } }).props.collapsed, 'its own: it opens');
  t.equal(ed.marked(), ed.cells()[0].id, 'and the cell is marked');
  connection.disconnect?.();
  t.end();
});

test('2682: a folder’s row highlights the drawings of its cells', t => {
  const ed = createCellsEditor({
    definition: { cells: [{ value: 'a := 2' }, { folder: 'F', cells: [{ value: 'y = x' }] }] },
  });
  const line = ed.cells()[1].id;
  const plot = selectable(['p0', 'p1'], ['p1']);
  const lit: (readonly string[])[] = [];
  const connection = connectCellsEditor(ed, {
    ...plot,
    highlight: (ids: readonly string[]) => lit.push(ids),
  } as unknown as CellsPlot);
  ed.select(null, [line]);
  t.deepEqual(lit, [['p1']], 'by the ids of the plot');
  t.deepEqual(plot.asked, [null], 'and selects nothing');
  connection.disconnect();
  ed.destroy();
  t.end();
});

test('2316: the editor’s display leaves what the definition writes', t => {
  const all = selectionDisplay({ cells: [] });
  t.equal(all.readout, 'selected');
  t.ok(Object.values(all).every(v => typeof v === 'string'));
  t.notOk(
    Object.keys(all).some(name => name.includes('halo')),
    'the halo is the plot’s to draw, over any the definition has (ticket 2654)'
  );
  const some = selectionDisplay({
    display: { readout: true },
    cells: [{ cells: [{ value: 'x * y', display: { 'scalar-field-contour-opacity': 1 } }] }],
  });
  for (const name of ['readout', 'scalar-field-contour-opacity']) t.notOk(name in some, name);
  t.ok('complex-field-re-contour-opacity' in some, 'the other drawings keep theirs');
  t.equal(
    selectionDisplay({ cells: [{ value: 'y = x', display: { readout: false } }] }).readout,
    'selected',
    'one cell’s readout is its own'
  );
  t.end();
});

test('2316: it is not in what the plot gives back', t => {
  let held: Record<string, unknown> = {};
  let listener: (all: unknown[]) => void = () => {};
  const about = [
    { severity: 'warning', message: 'ours', path: ['display', 'scalar-field-contour-opacity'] },
    { severity: 'warning', message: 'theirs', path: ['display', 'line-width'] },
    { severity: 'warning', message: 'cell', path: ['cells', 0, 'display', 'line-halo-color'] },
  ];
  const raw = {
    set: (d: Record<string, unknown>) => void (held = d),
    snapshot: () => ({ ...held, view: { 'x-range': [0, 1] } }),
    diagnostics: () => about,
    on: (_: string, h: never) => ((listener = h), () => {}),
    scheme: 'light',
    self() {
      return this;
    },
  };
  const plot = editorPlot(raw, new EditorDisplay());
  const bare = { cells: [{ value: 'y = x' }] };
  plot.set(bare);
  t.ok(held.display, 'the plot has it');
  t.notOk('display' in bare, 'the definition passed in is not changed');
  t.deepEqual(plot.snapshot(), { ...bare, view: { 'x-range': [0, 1] } });
  const own = { display: { 'line-width': 3 }, cells: [] };
  plot.set(own);
  t.deepEqual((plot.snapshot() as unknown as typeof own).display, own.display);
  const same = { display: { readout: 'selected' }, cells: [] };
  plot.set(same);
  t.deepEqual((plot.snapshot() as unknown as typeof own).display, same.display, 'written: kept');
  raw.set({ display: { 'line-width': 1 } });
  t.deepEqual((plot.snapshot() as unknown as typeof own).display, { 'line-width': 1 });

  plot.set(bare);
  const messages = (all: unknown[]) => all.map(d => (d as { message: string }).message);
  t.deepEqual(messages(plot.diagnostics()), ['theirs', 'cell']);
  let told: unknown[] = [];
  plot.on('diagnostics', ((all: unknown[]) => void (told = all)) as never);
  listener(about);
  t.deepEqual(messages(told), ['theirs', 'cell']);
  t.equal(plot.scheme, 'light');
  t.equal(plot.self(), raw, 'a method runs on the plot itself');
  plot.set({ display: 'no', cells: [] } as never);
  t.equal(held.display, 'no', 'a malformed display is sent as written');
  t.end();
});

test('deselect: a click clears unless it is on a control, or on a cell of its own example', t => {
  // An element that is itself one of `kinds`, and in nothing else.
  const on = (kind: string | null) => ({
    closest: (selectors: string) => (kind && selectors.split(', ').includes(kind) ? {} : null),
  });
  for (const inside of [true, false]) {
    t.ok(clickClears(on(null), inside), 'plain page');
    for (const kind of ['a', 'button', '[role="menu"]', 'dialog'])
      t.notOk(clickClears(on(kind), inside), kind);
  }
  t.notOk(clickClears(on('.cell'), true), 'its own cell keeps the selection');
  t.ok(clickClears(on('.cell'), false), "another figure's clears it");
  t.end();
});

test('2868: the editor says which readout it gives every drawing', t => {
  const display = new EditorDisplay();
  t.equal(display.readout(), undefined, 'nothing sent yet');
  display.with({ cells: [{ value: 'y = x', display: { readout: false } }] });
  t.equal(display.readout(), 'selected', 'a cell’s own readout leaves the editor’s for the rest');
  display.with({ display: { readout: true }, cells: [] });
  t.equal(display.readout(), undefined, 'the definition’s own plot-level readout is kept');
  t.end();
});
