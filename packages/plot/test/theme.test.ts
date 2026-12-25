/**
 * Ticket 0312, D62: the plot's style and themes. Style checking ("did you
 * mean"), merging and precedence (default theme ▷ host ▷ definition),
 * the color scheme, the built-in themes, the default line colors in the display
 * cascade, and the GPU check: a theme or style change writes buffers
 * and builds no shader module or pipeline, counted with the device
 * stand-in from ticket 0248's test (complex-field-slider-uniforms.test.ts).
 */

import './renderers.js';
import test from 'tape';
import { COLOR_MAPS } from '@versiera/core/color';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { AxesBackgroundLayer, AxesForegroundLayer } from '../src/declarative/axes-layer.js';
import { resolveDisplay, parseColor, DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import { parsePlotSpecParts } from '../src/declarative/spec.js';
import {
  DEFAULT_STYLE,
  STYLE_SCHEMA,
  checkStyle,
  THEMES,
  THEME_NAMES,
  isColorSchemeSetting,
  parseStyle,
  resolveColorScheme,
  resolveStyle,
  themeOf,
  themeStyle,
  stylePaths,
  styleValue,
  themeDisplayDefaults,
  D47_STYLE_RENAMES,
} from '../src/declarative/theme.js';
import type { Cell } from '../src/declarative/spec.js';
import { axisMargins } from '../src/render/axes/layout.js';
import { legendMetrics } from '../src/plot-types/scalar-field.js';
import { PLOT_LABEL_SIZE } from '../src/declarative/theme.js';
import type { TextRenderer, TextSpanOptions } from '../src/render/webgpu/text-renderer.js';
import { makePlot } from './make-plot.js';

const g = globalThis as Record<string, unknown>;

// ---- style values ----

test('theme — color scheme option values (D62 T0)', t => {
  for (const v of ['light', 'dark', 'auto']) t.ok(isColorSchemeSetting(v), `${v} is a scheme`);
  for (const v of ['Dark', '', null, undefined, 1, 'default']) {
    t.notOk(isColorSchemeSetting(v), `${v} is not`);
  }
  t.equal(resolveColorScheme('dark'), 'dark', 'dark is dark');
  t.equal(resolveColorScheme('auto'), 'light', 'auto without matchMedia is light');
  const saved = g.matchMedia;
  g.matchMedia = (q: string) => ({ matches: q === '(prefers-color-scheme: dark)' });
  t.equal(resolveColorScheme('auto'), 'dark', 'auto follows prefers-color-scheme');
  g.matchMedia = saved;
  t.end();
});

test('theme — the default style is complete and valid in both schemes', t => {
  const paths = stylePaths();
  t.ok(paths.length >= 25, `${paths.length} style properties`);
  for (const name of ['light', 'dark'] as const) {
    const { style, problems } = checkStyle(DEFAULT_STYLE[name]);
    t.deepEqual(problems, [], `${name}: checks clean`);
    t.deepEqual(style, DEFAULT_STYLE[name], `${name}: nothing dropped`);
    for (const [path] of paths) {
      t.notEqual(styleValue(DEFAULT_STYLE[name], path), undefined, `${name}: ${path} set`);
    }
    t.deepEqual(
      Object.keys(DEFAULT_STYLE[name]),
      Object.keys(STYLE_SCHEMA),
      `${name}: every key, in order`
    );
  }
  t.equal(
    DEFAULT_STYLE.light['line-colors'][0],
    '#1f77b4',
    'light color 1 is the declared color default'
  );
  t.end();
});

test('theme — the style is one flat object of kebab-case keys (D47, ticket 1106)', t => {
  for (const [key, leaf] of stylePaths()) {
    t.ok(/^[a-z]+(-[a-z0-9]+)*$/.test(key), `${key} is kebab-case`);
    t.equal(typeof leaf.type, 'string', `${key} is a leaf, not a group`);
  }
  t.end();
});

test('theme — every style key before D47 is an error that names its flat key (ticket 1106)', t => {
  for (const [dotted, now] of Object.entries(D47_STYLE_RENAMES)) {
    const parts = dotted.split('.');
    const value = styleValue(DEFAULT_STYLE.light, now ?? 'line-colors');
    let input: unknown = value;
    for (const k of [...parts].reverse()) input = { [k]: input };
    const { style, problems } = checkStyle(input);
    t.equal(problems.length, 1, `${dotted}: one problem`);
    t.deepEqual(problems[0]?.path, parts, `${dotted}: at its path`);
    if (now === null) {
      t.match(problems[0]?.message ?? '', /`line-width`/, `${dotted}: names line-width`);
    } else {
      t.ok(problems[0]?.message.includes(`\`${now}\``), `${dotted}: names \`${now}\``);
    }
    t.deepEqual(style, {}, `${dotted}: nothing is applied`);
  }
  // A group written empty.
  const { problems } = checkStyle({ grid: {} });
  t.deepEqual(
    problems.map(p => p.path.join('.')),
    ['grid'],
    'an empty group is reported'
  );
  t.end();
});

test('theme — checkStyle reports unknown keys with did-you-mean and bad values', t => {
  const { style, problems } = checkStyle({
    'grid-majr-color': 'red',
    'grid-minor-visible': 'yes',
    'grid-minor-subdivisions': 2.5,
    'label-size': 11,
    'label-colr': 'red',
    'label-halo-width': -1,
    'line-colors': [],
    background: 'nope',
    shadow: 1,
  });
  const at = (path: string): string | undefined =>
    problems.find(p => p.path.join('.') === path)?.message;
  t.match(
    at('grid-majr-color') ?? '',
    /did you mean `grid-major-color`/,
    'a misspelled key suggests the right one'
  );
  t.match(at('label-colr') ?? '', /did you mean `label-color`/, 'colr → color');
  t.match(at('shadow') ?? '', /unknown style key/, 'an unknown top-level key');
  t.match(at('grid-minor-visible') ?? '', /true or false/, 'a bad boolean');
  t.match(at('grid-minor-subdivisions') ?? '', /whole number/, 'not an integer');
  t.match(at('label-halo-width') ?? '', /at least 0/, 'below the minimum');
  t.match(at('line-colors') ?? '', /non-empty list/, 'an empty color list');
  t.match(at('background') ?? '', /`nope` is not a color$/, 'a bad color word');
  t.equal(problems.length, 8, 'eight problems');
  t.deepEqual(style, { 'label-size': 11 }, 'the valid parts are kept');
  t.deepEqual(
    checkStyle('dark').problems[0]?.message,
    'expected an object, got "dark"',
    'not an object'
  );
  t.end();
});

test('theme — a style color may be written in any CSS notation (ticket 1980)', t => {
  const { style, problems } = checkStyle({
    background: 'oklch(0.98 0.01 250)',
    'grid-major-color': 'rgb(0 0 0 / 20%)',
    'label-color': 'hsl(220, 20%, 30%)',
    'line-colors': ['lab(54 81 70)', 'color(display-p3 0.2 0.5 0.9)', 'hwb(120 0% 50%)'],
  });
  t.deepEqual(problems, [], 'every notation is read');
  t.equal(style.background, 'oklch(0.98 0.01 250)', 'and kept as written');
  t.match(
    checkStyle({ 'label-color': 'tomatoe' }).problems[0]?.message ?? '',
    /did you mean `tomato`/,
    'a misspelled name suggests the right one'
  );
  t.end();
});

test('theme — overrides merge in order', t => {
  const host = {
    background: '#123456',
    'grid-minor-visible': true,
    'line-colors': ['#ffffff'],
  };
  const definition = { 'grid-major-width': 2, 'label-halo-width': 3 };
  const light = resolveStyle('light', host, definition);
  t.equal(light.background, '#123456', 'top-level key applies to light');
  t.equal(light['grid-minor-visible'], true, 'a key merges');
  t.equal(
    light['grid-minor-color'],
    DEFAULT_STYLE.light['grid-minor-color'],
    'the others keep the theme'
  );
  t.equal(light['grid-major-width'], 2, 'the definition layer applies');
  t.equal(light['label-halo-color'], DEFAULT_STYLE.light['label-halo-color'], 'halo color kept');
  t.deepEqual(light['line-colors'], ['#ffffff'], 'a color list is replaced whole');
  const dark = resolveStyle('dark', host, definition);
  t.equal(dark.background, '#123456', 'in dark too');
  t.equal(
    dark['grid-minor-color'],
    DEFAULT_STYLE.dark['grid-minor-color'],
    'over the dark default'
  );
  t.equal(
    resolveStyle('dark', host, { background: '#abcdef' }).background,
    '#abcdef',
    'the definition wins over the host'
  );
  t.deepEqual(resolveStyle('light'), DEFAULT_STYLE.light, 'no layers: the theme');
  t.notEqual(resolveStyle('light'), DEFAULT_STYLE.light, 'a copy, never the theme itself');
  t.end();
});

test('theme — curve colors sit between plot display and declared default', t => {
  const dark = parseStyle(resolveStyle('dark'), 'dark');
  const defaults = themeDisplayDefaults(dark, 'explicit2D', 1);
  t.deepEqual(
    defaults,
    { 'line-color': DEFAULT_STYLE.dark['line-colors'][1], 'line-halo-color': '#16181d' },
    "the 2nd color, and the halo's is the theme's background (ticket 2268)"
  );
  t.equal(
    themeDisplayDefaults(dark, 'explicit2D', 6)?.['line-color'],
    DEFAULT_STYLE.dark['line-colors'][0],
    'cycles'
  );
  t.deepEqual(
    themeDisplayDefaults(dark, 'circle', 0),
    {
      'circle-line-color': DEFAULT_STYLE.dark['line-colors'][0],
      'circle-fill-color': DEFAULT_STYLE.dark['line-colors'][0],
      'circle-line-halo-color': '#16181d',
    },
    'a shape takes a color for its outline and its fill, by their own names'
  );
  t.deepEqual(
    themeDisplayDefaults(dark, 'complexField', 0),
    Object.fromEntries(
      ['mag', 'phase', 're', 'im'].map(f => [`complex-field-${f}-contour-halo-color`, '#16181d'])
    ),
    "a complex field: no palette color; each contour family's halo in the background (ticket 2274)"
  );
  const resolve = (plot?: object, cell?: object) =>
    resolveDisplay('explicit2D', plot as never, cell as never, defaults).display;
  t.equal(
    resolve()['line-color'],
    DEFAULT_STYLE.dark['line-colors'][1],
    'no display: the style color'
  );
  t.equal(resolve()['line-width'], 2, 'and the declared width');
  t.equal(resolve({ 'line-width': 3 })['line-width'], 3, 'the plot-level line-width (ticket 1106)');
  t.equal(resolve({ 'line-color': 'orange' })['line-color'], 'orange', 'a plot color wins');
  t.equal(
    resolve({ 'line-color': 'orange' }, { 'line-color': '#00f' })['line-color'],
    '#00f',
    'a cell color wins'
  );
  t.equal(resolve(undefined, { 'line-width': 1 })['line-width'], 1, 'a cell line-width wins');
  t.end();
});

test('theme — a definition style is checked; problems are diagnostics', t => {
  const { spec, problems: diagnostics } = parsePlotSpecParts({
    cells: [],
    style: { 'grid-minor-visible': true, 'grid-minor-colr': 'red', 'label-size': 'big' },
  });
  t.deepEqual(spec.style, { 'grid-minor-visible': true }, 'the valid part is kept');
  const paths = diagnostics.map(d => d.path.join('.'));
  t.ok(paths.includes('style.grid-minor-colr'), 'the unknown key, at its path');
  t.ok(paths.includes('style.label-size'), 'the bad value, at its path');
  t.ok(
    diagnostics.some(d => /did you mean `grid-minor-color`/.test(d.message)),
    'with did-you-mean'
  );
  t.end();
});

// ---- the plot, on a counting device ----

interface Counts {
  shaders: number;
  pipelines: number;
}

function countingDevice(counts: Counts): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  const device: Record<string, unknown> = {
    createShaderModule: () => {
      counts.shaders++;
      return proxy;
    },
    createRenderPipeline: () => {
      counts.pipelines++;
      return proxy;
    },
    createBuffer: () => ({ destroy: () => {} }),
    queue: { writeBuffer: () => {}, submit: () => {}, writeTexture: () => {} },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

interface Internals {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
  axesBackground: AxesBackgroundLayer;
  axesForeground: AxesForegroundLayer;
  resolvedStyle: { background: number[] };
}

/** Text spans as created, with their style kept current by the setters. */
interface FakeSpan {
  text: string;
  color: number[];
  strokeColor: number[];
  strokeWidth: number;
  fontSize: number;
}

function stubPlot(counts: Counts, spans: FakeSpan[]): Plot & Internals {
  const text = {
    measureText: (s: string, size: number) => ({ width: 0.5 * size * s.length }),
    createSpan: (o: TextSpanOptions) => {
      const span: FakeSpan = {
        text: o.text,
        color: [...(o.color ?? [])],
        strokeColor: [...(o.strokeColor ?? [])],
        strokeWidth: o.strokeWidth ?? 0,
        fontSize: o.fontSize ?? 0,
      };
      spans.push(span);
      return {
        destroy: () => spans.splice(spans.indexOf(span), 1),
        setColor: (c: number[]) => (span.color = [...c]),
        setStrokeColor: (c: number[]) => (span.strokeColor = [...c]),
        setStrokeWidth: (w: number) => (span.strokeWidth = w),
        setFontSize: (f: number) => (span.fontSize = f),
      };
    },
    draw: () => {},
  };
  const plot = makePlot<Internals & { view: View }>({
    device: countingDevice(counts),
    text: text as unknown as TextRenderer,
    axes: true,
    view: { center: [0, 0], xWidth: 2, yHeight: undefined, aspect: undefined },
  });
  plot.axesBackground.setView(plot.view);
  plot.axesForeground.setView(plot.view);
  return plot;
}

const colorOf = (plot: Internals, id: string): number[] =>
  (plot.dataLayers.get(id) as { currentColor: number[] }).currentColor;
const widthOf = (plot: Internals, id: string): number =>
  (plot.dataLayers.get(id) as { renderer: { lineWidthCss: number } }).renderer.lineWidthCss;
const rgba = (c: string): number[] => parseColor(c)!;

test('theme — theme and style changes build no shader module or pipeline', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const spans: FakeSpan[] = [];
  const plot = stubPlot(counts, spans);
  plot.setColorScheme('light'); // what the constructor does
  plot.set({
    cells: [
      { id: 'f', value: '(z - 1) / (z + 1)' },
      { id: 'e', value: 'y = 2', display: { 'line-color': 'gray' } },
      { id: 'a', value: 'y = sin(x)' },
      { id: 'b', value: 'y = cos(x)' },
      { id: 'c', value: 'y = x', display: { 'line-color': '#ff00ff', 'line-width': 4 } },
    ] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.ok(counts.shaders > 0 && counts.pipelines > 0, 'set built shaders and pipelines');
  t.deepEqual(
    colorOf(plot, 'a'),
    rgba(DEFAULT_STYLE.light['line-colors'][2]),
    'light: a is themeColor(@cell), the third cell that draws (the field and the gray line count)'
  );
  t.deepEqual(
    colorOf(plot, 'b'),
    rgba(DEFAULT_STYLE.light['line-colors'][3]),
    'light: b, the fourth'
  );
  t.ok(spans.length > 0, 'tick labels exist');
  t.deepEqual(spans[0].color, rgba(DEFAULT_STYLE.light['label-color']), 'light labels');

  const before = { ...counts };
  const layers = [...plot.dataLayers.values()];
  for (let k = 0; k < 10; k++) {
    plot.setColorScheme(k % 2 === 0 ? 'dark' : 'light');
  }
  plot.setColorScheme('dark');
  t.equal(plot.colorScheme, 'dark', 'the theme is dark');
  t.deepEqual(counts, before, '11 theme switches build no shader module or pipeline');
  t.deepEqual([...plot.dataLayers.values()], layers, 'every layer is kept');
  t.deepEqual(colorOf(plot, 'a'), rgba(DEFAULT_STYLE.dark['line-colors'][2]), 'dark: a');
  t.deepEqual(colorOf(plot, 'b'), rgba(DEFAULT_STYLE.dark['line-colors'][3]), 'dark: b');
  t.deepEqual(colorOf(plot, 'c'), rgba('#ff00ff'), 'an explicit color is kept');
  t.ok(
    spans.every(s => s.color.join() === rgba(DEFAULT_STYLE.dark['label-color']).join()),
    'labels recolored'
  );
  t.deepEqual(plot.resolvedStyle.background, rgba(DEFAULT_STYLE.dark.background), 'clear color');

  // Every kind of style property, from the host: no shader or pipeline.
  plot.setStyle({
    'grid-major-width': 2,
    'grid-minor-visible': true,
    'grid-minor-subdivisions': 4,
    'axis-visible': true,
    'axis-color': '#ff0000',
    'frame-visible': false,
    'tick-length': 10,
    'label-size': 14,
    'label-halo-width': 3,
    'line-colors': ['#00ff00'],
    // D62 T2: a color that differs by scheme is a conditional, folded by math.
    background: "if(@colorScheme == 'dark', color('black'), color('white'))",
  });
  t.deepEqual(colorOf(plot, 'a'), rgba('#00ff00'), 'a host curve color applies');
  t.equal(widthOf(plot, 'a'), 2, 'the declared line width');
  t.equal(widthOf(plot, 'c'), 4, 'a cell line-width wins');
  t.ok(spans.length > 0 && spans.every(s => s.fontSize === 14), 'label size');
  t.ok(
    spans.every(s => s.strokeWidth === 3),
    'label halo'
  );
  t.deepEqual(
    spans[0].strokeColor,
    rgba(DEFAULT_STYLE.dark['label-halo-color']),
    'halo color from the theme'
  );
  t.deepEqual(plot.resolvedStyle.background, rgba('#000000'), "dark's color of a conditional");
  t.equal(plot.style['grid-minor-visible'], true, 'the style getter shows the merge');
  t.deepEqual(counts, before, 'a host style builds no shader or pipeline');

  // The definition's style applies over the host's; toggling visibility is free.
  for (let k = 0; k < 4; k++) {
    const on = k % 2 === 0;
    plot.set({
      cells: plot.snapshot().cells as Cell[],
      style: {
        'grid-minor-visible': on,
        'axis-visible': on,
        'line-colors': ['#0000ff'],
      },
    });
  }
  t.deepEqual(colorOf(plot, 'a'), rgba('#0000ff'), 'the definition wins over the host');
  t.equal(plot.style['axis-visible'], false, 'the last definition style is in effect');
  t.deepEqual(
    plot.snapshot().style,
    {
      'grid-minor-visible': false,
      'axis-visible': false,
      'line-colors': ['#0000ff'],
    },
    'snapshot keeps the definition style'
  );
  t.deepEqual(counts, before, 'definition styles build no shader or pipeline');

  plot.setStyle({});
  plot.set({ cells: plot.snapshot().cells as Cell[], style: {} });
  t.deepEqual(plot.style, DEFAULT_STYLE.dark, 'clearing both: the plain theme');
  t.deepEqual(counts, before, 'still no shader or pipeline');
  t.end();
});

test('theme — a curve color in any CSS notation draws; a bad one takes the inherited color (ticket 1980)', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  plot.set({
    cells: [
      { id: 'a', value: 'y = sin(x)', display: { 'line-color': 'oklch(0.7 0.15 250)' } },
      { id: 'b', value: 'y = cos(x)', display: { 'line-color': 'tomatoe' } },
    ] as Cell[],
  });
  const problems = plot.diagnostics().filter(d => d.severity !== 'info');
  t.equal(problems.length, 1, 'one diagnostic');
  t.equal(problems[0]?.cellId, 'b', 'on the misspelled color');
  t.equal(problems[0]?.phase, 'schema', 'a schema diagnostic');
  t.match(problems[0]?.message ?? '', /did you mean `tomato`/, 'that suggests `tomato`');
  t.deepEqual(colorOf(plot, 'a'), rgba('oklch(0.7 0.15 250)'), 'the oklch color is drawn');
  t.ok(
    DEFAULT_STYLE.light['line-colors'].some(
      c => JSON.stringify(rgba(c)) === JSON.stringify(colorOf(plot, 'b'))
    ),
    'the bad color falls back to a theme curve color'
  );
  t.end();
});

test('theme — a bad host style is warned about, the rest applies', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (m: string) => warned.push(m);
  plot.setStyle({ background: '#eeeeee', 'gird-fade': true } as never);
  plot.setColorScheme('sepia' as never);
  console.warn = warn;
  t.equal(plot.style.background, '#eeeeee', 'the good key applies');
  t.equal(warned.length, 2, 'two warnings');
  t.match(
    warned[0],
    /style\.gird-fade: .*did you mean `grid-fade`/,
    'the bad key, with did-you-mean'
  );
  t.equal(plot.colorScheme, 'light', 'an unknown scheme is ignored');
  t.end();
});

test('theme — auto follows prefers-color-scheme changes', t => {
  const listeners = new Set<() => void>();
  const mq = {
    matches: false,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  };
  const saved = g.matchMedia;
  g.matchMedia = () => mq;
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('auto');
  t.equal(plot.colorScheme, 'light', 'system light');
  t.equal(listeners.size, 1, 'listening');
  mq.matches = true;
  for (const l of listeners) l();
  t.equal(plot.colorScheme, 'dark', 'system dark');
  t.deepEqual(plot.resolvedStyle.background, rgba(DEFAULT_STYLE.dark.background), 'style followed');
  plot.setColorScheme('light');
  t.equal(listeners.size, 0, 'a fixed theme stops listening');
  t.equal(plot.colorScheme, 'light', 'light');
  g.matchMedia = saved;
  t.end();
});

// ---- text scale (ticket 0451) ----

test('text scale — the type scale and the layout numbers', t => {
  t.equal(PLOT_LABEL_SIZE, 13, 'plot labels are 13 px at text-scale 1');
  for (const name of ['light', 'dark'] as const) {
    t.equal(DEFAULT_STYLE[name]['text-scale'], 1, `${name}: text-scale 1`);
    t.equal(DEFAULT_STYLE[name]['label-size'], 13, `${name}: labels 13 px`);
    const scaled = parseStyle(resolveStyle(name, { 'text-scale': 1.5 }), name);
    t.equal(scaled.labels.size, 19.5, `${name}: text-scale multiplies the label size`);
    t.equal(scaled.textScale, 1.5, `${name}: and is kept for other text`);
  }
  t.deepEqual(
    axisMargins({ labelSize: 13, labelsVisible: true, tickLength: 6 }),
    { left: 55, bottom: 30, top: 12, right: 13 },
    'margins at the default 13 px labels'
  );
  t.deepEqual(
    axisMargins({ labelSize: 26, labelsVisible: true, tickLength: 6 }),
    { left: 99, bottom: 46, top: 20, right: 26 },
    'and at text-scale 2'
  );
  t.deepEqual(
    axisMargins({ labelSize: 26, labelsVisible: false, tickLength: 0 }),
    { left: 12, bottom: 12, top: 12, right: 12 },
    'no labels or ticks: the minimum gutters'
  );
  // The left gutter holds a five-character label ("-0.25") at about 0.6 em a glyph.
  for (const size of [8, 13, 20, 39]) {
    const m = axisMargins({ labelSize: size, labelsVisible: true, tickLength: 6 });
    t.ok(m.left - 10 >= 5 * 0.6 * size, `${size} px: the y gutter holds five glyphs`);
    t.ok(m.bottom - 10 >= 1.1 * size, `${size} px: the x gutter holds the label box`);
  }
  t.deepEqual(legendMetrics(13), { pad: 6, gap: 4, barWidth: 10 }, 'legend at 13 px');
  t.deepEqual(legendMetrics(26), { pad: 12, gap: 8, barWidth: 21 }, 'legend at 26 px grows');
  t.equal(
    checkStyle({ 'text-scale': 0.1 }).problems.length,
    1,
    'text-scale below 0.5 is a problem'
  );
  t.end();
});

test('text scale — setStyle grows labels and gutters, and builds nothing', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const spans: FakeSpan[] = [];
  const plot = stubPlot(counts, spans);
  plot.setColorScheme('light');
  const view = (plot as unknown as { view: View }).view;
  t.equal(view.plotRect.x, 55, 'the plot rect starts past the 13 px gutter');
  t.ok(spans.length > 0 && spans.every(s => s.fontSize === 13), 'labels at 13 px');
  const before = { ...counts };
  plot.setStyle({ 'text-scale': 2 });
  t.equal(view.plotRect.x, 99, 'the left gutter grows with the text');
  t.equal(view.plotRect.height, 480 - 20 - 46, 'and the top and bottom ones');
  t.ok(
    spans.every(s => s.fontSize === 26),
    'every label at 26 px'
  );
  t.deepEqual(counts, before, 'no shader module or pipeline');
  plot.setStyle({});
  t.equal(view.plotRect.x, 55, 'clearing it restores the gutters');
  t.end();
});

