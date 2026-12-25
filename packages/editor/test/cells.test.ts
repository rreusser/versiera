import test from 'tape';
import { readdirSync, readFileSync } from 'node:fs';
import { applyFix, parsePlotSpec, type Cell, type Diagnostic, type Fix } from '@versiera/plot';
import { PROPERTY_SPEC } from '@versiera/plot/properties';
import { identifyCells } from '@versiera/plot/internals';
import {
  booleanDefinition,
  canHide,
  caretAfter,
  cellKind,
  type CellsDocument,
  type CellsPlot,
  connectCellsEditor,
  controlsOff,
  createCellsEditor,
  definedName,
  type DescriptionLike,
  type DiagnosticLike,
  diagnosticsByCell,
  excerptLines,
  followLiterals,
  formatReadout,
  formulaFor,
  freshId,
  iconSvg,
  isCheckboxCell,
  isStatementError,
  jsonEditDefinition as jsonEdit,
  kindInfo,
  literalDefinition,
  liveCellsDefinition,
  markRange,
  neighborRow,
  problemsKey,
  resetDefinition as reset,
  rowArrowKey,
  rowDeleteKey,
  type RowKey,
  sliderRange,
  sliderShare,
  sliderValueAtShare,
  sliderStatementValue,
  withLogScale,
  tipAfter,
  type TipEvent,
  toDocument,
  typingProblems,
  valueLine,
  withBoolean,
  withLiteral,
  withoutLeadQuote,
  type WrittenDocument,
  sliderSpan,
} from '../src/main.js';
import { compileProgram, composeRegistry } from '@versiera/core';
import { DEFAULT_INTERACTIONS } from '@versiera/plot';

const jsonEditDefinition = (previous: unknown, definition: unknown) =>
  jsonEdit(previous, definition, DEFAULT_INTERACTIONS);
const resetDefinition = (definition: unknown) => reset(definition, DEFAULT_INTERACTIONS);

const definition = (): CellsDocument => ({
  view: { 'x-range': [-6, 6] },
  cells: [
    { id: 'k', value: 'k := 3', slider: { min: 0, max: 10 } },
    { id: 'm', value: 'm := 7' },
    { id: 'wave', value: 'y = m * sin(k * x)', display: { 'line-color': 'red' } },
  ],
});

/** A spy plot that records every call. */
function spyPlot() {
  const calls: { method: string; args: unknown[] }[] = [];
  const values = new Map<string, number>();
  const literals = new Map<string, number>();
  const listeners = {
    value: new Set<(e: { name: string; value: number }) => void>(),
    diagnostics: new Set<(d: DiagnosticLike[]) => void>(),
    select: new Set<(s: { cellId: string } | null) => void>(),
  };
  let diagnostics: DiagnosticLike[] = [];
  const plot: CellsPlot & { calls: typeof calls; emitDiagnostics(d: DiagnosticLike[]): void } = {
    calls,
    set(def) {
      calls.push({ method: 'set', args: [def] });
      // Like `Plot.set`: a slider whose literal is unchanged keeps its live value.
      const before = new Map(values);
      values.clear();
      for (const cell of (def as CellsDocument).cells) {
        const lit = cell.value && literalDefinition(cell.value);
        if (!cell.slider || !lit) continue;
        const kept = literals.get(lit.name) === lit.value ? before.get(lit.name) : undefined;
        values.set(lit.name, kept ?? lit.value);
        literals.set(lit.name, lit.value);
      }
    },
    setValue(name, value) {
      calls.push({ method: 'setValue', args: [name, value] });
      if (!values.has(name) || typeof value !== 'number')
        throw new Error(`${name} is not a slider`);
      values.set(name, value);
      for (const h of listeners.value) h({ name, value });
    },
    getValue: name => values.get(name),
    diagnostics: () => diagnostics,
    describe: id => ({ drawnAs: id === 'wave' ? 'line' : null, reason: 'test' }),
    on(event: 'value' | 'diagnostics' | 'select' | 'time', handler: never) {
      const set = (listeners[event as 'value'] ?? new Set()) as Set<unknown>;
      set.add(handler);
      return () => set.delete(handler);
    },
    emitDiagnostics(d) {
      diagnostics = d;
      for (const h of listeners.diagnostics) h(d);
    },
  };
  return plot;
}

test('editor-cells: literal definitions', t => {
  t.deepEqual(literalDefinition('m := 7'), { name: 'm', value: 7 });
  t.deepEqual(literalDefinition('  a:=-0.5 '), { name: 'a', value: -0.5 });
  t.deepEqual(literalDefinition('e2 := 1e-3'), { name: 'e2', value: 0.001 });
  t.equal(literalDefinition('m := 2 * 3'), null, 'an expression is not a literal');
  t.equal(literalDefinition('y = 3'), null, 'an equation is not a definition');
  t.equal(literalDefinition('f(x) := 3'), null, 'a function is not a literal');
  t.end();
});

test('editor-cells: slider range defaults follow D28', t => {
  t.deepEqual(sliderRange({}, 7), [0, 14]);
  t.deepEqual(sliderRange({}, 0), [-1, 1]);
  t.deepEqual(sliderRange({}, -2), [-4, 0]);
  t.deepEqual(sliderRange({ min: 1 }, 7), [1, 14]);
  t.end();
});

test('editor-cells: a style typed in a field is sent as it is typed', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));
  ed.setDisplay('wave', 'line-color', 'rgb', true);
  ed.setDisplay('wave', 'line-color', 'rgba(0, 0, 0, 0.5)', true);
  t.equal(emitted.length, 2, 'each keystroke is sent, after the pause');
  t.deepEqual(emitted[1].cells[2].display, { 'line-color': 'rgba(0, 0, 0, 0.5)' });
  ed.flush();
  t.equal(emitted.length, 2, 'a flush with nothing waiting sends nothing');
  t.end();
});

test('editor-cells: add, delete and reorder; ids stay unique', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));

  const a = ed.add();
  const b = ed.add(0);
  const c = ed.add(1, { text: 'a note' });
  const ids = ed.cells().map(x => x.id);
  t.equal(new Set(ids).size, ids.length, `ids are unique: ${ids.join(', ')}`);
  t.deepEqual([a, b, c], ['cell-1', 'cell-2', 'cell-3']);
  t.equal(ids[0], b, 'inserted at the front');
  t.deepEqual(ed.cells()[1], { id: c, text: 'a note' }, 'a note cell');
  t.equal(emitted.length, 3, 'each add emits a definition');

  ed.move('wave', -1);
  t.deepEqual(
    ed.cells().map(x => x.id),
    ['cell-2', 'cell-3', 'k', 'wave', 'm', 'cell-1']
  );
  ed.move('cell-2', -1); // already first: no-op
  ed.remove('cell-3');
  t.deepEqual(
    ed.cells().map(x => x.id),
    ['cell-2', 'k', 'wave', 'm', 'cell-1']
  );
  t.equal(emitted.length, 5, 'move and remove emit; a no-op move does not');
  const last = emitted[emitted.length - 1];
  t.deepEqual(last.view, { 'x-range': [-6, 6] }, 'other keys are kept');
  t.deepEqual(
    last.cells[2],
    { id: 'wave', value: 'y = m * sin(k * x)', display: { 'line-color': 'red' } },
    'cell keys are kept'
  );
  t.deepEqual(
    last.cells.map(x => x.id),
    [undefined, 'k', 'wave', 'm', undefined],
    'new cells are written without ids; written ids are kept (ticket 0419)'
  );
  t.deepEqual(last.cells[4], { value: '' }, 'a new cell is just its value');
  t.equal(ed.add(), 'cell-4', 'a deleted id is not reused (ticket 0374)');
  t.equal(freshId(['cell-2', 'wave', 'cell-10', 'cell-x', 'cell-03']), 'cell-11');
  t.equal(freshId([]), 'cell-1');
  t.equal(freshId(['cell-2'], 7), 'cell-8', 'the floor is the largest handed out');
  t.end();
});

test('editor-cells: a row is named by what it defines, not its id (ticket 0374)', t => {
  t.equal(definedName('k := 3'), 'k');
  t.equal(definedName(' f(x, y) := x * y'), 'f');
  t.equal(definedName('y = sin(x)'), null);
  t.equal(definedName('z ** 2'), null);
  t.end();
});

test('editor-cells: typing emits the whole definition, debounced', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 1000 });
  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));
  ed.editValue('wave', 'y = m * cos(k * x)');
  ed.editValue('wave', 'y = m * cos(k * x) + 1');
  t.equal(emitted.length, 0, 'nothing before the debounce');
  ed.flush();
  t.equal(emitted.length, 1, 'one emit for the burst');
  t.equal(emitted[0].cells.length, 3, 'whole definition');
  t.equal(emitted[0].cells[2].value, 'y = m * cos(k * x) + 1');
  ed.destroy();
  t.end();
});

test('2701: a slider retyped to define no name is no longer a slider, on commit', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 1000 });
  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));
  ed.editValue('k', 'y');
  t.deepEqual(ed.cells()[0].slider, { min: 0, max: 10 }, 'a half-typed statement keeps its slider');
  ed.editValue('k', 'k := 4');
  ed.flush();
  t.deepEqual(ed.cells()[0].slider, { min: 0, max: 10 }, 'retyped as a name, still a slider');
  ed.editValue('k', 'y = sin(x)');
  ed.flush();
  t.equal(ed.cells()[0].slider, undefined, 'committed as a curve: the slider goes');
  t.deepEqual(
    emitted[emitted.length - 1].cells[0],
    { id: 'k', value: 'y = sin(x)' },
    'and is sent so'
  );
  ed.destroy();
  t.end();
});

