/**
 * Ticket 1314 (D40 C11): a complex field's fitted ranges. The color's
 * `normalize` and `centered` calls are measured by the range pass
 * (`range-fit.ts`), compiled from the field's own module with one
 * workgroup per fit, and the numbers are copied into the user uniform
 * struct on the GPU, in the encoder that holds the pass (or alone, by
 * `recopy`, after an upload). Counted here on the stub device of
 * gpu-stub.ts: compute pipelines, dispatches and buffer copies.
 */

import './renderers.js';
import test from 'tape';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import type { Plot } from '../src/declarative/plot.js';
import type { View } from '../src/render/view.js';
import type { CellStage } from '../src/declarative/layer.js';
import { MAX_RANGE_FITS, RangeFit, rangeFitWgsl } from '../src/render/webgpu/range-fit.js';
import { fitAdapters, fitCopies } from '../src/plot-types/field-opacity.js';
import {
  drawAll,
  newLog,
  settle,
  stubDevice,
  stubPlot,
  type GpuLog,
  type Internals,
} from './gpu-stub.js';
import { parseWgsl } from '../../core/src/compiler/wgsl-interpreter.js';
import { fitRange } from '@versiera/core/color';
import type { FitPlan } from '@versiera/core/analysis';

const g = globalThis as Record<string, unknown>;
g.GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

interface Copy {
  /** The command encoder it was recorded on. */
  encoder: number;
  from: number;
  to: number;
  size: number;
  /** The target buffer's label. */
  target: string;
}

interface Counts {
  /** Each `dispatchWorkgroups`: its encoder and workgroup count. */
  dispatches: { encoder: number; n: number }[];
  compute: number;
  copies: Copy[];
  frames: number;
  /** Writes to the user uniforms and submits with copies, in queue order. */
  queue: string[];
}

/** The stub device, recording range passes, compute pipelines and buffer copies. */
function countingDevice(log: GpuLog, counts: Counts): GPUDevice {
  const base = stubDevice(log, () => []) as unknown as Record<string, unknown>;
  const labels = new WeakMap<object, string>();
  const noop = new Proxy({}, { get: () => () => {} });
  let encoders = 0;
  const createEncoder = () => {
    const id = encoders++;
    let copies = 0;
    return new Proxy(
      {
        beginComputePass: () =>
          new Proxy(
            {
              dispatchWorkgroups: (n: number, rows = 1) =>
                void (rows === 1 && counts.dispatches.push({ encoder: id, n })),
            } as Record<string, unknown>,
            { get: (t, k) => (k in t ? t[k as string] : () => {}) }
          ),
        copyBufferToBuffer: (_src: object, from: number, dst: object, to: number, size: number) => {
          copies++;
          counts.copies.push({ encoder: id, from, to, size, target: labels.get(dst) ?? '' });
        },
        finish: () => ({ copies: () => copies }),
      } as Record<string, unknown>,
      { get: (t, k) => (k in t ? t[k as string] : () => noop) }
    );
  };
  const pipeline = new Proxy({}, { get: () => () => noop });
  const createBuffer = base.createBuffer as (d: { label?: string }) => object;
  const queue = base.queue as Record<string, (...a: unknown[]) => unknown>;
  const wrappedQueue = {
    ...queue,
    writeBuffer: (buffer: object, ...rest: unknown[]) => {
      if (labels.get(buffer) === 'domain-coloring-user-uniforms') counts.queue.push('write');
      return queue.writeBuffer(buffer, ...rest);
    },
    submit: (list: { copies?: () => number }[]) => {
      if (list.some(b => (b.copies?.() ?? 0) > 0)) counts.queue.push('copies');
    },
  };
  return new Proxy(base, {
    get: (t, key) =>
      key === 'createCommandEncoder'
        ? createEncoder
        : key === 'createComputePipeline'
          ? () => (counts.compute++, pipeline)
          : key === 'createBuffer'
            ? (d: { label?: string }) => {
                const b = createBuffer(d);
                labels.set(b, d.label ?? '');
                return b;
              }
            : key === 'queue'
              ? wrappedQueue
              : t[key as string],
  }) as unknown as GPUDevice;
}

