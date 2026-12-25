/**
 * Ticket 0314: a WGSL module the device refuses is a `gpu` error on its
 * cell, with the line in the stage's generated WGSL, and the rest of the
 * frame still draws. The device is a stand-in whose `getCompilationInfo`
 * reports an error for any module containing a marker.
 */

import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import { NO_REPORTER, splitReporter } from '../src/declarative/layer.js';
import type { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';
import { mapMessage } from '../src/render/webgpu/shader-check.js';
import { drawAll, newLog, settle, stubPlot, type StubMessage } from './gpu-stub.js';

/**
 * An error at the first `cdiv(` of a module, like a type error the
 * structural check missed. The fields divide by a sum so that `cdiv`
 * survives the CAS pass (ticket 0062: `1 / z` simplifies to `cinv(z)`).
 */
function failAtCdiv(code: string): StubMessage[] {
  const at = code.indexOf('cdiv(');
  if (at < 0) return [];
  const before = code.slice(0, at);
  return [
    {
      type: 'error',
      message: "no matching call to 'cdiv'",
      offset: at,
      length: 4,
      lineNum: before.split('\n').length,
      linePos: at - before.lastIndexOf('\n'),
    },
  ];
}

/** Call the plot's listener for the device's uncaught errors (a stub plot is not constructed). */
const uncapturedOf = (plot: unknown) => {
  const { reportUncaptured } = plot as { reportUncaptured(message: string): void };
  return ({ error }: { error: { message: string } }) => reportUncaptured.call(plot, error.message);
};

const gpuErrors = (all: Diagnostic[]) => all.filter(d => d.phase === 'gpu');

test('gpu diagnostics — a field whose module fails is a gpu error; the curve still draws', async t => {
  const log = newLog();
  const plot = stubPlot(log, failAtCdiv);
  const events: Diagnostic[][] = [];
  plot.on('diagnostics', all => events.push(all));
  plot.set({
    cells: [
      { id: 'f', value: 'z / (z - 1)' },
      { id: 'c', value: 'y = sin(x)' },
    ],
  });
  t.deepEqual(gpuErrors(plot.diagnostics()), [], 'nothing is known when set returns');
  await settle();

  const errors = gpuErrors(plot.diagnostics());
  t.equal(errors.length, 1, 'one gpu diagnostic');
  const d = errors[0];
  t.equal(d.severity, 'error', 'an error');
  t.equal(d.cellId, 'f', 'on the field cell');
  t.deepEqual(d.path, ['cells', 0], 'addressed by its position');
  t.notOk('range' in d, 'with no range: the line is in generated WGSL, not the cell text');
  const module = plot.currentResolutions[0].stage?.code;
  const code = module?.kind === 'wgsl' ? module.module : '';
  const line = code.slice(0, code.indexOf('cdiv(')).split('\n').length;
  t.equal(
    d.message,
    `WGSL compile error at line ${line}:${code.split('\n')[line - 1].indexOf('cdiv(') + 1} of the field's generated WGSL: no matching call to 'cdiv'`,
    `naming the problem and its line in the stage's module: ${d.message}`
  );
  t.ok(
    gpuErrors(events.at(-1) ?? []).length === 1,
    'the late diagnostic is published through on("diagnostics")'
  );

  drawAll(plot, log);
  t.deepEqual(
    log.drawn.filter(l => l.startsWith('domain-coloring')),
    [],
    'the failed field draws nothing'
  );
  // Whether the curve's own draw call happens depends on its samples, which
  // cross-cell-curves.test.ts stubs out for the whole run; its layer is
  // what this test can see.
  t.ok(plot.dataLayers.has('c'), 'the curve keeps its layer and the frame goes on');
  t.end();
});

test('gpu diagnostics — a fixed expression clears the error; an unchanged one keeps it', async t => {
  const log = newLog();
  const plot = stubPlot(log, failAtCdiv);
  plot.set({ cells: [{ id: 'f', value: 'z / (z - 1)' }] });
  await settle();
  t.equal(gpuErrors(plot.diagnostics()).length, 1, 'the error');

  plot.set({ cells: [{ id: 'f', value: 'z / (z - 1)' }], display: {} });
  await settle();
  t.equal(gpuErrors(plot.diagnostics()).length, 1, 'kept by a set that rebuilds nothing');
  t.equal(log.shaders.length, 1, 'which compiles no module');

  plot.set({ cells: [{ id: 'f', value: 'z * z' }] });
  t.equal(gpuErrors(plot.diagnostics()).length, 0, 'cleared as soon as the module is replaced');
  await settle();
  t.equal(gpuErrors(plot.diagnostics()).length, 0, 'and the new module compiles');
  drawAll(plot, log);
  t.ok(
    log.drawn.some(l => l.startsWith('domain-coloring')),
    'the field draws once compiled'
  );

  plot.set({ cells: [{ id: 'g', value: 'y = x' }] });
  t.equal(gpuErrors(plot.diagnostics()).length, 0, 'a removed cell takes its errors with it');
  t.end();
});

test('gpu diagnostics — a field draws only once its module has compiled', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ cells: [{ id: 'f', value: 'z * z' }] });
  drawAll(plot, log);
  t.deepEqual(log.drawn, [], 'not before the compilation info is in');
  await settle();
  drawAll(plot, log);
  t.equal(log.drawn.length, 1, 'then it draws');

  // An edit keeps the last good picture on screen while the new one compiles.
  log.drawn.length = 0;
  plot.set({ cells: [{ id: 'f', value: 'z * z * z' }] });
  drawAll(plot, log);
  t.equal(log.drawn.length, 1, 'the previous module draws meanwhile');
  t.end();
});