test('editor-cells: upgrading m := 7 declares a slider the plot accepts', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const plot = spyPlot();
  connectCellsEditor(ed, plot);
  ed.toSlider('m');
  const sent = plot.calls.filter(c => c.method === 'set');
  t.equal(sent.length, 1, 'one set');
  const def = sent[0].args[0] as CellsDocument;
  t.deepEqual(
    def.cells[1],
    { id: 'm', value: 'm := 7', slider: { min: 0, max: 14 } },
    'slider key added; text untouched'
  );
  t.deepEqual(
    (parsePlotSpec(def).cells?.[1] as Cell | undefined)?.slider,
    { min: 0, max: 14 },
    'the plot schema accepts it'
  );
  t.equal(ed.sliderValue('m'), 7, 'the slider position comes back from getValue');

  ed.slide('m', 9);
  t.deepEqual(
    plot.calls[plot.calls.length - 1],
    { method: 'setValue', args: ['m', 9] },
    'and setValue reaches the plot'
  );
  t.equal(plot.getValue('m'), 9);

  ed.toConstant('m');
  const back = plot.calls[plot.calls.length - 1];
  t.equal(back.method, 'set', 'turning it back emits a definition');
  t.deepEqual(
    (back.args[0] as CellsDocument).cells[1],
    { id: 'm', value: 'm := 9' },
    'the constant keeps the value the statement shows (ticket 0375)'
  );
  t.equal(ed.sliderValue('m'), undefined, 'no slider control any more');

  ed.toSlider('wave'); // not a literal: ignored
  t.equal(plot.calls[plot.calls.length - 1], back, 'a non-literal cannot be upgraded');
  t.end();
});

test('editor-cells: id-less cells get row keys that are never written (ticket 0419)', t => {
  const ed = createCellsEditor({
    debounce: 0,
    definition: {
      cells: [
        { value: 'k := 2', slider: {} },
        { id: 'cell-1', value: 'y = k * x' },
        { text: 'a note' },
      ],
    },
  });
  const keys = ed.cells().map(c => c.id);
  t.equal(new Set(keys).size, 3, `every row has a unique key: ${keys.join(', ')}`);
  t.equal(keys[1], 'cell-1', 'a written id is the row key');
  t.deepEqual(
    ed.definition().cells,
    [{ value: 'k := 2', slider: {} }, { id: 'cell-1', value: 'y = k * x' }, { text: 'a note' }],
    'the definition carries only the written id'
  );

  // A plot that assigned its own ids, unlike the editor's keys.
  const plot = spyPlot();
  const described: string[] = [];
  const plotIds = ['cell-3', 'cell-1', 'cell-4'];
  Object.assign(plot, {
    cellIds: () => plotIds,
    describe: (id: string) => {
      described.push(id);
      return { drawing: null, reason: id };
    },
  });
  connectCellsEditor(ed, plot).push();
  t.deepEqual(described.slice(-3), plotIds, 'describe is called with the plot ids, by position');
  t.equal(ed.description(keys[2])?.reason, 'cell-4', 'and filed under the row key');
  plot.emitDiagnostics([{ severity: 'error', message: 'bad', cellId: 'cell-3' }]);
  t.equal(
    ed.diagnostics().byCell.get(keys[0])?.[0]?.message,
    'bad',
    "a diagnostic on the plot's cell-3 shows on the first row"
  );
  t.end();
});

test('editor-cells: dragging a slider calls setValue and never set', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const plot = spyPlot();
  const conn = connectCellsEditor(ed, plot);
  conn.push();
  plot.calls.length = 0;
  for (const v of [3.5, 4, 4.5, 5]) ed.slide('k', v);
  t.deepEqual(
    plot.calls.map(c => c.method),
    ['setValue', 'setValue', 'setValue', 'setValue'],
    'only setValue'
  );
  t.deepEqual(plot.calls[3].args, ['k', 5]);
  t.equal(ed.sliderValue('k'), 5, 'the editor shows the live value');
  conn.disconnect();
  t.end();
});

test('editor-cells: a slider statement says its live value (ticket 0375)', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const plot = spyPlot();
  const conn = connectCellsEditor(ed, plot);
  conn.push();
  plot.calls.length = 0;

  // A drag rounds to about a thousandth of the range [0, 10] and rewrites the text.
  ed.slide('k', 2.3456789);
  t.equal(ed.cells()[0].value, 'k := 2.35', 'the text follows the drag');
  t.deepEqual(plot.calls.at(-1)?.args, ['k', 2.35], 'the plot gets the value the text says');
  t.equal(ed.sliderValue('k'), 2.35);

  // A program's setValue: the text follows too.
  plot.setValue('k', 7.25);
  t.equal(ed.cells()[0].value, 'k := 7.25', 'the text follows the value event');

  // Typing a number moves the slider without a set, and is not rewritten under the cursor.
  ed.editValue('k', 'k := 0.');
  t.equal(ed.cells()[0].value, 'k := 0.', 'typed text is left as typed');
  ed.editValue('k', 'k := 0.7');
  t.ok(ed.isHeld('k'), 'typed text is held until the statement is evaluated');
  plot.setValue('k', 4);
  t.equal(ed.cells()[0].value, 'k := 0.7', 'a value event does not overwrite held text');
  t.notEqual(ed.sliderValue('k'), 0.7, 'held text does not move the slider');
  ed.flush();
  t.notOk(ed.isHeld('k'), 'flush sends it');
  t.equal(ed.cells()[0].value, 'k := 0.7', 'flush leaves the text as typed');
  t.equal(ed.sliderValue('k'), 0.7, 'evaluating a typed number moves the slider');
  t.notOk(
    plot.calls.some(c => c.method === 'set'),
    'no set for a drag, a value event or a typed number'
  );

  // Not a constant any more: a definition change, so `set`.
  ed.editValue('k', 'k := m + 1');
  t.notOk(
    plot.calls.some(c => c.method === 'set'),
    'held text is not sent while typing'
  );
  ed.flush();
  t.equal(plot.calls.at(-1)?.method, 'set', 'an expression goes to set');

  // Reset: the same literal as the plot last saw still restores the value.
  ed.load(definition());
  plot.calls.length = 0;
  conn.push();
  t.equal(ed.cells()[0].value, 'k := 3');
  t.equal(plot.getValue('k'), 3, 'reset restores the slider');
  t.equal(ed.sliderValue('k'), 3);
  conn.disconnect();
  t.end();
});

test('editor-cells: a default range is written out before the literal moves (ticket 0375)', t => {
  const ed = createCellsEditor({
    definition: { cells: [{ id: 'a', value: 'a :=  2', slider: {} }] },
    debounce: 0,
  });
  ed.setSliderValue('a', 2);
  ed.slide('a', 3);
  t.deepEqual(ed.cells()[0], { id: 'a', value: 'a :=  3', slider: { min: 0, max: 4 } });
  t.equal(withLiteral(' k := 1 ', 0.5), ' k := 0.5 ');
  t.end();
});

test('editor-cells: diagnostics go to their cell; ranges are marked', t => {
  const doc = definition();
  const { byCell, other } = diagnosticsByCell(
    [
      { severity: 'info', message: 'draws a curve', cellId: 'wave' },
      { severity: 'error', message: 'unexpected )', cellId: 'wave', range: [4, 5] },
      { severity: 'error', message: 'bad slider', path: ['cells', 0, 'slider'] },
      { severity: 'error', message: 'unknown key', path: ['color'] },
      { severity: 'warning', message: 'gone', cellId: 'nope' },
    ],
    doc
  );
  t.deepEqual([...byCell.keys()], ['wave', 'k']);
  t.equal(byCell.get('wave')?.length, 1, 'info dropped');
  t.equal(byCell.get('k')?.[0].message, 'bad slider', 'path into cells maps to the cell');
  t.deepEqual(
    other.map(d => d.message),
    ['unknown key', 'gone']
  );

  t.deepEqual(markRange('y = cos(xx)', [8, 10]), { before: 'y = cos(', marked: 'xx', after: ')' });
  t.deepEqual(
    markRange('y = (', [5, 5]),
    { before: 'y = (', marked: ' ', after: '' },
    'empty range at end'
  );
  t.deepEqual(
    markRange('y = )', [4, 4]),
    { before: 'y = ', marked: ')', after: '' },
    'empty range marks a char'
  );
  t.equal(
    withoutLeadQuote('`y = y0 + sinc(omega*x)` pairs lists of different lengths', [
      'y0',
      'y = y0 + sinc(omega * x)',
    ]),
    'pairs lists of different lengths',
    'a message that quotes the marked text again starts after it'
  );
  t.equal(
    withoutLeadQuote('`p`: a set has no order', ['p']),
    'a set has no order',
    'and its colon'
  );
  t.equal(
    withoutLeadQuote('`q` is a set', ['y = q']),
    '`q` is a set',
    'a quote of something else is kept'
  );
  t.end();
});

test('editor-cells: the plot diagnostics event reaches the editor', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const plot = spyPlot();
  connectCellsEditor(ed, plot);
  plot.emitDiagnostics([
    { severity: 'error', message: 'xx is not defined', cellId: 'wave', range: [10, 12] },
  ]);
  t.equal(ed.diagnostics().byCell.get('wave')?.[0].message, 'xx is not defined');
  t.end();
});

