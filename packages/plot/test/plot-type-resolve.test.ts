/**
 * One inference home (ticket 0035): the math planner decides what each
 * cell draws, and the reconciler only maps that decision to a renderer.
 *
 *   - Every cell id gets `describe()` with the planner's reason, and an
 *     `info` diagnostic carrying it (D28 rule 5), including cells that
 *     draw nothing.
 *   - Definitions resolve to "not drawn" with no warning (D29 O6).
 *   - `display.type` picks a drawing the cell's value shape allows
 *     (D33 §1); a string that does not fit is a coded `resolve` warning
 *     listing the choices (ticket 0417), one that is not a string an
 *     error, and the cell draws its default. A cell `type` is a schema
 *     diagnostic (ticket 0037).
 *
 * GPU-free, as in diagnostics.test.ts.
 *
 * Run with: npx tsx test/plot-type-resolve.test.ts | tap-spec
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { RENDERERS } from '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

// A complex field's log2|f| texture reads it; this file must not rely on
// another having set it (each process runs a share of the files).
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

// ---- GPU-free scaffolding ----

interface PlotUnderTest {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
}

function stubPlot(): Plot & PlotUnderTest {
  const plot: Plot & PlotUnderTest = makePlot<PlotUnderTest>({
    libraries: [createExtendedLibrary()],
  });
  return plot;
}

const resolutionOf = (plot: Plot & PlotUnderTest, id: string) =>
  plot.currentResolutions.find(r => r.cell.id === id);

test('resolve: every cell id reports the planner kind and reason', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'eq', value: 'y = sin(x)' },
      { id: 'bare', value: 'cos(x)' },
      { id: 'over-y', value: 'x = sin(y)' },
      { id: 'm', value: 'm := 4' },
    ],
  });
  for (const id of ['eq', 'bare', 'over-y']) {
    t.equal(resolutionOf(plot, id)?.drawable?.kind, 'explicit-curve', `${id}: the planner's kind`);
    t.equal(plot.describe(id)?.drawnAs, 'line', `${id}: describe names the drawing`);
    t.equal(
      plot.describe(id)?.reason,
      resolutionOf(plot, id)?.drawable?.reason,
      `${id}: describe gives the planner's reason`
    );
    t.ok(plot.dataLayers.has(id), `${id}: draws`);
  }
  const infos = plot.diagnostics().filter(d => d.severity === 'info');
  t.equal(infos.length, 4, 'one info entry per cell');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'and no problems'
  );
  t.end();
});

test('resolve: a definition is "not drawn", not a warning', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'm', value: 'm := 4' }] });
  const res = resolutionOf(plot, 'm');
  t.equal(res?.reason, 'non-visual', 'non-visual');
  t.equal(res?.drawable?.kind, 'none', "the planner's kind is none");
  t.deepEqual(plot.describe('m'), {
    drawnAs: null,
    reason: 'defines m; definitions are not drawn',
    canEdit: true,
  });
  const [d, ...rest] = plot.diagnostics();
  t.equal(rest.length, 0, 'one diagnostic');
  t.equal(d?.severity, 'info', 'an info entry');
  t.equal(d?.message, 'not drawn: defines m; definitions are not drawn');
  t.end();
});

test('resolve: describe reports the default display.type of a drawn cell', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'curve', value: 'y = sin(x)' },
      { id: 'field', value: '1 / z' },
    ],
  });
  t.equal(plot.describe('curve')?.drawnAs, 'line');
  t.equal(plot.describe('field')?.drawnAs, 'complex-field');
  t.equal(resolutionOf(plot, 'field')?.drawing?.kind, 'complexField');
  t.end();
});

test('resolve: a fitting display.type is accepted', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'c', value: 'y = sin(x)', display: { type: 'line' } }] });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.equal(plot.describe('c')?.drawnAs, 'line');
  t.ok(plot.dataLayers.has('c'), 'draws');
  t.end();
});

test('resolve: a display.type that does not fit the value lists the choices and draws the default', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'c', value: 'y = sin(x)', display: { type: 'complex-field' } },
      { id: 'f', value: '1 / z', display: { type: 7 } },
    ],
  });
  const problems = plot.diagnostics().filter(d => d.severity !== 'info');
  t.equal(problems.length, 2, 'one problem per cell');
  const [c, f] = problems;
  // Ticket 0417: a string the meaning does not offer is kept for when the
  // statement means something else again; one that is not a string is wrong.
  t.equal(c.severity, 'warning', 'a choice the meaning does not offer is a warning');
  t.equal(c.code, 'display-type-fallback', 'coded, for the editor');
  t.equal(f.severity, 'error', 'a display.type that is not a string is an error');
  t.equal(f.code, undefined);
  t.equal(c.phase, 'resolve');
  t.equal(c.cellId, 'c');
  t.deepEqual(c.path, ['cells', 0, 'display', 'type'], 'points at display.type');
  t.match(c.message, /"complex-field"/, 'names the bad value');
  t.match(c.message, /may be "line"/, 'lists the valid choices');
  t.match(
    f.message,
    /valid choices for this cell: "complex-field", "scalar-field"/,
    'per value shape (D33 §1)'
  );
  t.ok(plot.dataLayers.has('c'), 'the curve draws its default');
  t.equal(plot.describe('c')?.drawnAs, 'line');
  t.ok(plot.dataLayers.has('f'), 'the field draws its default');
  t.end();
});

test('resolve: a cell `type` is a schema diagnostic, not a throw', t => {
  const plot = stubPlot();
  t.doesNotThrow(() =>
    plot.set({
      cells: [
        { id: 'c', value: 'y = sin(x)', type: 'explicit2D' },
        { id: 'd', value: 'y = cos(x)' },
      ],
    })
  );
  const [d] = plot.diagnostics().filter(x => x.severity === 'error');
  t.equal(d?.phase, 'schema');
  t.equal(d?.cellId, 'c');
  t.match(d?.message ?? '', /display\.type/, 'points to display.type');
  t.ok(plot.dataLayers.has('d'), 'the other cell still draws');
  t.end();
});

test('resolve: points and curves draw (tickets 0296, 0076, 0077)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'r', value: 'r := 1.5', slider: { min: 0.5, max: 3 } },
      { id: 'circle', value: '{ (r * cos(t), r * sin(t)) : 0 <= t <= 2*pi }' },
      { id: 'tracer', value: '(r, sin(r))', display: { 'point-size': 8 } },
      { id: 'data', value: 'line((0, 1), (1, 3))' },
      { id: 'polar', value: '{ exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }' },
      { id: 'curve', value: 'y = sin(x)' },
    ],
  });
  const expected: Record<string, [string, string]> = {
    circle: ['parametric-curve', 'line'],
    tracer: ['point', 'point'],
    data: ['line', 'line'],
    polar: ['parametric-curve', 'line'],
  };
  for (const [id, [kind, drawing]] of Object.entries(expected)) {
    t.equal(resolutionOf(plot, id)?.drawable?.kind, kind, `${id}: the planner's kind`);
    t.ok(plot.dataLayers.has(id), `${id}: drawn`);
    t.equal(plot.describe(id)?.drawnAs, drawing, `${id}: describe names the drawing`);
    t.notOk(/not drawn yet/.test(plot.describe(id)?.reason ?? ''), `${id}: no "not drawn yet"`);
  }
  t.ok(plot.dataLayers.has('curve'), 'other cells still draw');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'point-size is a declared display property, and nothing is a warning or an error'
  );
  t.end();
});

test('resolve: a drawing with no renderer is an error at its cell, and the others draw', t => {
  // Every drawing has one: this takes it away.
  const saved = RENDERERS.segment;
  delete RENDERERS.segment;
  try {
    const plot = stubPlot();
    plot.set({
      cells: [
        { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
        { id: 'peak', value: "text('peak', (2, 1))" },
        { id: 'arr', value: 'segment((0, 0), (1, a))' },
        { id: 'curve', value: 'y = sin(x)' },
      ],
    });
    t.equal(resolutionOf(plot, 'arr')?.drawable?.kind, 'segment', "arr: the pipeline's kind");
    t.notOk(plot.dataLayers.has('arr'), 'arr: no layer');
    t.ok(/not drawn: this is a bug/.test(plot.describe('arr')?.reason ?? ''), 'describe says so');
    t.deepEqual(
      plot
        .diagnostics()
        .filter(d => d.severity !== 'info')
        .map(d => [d.cellId, d.severity]),
      [['arr', 'error']]
    );
    t.ok(plot.dataLayers.has('peak') && plot.dataLayers.has('curve'), 'the others draw');
  } finally {
    RENDERERS.segment = saved;
  }
  t.end();
});

test('resolve: a tex cell without a typesetter is a plan error naming versiera/tex (ticket 0472)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'formula', value: "tex('x^2', (2, 1))" },
      { id: 'curve', value: 'y = sin(x)' },
    ],
  });
  t.equal(resolutionOf(plot, 'formula')?.drawable?.kind, 'tex', "the pipeline's kind");
  t.notOk(plot.dataLayers.has('formula'), 'no layer');
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.equal(errors[0]?.cellId, 'formula');
  t.equal(errors[0]?.phase, 'plan');
  t.ok(errors[0]?.message.includes('`versiera/tex`'), errors[0]?.message);
  t.ok(plot.describe('formula')?.reason.includes('createTexTypesetter'), 'describe says how');
  t.ok(plot.dataLayers.has('curve'), 'other cells still draw');
  t.end();
});

test('resolve: display.type takes any drawing the value allows (ticket 0387, D33 §6)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'mod', value: 'abs(z)', display: { type: 'complex-field' } },
      {
        id: 'field',
        value: '(z - 1) / (z + 1)',
        display: { type: 'scalar-field' },
      },
      { id: 'wave', value: 'sin(x)', display: { type: 'scalar-field' } },
      { id: 'curve', value: 'y = sin(x)', display: { type: 'scalar-field' } },
      { id: 'dc', value: '1 / z' },
      { id: 'plain', value: 'x * y' },
    ],
  });
  const problems = plot.diagnostics().filter(d => d.severity !== 'info');
  t.deepEqual(
    problems.map(d => [d.cellId, d.severity, d.code, d.path?.slice(2)]),
    [['curve', 'warning', 'display-type-fallback', ['display', 'type']]],
    'only the curve drawn as a field'
  );
  const kind = (id: string) => resolutionOf(plot, id)?.drawing?.kind;
  t.equal(kind('mod'), 'complexField', 'abs(z) draws as a complex field');
  t.equal(kind('field'), 'scalarField', 'a complex value draws as a scalar field');
  t.equal(kind('wave'), 'scalarField', 'sin(x) draws as a scalar field');
  t.equal(kind('curve'), 'explicit2D', 'the curve draws its line');
  for (const id of ['mod', 'field', 'wave', 'curve', 'dc', 'plain']) {
    t.ok(plot.dataLayers.has(id), `${id}: drawn`);
  }
  const described = (id: string) => {
    const { properties: _, ...rest } = plot.describe(id)!;
    return rest;
  };
  t.deepEqual(described('mod'), {
    type: 'a real field',
    meaning: 'real-field',
    variables: ['x', 'y'],
    drawnAs: 'complex-field',
    reason: 'a real expression in both x and y, drawn as a complex field (display.type)',
    alternatives: ['scalar-field'],
    displayTypes: ['scalar-field', 'complex-field'],
    // Ticket 2062: the default color a real value drawn as a complex field takes;
    // ticket 2274: its contour families' halos, in the theme's background.
    defaults: {
      ...Object.fromEntries(
        ['mag', 'phase', 're', 'im'].map(f => [`complex-field-${f}-contour-halo-color`, '#ffffff'])
      ),
      'complex-field-color': 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)',
    },
  });
  t.deepEqual(described('field'), {
    type: 'a complex field',
    meaning: 'complex-field',
    variables: ['x', 'y'],
    drawnAs: 'scalar-field',
    reason:
      'a complex expression over the plane (via z), drawn as a scalar field of its modulus ' +
      '(display.type)',
    alternatives: ['complex-field'],
    displayTypes: ['complex-field', 'scalar-field'],
    defaults: {
      'scalar-field-contour-halo-color': '#ffffff',
      'scalar-field-color': 'colormap(normalize(@value))',
    },
  });
  t.deepEqual(
    described('plain'),
    {
      type: 'a real field',
      meaning: 'real-field',
      variables: ['x', 'y'],
      drawnAs: 'scalar-field',
      reason: 'a real expression in both x and y',
      alternatives: ['complex-field'],
      displayTypes: ['scalar-field', 'complex-field'],
      defaults: {
        'scalar-field-contour-halo-color': '#ffffff',
        'scalar-field-color': 'colormap(normalize(@value))',
      },
    },
    'an inferred drawing says nothing of display.type'
  );
  t.equal(plot.describe('curve')?.alternatives, undefined, 'a curve has no alternative');
  t.end();
});