interface Harness {
  plot: Plot & Internals;
  view: View;
  log: GpuLog;
  counts: Counts;
}

async function setUp(spec: PlotSpec): Promise<Harness> {
  const log = newLog();
  const counts: Counts = { dispatches: [], compute: 0, copies: [], frames: 0, queue: [] };
  const plot = stubPlot(log);
  const internal = plot as unknown as {
    services: { device: GPUDevice };
    scheduleRender: () => void;
    view: View;
  };
  internal.services.device = countingDevice(log, counts);
  internal.scheduleRender = () => void counts.frames++;
  plot.set(spec);
  await settle();
  drawAll(plot, log);
  return { plot, view: internal.view, log, counts };
}

const spec = (display: object = {}): PlotSpec =>
  ({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      { id: 'f', value: '(z - a) / (z + 1)', display },
      { id: 'a', value: 'a := 1', slider: { min: -1, max: 2 } },
    ] as Cell[],
  }) as PlotSpec;

interface Renderer {
  settleFit(): void;
  setUserUniforms(values: ArrayLike<number>, refit?: boolean): void;
  fitBusy: boolean;
}
const layerOf = (plot: Plot & Internals) =>
  plot.dataLayers.get('f') as unknown as { renderer: Renderer; source: CellStage };
const rendererOf = (plot: Plot & Internals): Renderer => layerOf(plot).renderer;
const stageOf = (plot: Plot & Internals): CellStage => layerOf(plot).source;

/** The byte offset of each fit slot of the field's struct, by end. */
function slotOffsets(stage: CellStage): Record<string, number> {
  const code = stage.code;
  const out: Record<string, number> = {};
  if (code?.kind !== 'wgsl') return out;
  for (const fit of stage.fits) {
    for (const [end, slot] of Object.entries(fit.slots)) {
      const field = code.uniformLayout.fields.find(f => f.slot === slot);
      if (field) out[`${fit.index}.${end}`] = field.offset;
    }
  }
  return out;
}

const TWO =
  "interpolateOklab(colormap(normalize(re(@value)), 'viridis'), colormap(normalize(im(@value)), 'magma'), 0.5)";

test('1314: two fits, one range pipeline, two workgroups, four copies in the encoder of the pass', async t => {
  const { plot, log, counts } = await setUp(spec({ 'complex-field-color': TWO }));
  const shader = log.shaders.find(s => s.includes('struct DCUniforms')) ?? '';
  t.equal(log.shaders.filter(s => s.includes('@compute')).length, 1, 'one module');
  t.ok(
    shader.includes(
      rangeFitWgsl({
        dataLo: 'u.dataLo',
        dataHi: 'u.dataHi',
        sample: 'dc_fitSample',
        out: 'fitOut',
        count: 2,
        finish: 'versiera_fit_finish',
      })
    ),
    'the module carries the range pass for two'
  );
  t.ok(
    shader.includes('var<storage, read_write> fitOut: array<vec4f>;'),
    'the output holds two fits: the size of the buffer, 16 bytes a fit (a larger array fails validation)'
  );
  t.ok(shader.includes('fn versiera_fit_value(j: u32'), 'the value adapter');
  t.ok(shader.includes('fn versiera_fit_finish(j: u32'), 'and the finish, from math');
  const sample = shader.slice(shader.indexOf('fn dc_fitSample('));
  const body = sample.slice(0, sample.indexOf('\n}\n'));
  for (const call of ['versiera_opacity(', 'versiera_fill_color(', 'dc_touchContours(']) {
    t.ok(body.includes(call), `dc_fitSample calls ${call.slice(0, -1)}`);
  }
  t.equal(counts.compute, 1, 'one range pipeline');
  t.ok(counts.dispatches.length > 0, 'the first view is fitted at once');
  t.ok(
    counts.dispatches.every(d => d.n === 2),
    'every pass dispatches two workgroups'
  );
  const last = counts.dispatches.at(-1)!;
  const copies = counts.copies.filter(c => c.encoder === last.encoder);
  const at = slotOffsets(stageOf(plot));
  const fits = stageOf(plot).fits;
  t.deepEqual(
    copies.map(c => [c.from, c.to, c.size, c.target]),
    [
      [0, at[`${fits[0].index}.lo`], 4, 'domain-coloring-user-uniforms'],
      [4, at[`${fits[0].index}.hi`], 4, 'domain-coloring-user-uniforms'],
      [16, at[`${fits[1].index}.lo`], 4, 'domain-coloring-user-uniforms'],
      [20, at[`${fits[1].index}.hi`], 4, 'domain-coloring-user-uniforms'],
    ],
    'four copies into the user uniforms, at the four slots, in the encoder of the pass'
  );
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.end();
});

