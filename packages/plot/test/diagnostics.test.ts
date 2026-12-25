/**
 * Diagnostics as data (ADR D28, ticket 0042): `plot.diagnostics()`, the
 * `diagnostics` event, `describe(cellId)`, and `set` never throwing for
 * a bad definition.
 *
 * GPU-free (make-plot.ts): a cell that draws is one that holds a
 * layer. Covers every phase that can be produced
 * without a device: schema, parse, resolve, type, plan, codegen. (`gpu`
 * is ticket 0068.)
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import { RENDERERS } from '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

// ---- GPU-free scaffolding ----

interface PlotUnderTest {
  dataLayers: Map<string, unknown>;
}

function stubPlot(): Plot & PlotUnderTest {
  const plot: Plot & PlotUnderTest = makePlot<PlotUnderTest>({
    libraries: [createExtendedLibrary()],
  });
  return plot;
}

/** Errors and warnings, without the `info` inference notes. */
const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

// ---- set never throws ----

test('diagnostics: one unparseable cell and one good cell', t => {
  const plot = stubPlot();
  t.doesNotThrow(
    () =>
      plot.set({
        cells: [
          { id: 'bad', value: 'y = (2,' },
          { id: 'good', value: 'y = sin(x)' },
        ],
      }),
    'set does not throw'
  );
  t.ok(plot.dataLayers.has('good'), 'the good cell has a layer');
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'exactly one problem');
  t.equal(d.severity, 'error', 'an error');
  t.equal(d.phase, 'parse', 'in the parse phase');
  t.equal(d.cellId, 'bad', "with the bad cell's id");
  t.deepEqual(d.path, ['cells', 0, 'value'], 'and its path');
  t.deepEqual(d.range, [7, 7], 'and a range at the end of input');
  t.end();
});

test('diagnostics: a schema error on one cell’s display is attributed to that cell, which still draws', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'y = x', display: { 'line-color': ['red'] } },
      { id: 'b', value: 'y = 2 * x' },
    ],
  });
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'one problem');
  t.equal(d.phase, 'schema', 'a schema error');
  t.equal(d.cellId, 'a', 'on cell a');
  t.deepEqual(d.path, ['cells', 0, 'display', 'line-color'], 'pointing at display.line-color');
  t.ok(plot.dataLayers.has('b'), 'cell b still draws');
  // Ticket 0038: a bad display property is reported and left out; the
  // cell keeps drawing with the default (ADR D28 rule 6).
  t.ok(plot.dataLayers.has('a'), 'cell a draws too, with its default color');
  t.end();
});

test('diagnostics: a schema message says what, not where — path says where (ticket 0266)', t => {
  // The ticket's reproduction.
  const plot = stubPlot();
  plot.set({ display: { 'line-widht': 2 } } as never);
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'one problem');
  t.equal(d.phase, 'schema', 'a schema error');
  t.deepEqual(d.path, ['display', 'line-widht'], 'path names the location');
  t.equal(
    d.message,
    'unknown display property `line-widht` (did you mean `line-width`?)',
    'the bare message'
  );
  t.end();
});

test('diagnostics: path indices count the cells as written, past dropped ones', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'y = x', display: { 'line-width': {} } },
      { id: 'b', value: 'y = 1 +' },
    ],
  });
  const parseError = problems(plot).find(d => d.phase === 'parse');
  t.deepEqual(parseError?.path, ['cells', 1, 'value'], 'cell b is still cells[1]');
  t.end();
});

test('diagnostics: view range expressions apply; a bad one is a schema error (0313)', t => {
  const plot = stubPlot();
  plot.set({ view: { 'x-range': ['-pi', 'pi'], 'y-range': [0, '2 * k'] }, cells: [] });
  const viewport = (plot as unknown as { view: View }).view.viewport;
  t.deepEqual(viewport.xRange, [-Math.PI, Math.PI], 'the expression range applies');
  const ds = problems(plot);
  t.equal(ds.length, 1, 'one problem');
  t.equal(ds[0].phase, 'schema');
  t.deepEqual(ds[0].path, ['view', 'y-range', 1], 'at the bad entry');
  t.match(ds[0].message, /`k` is not defined/);
  plot.set({ view: { 'x-range': ['-pi', 'pi'] }, cells: [] });
  t.deepEqual(problems(plot), [], 'fixing it clears the problem');
  t.end();
});

