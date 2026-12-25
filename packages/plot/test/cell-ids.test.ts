/**
 * Optional cell ids, assigned by the viewer (the D26 amendment, ticket
 * 0419, I1–I5).
 *
 *   set({ cells: [{ value: 'k := 2', slider: {} }, { value: 'y = k * x' }] })
 *     → ids cell-1, cell-2; typing, reordering and set(snapshot()) keep them
 *
 * GPU-free, with the counting device of gpu-stub.ts: layer reuse is
 * checked by identity in `dataLayers`, and a slider move by the shader
 * modules and pipelines it builds (none).
 */

import test from 'tape';
import { CellIds, identifyCells } from '../src/declarative/cell-ids.js';
import { parsePlotSpec, parsePlotSpecParts } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

// ---- The assigner (I1, I2) ----

test('cell ids: id-less cells get cell-1, cell-2, … in order; written ids are kept', t => {
  const ids = new CellIds();
  t.deepEqual(ids.assign([{ value: 'a := 1' }, { id: 'curve', value: 'y = a' }, { text: 'hi' }]), [
    'cell-1',
    'curve',
    'cell-2',
  ]);
  t.deepEqual(ids.ids(), ['cell-1', 'curve', 'cell-2'], 'ids() is the last result');
  t.end();
});

test('cell ids: an assigned id skips a cell-N written in the same definition', t => {
  const ids = new CellIds();
  t.deepEqual(ids.assign([{ value: 'a' }, { id: 'cell-1', value: 'b' }, { value: 'c' }]), [
    'cell-2',
    'cell-1',
    'cell-3',
  ]);
  t.end();
});

test('cell ids: typing keeps the id (the text changes, the position does not)', t => {
  const ids = new CellIds();
  ids.assign([{ value: 'y = x' }, { value: 'y = 2x' }, { value: 'y = 3x' }]);
  t.deepEqual(ids.assign([{ value: 'y = x' }, { value: 'y = 2x + 1' }, { value: 'y = 3x' }]), [
    'cell-1',
    'cell-2',
    'cell-3',
  ]);
  t.end();
});

test('cell ids: reordering keeps the ids (the text is unchanged)', t => {
  const ids = new CellIds();
  ids.assign([{ value: 'a' }, { value: 'b' }, { value: 'c' }]);
  t.deepEqual(ids.assign([{ value: 'c' }, { value: 'a' }, { value: 'b' }]), [
    'cell-3',
    'cell-1',
    'cell-2',
  ]);
  t.end();
});

test('cell ids: a deleted id is never reused; a new cell gets the next number', t => {
  const ids = new CellIds();
  ids.assign([{ value: 'a' }, { value: 'b' }, { value: 'c' }]);
  t.deepEqual(ids.assign([{ value: 'a' }, { value: 'b' }]), ['cell-1', 'cell-2'], 'c deleted');
  t.deepEqual(
    ids.assign([{ value: 'a' }, { value: 'b' }, { value: 'd' }]),
    ['cell-1', 'cell-2', 'cell-4'],
    'cell-3 is not handed out again'
  );
  t.end();
});

test('cell ids: identical cells match in order; kind is part of the contents', t => {
  const ids = new CellIds();
  ids.assign([{ value: 'x' }, { value: 'x' }, { text: 'x' }]);
  t.deepEqual(ids.assign([{ text: 'x' }, { value: 'x' }, { value: 'x' }]), [
    'cell-3',
    'cell-1',
    'cell-2',
  ]);
  t.end();
});

test('cell ids: a written id wins over an assigned one it now names', t => {
  const ids = new CellIds();
  ids.assign([{ value: 'a' }, { value: 'b' }]);
  t.deepEqual(
    ids.assign([{ value: 'a' }, { id: 'cell-2', value: 'z' }, { value: 'b' }]),
    ['cell-1', 'cell-2', 'cell-3'],
    'b gives up cell-2 to the written id and gets a fresh one'
  );
  t.end();
});

test('cell ids: identifyCells numbers cells as a new viewer would', t => {
  t.deepEqual(identifyCells([{ value: 'a' }, { id: 'k', value: 'b' }, { value: 'c' }]), [
    { value: 'a', id: 'cell-1' },
    { id: 'k', value: 'b' },
    { value: 'c', id: 'cell-2' },
  ]);
  t.end();
});

// ---- The schema ----

test('cell ids: the schema accepts cells without ids and keeps written ones', t => {
  const spec = parsePlotSpec({
    cells: [
      { value: 'y = x' },
      { id: 'n', text: 'note' },
      { shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0); }' },
    ],
  });
  t.deepEqual(spec.cells, [
    { value: 'y = x' },
    { id: 'n', text: 'note' },
    { shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0); }' },
  ]);
  t.end();
});

