/**
 * Ticket 1317 (D40 C2, C6, C7, C12): a complex field's `color` is a CSS
 * color or a color expression. Plot hands an expression to math
 * (`CellInput.display` with `CellInput.colors`), reads one color back
 * through `evaluator.color` and gives it to the layer as a CSS string, or
 * draws a per-pixel color through `versiera_fill_color` in the field's
 * module. Every other drawing takes one too (tickets 1315, 2064).
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { CellInput, ProgramInput } from '@versiera/core/analysis';
import { DC_CONTOUR, DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';
import {
  ComplexFieldLayer,
  contourAdapters,
  domainColoringWgsl,
  resolveFieldStyle,
} from '../src/plot-types/complex-field.js';
import { opacityAdapter } from '../src/plot-types/field-opacity.js';
import type { CellStage } from '../src/declarative/layer.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell } from '../src/declarative/spec.js';
import type { Plot } from '../src/declarative/plot.js';
import { DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

/** Float offsets into the uniforms. */
const { contours: CONTOURS, fill: FILL, fillColor: FILL_COLOR } = DC_UNIFORMS.at;

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

const FIELD = '(z^2 - 1) / (z^2 + 1)';
const PHASE = "colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')";
const CODE = { none: 1, flat: 4, expression: 5 };
const WHEEL = 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)';

type Stubbed = Plot & Internals;
const lastUniforms = (log: GpuLog, label = 'domain-coloring-uniforms'): number[] =>
  log.writes.filter(([l]) => l === label).at(-1)?.[1] ?? [];
const input = (plot: Stubbed, id = 'f'): CellInput | undefined =>
  (plot as unknown as { programInput: ProgramInput }).programInput.cells.find(c => c.id === id);
const stageOf = (plot: Stubbed, id = 'f'): CellStage =>
  (plot as unknown as { cellStages: Map<string, CellStage> }).cellStages.get(id)!;
const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');
const layerWgsl = (plot: Stubbed): string =>
  (plot.dataLayers.get('f') as unknown as { wgsl: string }).wgsl;
const round = (xs: readonly number[]) => xs.map(x => Math.round(x * 1e4) / 1e4);

function setUp(cells: unknown[], display?: object): { plot: Stubbed; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ ...(display ? { display } : {}), cells: cells as Cell[] });
  return { plot, log };
}

const slider = (name: string, value: number, min = 0, max = 1) => ({
  id: name,
  value: `${name} := ${value}`,
  slider: { min, max },
});

test('complex field color — a CSS color is not sent to math and fills flat, shaded', t => {
  for (const [color, rgb] of [
    ['red', [1, 0, 0]],
    ['#f80', [1, 0x88 / 255, 0]],
    ['oklch(0.7 0.15 30)', null],
  ] as const) {
    const { plot, log } = setUp([
      { id: 'f', value: FIELD, display: { 'complex-field-color': color } },
    ]);
    t.deepEqual(problems(plot), [], `${color}: no problem`);
    t.equal(input(plot)?.display?.['complex-field-color'], undefined, `${color}: not sent to math`);
    const u = lastUniforms(log);
    t.equal(u[FILL], CODE.flat, `${color}: the fill is flat`);
    if (rgb) {
      t.deepEqual(round(u.slice(FILL_COLOR, FILL_COLOR + 3)), round(rgb), `${color}: its color`);
    }
    t.equal(u[FILL_COLOR + 3], 1, `${color}: opaque`);
    t.ok(
      u[DC_UNIFORMS.at.shadingStrength] > 0,
      `${color}: shaded (shadingStrength ${u[DC_UNIFORMS.at.shadingStrength]})`
    );
    t.equal(
      u[CONTOURS + DC_CONTOUR.at.opacity],
      Math.fround(0.2),
      `${color}: the faint lines (D58 P8: no "auto")`
    );
  }
  t.end();
});

test('complex field color — a misspelled color is the CSS error, not an expression', t => {
  const { plot } = setUp([
    { id: 'f', value: FIELD, display: { 'complex-field-color': 'tomatoe' } },
  ]);
  const p = problems(plot);
  t.equal(p.length, 1, 'one problem');
  t.match(p[0]?.message ?? '', /did you mean `tomato`\?/, 'the did-you-mean');
  t.deepEqual(p[0]?.path, ['cells', 0, 'display', 'complex-field-color'], 'at the property');
  t.equal(input(plot)?.display, undefined, 'nothing sent to math');
  t.end();
});

