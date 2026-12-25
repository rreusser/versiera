/**
 * A guide figure's slider row (ticket 0930): which sliders a figure gets,
 * and how the row drives a plot and follows it, with a fake plot.
 */
import test from 'tape';
import {
  connectSliderRow,
  figureSliders,
  type FigureSlider,
  type SliderRowControl,
  type SliderRowPlot,
} from '../src/pages/guide-sliders.js';
import { guidePageFiles } from './corpus-files.js';

test('figureSliders: one per slider cell, with D28 default ranges', t => {
  const sliders = figureSliders({
    cells: [
      { value: 'y = a*x^2' },
      { value: 'a := 0.5', slider: { min: -1, max: 1 } },
      { value: 'k := 3', slider: {} },
      { value: 'n := -2', slider: { step: 1 } },
      { value: 'c := 4' }, // a constant, not a slider
      { value: 'f(x) := x', slider: {} }, // not a literal: the viewer reports it
      { text: 'a note' },
      { id: 'again', value: 'a := 0.25', slider: {} }, // a second `a`: the viewer reports it
    ],
  });
  t.deepEqual(sliders, [
    { name: 'a', min: -1, max: 1, value: 0.5 },
    { name: 'k', min: 0, max: 6, value: 3 },
    { name: 'n', min: -4, max: 0, step: 1, value: -2 },
  ]);
  t.deepEqual(figureSliders({ cells: [{ value: 'y = x' }] }), [], 'no slider: no row');
  t.deepEqual(figureSliders(null), []);
  t.deepEqual(figureSliders({ cells: 'nope' }), []);
  t.end();
});

/** A fake control: records what it shows; `drag` is the reader moving it. */
function fakeControl(slider: FigureSlider) {
  const listeners = new Set<(v: number) => void>();
  const shown: Array<[number, boolean]> = [];
  const control: SliderRowControl = {
    slider,
    show: (value, enabled) => shown.push([value, enabled]),
    onInput(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    control,
    shown,
    listeners,
    drag: (v: number) => listeners.forEach(l => l(v)),
    last: () => shown[shown.length - 1],
  };
}

/** A fake plot that accepts the names in `sliders`, as `Plot.setValue` does. */
function fakePlot(sliders: string[]) {
  const listeners = new Set<(e: { name: string; value: number }) => void>();
  const set: Array<[string, number]> = [];
  const plot: SliderRowPlot = {
    setValue(name, value) {
      if (!sliders.includes(name)) throw new Error(`${name} is not a slider`);
      set.push([name, value]);
    },
    on(_event, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    plot,
    set,
    listeners,
    emit: (name: string, value: number) => listeners.forEach(l => l({ name, value })),
  };
}

test('connectSliderRow: drives setValue, follows the plot, keeps values across mounts', t => {
  const [a, b] = [
    fakeControl({ name: 'a', min: -1, max: 1, value: 0.5 }),
    fakeControl({ name: 'b', min: 0, max: 2, value: 1 }),
  ];
  const values = new Map<string, number>();
  const first = fakePlot(['a', 'b']);
  const off = connectSliderRow([a.control, b.control], first.plot, values);
  t.deepEqual(a.last(), [0.5, true], 'enabled at the definition value');
  t.deepEqual(first.set, [
    ['a', 0.5],
    ['b', 1],
  ]);

  a.drag(-0.25);
  t.deepEqual(first.set.at(-1), ['a', -0.25], 'a drag calls setValue');
  first.emit('b', 1.5); // a point dragged on the plot moves `b`
  t.deepEqual(b.last(), [1.5, true], 'the plot moving a slider moves its control');
  first.emit('zzz', 3);
  t.equal(b.shown.length, 2, 'other names are ignored');

  off();
  t.deepEqual(a.last(), [-0.25, false], 'disconnected: disabled, keeping the value');
  t.equal(a.listeners.size, 0, 'no input listener left');
  t.equal(first.listeners.size, 0, 'no plot listener left');
  a.drag(0.9);
  t.equal(first.set.length, 3, 'a disconnected control drives nothing');

  // The figure scrolls back: a new plot gets the reader's values.
  const second = fakePlot(['a', 'b']);
  const off2 = connectSliderRow([a.control, b.control], second.plot, values);
  t.deepEqual(second.set, [
    ['a', -0.25],
    ['b', 1.5],
  ]);
  off2();
  t.end();
});

test('connectSliderRow: a name the viewer refuses stays disabled', t => {
  const a = fakeControl({ name: 'a', min: 0, max: 1, value: 0.5 });
  const errors: unknown[] = [];
  const p = fakePlot([]);
  const off = connectSliderRow([a.control], p.plot, new Map(), e => errors.push(e));
  t.deepEqual(a.last(), [0.5, false]);
  t.equal(errors.length, 1);
  a.drag(0.75);
  t.deepEqual(p.set, [], 'its drags reach nothing');
  off();
  t.end();
});

test('guide figures: the ones that are about a slider get a row', t => {
  const rows = new Map<string, string[]>();
  for (const { page } of guidePageFiles()) {
    for (const figure of page.figures) {
      const names = figureSliders(figure.definition).map(s => s.name);
      if (names.length > 0) rows.set(figure.slug, names);
    }
  }
  // Tickets 0930 and 0940 name these.
  for (const slug of ['hidden-cells', 'draggable-computed-points', 'display-expressions'])
    t.ok(rows.has(slug), `${slug} has sliders: ${rows.get(slug)?.join(', ')}`);
  t.deepEqual(rows.get('hidden-cells'), ['a']);
  t.ok(rows.size >= 10, `${rows.size} figures have a slider row`);
  t.end();
});
