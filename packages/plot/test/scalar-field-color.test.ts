/**
 * Ticket 1316 (D40 C6, C7, C11): a real scalar field's `color`. A CSS
 * color, or an expression that is one color, fills it flat; a color
 * expression computed per pixel fills it through `versiera_fill_color`.
 * The contour levels and the legend follow the range of the color's one
 * fitted call of `value` (a bar color), else the value's own range,
 * measured by one more workgroup of the range pass. A field with no
 * `color` draws its default (ticket 2062); ticket 2070 removed the
 * renderer's own map, and an undefined pixel is not drawn.
 *
 * GPU-free: the stub device of gpu-stub.ts, counting compute pipelines,
 * dispatches and buffer copies as complex-field-auto-range.test.ts does.
 */

import './renderers.js';
import test from 'tape';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import type { Plot } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { CellStage } from '../src/declarative/layer.js';
import { FIELD_UNIFORMS } from '../src/render/webgpu/scalar-field.js';
import { ScalarFieldLayer, fieldModule } from '../src/plot-types/scalar-field.js';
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

/** Float offsets into the uniforms. */
const { fill: FILL, barEnds: BAR_ENDS, fillColor: FILL_COLOR } = FIELD_UNIFORMS.at;

const g = globalThis as Record<string, unknown>;
g.GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

const FILL_CODE = { flat: 1, expression: 2 };

interface Copy {
  encoder: number;
  from: number;
  to: number;
  target: string;
}

interface Counts {
  dispatches: { encoder: number; n: number }[];
  compute: number;
  copies: Copy[];
}

/** The stub device, recording range passes, compute pipelines and buffer copies. */
function countingDevice(log: GpuLog, counts: Counts): GPUDevice {
  const base = stubDevice(log, () => []) as unknown as Record<string, unknown>;
  const labels = new WeakMap<object, string>();
  const noop = new Proxy({}, { get: () => () => {} });
  let encoders = 0;
  const createEncoder = () => {
    const id = encoders++;
    return new Proxy(
      {
        beginComputePass: () =>
          new Proxy(
            {
              // The fit's; the scan before it has rows (ticket 2588).
              dispatchWorkgroups: (n: number, rows = 1) =>
                void (rows === 1 && counts.dispatches.push({ encoder: id, n })),
            } as Record<string, unknown>,
            { get: (t, k) => (k in t ? t[k as string] : () => {}) }
          ),
        copyBufferToBuffer: (_src: object, from: number, dst: object, to: number) => {
          counts.copies.push({ encoder: id, from, to, target: labels.get(dst) ?? '' });
        },
        finish: () => ({}),
      } as Record<string, unknown>,
      { get: (t, k) => (k in t ? t[k as string] : () => noop) }
    );
  };
  const pipeline = new Proxy({}, { get: () => () => noop });
  const createBuffer = base.createBuffer as (d: { label?: string }) => object;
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
            : t[key as string],
  }) as unknown as GPUDevice;
}

interface Harness {
  plot: Plot & Internals;
  log: GpuLog;
  counts: Counts;
}

async function setUp(cells: unknown[], display?: object): Promise<Harness> {
  const log = newLog();
  const counts: Counts = { dispatches: [], compute: 0, copies: [] };
  const plot = stubPlot(log);
  const internal = plot as unknown as { services: { device: GPUDevice } };
  internal.services.device = countingDevice(log, counts);
  plot.set({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    ...(display ? { display } : {}),
    cells: cells as Cell[],
  } as PlotSpec);
  await settle();
  drawAll(plot, log);
  return { plot, log, counts };
}

const FIELD = 'sin(x) * cos(y)';
const cell = (display?: object, value = FIELD) => ({
  id: 'f',
  value,
  ...(display ? { display } : {}),
});
const slider = (name: string, value: number, min = 0, max = 1) => ({
  id: name,
  value: `${name} := ${value}`,
  slider: { min, max },
});

const uniforms = (log: GpuLog): number[] =>
  log.writes.filter(([l]) => l === 'scalar-field-uniforms').at(-1)?.[1] ?? [];
const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');
const layerOf = (plot: Plot & Internals) =>
  plot.dataLayers.get('f') as unknown as { source: CellStage; wantsLegend(): boolean };
const renderShader = (log: GpuLog): string =>
  log.shaders.filter(s => s.includes('fn fragmentMain')).at(-1) ?? '';
