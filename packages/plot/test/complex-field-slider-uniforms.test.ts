/**
 * Ticket 0248: a slider read by a complexField is a uniform rather than WGSL
 * text, so `setValue` writes a buffer and builds no shader module or
 * render pipeline. Ticket 0057 inherits this test: its acceptance
 * criterion is the same.
 *
 * Ticket 0057: the field's WGSL comes from codegen and its uniform
 * bytes from the evaluator. Codegen hoists every uniform subtree into a
 * slot (docs/compiler.md O5, recorded in ticket 0054), so
 * `(z * z - b * i) / (z * z + 1)` reads a derived complex slot
 * `u_d0 = -b·i`, a `vec2<f32>` at offset 0, where the planner read `u_b`
 * and computed `-b·i` in the shader. Same picture; the expectations below
 * are that layout's.
 *
 * GPU-free (make-plot.ts). The device is a counting stand-in
 * that records each shader module's source, each pipeline, and each
 * `writeBuffer` call.
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell } from '../src/declarative/spec.js';
import { makePlot } from './make-plot.js';
import { DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';

// A complex field's log2|f| texture reads it; this file must not rely on
// another having set it (each process runs a share of the files).
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

interface Counts {
  shaders: string[];
  pipelines: number;
  /** Float data of every `writeBuffer` whose buffer is a user-uniform buffer. */
  userWrites: number[][];
}

