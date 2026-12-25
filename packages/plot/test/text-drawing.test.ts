/**
 * Ticket 0466: D34's `text(s, p)` draws through a data-anchored text
 * context. GPU-free, as set-drawing.test.ts: the plot is
 * on a device that counts shader modules and pipelines, with a
 * text renderer whose atlas knows a few glyphs. What is drawn is read
 * from the layer (its labels and its view matrix).
 */

import './renderers.js';
import test from 'tape';
import { stubPlot } from './set-drawing.test.js';
import type { TextLayer } from '../src/plot-types/text.js';
import { anchorAlignment } from '../src/plot-types/text.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import {
  PLOT_LABEL_SIZE,
  parseStyle,
  resolveStyle,
  themeDisplayDefaults,
} from '../src/declarative/theme.js';
import { DISPLAY_PROPERTIES, parseColor } from '../src/declarative/display.js';

interface Counts {
  shaders: number;
  pipelines: number;
}

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  'text-size': 32,
  fieldRange: 4,
  glyphs: new Map([...'abcdefghijklmnopqrstuvwxyz0123456789'].map(c => [c, glyph])),
} as unknown as FontAtlas;

/** A plot whose services have a text renderer on the counting device. */
function textPlot(counts: Counts): ReturnType<typeof stubPlot> {
  const plot = stubPlot(counts);
  const services = (plot as unknown as { services: { device: GPUDevice; text: unknown } }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device, 'bgra8unorm', atlas),
  };
  return plot;
}

/** Where the first label's anchor, as uploaded, lands in clip space through the layer's matrix. */
function clip(layer: TextLayer): [number, number] {
  const m = layer.matrix;
  const { lastDrawings, positionOf } = layer as unknown as {
    lastDrawings: unknown;
    positionOf(out: unknown, k: number): [number, number];
  };
  const [dx, dy] = positionOf.call(layer, lastDrawings, 0);
  return [m[0] * dx + m[4] * dy + m[12], m[1] * dx + m[5] * dy + m[13]];
}

test('0466: a text cell draws, with no warning, and is described as drawn', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({ cells: [{ id: 'peak', value: "text('peak', (2, 1))" }] });
  const layer = plot.dataLayers.get('peak') as TextLayer;
  t.ok(layer, 'a text layer');
  t.equal(layer.kind, 'text');
  t.deepEqual(layer.labels, [{ text: 'peak', at: [2, 1] }], 'the label and its anchor');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no "not drawn yet" warning'
  );
  t.notOk(/not drawn yet/.test(plot.describe('peak')?.reason ?? ''), 'describe: drawn');
  t.equal(counts.shaders, 2, 'one vertex and one fragment module');
  t.equal(counts.pipelines, 1, 'one pipeline: the text with its halos');
  t.end();
});

test('0466: a slider moves a label and changes its set with no shader or pipeline', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'n', value: 'n := 3', slider: { min: 1, max: 9, step: 1 } },
      { id: 'label', value: "text('a', (a, a^2))" },
      { id: 'ticks', value: "{ text('k', (k, -a)) : k in 1..n..1 }" },
    ],
  });
  const label = plot.dataLayers.get('label') as TextLayer;
  const ticks = plot.dataLayers.get('ticks') as TextLayer;
  t.equal(ticks.labels.length, 3, 'three labels');
  const before = { ...counts };
  for (let k = 1; k <= 20; k++) plot.setValue('a', -2 + k * 0.2);
  plot.setValue('n', 7);
  t.deepEqual(counts, before, 'no shader module or pipeline built while dragging');
  t.equal(plot.dataLayers.get('label'), label, 'the same layer');
  t.deepEqual(label.labels[0].at, [2, 4], 'the label follows a');
  t.equal(ticks.labels.length, 7, 'n = 7 draws seven labels');
  t.deepEqual(
    ticks.labels.map(l => l.at),
    [1, 2, 3, 4, 5, 6, 7].map(k => [k, -2]),
    'each at (k, -a)'
  );
  t.end();
});

