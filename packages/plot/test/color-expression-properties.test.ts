/**
 * Ticket 2065 (D40 C6): every color property that is one color for the
 * whole drawing takes a color expression, constant or reading sliders.
 * Plot computes it on the CPU (`evaluator.color`) and gives the layer a
 * CSS string where a CSS color goes today, so a slider moves it through
 * the display-only update: no stage, no shader, no pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts, with the text renderer of
 * text-drawing.test.ts and a typesetter that typesets a square per
 * character.
 */

import './renderers.js';
import test from 'tape';
import { LIMITS, limitMessage, type CellInput, type ProgramInput } from '@versiera/core/analysis';
import { mapColor } from '@versiera/core/color';
import { DISPLAY_PROPERTIES, parseColor } from '../src/declarative/display.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Display, Layer, LayerUpdateContext } from '../src/declarative/layer.js';
import type { Cell, PlotDefinition } from '../src/declarative/spec.js';
import type { Plot } from '../src/declarative/plot.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import type { TexOutline, TexTypesetter } from '../src/render/tex-outline.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

type Stubbed = Plot & Internals;

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  fontSize: 32,
  fieldRange: 4,
  glyphs: new Map([...'abcdefghijklmnopqrstuvwxyz0123456789'].map(c => [c, glyph])),
} as unknown as FontAtlas;

const typesetter: TexTypesetter = {
  typeset(src: string): Promise<TexOutline> {
    const parts = [...src].map((_, k) => ({
      segments: new Float32Array([k, 0, k + 1, 0, k + 1, 1, k, 1]),
      bbox: [k, 0, k + 1, 1] as const,
    }));
    return Promise.resolve({ parts, width: src.length, ascent: 0.7, descent: 0.2 });
  },
};

/** A plot on the stub device, with a text renderer and a typesetter. */
function setUp(definition: PlotDefinition | Cell[]): { plot: Stubbed; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  const services = (plot as unknown as { services: Record<string, unknown> }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device as GPUDevice, 'bgra8unorm', atlas),
  };
  services.tex = typesetter;
  plot.set(Array.isArray(definition) ? { cells: definition } : definition);
  return { plot, log };
}

const slider = (name: string, value: number, min = 0, max = 1): Cell => ({
  id: name,
  value: `${name} := ${value}`,
  slider: { min, max },
});
const input = (plot: Stubbed, id = 'c'): CellInput | undefined =>
  (plot as unknown as { programInput: ProgramInput }).programInput.cells.find(c => c.id === id);
const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

/**
 * Record what the layer of cell `id` receives from now on: each update's
 * display, and whether any update carried a stage or any rerun came.
 */
function watch(plot: Stubbed, id = 'c'): { displays: Display[]; stages: number; reruns: number } {
  const layer = plot.dataLayers.get(id) as Layer & {
    update(c: LayerUpdateContext): void;
    rerun?(...a: unknown[]): void;
  };
  const seen = { displays: [] as Display[], stages: 0, reruns: 0 };
  const update = layer.update.bind(layer);
  layer.update = (c: LayerUpdateContext) => {
    seen.displays.push(c.display);
    if (c.stage !== undefined) seen.stages++;
    update(c);
  };
  if (layer.rerun) {
    const rerun = layer.rerun.bind(layer);
    layer.rerun = (...a: unknown[]) => {
      seen.reruns++;
      (rerun as (...b: unknown[]) => void)(...a);
    };
  }
  return seen;
}

const round = (xs: readonly number[]) => xs.map(x => Math.round(x * 1e4) / 1e4);
const rgba = (v: unknown) => round(parseColor(String(v)) ?? []);
const EXPRESSION = 'oklch(0.7, 0.15, 360 * a)';
const at = (a: number) => rgba(`oklch(0.7 0.15 ${360 * a})`);

