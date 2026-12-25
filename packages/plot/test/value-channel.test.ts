/**
 * Ticket 0045 / ADR D28: sliders and the value channel — `setValue`,
 * `getValue`, the `value` event, and how a later `set` treats a slider.
 *
 * GPU-free (make-plot.ts): the check is on each cell's plan (the code its layer is updated with).
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import { makePlot } from './make-plot.js';

interface Internals {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
  renders: number;
}

function stubPlot(): Plot & Internals {
  const plot: Plot & Internals = makePlot<Internals>(
    { libraries: [createExtendedLibrary()] },
    {
      renders: 0,
      scheduleRender() {
        plot.renders++;
      },
    }
  );
  return plot;
}

/**
 * The line the cell's layer draws, as its values at x = 0 and x = 1,
 * run by the cell's own stage on the plot's evaluator (ticket 0057). The
 * planner folded a slider's value into the code text (`(2 * x)`); the new
 * pipeline reads it from a uniform slot, so the text no longer changes.
 */
const codeOf = (plot: Plot & Internals, id: string): [number, number] | undefined => {
  const st = plot.currentResolutions.find(r => r.cell.id === id)?.stage;
  if (st?.stage.kind !== 'cpu-sample-curve') return undefined;
  const out = st.evaluator.run([st.stage.id], {
    ranges: { [st.stage.independent]: [0, 1] },
    samples: 2,
  } as never).curves[st.stage.id];
  return out && [out.ys[0], out.ys[out.ys.length - 1]];
};

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const definition = (a = '2', slider: object | null = { min: 0, max: 10 }) => ({
  cells: [
    { id: 'a', value: `a := ${a}`, ...(slider ? { slider } : {}) },
    { id: 'c', value: 'c := 5' },
    { id: 'one', value: 'y = a * x' },
    { id: 'two', value: 'y = x + a' },
    { id: 'other', value: 'y = c * x' },
  ],
});

test('setValue redraws every cell that reads the slider', t => {
  const plot = stubPlot();
  plot.set(definition());
  t.deepEqual(codeOf(plot, 'one'), [0, 2], 'before: a = 2 in the first curve');
  t.deepEqual(codeOf(plot, 'two'), [2, 3], 'and in the second');
  const layers = new Map(plot.dataLayers);
  const renders = plot.renders;

  plot.setValue('a', 3.5);
  t.deepEqual(codeOf(plot, 'one'), [0, 3.5], 'after: the first curve uses 3.5');
  t.deepEqual(codeOf(plot, 'two'), [3.5, 4.5], 'and the second');
  t.deepEqual(codeOf(plot, 'other'), [0, 5], 'a curve that does not read a is unchanged');
  for (const [id, layer] of layers)
    t.equal(plot.dataLayers.get(id), layer, `${id} keeps its layer`);
  t.ok(plot.renders > renders, 'a render is scheduled');
  t.equal(plot.getValue('a'), 3.5, 'getValue reflects it');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('setValue and a set with the same default give the same picture', t => {
  const a = stubPlot();
  a.set(definition());
  a.setValue('a', 7);
  const b = stubPlot();
  b.set(definition('7'));
  for (const id of ['one', 'two', 'other'])
    t.deepEqual(codeOf(a, id), codeOf(b, id), `${id} matches`);
  t.end();
});

test('setValue on a name that is not a slider throws and says why', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      ...definition().cells,
      { id: 'f', value: 'f(x) := x^2' },
      { id: 'bad', value: 'b := 1 + 2', slider: {} },
    ],
  });
  t.throws(
    () => plot.setValue('c', 1),
    /"c" is a constant \(cell "c"\), not editable.*"editable": true.*"slider": \{\}.*set\(\)/,
    'a constant: mark it editable, give it a slider, or use set'
  );
  t.throws(() => plot.setValue('f', 1), /"f" is a function/, 'a function');
  t.throws(() => plot.setValue('nope', 1), /"nope" is not defined by any cell/, 'an unknown name');
  t.throws(() => plot.setValue('b', 1), /declaration is invalid/, 'an invalid slider');
  t.throws(() => plot.setValue('x', 1), /not defined by any cell/, 'an axis');
  t.equal(plot.getValue('c'), undefined, 'getValue of a constant is undefined');
  t.end();
});

test('setValue takes finite real numbers only; anything else is a diagnostic (D28 §1–2, D60 E5)', t => {
  const plot = stubPlot();
  plot.set(definition());
  t.doesNotThrow(() => plot.setValue('a', -0), 'a real number');
  plot.setValue('a', 3);
  for (const bad of [NaN, Infinity, '3', { re: 1, im: 2 }, [3]]) {
    const shown = JSON.stringify(bad) ?? String(bad);
    plot.setValue('a', bad as number);
    t.equal(plot.getValue('a'), 3, `${shown} changes nothing`);
    const [d, ...rest] = problems(plot);
    t.equal(rest.length, 0, 'one problem');
    t.equal(d?.severity, 'error', `${shown} is an error`);
    t.deepEqual(d?.path, ['cells', 0], 'at the cell');
    t.match(
      d?.message ?? '',
      /^Plot\.setValue: a takes a finite number, not .*; the value is unchanged$/
    );
  }
  t.end();
});