test('0466: the anchor is in data units: pan and zoom move it, and re-read nothing', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    cells: [{ id: 'p', value: "text('p', (1e6 + 1, 2))" }],
  });
  const layer = plot.dataLayers.get('p') as TextLayer;
  const runs = layer.sampleCount;
  plot.view.apply({ xRange: [1e6, 1e6 + 2], yRange: [0, 4] });
  layer.setView(plot.view);
  const [cx, cy] = clip(layer);
  // The plot rect sits inside the canvas, so the middle of the view is
  // the middle of the rect, not of the canvas: compare with the view's mapping.
  const rect = plot.view.plotRect;
  const midX = ((rect.x + rect.width / 2) / plot.view.cssWidth) * 2 - 1;
  const midY = 1 - ((rect.y + rect.height / 2) / plot.view.cssHeight) * 2;
  t.ok(Math.abs(cx - midX) < 1e-6, `x lands mid-view far from the origin (${cx} vs ${midX})`);
  t.ok(Math.abs(cy - midY) < 1e-6, `y lands mid-view (${cy} vs ${midY})`);
  t.equal(layer.sampleCount, runs, 'a view change does not re-read the drawing');
  t.end();
});

test('0466: display properties are the span style; the theme gives color and size', t => {
  t.deepEqual(anchorAlignment('bottom'), { align: 'center', baseline: 'bottom' });
  t.deepEqual(anchorAlignment('top-left'), { align: 'left', baseline: 'top' });
  t.deepEqual(anchorAlignment('center'), { align: 'center', baseline: 'middle' });
  const text = DISPLAY_PROPERTIES.find(d => d.kind === 'text');
  t.deepEqual(
    text?.properties.map(p => p.name),
    [
      'text-color',
      'text-size',
      'text-anchor',
      'text-offset',
      'text-opacity',
      'text-digits',
      'text-halo-width',
      'text-halo-color',
      'omit',
      'visible',
      'readout',
    ],
    "D34 §3's properties, `digits` (D34 §4, ticket 0469), the halo (ticket 2031), omit, visible and readout"
  );
  t.equal(
    text?.properties.find(p => p.name === 'text-size')?.default,
    PLOT_LABEL_SIZE,
    "the declared size is the plot's label size"
  );

  for (const theme of ['light', 'dark'] as const) {
    const style = parseStyle(resolveStyle(theme, { 'text-scale': 1.5 }, {}), theme);
    const defaults = themeDisplayDefaults(style, 'text', 0);
    const hex = defaults?.['text-color'] as string;
    const rgba = parseColor(hex)!;
    t.ok(
      rgba.every((v, i) => Math.abs(v - style.labels.color[i]) < 1 / 255),
      `${theme}: the label color (${hex})`
    );
    t.equal(
      defaults?.['text-size'],
      PLOT_LABEL_SIZE * 1.5,
      `${theme}: the label size, text-scale applied`
    );
  }

  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({
    cells: [
      {
        id: 'l',
        value: "text('l', (0, 0))",
        display: {
          'text-anchor': 'bottom',
          'text-offset': [0, -8],
          'text-size': 20,
          'text-opacity': 0.5,
        },
      },
      { id: 'bad', value: "text('b', (1, 0))", display: { 'text-offset': [1, 'x'] } },
    ],
  });
  const resolved = (
    plot as unknown as { currentResolutions: { cell: { id: string } }[] }
  ).currentResolutions.find(r => r.cell.id === 'l');
  t.ok(resolved, 'resolved');
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.match(
    errors[0]?.message ?? '',
    /offset.*two numbers/,
    `a bad offset says so: ${errors[0]?.message}`
  );
  t.deepEqual(counts, { shaders: 4, pipelines: 2 }, 'one context per text cell, one pipeline each');
  t.end();
});