/** The ticket's table: each property on each drawing it names. */
const ROWS: { drawing: string; value: string; key: string; extra?: Display }[] = [
  // D58 P5 (ticket 2269): the inside is `point-color`.
  { drawing: 'points', value: '{ (k, 0) : k in 0..3 }', key: 'point-color' },
  { drawing: 'circle', value: 'circle((0, 0), 1)', key: 'circle-fill-color' },
  { drawing: 'polygon', value: 'polygon([(0, 0), (1, 0), (0, 1)])', key: 'polygon-fill-color' },
  {
    drawing: 'text',
    value: "text('hi', (0, 0))",
    key: 'text-halo-color',
    extra: { 'text-halo-width': 2 },
  },
  {
    drawing: 'tex',
    value: "tex('x', (0, 0))",
    key: 'text-halo-color',
    extra: { 'text-halo-width': 2 },
  },
  { drawing: 'tex', value: "tex('x', (0, 0))", key: 'text-color' },
  // D58 P8 (ticket 2274): a contour family's color and its halo's.
  { drawing: 'complexField', value: 'z^2 - 1', key: 'complex-field-mag-contour-color' },
  { drawing: 'complexField', value: 'z^2 - 1', key: 'complex-field-phase-contour-color' },
  { drawing: 'complexField', value: 'z^2 - 1', key: 'complex-field-mag-contour-halo-color' },
];

test('2065: each color property takes a color expression at uniform rate; a slider re-runs no stage', t => {
  for (const { drawing, value, key, extra } of ROWS) {
    const what = `${drawing} ${key}`;
    const { plot, log } = setUp([
      slider('a', 0.2),
      { id: 'c', value, display: { ...extra, [key]: EXPRESSION } },
    ]);
    t.deepEqual(problems(plot), [], `${what}: no problem`);
    t.equal(plot.dataLayers.get('c')?.kind, drawing, `${what}: draws a ${drawing}`);
    t.equal(input(plot)?.display?.[key], EXPRESSION, `${what}: sent to math`);
    t.deepEqual(input(plot)?.colors, [key], `${what}: as a color`);
    const seen = watch(plot);
    const shaders = log.shaders.length;
    const pipelines = log.pipelines;
    plot.setValue('a', 0.8);
    t.deepEqual(rgba(seen.displays.at(-1)?.[key]), at(0.8), `${what}: the color at a = 0.8`);
    plot.setValue('a', 0.2);
    t.deepEqual(rgba(seen.displays.at(-1)?.[key]), at(0.2), `${what}: the color at a = 0.2`);
    t.notDeepEqual(at(0.2), at(0.8), `${what}: two different colors`);
    t.equal(seen.displays.length, 2, `${what}: one display-only update per move`);
    t.equal(seen.stages + seen.reruns, 0, `${what}: no stage re-run`);
    t.equal(log.shaders.length, shaders, `${what}: 0 shader modules`);
    t.equal(log.pipelines, pipelines, `${what}: 0 pipelines`);
  }
  t.end();
});