const levelsRange = (shader: string): string => {
  const at = shader.indexOf('fn versiera_levels_range');
  return shader.slice(at, shader.indexOf('\n}\n', at) + 3);
};
const round = (xs: readonly number[]) => xs.map(x => Math.round(x * 1e4) / 1e4);

const REVERSED = "colormap(1 - normalize(@value, -1, 1), 'magma')";
const FITTED = 'colormap(normalize(@value))';
const FADE =
  "interpolateOklab(colormap(normalize(@value), 'magma'), color('white'), 1 - exp(-(x^2 + y^2) / 8))";

test('1316: written ends — fill expression, no range pipeline, levels over the written range, a legend', async t => {
  const { plot, log, counts } = await setUp([cell({ 'scalar-field-color': REVERSED })]);
  t.deepEqual(problems(plot), [], 'no problem');
  const u = uniforms(log);
  t.equal(u.length, FIELD_UNIFORMS.floats, 'the struct with the fill');
  t.equal(u[FILL], FILL_CODE.expression, 'fill mode expression');
  t.equal(counts.compute, 0, 'no range pipeline is built');
  t.equal(counts.dispatches.length, 0, 'and nothing dispatched');
  t.equal(
    levelsRange(renderShader(log)),
    'fn versiera_levels_range() -> vec2f {\n  return vec2f(F.barEnds.x, F.barEnds.y);\n}\n',
    'versiera_levels_range reads the written ends'
  );
  t.deepEqual(u.slice(BAR_ENDS, BAR_ENDS + 2), [-1, 1], 'which are −1 and 1');
  t.ok(layerOf(plot).wantsLegend(), 'the legend is shown');
  t.ok(
    log.shaders.some(s => s.includes('fn versiera_fill_color(p: vec2<f32>, w: f32)')),
    'the adapter'
  );
  t.end();
});

