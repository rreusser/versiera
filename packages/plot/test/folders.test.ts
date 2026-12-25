/**
 * Folders of cells (D61 F1–F4, ticket 2517): an entry of `cells` that
 * holds cells is replaced by them, so the plan, the ids and the
 * diagnostics are the flat list's, and only a path says where a cell
 * was written. GPU-free, with gpu-stub.ts.
 */

import test from 'tape';
import { flattenCells, isFolder } from '../src/declarative/folders.js';
import { identifyCells } from '../src/declarative/cell-ids.js';
import { parsePlotSpec, parsePlotSpecParts } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import { newLog, stubPlot } from './gpu-stub.js';

const K = { value: 'k := 2', slider: { min: 0, max: 5 } };
const LINE = { value: 'y = k * x', display: { 'line-color': 'red' } };
const NOTE = { text: 'a note' };
const POINT = { value: 'P := (1, 2)', editable: true };
const PARABOLA = { value: 'y = x^2' };

/** The plot, with the number of times it compiled its cells. */
function counted() {
  const log = newLog();
  const plot = stubPlot(log);
  let plans = 0;
  const inner = plot as unknown as { reconcileLayers: (...args: unknown[]) => void };
  const reconcile = inner.reconcileLayers.bind(plot);
  inner.reconcileLayers = (...args) => {
    plans++;
    reconcile(...args);
  };
  return { plot, log, plans: () => plans };
}

const withoutPath = ({ path: _path, ...rest }: Diagnostic) => rest;

test('folders: a definition with folders is its flat list', t => {
  const bad = { value: 'y = nope + 1' };
  const wrongDisplay = { value: 'y = 3 * x', display: { 'point-size': 3 } };
  const flat = [K, LINE, NOTE, bad, POINT, wrongDisplay, PARABOLA];
  const foldered = [
    { folder: 'Curves', collapsed: true, cells: [K, LINE] },
    NOTE,
    { folder: '', cells: [bad, POINT, wrongDisplay] },
    { folder: 'Empty' },
    PARABOLA,
  ];
  const a = stubPlot(newLog());
  const b = stubPlot(newLog());
  a.set({ cells: flat });
  b.set({ cells: foldered });
  t.deepEqual(b.cellIds(), a.cellIds(), 'the same ids');
  t.deepEqual([...b.dataLayers.keys()], [...a.dataLayers.keys()], 'the same layers in order');
  t.deepEqual(
    b.currentResolutions.map(r => [r.cell.id, r.drawing?.kind]),
    a.currentResolutions.map(r => [r.cell.id, r.drawing?.kind]),
    'the same drawings'
  );
  t.ok(
    a.diagnostics().some(d => d.severity === 'error'),
    'there is something to report'
  );
  t.deepEqual(
    b.diagnostics().map(withoutPath),
    a.diagnostics().map(withoutPath),
    'the same diagnostics but for their path'
  );
  t.deepEqual(flattenCells<unknown>(foldered), flat, 'flattenCells is that list');
  t.deepEqual(
    identifyCells(flattenCells<object>(foldered)).map(c => c.id),
    a.cellIds(),
    'and identifyCells gives it the ids of the viewer'
  );
  t.deepEqual(parsePlotSpec({ cells: foldered }), parsePlotSpec({ cells: flat }), 'strictly too');
  t.end();
});

