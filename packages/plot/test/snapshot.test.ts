/**
 * Ticket 0044 / ADR D28 §4: `snapshot()` writes the live view and
 * slider values back into a definition that reproduces the picture.
 *
 * GPU-free (make-plot.ts): "the picture" is the view's
 * ranges, each cell's plan (the code its layer draws), the slider
 * values and the diagnostics.
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { parsePlotSpec } from '../src/declarative/spec.js';
import { DEFINITION_VERSION } from '../src/declarative/version.js';
import { makePlot } from './make-plot.js';

const g = globalThis as Record<string, unknown>;

interface Internals {
  view: View;
  currentResolutions: CellResolution[];
}

function stubPlot(): Plot & Internals {
  // Interactions listen on the canvas and on window; neither is used here.
  const win = g.window as Record<string, unknown>;
  win.addEventListener ??= () => {};
  win.removeEventListener ??= () => {};
  const canvas = {
    style: {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
  };
  return makePlot<Internals>({ canvas, libraries: [createExtendedLibrary()] });
}

/** Everything a reader sees, in comparable form. */
function picture(plot: Plot & Internals, sliders: string[]) {
  const round = (r: readonly number[]) => r.map(x => Number(x.toPrecision(12)));
  return {
    x: round(plot.view.viewport.xRange),
    y: round(plot.view.viewport.yRange),
    // The stage's generated code and the slot values it reads (ticket
    // 0057): the planner's code text had the slider values folded in.
    code: Object.fromEntries(plot.currentResolutions.map(r => [r.cell.id, r.stage?.key ?? null])),
    values: Object.fromEntries(sliders.map(n => [n, plot.getValue(n)])),
    diagnostics: plot.diagnostics(),
    descriptions: Object.fromEntries(
      plot.currentResolutions.map(r => [r.cell.id, plot.describe(r.cell.id)])
    ),
  };
}

// The D27 worked example, with an extra slider written with odd spacing,
// and a number for `lineWidth` where D27 has an expression: display
// values are literals until ticket 0063.
// The note cell (`{ id, text }`, ticket 0039) is added where a test
// says so.
const definition = () => ({
  view: { 'x-range': [-4, 4], axes: ['x', 'y'], complex: 'z' },
  display: { 'line-width': 2 },
  interactions: ['pan', 'zoom'],
  cells: [
    { id: 'k', value: 'k := 3', slider: { min: 0, max: 10 } },
    { id: 'm', value: 'm   :=   -1.5', slider: { min: -4, max: 4, step: 0.5 } },
    { id: 'decay', value: 'decay := 0.2' },
    {
      id: 'wave',
      value: 'y = exp(-decay * x^2) * sin(k * x) + m',
      display: { 'line-color': 'steelblue', 'line-width': 1.5 },
    },
    { id: 'field', value: '1 / z', display: { type: 'complex-field' } },
  ],
});

test('snapshot round trip: set → pan/zoom → setValue → snapshot → set on a fresh plot', t => {
  const plot = stubPlot();
  plot.set(definition());
  plot.view.pan(37, -12);
  plot.view.zoomAt(1.7, 200, 150);
  plot.setValue('k', 4.25);
  plot.setValue('m', 0.5);
  const before = picture(plot, ['k', 'm']);

  const snap = plot.snapshot();
  t.doesNotThrow(() => parsePlotSpec(snap), 'the snapshot passes parsePlotSpec');
  t.deepEqual(JSON.parse(JSON.stringify(snap)), snap, 'the snapshot is plain JSON');

  const fresh = stubPlot();
  fresh.set(snap);
  t.deepEqual(picture(fresh, ['k', 'm']), before, 'a fresh plot shows the same picture');

  plot.set(plot.snapshot());
  t.deepEqual(
    picture(plot, ['k', 'm']),
    before,
    'set(snapshot()) on the same plot changes nothing'
  );
  const again = fresh.snapshot();
  t.deepEqual(
    { ...again, view: null },
    { ...snap, view: null },
    'and snapshots again to the same definition'
  );
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b));
  t.ok(
    [0, 1].every(
      i =>
        close(again.view['x-range'][i], snap.view['x-range'][i]) &&
        close(again.view['y-range'][i], snap.view['y-range'][i])
    ),
    'with the same view, to rounding'
  );
  t.end();
});

