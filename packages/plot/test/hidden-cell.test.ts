/**
 * Tickets 0543, 2102 (D47 N7): `"display": { "visible": false }`. The
 * cell is planned and evaluated as before (its value is still read),
 * `render()` leaves its layer out, and a `set` that changes only a
 * `visible` of `true` or `false` compiles nothing: no plan, no shader, no
 * pipeline. `snapshot()` keeps the key. A condition of sliders shows and
 * hides the drawing as they move, building nothing. The cell key `hidden`
 * is gone.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

interface Renderable {
  render(): void;
  replan(): void;
}

function setUp(spec: PlotSpec): {
  plot: Plot & Internals & Renderable;
  log: GpuLog;
  drawn: () => string[];
  plans: () => number;
} {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals & Renderable;
  const internals = plot as unknown as Record<string, unknown>;
  internals.canvas = { width: 0, height: 0, style: {} };
  internals.gpu = {
    device: (internals.services as { device: GPUDevice }).device,
    context: { getCurrentTexture: () => ({ createView: () => ({}) }) },
  };
  let plans = 0;
  const replan = plot.replan;
  internals.replan = function (this: Renderable) {
    plans++;
    replan.call(this);
  };
  plot.set(spec);
  const drawn = () => {
    const out: string[] = [];
    for (const [id, layer] of plot.dataLayers) {
      (layer as unknown as { draw: () => void }).draw = () => out.push(id);
    }
    plot.render();
    return out;
  };
  return { plot, log, drawn, plans: () => plans };
}

const cells = (hidden: boolean) => [
  { id: 'k', value: 'k := 2', slider: { min: 0, max: 4 } },
  { id: 'curve', value: 'y = sin(k * x)', ...(hidden ? { display: { visible: false } } : {}) },
  { id: 'field', value: 'x * y + k', ...(hidden ? { display: { visible: false } } : {}) },
  { id: 'line', value: 'y = x' },
];

test('visible false: the layer is kept and not drawn; toggling plans and builds nothing', t => {
  const { plot, log, drawn, plans } = setUp({ cells: cells(false) } as unknown as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  t.deepEqual(drawn().sort(), ['curve', 'field', 'line'], 'all drawn while shown');
  const before = { plans: plans(), shaders: log.shaders.length, pipelines: log.pipelines };
  const layer = plot.dataLayers.get('curve');

  for (let i = 0; i < 6; i++) {
    plot.set({ cells: cells(i % 2 === 0) });
    t.equal(
      drawn().includes('curve'),
      i % 2 !== 0,
      `toggle ${i + 1}: curve drawn = ${i % 2 !== 0}`
    );
  }
  t.equal(plans(), before.plans, 'six toggles plan nothing');
  t.equal(log.shaders.length, before.shaders, 'build no shader module');
  t.equal(log.pipelines, before.pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('curve'), layer, 'the same layer throughout');
  t.ok(drawn().includes('line'), 'other cells still draw');

  plot.set({ cells: cells(true) });
  t.notOk(drawn().includes('curve'), 'hidden');
  plot.setValue('k', 3);
  t.equal(plot.getValue('k'), 3, 'a slider read by a hidden cell still moves');
  const snap = plot.snapshot();
  const written = (snap.cells as { id: string; display?: { visible?: unknown } }[]).find(
    c => c.id === 'curve'
  );
  t.equal(written?.display?.visible, false, 'snapshot() keeps visible');
  const again = setUp(snap as unknown as PlotSpec);
  t.notOk(again.drawn().includes('curve'), 'and set(snapshot()) draws it hidden');
  t.ok(again.drawn().includes('line'), 'with the rest shown');

  // A change other than `visible` still plans.
  plot.set({ cells: [...cells(true).slice(0, 3), { id: 'line', value: 'y = 2 * x' }] });
  t.equal(plans(), before.plans + 1, 'an edit plans as before');
  t.end();
});

test('visible × 0547: a range change re-samples even with visible in the same set', t => {
  const grid = (n: string, hidden: boolean) => ({
    cells: [
      {
        id: 'grid',
        value: `{ (m, n) : m in 1..5..1, n in ${n} }`,
        ...(hidden ? { display: { visible: false } } : {}),
      },
      { id: 'line', value: 'y = x' },
    ],
  });
  const { plot, drawn, plans } = setUp(grid('1..5..1', false) as unknown as PlotSpec);
  const count = () =>
    (plot.dataLayers.get('grid') as unknown as { lastSet: { xs: Float64Array } }).lastSet.xs.length;
  t.equal(count(), 25, 'a 5 × 5 lattice');
  const before = plans();
  plot.set(grid('1..5..1', true) as unknown as PlotSpec);
  t.equal(plans(), before, 'hiding it alone plans nothing');
  t.notOk(drawn().includes('grid'), 'and it is not drawn');
  plot.set(grid('1..5..0.5', false) as unknown as PlotSpec);
  t.equal(plans(), before + 1, 'showing it with a new step plans');
  t.equal(count(), 45, 'and samples the 5 × 9 lattice');
  t.ok(drawn().includes('grid'), 'drawn again');
  plot.set(grid('1..5..1', true) as unknown as PlotSpec);
  t.equal(plans(), before + 2, 'hiding it with a new step plans too');
  t.equal(count(), 25, 'and re-samples while hidden');
  t.notOk(drawn().includes('grid'), 'not drawn');
  t.end();
});

test('visible false: a hidden drawing is still computed, and what it reads stays defined', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
      { id: 'P', value: 'P := [ (j, a * j) : j in 0..3 ]' },
      { id: 'all', value: 'P', display: { visible: false } },
      { id: 'one', value: 'P[2]' },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no errors or warnings'
  );
  t.ok(plot.describe('all')?.drawnAs != null, 'the hidden cell is a drawing');
  t.deepEqual(drawn(), ['one'], 'only P[2] is drawn');
  const stages = (plot as unknown as { cellStages: Map<string, { key: string }> }).cellStages;
  const before = stages.get('all')?.key;
  plot.setValue('a', 2);
  t.ok(stages.get('all') !== undefined, 'the hidden drawing has a stage');
  t.notEqual(stages.get('all')?.key, before, 'which a slider move recomputes');
  t.deepEqual(drawn(), ['one'], 'and it stays hidden');
  t.end();
});

test('visible: the cell key `hidden` is a schema error naming it, and is not applied', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'c', value: 'y = x', hidden: true },
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
        hidden: true,
      },
      { id: 'n', text: 'a note', hidden: true },
    ],
  } as unknown as PlotSpec);
  const schema = plot.diagnostics().filter(d => d.phase === 'schema');
  const message =
    '`hidden` is now `"display": { "visible": false }` (`visible` is a display property, ' +
    'true, false or a condition of sliders)';
  t.deepEqual(
    schema.map(d => [d.path, d.message]),
    [
      [['cells', 0, 'hidden'], message],
      [['cells', 1, 'hidden'], message],
      [['cells', 2, 'hidden'], message],
    ],
    'on a cell, a shader cell and a note'
  );
  t.ok(drawn().includes('c'), 'the cell is drawn');
  t.end();
});

test('visible: schema', t => {
  const { plot } = setUp({
    cells: [
      { id: 'c', value: 'y = x', display: { visible: 3 } },
      { id: 'd', value: 'y = 2 * x' },
    ],
    display: { visible: 'n > 3' },
  } as unknown as PlotSpec);
  const schema = plot.diagnostics().filter(d => d.phase === 'schema');
  t.equal(schema.length, 2, 'two problems');
  t.deepEqual(schema[0]?.path, ['display', 'visible'], 'a plot-level condition');
  t.match(String(schema[0]?.message), /true or false, the default for every drawing/);
  t.deepEqual(schema[1]?.path, ['cells', 0, 'display', 'visible'], 'a number on a cell');
  t.end();
});

test('visible: the plot-level value is the default; the cell value wins', t => {
  const spec = (plot: boolean | undefined) =>
    ({
      cells: [
        { id: 'a', value: 'y = x' },
        { id: 'b', value: 'y = 2 * x', display: { visible: true } },
      ],
      ...(plot === undefined ? {} : { display: { visible: plot } }),
    }) as unknown as PlotSpec;
  const { plot, drawn, plans, log } = setUp(spec(false));
  t.deepEqual(drawn(), ['b'], 'plot-level false hides a; b says true');
  const before = { plans: plans(), shaders: log.shaders.length, pipelines: log.pipelines };
  plot.set(spec(true));
  t.deepEqual(drawn().sort(), ['a', 'b'], 'plot-level true shows both');
  plot.set({ display: { visible: false } });
  t.deepEqual(drawn(), ['b'], 'a display-only set hides a again');
  t.equal(plans(), before.plans, 'and nothing is planned');
  t.equal(log.shaders.length, before.shaders, 'no shader module');
  t.equal(log.pipelines, before.pipelines, 'no pipeline');
  t.end();
});

test('visible: a condition of sliders shows and hides; a slider move builds nothing', t => {
  const { plot, log, drawn, plans } = setUp({
    cells: [
      { id: 'n', value: 'n := 1', slider: { min: 1, max: 6, step: 1 } },
      { id: 'curve', value: 'y = sin(3 * x) / 3', display: { visible: 'n >= 3' } },
      { id: 'field', value: 'x * y', display: { visible: 'n >= 2' } },
      { id: 'line', value: 'y = x' },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no errors or warnings'
  );
  t.deepEqual(drawn(), ['line'], 'n = 1: the curve and the field are hidden');
  const before = { plans: plans(), shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('n', 2);
  t.deepEqual(drawn().sort(), ['field', 'line'], 'n = 2: the field shows');
  plot.setValue('n', 4);
  t.deepEqual(drawn().sort(), ['curve', 'field', 'line'], 'n = 4: all shown');
  plot.setValue('n', 1);
  t.deepEqual(drawn(), ['line'], 'n = 1: hidden again');
  t.equal(plans(), before.plans, 'moving n plans nothing');
  t.equal(log.shaders.length, before.shaders, 'builds no shader module');
  t.equal(log.pipelines, before.pipelines, 'and no pipeline');
  t.end();
});

test('visible: a condition that reads x is an error that names omit', t => {
  const { plot, drawn } = setUp({
    cells: [{ id: 'c', value: 'y = sin(x)', display: { visible: 'x > 0' } }],
  } as unknown as PlotSpec);
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.deepEqual(errors[0]?.path, ['cells', 0, 'display', 'visible'], 'at the property');
  t.equal(errors[0]?.code, 'display-reads');
  t.match(String(errors[0]?.message), /`omit`/, 'names omit');
  t.deepEqual(drawn(), ['c'], 'the curve is drawn');
  t.end();
});

test('visible: a shader cell takes it', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'n', value: 'n := 1', slider: { min: 1, max: 6, step: 1 } },
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
        display: { visible: 'n > 3' },
      },
      {
        id: 't',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.5); }',
        display: { visible: false },
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no errors or warnings'
  );
  t.deepEqual(drawn(), [], 'n = 1: neither drawn');
  plot.setValue('n', 4);
  t.deepEqual(drawn(), ['s'], 'n = 4: the condition shows s');
  t.end();
});

test('0619: `visible: false` on a cell that draws nothing is a warning, kept up to date', t => {
  const spec = (hidden: boolean) =>
    ({
      cells: [
        { id: 'g', value: 'g(x) := 2 * x', ...(hidden ? { display: { visible: false } } : {}) },
        { id: 'curve', value: 'y = g(x)' },
      ],
    }) as unknown as PlotSpec;
  const { plot } = setUp(spec(true));
  const warnings = () =>
    plot
      .diagnostics()
      .filter(d => d.severity === 'warning')
      .map(d => ({ cellId: d.cellId, path: d.path, message: d.message }));
  t.deepEqual(
    warnings(),
    [
      {
        cellId: 'g',
        path: ['cells', 0, 'display', 'visible'],
        message: '`visible` has no effect: this cell draws nothing',
      },
    ],
    'the definition is flagged at its `visible`'
  );
  plot.set(spec(false));
  t.deepEqual(warnings(), [], 'removing the key clears it');
  plot.set(spec(true));
  t.equal(warnings().length, 1, 'writing it again reports it again');
  t.end();
});

test('1409: a hidden layer is not rerun or given the view; showing it catches it up', t => {
  const { plot, log, drawn, plans } = setUp({ cells: cells(true) } as unknown as PlotSpec);
  const calls: Record<string, { rerun: number; setView: number }> = {};
  for (const [id, layer] of plot.dataLayers) {
    const count = (calls[id] = { rerun: 0, setView: 0 });
    const l = layer as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['rerun', 'setView'] as const) {
      const original = l[name];
      if (!original) continue;
      l[name] = function (this: unknown, ...args: unknown[]) {
        count[name]++;
        return original.apply(this, args);
      };
    }
  }
  drawn();
  plot.setValue('k', 3);
  drawn();
  plot.setValue('k', 1);
  drawn();
  t.deepEqual(calls.curve, { rerun: 0, setView: 0 }, 'the hidden curve does no work');
  t.deepEqual(calls.field, { rerun: 0, setView: 0 }, 'nor does the hidden field');
  t.ok(calls.line.setView > 0, 'a shown layer still gets the view');

  const before = { plans: plans(), shaders: log.shaders.length, pipelines: log.pipelines };
  plot.set({ cells: cells(false) });
  t.equal(calls.curve.rerun, 1, 'showing the curve reruns it once');
  t.equal(calls.field.rerun, 1, 'and the field');
  const stage = (id: string) =>
    (plot as unknown as { cellStages: Map<string, { key: string }> }).cellStages.get(id)?.key;
  type Asks = { requests: { source: { key: string } } };
  const { source } = (plot.dataLayers.get('curve') as unknown as Asks).requests;
  t.equal(source.key, stage('curve'), 'with the stage of k = 1');
  t.deepEqual(drawn().sort(), ['curve', 'field', 'line'], 'all drawn');
  t.ok(calls.curve.setView > 0, 'and given the view');
  t.equal(plans(), before.plans, 'showing plans nothing');
  t.equal(log.shaders.length, before.shaders, 'builds no shader module');
  t.equal(log.pipelines, before.pipelines, 'and no pipeline');

  plot.set({ cells: cells(true) });
  plot.set({ cells: cells(false) });
  t.equal(calls.curve.rerun, 1, 'a toggle with nothing missed reruns nothing');
  t.end();
});

test("2603: an edit to a note's text plans nothing", t => {
  const cells = (text: string, curve = 'y = a * x') => [
    { id: 'n', text },
    { value: 'a := 2', slider: { min: 0, max: 5 } },
    { id: 'c', value: curve },
  ];
  const { plot, log, plans } = setUp({ cells: cells('one') });
  const evaluator = () => (plot as unknown as { evaluator: unknown }).evaluator;
  const layers = [...plot.dataLayers.values()];
  const before = { plans: plans(), evaluator: evaluator(), shaders: log.shaders.length };
  plot.setValue('a', 3);
  let told = 0;
  plot.on('diagnostics', () => told++);
  plot.set({ cells: cells('two') });
  t.equal(plans(), before.plans, 'no plan');
  t.equal(evaluator(), before.evaluator, 'the same evaluator');
  t.equal(log.shaders.length, before.shaders, 'no shader');
  t.deepEqual([...plot.dataLayers.values()], layers, 'the same layers');
  t.equal(told, 0, 'no diagnostics event');
  const written = plot.snapshot().cells as { text?: string; value?: string }[];
  t.equal(written[0].text, 'two', 'snapshot has the new text');
  t.equal(written[1].value, 'a := 3', 'and the live value of the slider');
  t.equal(plot.describe('n')?.drawnAs, null, 'the note is still described');

  plot.set({ cells: cells('two', 'y = a * x^2') });
  t.equal(plans(), before.plans + 1, "an edit to a cell's value plans");
  plot.set({ cells: [...cells('two', 'y = a * x^2'), { id: 'm', text: 'more' }] });
  t.equal(plans(), before.plans + 2, 'so does a new note');
  t.equal(plot.describe('m')?.drawnAs, null, 'which is described');
  t.end();
});
