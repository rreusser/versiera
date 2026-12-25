/**
 * A change redoes only its own work (ticket 2834): counted, not timed.
 * How many evaluators are made, layers updated and stages run.
 */
import test from 'tape';
import type { Evaluator } from '@versiera/core/analysis';
import type { Layer } from '../src/declarative/layer.js';
import type { PointDrags } from '../src/declarative/point-drags.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import { makePlot } from './make-plot.js';

interface Fields {
  evaluator: Evaluator;
  dataLayers: Map<string, Layer>;
  drags: PointDrags;
}

/** The plot of `definition`, and by cell id what its layers are asked to do from now on. */
function counted(definition: PlotSpec) {
  const plot = makePlot<Fields>();
  plot.set(definition);
  const updates: string[] = [];
  const reruns: string[] = [];
  for (const [id, layer] of plot.dataLayers) {
    const { update, rerun } = layer;
    layer.update = context => {
      updates.push(id);
      update.call(layer, context);
    };
    layer.rerun = (stage, cause) => {
      reruns.push(id);
      rerun?.call(layer, stage, cause);
    };
  }
  return { plot, updates, reruns };
}

const CURVES = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, value: `y = sin(x + ${i})` }));

test('a set that changes only a range of the view keeps the plan and its layers', t => {
  const at = (range: [number, number], extra: object = {}): PlotSpec => ({
    view: { 'x-range': range, 'y-range': [-2, 2], ...extra },
    cells: [...CURVES, { id: 'corner', value: 'view(0, 0)' }],
  });
  const { plot, updates, reruns } = counted(at([0, 1]));
  const before = plot.evaluator;
  plot.set(at([3, 7]));
  t.equal(plot.evaluator, before, 'no evaluator is made');
  t.deepEqual(updates, [], 'no layer is updated');
  t.deepEqual(plot.getView()['x-range'], [3, 7], 'the view follows');
  t.deepEqual(reruns, ['corner'], 'what reads the window follows it at once');

  plot.set(at([3, 7], { axes: ['x', 't'] }));
  t.notEqual(plot.evaluator, before, "the view's names are planned");
  const named = plot.evaluator;
  const edited = at([0, 2], { axes: ['x', 't'] });
  edited.cells![0] = { id: 'c0', value: 't = cos(x)' };
  plot.set(edited);
  t.notEqual(plot.evaluator, named, 'an edit in the same set plans');
  t.deepEqual(plot.getView()['x-range'], [0, 2], 'and the view follows');
  t.end();
});

test('a range fitted to the drawings is fitted for the new window when set returns', t => {
  const cells = {
    'a curve': ['y = x^2'],
    'a curve along y': ['x = y^2'],
    'two curves': ['y = x^2', 'y = -3 * x'],
    'an implicit curve': ['y^2 = x^3 + 1'],
    'a family': ['y = [1, 2, 3] * x'],
    'a point beside a curve': ['(4, 5)', 'y = exp(x)'],
    'a parametric curve': ['(cos(t), 3 * sin(t))'],
  };
  for (const [name, values] of Object.entries(cells)) {
    for (const axis of ['x-range', 'y-range'] as const) {
      const at = (range: [number, number]): PlotSpec => ({
        view: { [axis]: range },
        cells: values.map(value => ({ value })),
      });
      const { plot } = counted(at([0, 1]));
      const before = plot.evaluator;
      plot.set(at([2, 5]));
      const fresh = makePlot();
      fresh.set(at([2, 5]));
      t.deepEqual(plot.getView(), fresh.getView(), `${name}, ${axis}: as on a new plot`);
      t.equal(plot.evaluator, before, 'on the plan it has');
    }
    const at = (view: object): PlotSpec => ({ view, cells: values.map(value => ({ value })) });
    const { plot } = counted(at({ 'x-range': [2, 5], 'y-range': [0, 1] }));
    plot.set(at({ 'x-range': [2, 5] }));
    const fresh = makePlot();
    fresh.set(at({ 'x-range': [2, 5] }));
    t.deepEqual(plot.getView(), fresh.getView(), `${name}: fitted where its range is taken out`);
  }
  t.end();
});

test('a slider one display property reads updates the one layer', t => {
  const { plot, updates } = counted({
    cells: [
      { id: 's', value: 's := 1', slider: { max: 5 } },
      ...CURVES,
      { id: 'styled', value: 'y = x', display: { 'line-width': 's' } },
      { id: 'colored', value: 'y = -x', display: { 'line-color': 'hsl(s * 60, 1, 0.5)' } },
    ],
  });
  plot.setValue('s', 2);
  t.deepEqual(updates, ['styled', 'colored']);
  updates.length = 0;
  plot.setValue('s', 2);
  t.deepEqual(updates, [], 'none where nothing moved');
  t.end();
});

test('dragging a point of two sliders runs what reads them once', t => {
  const { plot, reruns } = counted({
    view: { 'x-range': [-1, 1], 'y-range': [-1, 1] },
    cells: [
      { id: 'a', value: 'a := 0', slider: { min: -1, max: 1 } },
      { id: 'b', value: 'b := 0', slider: { min: -1, max: 1 } },
      { id: 'p', value: '(a, b)' },
      { id: 'line', value: 'y = a * x + b' },
    ],
  });
  const heard: [string, unknown, unknown][] = [];
  plot.on('value', e => heard.push([e.name, e.value, plot.getValue('b')]));
  const [handle] = plot.drags.handles();
  plot.drags.moveTo(handle, 480, 120);
  t.deepEqual(reruns.sort(), ['line', 'p'], 'each stage once');
  const [a, b] = [plot.getValue('a'), plot.getValue('b')];
  t.ok(Number(a) > 0 && Number(b) > 0, `the point moved to (${a}, ${b})`);
  t.deepEqual(
    heard,
    [
      ['a', a, b],
      ['b', b, b],
    ],
    'an event for each value, with both in place'
  );
  t.end();
});