test('editor-cells: definitions it cannot show are refused, not mangled', t => {
  t.ok('reason' in toDocument([]), 'array');
  t.ok('reason' in toDocument({ cells: {} }), 'cells not a list');
  t.ok('reason' in toDocument({ cells: [{ id: 3, value: 'y = x' }] }), 'a non-string id');
  t.notOk('reason' in toDocument({ cells: [{ value: 'y = x' }] }), 'a missing id is fine');
  t.ok('reason' in toDocument({ cells: ['y = x'] }), 'bare string');
  t.deepEqual(
    toDocument({}),
    { document: { cells: [] }, keys: new Set(), entries: [] },
    'no cells is an empty list'
  );
  const ed = createCellsEditor({ definition: definition() });
  t.ok(ed.load({ cells: 3 }), 'load returns a reason');
  t.equal(ed.cells().length, 3, 'and keeps the document');
  t.end();
});

test('editor-cells: no @versiera or viewer imports', t => {
  const parts = readdirSync(new URL('../src/cells/', import.meta.url)).map(f => `cells/${f}`);
  t.ok(parts.length > 5, `cells.ts and its ${parts.length} parts`);
  for (const file of ['cells.ts', ...parts]) {
    const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    t.notOk(
      /from\s+['"]@versiera|import\(\s*['"]@versiera/.test(src),
      `${file} does not import @versiera`
    );
    const outside = file === 'cells.ts' ? /from\s+['"]\.\.\// : /from\s+['"]\.\.\/\.\.\//;
    t.notOk(outside.test(src), 'nor anything outside the package');
    t.notOk(
      /from\s+['"]\.\.?\/(?:connect|attach|json|time-bar)\.js/.test(src),
      'nor what puts the parts together, nor the other views'
    );
  }
  const style = readFileSync(new URL('../src/style.ts', import.meta.url), 'utf8');
  t.notOk(
    /from\s+['"]@versiera|import\(\s*['"]@versiera/.test(style),
    'the style panel does not import @versiera'
  );
  t.notOk(
    /^import (?!type)[^;]*from\s+['"]\.\/(?!(?:code|complete)\.js)/m.test(style),
    'the style panel imports only types from the editor, and the code helpers'
  );
  const code = readFileSync(new URL('../src/code.ts', import.meta.url), 'utf8');
  t.notOk(/^import\b/m.test(code), 'which import nothing');
  const complete = readFileSync(new URL('../src/complete.ts', import.meta.url), 'utf8');
  t.notOk(/^import\b/m.test(complete), 'nor does the completion list');
  t.end();
});

/** A span on the log scale, as a slider row makes it. */
const logSpan = (lo: number, hi: number, step?: number) =>
  sliderSpan({ min: lo, max: hi, step, transform: 'log' }, 1);

test('2855: a log slider spreads its decades evenly', t => {
  const span = logSpan(0.01, 100);
  t.ok(Math.abs(sliderShare(1, span) - 0.5) < 1e-12, 'one is the middle of 0.01 to 100');
  t.ok(Math.abs(sliderValueAtShare(0.25, span) - 0.1) < 1e-12);
  t.deepEqual(
    [0, 1].map(f => sliderValueAtShare(f, span)),
    [0.01, 100],
    'the ends exactly'
  );
  t.deepEqual(
    [-5, 0, 1e9].map(v => sliderShare(v, span)),
    [0, 0, 1],
    'past an end is the end'
  );
  const below = logSpan(-100, -0.01);
  t.ok(Math.abs(sliderValueAtShare(0.5, below) + 1) < 1e-12, 'a range below zero too');
  const whole = logSpan(1, 1000, 10);
  t.equal(sliderValueAtShare(0.5, whole), 31, 'steps count from the minimum');
  t.equal(sliderValueAtShare(1, whole), 991, 'and end at the last one');
  t.equal(sliderShare(5, logSpan(0, 10)), 0.5, 'a range with zero is linear');
  t.end();
});

test('2855: a log slider keeps the digits of a small value', t => {
  const span = logSpan(1e-5, 1000);
  t.equal(formatReadout(0.0000316227766, span), '0.0000316');
  t.equal(formatReadout(316.227766, span), '316', 'and drops those of a large one');
  t.equal(sliderStatementValue(0.0000316227766, span), 0.0000316);
  t.equal(sliderStatementValue(1e-5, span), 1e-5);
  t.equal(formatReadout(3.16227766e-12, logSpan(1e-15, 1)), '3.16e-12');
  t.end();
});

test('2855: making a slider logarithmic gives it a range that can be', t => {
  const log = { transform: 'log' } as const;
  t.deepEqual(sliderRange(log, 0.7), [0.07, 7], 'a tenth to ten times');
  t.deepEqual(sliderRange(log, -2), [-20, -0.2]);
  t.deepEqual(withLogScale({ min: 0.5, max: 9, step: 1 }, 3), {
    min: 0.5,
    max: 9,
    step: 1,
    ...log,
  });
  t.deepEqual(withLogScale({}, 3), { min: 0.3, max: 6, ...log }, 'the usual 0 to 6');
  t.deepEqual(withLogScale({ min: -5, max: 5 }, 2), { min: 0.2, max: 5, ...log });
  t.deepEqual(withLogScale({ min: -5, max: 5 }, -2), { min: -5, max: -0.2, ...log });
  t.deepEqual(withLogScale({ min: 0, max: 10 }, 0), { min: 0.01, max: 10, ...log });
  const ed = createCellsEditor({
    definition: { cells: [{ id: 'a', value: 'a := 2', slider: {} }] },
    debounce: 0,
  });
  ed.setTransform('a', 'log');
  t.deepEqual(ed.cells()[0].slider, { min: 0.2, max: 4, ...log });
  ed.setRange('a', { max: 100 });
  t.deepEqual(ed.cells()[0].slider, { min: 0.2, max: 100, ...log }, 'a new end keeps the scale');
  ed.slide('a', 0.2134567);
  t.equal(ed.cells()[0].value, 'a := 0.213');
  ed.setTransform('a', undefined);
  t.deepEqual(ed.cells()[0].slider, { min: 0.2, max: 100 });
  ed.setTransform('a', ' a^3 ');
  t.deepEqual(ed.cells()[0].slider, { min: 0.2, max: 100, transform: 'a^3' }, 'a written one');
  ed.setTransform('a', 'sqrt');
  t.deepEqual(
    ed.cells()[0].slider,
    { min: 0.2, max: 100, transform: 'sqrt' },
    'another replaces it'
  );
  ed.setTransform('a', '');
  t.deepEqual(ed.cells()[0].slider, { min: 0.2, max: 100 }, 'none is linear');
  t.end();
});

test('cells editor: the slider readout is rounded to the range or step (ticket 0311)', t => {
  t.equal(formatReadout(1.4266666666667, { lo: 0, hi: 2 }), '1.427', 'a thousandth of the range');
  t.equal(formatReadout(13.333333, { lo: 0, hi: 60 }), '13.33', 'range 60: two decimals');
  t.equal(formatReadout(3, { lo: 0, hi: 10, step: 1 }), '3', 'a whole step: no decimals');
  t.equal(formatReadout(0.25, { lo: 0, hi: 1, step: 0.05 }), '0.25', 'step 0.05');
  t.equal(formatReadout(-0.0001, { lo: -1, hi: 1 }), '0.000', 'no negative zero');
  t.end();
});

test('editor-cells: a shader cell is edited as shader text (ticket 0336)', t => {
  const shader = [
    'let r = length(u.xy);',
    'let wave = 0.5 + 0.5 * sin(k * r);',
    'let shade = mix(vec3f(0.1), vec3f(0.9), wave);',
    'return vec4f(shade, 1.0);',
  ].join('\n');
  const def = { cells: [{ value: 'k := 3', slider: { min: 0, max: 9 } }, { shader }] };
  const ed = createCellsEditor({ definition: def, debounce: 0 });
  const ripples = ed.cells().find(c => c.shader !== undefined);
  t.ok(ripples, 'it has a shader cell');
  t.equal(cellKind(ripples!), 'shader');
  t.equal(cellKind({ id: 'n', text: '' }), 'note');
  t.equal(cellKind({ id: 'w', value: 'y = x' }), 'value');
  t.ok((ripples!.shader ?? '').split('\n').length > 3, 'its WGSL spans several lines');

  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));
  const text = 'return vec4f(0.0, 0.0, 1.0, 1.0);';
  ed.editShader(ripples!.id, text);
  t.equal(emitted.length, 1, 'an edit emits the definition');
  const cell = emitted[0].cells.find(c => c.shader !== undefined);
  t.equal(cell?.shader, text, 'the edit lands in `shader`');
  t.notOk('value' in (cell ?? {}), 'and the cell gets no `value`');
  const parsed = parsePlotSpec(emitted[0]).cells?.find(c => 'shader' in c);
  t.equal(
    (parsed as { shader?: string } | undefined)?.shader,
    text,
    'the plot schema keeps it a shader cell'
  );

  ed.editShader(ripples!.id, text);
  t.equal(emitted.length, 1, 'an unchanged edit emits nothing');
  t.ok(
    'reason' in toDocument({ cells: [{ id: 's', shader: 3 }] }),
    'a non-string shader is refused'
  );
  t.end();
});

test('editor-cells: a shader diagnostic quotes the lines its range is on (ticket 0336)', t => {
  const text = 'let a = 1.0;\nlet b = oops(a);\nreturn vec4f(b);';
  const start = text.indexOf('oops');
  t.deepEqual(excerptLines(text, [start, start + 4]), {
    text: 'let b = oops(a);',
    range: [8, 12],
    line: 2,
  });
  t.deepEqual(
    excerptLines(text, [0, 3]),
    { text: 'let a = 1.0;', range: [0, 3], line: 1 },
    'first line'
  );
  const end = text.length;
  t.deepEqual(
    excerptLines(text, [end, end]),
    { text: 'return vec4f(b);', range: [16, 16], line: 3 },
    'empty range at the end'
  );
  t.deepEqual(
    excerptLines('a\nbc\nd', [1, 4]).text,
    'a\nbc',
    'a range across lines keeps every line it touches'
  );
  t.deepEqual(
    excerptLines('(\n  1 +\n  * 2)', [10, 11]),
    { text: '* 2)', range: [0, 1], line: 3 },
    'without its indent'
  );
  t.end();
});

test('formulaFor: the injected LaTeX path (ticket 0352)', t => {
  const calls: string[] = [];
  const latex = (value: string): string => {
    calls.push(value);
    if (value.includes('(')) throw new Error('does not parse');
    return `\\TeX{${value}}`;
  };
  const cell = (value: string) => ({ id: 'c', value });
  t.equal(
    formulaFor(cell('y = x^2'), latex, false),
    '\\TeX{y = x^2}',
    'a statement shows its LaTeX'
  );
  t.equal(formulaFor(cell('y = sin(x'), latex, false), null, 'text latex cannot read shows none');
  t.equal(formulaFor(cell('y = x^2'), latex, true), null, 'a cell with an error shows none');
  t.equal(
    formulaFor(cell('k := 3'), latex, false),
    '\\TeX{k := 3}',
    'a plain constant is typeset: omega := 2 reads ω'
  );
  t.equal(
    formulaFor({ id: 'k', value: 'k := 2.5', slider: {} }, latex, false),
    '\\TeX{k := 2.5}',
    'a slider shows its statement (ticket 0393)'
  );
  t.equal(formulaFor(cell('   '), latex, false), null, 'empty text shows none');
  t.equal(formulaFor({ id: 'n', text: 'prose' }, latex, false), null, 'a note shows none');
  t.equal(formulaFor({ id: 's', shader: 'return x;' }, latex, false), null, 'a shader shows none');
  t.equal(formulaFor(cell('y = x'), undefined, false), null, 'no printer, no formula');
  t.equal(
    formulaFor(cell('y = x'), () => null, false),
    null,
    'a null result shows none'
  );
  t.deepEqual(
    calls,
    ['y = x^2', 'y = sin(x', 'k := 3', 'k := 2.5'],
    'latex is only asked about statements it could show'
  );
  t.end();
});

// Ticket 0420: the row's kind icon, its label and its reason. The label
// is the value's type, as `describe()` words it (D54 §2).
test('editor-cells: every drawing has its own icon and can be hidden', t => {
  // A drawing missing from the icon table showed the empty-cell dot and
  // offered no visibility toggle (a region did).
  for (const { type } of PROPERTY_SPEC.drawings) {
    for (const drawnAs of type === 'point'
      ? ['point', 'points']
      : type === 'text'
        ? ['text', 'tex']
        : [type]) {
      const info = kindInfo({ id: 'a', value: 'v' }, { drawnAs, reason: 'r' }, false);
      t.notEqual(info.icon, 'pending', `${drawnAs} has an icon`);
      t.ok(canHide({ id: 'a', value: 'v' }, info), `${drawnAs} can be hidden`);
    }
  }
  t.end();
});

test('editor-cells: kindInfo gives the icon, label and reason', t => {
  const curve = {
    type: 'an equation',
    meaning: 'equation',
    drawnAs: 'line',
    reason: '`y = …` in x',
  };
  t.deepEqual(kindInfo({ id: 'a', value: 'y = x' }, curve, false), {
    icon: 'implicit',
    label: 'an equation',
    reason: '`y = …` in x',
    ok: true,
  });
  const d = (drawnAs: string | null, type?: string, meaning?: string) => ({
    drawnAs,
    reason: 'r',
    ...(type ? { type } : {}),
    ...(meaning ? { meaning } : {}),
  });
  const cases: [Parameters<typeof kindInfo>, string, string][] = [
    [
      [{ id: 'a', value: 'sin(x)' }, d('line', 'a real number in x', 'graph'), false],
      'explicit',
      'a real number in x',
    ],
    [
      [{ id: 'a', value: 'x*y' }, d('scalar-field', 'a real field'), false],
      'scalar-field',
      'a real field',
    ],
    [
      [{ id: 'a', value: '1/z' }, d('complex-field', 'a complex field'), false],
      'complex-field',
      'a complex field',
    ],
    [[{ id: 'a', value: '(1, 2)' }, d('point', 'a point'), false], 'point', 'a point'],
    [
      [{ id: 'a', value: '{ (0, 1), (1, 2) }' }, d('points', 'a set of 2 points'), false],
      'point',
      'a set of 2 points',
    ],
    [
      [{ id: 'a', value: 'line((0, 1), (1, 2))' }, d('line', 'a line', 'line'), false],
      'polyline',
      'a line',
    ],
    [
      [
        { id: 'a', value: '{ flow((y, -x), (1, 0), t) : 0 <= t <= 6 }' },
        d('line', 'a curve', 'curve'),
        false,
      ],
      'parametric',
      'a curve',
    ],
    [[{ id: 'a', value: 'k := 1', slider: {} }, d(null), false], 'slider', 'slider'],
    [[{ id: 'a', value: 'k := 1' }, d(null), false], 'definition', 'definition'],
    // D34's drawings (ticket 0470), by `describe()`'s names.
    [[{ id: 'a', value: "text('hi', (0, 0))" }, d('text', 'text'), false], 'text', 'text'],
    [
      [{ id: 'a', value: "tex('x', (0, 0))" }, d('tex', 'a TeX formula'), false],
      'tex',
      'a TeX formula',
    ],
    [
      [{ id: 'a', value: 'circle((0, 0), 1)' }, d('circle', 'a circle'), false],
      'circle',
      'a circle',
    ],
    [
      [{ id: 'a', value: 'polygon([(0, 0), (1, 0), (0, 1)])' }, d('polygon', 'a polygon'), false],
      'polygon',
      'a polygon',
    ],
    [
      [{ id: 'a', value: '{ (u, v) : 0 <= u <= 1, 0 <= v <= 1 }' }, d('region', 'a region'), false],
      'region',
      'a region',
    ],
    [
      [{ id: 'a', value: 'segment((0, 0), (1, 1))' }, d('line', 'a segment', 'segment'), false],
      'segment',
      'a segment',
    ],
    [[{ id: 'a', text: 'hi' }, undefined, false], 'grip', 'note'],
    [[{ id: 'a', shader: 'x' }, d('shader', 'a shader'), false], 'shader', 'shader'],
    [[{ id: 'a', shader: 'x' }, undefined, true], 'shader', 'shader, not drawn'],
    [[{ id: 'a', value: 'y = qq' }, undefined, true], 'error', 'not drawn'],
    [[{ id: 'a', value: 'y = x' }, undefined, false], 'pending', 'cell'],
    [[{ id: 'a', value: 'y = x' }, d('something new'), false], 'pending', 'something new'],
  ];
  for (const [args, icon, label] of cases) {
    const info = kindInfo(...args);
    t.equal(`${info.icon} / ${info.label}`, `${icon} / ${label}`, JSON.stringify(args[0]));
  }
  t.equal(kindInfo({ id: 'a', value: 'y = qq' }, undefined, true).ok, false, 'an error is not ok');
  t.ok(kindInfo({ id: 'n', text: '' }, undefined, false).reason.length > 0, 'a note has a reason');
  const svg = iconSvg('explicit');
  t.ok(
    svg.startsWith('<svg') && svg.includes('aria-hidden="true"'),
    'icons are hidden from screen readers'
  );
  t.end();
});

test('editor-cells: remove returns the cell and its index, and add puts it back', t => {
  const ed = createCellsEditor({
    debounce: 0,
    definition: {
      cells: [
        { id: 'a', value: 'a := 1' },
        { id: 'b', value: 'y = a*x', display: { 'line-color': 'red' } },
        { id: 'c', text: 'n' },
      ],
    },
  });
  const removed = ed.remove('b');
  t.deepEqual(removed, {
    cell: { id: 'b', value: 'y = a*x', display: { 'line-color': 'red' } },
    index: 1,
  });
  t.equal(ed.remove('nope'), null, 'nothing to remove is null');
  if (removed) ed.add(removed.index, removed.cell);
  t.deepEqual(
    ed.cells().map(c => c.id),
    ['a', 'b', 'c'],
    'undo restores the order'
  );
  t.deepEqual(ed.cells()[1].display, { 'line-color': 'red' }, 'and the whole cell');
  t.end();
});

// Ticket 0421: a drop moves a cell to an index, as the keyboard's `move` does by steps.
test('editor-cells: moveTo reorders like a drop and emits one definition', t => {
  const ed = createCellsEditor({
    debounce: 0,
    definition: { cells: ['a', 'b', 'c', 'd'].map(id => ({ id, value: `${id} := 1` })) },
  });
  const emitted: string[][] = [];
  ed.onDefinition(d => emitted.push(d.cells.map(c => c.id ?? '')));
  ed.moveTo('a', 2);
  t.deepEqual(
    ed.cells().map(c => c.id),
    ['b', 'c', 'a', 'd'],
    'down to index 2'
  );
  ed.moveTo('d', 0);
  t.deepEqual(
    ed.cells().map(c => c.id),
    ['d', 'b', 'c', 'a'],
    'up to the top'
  );
  ed.moveTo('c', 99);
  t.deepEqual(
    ed.cells().map(c => c.id),
    ['d', 'b', 'a', 'c'],
    'clamped to the end'
  );
  ed.moveTo('b', 1);
  ed.moveTo('zz', 0);
  t.equal(emitted.length, 3, 'one definition per actual move; none for no-ops');
  t.end();
});

// Ticket 1395: an Option-drag (or Alt+Shift+arrow) copies a cell.
test('editor-cells: duplicate inserts the cell as written, without its id, in one definition', t => {
  const ed = createCellsEditor({
    debounce: 0,
    definition: {
      cells: [
        {
          id: 'curve',
          value: 'y = sin(x)',
          display: { 'line-color': '#d62728', visible: false },
          numbers: 'real',
        },
        { value: 'k := 2', slider: { min: 0, max: 4 } },
        { text: 'a note' },
      ],
    },
  });
  const emitted: WrittenDocument[] = [];
  ed.onDefinition(d => emitted.push(d));
  const copy = ed.duplicate('curve', 2);
  t.ok(copy !== null && copy !== 'curve', 'the copy gets a new row key');
  t.equal(emitted.length, 1, 'one definition');
  t.deepEqual(
    emitted[0].cells,
    [
      {
        id: 'curve',
        value: 'y = sin(x)',
        display: { 'line-color': '#d62728', visible: false },
        numbers: 'real',
      },
      { value: 'k := 2', slider: { min: 0, max: 4 } },
      {
        value: 'y = sin(x)',
        display: { 'line-color': '#d62728', visible: false },
        numbers: 'real',
      },
      { text: 'a note' },
    ],
    'the original stays; the copy lands at index 2 without a written id'
  );
  const slider = ed.cells()[1].id;
  ed.duplicate(slider, 0);
  t.deepEqual(
    emitted[1].cells[0],
    { value: 'k := 2', slider: { min: 0, max: 4 } },
    'a cell without a written id copies the same way'
  );
  ed.cells()[0].slider!.min = -9;
  t.equal(ed.cells()[2].slider!.min, 0, 'the copy shares nothing with the original');
  ed.duplicate(ed.cells()[4].id, 99);
  t.deepEqual(emitted[2].cells.at(-1), { text: 'a note' }, 'clamped to the end');
  t.equal(ed.duplicate('nope', 0), null, 'an unknown id does nothing');
  t.equal(emitted.length, 3, 'and emits nothing');
  t.end();
});

test('editor-cells: the kind tooltip closes on click and opens on keyboard focus (ticket 0543)', t => {
  const run = (events: TipEvent[]) => events.reduce(tipAfter, false);
  // The reproduction: hover, click, leave. The click used to focus the
  // icon, and focus kept the tip open after the pointer left.
  t.equal(run([{ type: 'enter', pointer: 'mouse' }]), true, 'hover opens it');
  t.equal(
    run([
      { type: 'enter', pointer: 'mouse' },
      { type: 'press', pointer: 'mouse' },
      { type: 'focus', focusVisible: false },
    ]),
    false,
    'a click closes it, and the focus that comes with the click does not reopen it'
  );
  t.equal(
    run([
      { type: 'enter', pointer: 'mouse' },
      { type: 'press', pointer: 'mouse' },
      { type: 'focus', focusVisible: false },
      { type: 'leave', pointer: 'mouse' },
    ]),
    false,
    'and leaving keeps it closed'
  );
  t.equal(
    run([
      { type: 'focus', focusVisible: true },
      { type: 'enter', pointer: 'mouse' },
      { type: 'leave', pointer: 'mouse' },
    ]),
    false,
    'leaving closes it even while the icon has focus'
  );
  t.equal(run([{ type: 'focus', focusVisible: true }]), true, 'keyboard focus opens it');
  t.equal(
    run([{ type: 'focus', focusVisible: true }, { type: 'escape' }]),
    false,
    'Escape closes it'
  );
  t.equal(run([{ type: 'focus', focusVisible: true }, { type: 'blur' }]), false, 'blur too');
  t.equal(run([{ type: 'press', pointer: 'touch' }]), true, 'a tap opens it (no hover on touch)');
  t.equal(
    run([
      { type: 'press', pointer: 'touch' },
      { type: 'press', pointer: 'touch' },
    ]),
    false,
    'a second tap closes it'
  );
  t.equal(
    run([
      { type: 'press', pointer: 'touch' },
      { type: 'leave', pointer: 'touch' },
    ]),
    true,
    'a touch leaving does not close it'
  );
  t.end();
});

test('editor-cells: which rows offer the visibility toggle (tickets 0543, 2102)', t => {
  const curve: DescriptionLike = {
    type: 'an equation',
    meaning: 'equation',
    drawnAs: 'line',
    reason: '',
  };
  const definition: DescriptionLike = { drawnAs: null, reason: '' };
  const info = (
    cell: { id: string; value: string; display?: Record<string, unknown> },
    d = curve,
    err = false,
    plotDisplay?: unknown
  ) => canHide(cell, kindInfo(cell, d, err), plotDisplay);
  t.ok(info({ id: 'a', value: 'y = x' }), 'a drawing');
  t.notOk(info({ id: 'a', value: 'f(x) := x' }, definition), 'not a definition');
  t.notOk(info({ id: 'a', value: 'y = q' }, curve, true), 'not a cell with an error');
  t.ok(
    info({ id: 'a', value: 'y = q', display: { visible: false } }, curve, true),
    'unless it is hidden already'
  );
  t.ok(
    info({ id: 'a', value: 'y = q' }, curve, true, { visible: false }),
    'or hidden by the plot-level default'
  );
  t.notOk(
    info({ id: 'a', value: 'y = x', display: { visible: 'n > 3' } }),
    'not a cell whose visible is a condition'
  );
  t.ok(
    canHide(
      { id: 's', shader: 'return vec4f(1.0);' },
      kindInfo({ id: 's', shader: '' }, undefined, false)
    ),
    'a shader'
  );
  // Ticket 0470: the kind icon of a D34 drawing toggles `visible` (ticket 0670).
  for (const drawnAs of ['text', 'tex', 'circle', 'polygon'])
    t.ok(info({ id: 'a', value: 'd' }, { drawnAs, reason: '' }), `a ${drawnAs}`);
  t.notOk(
    canHide({ id: 'n', text: 'hi' }, kindInfo({ id: 'n', text: 'hi' }, undefined, false)),
    'not a note'
  );
  t.end();
});

test('editor: setHidden writes or removes display.visible (tickets 0543, 2102)', t => {
  const ed = createCellsEditor({
    definition: { cells: [{ id: 'w', value: 'y = x', display: { 'line-color': 'red' } }] },
    debounce: 0,
  });
  const sent: unknown[] = [];
  ed.onDefinition(d => sent.push(d));
  ed.setHidden('w', true);
  t.deepEqual(
    ed.definition().cells[0],
    { id: 'w', value: 'y = x', display: { 'line-color': 'red', visible: false } },
    'hiding adds visible: false; the rest of display is untouched'
  );
  t.equal(sent.length, 1, 'and sends the definition at once');
  ed.setHidden('w', true);
  t.equal(sent.length, 1, 'hiding again sends nothing');
  ed.setHidden('w', false);
  t.deepEqual(
    ed.definition().cells[0],
    { id: 'w', value: 'y = x', display: { 'line-color': 'red' } },
    'showing removes it'
  );
  const accepted = parsePlotSpec({ cells: [{ value: 'y = x', display: { visible: false } }] });
  t.equal((accepted.cells?.[0] as Cell).display?.visible, false, 'and the plot schema takes it');

  const bare = createCellsEditor({ definition: { cells: [{ id: 'b', value: 'y = x' }] } });
  bare.setHidden('b', true);
  t.deepEqual(bare.definition().cells[0], { id: 'b', value: 'y = x', display: { visible: false } });
  bare.setHidden('b', false);
  t.deepEqual(bare.definition().cells[0], { id: 'b', value: 'y = x' }, 'an emptied display goes');

  const off = createCellsEditor({
    definition: { cells: [{ id: 'c', value: 'y = x' }], display: { visible: false } },
  });
  off.setHidden('c', false);
  t.deepEqual(
    off.definition().cells[0],
    { id: 'c', value: 'y = x', display: { visible: true } },
    'under a plot-level false, showing writes true'
  );
  off.setHidden('c', true);
  t.deepEqual(off.definition().cells[0], { id: 'c', value: 'y = x' }, 'and hiding removes it');

  const cond = createCellsEditor({
    definition: { cells: [{ id: 'd', value: 'y = x', display: { visible: 'n > 3' } }] },
  });
  cond.setHidden('d', true);
  t.deepEqual(
    cond.definition().cells[0],
    { id: 'd', value: 'y = x', display: { visible: 'n > 3' } },
    'a condition is never overwritten'
  );
  t.end();
});

test('the row being typed in: a fixed problem clears at once, a new one waits (ticket 0618)', t => {
  const err: DiagnosticLike = { severity: 'error', message: 'si is not defined', range: [4, 6] };
  t.equal(problemsKey('y = si', []), '', 'no problems has the empty key');
  const shown = problemsKey('y = si', [err]);
  t.notEqual(shown, '', 'a problem has a key');
  t.notEqual(problemsKey('y = sin', [err]), shown, 'it quotes the text, so the text is in the key');
  t.equal(typingProblems('', ''), 'keep', 'none before or after');
  t.equal(typingProblems(shown, shown), 'keep', 'the same problems stay');
  t.equal(typingProblems(shown, ''), 'show', 'fixed: cleared at once');
  t.equal(typingProblems('', shown), 'hold', 'a new problem waits for a pause');
  t.equal(typingProblems(shown, problemsKey('y = s', [err])), 'hold', 'a changed one too');
  t.end();
});

test('deleting style or view in the JSON tab clears it (ticket 1925)', t => {
  const cells = [{ value: 'y = sin(x)' }];
  const styled = { cells, style: { 'axis-visible': true }, view: { 'x-range': [-2, 2] } };
  const bare = { cells };
  t.deepEqual(
    jsonEditDefinition(styled, bare),
    { cells, style: {}, view: {} },
    'a deleted style and view are sent as {}'
  );
  t.deepEqual(bare, { cells }, 'the edited text is not changed');
  t.deepEqual(
    jsonEditDefinition({ cells, style: { a: 1 } }, bare),
    { cells, style: {} },
    'only the key that was deleted'
  );
  t.equal(jsonEditDefinition(bare, bare), bare, 'absent from both: sent as it is, so a pan stays');
  t.equal(jsonEditDefinition(undefined, bare), bare, 'the first edit, or after the cell editor');
  t.equal(jsonEditDefinition(styled, styled), styled, 'kept keys as written');
  const restyled = { cells, style: { 'grid-major-visible': false } };
  t.deepEqual(
    jsonEditDefinition(styled, restyled),
    { cells, style: restyled.style, view: {} },
    'a changed style as written'
  );
  t.equal(jsonEditDefinition(styled, null), null, 'anything else as it is');
  t.equal(jsonEditDefinition([1], bare), bare, 'a previous that is not an object');
  t.end();
});

test('slow values wait for the pointer to be released (ticket 2756)', async t => {
  const ed = createCellsEditor({
    definition: { cells: [{ value: 'a := 1', slider: { min: 0, max: 2 } }] },
    debounce: 0,
  });
  let asked = 0;
  let changed: (e: { name: string; value: number }) => void = () => {};
  const plot = {
    ...spyPlot(),
    describe(_id: string, options?: { value?: boolean }) {
      if (options?.value) {
        asked++;
        const until = performance.now() + 60;
        while (performance.now() < until);
      }
      return undefined;
    },
    on(type: string, f: never) {
      if (type === 'value') changed = f;
      return () => {};
    },
  } as unknown as CellsPlot;
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const page = new EventTarget();
  Object.defineProperty(globalThis, 'window', { value: page, configurable: true });
  const pointer = (type: string) =>
    page.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 }));
  const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  const connection = connectCellsEditor(ed, plot);
  if (had) Object.defineProperty(globalThis, 'window', had);
  else delete g.window;

  connection.push();
  const first = asked;
  t.ok(first > 0, 'worked out once at the start, which says that they are slow');
  pointer('pointerdown');
  changed({ name: 'a', value: 1.5 });
  await wait(250);
  t.equal(asked, first, 'not while the pointer is held still');
  pointer('pointerup');
  await wait(100);
  t.equal(asked, first + 1, 'once it is released');
  changed({ name: 'a', value: 1.2 });
  await wait(300);
  t.equal(asked, first + 2, 'and at rest with no pointer down, as from the keyboard');
  connection.disconnect();
  t.end();
});