test('cell ids: duplicate written ids are still a schema error', t => {
  const { problems } = parsePlotSpecParts({
    cells: [{ id: 'a', value: 'y = x' }, { value: 'y = 2x' }, { id: 'a', value: 'y = 3x' }],
  });
  t.equal(problems.length, 1, 'one problem: id-less cells are not duplicates of each other');
  t.deepEqual(problems[0].path, ['cells', 2, 'id']);
  t.equal(problems[0].cellId, 'a');
  t.end();
});

// ---- The viewer (I1–I5) ----

const SLIDER = { value: 'k := 2', slider: { min: 0, max: 5 } };
const LINE = { value: 'y = k * x' };

test('cell ids: an id-less definition plots, describes and drives its slider', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ cells: [SLIDER, LINE, { text: 'a note' }] });
  t.deepEqual(plot.cellIds(), ['cell-1', 'cell-2', 'cell-3'], 'cellIds() (I5)');
  t.deepEqual([...plot.dataLayers.keys()], ['cell-2'], 'the line draws under its assigned id');
  t.ok(plot.describe('cell-2')?.drawnAs, 'describe() takes the assigned id');
  const all = plot.diagnostics();
  t.deepEqual(
    all.filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.deepEqual(
    all.map(d => d.cellId),
    ['cell-1', 'cell-2'],
    'inference notes carry the assigned ids'
  );
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('k', 4);
  t.equal(plot.getValue('k'), 4, 'the slider moves');
  t.equal(log.shaders.length, before.shaders, 'no shader module built by the move');
  t.equal(log.pipelines, before.pipelines, 'no pipeline built by the move');
  t.end();
});

test('cell ids: diagnostics name an id-less cell by its assigned id', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [{ value: 'y = x' }, { value: 'y = ' }, { value: 'y = x', type: 'x' }] });
  const ids = plot.cellIds();
  const parse = plot.diagnostics().find(d => d.path?.[1] === 1);
  t.equal(parse?.cellId, ids[1], 'a parse error carries the assigned id');
  const schema = plot.diagnostics().find(d => d.phase === 'schema');
  t.equal(schema?.cellId, ids[2], 'so does a schema error on an id-less cell');
  t.ok(plot.describe(ids[2]), 'and the invalid cell is describable');
  t.end();
});

test('cell ids: typing in a cell keeps its id, its slider value and the other layers', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [SLIDER, LINE] });
  plot.setValue('k', 3.5);
  const layer = plot.dataLayers.get('cell-2');
  plot.set({ cells: [SLIDER, { value: 'y = k * x + 1' }] });
  t.deepEqual(plot.cellIds(), ['cell-1', 'cell-2'], 'same ids');
  t.equal(plot.getValue('k'), 3.5, 'the slider keeps its live value');
  t.equal(plot.dataLayers.get('cell-2'), layer, 'the edited cell keeps its layer');
  t.end();
});

test('cell ids: reordering keeps ids, the slider value and the layer', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [SLIDER, LINE] });
  plot.setValue('k', 1.25);
  const layer = plot.dataLayers.get('cell-2');
  plot.set({ cells: [LINE, SLIDER] });
  t.deepEqual(plot.cellIds(), ['cell-2', 'cell-1'], 'the ids move with their cells');
  t.equal(plot.getValue('k'), 1.25, 'the slider keeps its live value');
  t.equal(plot.dataLayers.get('cell-2'), layer, 'the line keeps its layer');
  t.end();
});

test('cell ids: snapshot() omits assigned ids and keeps written ones (I3)', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [SLIDER, { id: 'line', value: 'y = k * x' }, { text: 'n' }] });
  plot.setValue('k', 4);
  const snap = plot.snapshot();
  t.deepEqual(snap.cells, [
    { value: 'k := 4', slider: { min: 0, max: 5 } },
    { id: 'line', value: 'y = k * x' },
    { text: 'n' },
  ]);
  t.end();
});

test('cell ids: set(snapshot()) in the same viewer keeps assigned ids (I4)', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [{ value: 'a := 1' }, SLIDER, LINE] });
  plot.setValue('k', 4);
  const ids = plot.cellIds();
  const layer = plot.dataLayers.get('cell-3');
  plot.set(plot.snapshot());
  t.deepEqual(plot.cellIds(), ids, 'every id is kept');
  t.equal(plot.getValue('k'), 4, 'the slider value is kept');
  t.equal(plot.dataLayers.get('cell-3'), layer, 'the layer is kept');
  const fresh = stubPlot(newLog());
  fresh.set(plot.snapshot());
  t.deepEqual(fresh.cellIds(), ['cell-1', 'cell-2', 'cell-3'], 'a new viewer assigns afresh');
  t.end();
});

test('cell ids: a set without cells keeps the ids', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [LINE] });
  plot.set({ display: { lineWidth: 2 } });
  t.deepEqual(plot.cellIds(), ['cell-1']);
  t.end();
});