test("theme — the default color is themeColor(@cell): another cell's color moves no other (D63 S7)", t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  const cycle = DEFAULT_STYLE.light['line-colors'];
  const cells = (first?: string) =>
    [
      { id: 'a', value: 'y = sin(x)', ...(first ? { display: { 'line-color': first } } : {}) },
      { id: 'n', text: 'a note draws nothing' },
      { id: 'k', value: 'k := 2' },
      { id: 'b', value: 'y = cos(x)' },
      { id: 'h', value: 'y = x', display: { visible: false } },
      { id: 'c', value: 'y = -x' },
    ] as Cell[];
  plot.set({ cells: cells() });
  t.deepEqual(colorOf(plot, 'a'), rgba(cycle[0]), 'a: color 0');
  t.deepEqual(
    colorOf(plot, 'b'),
    rgba(cycle[1]),
    'b: color 1 (a note and a definition draw nothing)'
  );
  t.deepEqual(colorOf(plot, 'c'), rgba(cycle[3]), 'c: color 3 (the hidden cell counts)');
  plot.set({ cells: cells('black') });
  t.deepEqual(colorOf(plot, 'a'), rgba('black'), 'a writes its own');
  t.deepEqual(colorOf(plot, 'b'), rgba(cycle[1]), 'b keeps color 1');
  t.deepEqual(colorOf(plot, 'c'), rgba(cycle[3]), 'c keeps color 3');
  t.end();
});