test('complex field color — a defined name alone is an expression (ticket 2053)', t => {
  const { plot, log } = setUp([
    { id: 'warm', value: "warm := color('#f80')" },
    { id: 'f', value: FIELD, display: { 'complex-field-color': 'warm' } },
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.equal(input(plot)?.display?.['complex-field-color'], 'warm', 'sent to math');
  t.deepEqual(input(plot)?.colors, ['complex-field-color'], 'as a color');
  const u = lastUniforms(log);
  t.equal(u[FILL], CODE.flat, 'one color: a flat fill');
  t.deepEqual(
    round(u.slice(FILL_COLOR, FILL_COLOR + 4)),
    round([1, 0x88 / 255, 0, 1]),
    'filled with #f80'
  );
  t.end();
});

test('complex field color — describe(id, { colors: true }) describes each color property (ticket 1983)', t => {
  const { plot } = setUp([
    {
      id: 'f',
      value: FIELD,
      display: { 'complex-field-color': "colormap(1 - centered(abs(@value)), 'rdbu')" },
    },
    { id: 'g', value: FIELD, display: { 'complex-field-color': 'tomato' } },
    { id: 'h', value: FIELD },
  ]);
  t.equal(plot.describe('f')?.colors, undefined, 'only when asked');
  const f = plot.describe('f', { colors: true })?.colors?.['complex-field-color'];
  t.equal(f?.kind, 'map', 'a map');
  if (f?.kind === 'map') {
    t.deepEqual([f.name, f.nameRange, f.t.text], ['rdbu', [36, 42], '1 - centered(abs(@value))']);
    t.deepEqual(
      [f.fit?.kind, f.fit?.argument.text, f.fit?.inverted, f.fit?.center],
      ['centered', 'abs(@value)', true, { value: 0 }],
      'its fit, inverted'
    );
  }
  t.deepEqual(
    plot.describe('g', { colors: true })?.colors,
    {
      'complex-field-color': { kind: 'constant', rgba: [1, 99 / 255, 71 / 255, 1], range: [0, 6] },
    },
    'a CSS literal the viewer keeps from math is a constant'
  );
  // Ticket 2062: no color property, so the default color, from its formula.
  const h = plot.describe('h', { colors: true })?.colors?.['complex-field-color'];
  t.equal(h?.kind, 'map', 'the default is described as a map');
  if (h?.kind === 'map') {
    t.deepEqual([h.name, h.t.text], ['wheel', 'fract(arg(@value) / (2 * pi))'], 'the wheel');
  }
  t.equal((h as { default?: true } | undefined)?.default, true, 'marked default');
  t.equal(
    plot.describe('h')?.defaults?.['complex-field-color'],
    WHEEL,
    'describe(id).defaults names the formula'
  );
  t.equal(
    plot.describe('g')?.defaults?.['complex-field-color'],
    undefined,
    'a written color has no default'
  );
  t.end();
});

test('complex field color — a word defined nowhere keeps the did-you-mean (ticket 2053)', t => {
  const { plot } = setUp([
    { id: 'warm', value: "warm := color('#f80')" },
    { id: 'f', value: FIELD, display: { 'complex-field-color': 'tomatoe' } },
  ]);
  const p = problems(plot);
  t.equal(p.length, 1, 'one problem');
  t.match(p[0]?.message ?? '', /did you mean `tomato`\?/, 'the did-you-mean');
  t.equal(input(plot, 'f')?.display, undefined, 'nothing sent to math');
  t.end();
});

test('complex field color — a library name alone goes to math, which checks it (ticket 2053)', t => {
  // `sin`, a function, is no color (a number, `pi`, is a gray since
  // ticket 2476).
  const { plot } = setUp([{ id: 'f', value: FIELD, display: { 'complex-field-color': 'sin' } }]);
  t.equal(input(plot)?.display?.['complex-field-color'], 'sin', 'sent to math');
  const p = problems(plot);
  t.equal(p.length, 1, 'one problem');
  t.doesNotMatch(p[0]?.message ?? '', /CSS/, "math's message, not the CSS one");
  t.deepEqual(p[0]?.path, ['cells', 0, 'display', 'complex-field-color'], 'at the property');
  t.end();
});

test('complex field color — a CSS name stays a literal even when defined (D40 C2)', t => {
  const { plot, log } = setUp([
    { id: 'red', value: "red := color('#00f')" },
    { id: 'f', value: FIELD, display: { 'complex-field-color': 'red' } },
  ]);
  t.equal(input(plot, 'f')?.display?.['complex-field-color'], undefined, 'not sent to math');
  t.deepEqual(round(lastUniforms(log).slice(FILL_COLOR, FILL_COLOR + 3)), [1, 0, 0], 'CSS red');
  t.end();
});

test('complex field color — one color from a slider: a uniform write, nothing built', t => {
  const { plot, log } = setUp([
    slider('a', 0.25),
    { id: 'f', value: FIELD, display: { 'complex-field-color': 'oklch(0.7, 0.15, 360 * a)' } },
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.equal(
    input(plot)?.display?.['complex-field-color'],
    'oklch(0.7, 0.15, 360 * a)',
    'sent to math'
  );
  t.deepEqual(input(plot)?.colors, ['complex-field-color'], 'as a color');
  let u = lastUniforms(log);
  t.equal(u[FILL], CODE.flat, 'the layer gets one color: a flat fill');
  const before = u.slice(FILL_COLOR, FILL_COLOR + 4);
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('a', 0.75);
  u = lastUniforms(log);
  t.notDeepEqual(u.slice(FILL_COLOR, FILL_COLOR + 4), before, 'fillColor moved with a');
  t.equal(u[FILL], CODE.flat, 'still flat');
  t.equal(log.shaders.length, shaders, '0 modules');
  t.equal(log.pipelines, pipelines, '0 pipelines');
  t.end();
});

test('2071: an undefined uniform color warns and the field draws nothing, plot color or not', t => {
  for (const display of [undefined, { 'complex-field-color': 'teal' }]) {
    const at = display ? 'with a plot color' : 'alone';
    const { plot, log } = setUp(
      [
        slider('a', -1, -1, 1),
        {
          id: 'f',
          value: FIELD,
          display: { 'complex-field-color': "colormap(sqrt(a), 'viridis')" },
        },
      ],
      display
    );
    let p = problems(plot);
    t.equal(p.length, 1, `${at}: one problem`);
    t.equal(p[0]?.severity, 'warning', `${at}: a warning`);
    t.equal(
      p[0]?.message,
      "`complex-field-color` is undefined at a = \u22121 (`colormap(sqrt(a), 'viridis')`); the field is not drawn",
      `${at}: its message`
    );
    t.deepEqual(
      p[0]?.path,
      ['cells', 1, 'display', 'complex-field-color'],
      `${at}: at the property`
    );
    const layer = plot.dataLayers.get('f') as unknown as {
      display: Record<string, unknown>;
      fieldStyle: { fill: unknown };
    };
    t.equal(
      layer.display['complex-field-color'],
      'transparent',
      `${at}: the plot hands the layer "transparent", so the plot's color does not reach it`
    );
    t.equal(layer.fieldStyle.fill, null, `${at}: no fill, so no draw (fill and grid)`);
    plot.setValue('a', 0.25);
    p = problems(plot);
    t.deepEqual(p, [], `${at}: at a = 0.25 the warning is gone`);
    t.equal(lastUniforms(log)[FILL], CODE.flat, `${at}: and the fill is flat`);
    t.equal(layer.fieldStyle.fill, 'flat', `${at}: drawn again`);
  }
  // A "transparent" the cell writes itself is a flat fill under its grid.
  const own = setUp([{ id: 'f', value: FIELD, display: { 'complex-field-color': 'transparent' } }]);
  const ownLayer = own.plot.dataLayers.get('f') as unknown as { fieldStyle: { fill: unknown } };
  t.equal(ownLayer.fieldStyle.fill, 'flat', 'a written "transparent" is a flat fill, grid drawn');
  t.equal(
    resolveFieldStyle(
      { 'complex-field-color': 'transparent' },
      false,
      "colormap(sqrt(a), 'viridis')"
    ).fill,
    null,
    '"transparent" beside a written expression: no color'
  );
  t.end();
});

test('2071: a field with no color at all skips its draw', t => {
  const draws: number[] = [];
  const pass = { draw: (n: number) => draws.push(n) } as unknown as GPURenderPassEncoder;
  const renderer = { draw: (p: GPURenderPassEncoder) => p.draw(3) };
  const layer = Object.create(ComplexFieldLayer.prototype) as {
    fieldStyle: { fill: unknown };
    slot: unknown;
    draw(p: GPURenderPassEncoder, f: unknown): void;
  };
  layer.slot = { shown: renderer };
  layer.fieldStyle = { fill: null };
  layer.draw(pass, {});
  t.deepEqual(draws, [], 'no fill: no draw call');
  for (const fill of ['none', 'flat', 'expression']) {
    layer.fieldStyle = { fill };
    layer.draw(pass, {});
  }
  t.deepEqual(draws, [3, 3, 3], 'none, flat and expression each draw');
  t.end();
});

test('complex field color — a per-pixel color: the adapter, the mode, the three passes', t => {
  const { plot, log } = setUp([
    { id: 'f', value: FIELD, display: { 'complex-field-color': PHASE } },
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  const wgsl = layerWgsl(plot);
  t.ok(
    /fn versiera_fill_color\(p: vec2<f32>, w: vec2<f32>\) -> vec4<f32> \{\s*return versiera_field_complex_field_color_at\(p, w\);/.test(
      wgsl
    ),
    "versiera_fill_color calls math's function with the pixel's value"
  );
  t.ok(
    wgsl.includes('fn versiera_field_complex_field_color_at('),
    "math's function is in the module"
  );
  t.equal(lastUniforms(log)[FILL], CODE.expression, 'the fill mode is expression');
  const shader = log.shaders.at(-1) ?? '';
  const fnText = (name: string) => {
    const start = shader.indexOf(`fn ${name}(`);
    return shader.slice(start, shader.indexOf('\n}\n', start));
  };
  for (const pass of ['fragmentMain', 'logMain']) {
    t.ok(fnText(pass).includes('versiera_fill_color('), `${pass} calls versiera_fill_color`);
  }
  t.notOk(shader.includes('fn dc_fitSample('), 'no fit: no range pass (ticket 1314)');
  t.end();
});

test('complex field color — a map change builds no module (ticket 2061); a slider in it, none', t => {
  const { plot, log } = setUp([
    slider('a', 0),
    { id: 'f', value: FIELD, display: { 'complex-field-color': PHASE } },
  ]);
  let shaders = log.shaders.length;
  plot.set({
    cells: [
      slider('a', 0),
      {
        id: 'f',
        value: FIELD,
        display: { 'complex-field-color': PHASE.replace('Viridis', 'Magma') },
      },
    ] as Cell[],
  });
  t.equal(log.shaders.length - shaders, 0, 'viridis to magma: no module (ticket 2061)');
  const withA = "colormap(arg(@value) / (2 * pi) + 0.5 + a, 'magma')";
  plot.set({
    cells: [
      slider('a', 0),
      { id: 'f', value: FIELD, display: { 'complex-field-color': withA } },
    ] as Cell[],
  });
  shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const user = lastUniforms(log, 'domain-coloring-user-uniforms');
  plot.setValue('a', 0.5);
  t.equal(log.shaders.length, shaders, 'a slider in the expression: 0 modules');
  t.equal(log.pipelines, pipelines, 'and 0 pipelines');
  t.notDeepEqual(lastUniforms(log, 'domain-coloring-user-uniforms'), user, 'a user uniform moved');
  t.end();
});

test('complex field color — constants are uniform data, not text', t => {
  const color = (c: string, k: number) =>
    `interpolateOklab(colormap(arg(@value) / (2 * pi), 'sinebow'), color('${c}'), ${k})`;
  const one = setUp([
    { id: 'f', value: FIELD, display: { 'complex-field-color': color('white', 0.3) } },
  ]);
  const two = setUp([
    { id: 'f', value: FIELD, display: { 'complex-field-color': color('black', 0.6) } },
  ]);
  t.deepEqual([...problems(one.plot), ...problems(two.plot)], [], 'no problem');
  t.equal(layerWgsl(one.plot), layerWgsl(two.plot), "the renderer's text is the same string");
  t.notDeepEqual(
    lastUniforms(one.log, 'domain-coloring-user-uniforms'),
    lastUniforms(two.log, 'domain-coloring-user-uniforms'),
    'the user uniforms differ'
  );
  t.end();
});

test('complex field color — "none" draws the contour lines alone', t => {
  const a = setUp([{ id: 'f', value: FIELD, display: { 'complex-field-color': 'none' } }]);
  t.deepEqual(problems(a.plot), [], 'no problem');
  t.equal(lastUniforms(a.log)[FILL], CODE.none, 'the fill is none');
  t.equal(resolveFieldStyle({ 'complex-field-color': 'none' }).fill, 'none', 'resolved');
  t.equal(
    lastUniforms(a.log)[CONTOURS + DC_CONTOUR.floats + DC_CONTOUR.at.opacity],
    Math.fround(0.2),
    'the lines keep their default opacity: faint until written (D58 P8)'
  );
  t.end();
});

test('complex field color — a flat color: the text gains only the stand-in, the uniforms are as before', t => {
  // Ticket 2062: a field with no color draws its default, an expression;
  // a CSS color keeps the text the field had before color expressions.
  const { plot, log } = setUp([
    {
      id: 'f',
      value: FIELD,
      display: { 'complex-field-color': 'teal' },
    },
  ]);
  const stage = stageOf(plot);
  const code = stage.code as Extract<NonNullable<CellStage['code']>, { kind: 'wgsl' }>;
  const before =
    `${code.module}\nfn fOfZ(z: vec2<f32>) -> vec2<f32> {\n  return versiera_field(z);\n}\n` +
    opacityAdapter(code, 'vec2<f32>', 'complex-field-opacity');
  const standIn =
    'fn versiera_fill_color(p: vec2<f32>, w: vec2<f32>) -> vec4<f32> {\n' +
    '  return vec4<f32>(0.0, 0.0, 0.0, -1.0);\n}\n';
  t.equal(
    domainColoringWgsl(stage).wgsl,
    before + standIn + contourAdapters(code),
    "the text before, then the stand-in and the contours' adapters"
  );
  const u = lastUniforms(log);
  t.equal(u[FILL], CODE.flat, 'the fill mode is flat');
  t.equal(u[CONTOURS + DC_CONTOUR.at.haloWidth], 0, 'no halo');
  t.end();
});

test('2062: a complex field with no color draws its default, the wheel, as an expression', t => {
  const { plot, log } = setUp([{ id: 'f', value: FIELD }]);
  t.deepEqual(problems(plot), [], 'no problem');
  const u = lastUniforms(log);
  t.equal(u[FILL], CODE.expression, "the layer's fill is 'expression'");
  t.ok(
    input(plot, 'f')?.colorDefaults?.['complex-field']?.['complex-field-color'] === WHEEL,
    'the default goes to math'
  );
  t.notOk(JSON.stringify(plot.snapshot()).includes('interpolate'), 'snapshot() gains no color');
  for (const [what, cell, display] of [
    ['a CSS color', { 'complex-field-color': '#336699' }, undefined],
    ['none', { 'complex-field-color': 'none' }, undefined],
    ['a plot-level color', {}, { 'complex-field-color': '#336699' }],
  ] as const) {
    const other = setUp([{ id: 'f', value: FIELD, display: cell }], display);
    t.equal(
      input(other.plot, 'f')?.colorDefaults?.['complex-field'],
      undefined,
      `${what}: no complex-field default`
    );
    t.notEqual(lastUniforms(other.log)[FILL], CODE.expression, `${what}: as before`);
  }
  t.end();
});

test('2071: where the expression is undefined the pixel is not drawn, fill and grid (D40 C7)', t => {
  const { log } = setUp([{ id: 'f', value: FIELD, display: { 'complex-field-color': PHASE } }]);
  const shader = log.shaders.find(s => s.includes('fn fragmentMain(')) ?? '';
  const start = shader.indexOf('fn fragmentMain(');
  const body = shader.slice(start, shader.indexOf('\n}\n', start));
  t.ok(
    body.includes('let undefinedColor = expression && !(exprColor.a >= 0.0);'),
    'undefined: versiera_fill_color returns alpha below 0 (or not a number)'
  );
  const exit = body.indexOf('if (undefinedColor) { discard; }');
  t.ok(exit > 0, 'such a pixel is discarded');
  const lines = body.indexOf('dc_family(');
  t.ok(exit < lines, 'before the grid is computed: no grid there either');
  t.ok(
    body.indexOf('dpdx(') < exit,
    'after the screen derivatives, which stay in uniform control flow'
  );
  // The pole's and the zero's exits come first (ticket 2071 Part 3): they
  // are white and black whatever the fades' strengths (ticket 2275) and
  // whether or not the color is defined there, so a default field's
  // overflow regions stay white.
  const pole = body.indexOf('if (isPole) { return vec4f(1.0, 1.0, 1.0, 1.0); }');
  const zero = body.indexOf('if (zeroLike) { return vec4f(0.0, 0.0, 0.0, 1.0); }');
  t.ok(pole > 0 && pole < exit, 'an exact pole: white, before the exit');
  t.ok(zero > 0 && zero < exit, 'an exact zero: black, before the exit');
  t.notOk(body.includes('fadesOn'), 'no strength turns the ends of f32 range off');
  t.ok(
    body.indexOf('if (linesOnly && (!finite || zeroLike))') < pole,
    'the lines-only exits come first, as before'
  );
  t.notOk(/fillFallback|dc_fill|painted/.test(shader), 'no fallback, no wheel of its own');
  t.end();
});

test("2071: a plot-level color does not change a color expression's uniforms or WGSL", t => {
  const cells = [{ id: 'f', value: FIELD, display: { 'complex-field-color': PHASE } }];
  const alone = setUp(cells);
  const under = setUp(cells, { 'complex-field-color': 'teal' });
  t.equal(lastUniforms(under.log)[FILL], CODE.expression, 'the expression fills');
  t.deepEqual(lastUniforms(under.log), lastUniforms(alone.log), 'the same uniforms');
  t.equal(layerWgsl(under.plot), layerWgsl(alone.plot), 'the same WGSL');
  t.end();
});

test('complex field color — other drawings take a color expression too', t => {
  // Ticket 1316: a heatmap declares `color`, so an expression there is
  // drawn; ticket 1315: so is a curve's; ticket 2064: so is a set's.
  for (const [what, value, color] of [
    ['a point set', '{ (k, 0) : k in 0..3 }', "colormap(k / 3, 'viridis')"],
  ] as const) {
    const plain = setUp([{ id: 'c', value }]);
    const { plot } = setUp([{ id: 'c', value, display: { 'point-color': color } }]);
    const at = plot
      .diagnostics()
      .filter(d => d.path?.[2] === 'display' && d.path?.[3] === 'point-color');
    t.deepEqual(
      at.filter(d => d.code === 'not-supported'),
      [],
      `${what}: no not-supported diagnostic on the cell`
    );
    t.deepEqual(
      problems(plot).filter(d => d.path?.[2] !== 'display'),
      problems(plain.plot),
      `${what}: nothing else`
    );
  }
  const color = "colormap(x, 'viridis')";
  const curve = setUp([{ id: 'c', value: 'y = sin(x)', display: { 'line-color': color } }]).plot;
  t.deepEqual(
    curve.diagnostics().filter(d => d.path?.[3] === 'line-color'),
    [],
    'a curve: no limit, no diagnostic (ticket 1315)'
  );
  const heatmap = setUp([
    { id: 'c', value: 'sin(x) * cos(y)', display: { 'scalar-field-color': color } },
  ]).plot;
  const at = heatmap.diagnostics().filter(d => d.path?.[3] === 'scalar-field-color');
  t.deepEqual(
    at.map(d => [d.severity, d.code]),
    [],
    'a heatmap: no limit, no diagnostic (ticket 1316)'
  );
  t.end();
});

test('2068: a plot-level color expression folds, and fills the field flat as its CSS does', t => {
  const fold = newLog();
  const folded = stubPlot(fold);
  folded.set({
    display: { 'complex-field-color': 'oklch(0.7, 0.15, 30)' },
    cells: [{ id: 'f', value: FIELD }] as Cell[],
  });
  t.deepEqual(
    folded.diagnostics().filter(d => d.path?.[0] === 'display'),
    [],
    'no diagnostic'
  );
  const css = newLog();
  const twin = stubPlot(css);
  twin.set({
    display: { 'complex-field-color': 'oklch(0.7 0.15 30)' },
    cells: [{ id: 'f', value: FIELD }] as Cell[],
  });
  // Ticket 2062's rule: the cascade has a `color`, so the default is left out.
  t.equal(lastUniforms(fold)[FILL], CODE.flat, 'flat');
  t.equal(lastUniforms(fold)[FILL], lastUniforms(css)[FILL], 'as under the CSS color');
  t.equal(input(folded, 'f')?.colorDefaults?.['complex-field'], undefined, 'no default sent');
  t.end();
});

test('2062: a plot-level color set alone takes the place of the default, and gives it back', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ cells: [{ id: 'f', value: FIELD }] as Cell[] });
  t.equal(lastUniforms(log)[FILL], CODE.expression, 'the default');
  plot.set({ display: { 'complex-field-color': '#336699' } });
  t.equal(lastUniforms(log)[FILL], CODE.flat, 'a plot-level color: flat');
  t.equal(input(plot, 'f')?.colorDefaults?.['complex-field'], undefined, 'no default sent');
  plot.set({ display: {} });
  t.equal(lastUniforms(log)[FILL], CODE.expression, 'and the default again');
  t.end();
});

test("2062: a default with a problem is the cell's diagnostic, and the cell still draws", t => {
  const prop = DISPLAY_PROPERTIES.find(d => d.kind === 'complexField')!.properties.find(
    p => p.name === 'complex-field-color'
  )! as { default?: unknown };
  const saved = prop.default;
  // A default that does not type: the map takes a real t, and `value` is complex.
  prop.default = "colormap(@value, 'wheel')";
  try {
    const { plot } = setUp([{ id: 'f', value: FIELD }]);
    const own = problems(plot).filter(d => d.cellId === 'f');
    t.ok(own.length > 0, 'reported');
    for (const d of own) {
      t.deepEqual(d.path, ['cells', 0], 'at the cell');
      t.ok(
        d.message.startsWith("the default `complex-field-color` (`colormap(@value, 'wheel')`): "),
        d.message
      );
    }
    t.ok(plot.dataLayers.has('f'), 'the cell still draws');
  } finally {
    prop.default = saved;
  }
  t.end();
});

test('2071: `coloring` is a schema error at the property; the field draws its default', t => {
  for (const [level, where] of [
    ['cell', ['cells', 0, 'display', 'coloring']],
    ['plot', ['display', 'coloring']],
  ] as const) {
    const display = { coloring: 'phase' };
    const { plot, log } =
      level === 'cell'
        ? setUp([{ id: 'f', value: FIELD, display }])
        : setUp([{ id: 'f', value: FIELD }], display);
    const p = problems(plot);
    t.deepEqual(
      p.map(d => [d.severity, d.phase, d.path, d.message]),
      [
        [
          'error',
          'schema',
          where,
          "`coloring` is removed: the phase coloring is a complex field's default fill, so delete `coloring`",
        ],
      ],
      `${level}: one schema error at the property`
    );
    t.equal(lastUniforms(log)[FILL], CODE.expression, `${level}: the default fill draws`);
  }
  t.end();
});

test('2071: each message that writes a `color` plans clean when followed', t => {
  for (const [old, now] of [
    [
      { coloring: 're' },
      {
        'complex-field-color': "colormap(normalize(re(@value)), 'viridis')",
        'complex-field-shading-strength': 0,
        'complex-field-zero-fade-strength': 0,
        'complex-field-pole-fade-strength': 0,
      },
    ],
    [
      { coloring: 'im' },
      {
        'complex-field-color': "colormap(normalize(im(@value)), 'viridis')",
        'complex-field-shading-strength': 0,
        'complex-field-zero-fade-strength': 0,
        'complex-field-pole-fade-strength': 0,
      },
    ],
    [{ coloring: 'none' }, { 'complex-field-color': 'none' }],
  ] as const) {
    const before = setUp([{ id: 'f', value: FIELD, display: old }]);
    t.equal(problems(before.plot).length, 1, `${JSON.stringify(old)}: one error`);
    const after = setUp([{ id: 'f', value: FIELD, display: now }]);
    t.deepEqual(problems(after.plot), [], `${JSON.stringify(now)}: no problem`);
  }
  t.end();
});