test('1314: a slider refits with its frame, and its upload is followed by the copies, never drawn alone', async t => {
  const { plot, log, counts } = await setUp(spec({ 'complex-field-color': TWO }));
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const start = counts.dispatches.length;
  for (let n = 1; n <= 10; n++) {
    plot.setValue('a', -1 + (3 * n) / 10);
    drawAll(plot, log);
  }
  t.equal(counts.dispatches.length, start + 10, 'every slider step refits with its frame');
  const queue = counts.queue.join(' ');
  t.ok(/write copies$/.test(queue), 'the last upload is followed by the pass and its copies');
  t.notOk(/write write/.test(queue.slice(queue.indexOf('copies'))), 'no upload stands alone');
  t.equal(log.shaders.length, shaders, 'no shader module');
  t.equal(log.pipelines, pipelines, 'no render pipeline');
  t.equal(counts.compute, 1, 'and no second compute pipeline');
  t.end();
});

test('1314: centered with a slider center: one copy, into m; a move refits and builds nothing', async t => {
  const { plot, log, counts } = await setUp({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      {
        id: 'f',
        value: '(z - a) / (z + 1)',
        display: { 'complex-field-color': "colormap(centered(re(@value), c), 'coolwarm')" },
      },
      { id: 'a', value: 'a := 1', slider: { min: -1, max: 2 } },
      { id: 'c', value: 'c := 0.5', slider: { min: -2, max: 2 } },
    ] as Cell[],
  } as PlotSpec);
  const stage = stageOf(plot);
  t.equal(stage.fits.length, 1, 'one fit');
  const last = counts.dispatches.at(-1)!;
  t.equal(last.n, 1, 'one workgroup');
  const copies = counts.copies.filter(c => c.encoder === last.encoder);
  const at = slotOffsets(stage);
  t.deepEqual(
    copies.map(c => [c.from, c.to]),
    [[0, at[`${stage.fits[0].index}.m`]]],
    'one copy, x into the m slot'
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const compute = counts.compute;
  const before = counts.dispatches.length;
  plot.setValue('c', 1.5);
  drawAll(plot, log);
  t.equal(counts.dispatches.length, before + 1, 'setValue for c refits with its frame');
  t.equal(log.shaders.length, shaders, '0 modules');
  t.equal(log.pipelines + counts.compute, pipelines + compute, '0 pipelines');
  t.end();
});

test('1314: no fitted end, no range pipeline', async t => {
  for (const [display, why] of [
    [{}, 'the default fill'],
    [{ 'complex-field-color': 'none' }, 'no fill'],
    [
      { 'complex-field-color': "colormap(normalize(re(@value), -1, 1), 'viridis')" },
      'both ends written',
    ],
    [
      { 'complex-field-color': "colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')" },
      'a color with no fit',
    ],
  ] as const) {
    const { plot, view, log, counts } = await setUp(spec(display));
    plot.setValue('a', 0);
    view.pan(5, 0);
    drawAll(plot, log);
    t.equal(counts.dispatches.length, 0, `${why}: no range pass`);
    t.equal(counts.compute, 0, `${why}: no compute pipeline`);
    t.notOk(
      log.shaders.some(s => s.includes('rangeMain')),
      `${why}: no range pass in the module`
    );
    t.notOk(rendererOf(plot).fitBusy, `${why}: never busy for it`);
  }
  t.end();
});