test('1316: a fitted bar color — 2 workgroups, the copies to lo and hi, the legend', async t => {
  const { plot, log, counts } = await setUp([cell({ 'scalar-field-color': FITTED })]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.equal(uniforms(log)[FILL], FILL_CODE.expression, 'fill mode expression');
  t.equal(counts.compute, 1, 'one range pipeline');
  t.ok(counts.dispatches.length > 0, 'the range pass runs');
  t.ok(
    counts.dispatches.every(d => d.n === 2),
    'with 2 workgroups: the fit, and the value itself'
  );
  const stage = layerOf(plot).source;
  const code = stage.code;
  const offset = (slot: string | undefined) =>
    code?.kind === 'wgsl' ? code.uniformLayout.fields.find(f => f.slot === slot)?.offset : -1;
  const [fit] = stage.fits;
  const last = counts.dispatches.at(-1)!;
  t.deepEqual(
    counts.copies.filter(c => c.encoder === last.encoder).map(c => [c.from, c.to, c.target]),
    [
      [0, offset(fit.slots.lo), 'scalar-field-user-uniforms'],
      [4, offset(fit.slots.hi), 'scalar-field-user-uniforms'],
    ],
    'two copies, to the lo and hi slots, in the encoder of the pass'
  );
  const lo =
    code?.kind === 'wgsl' ? code.uniformLayout.fields.find(f => f.slot === fit.slots.lo)?.name : '';
  const hi =
    code?.kind === 'wgsl' ? code.uniformLayout.fields.find(f => f.slot === fit.slots.hi)?.name : '';
  t.ok(
    levelsRange(renderShader(log)).includes(`return vec2f(U.${lo}, U.${hi});`),
    'versiera_levels_range reads the fitted slots'
  );
  t.ok(layerOf(plot).wantsLegend(), 'the legend is shown');
  t.end();
});

test('1316: a color that also reads x and y — 2 workgroups, levels from entry 1, no legend', async t => {
  const { plot, log, counts } = await setUp([cell({ 'scalar-field-color': FADE })]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.ok(counts.dispatches.length > 0 && counts.dispatches.every(d => d.n === 2), '2 workgroups');
  t.equal(
    levelsRange(renderShader(log)),
    'fn versiera_levels_range() -> vec2f {\n  return sf_valueRange();\n}\n',
    "the levels' range is the value's (ticket 2070: the renderer's default)"
  );
  t.ok(
    renderShader(log).includes('let e = rangeIn[1].xy;'),
    'which is entry 1 of the range buffer'
  );
  t.ok(
    renderShader(log).includes('var<storage, read> rangeIn: array<vec4f, 2>;'),
    'sized by count'
  );
  t.ok(
    log.shaders.some(s => s.includes('var<storage, read_write> rangeOut: array<vec4f>;')),
    'the pass writes an array of 2'
  );
  t.notOk(layerOf(plot).wantsLegend(), 'no legend');
  t.end();
});

test('1316: a color with no fit and no bar — 1 workgroup, the value itself', async t => {
  const { plot, log, counts } = await setUp([
    cell({ 'scalar-field-color': "colormap(x / 6 + 0.5, 'viridis')" }),
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.ok(counts.dispatches.length > 0 && counts.dispatches.every(d => d.n === 1), '1 workgroup');
  t.ok(renderShader(log).includes('let e = rangeIn[0].xy;'), "the value's range: entry 0");
  t.notOk(layerOf(plot).wantsLegend(), 'no legend');
  t.end();
});

test('1316: a CSS color on a contour is flat; a uniform color moves with no build', async t => {
  const { plot, log } = await setUp([
    cell({ 'scalar-field-color': 'tomato', type: 'scalar-field' }),
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  let u = uniforms(log);
  t.equal(u[FILL], FILL_CODE.flat, 'fill mode flat');
  t.deepEqual(
    round(u.slice(FILL_COLOR, FILL_COLOR + 4)),
    round([1, 99 / 255, 71 / 255, 1]),
    'fillColor is tomato'
  );
  t.notOk(layerOf(plot).wantsLegend(), 'one color: no legend');

  const h = await setUp([
    slider('a', 0.2),
    cell({ 'scalar-field-color': 'oklch(0.7, 0.15, 360 * a)', type: 'scalar-field' }),
  ]);
  t.deepEqual(problems(h.plot), [], 'the expression: no problem');
  u = uniforms(h.log);
  t.equal(u[FILL], FILL_CODE.flat, 'one color: flat');
  const before = u.slice(FILL_COLOR, FILL_COLOR + 4);
  const shaders = h.log.shaders.length;
  const pipelines = h.log.pipelines;
  const compute = h.counts.compute;
  h.plot.setValue('a', 0.7);
  await settle();
  drawAll(h.plot, h.log);
  const after = uniforms(h.log).slice(FILL_COLOR, FILL_COLOR + 4);
  t.notDeepEqual(round(after), round(before), 'a move of a changes fillColor');
  t.equal(h.log.shaders.length - shaders, 0, '0 modules');
  t.equal(h.log.pipelines - pipelines + (h.counts.compute - compute), 0, '0 pipelines');
  t.end();
});

/**
 * `sf_fillColor` of the draw's shader, run by math's WGSL interpreter
 * with the fill's adapter as given: `F.` read as the interpreter's
 * uniforms.
 */
function fillColorOf(shader: string, colorFn: string) {
  const fn = shader.slice(shader.indexOf('fn sf_fillColor'));
  const body = fn.slice(0, fn.indexOf('\n}\n') + 3).replace(/\bF\./g, 'U.');
  const source = `${colorFn}\n${body}`;
  return parseWgsl(source, { faithful: true });
}

/** The draw's test that leaves a pixel out where its fill is undefined (ticket 2070). */
const LEFT_OUT = 'let fc = sf_fillColor(pos, v);\n  if (!(fc.a >= 0.0)) { return vec4f(0.0); }';

test("1316: the color's alpha multiplies the opacity; 2070: an undefined pixel is not drawn", async t => {
  const half = await setUp([
    cell({ 'scalar-field-color': "withAlpha(colormap(normalize(@value), 'viridis'), 0.5)" }),
  ]);
  t.deepEqual(problems(half.plot), [], 'withAlpha: no problem');
  const shader = renderShader(half.log);
  t.ok(
    shader.includes('var rgb = fc.rgb * fc.a;\n  var a = fc.a;') &&
      shader.includes('return vec4f(rgb / a, a * opacity);'),
    "the pixel's opacity is multiplied by the color's alpha (D58 P9: the fill's, under the contours)"
  );
  const U = { fill: 2, fillColor: { x: 0, y: 0, z: 0, w: 1 } };
  const alpha = fillColorOf(
    shader,
    'fn versiera_fill_color(p: vec2<f32>, w: f32) -> vec4<f32> { return vec4<f32>(0.2, 0.4, 0.6, 0.5); }'
  );
  t.deepEqual(
    alpha.call('sf_fillColor', [{ x: 0, y: 0 }, 0.3], U),
    { x: 0.2, y: 0.4, z: 0.6, w: 0.5 },
    'the expression with its alpha 0.5'
  );

  const root = await setUp([cell({ 'scalar-field-color': "colormap(sqrt(@value), 'viridis')" })]);
  t.deepEqual(problems(root.plot), [], 'sqrt(value): no problem');
  const undefinedColor = fillColorOf(
    renderShader(root.log),
    'fn versiera_fill_color(p: vec2<f32>, w: f32) -> vec4<f32> { return vec4<f32>(0.0, 0.0, 0.0, -1.0); }'
  );
  t.equal(
    undefinedColor.call('sf_fillColor', [{ x: 0, y: 0 }, -0.5], U).w,
    -1,
    'alpha below 0: the fill is the undefined color itself, nothing in its place'
  );
  t.deepEqual(
    undefinedColor.call('sf_fillColor', [{ x: 0, y: 0 }, -0.5], {
      ...U,
      fillColor: { x: 1, y: 0, z: 0, w: 1 },
    }).w,
    -1,
    "and with a flat color in the struct (the plot's) the same: it is not read"
  );
  t.ok(
    renderShader(root.log).includes(LEFT_OUT),
    'the draw leaves that pixel out, fill and level lines, as a value that is not real'
  );
  t.notOk(renderShader(root.log).includes('fillFallback'), 'the struct has no fallback');
  t.end();
});

test('1316: a slider in a bar color moves with no build and nothing else written', async t => {
  const { plot, log, counts } = await setUp([
    slider('a', 0.3),
    cell({
      'scalar-field-color':
        "interpolateOklab(colormap(centered(@value), 'magma'), color('white'), a)",
    }),
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.ok(layerOf(plot).wantsLegend(), 'a bar color: a legend');
  t.ok(
    levelsRange(renderShader(log)).includes('return vec2f(F.barEnds.x - m, F.barEnds.x + m);'),
    "centered's range about its center"
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const compute = counts.compute;
  const fieldWrites = log.writes.filter(([l]) => l === 'scalar-field-uniforms').length;
  for (let k = 1; k <= 10; k++) plot.setValue('a', k / 10);
  await settle();
  t.equal(log.shaders.length - shaders, 0, '0 modules');
  t.equal(log.pipelines - pipelines + (counts.compute - compute), 0, '0 pipelines');
  t.equal(
    log.writes.filter(([l]) => l === 'scalar-field-uniforms').length,
    fieldWrites,
    "the field's own struct is not written: the bar is drawn by the same function"
  );
  t.end();
});

test('2070: a contour of one color — the one-value pass, its levels over the value in view, no legend', async t => {
  // Turned from 1316's `colormap` test: the one-value pass and the
  // renderer's default levels stay, for a field of one color.
  const { plot, log, counts } = await setUp([
    cell({ 'scalar-field-color': 'tomato', type: 'scalar-field' }),
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  const internal = plot as unknown as { compiled: { plan: { display: Record<string, unknown> } } };
  t.equal(internal.compiled.plan.display.f, undefined, 'it plans no color');
  t.equal(uniforms(log)[FILL], FILL_CODE.flat, 'fill mode flat');
  t.ok(counts.dispatches.length > 0 && counts.dispatches.every(d => d.n === 1), 'one workgroup');
  t.ok(
    log.shaders.some(s => s.includes('var<storage, read_write> rangeOut: array<vec4f>;')),
    'the one-value form'
  );
  t.equal(
    levelsRange(renderShader(log)),
    'fn versiera_levels_range() -> vec2f {\n  return sf_valueRange();\n}\n',
    "the levels' range is the value's in view"
  );
  t.ok(
    renderShader(log).includes(
      'let e = rangeIn.xy;\n  return select(e, e + vec2f(-0.5, 0.5), e.x == e.y);'
    ),
    'the fit, a flat one widened by ½ each way'
  );
  t.notOk(layerOf(plot).wantsLegend(), 'no legend');
  const built = fieldModule(layerOf(plot).source);
  t.equal(built.rangePass, 'value', 'built with the one-value pass');
  t.equal(built.levelsRange, undefined, 'and the default levels');
  t.end();
});

test('2070: a heatmap that writes `colormap` reports one error with the new text and draws its default', async t => {
  const { plot, log } = await setUp([cell({ colormap: 'magma' })]);
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.deepEqual(
    errors.map(d => [d.cellId, d.path?.join('.'), d.message]),
    [
      [
        'f',
        'cells.0.display.colormap',
        '`colormap` is now part of the color: on a scalar field write `"scalar-field-color": "colormap(normalize(@value), \'magma\')"` and remove `colormap`',
      ],
    ],
    'one error, at the property, with the color to write'
  );
  t.equal(uniforms(log)[FILL], FILL_CODE.expression, 'the default fills it');
  t.ok(layerOf(plot).wantsLegend(), "with the default's legend");
  t.end();
});

test('2062: a heatmap with no color property draws its default through the color function, with its bar', async t => {
  const { plot, log, counts } = await setUp([cell()]);
  t.deepEqual(problems(plot), [], 'no problem');
  const internal = plot as unknown as {
    compiled: { plan: { display: Record<string, Record<string, { default?: true }>> } };
    programInput: { cells: { id: string; colorDefaults?: object }[] };
  };
  t.equal(
    internal.compiled.plan.display.f?.['scalar-field-color']?.default,
    true,
    'the plan carries the default'
  );
  t.deepEqual(
    internal.programInput.cells.find(c => c.id === 'f')?.colorDefaults,
    {
      'scalar-field': { 'scalar-field-color': FITTED },
      'complex-field': {
        'complex-field-color': 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)',
      },
    },
    'the defaults sent to math'
  );
  t.equal(uniforms(log)[FILL], FILL_CODE.expression, 'fill mode expression');
  t.ok(
    counts.dispatches.length > 0 && counts.dispatches.every(d => d.n === 2),
    '2 workgroups: the fit, and the value itself'
  );
  t.ok(layerOf(plot).wantsLegend(), 'the legend');
  t.ok(fieldModule(layerOf(plot).source).bar !== undefined, "the bar is the fit's");
  t.notOk(
    JSON.stringify(plot.snapshot()).includes('scalar-field-color'),
    'snapshot() gains no color'
  );
  t.end();
});

test("1316: a plot-level color fills a heatmap flat; 2070: not an expression's undefined pixels", async t => {
  const flat = await setUp([cell()], { 'scalar-field-color': 'teal' });
  t.equal(uniforms(flat.log)[FILL], FILL_CODE.flat, 'a plot-level CSS color: flat');
  const expr = await setUp([cell({ 'scalar-field-color': "colormap(sqrt(@value), 'viridis')" })], {
    'scalar-field-color': 'teal',
  });
  t.equal(uniforms(expr.log)[FILL], FILL_CODE.expression, 'the cell expression fills');
  t.ok(
    renderShader(expr.log).includes(LEFT_OUT),
    "where it is undefined the pixel is not drawn, the plot's color notwithstanding (D40 C7)"
  );
  t.end();
});

test('1316: color-expression-drawing is gone from a heatmap, and from a point set (2064)', async t => {
  const color = "colormap(x, 'viridis')";
  const heatmap = await setUp([cell({ 'scalar-field-color': color })]);
  t.deepEqual(
    heatmap.plot.diagnostics().filter(d => d.code === 'not-supported'),
    [],
    'a heatmap: no limit'
  );
  // Ticket 1315 draws a curve's; ticket 2064 a set's.
  const set = await setUp([
    {
      id: 'c',
      value: '{ (k, 0) : k in 0..3 }',
      display: { 'point-color': "colormap(k / 3, 'viridis')" },
    },
  ]);
  t.deepEqual(
    set.plot.diagnostics().filter(d => d.cellId === 'c' && d.code === 'not-supported'),
    [],
    'a point set: no not-supported diagnostic'
  );
  t.end();
});

test('2079: a heatmap whose color is in error draws its default, and keeps the error', async t => {
  const { plot, log } = await setUp([cell({ 'scalar-field-color': "colormap(q, 'viridis')" })]);
  const errors = problems(plot).filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.deepEqual(errors[0]?.path, ['cells', 0, 'display', 'scalar-field-color'], 'at the color');
  t.ok(/\bq\b/.test(errors[0]?.message ?? ''), 'naming q');
  const internal = plot as unknown as {
    compiled: { plan: { display: Record<string, Record<string, { default?: true }>> } };
    programInput: { cells: { id: string; colorDefaults?: Record<string, object> }[] };
  };
  t.deepEqual(
    internal.programInput.cells.find(c => c.id === 'f')?.colorDefaults?.['scalar-field'],
    { 'scalar-field-color': FITTED },
    'the default goes to math beside the written expression'
  );
  t.equal(
    internal.compiled.plan.display.f?.['scalar-field-color']?.default,
    true,
    'the plan carries the default'
  );
  t.equal(uniforms(log)[FILL], FILL_CODE.expression, 'drawn through the color function');
  t.deepEqual(
    plot.describe('f')?.defaults?.['scalar-field-color'],
    FITTED,
    'describe() names the default'
  );
  t.end();
});

// D47: `"none"` is a complex field's color, not a scalar field's; before
// the rename the two shared `color`, so a heatmap accepted it.
test('2079: a CSS color or a plot-level color still leaves the default out', async t => {
  for (const [what, own, display] of [
    ['a CSS color', { 'scalar-field-color': 'teal' }, undefined],
    [
      'a plot-level color',
      { 'scalar-field-color': "colormap(q, 'viridis')" },
      { 'scalar-field-color': 'teal' },
    ],
  ] as const) {
    const { plot } = await setUp([cell(own)], display);
    const internal = plot as unknown as {
      programInput: { cells: { id: string; colorDefaults?: Record<string, object> }[] };
    };
    t.equal(
      internal.programInput.cells.find(c => c.id === 'f')?.colorDefaults?.['scalar-field'],
      undefined,
      `${what}: no default sent`
    );
  }
  t.end();
});

test('2070: a field whose one color is undefined draws nothing, with or without a plot color', async t => {
  for (const display of [undefined, { 'scalar-field-color': 'teal' }]) {
    const at = display ? 'with a plot color' : 'alone';
    const h = await setUp(
      [slider('a', -1, -1, 1), cell({ 'scalar-field-color': "colormap(sqrt(a), 'viridis')" })],
      display
    );
    t.deepEqual(
      h.plot
        .diagnostics()
        .filter(d => d.severity === 'warning')
        .map(d => d.message),
      [
        "`scalar-field-color` is undefined at a = −1 (`colormap(sqrt(a), 'viridis')`); the field is not drawn",
      ],
      `${at}: the warning says so`
    );
    const u = uniforms(h.log);
    t.equal(u[FILL], FILL_CODE.flat, `${at}: one color`);
    t.equal(u[FILL_COLOR + 3], 0, `${at}: at alpha 0, so nothing is drawn`);
    t.notOk(layerOf(h.plot).wantsLegend(), `${at}: and no legend`);
    h.plot.setValue('a', 0.5);
    await settle();
    drawAll(h.plot, h.log);
    t.equal(uniforms(h.log)[FILL_COLOR + 3], 1, `${at}: defined again, it is drawn`);
  }
  t.end();
});

test('2070: a field with no color at all skips its draw', t => {
  const draws: number[] = [];
  const pass = { draw: (n: number) => draws.push(n) } as unknown as GPURenderPassEncoder;
  const renderer = { draw: (p: GPURenderPassEncoder) => p.draw(3) };
  const layer = Object.create(ScalarFieldLayer.prototype) as {
    fill: unknown;
    slot: unknown;
    draw(p: GPURenderPassEncoder, f: unknown): void;
  };
  layer.slot = { shown: renderer };
  layer.fill = null;
  layer.draw(pass, {});
  t.deepEqual(draws, [], 'no fill: no draw call');
  layer.fill = 'flat';
  layer.draw(pass, {});
  t.deepEqual(draws, [3], 'a fill: the draw');
  t.end();
});

test("2070: each message's color, pasted into a heatmap, plans with no diagnostics", async t => {
  const rows: Record<string, unknown>[] = [
    { colormap: 'inferno', min: 0, max: 1.4 },
    { colormap: 'coolwarm' },
    { min: -1 },
    { max: 'b' },
    { colormap: 'magma', min: 'auto' },
  ];
  for (const display of rows) {
    const old = await setUp([slider('b', 1), cell(display)]);
    const errors = old.plot.diagnostics().filter(d => d.severity === 'error');
    t.equal(
      errors.length,
      Object.keys(display).length,
      `${JSON.stringify(display)}: an error each`
    );
    const color = errors
      .map(d => /write `"scalar-field-color": "(.*)"`/.exec(d.message)?.[1])
      .find(c => c !== undefined);
    t.ok(color, `${JSON.stringify(display)}: ${color}`);
    t.equal(uniforms(old.log)[FILL], FILL_CODE.expression, 'meanwhile it draws its default');
    const h = await setUp([slider('b', 1), cell({ 'scalar-field-color': color })]);
    t.deepEqual(problems(h.plot), [], 'pasted in: no diagnostics');
    t.equal(uniforms(h.log)[FILL], FILL_CODE.expression, 'and it fills by the expression');
    t.ok(layerOf(h.plot).wantsLegend(), 'with its bar');
  }
  t.end();
});