test('0466: omit and hidden leave a text cell undrawn; no font is a gpu error', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'o', value: "text('o', (0, 0))", display: { omit: 'a > 0' } },
      { id: 'h', value: "text('h', (0, 0))", display: { visible: false } },
    ],
  });
  const internals = plot as unknown as {
    omitted(id: string): boolean;
    hiddenCells?: ReadonlySet<string>;
  };
  t.ok(internals.omitted('o'), 'omit of a slider: the cell is left out while it holds');
  plot.setValue('a', -1);
  t.notOk(internals.omitted('o'), 'and drawn again when it does not');
  t.ok(internals.hiddenCells?.has('h'), 'a hidden text cell is not drawn');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'omit is a declared property of text'
  );

  const fontless = stubPlot({ shaders: 0, pipelines: 0 });
  fontless.set({ cells: [{ id: 't', value: "text('t', (0, 0))" }] });
  await Promise.resolve();
  const gpu = fontless.diagnostics().filter(d => d.phase === 'gpu');
  t.equal(gpu.length, 1, 'one gpu error');
  t.match(gpu[0]?.message ?? '', /text: false/, gpu[0]?.message);
  t.end();
});

test('0469: a placeholder follows its slider, with no shader or pipeline', t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1.5', slider: { min: -2, max: 2 } },
      { id: 'label', value: "text('a = ${a}', (a, 1))" },
      { id: 'ticks', value: "{ text('k=${k*a}', (k, 0)) : k in 1..3..1 }" },
      { id: 'w', value: "text('${a + i}', (0, 0))", display: { 'text-digits': 2 } },
    ],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no error'
  );
  const label = plot.dataLayers.get('label') as TextLayer;
  const ticks = plot.dataLayers.get('ticks') as TextLayer;
  const w = plot.dataLayers.get('w') as TextLayer;
  t.deepEqual(label.labels, [{ text: 'a = 1.5', at: [1.5, 1] }], 'the value in the text');
  t.deepEqual(
    ticks.labels.map(l => l.text),
    ['k=1.5', 'k=3', 'k=4.5'],
    'a set-builder: each element its own'
  );
  t.equal(w.labels[0].text, '1.5 + i', 'complex, two digits');
  const before = { ...counts };
  for (let k = 1; k <= 20; k++) plot.setValue('a', -2 + k * 0.2);
  plot.setValue('a', 1 / 3);
  t.deepEqual(counts, before, 'no shader module or pipeline built while dragging');
  t.equal(label.labels[0].text, 'a = 0.3333', 'four significant digits');
  t.deepEqual(
    ticks.labels.map(l => l.text),
    ['k=0.3333', 'k=0.6667', 'k=1'],
    'the set follows too'
  );
  t.equal(w.labels[0].text, '0.33 + i', '`digits` 2');
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1.5', slider: { min: -2, max: 2 } },
      { id: 'label', value: "text('a = ${a}', (a, 1))", display: { 'text-digits': 2 } },
    ],
  });
  plot.setValue('a', 1 / 3);
  t.equal(
    (plot.dataLayers.get('label') as TextLayer).labels[0].text,
    'a = 0.33',
    'a new `digits` re-formats'
  );
  t.end();
});

test('0469: a placeholder that reads an axis is an error at its range', t => {
  const plot = textPlot({ shaders: 0, pipelines: 0 });
  plot.set({ cells: [{ id: 'bad', value: "text('${x}', (0, 0))" }] });
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.severity === 'error')
      .map(d => [d.phase, d.range]),
    [['resolve', [8, 9]]],
    'resolve, at `x`'
  );
  t.end();
});

