/**
 * Shader cells `{ id, shader }` in the plot (ADR D31): tickets 0067 (the
 * cell reaches the compiler, its diagnostics are addressed into its
 * `shader` text, `{ shaders: false }`) and 0068 (the layer).
 */

import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import { drawAll, newLog, settle, stubPlot, type StubMessage } from './gpu-stub.js';

const errors = (all: Diagnostic[], cellId: string) =>
  all.filter(d => d.cellId === cellId && d.severity === 'error');

test('shader cell — a reference error points into the shader text', t => {
  const plot = stubPlot(newLog());
  const shader =
    'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let a = u.k + u.nope;\n  return vec4f(a);\n}';
  plot.set({
    cells: [
      { id: 'note', text: 'A note first, so indices differ from statement positions.' },
      { id: 'k', value: 'k := 1', slider: { min: 0, max: 2 } },
      { id: 's', shader },
    ],
  });
  const [e, ...rest] = errors(plot.diagnostics(), 's');
  t.equal(rest.length, 0, 'one error');
  t.equal(e?.phase, 'resolve', 'a resolve error');
  t.deepEqual(e?.path, ['cells', 2, 'shader'], 'at cells[2].shader');
  t.equal(e?.range && shader.slice(...e.range), 'u.nope', 'with the range of `u.nope`');
  t.equal(plot.getValue('k'), 1, 'the slider beside it still works');
  t.end();
});

test('shader cell — { shaders: false } is a plan error and draws nothing', t => {
  const log = newLog();
  const plot = stubPlot(log, () => [], { shaders: false });
  plot.set({
    cells: [
      {
        id: 's',
        shader:
          'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0, 0.0, 0.0, 1.0); }',
      },
    ],
  });
  const [e, ...rest] = errors(plot.diagnostics(), 's');
  t.equal(rest.length, 0, 'one error');
  t.equal(e?.phase, 'plan', 'a plan error');
  t.match(e?.message ?? '', /shaders are turned off/, e?.message);
  t.equal(log.shaders.length, 0, 'no shader module is built');
  t.equal(plot.dataLayers.size, 0, 'and no layer');
  t.deepEqual(
    plot.snapshot().cells,
    [
      {
        id: 's',
        shader:
          'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0, 0.0, 0.0, 1.0); }',
      },
    ],
    'snapshot keeps the cell as written'
  );
  t.end();
});

/** A WGSL error at the first `oops` of a module, wherever it sits. */
function failAt(word: string) {
  return (code: string): StubMessage[] => {
    const at = code.indexOf(word);
    if (at < 0) return [];
    const before = code.slice(0, at);
    return [
      {
        type: 'error',
        message: `unresolved value '${word}'`,
        offset: at,
        length: word.length,
        lineNum: before.split('\n').length,
        linePos: at - before.lastIndexOf('\n'),
      },
    ];
  };
}

const inputWrites = (log: ReturnType<typeof newLog>, id: string) =>
  log.writes.filter(([label]) => label === `shader-cell-inputs:${id}`).map(([, f]) => f);

test('shader layer — a shader cell gets a layer that draws once its module compiles', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 'k', value: 'k := 0.25', slider: { min: 0, max: 1 } },
      {
        id: 's',
        shader:
          'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(u.k, p.x, view.min.x, 1.0); }',
      },
    ],
  });
  t.ok(plot.dataLayers.has('s'), 'the cell has a layer');
  t.equal(plot.diagnostics().filter(d => d.severity === 'error').length, 0, 'no errors');
  t.equal(log.shaders.length, 1, 'one module');
  t.ok(log.shaders[0].includes('struct Inputs {\n  k: f32,\n};'), 'with `u.k` in Inputs');
  drawAll(plot, log);
  t.deepEqual(log.drawn, [], 'nothing draws before the module has compiled');
  await settle();
  drawAll(plot, log);
  t.deepEqual(log.drawn, ['shader-cell-pipeline:s'], 'then it draws');
  t.deepEqual(inputWrites(log, 's').at(-1), [0.25, 0, 0, 0], 'u.k is written into Inputs');
  const { properties: _, ...described } = plot.describe('s')!;
  t.deepEqual(
    described,
    {
      type: 'a shader',
      meaning: 'shader',
      drawnAs: 'shader',
      reason: 'the cell is a shader cell',
      displayTypes: ['shader'],
    },
    'describe says it is a shader'
  );
  t.end();
});

test('shader layer — a slider drag builds no shader module or pipeline (ticket 0248)', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 'k', value: 'k := 0', slider: { min: 0, max: 1 } },
      {
        id: 's',
        shader:
          'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(u.k, 0.0, 0.0, 1.0); }',
      },
    ],
  });
  await settle();
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const before = inputWrites(log, 's').length;
  for (let i = 1; i <= 30; i++) plot.setValue('k', i / 30);
  t.equal(log.shaders.length - shaders, 0, '30 setValue calls build 0 shader modules');
  t.equal(log.pipelines - pipelines, 0, 'and 0 pipelines');
  const writes = inputWrites(log, 's').slice(before);
  t.equal(writes.length, 30, 'each writes the Inputs buffer');
  t.equal(writes.at(-1)?.[0], 1, 'with the new value');
  drawAll(plot, log);
  t.deepEqual(log.drawn, ['shader-cell-pipeline:s'], 'and the layer still draws');
  t.end();
});

