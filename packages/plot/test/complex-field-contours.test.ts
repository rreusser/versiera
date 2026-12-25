/**
 * Ticket 2274 (D58 P8): a complex field's lines are four contour
 * families, `mag`, `phase`, `re` and `im`, of which
 * `complex-field-coordinates` draws two. Each family's properties are its
 * own; every number is a uniform, so changing one, or a slider it reads,
 * writes the renderer's uniform buffer and builds no shader module or
 * pipeline. A family whose opacity is the constant 0 is built without its
 * line code (D58 P2.2). Before ticket 2274 these were the grid's
 * properties (tickets 0506, 0507, 0541, 0542, 0605, 0607, 2101).
 */

import test from 'tape';
import { DC_CONTOUR, DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';
import {
  drawsFamilies,
  markedContour,
  resolveFieldStyle,
} from '../src/plot-types/complex-field.js';
import { DEFAULT_STYLE } from '../src/declarative/theme.js';
import { D58_RENAMES, parseColor } from '../src/declarative/display.js';
import type { Cell } from '../src/declarative/spec.js';
import { newLog, stubPlot, type GpuLog } from './gpu-stub.js';

/** Float offsets into the uniforms. */
const {
  contours: CONTOURS,
  gridMode: GRID_MODE,
  octaveSteps: OCTAVE_STEPS,
  octaveCount: OCTAVE_COUNT,
  fill: FILL,
} = DC_UNIFORMS.at;
const OF = DC_CONTOUR.at;

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** The renderer's last uniform block, as floats. */
const lastUniforms = (log: GpuLog): number[] =>
  log.writes.filter(([label]) => label === 'domain-coloring-uniforms').at(-1)?.[1] ?? [];

/** Family slot `j`'s uniforms. */
const contour = (u: number[], j: 0 | 1) => {
  const at = CONTOURS + j * DC_CONTOUR.floats;
  return {
    color: u.slice(at + OF.color, at + OF.color + 4),
    haloColor: u.slice(at + OF.haloColor, at + OF.haloColor + 4),
    width: u[at + OF.width],
    opacity: u[at + OF.opacity],
    haloWidth: u[at + OF.haloWidth],
    spacingScale: u[at + OF.spacingScale],
  };
};

const IM = "colormap(normalize(im(@value)), 'viridis')";

/** The theme's halo color, a halo's default (D58 P8), as RGBA 0..1. */
const halo = (dark: boolean): number[] =>
  parseColor(DEFAULT_STYLE[dark ? 'dark' : 'light']['label-halo-color']) ?? [];

const drawn = (log: GpuLog) =>
  log.shaders.filter(s => s.includes('struct DCUniforms')).at(-1) ?? '';

test('2274: the layer resolves the display', t => {
  const s = resolveFieldStyle({}, true);
  t.deepEqual(
    {
      coordinates: s.coordinates,
      fill: s.fill,
      families: s.families,
      steps: s.steps,
      count: s.count,
    },
    { coordinates: 'polar', fill: 'expression', families: ['mag', 'phase'], steps: 6, count: 5 },
    'absent (the default fill, a color per pixel): polar, mag and phase, steps 6, 5 octaves'
  );
  t.deepEqual(
    s.contours[0],
    {
      color: [0, 0, 0, 1],
      width: 1,
      opacity: 0.2,
      haloWidth: 0,
      haloColor: [1, 1, 1, 1],
      spacing: 2,
    },
    'a family: black, 1 px, 0.2, no halo, 2 px apart at least'
  );
  const cart = resolveFieldStyle(
    {
      'complex-field-coordinates': 'cartesian',
      'complex-field-re-contour-color': 'crimson',
      'complex-field-im-contour-width': 3,
      'complex-field-im-contour-opacity': 0.4,
      'complex-field-im-contour-spacing': 25,
      'complex-field-im-contour-halo-width': 2,
      'complex-field-im-contour-halo-color': '#0000ff',
      'complex-field-mag-contour-color': '#00ff00',
      'complex-field-octave-steps': 10,
      'complex-field-octave-count': 8,
    },
    true
  );
  t.deepEqual(cart.families, ['re', 'im'], 'Cartesian: re and im');
  t.deepEqual(
    cart.contours[0].color,
    parseColor('crimson'),
    're: its own color; the mag color, a family not drawn, is not read'
  );
  t.deepEqual(
    cart.contours[1],
    {
      color: [0, 0, 0, 1],
      width: 3,
      opacity: 0.4,
      haloWidth: 2,
      haloColor: [0, 0, 1, 1],
      spacing: 25,
    },
    'im: its own width, opacity, spacing and halo'
  );
  t.deepEqual([cart.steps, cart.count], [10, 8], 'the octaves');
  t.equal(
    resolveFieldStyle({ 'complex-field-coordinates': 'bogus' }).coordinates,
    'polar',
    'an unknown value falls back to the default'
  );
  t.equal(
    resolveFieldStyle({ 'complex-field-color': "colormap(sqrt(k), 'viridis')" }).fill,
    null,
    'no color per pixel, not "none" and no color that parses: no fill at all (ticket 2071)'
  );
  t.equal(resolveFieldStyle({ 'complex-field-color': 'none' }).fill, 'none', '"none": no fill');
  t.end();
});

test('2274: every property is a uniform write; the defaults are faint lines', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const cells = (display: Record<string, unknown>) =>
    [
      { id: 'f', value: '(z - 1) / (z + 1)', display },
      { id: 's', value: 's := 30', slider: { min: 10, max: 100 } },
      { id: 'k', value: 'k := 0.3', slider: { min: 0, max: 1 } },
    ] as Cell[];
  plot.set({ cells: cells({}) });
  let u = lastUniforms(log);
  t.deepEqual([u[GRID_MODE], u[OCTAVE_STEPS], u[OCTAVE_COUNT]], [0, 6, 5], 'polar, 6, 5');
  for (const j of [0, 1] as const) {
    const c = contour(u, j);
    t.deepEqual(
      [c.color, c.width, c.opacity, c.haloWidth, c.spacingScale],
      [[0, 0, 0, 1], 1, Math.fround(0.2), 0, Math.fround(2.4)],
      `family ${j}: black, 1 px, 0.2, no halo, 2 px apart`
    );
    t.deepEqual(c.haloColor, halo(false).map(Math.fround), "its halo in the theme's background");
  }
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const layer = plot.dataLayers.get('f');

  plot.set({
    cells: cells({
      'complex-field-coordinates': 'cartesian',
      'complex-field-im-contour-color': 'crimson',
      'complex-field-im-contour-width': 3,
      'complex-field-re-contour-opacity': 'k',
      'complex-field-re-contour-spacing': 's',
      'complex-field-re-contour-halo-width': 's / 10',
      'complex-field-octave-steps': 2.7,
      'complex-field-octave-count': 6,
    }),
  });
  u = lastUniforms(log);
  t.equal(u[GRID_MODE], 1, 'cartesian: gridMode 1');
  t.equal(u[OCTAVE_STEPS], 2, 'octave-steps 2.7 is floored to 2');
  t.equal(u[OCTAVE_COUNT], 6, 'octave-count 6');
  t.deepEqual(contour(u, 1).color, parseColor('crimson')!.map(Math.fround), 'im: crimson');
  t.equal(contour(u, 1).width, 3, 'im: 3 CSS px');
  t.equal(contour(u, 0).opacity, Math.fround(0.3), 're: a slider is its opacity');
  t.equal(contour(u, 0).spacingScale, Math.fround(30 / 2.5), 're: spacing 30 at steps 2');
  t.equal(contour(u, 0).haloWidth, 3, 're: a halo of 3 px');
  plot.setValue('s', 80);
  plot.setValue('k', 0);
  u = lastUniforms(log);
  t.equal(contour(u, 0).spacingScale, Math.fround(80 / 2.5), 'a slider moves the spacing');
  t.equal(contour(u, 0).haloWidth, 8, 'and the halo');
  t.equal(contour(u, 0).opacity, 0, 'a slider at 0 is an opacity of 0');
  plot.set({
    cells: cells({ 'complex-field-octave-steps': 10, 'complex-field-octave-count': 's / 10' }),
  });
  u = lastUniforms(log);
  t.deepEqual([u[OCTAVE_STEPS], u[OCTAVE_COUNT]], [10, 8], 'steps 10; a count from a slider');
  t.equal(
    contour(u, 1).spacingScale,
    Math.fround((2 / 2.5) * 5),
    'the finest octave is full at steps times the spacing'
  );
  plot.set({ cells: cells({ 'complex-field-octave-count': 1 }) });
  t.equal(lastUniforms(log)[OCTAVE_COUNT], 1, 'octave-count 1');
  t.equal(log.shaders.length, shaders, 'no shader module built');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  t.end();
});