test('Reset clears a style and view set since loading (ticket 1413)', t => {
  // The starter has neither: Reset sends `{}` for each, so `set` clears them.
  const starter = { cells: [{ value: 'y = sin(x)' }] };
  t.deepEqual(resetDefinition(starter), {
    cells: starter.cells,
    style: {},
    view: {},
    interactions: [...DEFAULT_INTERACTIONS],
  });
  t.deepEqual(starter, { cells: [{ value: 'y = sin(x)' }] }, 'the original is not changed');
  const own = {
    view: { 'x-range': [-1, 1] },
    style: { 'grid-major-visible': false },
    interactions: ['pan'],
    cells: [],
  };
  t.deepEqual(
    resetDefinition(own),
    own,
    'a written style, view and interactions are sent as written'
  );
  t.equal(resetDefinition(null), null, 'anything else as it is');

  // Through the glue: style set in the panel, then Reset.
  const ed = createCellsEditor({ definition: starter, debounce: 0 });
  const plot = spyPlot();
  const connection = connectCellsEditor(ed, plot);
  ed.setStyle('axis-visible', true);
  const styled = plot.calls[plot.calls.length - 1].args[0] as WrittenDocument;
  t.deepEqual(styled.style, { 'axis-visible': true }, 'the panel sends the style');
  ed.load(starter);
  connection.push(resetDefinition(ed.definition()));
  const reset = plot.calls[plot.calls.length - 1].args[0] as Record<string, unknown>;
  t.deepEqual(reset.style, {}, 'Reset clears the style');
  t.deepEqual(reset.view, {}, 'and the view');
  t.equal(ed.style(), undefined, 'the editor holds the original, with no style');

  // What the JSON tab shows: the plot's snapshot now has `style: {}`,
  // which the original did not write.
  const snapshot = { view: { 'x-range': [-5, 5], 'y-range': [-3, 3] }, style: {}, cells: [] };
  const live = liveCellsDefinition(snapshot, ed.definition());
  t.notOk('style' in live, 'no style the original lacked');
  t.deepEqual(live.view, snapshot.view, 'the live view');
  t.deepEqual(live.cells, starter.cells, "the editor's cells");
  t.deepEqual(
    liveCellsDefinition({ ...snapshot, style: { a: 1 } }, { cells: [], style: {} }).style,
    {},
    "a style the editor wrote is the editor's"
  );
  connection.disconnect();
  t.end();
});