test('1314: an upload that follows the view only issues the copies and no pass', async t => {
  const { plot, counts } = await setUp(spec({ 'complex-field-color': TWO }));
  const passes = counts.dispatches.length;
  const copies = counts.copies.length;
  rendererOf(plot).setUserUniforms(new Float32Array(16), false);
  t.equal(counts.dispatches.length, passes, 'no pass');
  const added = counts.copies.slice(copies);
  t.equal(added.length, 4, 'the four copies');
  t.ok(
    added.every(c => !counts.dispatches.some(d => d.encoder === c.encoder)),
    'on an encoder of their own'
  );
  t.equal(counts.queue.at(-1), 'copies', 'after the upload');
  t.end();
});

test('1314: a pan holds the fitted ranges and refits after the settle time (ticket 0433)', async t => {
  const { plot, view, log, counts } = await setUp(spec({ 'complex-field-color': TWO }));
  const start = counts.dispatches.length;
  for (let k = 0; k < 20; k++) {
    view.pan(4, 2);
    drawAll(plot, log);
  }
  t.equal(counts.dispatches.length, start, 'a pan holds the ranges');
  t.ok(rendererOf(plot).fitBusy, 'the layer is busy while they are held');
  const frames = counts.frames;
  rendererOf(plot).settleFit();
  t.ok(counts.frames > frames, 'the settled view asks for a frame');
  drawAll(plot, log);
  t.equal(counts.dispatches.length, start + 1, 'which refits once');
  t.notOk(rendererOf(plot).fitBusy, 'and then is idle');
  t.end();
});

test('1314: a hidden pixel does not shape the fit', async t => {
  const { plot, log } = await setUp(
    spec({
      'complex-field-color': "colormap(normalize(re(@value)), 'viridis')",
      'complex-field-opacity': 'max(0, sign(re(z)))',
    })
  );
  const shader = log.shaders.find(s => s.includes('fn dc_fitSample(')) ?? '';
  const sample = shader.slice(shader.indexOf('fn dc_fitSample('));
  const body = sample.slice(0, sample.indexOf('\n}\n'));
  t.ok(
    /let shown = versiera_opacity\(p, w\) > 0\.0 && !dc_isMarker/.test(body),
    'the sample is shown only where the opacity is above 0 (the fill has no opacity of its own since ticket 2274)'
  );
  t.ok(shader.includes('fn versiera_field_complex_field_opacity('), 'the opacity is per pixel');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.end();
});

test('1314, 2071: the old part fill reports what to write', async t => {
  const { plot } = await setUp(spec({ coloring: 're' }));
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.severity !== 'info')
      .map(d => [d.severity, d.message, d.path]),
    [
      [
        'error',
        '`coloring` is removed: to fill by the real part write `"complex-field-color": "colormap(normalize(re(@value)), \'viridis\')"`, `"complex-field-shading-strength": 0`, `"complex-field-zero-fade-strength": 0` and `"complex-field-pole-fade-strength": 0`',
        ['cells', 0, 'display', 'coloring'],
      ],
    ],
    'coloring: "re"'
  );
  const im = await setUp(spec({ coloring: 'im' }));
  t.match(
    im.plot.diagnostics()[0]?.message ?? '',
    /to fill by the imaginary part write `"complex-field-color": "colormap\(normalize\(im\(@value\)\), 'viridis'\)"`, `"complex-field-shading-strength": 0`, `"complex-field-zero-fade-strength": 0` and `"complex-field-pole-fade-strength": 0`$/,
    'coloring: "im"'
  );
  // Ticket 2070: no drawing declares `colormap`, `min` or `max`; each is
  // a schema error that spells out the color (by the display alone, so
  // a scalar field's), not the complex field's own hint.
  for (const key of ['colormap', 'min', 'max']) {
    const value = key === 'colormap' ? 'magma' : 1;
    const { plot: p } = await setUp(spec({ [key]: value }));
    const d = p.diagnostics().find(x => x.path?.[3] === key);
    t.equal(d?.severity, 'error', `${key}: an error`);
    t.match(
      d?.message ?? '',
      new RegExp(
        `^\`${key}\` is now part of the color: on a scalar field write \`"scalar-field-color": "colormap\\(`
      ),
      `${key}: spells out the color`
    );
  }
  t.end();
});