test('folders: what is wrong with a folder is reported and the rest applies', t => {
  const rows: [string, Record<string, unknown>, (string | number)[], RegExp, number][] = [
    [
      'a cell key',
      { folder: 'a', cells: [K], display: {} },
      ['display'],
      /holds cells.*`display`/,
      1,
    ],
    ['an unknown key', { folder: 'a', cells: [K], colapsed: true }, ['colapsed'], /`collapsed`/, 1],
    ['a title', { folder: 3, cells: [K] }, ['folder'], /a string, not a number/, 1],
    ['cells', { folder: 'a', cells: {} }, ['cells'], /list of cells, not an object/, 0],
    ['collapsed', { folder: 'a', cells: [K], collapsed: 1 }, ['collapsed'], /true or false/, 1],
    ['an id', { folder: 'a', cells: [K], id: 3 }, ['id'], /a string, not a number/, 1],
    ['a used id', { folder: 'a', cells: [K], id: 'line' }, ['id'], /also used by cell/, 1],
    [
      'a folder inside',
      { folder: 'a', cells: [K, { folder: 'b', cells: [NOTE, NOTE] }] },
      ['cells', 1],
      /holds cells, not folders/,
      1,
    ],
  ];
  for (const [name, folder, at, message, kept] of rows) {
    const input = { cells: [PARABOLA, folder, { id: 'line', value: 'y = x' }] };
    const { spec, problems } = parsePlotSpecParts(input);
    t.equal(problems.length, 1, `${name}: one problem`);
    t.deepEqual(problems[0]?.path, ['cells', 1, ...at], `${name}: at its place`);
    t.match(problems[0]?.message ?? '', message, `${name}: ${problems[0]?.message}`);
    t.equal(problems[0]?.cellId, undefined, `${name}: names no cell`);
    t.equal(spec.cells?.length, 2 + kept, `${name}: the cells are kept`);
    t.throws(() => parsePlotSpec(input), message, `${name}: strict parsing throws it`);
    const plot = stubPlot(newLog());
    plot.set(input);
    const d = plot.diagnostics().find(x => x.phase === 'schema');
    t.deepEqual(d?.path, ['cells', 1, ...at], `${name}: the viewer reports it there`);
    t.equal(d?.cellId, undefined, `${name}: on no cell`);
    t.ok(plot.describe('line')?.drawnAs, `${name}: the rest draws`);
  }
  const two = parsePlotSpecParts({
    cells: [
      { id: 'f', folder: 'a' },
      { id: 'f', folder: 'b' },
    ],
  });
  t.deepEqual(
    two.problems.map(p => p.path),
    [['cells', 1, 'id']],
    'two folders share an id'
  );
  t.end();
});

test('folders: a diagnostic has the path as written', t => {
  const cells = [
    NOTE,
    {
      folder: 'f',
      cells: [
        NOTE,
        { value: 'y = 2 +* x' },
        { value: 'y = x', display: { 'line-width': 'nope' } },
        { value: 'y = x', nope: 1 },
        { id: 's', value: 'y = x', slider: {} },
        { id: 's', value: 'y = 2x' },
      ],
    },
    { value: 'y = nope' },
  ];
  const plot = stubPlot(newLog());
  plot.set({ cells });
  const ids = plot.cellIds();
  const paths = plot.diagnostics().filter(d => d.severity === 'error');
  const has = (path: (string | number)[], cellId: string, what: string): void => {
    const d = paths.find(x => JSON.stringify(x.path) === JSON.stringify(path));
    t.equal(d?.cellId, cellId, `${what}: ${JSON.stringify(path)}`);
  };
  has(['cells', 1, 'cells', 1, 'value'], ids[2], 'a parse error');
  has(['cells', 1, 'cells', 2, 'display', 'line-width'], ids[3], 'a display expression');
  has(['cells', 1, 'cells', 3, 'nope'], ids[4], 'a schema error');
  has(['cells', 1, 'cells', 4], 's', 'a slider that names nothing');
  has(['cells', 1, 'cells', 5, 'id'], 's', 'a duplicate id');
  has(['cells', 2], ids[7], 'a cell after the folder');
  t.match(
    paths.find(d => d.path?.at(-1) === 'id')?.message ?? '',
    /also used by cell 5/,
    'a message counts in the flat list'
  );
  const parts = parsePlotSpecParts({ cells });
  t.deepEqual(parts.cellIndices, [0, 1, 2, 3, 4, 5, 7], 'cellIndices count in the flat list');
  t.deepEqual(parts.cellPaths[1], ['cells', 1, 'cells', 0], 'cellPaths are as written');
  t.deepEqual(parts.cellPaths.at(-1), ['cells', 2]);
  t.end();
});

test('folders: a refused and a clamped value name the place as written', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [NOTE, { folder: 'f', cells: [K, POINT] }] });
  plot.setValue('k', 9);
  const path = () => plot.diagnostics().find(d => d.severity !== 'info')?.path;
  t.deepEqual(path(), ['cells', 1, 'cells', 0, 'slider'], 'clamped');
  plot.setValue('P', 'no' as never);
  t.deepEqual(path(), ['cells', 1, 'cells', 1], 'refused');
  t.end();
});