test('deleting interactions in the JSON tab, or Reset, restores the default gestures (ticket 1945)', t => {
  const cells = [{ value: 'y = sin(x)' }];
  const still = { cells, interactions: [] };
  const bare = { cells };
  t.deepEqual(DEFAULT_INTERACTIONS, ['pan', 'zoom', 'reset'], 'the plot exports the D27 default');
  t.deepEqual(
    jsonEditDefinition(still, bare),
    { cells, interactions: DEFAULT_INTERACTIONS },
    'a deleted interactions is sent as the default list, not {}'
  );
  t.deepEqual(bare, { cells }, 'the edited text is not changed');
  t.equal(jsonEditDefinition(bare, bare), bare, 'absent from both: sent as it is');
  const panOnly = { cells, interactions: ['pan'] };
  t.equal(jsonEditDefinition(still, panOnly), panOnly, 'a changed list as written');

  const reset = resetDefinition(bare) as Record<string, unknown>;
  t.deepEqual(reset.interactions, DEFAULT_INTERACTIONS, 'Reset sends the default list');
  t.notEqual(reset.interactions, DEFAULT_INTERACTIONS, 'a copy, not the exported array');
  t.deepEqual(
    resetDefinition(still),
    { cells, interactions: [], style: {}, view: {} },
    'a written list is sent as written'
  );

  // Through the glue: the cell editor's Reset, then the JSON tab's text.
  const ed = createCellsEditor({ definition: still, debounce: 0 });
  const plot = spyPlot();
  const connection = connectCellsEditor(ed, plot);
  ed.load(bare);
  connection.push(resetDefinition(ed.definition()));
  const sent = plot.calls[plot.calls.length - 1].args[0] as Record<string, unknown>;
  t.deepEqual(sent.interactions, DEFAULT_INTERACTIONS, 'Reset attaches the default gestures');
  const snapshot = { view: {}, interactions: [...DEFAULT_INTERACTIONS], cells: [] };
  const live = liveCellsDefinition(snapshot, ed.definition());
  t.notOk('interactions' in live, 'the JSON tab gains no interactions the original lacked');
  t.deepEqual(
    liveCellsDefinition(snapshot, { cells: [], interactions: [] }).interactions,
    [],
    "a list the editor wrote is the editor's"
  );
  connection.disconnect();
  t.end();
});