test('1314: fits 0 and 2 are j 0 and 1, their attributes fit_0 and fit_2', t => {
  // Fit 1 ended in an error in another property (ticket 1982), so the
  // drawing's list skips it.
  const fit = (index: number, kind: 'normalize' | 'centered'): FitPlan => ({
    index,
    kind,
    argument: { kind: 'sample', attribute: `fit_${index}` },
    ...(kind === 'normalize' ? { lo: 'auto' as const, hi: 'auto' as const } : {}),
    slots:
      kind === 'normalize'
        ? { lo: `u_fit_${index}_lo`, hi: `u_fit_${index}_hi` }
        : { m: `u_fit_${index}_m` },
    text: 'v',
  });
  const fits = [fit(2, 'centered'), fit(0, 'normalize')];
  const code = {
    kind: 'wgsl' as const,
    stage: 's1',
    module: '',
    entry: '',
    attributes: [
      { property: 'fit_0', entry: 'fn versiera_field_fit_0(p: vec2<f32>) -> f32' },
      {
        property: 'fit_2',
        entry: 'fn versiera_field_fit_2(p: vec2<f32>) -> f32',
        valueEntry: 'fn versiera_field_fit_2_at(p: vec2<f32>, versiera_value_in: vec2<f32>) -> f32',
      },
    ],
    uniformLayout: {
      group: 1,
      binding: 0,
      size: 16,
      fields: [
        { slot: 'u_fit_0_hi', name: 'u_fit_0_hi', type: 'f32' as const, offset: 0 },
        { slot: 'u_fit_0_lo', name: 'u_fit_0_lo', type: 'f32' as const, offset: 4 },
        { slot: 'u_fit_2_m', name: 'u_fit_2_m', type: 'f32' as const, offset: 8 },
      ],
    },
    textures: [],
  };
  const text = fitAdapters(code, fits, 'vec2<f32>');
  t.ok(text.includes('if (j == 0u) { return versiera_field_fit_0(p); }'), 'j 0 reads fit_0');
  t.ok(
    text.includes('if (j == 1u) { return versiera_field_fit_2_at(p, w); }'),
    'j 1 reads fit_2, with w'
  );
  t.notOk(text.includes('j == 2u'), 'and there is no j 2');
  const wgsl = parseWgsl(text.slice(text.indexOf('fn versiera_fit_finish')));
  t.deepEqual(
    wgsl.call('versiera_fit_finish', [0, -1, 3, 9]),
    { x: -1, y: 3 },
    'finish j 0 is the normalize'
  );
  t.deepEqual(
    wgsl.call('versiera_fit_finish', [1, -1, 3, 9]),
    { x: fitRange({ kind: 'centered' }, -1, 3, 9).m, y: 3 },
    'finish j 1 is the centered'
  );
  t.deepEqual(
    fitCopies(code, fits),
    [
      [0, 4],
      [4, 0],
      [16, 8],
    ],
    'the copies: j 0 lo and hi, j 1 m'
  );
  t.equal(fitAdapters(code, [], 'vec2<f32>'), '', 'no fit: no adapters');
  t.end();
});