test("2031: haloWidth and haloColor are each span's stroke, faded with its opacity; nothing built", t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = textPlot(counts);
  plot.set({ cells: [{ id: 'p', value: "text('p', (0, 0))" }] });
  const layer = plot.dataLayers.get('p') as TextLayer;
  t.equal(layer.applied[0].halo.width, 2, 'a 2 px halo by default (ticket 2224)');
  const before = { ...counts };
  plot.set({
    cells: [
      {
        id: 'p',
        value: "text('p', (0, 0))",
        display: { 'text-halo-width': 3, 'text-halo-color': '#ff0000', 'text-opacity': 0.5 },
      },
    ],
  });
  t.equal(plot.dataLayers.get('p'), layer, 'the same layer');
  t.deepEqual(layer.applied[0].halo, { color: [1, 0, 0, 0.5], width: 3 }, 'the halo, faded');
  t.deepEqual(counts, before, 'no shader module or pipeline built');
  plot.set({
    cells: [
      { id: 'n', value: 'n := 2', slider: { min: 1, max: 3, step: 1 } },
      {
        id: 'q',
        value: "{ text('k', (k, 0)) : k in 1..n..1 }",
        display: { 'text-halo-width': 2, 'text-opacity': 'k/4' },
      },
    ],
  });
  const set = plot.dataLayers.get('q') as TextLayer;
  t.deepEqual(
    set.applied.map(a => a.halo.color[3]),
    [0.25, 0.5],
    "each element's halo fades with its own opacity"
  );
  plot.set({
    cells: [{ id: 'w', value: "text('k', (0, 0))", display: { 'text-halo-color': '#ff000080' } }],
  });
  t.equal(
    (plot.dataLayers.get('w') as TextLayer).applied[0].halo.color[3],
    128 / 255,
    'a written halo color keeps its own alpha'
  );
  const halo = set.applied[0].halo.color;
  const light = parseStyle(resolveStyle('light', {}, {}), 'light').labels.halo.color;
  t.ok(
    halo.slice(0, 3).every((v, i) => Math.abs(v - light[i]) < 1 / 255),
    "the default halo color is the style's label halo color"
  );
  t.end();
});

test("2031: the theme's halo color is the style's label halo color; its width is not", t => {
  const text = DISPLAY_PROPERTIES.find(d => d.kind === 'text');
  t.equal(
    text?.properties.find(p => p.name === 'text-halo-width')?.default,
    2,
    'width 2 by default (ticket 2224)'
  );
  for (const theme of ['light', 'dark'] as const) {
    const style = parseStyle(resolveStyle(theme, { labels: { halo: { width: 4 } } }, {}), theme);
    const defaults = themeDisplayDefaults(style, 'text', 0);
    const hex = defaults?.['text-halo-color'] as string;
    const rgba = parseColor(hex)!;
    t.ok(
      rgba.every((v, i) => Math.abs(v - style.labels.halo.color[i]) < 1 / 255),
      `${theme}: the label halo color (${hex})`
    );
    t.notOk(
      'text-halo-width' in (defaults ?? {}),
      `${theme}: a style's label halo width is not a default`
    );
  }
  t.end();
});

test("2051: a halo color's alpha reaches the span, times opacity", t => {
  const plot = textPlot({ shaders: 0, pipelines: 0 });
  plot.set({
    cells: [
      {
        id: 'p',
        value: "text('p', (0, 0))",
        display: { 'text-halo-width': 3, 'text-halo-color': '#ff000080', 'text-opacity': 0.5 },
      },
    ],
  });
  const halo = (plot.dataLayers.get('p') as TextLayer).applied[0].halo;
  t.deepEqual(halo.color.slice(0, 3), [1, 0, 0], 'the color');
  t.ok(Math.abs(halo.color[3] - (128 / 255) * 0.5) < 1e-6, '#…80 at opacity 0.5: about a quarter');
  t.end();
});

test('a halo is the color it resolves to, written or default', t => {
  const plot = textPlot({ shaders: 0, pipelines: 0 });
  plot.set({
    cells: [
      {
        id: 'w',
        value: "text('k', (0, 0))",
        display: { 'text-color': '@background', 'text-halo-color': '@background' },
      },
      { id: 'd', value: "text('k', (0, 0))", display: { 'text-color': '#ffffff' } },
    ],
  });
  const halo = (id: string) => (plot.dataLayers.get(id) as TextLayer).applied[0].halo.color;
  t.deepEqual(
    halo('w'),
    [1, 1, 1, 1],
    'a written @background halo is the background, whatever the text'
  );
  t.deepEqual(halo('d'), [1, 1, 1, 1], 'the default halo is the background, whatever the text');
  t.end();
});
