/**
 * Ticket 0074: a real scalar field draws with the scalarField layer, and
 * its sliders are uniforms (the ticket 0248 harness, copied from
 * complex-field-slider-uniforms.test.ts): `setValue` writes the user
 * uniform buffer and builds no shader module or pipeline. Neither does a
 * display change (`type`, a flat color, `levels`): those are uniforms of
 * the layer's own block.
 *
 * The renderer builds two modules and two pipelines per field: the draw
 * pass and the range pass (a compute pipeline).
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { SCALAR_FIELD_MAX_OCTAVES } from '../src/declarative/properties.js';
import {
  SF_CONTOUR_OPACITY,
  SF_LEVELS_MIN_CAPACITY,
  SF_MAX_OCTAVES,
  ScalarFieldRenderer,
  FIELD_UNIFORMS,
} from '../src/render/webgpu/scalar-field.js';
import { DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell } from '../src/declarative/spec.js';
import { makePlot } from './make-plot.js';

/** Float offsets into the uniforms. */
const {
  adaptive: ADAPTIVE,
  contourColor: CONTOUR_COLOR,
  contourOffset: CONTOUR_OFFSET,
  contourStep: CONTOUR_STEP,
  contourOpacity: CONTOUR_OPACITY,
  fill: FILL,
  gridRes: GRID_RES,
  gridSteps: GRID_STEPS,
  haloColor: HALO_COLOR,
  haloWidth: HALO_WIDTH,
  levelCount: LEVEL_COUNT,
  lineWidth: LINE_WIDTH,
  octaveCount: OCTAVE_COUNT,
  shadingExponent: SHADING_EXPONENT,
  shadingStrength: SHADING_STRENGTH,
} = FIELD_UNIFORMS.at;

interface Counts {
  shaders: string[];
  pipelines: number;
  computePipelines: number;
  /** Float data of every `writeBuffer` whose buffer is a user-uniform buffer. */
  userWrites: number[][];
  /** Float data of every `writeBuffer` to a layer's own block (ticket 2271). */
  fieldWrites?: number[][];
  /** The listed levels written, sorted (ticket 2372): every write to a levels buffer. */
  levelWrites?: number[][];
  /** Levels buffers created, and bind groups (ticket 2372). */
  levelBuffers?: number;
  bindGroups?: number;
}

