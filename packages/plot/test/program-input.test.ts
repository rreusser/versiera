/** A definition planned with no plot is what the plot plans (ticket 2830). */
import test from 'tape';
import { composeRegistry } from '@versiera/core';
import type { ProgramInput } from '@versiera/core/analysis';
import { displayReplans, planDefinition } from '../src/declarative/program-input.js';
import { makePlot } from './make-plot.js';

const CONTEXT = { registry: composeRegistry() };

/** Every part of a definition that reaches the compiler. */
const DEFINITION = {
  view: { axes: ['u', 'v'], complex: 'w', 'x-range': [0, 'pi'] },
  display: { 'line-width': 'sqrt(4)', 'line-color': 'themeColor(k)', 'region-line-dash': 'dashed' },
  style: { background: 'hsl(0 0% 98%)', 'line-colors': ['tomato', 'teal'] },
  cells: [
    { text: 'a note' },
    { value: 'k := 1', slider: { max: 5, step: 1 } },
    { value: 'on := true', checkbox: true },
    { value: 'p := (1, 2)', editable: 'k > 2' },
    { value: 'v = sin(k * u)', numbers: 'real', display: { 'line-opacity': 'if(on, 1, u)' } },
    { value: '1 < u < k', display: { type: 'region' } },
    { value: 'q = r^2', display: { axes: ['q', 'r'], 'line-dash': 'solid' } },
    { shader: 'fn main() {}' },
  ],
};

test('a definition planned with no plot is what the plot plans', t => {
  const plot = makePlot<{ programInput: ProgramInput }>();
  plot.set(DEFINITION);
  const { input } = planDefinition(DEFINITION, CONTEXT);
  t.deepEqual(input, plot.programInput, 'the same input');
  const [k, on, p, curve, region, own, shader] = input.cells;
  t.deepEqual(k.slider, { min: 0, max: 5, step: 1 }, 'a slider, with the bound it leaves out');
  t.ok(on.checkbox && p.editable, 'a checkbox and an editable value');
  t.equal(curve.display?.['line-color'], 'themeColor(k)', 'what a cell inherits is written on it');
  t.ok(region.boundaryLines, 'a dash on the plot dashes a region');
  t.deepEqual(own.axes, ['q', 'r'], "a cell's own axes");
  t.equal(shader.kind, 'shader');
  t.equal(input.cells.length, 7, 'a note is not planned');
  t.deepEqual([input.axes, input.complex], [['u', 'v'], 'w'], "the view's names");
  t.equal(input.themeColors?.length, 2, "the definition's style");
  t.end();
});

test('a `slider` or `checkbox` on something else is what the compiler says it is', t => {
  const plot = makePlot();
  plot.set({
    cells: [
      { id: 'f', value: 'f(x) := x^2', slider: {} },
      { id: 'y', value: 'y = f(x)', checkbox: true },
      { id: 'w', value: 'y = sin(x)', slider: {} },
      { id: 'e', value: 'e2 := 3', slider: { min: 9, max: 1 } },
    ],
  });
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.deepEqual(
    errors.map(d => [d.cellId, d.code]).sort(),
    [
      ['e', undefined],
      ['f', 'slider-value'],
      ['w', 'slider-value'],
      ['y', 'checkbox-value'],
    ],
    'one problem each; an empty range is found when the range is worked out'
  );
  for (const id of ['w', 'y']) t.equal(plot.describe(id)?.drawnAs, 'line', `${id} still draws`);
  t.end();
});

test('a plot-level display plans again only when it changes a default color or a dash', t => {
  const { input, cells } = planDefinition(DEFINITION, CONTEXT);
  const display = { 'line-width': 2, 'region-line-dash': 'dashed' };
  t.notOk(displayReplans(input, cells, display), 'as planned');
  t.notOk(displayReplans(input, cells, { ...display, 'line-width': 5 }), 'a width');
  t.ok(displayReplans(input, cells, { 'line-width': 2 }), 'no dash');
  t.ok(displayReplans(input, cells, { ...display, 'scalar-field-color': 'red' }), 'a color');
  t.end();
});