test('diagnostics: duplicate ids, unknown keys and a bad view are schema errors', t => {
  const plot = stubPlot();
  plot.set({
    view: { 'x-range': [0, 'wide'] },
    color: 'red',
    cells: [{ id: 'a', value: 'y = x' }, { id: 'a', value: 'y = 2 * x' }, { value: 'y = 3 * x' }],
  });
  const ds = problems(plot);
  t.ok(
    ds.every(d => d.phase === 'schema'),
    'all schema'
  );
  t.ok(
    ds.some(d => d.path?.join('.') === 'view.x-range.1'),
    'bad view.x-range entry reported'
  );
  t.ok(
    ds.some(d => d.path?.join('.') === 'color'),
    'unknown key reported'
  );
  const dup = ds.find(d => d.path?.join('.') === 'cells.1.id');
  t.equal(dup?.cellId, 'a', 'duplicate id names the id');
  t.ok(dup?.message.includes('also used by cell 0'), 'and the first use');
  t.notOk(
    ds.some(d => d.path?.[1] === 2),
    'a cell without an id is not a problem (ticket 0419)'
  );
  t.ok(plot.dataLayers.has('a'), 'the first a still draws');
  t.end();
});

test('diagnostics: set throws only for input that is not JSON-shaped', t => {
  const plot = stubPlot();
  t.throws(() => plot.set({ cells: [{ id: 'a', value: () => 'y' }] }), TypeError, 'a function');
  const cyclic: Record<string, unknown> = { cells: [] };
  cyclic.self = cyclic;
  t.throws(() => plot.set(cyclic), TypeError, 'a cycle');
  t.throws(() => plot.set({ view: new Date() }), TypeError, 'a class instance');
  for (const input of [null, 7, 'cells', [], { cells: 'nope' }, { cells: [42] }]) {
    t.doesNotThrow(() => plot.set(input), `${JSON.stringify(input)} is a diagnostic`);
    t.ok(
      problems(plot).some(d => d.phase === 'schema'),
      `${JSON.stringify(input)}: schema error`
    );
  }
  t.end();
});

// ---- each phase ----

test('diagnostics: type phase — a real axis equal to a complex value', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1 + 2i' },
      { id: 'c', value: 'y = a * x' },
    ],
  });
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'one problem');
  t.equal(d?.phase, 'type', 'type phase');
  t.equal(d?.cellId, 'c', 'on the cell');
  t.ok(d?.message.includes('complex'), d?.message);
  t.equal(plot.describe('c')?.drawnAs, null, 'draws nothing');
  t.end();
});

test('diagnostics: plan phase — no renderer', t => {
  // Every meaning has a renderer since ticket 0073: take the implicit
  // curve's away to see the "no renderer" error.
  const implicit = RENDERERS.implicit2D;
  delete RENDERERS.implicit2D;
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'u', value: 'sin(y) + 1' },
      { id: 'r', value: 'x^2 + y^2 = 1' },
    ],
  });
  const byId = new Map(problems(plot).map(d => [d.cellId, d]));
  // D54 §1 (ticket 1348): an expression in y alone is its graph, `x = …`.
  t.equal(byId.get('u'), undefined, 'an expression in y alone draws');
  t.equal(plot.describe('u')?.drawnAs, 'line');
  t.equal(byId.get('r')?.phase, 'plan', 'no renderer is a plan error');
  t.equal(plot.describe('r')?.drawnAs, 'line', 'describe still names the drawing');
  RENDERERS.implicit2D = implicit;
  t.end();
});

test('diagnostics: resolve phase — a definition cycle errors each of its cells', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'a := b' },
      { id: 'b', value: 'b := a' },
      { id: 'm', value: 'm := 3' },
      { id: 'y', value: 'y = m * x' },
    ],
  });
  const errors = problems(plot);
  t.deepEqual(
    errors.map(d => [d.cellId, d.severity, d.phase]),
    [
      ['a', 'error', 'resolve'],
      ['b', 'error', 'resolve'],
    ],
    'one resolve error on a and on b, nothing else'
  );
  t.match(errors[0]?.message ?? '', /a → b → a/, 'names the cycle');
  t.ok(plot.dataLayers.has('y'), 'y = m * x still draws');
  t.end();
});

// Ticket 0057: the new pipeline types every call against the registry's
// signatures, so `besselj0(z)` is a `type` error, where the planner failed
// it in codegen (ticket 0053's recorded difference). Codegen-phase
// errors remain for a generator failure; staging reports a missing WGSL
// emit as `plan` (missing-emit-rejected.test.ts).
test('diagnostics: type phase — a call with no signature for its argument', t => {
  const plot = stubPlot();
  plot.set({
    cells: [{ id: 'f', value: 'besselj0(z)' }],
  });
  const [d] = problems(plot);
  t.equal(d?.phase, 'type', 'type phase');
  t.equal(d?.cellId, 'f', 'on the cell');
  t.ok(d?.message.includes('besselj0'), 'naming the function');
  t.end();
});