test('shader layer — a WGSL error is a gpu diagnostic at cells[i].shader with its line', async t => {
  const log = newLog();
  const plot = stubPlot(log, failAt('oops'));
  const shader =
    'fn helper() -> f32 { return 0.5; }\nfn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let d = oops * helper();\n  return vec4f(d);\n}';
  plot.set({
    cells: [
      { id: 'n', text: 'first' },
      { id: 's', shader },
    ],
  });
  await settle();
  const gpu = plot.diagnostics().filter(d => d.phase === 'gpu');
  t.equal(gpu.length, 1, 'one gpu diagnostic');
  const d = gpu[0];
  t.equal(d.cellId, 's', 'on the shader cell');
  t.deepEqual(d.path, ['cells', 1, 'shader'], 'at cells[1].shader');
  t.equal(d.range && shader.slice(...d.range), 'oops', 'with the range of the bad name');
  t.equal(
    d.message,
    "WGSL compile error at line 3:11 of the shader: unresolved value 'oops'",
    `with the line inside the cell's text: ${d.message}`
  );
  drawAll(plot, log);
  t.deepEqual(log.drawn, [], 'the failed module draws nothing');

  plot.set({
    cells: [
      { id: 'n', text: 'first' },
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.5); }',
      },
    ],
  });
  await settle();
  t.equal(plot.diagnostics().filter(d => d.phase === 'gpu').length, 0, 'fixing the text clears it');
  t.end();
});

test('shader layer — an error in the prelude has no range', async t => {
  const log = newLog();
  // `versiera_vs` is in the prelude, never in the cell's text.
  const plot = stubPlot(log, failAt('versiera_vs'));
  plot.set({
    cells: [
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
      },
    ],
  });
  await settle();
  const [d] = plot.diagnostics().filter(d => d.phase === 'gpu');
  t.deepEqual(d?.path, ['cells', 0], 'on the cell');
  t.notOk(d && 'range' in d, 'with no range');
  t.equal(d?.message, "WGSL compile error: unresolved value 'versiera_vs'", d?.message);
  t.end();
});

test('shader layer — shaders composite in cell order (D31 §4)', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  const a = {
    id: 'a',
    shader:
      'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0, 0.0, 0.0, 1.0); }',
  };
  const b = {
    id: 'b',
    shader:
      'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.0, 0.0, 1.0, 0.5); }',
  };
  const c = { id: 'c', value: 'y = x' };
  plot.set({ cells: [a, c, b] });
  await settle();
  t.deepEqual([...plot.dataLayers.keys()], ['a', 'c', 'b'], 'layers in cell order');
  drawAll(plot, log);
  t.deepEqual(
    log.drawn.filter(l => l.startsWith('shader')),
    ['shader-cell-pipeline:a', 'shader-cell-pipeline:b'],
    'a under b'
  );
  log.drawn.length = 0;
  plot.set({ cells: [b, c, a] });
  await settle();
  t.deepEqual([...plot.dataLayers.keys()], ['b', 'c', 'a'], 'reordered');
  drawAll(plot, log);
  t.deepEqual(
    log.drawn.filter(l => l.startsWith('shader')),
    ['shader-cell-pipeline:b', 'shader-cell-pipeline:a'],
    'b under a'
  );
  t.end();
});

test('shader layer — display.opacity is view.opacity', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      {
        id: 's',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
        display: { 'shader-opacity': 0.5 },
      },
    ],
  });
  await settle();
  const views = log.writes.filter(([l]) => l === 'shader-cell-view:s').map(([, f]) => f);
  t.equal(views.at(-1)?.[38], 0.5, 'opacity at its offset in View');
  t.equal(views.at(-1)?.length, 40, 'a 160-byte View');
  const [x0, x1] = [views.at(-1)?.[32], views.at(-1)?.[34]];
  t.deepEqual([x0, x1], [-1, 1], 'view.min.x and view.max.x are the x range');
  const v = views.at(-1) ?? [];
  const apply = (m: number[], x: number, y: number) => [
    m[0] * x + m[4] * y + m[12],
    m[1] * x + m[5] * y + m[13],
  ];
  const [cx, cy] = apply(v.slice(0, 16), 0.3, -0.2);
  const [dx, dy] = apply(v.slice(16, 32), cx, cy);
  t.ok(
    Math.abs(dx - 0.3) < 1e-5 && Math.abs(dy + 0.2) < 1e-5,
    `clipToData inverts dataToClip: ${dx}, ${dy}`
  );
  t.end();
});

test('shader cell — a text with no mainImage is a schema error and draws nothing', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 'n', text: 'first' },
      { id: 's', shader: 'return vec4f(1.0);' },
    ],
  });
  const [e, ...rest] = errors(plot.diagnostics(), 's');
  t.equal(rest.length, 0, 'one error');
  t.equal(e?.phase, 'schema', 'a schema error');
  t.deepEqual(e?.path, ['cells', 1, 'shader'], 'at cells[1].shader');
  t.ok(
    e?.message.includes('fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f'),
    `showing the signature: ${e?.message}`
  );
  t.equal(log.shaders.length, 0, 'no module is built');
  t.equal(plot.dataLayers.size, 0, 'and no layer');
  t.end();
});