test('2065: the layers apply the color they receive (fill, halo, tex color, contours)', t => {
  const { plot } = setUp([
    slider('a', 0.2),
    { id: 'c', value: 'circle((0, 0), 1)', display: { 'circle-fill-color': EXPRESSION } },
    { id: 'p', value: '{ (k, 0) : k in 0..3 }', display: { 'point-color': EXPRESSION } },
    {
      id: 't',
      value: "tex('x', (0, 0))",
      display: { 'text-color': EXPRESSION, 'text-halo-width': 2, 'text-halo-color': EXPRESSION },
    },
    {
      id: 'f',
      value: 'z^2 - 1',
      display: {
        'complex-field-mag-contour-color': EXPRESSION,
        'complex-field-phase-contour-halo-color': EXPRESSION,
      },
    },
  ]);
  const circle = () =>
    (plot.dataLayers.get('c') as unknown as { shapes: { state: { fill: unknown } } }).shapes.state
      .fill;
  const tex = () =>
    (
      plot.dataLayers.get('t') as unknown as {
        style: { color: number[]; halo: { color: number[] } };
      }
    ).style;
  const contours = () =>
    (
      plot.dataLayers.get('f') as unknown as {
        fieldStyle: { contours: { color: number[]; haloColor: number[] }[] };
      }
    ).fieldStyle.contours;
  for (const a of [0.2, 0.8]) {
    plot.setValue('a', a);
    const c = at(a);
    t.deepEqual(
      round(Array.from(circle() as ArrayLike<number>)).slice(0, 3),
      c.slice(0, 3),
      `circle fill at a = ${a}`
    );
    t.deepEqual(round(tex().color).slice(0, 3), c.slice(0, 3), `tex color at a = ${a}`);
    t.deepEqual(round(tex().halo.color).slice(0, 3), c.slice(0, 3), `tex halo at a = ${a}`);
    t.deepEqual(round(contours()[0].color), c, `mag contour color at a = ${a}`);
    t.deepEqual(round(contours()[1].haloColor), c, `phase contour halo at a = ${a}`);
  }
  t.end();
});

test('2065: the keywords stay keywords and never reach math', t => {
  for (const [value, display] of [
    ['{ (k, 0) : k in 0..3 }', { 'point-color': 'none', 'point-line-width': 1 }],
    ['z^2 - 1', { 'complex-field-color': 'none' }],
  ] as const) {
    const { plot } = setUp([{ id: 'c', value, display }]);
    t.deepEqual(problems(plot), [], `${JSON.stringify(display)}: no problem`);
    t.equal(input(plot)?.display, undefined, `${JSON.stringify(display)}: nothing sent to math`);
  }
  t.end();
});

test('2065: a defined color name alone fills with that color (ticket 2053)', t => {
  const { plot } = setUp([
    { id: 'warm', value: "warm := color('#f80')" },
    { id: 'c', value: 'circle((0, 0), 1)', display: { 'circle-fill-color': 'warm' } },
  ]);
  t.deepEqual(problems(plot), [], 'no problem');
  t.equal(input(plot)?.display?.['circle-fill-color'], 'warm', 'sent to math');
  const fill = (plot.dataLayers.get('c') as unknown as { shapes: { state: { fill: number[] } } })
    .shapes.state.fill;
  t.deepEqual(round(Array.from(fill)).slice(0, 3), round([1, 0x88 / 255, 0]), 'filled with #f80');
  t.end();
});

test('2065: an expression in a key the drawing does not have says it does not apply', t => {
  const value = 'y = sin(x)';
  const { plot } = setUp([
    slider('a', 0.2),
    { id: 'c', value, display: { 'circle-fill-color': EXPRESSION } },
  ]);
  const atFill = plot
    .diagnostics()
    .filter(d => d.path?.[2] === 'display' && d.path?.[3] === 'circle-fill-color');
  t.equal(atFill.length, 1, 'one diagnostic at the property');
  t.equal(atFill[0]?.code, 'display-not-applicable', 'the ordinary one');
  t.match(
    atFill[0]?.message ?? '',
    /^`circle-fill-color` does not apply to an explicit curve, only to /,
    'its text'
  );
  t.notOk(
    plot.diagnostics().some(d => d.code === 'not-supported'),
    'not the limit, nothing from math'
  );
  const css = setUp([{ id: 'c', value, display: { 'circle-fill-color': 'red' } }]);
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.path?.[3] === 'circle-fill-color')
      .map(d => [d.severity, d.message]),
    css.plot
      .diagnostics()
      .filter(d => d.path?.[3] === 'circle-fill-color')
      .map(d => [d.severity, d.message]),
    'what a CSS color there gets'
  );
  t.end();
});