/** A no-op device that counts shader modules and pipelines. */
function countingDevice(counts: Counts): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  const userBuffers = new Set<unknown>();
  const fieldBuffers = new Set<unknown>();
  const levelBuffers = new Set<unknown>();
  const queue = {
    writeBuffer: (
      buffer: unknown,
      _offset: number,
      data: Float32Array,
      dataOffset = 0,
      size = data.length - dataOffset
    ) => {
      if (userBuffers.has(buffer)) counts.userWrites.push([...data]);
      if (fieldBuffers.has(buffer)) counts.fieldWrites?.push([...data]);
      if (levelBuffers.has(buffer)) {
        counts.levelWrites?.push([...data.subarray(dataOffset, dataOffset + size)]);
      }
    },
    writeTexture: () => {},
    submit: () => {},
  };
  const device: Record<string, unknown> = {
    createShaderModule: (desc: { code: string }) => {
      counts.shaders.push(desc.code);
      return { getCompilationInfo: async () => ({ messages: [] }) };
    },
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    createRenderPipeline: () => {
      counts.pipelines++;
      return proxy;
    },
    createComputePipeline: () => {
      counts.computePipelines++;
      return proxy;
    },
    createBuffer: (desc: { label?: string }) => {
      const buffer = { destroy: () => {} };
      if (desc.label === 'scalar-field-user-uniforms') userBuffers.add(buffer);
      if (desc.label === 'scalar-field-uniforms') fieldBuffers.add(buffer);
      if (desc.label === 'scalar-field-contour-levels') {
        levelBuffers.add(buffer);
        counts.levelBuffers = (counts.levelBuffers ?? 0) + 1;
      }
      return buffer;
    },
    createBindGroup: () => {
      counts.bindGroups = (counts.bindGroups ?? 0) + 1;
      return proxy;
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

const newCounts = (): Counts => ({
  shaders: [],
  pipelines: 0,
  computePipelines: 0,
  userWrites: [],
});

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

type Internals2 = Internals & { cellStages?: Map<string, unknown> };

const cells = (display?: object): Cell[] =>
  [
    { id: 'f', value: 'sin(k * x) * cos(y)', ...(display ? { display } : {}) },
    { id: 'k', value: 'k := 1.5', slider: { min: 0, max: 4 } },
  ] as Cell[];

test('scalarField — a real field over the plane draws a heatmap', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells() });
  t.deepEqual(problems(plot), [], 'no problems');
  const d = plot.describe('f');
  t.equal(d?.type, 'a real field', `describe: ${d?.type}`);
  t.equal(d?.drawnAs, 'scalar-field');
  t.deepEqual(
    d?.displayTypes,
    ['scalar-field', 'complex-field'],
    "describe: scalar-field first, then the shape's other drawings"
  );
  t.ok(
    d?.properties?.some(p => p.name === 'scalar-field-contour-step'),
    'describe: the properties a heatmap reads'
  );
  t.notOk(
    d?.properties?.some(p => ['colormap', 'min', 'max'].includes(p.name)),
    'describe: not colormap, min or max (ticket 2070)'
  );
  const layer = plot.dataLayers.get('f') as { kind?: string } | undefined;
  t.equal(layer?.kind, 'scalarField', 'the scalarField layer');
  t.equal(counts.shaders.length, 2, 'one draw module and one range module');
  t.equal(
    counts.pipelines,
    2,
    "two render pipelines of the draw module: the field's and the legend's (ticket 2443)"
  );
  t.equal(counts.computePipelines, 1, 'one compute pipeline');
  t.ok(
    counts.shaders.every(s => s.includes('fn versiera_field(p: vec2<f32>) -> f32')),
    'both modules carry the generated field'
  );
  t.ok(counts.userWrites.length > 0, 'the slider is written to the user uniforms');
  t.end();
});

test('scalarField — slider drag builds no shader module or pipeline (ticket 0248)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells() });
  const layer = plot.dataLayers.get('f');
  const before = { s: counts.shaders.length, p: counts.pipelines, c: counts.computePipelines };
  const writes = counts.userWrites.length;
  for (let n = 1; n <= 30; n++) plot.setValue('k', (4 * n) / 30);
  t.equal(counts.shaders.length, before.s, '30 setValue calls build no shader module');
  t.equal(counts.pipelines, before.p, 'and no render pipeline');
  t.equal(counts.computePipelines, before.c, 'and no compute pipeline');
  t.equal(counts.userWrites.length, writes + 30, 'each writes the user uniforms once');
  // Beside the default color's map constants (ticket 2062).
  t.ok(counts.userWrites.at(-1)?.includes(4), 'the last write holds k = 4');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  t.end();
});