/** A device that records what `RangeFit` encodes, without a plot. */
function recordingDevice() {
  const record = {
    dispatches: [] as number[],
    copies: [] as [number, number, number][],
    submits: 0,
  };
  const noop = () => {};
  let encoder = 0;
  const device = {
    createBuffer: () => ({ destroy: noop }),
    createCommandEncoder: () => {
      const id = ++encoder;
      return {
        beginComputePass: () => ({
          dispatchWorkgroups: (n: number, rows = 1) =>
            void (rows === 1 && record.dispatches.push(n)),
          end: noop,
        }),
        copyBufferToBuffer: (_s: unknown, from: number, _d: unknown, to: number) =>
          void record.copies.push([id, from, to]),
        finish: () => ({}),
      };
    },
    queue: { submit: () => void record.submits++ },
  };
  return { device: device as unknown as GPUDevice, record };
}

test('1314: RangeFit for N values: N workgroups, the copies after the pass and by recopy()', t => {
  const { device, record } = recordingDevice();
  const target = {} as GPUBuffer;
  const fit = new RangeFit({
    device,
    label: 'test',
    encode: () => true,
    count: 3,
    copies: () => ({
      target,
      pairs: [
        [0, 8],
        [36, 12],
      ],
    }),
  });
  fit.recopy();
  t.deepEqual(record.copies, [], 'recopy before any fit: nothing');
  fit.refit();
  t.deepEqual(record.dispatches, [], 'refit: no pass before a frame (ticket 2726)');
  fit.view([0, 0, 1, 1]);
  t.deepEqual(record.dispatches, [3], 'the frame: one dispatch of three workgroups');
  t.deepEqual(
    record.copies,
    [
      [1, 0, 8],
      [1, 36, 12],
    ],
    'the copies, on the encoder of the pass'
  );
  fit.recopy();
  t.deepEqual(
    record.copies.slice(2),
    [
      [2, 0, 8],
      [2, 36, 12],
    ],
    'recopy: the copies alone, on an encoder of their own'
  );
  t.deepEqual(record.dispatches, [3], 'and no pass');
  t.equal(record.submits, 2, 'two submissions');
  const one = new RangeFit({ device, label: 'one', encode: () => true, count: 9 });
  one.refit();
  one.view([0, 0, 1, 1]);
  t.equal(record.dispatches.at(-1), MAX_RANGE_FITS, 'at most MAX_RANGE_FITS workgroups');
  fit.destroy();
  one.destroy();
  t.end();
});

test('1314, 2588: rangeFitWgsl: one value, and several finished', t => {
  const one = rangeFitWgsl({
    dataLo: 'F.dataLo',
    dataHi: 'F.dataHi',
    sample: 'sf_sample',
    out: 'rangeOut',
  });
  t.ok(one.includes('let v = sf_sample(p);'), 'one value: the sample of p');
  t.ok(one.includes('rangeOut[j + 1u] = vec4f(lo, hi, f32(n), percentile);'), 'as measured');
  t.ok(one.includes('rangeOut[j] = rangeOut[j + 1u];'), 'and the same for the draw');
  t.ok(one.includes('rangeOut[2u + (j * RF_TILES'), "the scan's tiles after both");
  const many = rangeFitWgsl({
    dataLo: 'u.dataLo',
    dataHi: 'u.dataHi',
    sample: 'dc_fitSample',
    out: 'fitOut',
    count: 2,
    finish: 'fin',
  });
  t.ok(many.includes('rf_fit(li, wg.x)'), 'the workgroup is the fit');
  t.ok(many.includes('let v = dc_fitSample(j, p);'), 'the sample of fit j');
  t.ok(many.includes('vec4f(fin(j, 0.0, 1.0, 0u), fitOut[j + 2u].zw)'), 'no sample: of none');
  t.ok(many.includes('vec4f(fin(j, lo, hi, n), fitOut[j + 2u].zw)'), 'the range, finished');
  t.end();
});