test("2065: a set's own color as an expression is no limit (ticket 2064)", t => {
  const { plot } = setUp([
    {
      id: 'c',
      value: '{ (k, 0) : k in 0..3 }',
      display: { 'point-color': "colormap(k / 3, 'viridis')" },
    },
  ]);
  const at = plot
    .diagnostics()
    .filter(d => d.path?.[2] === 'display' && d.path?.[3] === 'point-color');
  t.deepEqual(
    at.filter(d => d.code === 'not-supported'),
    [],
    'no not-supported diagnostic on the cell'
  );
  t.end();
});

test('2065: an undefined color warns, and the layer gets no such key (fill, contour color)', t => {
  for (const [value, key] of [
    ['circle((0, 0), 1)', 'circle-fill-color'],
    ['z^2 - 1', 'complex-field-mag-contour-color'],
  ] as const) {
    const { plot } = setUp([
      slider('a', -1, -1, 1),
      { id: 'c', value, display: { [key]: 'oklch(0.7, 0.15, sqrt(a))' } },
    ]);
    const p = problems(plot);
    t.equal(p.length, 1, `${key}: one problem`);
    t.equal(p[0]?.severity, 'warning', `${key}: a warning`);
    t.match(
      p[0]?.message ?? '',
      new RegExp(`^\`${key}\` is undefined at a = `),
      `${key}: its text`
    );
    const layer = plot.dataLayers.get('c') as unknown as { display: Display };
    // The cascade's next value: the declared default.
    t.equal(
      layer.display[key],
      key === 'circle-fill-color' ? '#1f77b4' : '#000000',
      `${key}: the declared default`
    );
    const seen = watch(plot);
    plot.setValue('a', 0.25);
    t.deepEqual(problems(plot), [], `${key}: defined again, no warning`);
    t.ok(parseColor(String(seen.displays.at(-1)?.[key])), `${key}: a color again`);
  }
  t.end();
});

test('2065: a color that varies per sample warns, and the layer gets no such key', t => {
  for (const [value, key, expression] of [
    // A halo's color is one for the whole drawing (D58 P8, ticket 2274).
    ['z^2 - 1', 'complex-field-mag-contour-halo-color', "colormap(re(@value), 'viridis')"],
  ] as const) {
    const { plot } = setUp([slider('a', 0.2), { id: 'c', value, display: { [key]: expression } }]);
    const p = problems(plot).filter(d => d.path?.[3] === key);
    t.equal(p.length, 1, `${key}: one problem`);
    t.equal(p[0]?.code, 'display-not-per-sample', `${key}: display-not-per-sample`);
    plot.setValue('a', 0.5);
    const layer = plot.dataLayers.get('c') as unknown as { display: Display };
    t.equal(layer.display[key], '#ffffff', `${key}: the theme's default, not a stale color`);
  }
  t.end();
});

// ---- ticket 2068: a plot-level color expression folds once, from constants ----

/**
 * The display the plot resolves for cell `id`: the cascade (cell ▷ plot
 * ▷ the style's defaults), as `applyDisplayUpdate` gives it to the layer.
 */
const layerDisplay = (plot: Stubbed, id = 'c'): Display => {
  const p = plot as unknown as {
    currentResolutions: { cell: { id: string }; drawing: { kind: string } | null }[];
    live: { input?: { display?: Display } };
    cellDisplay(cell: unknown, kind: string): Display | undefined;
    displayFor(
      id: string,
      kind: string,
      plotDisplay: Display | undefined,
      cellDisplay: Display | undefined
    ): { display: Display };
  };
  const res = p.currentResolutions.find(r => r.cell.id === id);
  if (!res?.drawing) throw new Error(`${id} draws nothing`);
  const kind = res.drawing.kind;
  return p.displayFor(id, kind, p.live.input?.display, p.cellDisplay(res.cell, kind)).display;
};
const atDisplay = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.path?.[0] === 'display');
const close = (t: test.Test, a: unknown, b: unknown, what: string) => {
  const x = parseColor(String(a));
  const y = parseColor(String(b));
  t.ok(
    x !== null && y !== null && x.every((v, k) => Math.abs(v - y[k]) < 1e-6),
    `${what}: ${String(a)} is ${String(b)}`
  );
};