test("2050: describe(id).defaults is the style's default the cell is drawn with", t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  plot.set({
    cells: [
      { id: 'a', value: 'y = sin(x)' },
      { id: 'c', value: 'y = x', display: { 'line-color': '#ff00ff' } },
      { id: 'b', value: 'y = cos(x)' },
      { id: 't', value: "text('hi', (0, 0))", display: { 'text-halo-width': 3 } },
      { id: 'k', value: 'k := 2' },
    ] as Cell[],
  });
  const light = DEFAULT_STYLE.light;
  t.deepEqual(
    plot.describe('a')?.defaults,
    { 'line-color': light['line-colors'][0], 'line-halo-color': '#ffffff' },
    'the first uncolored curve: the first palette color'
  );
  t.equal(
    plot.describe('b')?.defaults?.['line-color'],
    light['line-colors'][2],
    'b is the third cell that draws: themeColor(@cell), the colored curve before it counted'
  );
  t.deepEqual(
    rgba(String(plot.describe('b')?.defaults?.['line-color'])),
    colorOf(plot, 'b'),
    'which is the color it is drawn with'
  );
  const hex = (c: string) => rgba(c).map(v => Math.round(v * 255));
  const text = plot.describe('t')?.defaults ?? {};
  t.deepEqual(
    hex(String(text['text-halo-color'])),
    hex(light['label-halo-color']),
    "light: the halo is the theme's"
  );
  t.deepEqual(
    hex(String(text['text-color'])),
    hex(light['label-color']),
    'light: the text color is the label color'
  );
  t.equal(plot.describe('k')?.defaults, undefined, 'a definition has none');

  plot.setColorScheme('dark');
  const dark = plot.describe('t')?.defaults ?? {};
  t.deepEqual(
    hex(String(dark['text-halo-color'])),
    hex(DEFAULT_STYLE.dark['label-halo-color']),
    'dark: the halo is the dark background, read after setColorScheme'
  );
  t.equal(
    plot.describe('a')?.defaults?.['line-color'],
    DEFAULT_STYLE.dark['line-colors'][0],
    'dark palette'
  );
  t.end();
});