test('editor-cells: with no text box open, ↑ and ↓ move between rows (ticket 1394)', t => {
  const key = (k: string, mods: Partial<RowKey> = {}): RowKey => ({
    key: k,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    ...mods,
  });
  // A statement, one with an error (its source closed), a rendered note, a shader.
  const ids = ['wave', 'broken', 'note', 'ripples', 'last'];
  const step = (at: string, k: string, focus: Parameters<typeof rowArrowKey>[1] = 'closed') => {
    const act = rowArrowKey(key(k), focus);
    return act?.action === 'focus' ? (neighborRow(ids, at, act.delta) ?? at) : at;
  };
  // Escape in `wave`, then ↓ ↓ ↑.
  const path = ['ArrowDown', 'ArrowDown', 'ArrowUp'].reduce<string[]>(
    (seen, k) => [...seen, step(seen[seen.length - 1], k)],
    ['wave']
  );
  t.deepEqual(path, ['wave', 'broken', 'note', 'broken'], '↓ ↓ ↑ steps down twice and back');
  t.equal(step('note', 'ArrowDown'), 'ripples', 'a rendered note steps on to a shader');
  t.equal(neighborRow(ids, 'wave', -1), null, 'nothing above the first row');
  t.equal(neighborRow(ids, 'last', 1), null, 'nothing below the last');
  t.equal(neighborRow(ids, 'gone', 1), null, 'nor from a row that is not there');

  const top = { atStart: true, atEnd: false };
  const bottom = { atStart: false, atEnd: true };
  const middle = { atStart: false, atEnd: false };
  t.equal(step('ripples', 'ArrowUp', top), 'note', 'a shader leaves upward from its start');
  t.equal(step('ripples', 'ArrowDown', bottom), 'last', 'and downward from its end');
  t.equal(rowArrowKey(key('ArrowDown'), top), null, 'elsewhere in it the caret moves');
  t.equal(rowArrowKey(key('ArrowUp'), middle), null, 'and in its middle');
  t.deepEqual(
    rowArrowKey(key('ArrowDown'), { atStart: true, atEnd: true }),
    { action: 'focus', delta: 1 },
    'an empty note leaves either way'
  );

  t.deepEqual(
    rowArrowKey(key('ArrowUp', { altKey: true }), 'closed'),
    { action: 'move', delta: -1 },
    'Alt+↑ on a closed row moves it, as on the kind icon'
  );
  t.deepEqual(
    rowArrowKey(key('ArrowDown', { altKey: true, shiftKey: true }), 'closed'),
    { action: 'copy', delta: 1 },
    'Alt+Shift+↓ copies it'
  );
  t.equal(rowArrowKey(key('ArrowUp', { altKey: true }), top), null, 'not from a text box');
  t.equal(
    rowArrowKey(key('ArrowDown', { shiftKey: true }), 'closed'),
    null,
    'Shift+↓ is not a step'
  );
  t.equal(rowArrowKey(key('ArrowDown', { metaKey: true }), 'closed'), null, 'nor Cmd+↓');
  t.equal(
    rowArrowKey(key('ArrowDown', { isComposing: true }), 'closed'),
    null,
    'nor while composing'
  );
  t.equal(rowArrowKey(key('ArrowLeft'), 'closed'), null, 'other keys pass');

  // Ticket 2523: j and k on a closed row; in text they are letters.
  t.deepEqual(rowArrowKey(key('j'), 'closed'), rowArrowKey(key('ArrowDown'), 'closed'), 'j is ↓');
  t.deepEqual(rowArrowKey(key('k'), 'closed'), rowArrowKey(key('ArrowUp'), 'closed'), 'k is ↑');
  t.equal(rowArrowKey(key('j'), { atStart: true, atEnd: true }), null, 'j is typed in a text box');
  for (const mod of ['altKey', 'shiftKey', 'ctrlKey', 'metaKey'])
    t.equal(rowArrowKey(key('k', { [mod]: true }), 'closed'), null, `${mod} with k passes`);
  t.end();
});