/** `colormap(0.3, 'viridis')` as CSS, from the library function. */
const VIRIDIS_03 = ((c: readonly number[]) => `color(srgb ${c[0]} ${c[1]} ${c[2]} / ${c[3]})`)(
  mapColor('viridis', 0.3) ?? []
);

/** A cell for each drawing, and the color property the plot level gives it. */
const PLOT_LEVEL: { value: string; key: string }[] = [
  { value: 'y = sin(x)', key: 'line-color' },
  { value: 'circle((0, 0), 1)', key: 'circle-fill-color' },
  { value: 'z^2 - 1', key: 'complex-field-mag-contour-color' },
];

test('2068: a plot-level color expression folds to the color its CSS twin gives', t => {
  for (const { value, key } of PLOT_LEVEL) {
    const folded = setUp({
      display: { [key]: 'oklch(0.7, 0.15, 30)' },
      cells: [{ id: 'c', value }],
    }).plot;
    const twin = setUp({
      display: { [key]: 'oklch(0.7 0.15 30)' },
      cells: [{ id: 'c', value }],
    }).plot;
    t.deepEqual(problems(folded), [], `${key}: no diagnostic`);
    close(t, layerDisplay(folded)[key], layerDisplay(twin)[key], `${key} on ${value}`);
    t.equal(
      folded.snapshot().display?.[key],
      'oklch(0.7, 0.15, 30)',
      `${key}: snapshot() keeps the text`
    );
  }
  t.end();
});

test("2068: a cell's own color is not affected by the plot-level one", t => {
  const { plot } = setUp({
    display: { 'line-color': "colormap(0.3, 'viridis')" },
    cells: [
      slider('a', 0.2),
      { id: 'c', value: 'y = sin(x)' },
      { id: 'd', value: 'y = cos(x)', display: { 'line-color': 'tomato' } },
      { id: 'e', value: 'y = x', display: { 'line-color': EXPRESSION } },
    ],
  });
  t.deepEqual(problems(plot), [], 'no diagnostic');
  close(t, layerDisplay(plot, 'c')['line-color'], VIRIDIS_03, 'the inherited color');
  close(t, layerDisplay(plot, 'd')['line-color'], 'tomato', 'a CSS color of its own');
  t.deepEqual(rgba(layerDisplay(plot, 'e')['line-color']), at(0.2), 'an expression of its own');
  t.end();
});

test('2068: a plot-level color that is not a color is one schema error, and the default applies', t => {
  const rows: [string, string, string][] = [
    [
      'line-color',
      '2 * i',
      '`line-color` takes a color, or a real number for a gray, and `2 * i` is complex; try ' +
        '`phaseChrome(2 * i)` or `colormap(normalize(abs(2 * i)))`',
    ],
    [
      'circle-fill-color',
      'rgb(0 / 0, 0, 0)',
      '`circle-fill-color`: `rgb(0 / 0, 0, 0)` is not a color: one of its numbers is not finite',
    ],
  ];
  for (const [key, src, message] of rows) {
    const cells: Cell[] = [
      slider('a', 0.2),
      { id: 'c', value: key === 'circle-fill-color' ? 'circle((0, 0), 1)' : 'y = sin(x)' },
    ];
    const { plot } = setUp({ display: { [key]: src }, cells });
    const bare = setUp({ cells }).plot;
    t.deepEqual(
      atDisplay(plot),
      [{ severity: 'error', phase: 'schema', message, path: ['display', key] }],
      `${src}: one schema error`
    );
    t.deepEqual(
      problems(plot).filter(d => d.path?.[0] !== 'display'),
      problems(bare),
      `${src}: nothing else`
    );
    t.equal(layerDisplay(plot)[key], layerDisplay(bare)[key], `${src}: the declared default`);
  }
  t.end();
});