const withNote = () => {
  const def = definition();
  return {
    ...def,
    cells: [{ id: 'note', text: 'A damped wave, and the field of 1/z.' }, ...def.cells] as Array<
      Record<string, unknown>
    >,
  };
};

test('snapshot keeps the definition as written, except view and moved sliders', t => {
  const plot = stubPlot();
  const def = withNote();
  plot.set(def);
  plot.view.pan(10, 10);
  plot.setValue('m', 2);
  const snap = plot.snapshot();

  t.deepEqual(snap.view, plot.getView(), 'view is the live view');
  t.deepEqual(
    Object.keys(snap.view).sort(),
    ['axes', 'complex', 'x-range', 'y-range'],
    'with the keys of D47 (ticket 1106)'
  );
  t.deepEqual(snap.view.axes, ['x', 'y'], 'with the declared axes');
  t.equal(snap.view.complex, 'z', 'and complex variable');
  t.deepEqual(snap.display, def.display, 'display is as written');
  t.deepEqual(snap.interactions, def.interactions, 'interactions are as written');

  const expected = def.cells.map(c => (c.id === 'm' ? { ...c, value: 'm   :=   2' } : c));
  t.deepEqual(
    snap.cells,
    expected,
    'cells: order, ids, text and display kept; only m’s number changed'
  );
  t.equal(
    (snap.cells?.[1] as { value: string }).value,
    'k := 3',
    'a slider that was not moved is left as written'
  );

  t.notEqual(snap.cells, def.cells, 'the snapshot shares nothing with the definition');
  (snap.cells?.[0] as { text: string }).text = 'changed';
  t.equal(
    def.cells[0]!.text,
    'A damped wave, and the field of 1/z.',
    'changing it leaves the input alone'
  );
  t.equal(
    (plot.snapshot().cells?.[0] as { text: string }).text,
    'A damped wave, and the field of 1/z.',
    'and the next snapshot'
  );

  t.doesNotThrow(() => parsePlotSpec(snap), 'the snapshot, note included, passes parsePlotSpec');
  t.notOk(
    plot.diagnostics().some(d => d.cellId === 'note'),
    'the note has no diagnostics'
  );
  const fresh = stubPlot();
  fresh.set(snap);
  t.deepEqual(fresh.diagnostics(), plot.diagnostics(), 'the round trip gives the same diagnostics');
  t.end();
});

test('text cells: validated, never parsed or planned, described as notes (ticket 0039)', t => {
  const plot = stubPlot();
  const parsed: string[] = [];
  // Every text the plot hands to math: to read a definition, and to compile.
  const internals = plot as unknown as {
    shapeOf(source: string): unknown;
  };
  const shapeOf = internals.shapeOf.bind(plot);
  internals.shapeOf = (source: string) => {
    parsed.push(source);
    return shapeOf(source);
  };
  // The note's text would be a parse error, and names an undefined
  // variable, if it ever reached the parser or planner.
  const note = { id: 'note', text: 'k := (( not an expression' };
  plot.set({ cells: [note, ...definition().cells] });
  t.notOk(parsed.includes(note.text), 'the note never reaches the parser');
  t.notOk(
    plot.currentResolutions.some(r => r.cell.id === 'note'),
    'nor the planner'
  );
  t.deepEqual(
    plot.diagnostics().filter(d => d.cellId === 'note'),
    [],
    'and has no diagnostics'
  );
  t.deepEqual(plot.describe('note'), { drawnAs: null, reason: 'a note; it draws nothing' });
  plot.setValue('k', 5);
  t.ok(plot.describe('note'), 'a note stays described after setValue');
  t.deepEqual(plot.snapshot().cells?.[0], note, 'the snapshot keeps the note unchanged');

  plot.set({ cells: [note, { id: 'bad', value: 'y = sin(' }] });
  const bad = plot.diagnostics().find(d => d.cellId === 'bad');
  t.deepEqual(bad?.path, ['cells', 1, 'value'], 'paths of expression cells count the note');
  t.end();
});