test('scalarField — display changes are uniforms too', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  // A field of one color (ticket 2070: the renderer's own map is gone;
  // the default color is a plan), so each display below writes one.
  plot.set({ cells: cells({ 'scalar-field-color': 'tomato' }) });
  const layer = plot.dataLayers.get('f');
  const shaders = counts.shaders.length;
  for (const display of [
    { type: 'scalar-field' },
    { 'scalar-field-color': 'teal' },
    { 'scalar-field-color': 'teal', 'scalar-field-contour-step': 0 },
    { type: 'scalar-field', 'scalar-field-contour-width': 2 },
    // D58 P9 (ticket 2272): where the lines fall is uniforms.
    { 'scalar-field-adaptive': false },
    { 'scalar-field-adaptive': false, 'scalar-field-contour-offset': 0.5 },
    {
      'scalar-field-octave-steps': 4,
      'scalar-field-contour-spacing': 120,
      'scalar-field-octave-count': 8,
      type: 'scalar-field',
    },
    { 'scalar-field-octave-count': 1 },
    { 'scalar-field-contour-step': 3, 'scalar-field-octave-steps': 2 },
    { 'scalar-field-contour-step': 0, 'scalar-field-contour-levels': [0.5] },
    { 'scalar-field-contour-levels': '[1, k]' },
    // D58 P9 (ticket 2271): the contours' paint and no fill are uniforms.
    {
      'scalar-field-contour-color': 'crimson',
      'scalar-field-contour-opacity': 0.8,
      'scalar-field-contour-halo-width': 2,
      'scalar-field-contour-halo-color': 'white',
    },
    { 'scalar-field-color': 'none', 'scalar-field-contour-color': 'navy' },
  ]) {
    plot.set({ cells: cells({ 'scalar-field-color': 'tomato', ...display }) });
    t.deepEqual(problems(plot), [], `${JSON.stringify(display)}: no problems`);
  }
  t.equal(counts.shaders.length, shaders, 'no shader module');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  // And over the default color (ticket 2062), the rest are uniforms too.
  plot.set({ cells: cells() });
  const before = counts.shaders.length;
  for (const display of [
    { type: 'scalar-field' },
    { type: 'scalar-field', 'scalar-field-contour-width': 2 },
    { 'scalar-field-adaptive': false },
    {
      'scalar-field-octave-steps': 4,
      'scalar-field-contour-spacing': 120,
      type: 'scalar-field',
    },
    { 'scalar-field-contour-step': 0.25, 'scalar-field-legend': false },
  ]) {
    plot.set({ cells: cells(display) });
    t.deepEqual(problems(plot), [], `default color, ${JSON.stringify(display)}: no problems`);
  }
  t.equal(counts.shaders.length, before, 'the default color: no shader module');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  t.end();
});

test('scalarField — listed levels are uniforms: a list change builds nothing (tickets 2179, 2272)', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  const field = (levels: unknown, step = 0): Cell[] =>
    cells({
      'scalar-field-color': 'none',
      'scalar-field-contour-color': '#222222',
      'scalar-field-contour-step': step,
      'scalar-field-contour-levels': levels,
    });
  plot.set({ cells: field([0]) });
  t.deepEqual(problems(plot), [], '[0]: no problems');
  const layer = plot.dataLayers.get('f');
  const shaders = counts.shaders.length;
  const pipelines = counts.pipelines + counts.computePipelines;
  const draw = counts.shaders.find(s => s.includes('fn sf_field'))!;
  t.ok(
    /var<storage, read> sfLevels: array<f32>;/.test(draw) && !draw.includes('levelValues'),
    'the levels are a storage buffer of any length, not in the block (ticket 2372)'
  );
  const body = draw.slice(draw.indexOf('fn sf_field('));
  t.equal(body.split('versiera_field(').length - 1, 1, 'the value once in the draw');
  t.ok(
    draw.includes('fn sf_oneSided('),
    'and in the band one more per axis for its one-sided differences'
  );
  for (const [levels, step] of [
    [[-1, 0, 1], 0],
    [[0.25], 1],
    [[], 1],
    [Array.from({ length: 500 }, (_, k) => k), 0],
    ['[ j / 50 : j in 1..500 ]', 0],
    ['[1, k]', 0],
    ['[ j / 4 : j in 1..3 ]', 0],
    [[0], 0],
  ] as [unknown, number][]) {
    plot.set({ cells: field(levels, step) });
    t.deepEqual(problems(plot), [], `${JSON.stringify(levels)}, step ${step}: no problems`);
  }
  t.equal(counts.shaders.length, shaders, 'no shader module');
  t.equal(counts.pipelines + counts.computePipelines, pipelines, 'no pipeline');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  // A slider moves the field under a listed level: uniforms only.
  for (let n = 1; n <= 10; n++) plot.setValue('k', n / 4);
  t.equal(counts.shaders.length, shaders, 'a slider builds no shader module either');
  t.end();
});