test('2277: a plot-level color that reads a name is that color written on the cell (D58 P11)', t => {
  const rows: [string, string, string][] = [
    ['line-color', "colormap(a, 'viridis')", 'y = sin(x)'],
    ['line-color', "colormap(x / 4, 'viridis')", 'y = sin(x)'],
    ['line-color', `oklch(0.7, 0.15, 30 * y)`, 'y = sin(x)'],
    ['line-color', 'accent', 'y = sin(x)'],
    ['line-color', "colormap(@value, 'viridis')", 'y = sin(x)'],
    ['line-color', 'oklch(0.7, 0.15, 30 * z)', 'y = sin(x)'],
    ['line-color', 'oklch(0.7, 0.15, @height)', 'y = sin(x)'],
    ['circle-fill-color', "colormap(centered(a), 'viridis')", 'circle((0, 0), 1)'],
  ];
  for (const [key, src, value] of rows) {
    const cells = (display?: Record<string, string>): Cell[] => [
      slider('a', 0.2),
      { id: 'accent', value: "accent := color('tomato')" },
      { id: 'c', value, ...(display ? { display } : {}) } as Cell,
    ];
    const { plot } = setUp({ display: { [key]: src }, cells: cells() });
    const own = setUp({ cells: cells({ [key]: src }) }).plot;
    t.deepEqual(
      layerDisplay(plot)[key],
      layerDisplay(own)[key],
      `${src}: the display the cell has when it writes it`
    );
    const ownAtKey = problems(own).filter(d => d.path?.[3] === key);
    const atPlot = atDisplay(plot);
    if (ownAtKey.some(d => d.severity === 'error')) {
      t.equal(atPlot.length, 1, `${src}: where it fails on the cell, one diagnostic`);
      t.equal(atPlot[0]?.severity, 'warning', `${src}: a warning`);
      t.match(
        atPlot[0]?.message ?? '',
        /does not apply to 1 cell \(`c`\)/,
        `${src}: names the count`
      );
    } else {
      t.deepEqual(atPlot, [], `${src}: no diagnostic at the plot level`);
    }
    t.deepEqual(
      problems(plot).filter(d => d.path?.[0] !== 'display'),
      problems(own).filter(d => d.path?.[3] !== key),
      `${src}: nothing at the cell`
    );
  }
  t.end();
});

test('2277: a host value or a slider at the plot level is inherited; in a view it is not', t => {
  const cells: Cell[] = [slider('a', 0.2), { id: 'c', value: 'y = sin(x)' }];
  const view = (name: string) => limitMessage('view-host-value', `\`${name}\``);
  for (const name of ['@height', '@width', 'a']) {
    for (const display of [
      { 'line-color': `oklch(0.7, 0.15, 30 * ${name})` },
      { 'line-width': `${name} / 200` },
    ]) {
      const { plot } = setUp({ display, cells });
      t.deepEqual(problems(plot), [], `${JSON.stringify(display)}: no diagnostic`);
    }
    const { plot } = setUp({ view: { 'x-range': [0, `${name} / 100`] }, cells });
    const at = plot.diagnostics().filter(d => d.path?.[0] === 'view');
    t.equal(at.length, 1, `${name} in the view: one diagnostic`);
    if (name === 'a') {
      t.match(at[0]?.message ?? '', /^`a` is not defined here/, 'a slider: the plain error');
    } else {
      t.equal(at[0]?.message, view(name), `${name}: the view's limit`);
      t.equal(at[0]?.code, 'not-supported', `${name}: not-supported`);
    }
  }
  t.end();
});