test('2274: a family not drawn is silent (D58 open question 5)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      {
        id: 'f',
        value: 'z^2',
        display: {
          'complex-field-re-contour-color': 'crimson',
          'complex-field-im-contour-width': 3,
        },
      },
    ] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no warning: the polar field does not read re and im'
  );
  t.deepEqual(contour(lastUniforms(log), 0).color, [0, 0, 0, 1], 'mag keeps its black');
  t.end();
});

test('2274: a family at the constant opacity 0 is built without its lines (D58 P2.2)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const cells = (display: Record<string, unknown>) =>
    [
      { id: 'f', value: 'z^2', display },
      { id: 'k', value: 'k := 0', slider: { min: 0, max: 1 } },
    ] as Cell[];
  plot.set({ cells: cells({}) });
  let shader = drawn(log);
  t.ok(shader.includes('let paintA = dc_paint(0u') && shader.includes('let paintB'), 'both');
  const built = log.shaders.length;

  plot.set({ cells: cells({ 'complex-field-mag-contour-opacity': 0 }) });
  shader = drawn(log);
  t.ok(log.shaders.length > built, 'mag at 0: a new module');
  t.notOk(shader.includes('paintA'), 'without the first family');
  t.ok(shader.includes('let laB = paintB.color.a'), 'the second is drawn');
  t.ok(
    shader.includes('dc_family(kindA') && shader.includes('vec2f(0.0), vec2f(0.0)'),
    "its sum is kept for the shading, with no line's edges"
  );
  t.deepEqual(drawsFamilies({} as never, { 'complex-field-mag-contour-opacity': 0 }), [
    false,
    true,
  ]);
  t.deepEqual(
    drawsFamilies({} as never, {
      'complex-field-coordinates': 'cartesian',
      'complex-field-mag-contour-opacity': 0,
    }),
    [true, true],
    'Cartesian: the mag family is not one of the two'
  );

  plot.set({ cells: cells({ 'complex-field-mag-contour-opacity': 'k' }) });
  shader = drawn(log);
  t.ok(shader.includes('paintA'), 'a slider: built with the family, even at 0');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('k', 0.5);
  plot.setValue('k', 0);
  t.equal(log.shaders.length, shaders, 'a slider builds no module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('2274: a family color, width or opacity may vary per pixel (D58 P2.5)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const cells = (display: Record<string, unknown>) =>
    [
      { id: 'f', value: '(z - a) / (z + 1)', display },
      { id: 'a', value: 'a := 1', slider: { min: -1, max: 2 } },
    ] as Cell[];
  plot.set({
    cells: cells({
      'complex-field-phase-contour-color': "colormap(normalize(abs(@value), 0, 2), 'viridis')",
      'complex-field-phase-contour-width': '1 + x^2',
      'complex-field-mag-contour-opacity': 'a * exp(-(x^2 + y^2))',
    }),
  });
  const shader = drawn(log);
  t.ok(
    /fn versiera_contour_color_phase\(p: vec2<f32>, w: vec2<f32>\) -> vec4<f32> \{\s*return versiera_field_complex_field_phase_contour_color_at\(p, w\);/.test(
      shader
    ),
    "the phase family's color expression, with the pixel's value"
  );
  t.ok(
    /fn versiera_contour_width_phase\(p: vec2<f32>, w: vec2<f32>, inherited: f32\) -> f32 \{\s*let o = versiera_field_complex_field_phase_contour_width\(p\);\s*return select\(0\.0, o,/.test(
      shader
    ),
    'its width: undefined is no line'
  );
  t.ok(
    /fn versiera_contour_opacity_mag\(p: vec2<f32>, w: vec2<f32>, inherited: f32\) -> f32 \{\s*let o = versiera_field_complex_field_mag_contour_opacity\(p\);\s*return select\(inherited, o,/.test(
      shader
    ),
    "mag's opacity: undefined is inherited"
  );
  t.ok(
    /fn versiera_contour_color_re\(p: vec2<f32>, w: vec2<f32>\) -> vec4<f32> \{\s*return vec4<f32>\(0\.0, 0\.0, 0\.0, -1\.0\);/.test(
      shader
    ),
    'a family with no expression: the uniform'
  );
  t.ok(shader.includes('fn dc_touchContours('), 'every pass holds the same user bindings');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('a', 0.5);
  t.equal(log.shaders.length, shaders, 'a slider in them builds no module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  t.end();
});

test("2274: a halo's color is the theme's background, at any fill", t => {
  const log = newLog();
  const plot = stubPlot(log);
  const cells = (display: Record<string, unknown>) =>
    [
      { id: 'f', value: 'sin(z)', display },
      { id: 'h', value: 'h := 2', slider: { min: 0, max: 4 } },
    ] as Cell[];
  for (const color of [IM, 'none']) {
    plot.set({
      cells: cells({ 'complex-field-color': color, 'complex-field-mag-contour-halo-width': 'h' }),
    });
    t.equal(contour(lastUniforms(log), 0).haloWidth, 2, `fill ${color}: the halo is drawn`);
  }
  // The theme reaches the layers' display.
  plot.setColorScheme('dark');
  t.deepEqual(
    contour(lastUniforms(log), 0).haloColor,
    halo(true).map(Math.fround),
    "the dark theme's background"
  );
  plot.setColorScheme('light');
  t.deepEqual(
    contour(lastUniforms(log), 1).haloColor,
    halo(false).map(Math.fround),
    "the light theme's"
  );
  t.end();
});

test('2274: describe says Cartesian, a family off and lines-only', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 'a', value: 'z^2' },
      { id: 'b', value: 'z^2', display: { 'complex-field-coordinates': 'cartesian' } },
      {
        id: 'c',
        value: 'z^2',
        display: { 'complex-field-coordinates': 'cartesian', 'complex-field-color': 'none' },
      },
      { id: 'd', value: 'z^2', display: { 'complex-field-color': 'none' } },
      {
        id: 'e',
        value: 'z^2',
        display: {
          'complex-field-mag-contour-opacity': 0,
          'complex-field-phase-contour-opacity': 0,
        },
      },
      { id: 'g', value: 'z^2', display: { 'complex-field-mag-contour-opacity': 0 } },
      {
        id: 'h',
        value: 'z^2',
        display: {
          'complex-field-coordinates': 'cartesian',
          'complex-field-im-contour-opacity': 0,
        },
      },
    ] as Cell[],
  });
  t.doesNotMatch(plot.describe('a')?.reason ?? '', /contour|fill/, 'the defaults say nothing more');
  t.match(plot.describe('b')?.reason ?? '', /; in Cartesian coordinates \(bands and contour lines/);
  t.match(
    plot.describe('c')?.reason ?? '',
    /in Cartesian coordinates .*, and no fill: only the contour lines are drawn$/
  );
  t.match(plot.describe('d')?.reason ?? '', /; with no fill: only the contour lines are drawn$/);
  t.match(plot.describe('e')?.reason ?? '', /; with no contour lines$/);
  t.match(plot.describe('g')?.reason ?? '', /; with contour lines of constant argument only$/);
  t.match(
    plot.describe('h')?.reason ?? '',
    /in Cartesian coordinates \(bands of constant real and imaginary part\), with contour lines of constant real part only$/
  );
  t.end();
});

test('2274: every removed name is a schema error that names its replacement (D47 N4)', t => {
  const removed = [
    'complex-field-grid',
    'complex-field-grid1',
    'complex-field-grid2',
    'complex-field-grid-color',
    'complex-field-grid1-color',
    'complex-field-grid2-color',
    'complex-field-grid-intensity',
    'complex-field-grid-line-width',
    'complex-field-grid-steps',
    'complex-field-grid-spacing',
    'complex-field-grid-halo',
    'complex-field-fill-opacity',
  ];
  const replacement: Record<string, RegExp> = {
    'complex-field-grid': /complex-field-coordinates|-contour-opacity/,
    'complex-field-grid1': /two cells/,
    'complex-field-grid2': /two cells/,
    'complex-field-grid-color': /complex-field-<f>-contour-color/,
    'complex-field-grid1-color': /complex-field-mag-contour-color/,
    'complex-field-grid2-color': /complex-field-phase-contour-color/,
    'complex-field-grid-intensity': /complex-field-<f>-contour-opacity/,
    'complex-field-grid-line-width': /complex-field-<f>-contour-width/,
    'complex-field-grid-steps': /is now `complex-field-octave-steps`/,
    'complex-field-grid-spacing': /complex-field-<f>-contour-spacing/,
    'complex-field-grid-halo': /complex-field-<f>-contour-halo-width/,
    'complex-field-fill-opacity': /alpha of `complex-field-color`.*withAlpha/,
  };
  for (const name of removed) t.ok(Object.hasOwn(D58_RENAMES, name), `${name}: in D58_RENAMES`);
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: removed.map((name, k) => ({
      id: `c${k}`,
      value: 'z^2',
      display: { [name]: name === 'complex-field-grid' ? false : 1 },
    })) as Cell[],
  });
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  removed.forEach((name, k) => {
    const e = errors.find(d => d.cellId === `c${k}`);
    t.equal(e?.phase, 'schema', `${name}: a schema error`);
    t.match(e?.message ?? '', replacement[name], `${name}: ${e?.message}`);
    t.ok(plot.dataLayers.has(`c${k}`), `${name}: the cell still draws`);
  });
  plot.set({
    cells: [
      { id: 'a', value: 'z^2', display: { 'complex-field-grid': 'cartesian' } },
      { id: 'b', value: 'z^2', display: { 'complex-field-grid': 'none' } },
      {
        id: 'c',
        value: 'z^2',
        display: { 'complex-field-coordinates': 'cartesian', gridReColor: '#777777' },
      },
    ] as Cell[],
  });
  const messages = plot
    .diagnostics()
    .filter(d => d.severity === 'error')
    .map(d => d.message);
  t.ok(
    messages.some(m =>
      m.includes(
        '`"complex-field-grid": "cartesian"` is now `"complex-field-coordinates": "cartesian"`'
      )
    ),
    `an old grid value names coordinates (${messages.join(' | ')})`
  );
  t.ok(
    messages.some(m => m.includes('`"complex-field-grid": "none"` is removed')),
    'grid: "none"'
  );
  t.ok(
    messages.some(m => m.includes('`"complex-field-re-contour-color": "#777777"`')),
    "gridReColor names the family the coordinates draw first (ticket 2101's message)"
  );
  t.end();
});

test('2274: no fill skips the fade pass (ticket 0506)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [{ id: 'f', value: 'z^2', display: { 'complex-field-color': 'none' } }] as Cell[],
  });
  const layer = plot.dataLayers.get('f') as unknown as { renderer: { usesLog: boolean } };
  t.equal(layer.renderer.usesLog, false, 'lines only: the log2|f| texture is not read');
  plot.set({ cells: [{ id: 'f', value: 'z^2' }] as Cell[] });
  t.equal(layer.renderer.usesLog, true, 'with the fill it is');
  t.end();
});