test('setValue clamps to the range with a warning, cleared by the next set or setValue', t => {
  const plot = stubPlot();
  plot.set(definition());
  const seen: Diagnostic[][] = [];
  plot.on('diagnostics', all => seen.push(all));

  plot.setValue('a', 12);
  t.equal(plot.getValue('a'), 10, 'clamped to max');
  t.deepEqual(codeOf(plot, 'one'), [0, 10], 'the curve uses the clamped value');
  const [w, ...rest] = problems(plot);
  t.equal(rest.length, 0, 'one problem');
  t.equal(w.severity, 'warning', 'a warning');
  t.equal(w.cellId, 'a', "on the slider's cell");
  t.deepEqual(w.path, ['cells', 0, 'slider'], 'at its slider key');
  t.match(w.message, /12 is outside the slider range \[0, 10\]/, 'saying what happened');
  t.equal(seen.length, 1, 'the diagnostics event fired');

  plot.setValue('a', 1);
  t.deepEqual(problems(plot), [], 'gone after an in-range setValue');
  plot.setValue('a', -1);
  t.equal(plot.getValue('a'), 0, 'clamped to min');
  plot.set(definition());
  t.deepEqual(problems(plot), [], 'gone after a set');
  t.end();
});

test('the value event fires after setValue and can be unsubscribed', t => {
  const plot = stubPlot();
  plot.set(definition());
  const got: { name: string; value: number }[] = [];
  const off = plot.on('value', e => got.push(e));
  plot.setValue('a', 4);
  plot.setValue('a', 40);
  t.deepEqual(
    got,
    [
      { name: 'a', value: 4 },
      { name: 'a', value: 10 },
    ],
    'one event per call, carrying the clamped value'
  );
  off();
  plot.setValue('a', 5);
  t.equal(got.length, 2, 'not called after unsubscribing');
  t.end();
});

test('a later set keeps the live value unless the literal changed', t => {
  const plot = stubPlot();
  plot.set(definition());
  plot.setValue('a', 3);

  plot.set(definition()); // an editor resending the same document
  t.equal(plot.getValue('a'), 3, 'unchanged literal: the live value stays');
  t.deepEqual(codeOf(plot, 'one'), [0, 3], 'and is drawn');

  plot.set(definition('4'));
  t.equal(plot.getValue('a'), 4, "a changed literal: the definition's value wins");
  t.deepEqual(codeOf(plot, 'one'), [0, 4], 'and is drawn');

  plot.setValue('a', 6);
  plot.set(definition('4', { min: 0, max: 5 }));
  t.equal(plot.getValue('a'), 5, 'a narrowed range clamps the kept value');

  plot.set(definition('4', null));
  t.equal(plot.getValue('a'), undefined, 'removing the slider key makes a constant');
  t.throws(() => plot.setValue('a', 1), /constant/, 'which setValue refuses');
  t.deepEqual(codeOf(plot, 'one'), [0, 4], 'and the literal is drawn');
  t.end();
});

test('slider declarations: defaults, and the shapes that are not sliders', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'p', value: 'p := 3', slider: {} },
      { id: 'n', value: 'n := -2', slider: { step: 0.5 } },
      { id: 'z', value: 'z0 := 0', slider: {} },
      { id: 'hi', value: 'hi := 20', slider: { min: 0, max: 10 } },
      { id: 'cx', value: 'cx := 2i', slider: {} },
      { id: 'curve', value: 'y = x', slider: {} },
    ],
  });
  plot.setValue('p', 100);
  t.equal(plot.getValue('p'), 6, 'max defaults to twice the value');
  plot.setValue('n', -100);
  t.equal(plot.getValue('n'), -4, 'a negative default ranges over [2v, 0]');
  plot.setValue('z0', 5);
  t.equal(plot.getValue('z0'), 1, 'a zero default ranges over [-1, 1]');
  t.equal(plot.getValue('hi'), 10, 'a default outside the range starts clamped');

  const found = problems(plot)
    .filter(d => d.phase === 'resolve')
    .map(d => [d.cellId, d.severity, d.phase]);
  t.deepEqual(
    found,
    [
      ['hi', 'warning', 'resolve'],
      ['cx', 'error', 'resolve'],
      ['curve', 'error', 'resolve'],
      ['z', 'warning', 'resolve'], // the clamp warning from setValue('z0', 5)
    ],
    'a clamped default warns; complex and non-definition sliders are resolve errors'
  );
  t.throws(
    () => plot.setValue('cx', 1),
    /declaration is invalid/,
    'a complex literal is no slider'
  );
  t.equal(plot.describe('p')?.reason, 'defines a slider; it draws nothing', 'describe says slider');
  t.end();
});