test('editor-cells: a new empty row has no problem and looks like a row waiting for input (ticket 1396)', t => {
  const ed = createCellsEditor({ definition: definition(), debounce: 0 });
  const added = ed.add();
  ed.add(undefined, { value: '   ' });
  // Plan what the editor writes, headless, as the viewer does.
  const cells = identifyCells(ed.definition().cells as { value?: string; slider?: object }[]);
  const compiled = compileProgram(
    {
      axes: ['x', 'y'],
      complex: 'z',
      cells: cells.map(c => ({
        id: c.id,
        source: c.value ?? '',
        ...(c.slider ? { slider: { min: 0, max: 10 } } : {}),
      })),
    },
    { registry: composeRegistry([]) }
  );
  const empty = cells.slice(-2).map(c => c.id);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.cellId !== undefined && empty.includes(d.cellId)),
    [],
    'the planner reports nothing for either empty row'
  );
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'and no error anywhere'
  );
  const info = kindInfo({ id: added, value: '' }, { drawnAs: null, reason: 'empty cell' }, false);
  t.deepEqual(
    [info.icon, info.label, info.ok],
    ['pending', 'empty cell', true],
    'the row is pending, not an error or a definition'
  );
  t.end();
});

test('editor-cells: Backspace and Delete remove a closed or empty row (ticket 1961)', t => {
  const key = (k: string, mods: Partial<RowKey> = {}): RowKey => ({
    key: k,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    ...mods,
  });
  t.deepEqual(
    rowDeleteKey(key('Backspace'), 'closed'),
    { toward: -1 },
    'Backspace on a closed row: up'
  );
  t.deepEqual(rowDeleteKey(key('Delete'), 'closed'), { toward: 1 }, 'Delete on a closed row: down');
  t.deepEqual(rowDeleteKey(key('Backspace'), 'empty'), { toward: -1 }, 'and in an empty text box');
  t.deepEqual(rowDeleteKey(key('Delete'), 'empty'), { toward: 1 }, 'Delete too');
  t.equal(rowDeleteKey(key('Backspace'), null), null, 'in text, the key edits it');
  for (const mod of ['altKey', 'shiftKey', 'ctrlKey', 'metaKey', 'isComposing'] as const)
    t.equal(rowDeleteKey(key('Delete', { [mod]: true }), 'closed'), null, `not with ${mod}`);
  t.equal(rowDeleteKey(key('x'), 'closed'), null, 'other keys pass');
  t.end();
});

test('2261: a boolean definition becomes a checkbox; a tick rewrites its text and emits a value', t => {
  t.deepEqual(booleanDefinition('on  :=  false'), { name: 'on', value: false });
  t.equal(booleanDefinition('on := 1'), null, 'a number is not a boolean definition');
  t.equal(withBoolean('on  :=  false ', true), 'on  :=  true ', 'the spacing is kept');
  const ed = createCellsEditor({
    debounce: 0,
    definition: {
      cells: [
        { id: 'on', value: 'on := false' },
        { id: 'k', value: 'k := 2' },
      ],
    },
  });
  const definitions: unknown[] = [];
  const values: unknown[] = [];
  ed.onDefinition(d => definitions.push(d));
  ed.onValue((name, value) => values.push([name, value]));
  ed.toCheckbox('k'); // not `true` or `false`: ignored
  t.equal(definitions.length, 0, 'a number cannot be a checkbox');
  ed.toCheckbox('on');
  t.equal(ed.cells()[0].checkbox, true, 'the key is written');
  t.equal(definitions.length, 1, 'and the definition is sent');
  ed.setCheckboxValue('on', false);
  ed.check('on', true);
  t.deepEqual(values, [['on', true]], 'a tick is a value, not a definition');
  t.equal(definitions.length, 1, 'no new definition');
  t.equal(ed.cells()[0].value, 'on := true', 'the text follows');
  t.equal(ed.checkboxValue('on'), true);
  ed.follow('on', false);
  t.equal(ed.cells()[0].value, 'on := false', 'and it follows the viewer');
  ed.toConstant('on');
  t.equal(ed.cells()[0].checkbox, undefined, 'back to a constant');
  ed.destroy();
  t.end();
});

test('2378: an editable boolean is a checkbox; a slider or checkbox switched off is inactive', t => {
  t.ok(isCheckboxCell({ id: 'a', value: 'on := true', editable: true }), 'editable: true');
  t.ok(isCheckboxCell({ id: 'a', value: 'on := true', editable: 'k > 1' }), 'a condition');
  t.notOk(isCheckboxCell({ id: 'a', value: 'on := true', editable: false }), 'false: a constant');
  t.notOk(isCheckboxCell({ id: 'a', value: 'on := true' }), 'no editable: a constant');
  t.notOk(isCheckboxCell({ id: 'a', value: 'k := 1', editable: true }), 'a number is not');
  t.ok(
    isCheckboxCell({ id: 'a', value: 'on := true', checkbox: true, editable: false }),
    'checkbox with editable false: still a checkbox, switched off'
  );
  t.equal(
    kindInfo({ id: 'a', value: 'on := true', editable: true }, undefined, false).icon,
    'checkbox',
    'its kind is a checkbox'
  );
  t.notOk(controlsOff(undefined), 'no description: on');
  t.notOk(controlsOff({ drawnAs: null, reason: '', editable: { enabled: true } }), 'enabled');
  t.ok(controlsOff({ drawnAs: null, reason: '', editable: { enabled: false } }), 'switched off');

  // A plot with `on`, a slider `k` editable while `on`, and a point `P`.
  const values = new Map<string, unknown>([
    ['on', false],
    ['k', 2],
    ['P', [1, 2]],
  ]);
  const listeners = new Set<(e: { name: string; value: never }) => void>();
  const sets: string[] = [];
  const plot: CellsPlot = {
    set: () => {},
    setValue(name, value) {
      sets.push(`${name}=${value}`);
      values.set(name, value);
      for (const h of listeners) h({ name, value: value as never });
    },
    getValue: name => values.get(name) as never,
    diagnostics: () => [],
    describe: id =>
      id === 'k'
        ? { drawnAs: null, reason: '', editable: { enabled: values.get('on') === true } }
        : { drawnAs: null, reason: '' },
    snapshot: () => ({
      cells: [
        { value: `on := ${values.get('on')}` },
        { value: `k := ${values.get('k')}` },
        { value: `P := (${(values.get('P') as number[]).join(', ')})` },
        { value: 'P' },
      ],
    }),
    on(event: 'value' | 'diagnostics' | 'select' | 'time', handler: never) {
      if (event === 'value') listeners.add(handler);
      return () => listeners.delete(handler);
    },
  };
  const ed = createCellsEditor({
    debounce: 0,
    definition: {
      cells: [
        { id: 'on', value: 'on := false', editable: true },
        { id: 'k', value: 'k := 2', slider: { min: 0, max: 5 }, editable: 'on' },
        { id: 'P', value: 'P := (1, 2)', editable: true },
        { id: 'dot', value: 'P' },
      ],
    },
  });
  connectCellsEditor(ed, plot).push();
  t.equal(ed.checkboxValue('on'), false, "the checkbox takes the viewer's value");
  t.ok(controlsOff(ed.description('k')), "k's slider is inactive while on is false");
  ed.check('on', true);
  t.deepEqual(sets, ['on=true'], 'ticking sets the value');
  t.equal(ed.cells()[0].value, 'on := true', 'and rewrites the text');
  t.notOk(controlsOff(ed.description('k')), 'k follows: its condition is true now');

  // A drag of P: the value event's point has no control, but the text follows.
  values.set('P', [1.25, 2.5]);
  for (const h of listeners) h({ name: 'P', value: [1.25, 2.5] as never });
  t.equal(ed.cells()[2].value, 'P := (1.25, 2.5)', "P's text reads the viewer's literal");
  t.equal(ed.cells()[3].value, 'P', 'a cell that is not editable is left alone');
  followLiterals(ed, { ...plot, snapshot: undefined });
  t.equal(ed.cells()[2].value, 'P := (1.25, 2.5)', 'without snapshot nothing changes');
  ed.toConstant('on');
  t.equal(ed.cells()[0].editable, undefined, 'back to a constant drops editable');
  ed.destroy();
  t.end();
});