test('snapshot: a slider’s literal is its live value after setValue', t => {
  const plot = stubPlot();
  plot.set(definition());
  const valueOf = (id: string) =>
    (plot.snapshot().cells?.find(c => (c as { id: string }).id === id) as { value: string }).value;

  plot.setValue('k', 7.5);
  t.equal(valueOf('k'), 'k := 7.5', 'a positive value');
  plot.setValue('k', 0.1 + 0.2);
  t.equal(valueOf('k'), 'k := 0.30000000000000004', 'the number round-trips exactly');
  plot.setValue('m', -3.5);
  t.equal(valueOf('m'), 'm   :=   -3.5', 'a negative value keeps the spacing');
  plot.setValue('k', 3);
  t.equal(valueOf('k'), 'k := 3', 'back to the default: as written');

  plot.setValue('k', 99);
  t.equal(valueOf('k'), 'k := 10', 'a clamped value is written clamped');
  t.end();
});

test('snapshot: a default outside the range keeps its literal and its warning', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'a', value: 'a := 20', slider: { min: 0, max: 10 } }] });
  const warnings = plot.diagnostics().filter(d => d.severity === 'warning');
  t.equal(warnings.length, 1, 'the default is clamped with a warning');
  const snap = plot.snapshot();
  t.equal(
    (snap.cells?.[0] as { value: string }).value,
    'a := 20',
    'the literal is left as written'
  );
  const fresh = stubPlot();
  fresh.set(snap);
  t.deepEqual(fresh.diagnostics(), plot.diagnostics(), 'the round trip gives the same diagnostics');
  t.equal(fresh.getValue('a'), 10, 'and the same value');
  t.end();
});

test('snapshot follows partial sets the way set does', t => {
  const plot = stubPlot();
  plot.set(definition());
  t.equal(plot.snapshot().cells?.length, 5, 'cells from the first set');

  plot.set({ display: { 'line-width': 3 } });
  t.deepEqual(plot.snapshot().display, { 'line-width': 3 }, 'a display-only set replaces display');
  t.equal(plot.snapshot().cells?.length, 5, 'and keeps cells');
  t.deepEqual(plot.snapshot().interactions, ['pan', 'zoom'], 'and interactions');

  plot.set({ cells: [{ id: 'c', value: 'y = x' }] });
  t.deepEqual(plot.snapshot().cells, [{ id: 'c', value: 'y = x' }], 'new cells replace the old');
  t.equal(plot.snapshot().display, undefined, 'and clear display, as set does');

  plot.set({ interactions: [], bogus: 1 });
  t.deepEqual(plot.snapshot().interactions, [], 'an empty interactions list is kept');
  t.notOk('bogus' in plot.snapshot(), 'unknown keys are not kept');

  plot.set({ interactions: 'pan' });
  t.deepEqual(plot.snapshot().interactions, [], 'a rejected part keeps what is on screen');

  const invalid = { id: 'bad', value: 3 };
  plot.set({ cells: [{ id: 'c', value: 'y = x' }, invalid] });
  t.deepEqual(plot.snapshot().cells?.[1], invalid, 'an invalid cell is kept as written');
  t.end();
});

test('snapshot before any set is just the version and the live view', t => {
  const plot = stubPlot();
  const bare = () => ({ version: DEFINITION_VERSION, view: plot.getView() });
  t.deepEqual(plot.snapshot(), bare(), 'only version and view');
  t.deepEqual(Object.keys(plot.snapshot())[0], 'version', 'version first (D66 V6)');
  plot.set(42);
  t.deepEqual(plot.snapshot(), bare(), 'a non-object set changes nothing');
  t.end();
});

test('set reports a version it cannot read, and draws the rest (D66 V5)', t => {
  const plot = stubPlot();
  plot.set({ version: DEFINITION_VERSION + 1, cells: [{ id: 'c', value: 'y = x' }] });
  const version = plot.diagnostics().filter(d => d.path?.[0] === 'version');
  t.equal(version.length, 1, 'one diagnostic, at version');
  t.equal(version[0].severity, 'error');
  t.equal(version[0].phase, 'schema');
  t.ok(plot.describe('c'), 'the cell is still planned');
  t.equal(plot.snapshot().version, DEFINITION_VERSION, 'the snapshot says the current version');
  plot.set({ version: DEFINITION_VERSION, cells: [{ id: 'c', value: 'y = x' }] });
  t.notOk(
    plot.diagnostics().some(d => d.path?.[0] === 'version'),
    'the current version is fine'
  );
  t.end();
});