test('gpu diagnostics — mapMessage maps into a region and leaves the prelude unplaced', t => {
  const code = 'prelude;\nfn a() {\n  bad;\n}\n';
  const region: [number, number] = [9, code.length];
  const at = code.indexOf('bad');
  const m = { message: 'x', lineNum: 3, linePos: 3, offset: at, length: 3 };
  t.deepEqual(
    mapMessage(m, code, region),
    { message: 'x', line: 2, column: 3, range: [at - 9, at - 9 + 3] },
    'line, column and range relative to the region'
  );
  t.deepEqual(
    mapMessage({ ...m, offset: 2, lineNum: 1, linePos: 3 }, code, region),
    { message: 'x' },
    'a message in the prelude has no location'
  );
  t.deepEqual(
    mapMessage({ ...m, offset: 0, lineNum: 0, linePos: 0 }, code, region),
    { message: 'x' },
    'nor does one with none'
  );
  t.end();
});

/** An error at the first `7.25`: a module generated from a cell that writes it. */
function failAtMarker(code: string): StubMessage[] {
  const at = code.indexOf('7.25');
  if (at < 0) return [];
  const before = code.slice(0, at);
  return [
    {
      type: 'error',
      message: 'marked',
      offset: at,
      length: 4,
      lineNum: before.split('\n').length,
      linePos: at - before.lastIndexOf('\n'),
    },
  ];
}

const DENSE = { 'x-range': [-15, 16], 'y-range': [-11, 12] };
/** One cell for each renderer of a generated shader, refused and accepted, and its pipeline. */
const GENERATED: [string, object, object, string][] = [
  ['a scalar field', { value: 'x * y + 7.25' }, { value: 'x * y' }, 'scalar-field-pipeline'],
  [
    'a scalar field with a fitted range',
    {
      value: 'x * y + 7.25',
      display: { 'scalar-field-color': "colormap(normalize(@value), 'magma')" },
    },
    { value: 'x * y', display: { 'scalar-field-color': "colormap(normalize(@value), 'magma')" } },
    'scalar-field-pipeline',
  ],
  ['a region', { value: 'y < x + 7.25' }, { value: 'y < x' }, 'condition-region-pipeline:s0'],
  [
    'a shape filled per pixel',
    { value: 'circle((0, 0), 5)', display: { 'circle-fill-color': 'rgb(7.25 * x, 0, 0)' } },
    { value: 'circle((0, 0), 5)', display: { 'circle-fill-color': 'rgb(x / 3, 0, 0)' } },
    'circles-pipeline',
  ],
];