test('2272: a slider in the list of levels moves its line, a uniform write', t => {
  const counts: Counts = { ...newCounts(), fieldWrites: [], levelWrites: [] };
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({
    cells: cells({
      'scalar-field-contour-step': 0,
      'scalar-field-contour-levels': '[1, k]',
    }),
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const shaders = counts.shaders.length;
  const pipelines = counts.pipelines + counts.computePipelines;
  const block = () => counts.fieldWrites!.at(-1)!;
  const levels = () => counts.levelWrites!.at(-1)!;
  t.equal(block()[LEVEL_COUNT], 2, 'two levels');
  t.deepEqual(levels(), [1, 1.5], 'at 1 and k');
  t.equal(block()[CONTOUR_STEP], 0, 'and no regular lines');
  plot.setValue('k', 3);
  t.deepEqual(levels(), [1, 3], 'the slider moves one');
  plot.setValue('k', 0.5);
  t.deepEqual(levels(), [0.5, 1], 'past another, sorted');
  plot.setValue('k', 3);
  t.equal(counts.shaders.length, shaders, 'no shader module');
  t.equal(counts.pipelines + counts.computePipelines, pipelines, 'no pipeline');
  // `octave-count` is a uniform against a constant loop bound.
  for (const n of [1, 8, 'k']) {
    plot.set({ cells: cells({ 'scalar-field-octave-count': n }) });
    t.deepEqual(problems(plot), [], `octave count ${n}: no problems`);
  }
  plot.setValue('k', 2);
  t.equal(block()[OCTAVE_COUNT], 2, 'a slider sets the count');
  t.equal(counts.shaders.length, shaders, 'and builds nothing');
  t.end();
});

test('scalarField — the renderer writes where the lines fall into its block (ticket 2272)', async t => {
  const writes: Float32Array[] = [];
  const counts: Counts = { ...newCounts(), levelWrites: [] };
  const device = countingDevice(counts);
  const queue = {
    ...device.queue,
    writeBuffer: (b: unknown, o: number, d: Float32Array, at?: number, n?: number) => {
      writes.push(new Float32Array(d));
      device.queue.writeBuffer(b as GPUBuffer, o, d, at, n);
    },
  };
  const spy = new Proxy(device, {
    get: (target, key) => (key === 'queue' ? queue : (target as never)[key]),
  });
  const r = new ScalarFieldRenderer({
    device: spy,
    format: 'bgra8unorm',
    wgslModule: 'fn versiera_field(p: vec2f) -> f32 { return p.x; }',
    userUniformBytes: 0,
  });
  const block = () => writes.filter(w => w.length === FIELD_UNIFORMS.floats).at(-1)!;
  t.equal(block()[ADAPTIVE], 1, 'adaptive by default');
  t.equal(block()[CONTOUR_STEP], 1, 'step 1');
  t.equal(block()[OCTAVE_COUNT], 4, 'four octaves');
  const style = { fill: 'none' as const, lineWidth: 1 };
  r.setStyle({
    ...style,
    adaptive: false,
    step: 0.5,
    offset: 0.25,
    levels: [2.5, -1, NaN, 0],
    octaveSteps: 2.7,
    spacing: 120,
    octaveCount: 11,
  });
  t.equal(block()[ADAPTIVE], 0, 'fixed');
  t.equal(block()[CONTOUR_STEP], 0.5, 'the step');
  t.equal(block()[CONTOUR_OFFSET], 0.25, 'the offset');
  t.equal(block()[LEVEL_COUNT], 3, 'the count, of the finite values');
  t.deepEqual(counts.levelWrites!.at(-1), [-1, 0, 2.5], 'the values, sorted (ticket 2372)');
  t.equal(block()[GRID_STEPS], 2, 'octave steps floored');
  t.equal(block()[GRID_RES], 240, 'the finest octave is full at steps times the spacing');
  t.equal(block()[OCTAVE_COUNT], SF_MAX_OCTAVES, 'the count clamped to the loop bound');
  r.setStyle({ ...style, adaptive: true, step: 1 });
  t.equal(block()[LEVEL_COUNT], 0, 'no list clears them');
  t.equal(SF_MAX_OCTAVES, SCALAR_FIELD_MAX_OCTAVES, "the renderer's octaves are the property's");
  // Ticket 2372: any length. Past the buffer's capacity it regrows (a
  // buffer and a bind group, no shader or pipeline); within it, a write.
  const shaders = counts.shaders.length;
  const pipelines = counts.pipelines + counts.computePipelines;
  const buffers = counts.levelBuffers!;
  // A bind group is made at the draw that needs it (ticket 2648).
  const pass = {
    setPipeline() {},
    setBindGroup() {},
    draw() {},
  } as unknown as GPURenderPassEncoder;
  await r.status;
  r.draw(pass);
  const groups = counts.bindGroups!;
  const many = Array.from({ length: 500 }, (_, k) => 499 - k);
  r.setStyle({ ...style, adaptive: true, step: 1, levels: many });
  t.equal(block()[LEVEL_COUNT], 500, 'all 500');
  t.deepEqual(
    counts.levelWrites!.at(-1),
    [...many].reverse(),
    'every value written, sorted, none cut'
  );
  t.equal(counts.levelBuffers, buffers + 1, 'the buffer regrown once');
  r.draw(pass);
  t.equal(counts.bindGroups, groups + 1, "and the draw's bind group rebuilt");
  r.setStyle({ ...style, adaptive: true, step: 1, levels: many.map(v => v + 0.5) });
  r.setStyle({ ...style, adaptive: true, step: 1, levels: [0] });
  r.draw(pass);
  t.equal(counts.levelBuffers, buffers + 1, 'a list that fits: no new buffer');
  t.equal(counts.bindGroups, groups + 1, 'nor bind group');
  t.equal(counts.shaders.length, shaders, 'no shader module');
  t.equal(counts.pipelines + counts.computePipelines, pipelines, 'no pipeline');
  t.ok(SF_LEVELS_MIN_CAPACITY > 0, 'a buffer is never empty');
  t.end();
});

test('2372: a list of any length is no limit', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  const n = 500;
  for (const levels of [Array.from({ length: n }, (_, k) => k), `[ j : j in 1..${n} ]`]) {
    plot.set({ cells: cells({ 'scalar-field-contour-levels': levels }) });
    t.deepEqual(problems(plot), [], `${typeof levels} of ${n}: no problems`);
    t.ok(plot.dataLayers.has('f'), 'the field draws');
  }
  plot.set({ cells: cells({ 'scalar-field-contour-levels': [0, 'a'] }) });
  t.ok(
    problems(plot).some(
      p => p.path?.at(-1) === 'scalar-field-contour-levels' && /list of numbers/.test(p.message)
    ),
    'a list with a string is reported'
  );
  t.end();
});

test('scalarField — a bad display value is reported and the cell still draws', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells({ colormap: 'jet', 'scalar-field-contour-step': -3 }) });
  const keys = problems(plot).map(d => d.path?.at(-1));
  t.ok(keys.includes('colormap'), 'colormap reported (ticket 2070: a removed name)');
  t.ok(keys.includes('scalar-field-contour-step'), 'the step reported');
  t.ok(plot.dataLayers.has('f'), 'the field still draws');
  t.end();
});