test('2050: each property the style gives a default for says so in words, and no other', t => {
  for (const theme of ['light', 'dark'] as const) {
    const style = parseStyle(DEFAULT_STYLE[theme], theme);
    for (const d of DISPLAY_PROPERTIES) {
      const given = Object.keys(themeDisplayDefaults(style, d.kind, 0) ?? {}).sort();
      const worded = d.properties.filter(p => p.styleDefault !== undefined).map(p => p.name);
      t.deepEqual(worded.sort(), given, `${theme} ${d.kind}: ${given.join(', ') || 'none'}`);
    }
  }
  t.end();
});

test("theme — themeColor(n) reads the theme's line-colors, and a new palette plans again (D63)", t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  plot.set({
    cells: [{ id: 'a', value: 'y = sin(x)', display: { 'line-color': 'themeColor(1)' } }] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  const compiled = () =>
    (plot as unknown as { compiled: { plan: { themeColors?: readonly string[] } } }).compiled;
  t.equal(compiled().plan.themeColors?.[1], '#d62728', 'the plan holds the palette it folded');
  t.deepEqual(colorOf(plot, 'a'), rgba('#d62728'), 'color 1 of the default palette');
  plot.setStyle({ 'line-colors': ['red', 'blue'] });
  t.deepEqual(colorOf(plot, 'a'), rgba('blue'), 'a new palette: planned again');
  plot.set({ cells: [{ id: 'b', value: 'y = cos(x)' }] as Cell[] });
  t.equal(compiled().plan.themeColors, undefined, 'a plan that never reads it holds none');
  t.end();
});

test('theme — a cell that reads `colorScheme` follows setColorScheme; one that does not is not planned again (tickets 2076, 2526)', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  plot.set({
    cells: [
      {
        id: 'a',
        value: 'y = sin(x)',
        display: {
          'line-color': "if(@colorScheme == 'dark', color('white'), color('black'))",
          'line-width': "if(@colorScheme == 'dark', 3, 1)",
        },
      },
    ] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  const compiled = () =>
    (plot as unknown as { compiled: { plan: { colorScheme?: string } } }).compiled;
  t.equal(compiled().plan.colorScheme, 'light', 'the plan was made for light');
  t.deepEqual(colorOf(plot, 'a'), rgba('black'), 'light: black');
  t.equal(widthOf(plot, 'a'), 1, 'light: 1');
  plot.setColorScheme('dark');
  t.equal(compiled().plan.colorScheme, 'dark', 'planned again for dark');
  t.deepEqual(colorOf(plot, 'a'), rgba('white'), 'dark: white');
  t.equal(widthOf(plot, 'a'), 3, 'dark: 3');
  const once = compiled();
  plot.setColorScheme('dark');
  t.equal(compiled(), once, 'the same scheme again plans nothing');
  const saved = g.matchMedia;
  g.matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  plot.setColorScheme('auto');
  t.deepEqual(colorOf(plot, 'a'), rgba('black'), 'auto, the system light: black');
  g.matchMedia = saved;

  plot.set({ cells: [{ id: 'b', value: 'y = cos(x)' }] as Cell[] });
  const plain = compiled();
  t.equal(plain.plan.colorScheme, undefined, 'a plan that never names colorScheme says so');
  plot.setColorScheme('dark');
  plot.setColorScheme('light');
  t.equal(compiled(), plain, 'and is not planned again on a switch');

  plot.set({
    cells: [
      { id: 'd', value: "colorScheme := 'mine'" },
      { id: 'l', value: 'text(@colorScheme, (0, 0))' },
    ] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.cellId === 'd' && d.severity !== 'info'),
    [],
    "a cell may be named colorScheme: the bare name is the user's (D63)"
  );
  t.notOk(
    plot.diagnostics().some(d => /shadows/.test(d.message)),
    'and it shadows nothing: `@colorScheme` is still the scheme'
  );
  t.end();
});

// ---- D62: style colors as expressions, the built-in themes ----

/** Today's tables before D62 (ticket 0312), with the light orange darkened to pass 3 : 1: `default` must resolve to them exactly. */
const BEFORE = {
  light: {
    background: '#ffffff',
    'grid-major-color': '#0000002e',
    'grid-minor-color': '#00000014',
    'axis-color': '#00000073',
    'frame-color': '#454545',
    'tick-color': '#454545',
    'label-color': '#454545',
    'label-halo-color': '#ffffff',
    'line-colors': ['#1f77b4', '#d62728', '#2ca02c', '#9467bd', '#d97400', '#17a2b8'],
  },
  dark: {
    background: '#16181d',
    'grid-major-color': '#ffffff2e',
    'grid-minor-color': '#ffffff12',
    'axis-color': '#ffffff80',
    'frame-color': '#a3a8b3',
    'tick-color': '#a3a8b3',
    'label-color': '#c3c7cf',
    'label-halo-color': '#16181d',
    'line-colors': ['#3b8fe6', '#ef4b4b', '#26a862', '#9c6bf0', '#ec8a1c', '#14a8b8'],
  },
};

test('D62 T3: `default` resolves to the light and dark tables exactly, as conditionals', t => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const [key, value] of Object.entries(BEFORE[scheme])) {
      t.deepEqual(styleValue(DEFAULT_STYLE[scheme], key), value, `${scheme}: ${key}`);
    }
    t.deepEqual(
      themeStyle('default', scheme),
      DEFAULT_STYLE[scheme],
      `${scheme}: the default style`
    );
  }
  t.equal(
    THEMES.default.background,
    "if(@colorScheme == 'dark', '#16181d', '#ffffff')",
    'written as a conditional on colorScheme'
  );
  t.ok(
    THEMES.default['line-colors'].every(c => c.startsWith("if(@colorScheme == 'dark', ")),
    'each cycle color too'
  );
  // Math folds the written conditionals to the same colors as the table does.
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  for (const scheme of ['light', 'dark'] as const) {
    plot.setColorScheme(scheme);
    const general = Object.fromEntries(
      Object.entries(THEMES.default).map(([k, v]) => [
        k,
        Array.isArray(v)
          ? v.map(c => c.replace(/'(#\w+)'/g, "color('$1')"))
          : v.replace(/'(#\w+)'/g, "color('$1')"),
      ])
    );
    plot.setStyle(general as never);
    const folded = plot.style;
    for (const [key, value] of Object.entries(BEFORE[scheme])) {
      const want = Array.isArray(value) ? value.map(rgba) : rgba(value);
      const got = Array.isArray(value)
        ? (styleValue(folded, key) as string[]).map(rgba)
        : rgba(styleValue(folded, key) as string);
      const close =
        JSON.stringify(got.flat().map(v => Math.round((v as number) * 255))) ===
        JSON.stringify((want as number[] | number[][]).flat().map(v => Math.round(v * 255)));
      t.ok(close, `${scheme}: math folds ${key} as the table does`);
    }
    plot.setStyle({});
  }
  t.end();
});