for (const [name, refused, accepted, pipeline] of GENERATED) {
  test(`2820: ${name} whose module fails is a gpu error, and the other cells draw`, async t => {
    const log = newLog();
    const plot = stubPlot(log, failAtMarker);
    const other = { id: 'o', value: '(1, 1)' };
    const mine = () => log.drawn.filter(l => l === pipeline).length;
    plot.set({ view: DENSE, cells: [{ id: 's', ...refused }, other] });
    drawAll(plot, log);
    t.equal(mine(), 0, 'it does not draw before the device has answered');
    t.ok(plot.dataLayers.get('s')?.busy?.(), 'and is busy until then');
    await settle();
    const errors = gpuErrors(plot.diagnostics());
    t.equal(errors.length, 1, 'one gpu diagnostic');
    t.equal(errors[0]?.cellId, 's', 'on its cell');
    t.ok(/generated WGSL: marked$/.test(errors[0]?.message), errors[0]?.message);
    log.drawn.length = 0;
    drawAll(plot, log);
    t.equal(mine(), 0, 'it never draws');
    t.ok(log.drawn.length > 0, `the point does: ${log.drawn}`);

    plot.set({ view: DENSE, cells: [{ id: 's', ...accepted }, other] });
    t.deepEqual(gpuErrors(plot.diagnostics()), [], 'a new module clears the error');
    await settle();
    drawAll(plot, log);
    t.equal(mine(), 1, 'and draws');

    // The last good picture stays while the next module compiles.
    log.drawn.length = 0;
    plot.set({ view: DENSE, cells: [{ id: 's', ...refused }, other] });
    drawAll(plot, log);
    t.equal(mine(), 1, 'the last good one is drawn while the next compiles');
    await settle();
    drawAll(plot, log);
    t.equal(mine(), 1, 'and not once it is refused');
    t.end();
  });
}

test('2820: a curve whose per-pixel module fails is drawn as lines, and says so', async t => {
  const log = newLog();
  const plot = stubPlot(log, failAtMarker);
  plot.set({ view: DENSE, cells: [{ id: 'c', value: 'sin(7.25 * x * y) = 0.5' }] });
  const layer = plot.dataLayers.get('c') as ImplicitCurveLayer;
  t.ok(layer.drawnPerPixel, 'per pixel is asked for');
  drawAll(plot, log);
  t.notOk(
    log.drawn.some(l => l.startsWith('implicit-field')),
    'and not drawn unchecked'
  );
  await settle();
  const errors = gpuErrors(plot.diagnostics());
  t.equal(errors.length, 1, 'one gpu diagnostic');
  t.equal(errors[0]?.cellId, 'c', 'on its cell');
  t.notOk(layer.drawnPerPixel, 'the curve is lines');
  t.ok((layer.lastContour?.xs.length ?? 0) > 0, 'contoured in full');
  t.end();
});

test('2820: of several drawings in one cell, each keeps its own problems', t => {
  let all: readonly { message: string }[] = [];
  let calls = 0;
  const part = splitReporter({
    ...NO_REPORTER,
    gpu: problems => {
      all = problems;
      calls++;
    },
  });
  const said = () => all.map(p => p.message);
  const [a, b] = [part(), part()];
  a.gpu([]);
  b.gpu([]);
  t.equal(calls, 0, 'nothing to say, nothing said');
  a.gpu([{ message: 'a' }]);
  b.gpu([{ message: 'b' }]);
  t.deepEqual(said(), ['a', 'b'], 'both');
  b.gpu([]);
  t.deepEqual(said(), ['a'], "one clearing its own leaves the other's");
  a.gpu([]);
  t.deepEqual(said(), [], 'and none');
  t.end();
});

test('2820: an uncaught GPU error is reported once, not on every frame', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const uncaptured = uncapturedOf(plot);
  plot.set({ cells: [{ id: 'c', value: 'y = x' }] });
  let events = 0;
  plot.on('diagnostics', () => events++);
  for (let frame = 0; frame < 60; frame++) uncaptured({ error: { message: 'bad pass' } });
  t.equal(events, 1, 'sixty frames: one event');
  t.deepEqual(
    gpuErrors(plot.diagnostics()).map(d => d.message),
    ['the GPU refused part of a frame: bad pass'],
    'one diagnostic'
  );
  for (let k = 0; k < 60; k++) uncaptured({ error: { message: `buffer ${k}` } });
  t.equal(gpuErrors(plot.diagnostics()).length, 5, 'and no flood of different ones');
  plot.set({ cells: [{ id: 'c', value: 'y = 2 * x' }] });
  t.deepEqual(gpuErrors(plot.diagnostics()), [], 'a new definition starts afresh');
  t.end();
});