test('diagnostics: info entries carry the inference reason; describe matches', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'm', value: 'm := 2' },
      { id: 'y', value: 'y = m * x', display: { type: 'line' } },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const infos = new Map(
    plot
      .diagnostics()
      .filter(d => d.severity === 'info')
      .map(d => [d.cellId, d.message])
  );
  t.equal(infos.size, 2, 'one info entry per cell');
  t.equal(infos.get('m'), 'not drawn: defines m; definitions are not drawn', 'the definition');
  t.equal(infos.get('y'), 'draws a line: `y = …` with a real right-hand side in x', 'the curve');

  const y = plot.describe('y');
  t.equal(y?.type, 'an equation', "describe: the value's type, in the language's words (D54 §2)");
  t.deepEqual(
    [y?.meaning, y?.collection, y?.variables],
    ['equation', undefined, ['x']],
    'and as data (ticket 2831)'
  );
  t.equal(y?.drawnAs, 'line', 'describe: the drawing, a public name');
  t.equal(y?.reason, '`y = …` with a real right-hand side in x', 'describe: reason');
  t.deepEqual(y?.displayTypes, ['line'], 'describe: the display.type choices (ticket 0416)');
  t.ok(
    y?.properties?.some(p => p.name === 'line-width'),
    'describe: the display properties the drawing reads, declared'
  );
  t.equal((y as { kind?: unknown }).kind, undefined, "no renderer's name (D54 §2)");
  t.deepEqual(
    plot.describe('m'),
    { drawnAs: null, reason: 'defines m; definitions are not drawn', canEdit: true },
    'a definition draws nothing'
  );
  t.equal(plot.describe('nope'), undefined, 'unknown id');
  t.end();
});

// ---- the list and the event ----

test('diagnostics: the list is replaced wholesale; the event fires on change only', t => {
  const plot = stubPlot();
  const seen: Diagnostic[][] = [];
  const off = plot.on('diagnostics', all => seen.push(all));

  plot.set({ cells: [{ id: 'a', value: 'y = (' }] });
  t.equal(seen.length, 1, 'fires when the list changes');
  t.equal(seen[0][0].cellId, 'a', 'with the full list');

  plot.set({ cells: [{ id: 'a', value: 'y = (' }] });
  t.equal(seen.length, 1, 'does not fire for an identical list');

  plot.set({ cells: [{ id: 'a', value: 'y = x' }] });
  t.equal(seen.length, 2, 'fires when the problem is fixed');
  t.deepEqual(
    seen[1].filter(d => d.severity !== 'info'),
    [],
    'and the old error is gone'
  );

  // A set without `cells` keeps the cells, and so their diagnostics.
  plot.set({ display: { 'line-width': 2 } });
  t.equal(seen.length, 2, 'a display-only set keeps the cell diagnostics');

  const copy = plot.diagnostics();
  copy.length = 0;
  t.ok(plot.diagnostics().length > 0, 'diagnostics() returns a copy');

  off();
  plot.set({ cells: [{ id: 'a', value: 'y = (' }] });
  t.equal(seen.length, 2, 'no calls after unsubscribe');
  t.equal(problems(plot).length, 1, 'but the list still updates');
  t.end();
});

// Merge of tickets 0034 and 0042: names the planner cannot resolve reach
// the viewer as resolve-phase diagnostics on the cell that uses them.
test('diagnostics: resolve phase — an unresolved name (ticket 0034)', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'u', value: 'y = sin(x) + q' }] });
  const d = problems(plot).find(p => p.cellId === 'u' && p.phase === 'resolve');
  t.ok(d, 'a resolve diagnostic on the cell');
  t.equal(d?.severity, 'error', 'an error');
  t.ok(d?.message.includes('q'), `names q: ${d?.message}`);
  t.deepEqual(d?.path, ['cells', 0], 'pointing at the cell');
  t.end();
});

test('diagnostics: an unknown cell key is a schema diagnostic and the cell still draws (ticket 0264)', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'a', value: 'y = x', dispaly: { color: 'red' } }] });
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'one problem');
  t.equal(d.phase, 'schema');
  t.equal(d.cellId, 'a');
  t.deepEqual(d.path, ['cells', 0, 'dispaly']);
  t.match(d.message, /did you mean `display`/);
  t.ok(plot.dataLayers.has('a'), 'the cell draws');
  t.end();
});