test('2068: a CSS color, auto and a misspelling at the plot level are as before', t => {
  const cells: Cell[] = [{ id: 'c', value: 'y = sin(x)' }];
  for (const color of ['tomato', '#f80', 'oklch(0.7 0.15 250 / 50%)']) {
    const { plot } = setUp({ display: { 'line-color': color }, cells });
    t.deepEqual(problems(plot), [], `${color}: no diagnostic`);
    t.equal(layerDisplay(plot)['line-color'], color, `${color}: given to the layer as written`);
  }
  const auto = setUp({ display: { 'line-color': 'auto' }, cells }).plot;
  // The plot-level `color` takes no `auto` (the schema's error, as before
  // this ticket); nor, since D58 P6 (ticket 2270), does a circle's fill.
  t.deepEqual(
    atDisplay(auto).map(d => d.message),
    ['`line-color`: `auto` is not a color'],
    'color auto: the schema error'
  );
  const fillAuto = setUp({
    display: { 'circle-fill-color': 'auto' },
    cells: [{ id: 'c', value: 'circle((0, 0), 1)' }],
  }).plot;
  t.deepEqual(
    problems(fillAuto).map(d => d.path),
    [['display', 'circle-fill-color']],
    'fill auto: a schema error at the plot level (D58 P6)'
  );
  t.equal(
    layerDisplay(auto)['line-color'],
    layerDisplay(setUp({ cells }).plot)['line-color'],
    'auto: the default'
  );
  const typo = atDisplay(setUp({ display: { 'line-color': 'tomatoe' }, cells }).plot);
  t.equal(typo.length, 1, 'tomatoe: one diagnostic');
  t.match(typo[0]?.message ?? '', /did you mean .*tomato/i, 'tomatoe: did you mean');
  t.notOk(
    Object.values(LIMITS).some(l => l.ticket === 2068),
    'no limit names ticket 2068'
  );
  t.end();
});

test('2068: a heatmap and a complex field under a folded plot-level color draw as under its CSS', t => {
  for (const [value, key] of [
    ['x * y', 'scalar-field-color'],
    ['z^2 - 1', 'complex-field-color'],
  ]) {
    const folded = setUp({
      display: { [key]: "colormap(0.3, 'viridis')" },
      cells: [{ id: 'c', value }],
    });
    const twin = setUp({ display: { [key]: VIRIDIS_03 }, cells: [{ id: 'c', value }] });
    t.deepEqual(problems(folded.plot), [], `${value}: no diagnostic`);
    t.deepEqual(layerDisplay(folded.plot), layerDisplay(twin.plot), `${value}: the same display`);
    t.deepEqual(
      input(folded.plot)?.colorDefaults,
      input(twin.plot)?.colorDefaults,
      `${value}: the same defaults handed to math`
    );
  }
  t.end();
});

test('2065: describe(id, { colors: true }) describes a fill written as an expression (ticket 1983)', t => {
  const { plot } = setUp([
    slider('a', 0.2),
    {
      id: 'c',
      value: 'circle((0, 0), 1)',
      display: { 'circle-fill-color': "colormap(a, 'viridis')" },
    },
  ]);
  const fill = plot.describe('c', { colors: true })?.colors?.['circle-fill-color'];
  t.equal(fill?.kind, 'map', 'a map');
  if (fill?.kind === 'map') t.deepEqual([fill.name, fill.t.text], ['viridis', 'a']);
  t.end();
});

/**
 * A color property that does not take an expression yet, and the ticket
 * that gives it one. A new color property must join one list or the
 * other.
 */
const NOT_YET: Record<string, number> = {
  'points point-color': 2064,
  'circle circle-line-color': 2064,
  'polygon polygon-line-color': 2064,
  'segment line-color': 2064,
  'polyline line-color': 2064,
  'text text-color': 2064,
};

test('2065: every color property takes an expression, or names the ticket that gives it one', t => {
  const missing: string[] = [];
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      if (p.type !== 'color' || p.expression === true) continue;
      const name = `${d.kind} ${p.name}`;
      if (NOT_YET[name] === undefined) missing.push(name);
    }
  }
  t.deepEqual(missing, [], 'no color property is left out silently');
  t.end();
});