test('2510: a value the viewer moves updates only the row that defines it', t => {
  const ed = createCellsEditor({
    definition: {
      cells: [
        { value: 'k := 1', slider: { min: 0, max: 2 } },
        { value: 'on := true', checkbox: true },
        { value: 'p := (1, 2)', editable: true },
        { value: 'y = k * x' },
      ],
    },
    debounce: 0,
  });
  const [k, on, p] = ed.cells().map(c => c.id);
  const updates: (string[] | undefined)[] = [];
  ed.onUpdate(rows => updates.push(rows && [...rows]));
  ed.follow('k', 1.5);
  ed.follow('on', false);
  ed.followText(p, 'p := (3, 4)');
  ed.follow('elsewhere', 3);
  t.deepEqual(updates, [[k], [on], [p], []], 'each names its own row, a name with no row none');
  t.deepEqual(
    ed
      .cells()
      .slice(0, 3)
      .map(c => c.value),
    ['k := 1.5', 'on := false', 'p := (3, 4)'],
    'and the text follows'
  );
  updates.length = 0;
  ed.setDiagnostics([]);
  t.deepEqual(updates, [undefined], 'any other update names no rows: the whole list');
  ed.destroy();
  t.end();
});

test('valueLine: what a cell that draws nothing works out to (ticket 1390)', t => {
  const line = (
    value: string,
    known?: { text: string; truncated?: boolean; full?: string },
    more: Partial<Parameters<typeof valueLine>[0]> = {},
    hasError = false
  ) => valueLine({ id: 'c', value, ...more }, known && { truncated: false, ...known }, hasError);
  t.deepEqual(line('a := pi/2', { text: '1.5708' }), { text: '= 1.5708', title: '' });
  t.deepEqual(line('d + 3', { text: '5' }), { text: '= 5', title: '' }, 'with no name (2689)');
  t.deepEqual(
    line('L := [k : k in 1..100]', {
      text: '[1, 2, 3, …] (100 members)',
      truncated: true,
      full: '[1, 2, …, 100]',
    }),
    { text: '= [1, 2, 3, …] (100 members)', title: '[1, 2, …, 100]' },
    'a cut value has the whole one as its title'
  );
  t.equal(line('y = sin(x)'), null, 'no value known');
  t.equal(line('a := 3', { text: '3' }), null, 'the text says it already');
  t.equal(line('a := 1.50', { text: '1.5' }), null, 'so does a number written another way');
  t.equal(line('P := (1,2)', { text: '(1, 2)' }), null, 'and a point');
  t.equal(
    line('L := [(-0.8220015, 1e-3), (2, .5)]', { text: '[(-0.822002, 0.001), (2, 0.5)]' }),
    null,
    'and a list written out, with more digits than are shown'
  );
  t.equal(line("s := ['a', 'b c']", { text: "['a', 'b c']" }), null, 'and texts');
  t.equal(line('b := true', { text: 'true' }), null, 'and a boolean');
  t.equal(line('a := 5 - 2', { text: '3' })?.text, '= 3', 'a difference is worked out');
  t.equal(line('a := (5)(2)', { text: '10' })?.text, '= 10', 'and a product');
  t.equal(line('a := 2i', { text: '2i' }), null, 'a value written as it is shown');
  t.equal(line('a := 3', { text: '3' }, { slider: {} }), null, 'a slider has its readout');
  t.equal(line('a := pi/2', { text: '1.5708' }, {}, true), null, 'an error');
  t.end();
});

test("editor: a setting's problem goes as soon as it changes, sent or not", t => {
  const ed = createCellsEditor({
    definition: { cells: [{ value: 'y = sin(x)', display: { 'line-color': '@fg' } }] },
    debounce: 0,
  });
  const [id] = ed.cells().map(c => c.id);
  const problem = (path: (string | number)[], cellId?: string) => ({
    severity: 'error' as const,
    message: '@fg is not a value the system provides',
    ...(cellId ? { cellId } : {}),
    path,
  });
  ed.setDiagnostics([
    problem(['cells', 0, 'display', 'line-color'], id),
    problem(['cells', 0, 'value'], id),
    problem(['display', 'line-width']),
  ]);
  const paths = () => {
    const { byCell, other } = ed.diagnostics();
    return [...[...byCell.values()].flat(), ...other].map(d => (d.path ?? []).join('.'));
  };
  ed.setDisplay(id, 'line-color', 'white', true);
  t.deepEqual(
    paths(),
    ['cells.0.value', 'display.line-width'],
    'changed: its own goes, the others stay'
  );
  ed.setPlotDisplay('line-width', 2, true);
  t.deepEqual(paths(), ['cells.0.value'], "a plot default's goes too");
  ed.destroy();
  t.end();
});

test('1431: a fix is one definition: new text in its cell, or a cell right after it', t => {
  const ed = createCellsEditor({
    definition: {
      cells: [
        { id: 'c', value: 'y = 2x' },
        { folder: 'F', cells: [{ value: 'y = a * x' }] },
      ],
    },
    debounce: 0,
  });
  const sent: unknown[] = [];
  ed.onDefinition(d => sent.push(d));
  const [c, inFolder] = ed.cells().map(x => x.id);
  const fix = (id: string, f: Fix) => {
    const d = { severity: 'error', phase: 'parse', message: '', cellId: id, fixes: [f] } as const;
    return ed.fix(id, cells => applyFix({ cells }, d as unknown as Diagnostic).cells);
  };
  t.ok(fix(c, { title: '', edits: [{ range: [5, 5], text: ' * ' }] }), 'made');
  t.ok(fix(inFolder, { title: '', addCell: { value: 'a := 1', slider: {} } }), 'made');
  t.notOk(fix(c, { title: '', edits: [{ range: [90, 91], text: '' }] }), 'its text is gone');
  t.equal(sent.length, 2, 'one definition each, and none for nothing');
  t.deepEqual(
    sent[1],
    {
      cells: [
        { id: 'c', value: 'y = 2 * x' },
        { folder: 'F', cells: [{ value: 'y = a * x' }, { value: 'a := 1', slider: {} }] },
      ],
    },
    'the added cell is in the folder, with no id written'
  );
  t.deepEqual(
    ed
      .cells()
      .slice(0, 2)
      .map(x => x.id),
    [c, inFolder],
    'the rows keep their keys'
  );
  ed.destroy();
  t.end();
});

test('1431: the caret goes to the end of what a fix wrote', t => {
  t.equal(caretAfter([{ range: [5, 5], text: ' * ' }]), 8, 'y = 2 * |x');
  t.equal(
    caretAfter([
      { range: [5, 5], text: '(' },
      { range: [9, 9], text: ')' },
    ]),
    11,
    'p := (1, 2)|'
  );
  t.equal(caretAfter([{ range: [4, 6], text: '' }]), 4, 'a deletion');
  t.end();
});

test('2676: an error in a cell’s style is not one in its statement', t => {
  const error = (path?: (string | number)[]) =>
    isStatementError({ severity: 'error', message: '', ...(path && { path }) });
  t.ok(error(), 'no path');
  t.ok(error(['cells', 0]), 'the cell');
  t.ok(error(['cells', 0, 'value']), 'its value');
  t.notOk(error(['cells', 0, 'display', 'text-halo-color']), 'a style property');
  t.notOk(error(['cells', 0, 'slider', 'step']), 'its slider');
  t.notOk(
    isStatementError({ severity: 'warning', message: '', path: ['cells', 0] }),
    'a warning is no error'
  );
  t.end();
});

test('2678: a dragged style is sent once a frame, with its newest value', t => {
  const g = globalThis as Record<string, unknown>;
  const saved = [g.requestAnimationFrame, g.cancelAnimationFrame];
  let next: (() => void) | undefined;
  g.requestAnimationFrame = (f: () => void) => ((next = f), 1);
  g.cancelAnimationFrame = () => (next = undefined);
  const ed = createCellsEditor({ definition: definition(), debounce: 1000 });
  const widths: unknown[] = [];
  ed.onDefinition(d =>
    widths.push((d.cells[2] as { display?: Record<string, unknown> }).display?.['line-width'])
  );
  ed.setDisplay('wave', 'line-width', 3, 'drag');
  ed.setDisplay('wave', 'line-width', 4, 'drag');
  t.deepEqual(widths, [], 'it waits for the frame');
  next?.();
  t.deepEqual(widths, [4], 'one emit, the newest');
  ed.setDisplay('wave', 'line-width', 5, 'drag');
  ed.flush();
  t.deepEqual(widths, [4, 5], 'letting go sends the last at once');
  t.equal(next, undefined, 'and nothing more');
  ed.destroy();
  [g.requestAnimationFrame, g.cancelAnimationFrame] = saved;
  t.end();
});