test('slider schema: bad ranges are schema errors', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 2, max: 1 } },
      { id: 'b', value: 'b := 1', slider: { step: 0 } },
      { id: 'c', value: 'c := 1', slider: { max: '3' } },
      { id: 'd', value: 'd := 1', slider: { mn: 0 } },
    ],
  });
  const paths = problems(plot).map(d => [d.phase, ...(d.path ?? [])]);
  t.deepEqual(
    paths,
    [
      ['schema', 'cells', 0, 'slider', 'max'],
      ['schema', 'cells', 1, 'slider', 'step'],
      ['schema', 'cells', 2, 'slider', 'max'],
      ['schema', 'cells', 3, 'slider', 'mn'],
    ],
    'each reported at its key'
  );
  t.end();
});

test('setValue reads no text and compiles nothing (ticket 0057)', t => {
  const plot = stubPlot();
  plot.set(definition());
  // Count definition-cache misses: each is one read of a cell's text.
  type Live = { live: { shapes: Map<string, unknown> }; evaluator: unknown; compiled: unknown };
  const internals = plot as unknown as Live;
  const shapes = internals.live.shapes;
  const read: string[] = [];
  const set = shapes.set.bind(shapes);
  shapes.set = (source, result) => {
    read.push(source);
    return set(source, result);
  };
  plot.set(definition());
  t.deepEqual(read, [], 'resending the same cells reads nothing again');
  const { evaluator, compiled } = internals;
  plot.setValue('a', 3);
  plot.setValue('a', 2);
  t.deepEqual(read, [], 'setValue reads no cell text');
  t.equal(internals.compiled, compiled, 'and keeps the compiled program');
  t.equal(internals.evaluator, evaluator, 'and its evaluator: the value is a uniform');
  t.end();
});

// Ticket 2172: a stepped slider takes its steps only, as its range input
// and a handle's drag do; analysis reads `step: 1` from a whole `min` as a
// whole number, so `setValue` must not hand it 2.5.
test('setValue snaps a stepped slider to its steps, with no warning', t => {
  const plot = stubPlot();
  plot.set(definition('2', { min: 0, max: 10, step: 1 }));
  plot.setValue('a', 2.6);
  t.equal(plot.getValue('a'), 3, 'snapped to the nearest step');
  t.deepEqual(problems(plot), [], 'in range: no warning');
  plot.set(definition('0.5', { min: 0, max: 1, step: 0.1 }));
  plot.setValue('a', 0.33);
  t.equal(plot.getValue('a'), 0.3, 'a fractional step reads 0.3');
  plot.setValue('a', 7);
  t.equal(plot.getValue('a'), 1, 'clamped, then on a step');
  t.equal(problems(plot).length, 1, 'clamping still warns');
  t.end();
});

test('2855: a logarithmic slider, and the ranges that cannot be one', t => {
  const plot = stubPlot();
  const log = (slider: object, a = '2') => {
    plot.set(definition(a, { transform: 'log', ...slider }));
    return problems(plot).map(d => d.message);
  };
  t.deepEqual(log({ min: 0.01, max: 100 }), []);
  plot.setValue('a', 0.05);
  const kept = plot.snapshot().cells![0] as { value: string; slider: object };
  t.equal(kept.value, 'a := 0.05');
  t.deepEqual(kept.slider, { min: 0.01, max: 100, transform: 'log' }, 'a snapshot keeps the scale');

  t.deepEqual(log({}), [], 'no range: a tenth of the default to ten times it');
  plot.setValue('a', 1000);
  t.equal(plot.getValue('a'), 20);
  plot.setValue('a', 0);
  t.equal(plot.getValue('a'), 0.2);
  t.deepEqual(log({ min: -100, max: -0.01 }, '-2'), [], 'below zero');

  for (const range of [{ min: 0, max: 10 }, { min: -1, max: 10 }, { min: -5, max: 0 }, { min: 0 }])
    t.match(log(range)[0], /both above zero, or both below/, JSON.stringify(range));
  t.match(log({}, '0')[0], /both above zero.*not \[-1, 1\]/, 'a zero default needs a range');
  t.match(log({ min: -5 })[0], /both above zero.*not \[-5, 20\]/, 'an end that was left out');
  plot.set(definition('2', { scale: 'log' }));
  t.match(
    problems(plot)[0].message,
    /`scale` is now `transform`: write `"transform": "log"`/,
    'the key it replaced says so'
  );
  t.end();
});