/** A no-op device that counts shader modules and pipelines. */
function countingDevice(counts: Counts): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  const userBuffers = new Set<unknown>();
  const queue = {
    writeBuffer: (buffer: unknown, _offset: number, data: Float32Array) => {
      if (userBuffers.has(buffer)) counts.userWrites.push([...data]);
    },
    // The fade's fit pass (ticket 0476).
    submit: () => {},
    // The color maps' table, for the default color's map (ticket 2062).
    writeTexture: () => {},
  };
  const device: Record<string, unknown> = {
    createShaderModule: (desc: { code: string }) => {
      counts.shaders.push(desc.code);
      return proxy;
    },
    createRenderPipeline: () => {
      counts.pipelines++;
      return proxy;
    },
    createBuffer: (desc: { label?: string }) => {
      const buffer = { destroy: () => {} };
      if (desc.label === 'domain-coloring-user-uniforms') userBuffers.add(buffer);
      return buffer;
    },
    queue,
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

interface Internals {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
}

function stubPlot(counts: Counts): Plot & Internals {
  const plot: Plot & Internals = makePlot<Internals>({
    device: countingDevice(counts),
    libraries: [createExtendedLibrary()],
  });
  return plot;
}

const newCounts = (): Counts => ({ shaders: [], pipelines: 0, userWrites: [] });

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const field = (value = '(z * z - b * i) / (z * z + 1)'): Cell => ({ id: 'field', value }) as Cell;

const sliderB = (value = '1.42', slider: object | null = { min: 0, max: 2 }): Cell =>
  ({ id: 'cell', value: `b := ${value}`, ...(slider ? { slider } : {}) }) as Cell;

test('complexField slider — setValue builds no shader module or pipeline', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  plot.set({ cells: [field(), sliderB()] });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(counts.shaders.length, 1, 'set builds one shader module');
  // The draw and the log2|f| pass of the local fade (ticket 0504).
  t.equal(counts.pipelines, 2, 'and its two pipelines');
  const shader = counts.shaders[0];
  t.ok(
    shader.includes('@group(1) @binding(0) var<uniform> U: UserUniforms;'),
    'the shader declares the user uniforms at @group(1)'
  );
  t.ok(shader.includes('u_d0: vec2<f32>'), 'with the derived slot -b·i (O5)');
  t.notOk(shader.includes('1.42'), 'the slider value is not in the shader text');
  t.deepEqual(
    // `+ 0` folds -0 into 0: the CAS pass (ticket 0062) computes the real
    // part as 0 · 1.42, not -1 · 1.42 · 0, and either zero is the same value.
    counts.userWrites
      .at(-1)
      ?.slice(0, 2)
      .map(v => v + 0),
    [0, Math.fround(-1.42)],
    'the default is written, as -b·i'
  );
  const layer = plot.dataLayers.get('field');

  for (let k = 1; k <= 30; k++) plot.setValue('b', (2 * k) / 30);
  t.equal(counts.shaders.length, 1, '30 setValue calls build no shader module');
  t.equal(counts.pipelines, 2, 'and no pipeline');
  t.equal(plot.dataLayers.get('field'), layer, 'the layer is kept');
  t.equal(counts.userWrites.at(-1)?.[1], -2, 'the last value is in the uniform buffer');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('complexField slider — a color that reads the slider: setValue builds nothing (ticket 2071)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  const colored = {
    ...field(),
    display: { 'complex-field-color': "colormap(arg(@value) / (2 * pi) + b / 4, 'wheel')" },
  } as Cell;
  plot.set({ cells: [colored, sliderB()] });
  t.deepEqual(problems(plot), [], 'no problems');
  const shaders = counts.shaders.length;
  const pipelines = counts.pipelines;
  for (let k = 1; k <= 10; k++) plot.setValue('b', (2 * k) / 10);
  t.equal(counts.shaders.length, shaders, '10 setValue calls build no shader module');
  t.equal(counts.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('complexField slider — the shading strength and exponent are uniforms (ticket 2273)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  const AT = DC_UNIFORMS.at;
  const renderer = () =>
    (
      plot.dataLayers.get('field') as {
        renderer: { uniformData: Float32Array; setShadingExponent(v: number): void };
      }
    ).renderer;
  const uniforms = () => renderer().uniformData;
  plot.set({ cells: [field(), sliderB()] });
  t.equal(uniforms()[AT.shadingStrength], 0.5, 'strength 0.5 by default');
  t.equal(uniforms()[AT.shadingExponent], 2, 'exponent 2 by default');
  t.ok(
    counts.shaders[0].includes('let strength = u.shadingStrength * DC_SHADING_UNIT;') &&
      counts.shaders[0].includes('const DC_SHADING_UNIT: f32 = 0.7;'),
    'strength 1 is twice the old product, 1 × 0.35'
  );
  const shaded = {
    ...field(),
    display: { 'complex-field-shading-strength': 'b', 'complex-field-shading-exponent': '1 + b' },
  } as Cell;
  plot.set({ cells: [shaded, sliderB()] });
  t.deepEqual(problems(plot), [], 'no problems');
  const shaders = counts.shaders.length;
  const pipelines = counts.pipelines;
  for (let k = 0; k <= 10; k++) plot.setValue('b', (2 * k) / 10);
  t.equal(counts.shaders.length, shaders, '11 setValue calls build no shader module');
  t.equal(counts.pipelines, pipelines, 'and no pipeline');
  t.equal(uniforms()[AT.shadingStrength], 2, 'strength 2: past the old maximum');
  t.equal(uniforms()[AT.shadingExponent], 3, 'exponent 1 + 2');
  plot.setValue('b', 0);
  t.equal(uniforms()[AT.shadingStrength], 0, 'strength 0');
  t.equal(counts.shaders.length, shaders, 'still no shader module');
  renderer().setShadingExponent(NaN);
  t.equal(
    uniforms()[AT.shadingExponent],
    2,
    'one that is not a number is the default (ticket 2843)'
  );
  t.end();
});

test('complexField — the removed shading names are errors that name their replacement (ticket 2273)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  for (const key of ['complex-field-shading', 'complex-field-shading-contrast']) {
    plot.set({ cells: [{ ...field(), display: { [key]: 0.5 } } as Cell, sliderB()] });
    const errors = problems(plot).filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${key}: one error`);
    t.equal(errors[0]?.phase, 'schema', `${key}: a schema error`);
    t.match(
      errors[0]?.message ?? '',
      /is removed: the shading is `complex-field-shading-strength`, .* divided by 0\.7.*`complex-field-shading-exponent`/,
      `${key}: ${errors[0]?.message}`
    );
  }
  t.end();
});

test('complexField slider — a changed expression still recompiles', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  plot.set({ cells: [field(), sliderB()] });
  plot.setValue('b', 0.5);
  plot.set({ cells: [field('z + b'), sliderB()] });
  t.equal(counts.shaders.length, 2, 'the new expression builds a new shader');
  t.ok(counts.shaders[1].includes('vec2<f32>(U.u_b, 0.0)'), 'reading the slider slot');
  t.equal(counts.userWrites.at(-1)?.[0], 0.5, 'the new buffer gets the live value');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('complexField slider — a slider turned constant is inlined again', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  plot.set({ cells: [field('z + b'), sliderB('1.5')] });
  plot.set({ cells: [field('z + b'), sliderB('1.5', null)] });
  t.equal(counts.shaders.length, 2, 'the constant builds a new shader');
  const shader = counts.shaders[1];
  // The default color's map constants are the only user uniforms (ticket 2062).
  t.notOk(shader.includes('u_b'), 'with no slot for b');
  t.ok(shader.includes('1.5'), 'and the constant in its text');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('complexField slider — sliders the field does not read get no slot', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      field('z * a + c'),
      { id: 'c', value: 'c := 2 * a', slider: undefined } as unknown as Cell,
      { id: 'a', value: 'a := 0.5', slider: { min: -1, max: 1 } } as Cell,
      { id: 'q', value: 'q := 3', slider: { min: 0, max: 5 } } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const shader = counts.shaders[0];
  t.ok(shader.includes('u_a: f32'), 'a slider read through another definition gets a slot');
  t.notOk(shader.includes('u_q'), 'an unread slider does not');
  plot.setValue('a', -0.75);
  plot.setValue('q', 4);
  t.equal(counts.shaders.length, 1, 'neither setValue builds a shader');
  t.equal(counts.userWrites.at(-1)?.[0], -0.75, 'a is written');
  t.end();
});

test('complexField — inferred with no type, next to a curve (ticket 0036)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts);
  plot.set({
    cells: [
      { id: 'f', value: '(z - 1) / (z + 1)' },
      { id: 'a', value: 'a := -1 + 0.5i' },
      { id: 'g', value: '(z - a) / (z + a)' },
      { id: 'c', value: 'y = sin(x)' },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const kinds = [...plot.dataLayers].map(([id, l]) => [id, (l as { kind: string }).kind]);
  t.deepEqual(
    kinds,
    [
      ['f', 'complexField'],
      ['g', 'complexField'],
      ['c', 'explicit2D'],
    ],
    'two fields and a curve'
  );
  t.equal(counts.shaders.filter(s => s.includes('fn fOfZ')).length, 2, 'two field shaders');
  t.ok(
    counts.shaders.some(s => s.includes('0.5')),
    "a's value is inlined into g's shader"
  );
  const why = plot.describe('f');
  t.match(
    why?.reason ?? '',
    /complex expression over the plane/,
    `describe says why: ${why?.reason}`
  );
  const info = plot.diagnostics().find(d => d.cellId === 'f' && d.severity === 'info');
  t.match(
    info?.message ?? '',
    /draws a complex field: a complex expression over the plane/,
    'and so does info'
  );
  // The planner's per-cell target (wgsl / js-eval) is the stage kind and
  // its code's language now (ticket 0054's Notes).
  const stageOf = new Map(
    plot.currentResolutions.map(r => [r.cell.id, [r.stage?.stage.kind, r.stage?.code?.kind]])
  );
  t.deepEqual(
    ['f', 'g', 'c'].map(id => [id, stageOf.get(id)]),
    [
      ['f', ['gpu-field', 'wgsl']],
      ['g', ['gpu-field', 'wgsl']],
      ['c', ['cpu-sample-curve', 'js']],
    ],
    'a stage per cell'
  );
  t.end();
});

// Ticket 0057's acceptance: a slider drag builds no shader module or
// pipeline on a curve, a field, or both. Cells as in the docs example
// `complex-field-slider` and a slider on a curve (once the docs example
// `slider`); the mixed case shares one slider.
const DRAG_CASES: [string, Cell[], string][] = [
  [
    'curve (a slider on a curve)',
    [
      { id: 'k', value: 'k := 3', slider: { min: 0, max: 10 } },
      { id: 'decay', value: 'decay := 0.2' },
      { id: 'wave', value: 'y = exp(-decay * x^2) * sin(k * x)' },
    ] as Cell[],
    'k',
  ],
  ['field (docs example complex-field-slider)', [field(), sliderB()], 'b'],
  [
    'mixed: a curve and a field reading one slider',
    [
      field('z * z - k * i'),
      { id: 'k', value: 'k := 1', slider: { min: 0, max: 2 } },
      { id: 'wave', value: 'y = sin(k * x)' },
    ] as Cell[],
    'k',
  ],
];

for (const [label, cells, name] of DRAG_CASES) {
  test(`slider drag — ${label}: no shader module or pipeline (ticket 0057)`, t => {
    const counts = newCounts();
    const plot = stubPlot(counts);
    plot.set({ cells });
    t.deepEqual(problems(plot), [], 'no problems');
    const shaders = counts.shaders.length;
    const pipelines = counts.pipelines;
    t.ok(pipelines > 0, `set builds the pipelines (${pipelines})`);
    const layers = new Map(plot.dataLayers);
    const curve = plot.dataLayers.get('wave') as { resampleCount: number } | undefined;
    const resamples = curve?.resampleCount ?? 0;
    const writes = counts.userWrites.length;

    for (let k = 1; k <= 30; k++) plot.setValue(name, (2 * k) / 30);
    t.equal(counts.shaders.length, shaders, '30 setValue calls build no shader module');
    t.equal(counts.pipelines, pipelines, 'and no pipeline');
    for (const [id, layer] of layers) {
      t.equal(plot.dataLayers.get(id), layer, `${id} keeps its layer`);
    }
    if (curve) t.equal(curve.resampleCount, resamples + 30, 'the curve re-samples each step');
    if (plot.dataLayers.has('field')) {
      t.equal(counts.userWrites.length, writes + 30, 'the field writes its uniforms each step');
    }
    t.deepEqual(problems(plot), [], 'no problems');
    t.end();
  });
}