test('folders: snapshot() keeps them, with live values in the cells inside', t => {
  const cells = [
    NOTE,
    { id: 'f', folder: 'Inputs', collapsed: true, cells: [NOTE, K, POINT] },
    { folder: 'Nothing' },
    LINE,
  ];
  const plot = stubPlot(newLog());
  plot.set({ cells });
  t.deepEqual(plot.snapshot().cells, cells, 'as written');
  plot.setValue('k', 4);
  plot.setValue('P', [3, -1]);
  const snap = plot.snapshot();
  t.deepEqual(snap.cells, [
    NOTE,
    {
      id: 'f',
      folder: 'Inputs',
      collapsed: true,
      cells: [NOTE, { ...K, value: 'k := 4' }, { ...POINT, value: 'P := (3, -1)' }],
    },
    { folder: 'Nothing' },
    LINE,
  ]);
  const again = stubPlot(newLog());
  again.set(snap);
  t.equal(again.getValue('k'), 4, 'set back, the slider is where it was');
  t.deepEqual(again.snapshot().cells, snap.cells, 'and so are the folders');
  t.end();
});

test('folders: a set that changes only the folders plans nothing', t => {
  const { plot, log, plans } = counted();
  const bad = { value: 'y = nope' };
  plot.set({ cells: [K, LINE, bad, PARABOLA] });
  const before = { ids: plot.cellIds(), layers: [...plot.dataLayers.values()], plans: plans() };
  plot.setValue('k', 4);
  const shaders = log.shaders.length;
  const same = (what: string): void => {
    t.deepEqual(plot.cellIds(), before.ids, `${what}: the ids are kept`);
    t.equal(plans(), before.plans, `${what}: nothing is planned`);
    t.ok(
      [...plot.dataLayers.values()].every((l, i) => l === before.layers[i]),
      `${what}: no layer is rebuilt`
    );
    t.equal(log.shaders.length, shaders, `${what}: nothing is compiled`);
    t.equal(plot.getValue('k'), 4, `${what}: the slider keeps its value`);
  };
  const errorPath = () => plot.diagnostics().find(d => d.severity === 'error')?.path;
  plot.set({ cells: [K, { folder: 'a', cells: [LINE, bad] }, PARABOLA] });
  same('into a folder');
  t.deepEqual(errorPath(), ['cells', 1, 'cells', 1], 'and the diagnostic follows');
  plot.set({ cells: [K, { folder: 'b', collapsed: true, cells: [LINE, bad] }, PARABOLA] });
  same('renamed and closed');
  plot.set({ cells: [K, LINE, bad, PARABOLA] });
  same('out again');
  t.deepEqual(errorPath(), ['cells', 2]);
  plot.set({ cells: [{ folder: 'b', cells: [K, LINE] }, bad, { value: 'y = x^3' }] });
  t.equal(plans(), before.plans + 1, 'an edit plans');
  t.end();
});

test('folders: cells set again after a display-only set are planned with their display', t => {
  const { plot, plans } = counted();
  const definition = { cells: [PARABOLA], display: { 'line-width': 2 } };
  plot.set(definition);
  plot.set({ display: { 'line-width': 7 } });
  const before = plans();
  plot.set(definition);
  t.equal(plans(), before + 1, 'the plan it has is for another display');
  t.end();
});

test('folders: an entry is a folder by its key', t => {
  t.ok(isFolder({ folder: undefined }));
  t.notOk(isFolder({ cells: [] }));
  t.notOk(isFolder(['folder']));
  t.notOk(isFolder(null));
  t.end();
});

test('2681: a hidden folder hides its cells and changes none of them', t => {
  const { plot, plans } = counted();
  const off = { ...PARABOLA, display: { visible: false } };
  const cells = (folder: object) => [{ folder: 'Curves', ...folder, cells: [K, LINE, off] }, POINT];
  const hidden = () => [...(plot as unknown as { hiddenCells: Set<string> }).hiddenCells].sort();
  plot.set({ cells: cells({}) });
  const [k, line, parabola] = plot.cellIds();
  const before = plans();
  t.deepEqual(hidden(), [parabola], 'one is hidden by itself');
  plot.set({ cells: cells({ visible: false }) });
  t.deepEqual(hidden(), [k, line, parabola].sort(), 'the folder hides all of its own');
  t.deepEqual(plot.snapshot().cells, cells({ visible: false }), 'and the cells are as written');
  plot.set({ cells: cells({}) });
  t.deepEqual(hidden(), [parabola], 'shown again, the one is still hidden');
  t.equal(plans(), before, 'nothing was planned');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    []
  );
  plot.set({ cells: cells({ visible: 'k > 1' }) });
  const [d] = plot.diagnostics().filter(x => x.severity === 'error');
  t.deepEqual(d?.path, ['cells', 0, 'visible']);
  t.match(d?.message ?? '', /true or false.*a condition belongs on one of its cells/);
  t.end();
});