test('scalarField — describe names the subexpressions baked into lookup tables (ticket 0367)', t => {
  const plot = stubPlot(newCounts());
  plot.set({
    cells: [
      { id: 'field', value: 'si(k * x) + si(k * y)' },
      { id: 'k', value: 'k := 1.2', slider: { min: 0.3, max: 3 } },
      { id: 'plain', value: 'sin(k * x) * cos(y)' },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const baked = plot.describe('field');
  t.equal(baked?.drawnAs, 'scalar-field', 'a heatmap');
  t.ok(
    baked?.reason.endsWith(
      '; si(k * x) is sampled from a lookup table over x, and si(k * y) from one over y'
    ),
    `both tables and their axes: "${baked?.reason}"`
  );
  const plain = plot.describe('plain');
  t.notOk(/lookup table/.test(plain?.reason ?? ''), `a field with no table: "${plain?.reason}"`);
  plot.set({ cells: [{ id: 'one', value: 'si(x) * y' }] as Cell[] });
  t.ok(
    plot.describe('one')?.reason.endsWith('; si(x) is sampled from a lookup table over x'),
    `one table: "${plot.describe('one')?.reason}"`
  );
  t.end();
});

// ---- ticket 2271 (D58 P9): a field is its fill; its contours are styled ----

const fieldBlock = (counts: Counts): number[] => counts.fieldWrites!.at(-1)!;
const round = (xs: readonly number[]) => xs.map(x => Math.round(x * 1000) / 1000);
const drawShader = (counts: Counts): string =>
  counts.shaders.filter(s => s.includes('fn sf_field')).at(-1)!;

test('2271: the contours have a color, a width, an opacity and a halo, as uniforms', t => {
  const counts = { ...newCounts(), fieldWrites: [] };
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells() });
  t.deepEqual(problems(plot), [], 'nothing written: no problems');
  let u = fieldBlock(counts);
  t.deepEqual(round(u.slice(CONTOUR_COLOR, CONTOUR_COLOR + 4)), [0, 0, 0, 1], 'black by default');
  t.equal(u[CONTOUR_OPACITY], SF_CONTOUR_OPACITY, "at today's alpha");
  t.equal(u[LINE_WIDTH], 1, '1 CSS px wide');
  t.equal(u[HALO_WIDTH], 0, 'with no halo');
  t.equal(u[FILL], 2, 'over the default fill, the color expression');
  const declared = DISPLAY_PROPERTIES.find(d => d.kind === 'scalarField')!.properties;
  t.equal(
    declared.find(p => p.name === 'scalar-field-contour-opacity')?.default,
    SF_CONTOUR_OPACITY,
    "the declared default is the renderer's"
  );
  const shaders = counts.shaders.length;
  plot.set({
    cells: cells({
      'scalar-field-contour-color': 'crimson',
      'scalar-field-contour-width': 3,
      'scalar-field-contour-opacity': 0.8,
      'scalar-field-contour-halo-width': 2,
      'scalar-field-contour-halo-color': 'white',
    }),
  });
  t.deepEqual(problems(plot), [], 'written: no problems');
  u = fieldBlock(counts);
  t.deepEqual(
    round(u.slice(CONTOUR_COLOR, CONTOUR_COLOR + 4)),
    [0.863, 0.078, 0.235, 1],
    'crimson'
  );
  t.equal(u[LINE_WIDTH], 3, 'the width');
  t.equal(Math.round(u[CONTOUR_OPACITY] * 100), 80, 'the opacity');
  t.equal(u[HALO_WIDTH], 2, 'the halo width');
  t.deepEqual(round(u.slice(HALO_COLOR, HALO_COLOR + 4)), [1, 1, 1, 1], 'the halo color');
  t.equal(counts.shaders.length, shaders, 'no shader module');
  t.end();
});

test('2271: "none" draws the contours alone, with no halo unless one is written', t => {
  const counts = { ...newCounts(), fieldWrites: [] };
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells({ 'scalar-field-color': 'none' }) });
  t.deepEqual(problems(plot), [], 'no problems');
  const u = fieldBlock(counts);
  t.equal(u[FILL], 0, 'no fill');
  t.equal(u[HALO_WIDTH], 0, 'no halo');
  t.deepEqual(round(u.slice(CONTOUR_COLOR, CONTOUR_COLOR + 4)), [0, 0, 0, 1], 'black lines');
  const draw = drawShader(counts);
  t.ok(draw.includes('if (F.fill < 0.5) { return vec4f(0.0); }'), 'the fill has alpha 0');
  t.notOk(/fn sf_ink|sf_luminance/.test(draw), 'no automatic ink');
  t.end();
});