test('2274: a part fills the plane as a color expression, in one pass (tickets 0513, 1314)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const cells = (display: Record<string, unknown>) =>
    [
      { id: 'f', value: '(z - a) / (z + 1)', display },
      { id: 'a', value: 'a := 1', slider: { min: -1, max: 2 } },
    ] as Cell[];
  plot.set({
    cells: cells({
      'complex-field-coordinates': 'cartesian',
      'complex-field-color': "colormap(normalize(im(@value), -2, a + 1), 'coolwarm')",
      'complex-field-shading-strength': 0,
    }),
  });
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  t.equal(lastUniforms(log)[FILL], 5, 'the color expression: 5');
  t.notOk(drawn(log).includes('rangeMain'), 'both ends written: no range pass');
  t.notOk(drawn(log).includes('fn cm_colormap('), 'and no COLORMAP_WGSL');
  t.deepEqual(
    contour(lastUniforms(log), 0).opacity,
    Math.fround(0.2),
    'the lines keep their 0.2 over an unshaded fill: no "auto" (D58 P2.1)'
  );
  plot.setValue('a', 0);
  t.equal(log.shaders.length, shaders, 'a slider in an end builds no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('2683: a selected field has a trace of the selection’s halo along its contours', t => {
  const own = {
    color: [0, 0, 0, 1],
    width: 1,
    opacity: 0.4,
    haloWidth: 0,
    haloColor: [1, 1, 1, 1],
    spacing: 3,
  };
  const mark = { width: 6, color: [1, 0.8, 0, 1] as const, member: 'all' as const };
  const on = markedContour(own, mark);
  t.ok(on.haloWidth > 0 && on.haloWidth < 6, 'narrower than round a curve');
  const faint = on.haloColor[3] * own.opacity;
  t.ok(faint > 0 && faint < 0.2, 'and faint');
  const light = { ...own, opacity: 0.2 };
  t.ok(
    Math.abs(markedContour(light, mark).haloColor[3] * light.opacity - faint) < 1e-9,
    'as faint whatever the contours’ opacity'
  );
  t.equal(markedContour(own, { ...mark, member: null }), own, 'none when it is not selected');
  const halo = { ...own, haloWidth: 2 };
  t.equal(markedContour(halo, mark), halo, 'a halo of its own stays');
  const none = { ...own, opacity: 0 };
  t.equal(markedContour(none, mark), none, 'and no contours, no halo');
  t.end();
});