/** WCAG contrast of `fg` composited over `bg`. */
function contrast(fg: string, bg: string): number {
  const f = rgba(fg);
  const b = rgba(bg);
  const over = [0, 1, 2].map(k => f[k] * f[3] + b[k] * (1 - f[3]));
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = (c: number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const [hi, lo] = [lum(over), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Distance in Oklab: "distinct" in D62 T1 is at least 0.08 apart. */
function oklabDistance(a: string, b: string): number {
  const lab = (c: string) => {
    const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, bl] = rgba(c).slice(0, 3).map(lin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const p = lab(a);
  const q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

test('D62 T1: every built-in theme passes the rules in each scheme', t => {
  for (const name of THEME_NAMES) {
    for (const scheme of ['light', 'dark'] as const) {
      const style = themeStyle(name, scheme);
      const at = `${name}, ${scheme}`;
      t.ok(checkStyle(THEMES[name]).problems.length === 0, `${at}: checks clean`);
      for (const key of ['axis-color', 'tick-color', 'label-color'] as const) {
        const c = contrast(style[key], style.background);
        t.ok(c >= 3, `${at}: ${key} ${c.toFixed(2)} : 1`);
      }
      t.equal(style['label-visible'], true, `${at}: labels drawn`);
      t.equal(
        style['tick-visible'] && style['frame-visible'],
        true,
        `${at}: ticks and frame drawn`
      );
      const cycle = style['line-colors'];
      t.ok(cycle.length >= 5, `${at}: ${cycle.length} cycle colors`);
      t.equal(cycle.length, 6, `${at}: six, as default has`);
      for (const c of cycle) {
        const ratio = contrast(c, style.background);
        t.ok(ratio >= 3, `${at}: ${c} ${ratio.toFixed(2)} : 1`);
      }
      for (let i = 0; i < cycle.length; i++) {
        for (let j = i + 1; j < cycle.length; j++) {
          const d = oklabDistance(cycle[i], cycle[j]);
          t.ok(d >= 0.08, `${at}: ${cycle[i]} and ${cycle[j]} distinct (${d.toFixed(3)})`);
        }
      }
      // Ticket 2557: a theme changes the look, never what is shown.
      for (const key of ['grid-major-color', 'grid-minor-color'] as const) {
        t.ok(rgba(style[key])[3] > 0, `${at}: ${key} is drawn`);
      }
      t.equal(
        JSON.stringify(rgba(style['label-halo-color'])),
        JSON.stringify(rgba(style.background)),
        `${at}: the label halo is the ground`
      );
    }
  }
  for (const name of THEME_NAMES.filter(n => n !== 'default')) {
    t.notOk(JSON.stringify(THEMES[name]).includes('colorScheme'), `${name}: one look, no scheme`);
  }
  for (const name of THEME_NAMES) {
    const shown = Object.keys(THEMES[name]).filter(
      k => !/^(background|foreground)$|-colors?$|^colormap-/.test(k)
    );
    t.deepEqual(
      shown,
      [],
      `${name}: sets colors and maps only, nothing that hides or sizes a part`
    );
  }
  t.end();
});

test('D64 M3: every theme sets a foreground at 3 : 1 and three maps of their kinds', t => {
  for (const name of THEME_NAMES) {
    for (const scheme of ['light', 'dark'] as const) {
      const style = themeStyle(name, scheme);
      const at = `${name}, ${scheme}`;
      const c = contrast(style.foreground, style.background);
      t.ok(c >= 3, `${at}: foreground ${c.toFixed(2)} : 1`);
      for (const role of ['sequential', 'diverging', 'cyclic'] as const) {
        const map = style[`colormap-${role}`];
        t.equal(COLOR_MAPS.find(m => m.name === map)?.kind, role, `${at}: ${map} is ${role}`);
      }
    }
  }
  t.deepEqual(
    [
      THEMES.default['colormap-sequential'],
      THEMES.default['colormap-diverging'],
      THEMES.default['colormap-cyclic'],
    ],
    [
      "if(@colorScheme == 'dark', 'viridis', 'glacier')",
      "if(@colorScheme == 'dark', 'frostfire', 'frostfireLight')",
      'wheel',
    ],
    "default's maps, as D64 M3 writes them"
  );
  t.equal(
    DEFAULT_STYLE.light.foreground,
    BEFORE.light['label-color'],
    "light's ink is its labels'"
  );
  t.equal(DEFAULT_STYLE.dark.foreground, BEFORE.dark['label-color'], "dark's ink is its labels'");
  t.end();
});

test("D64 M2: a style's maps fold; a field that reads one plans again when it moves", t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  plot.set({
    cells: [
      {
        id: 'f',
        value: 'x * y',
        display: { 'scalar-field-color': 'colormap(centered(@value), @diverging)' },
      },
    ] as Cell[],
  });
  const plan = () =>
    (plot as unknown as { compiled: { plan: { theme?: { diverging: string } } } }).compiled.plan;
  t.equal(plan().theme?.diverging, 'frostfireLight', "the default theme's light map");
  plot.setColorScheme('dark');
  t.equal(plan().theme?.diverging, 'frostfire', 'planned again for dark');
  plot.setStyle({ 'colormap-diverging': "if(@colorScheme == 'dark', 'redshift', 'rdbu')" });
  t.equal(plot.style['colormap-diverging'], 'redshift', 'an expression folds to a name');
  t.equal(plan().theme?.diverging, 'redshift', 'planned again for the new map');
  const once = plan();
  plot.setStyle({
    'colormap-diverging': "if(@colorScheme == 'dark', 'redshift', 'rdbu')",
    'text-scale': 1.2,
  });
  t.equal(plan(), once, 'a style that moves no map plans nothing');
  plot.set({
    cells: [{ id: 'f', value: 'x * y' }] as Cell[],
    style: { 'colormap-sequential': 'virdis' },
  });
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.path?.[0] === 'style')
      .map(d => [d.message, d.path]),
    [["'virdis' is not a color map; did you mean 'viridis'?", ['style', 'colormap-sequential']]],
    'a name that is no map says the nearest, and the map below it applies'
  );
  t.end();
});

test('D62: themeOf names the theme a style writes', t => {
  t.equal(themeOf(undefined), 'default', 'none written: default');
  t.equal(themeOf({ 'frame-width': 2 }), 'default', 'no theme key written: default');
  for (const name of THEME_NAMES) {
    t.equal(themeOf({ ...THEMES[name], 'frame-width': 2 }), name, `${name}'s values: ${name}`);
  }
  t.equal(
    themeOf({ ...THEMES.topology, background: '#000000' }),
    undefined,
    'a value written over a theme: none'
  );
  t.end();
});

test('D62 T2: a style color is an expression of constants and colorScheme', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  plot.setColorScheme('light');
  const set = (style: Record<string, unknown>) =>
    plot.set({ cells: [{ id: 'a', value: 'y = x' }] as Cell[], style: style as never });
  set({
    background: "if(@colorScheme == 'dark', '#16181d', 'white')",
    'axis-color': "lighten(color('red'), 0.2)",
    'line-colors': ["if(@colorScheme == 'dark', 'white', 'black')", '#00ff00'],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no problems'
  );
  t.deepEqual(plot.resolvedStyle.background, rgba('white'), 'light: white');
  t.deepEqual(colorOf(plot, 'a'), rgba('black'), "light: the cycle's first color");
  plot.setColorScheme('dark');
  t.deepEqual(plot.resolvedStyle.background, rgba('#16181d'), 'switching the scheme changes it');
  t.deepEqual(colorOf(plot, 'a'), rgba('white'), "dark: the cycle's first color");
  t.deepEqual(
    plot.snapshot().style?.background,
    "if(@colorScheme == 'dark', '#16181d', 'white')",
    'snapshot keeps the expression as written'
  );

  set({
    background: 'rgb(@time, 0, 0)',
    'axis-color': "if(theme == 'dark', 'white', 'black')",
    'frame-color': 'k',
    'tick-color': '(1, 2)',
    'line-colors': ['#ff0000', 'nope(1)'],
  });
  const at = (key: string) => plot.diagnostics().find(d => d.path?.join('.') === `style.${key}`);
  t.equal(
    at('background')?.code,
    'not-supported',
    'a host value other than colorScheme is a limit'
  );
  t.match(at('axis-color')?.message ?? '', /colorScheme/, '`theme` names colorScheme');
  t.match(at('frame-color')?.message ?? '', /not a color|not defined/, 'a name is no color');
  t.equal(at('tick-color')?.phase, 'type', 'a value that is no color is a type error');
  t.ok(at('line-colors.1'), 'a bad cycle item, at its index');
  t.deepEqual(plot.style['line-colors'], ['#ff0000'], 'the good item is kept');
  t.deepEqual(
    plot.resolvedStyle.background,
    rgba(DEFAULT_STYLE.dark.background),
    'a bad color falls back to the default'
  );
  set({ 'axis-color': "if(colorScheme == 'dark', 1, 2) + " });
  t.ok(
    plot.diagnostics().every(d => !d.path || d.path[0] !== 'style' || d.path[1] === 'axis-color'),
    'a new style replaces the old diagnostics'
  );
  t.end();
});

test('D62 T3: `style.light` and `style.dark` are errors naming the conditional', t => {
  const { style, problems } = checkStyle({
    background: '#eee',
    light: { background: '#fff' },
    dark: {},
  });
  t.deepEqual(style, { background: '#eee' }, 'the rest is kept');
  t.deepEqual(
    problems.map(p => p.path.join('.')),
    ['light', 'dark'],
    'one each, at its key'
  );
  for (const p of problems) {
    t.match(
      p.message,
      /if\(@colorScheme == 'dark', <dark>, <light>\)/,
      `${p.path[0]}: names the conditional`
    );
  }
  const { problems: diagnostics } = parsePlotSpecParts({
    cells: [],
    style: { dark: { background: 'black' } },
  });
  t.ok(
    diagnostics.some(d => d.path.join('.') === 'style.dark' && /colorScheme/.test(d.message)),
    'in a definition, a schema diagnostic'
  );
  const plot = stubPlot({ shaders: 0, pipelines: 0 }, []);
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (m: string) => warned.push(m);
  plot.setStyle({ light: { background: 'red' } } as never);
  console.warn = warn;
  t.ok(
    warned.some(w => /style\.light: .*colorScheme/.test(w)),
    "in the host's option, a warning"
  );
  t.end();
});