test('2271: a contour color of `value` colors each line by its level, per pixel', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({
    cells: cells({
      'scalar-field-color': 'none',
      'scalar-field-contour-color': "colormap(normalize(@value), 'viridis')",
      'scalar-field-contour-width': '1 + abs(x)',
      'scalar-field-contour-opacity': 'exp(-y^2)',
    }),
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const draw = drawShader(counts);
  t.ok(
    /fn versiera_contour_color\(p: vec2<f32>, w: f32\) -> vec4<f32> \{\n {2}return versiera_field_scalar_field_contour_color(_at)?\(p/.test(
      draw
    ),
    "the color is math's function of the pixel"
  );
  t.ok(
    draw.includes('versiera_field_scalar_field_contour_width'),
    'the width is computed per pixel'
  );
  t.ok(
    draw.includes('versiera_field_scalar_field_contour_opacity'),
    'the opacity is computed per pixel'
  );
  const range = counts.shaders.filter(s => s.includes('fn rangeMain')).at(-1)!;
  t.ok(range.includes('versiera_fit_value'), "normalize's range is measured, as a fill's");
  t.end();
});

test('2271: a contour opacity of the constant 0 compiles no line code; a slider builds nothing', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells({ 'scalar-field-contour-opacity': 0 }) });
  t.deepEqual(problems(plot), [], 'no problems');
  const off = drawShader(counts);
  for (const code of ['fn sf_adaptiveLines', 'al_lines', 'sf_nearestLevel', 'dpdx', 'let la =']) {
    t.notOk(off.includes(code), `no \`${code}\``);
  }
  plot.set({ cells: cells({ 'scalar-field-contour-opacity': 0.5 }) });
  t.ok(drawShader(counts).includes('fn sf_adaptiveLines'), 'at 0.5, the lines are built');
  // A slider in each property, even one at 0: uniforms only.
  const sliders = [
    { id: 'a', value: 'a := 0', slider: { min: 0, max: 1 } },
    { id: 'w', value: 'w := 1', slider: { min: 0, max: 4 } },
  ];
  plot.set({
    cells: [
      ...cells({
        'scalar-field-color': 'none',
        'scalar-field-contour-opacity': 'a',
        'scalar-field-contour-width': 'w',
        'scalar-field-contour-color': 'oklch(0.6, 0.15, 360 * a)',
        'scalar-field-contour-halo-width': 'w',
        'scalar-field-opacity': 'a',
      }),
      ...sliders,
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'sliders: no problems');
  t.ok(drawShader(counts).includes('fn sf_adaptiveLines'), 'a slider at 0 still has its lines');
  const before = { s: counts.shaders.length, p: counts.pipelines + counts.computePipelines };
  for (let n = 0; n <= 10; n++) {
    plot.setValue('a', n / 10);
    plot.setValue('w', n / 4);
  }
  plot.setValue('a', 0);
  t.equal(counts.shaders.length, before.s, 'no shader module');
  t.equal(counts.pipelines + counts.computePipelines, before.p, 'no pipeline');
  t.end();
});

test('2271, 2272: the removed names are errors that name their replacements', t => {
  const counts = newCounts();
  const plot = stubPlot(counts) as Plot & Internals2;
  for (const [key, value, expected] of [
    ['scalar-field-fill', false, /`scalar-field-fill` is removed.*"scalar-field-color": "none"/],
    ['scalar-field-part', 're', /`scalar-field-part` is removed.*`re\(…\)`/],
    [
      'scalar-field-level-width',
      2,
      /`scalar-field-level-width` is now `scalar-field-contour-width`/,
    ],
    // Ticket 2272: in all three of its forms.
    ...([[0, 1], 'adaptive', 10] as const).map(
      v =>
        [
          'scalar-field-levels',
          v,
          /`scalar-field-levels` is removed: a list of levels is `scalar-field-contour-levels`.*`"scalar-field-adaptive": true`.*`scalar-field-contour-step`/,
        ] as const
    ),
    [
      'scalar-field-level-steps',
      4,
      /`scalar-field-level-steps` is now `scalar-field-octave-steps`/,
    ],
    [
      'scalar-field-level-spacing',
      120,
      /`scalar-field-level-spacing` is now `scalar-field-contour-spacing`/,
    ],
  ] as const) {
    plot.set({ cells: cells({ [key]: value }) });
    const errors = problems(plot).filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${key}: one error`);
    t.match(errors[0]?.message ?? '', expected, `${key}: ${errors[0]?.message}`);
    t.equal(errors[0]?.phase, 'schema', `${key}: a schema error`);
  }
  t.end();
});

// ---- ticket 2273 (D58 P9): a real field's shading ----

test('2273: the shading is off by default and builds no code; written, it is uniforms', t => {
  const counts = { ...newCounts(), fieldWrites: [] };
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({ cells: cells() });
  t.deepEqual(problems(plot), [], 'nothing written: no problems');
  const off = drawShader(counts);
  for (const code of ['sf_shade', 'cm_toOklab', 'SF_SHADING_UNIT']) {
    t.notOk(off.includes(code), `strength 0 by default: no \`${code}\``);
  }
  t.ok(off.includes('var rgb = fc.rgb * fc.a;'), 'the fill is drawn as before');
  let u = fieldBlock(counts);
  t.equal(u[SHADING_STRENGTH], 0, 'strength 0');
  t.equal(u[SHADING_EXPONENT], 4, 'exponent 4');
  for (const adaptive of [true, false]) {
    plot.set({
      cells: cells({
        'scalar-field-shading-strength': 1.5,
        'scalar-field-shading-exponent': 2,
        'scalar-field-adaptive': adaptive,
      }),
    });
    t.deepEqual(problems(plot), [], `adaptive ${adaptive}: no problems`);
    const on = drawShader(counts);
    t.ok(
      on.includes('sf_shade(fc.rgb, shade)') && on.includes('al_contrast(fract(-s)'),
      `adaptive ${adaptive}: the fill is shaded, by either lattice`
    );
    u = fieldBlock(counts);
    t.equal(u[SHADING_STRENGTH], 1.5, `adaptive ${adaptive}: the strength is a uniform`);
    t.equal(u[SHADING_EXPONENT], 2, `adaptive ${adaptive}: so is the exponent`);
  }
  // Without lines the shading still has its lattice.
  plot.set({
    cells: cells({ 'scalar-field-shading-strength': 1, 'scalar-field-contour-opacity': 0 }),
  });
  const bare = drawShader(counts);
  t.ok(bare.includes('sf_shade') && !bare.includes('fn sf_adaptiveLines'), 'shading with no lines');
  t.end();
});

test('2273: a slider in the shading builds nothing, at 0 too', t => {
  const counts = { ...newCounts(), fieldWrites: [] };
  const plot = stubPlot(counts) as Plot & Internals2;
  plot.set({
    cells: [
      ...cells({ 'scalar-field-shading-strength': 's', 'scalar-field-shading-exponent': 'p' }),
      { id: 's', value: 's := 0', slider: { min: 0, max: 3 } },
      { id: 'p', value: 'p := 4', slider: { min: 0.5, max: 8 } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.ok(drawShader(counts).includes('sf_shade'), 'a slider at 0 is still built');
  const before = { s: counts.shaders.length, p: counts.pipelines + counts.computePipelines };
  for (let n = 0; n <= 6; n++) {
    plot.setValue('s', n / 2);
    plot.setValue('p', 0.5 + n);
  }
  t.equal(fieldBlock(counts)[SHADING_STRENGTH], 3, 'the strength followed');
  t.equal(fieldBlock(counts)[SHADING_EXPONENT], 6.5, 'the exponent followed');
  plot.setValue('s', 0);
  t.equal(counts.shaders.length, before.s, 'no shader module');
  t.equal(counts.pipelines + counts.computePipelines, before.p, 'no pipeline');
  t.end();
});
