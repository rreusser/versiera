/**
 * Tickets 0540 and 0581, D54 §3: a display expression of a set reads the
 * set's names and varies per element, computed in the sweep beside the
 * geometry: per point of a stepped point set (`pointSize`, `color`;
 * 0540), per drawing of a set of circles, polygons, segments or texts
 * (`lineWidth`, `opacity`, `color`, `headSize`, `fontSize`; 0581).
 * A slider in it is a buffer write: no shader module, no pipeline.
 * Ticket 2069 turned the `colorValue` tests to a color expression (D40
 * C8); the color's own behavior is set-color.test.ts's.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import type { TextLayer } from '../src/plot-types/text.js';
import { textRing } from '../src/render/webgpu/mark.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import { PER_SAMPLE_PROPERTIES } from '../src/declarative/display.js';
import { mapColor } from '@versiera/core/color';
import { drawAll, newLog, stubPlot, type Internals } from './gpu-stub.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const round = (xs: ArrayLike<number> | null) =>
  xs === null ? null : Array.from(xs, v => Math.round(v * 1e4) / 1e4);

/** A map's color at `t`, as a color expression gives it (alpha 1). */
const mapped = (name: string, t: number) => round(mapColor(name as never, t)!);

const SLIDER = { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } };

test('0540: pointSize and color are declared per point of a stepped set', t => {
  // Ticket 2064 adds `color`, a color expression per point; 2069 removes `colorValue`.
  t.deepEqual(
    [...(PER_SAMPLE_PROPERTIES['point-set'] ?? [])].sort(),
    [
      'point-color',
      'point-halo-width',
      'point-line-color',
      'point-line-width',
      'point-opacity',
      'point-size',
    ],
    'the compiler is told'
  );
  t.end();
});

test('0540: pointSize and color vary per point; a slider in them builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      SLIDER,
      {
        id: 'p',
        value: '{ (k, sin(k)) : k in 0..4..1 }',
        display: {
          'point-size': '4 + a*k/2',
          'point-color': "colormap(normalize(k, 0, 4), 'magma')",
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('p') as PointsLayer;
  t.deepEqual(round(layer.perPoint.sizes), [4, 4.5, 5, 5.5, 6], 'a diameter per point');
  const colors = round(layer.perPoint.colors)!;
  t.equal(colors.length, 20, 'an RGBA per point');
  t.deepEqual(colors.slice(0, 4), mapped('magma', 0), 'k = 0 at the low end of the map');
  t.deepEqual(colors.slice(8, 12), mapped('magma', 0.5), 'k = 2 in the middle');
  t.deepEqual(colors.slice(16, 20), mapped('magma', 1), 'k = 4 at the high end');
  const s = layer.markers.state;
  t.ok(s.perPointSize && s.perPointColor, 'both per-point flags on');
  t.deepEqual(
    [...(plot.describe('p')?.perSample ?? [])].sort(),
    ['point-color', 'point-size'],
    'describe lists point-size and point-color'
  );

  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  for (let k = 0; k <= 20; k++) plot.setValue('a', k / 5);
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    '21 slider steps: no shader module, no pipeline'
  );
  t.deepEqual(round(layer.perPoint.sizes), [4, 6, 8, 10, 12], 'the sizes follow a = 4');
  t.equal(plot.dataLayers.get('p'), layer, 'the same layer');

  // Another map and range is a buffer write.
  plot.set({
    cells: [
      SLIDER,
      {
        id: 'p',
        value: '{ (k, sin(k)) : k in 0..4..1 }',
        display: {
          'point-size': '4 + a*k/2',
          'point-color': "colormap(normalize(k, 0, 8), 'viridis')",
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(
    round(layer.perPoint.colors)!.slice(16, 20),
    mapped('viridis', 0.5),
    'k = 4 halfway between 0 and 8'
  );
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    'a new map builds nothing'
  );
  t.end();
});

test('2269: a border of its own color round a filled marker, varying per point as point-color may (D58 P5, P2.5)', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      SLIDER,
      {
        id: 'p',
        value: '{ (k, 0) : k in 0..4..1 }',
        display: {
          'point-color': '#ffffff',
          'point-line-color': "colormap(normalize(k, 0, 4), 'magma')",
          'point-line-width': 'a * sqrt(k - 1)',
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('p') as PointsLayer;
  const s = layer.markers.state;
  t.deepEqual(s.fill, [1, 1, 1, 1], 'the inside is point-color');
  t.notOk(s.perPointColor, 'one fill for every point');
  t.ok(s.perPointLineColor && s.perPointLineWidth, 'the border varies per point');
  const lineColors = round(layer.perPoint.lineColors)!;
  t.deepEqual(lineColors.slice(0, 4), mapped('magma', 0), 'k = 0: the low end of the map');
  t.deepEqual(lineColors.slice(16, 20), mapped('magma', 1), 'k = 4: the high end');
  const widths = round(layer.perPoint.lineWidths)!;
  t.ok(Number.isNaN(widths[0]), 'k = 0: undefined, so the point is not drawn');
  t.deepEqual(widths.slice(1), [0, 1, 1.4142, 1.7321], 'a width per point');
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 2);
  t.deepEqual(
    round(layer.perPoint.lineWidths)!.slice(2),
    [2, 2.8284, 3.4641],
    'a slider moves them'
  );
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    'a buffer write: no shader module, no pipeline'
  );
  t.end();
});

test('2269: "point-color": "none" with a border width is a ring in the palette color (D58 P5)', t => {
  const plot = stubPlot(newLog()) as Plot & Internals;
  plot.set({
    cells: [
      {
        id: 'p',
        value: '{ (k, 0) : k in 0..4..1 }',
        display: { 'point-color': 'none', 'point-line-width': 2 },
      },
      { id: 'q', value: '{ (k, 1) : k in 0..4..1 }' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const ring = (plot.dataLayers.get('p') as PointsLayer).markers.state;
  const next = (plot.dataLayers.get('q') as PointsLayer).markers.state;
  t.deepEqual(ring.fill, [0, 0, 0, 0], 'hollow');
  t.deepEqual(
    round(ring.lineColor),
    round([0x1f / 255, 0x77 / 255, 0xb4 / 255, 1]),
    "the border: the palette's first color"
  );
  t.equal(ring.lineWidthPx, 2, 'two pixels wide');
  t.notDeepEqual(
    next.fill,
    ring.lineColor,
    'the ring took the palette color: the next cell takes the next'
  );
  t.end();
});

test('0540: an undefined value takes the inherited size or color (D38, ticket 0520)', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      {
        id: 'p',
        value: '{ (k, 0) : k in 0..4..1 }',
        display: {
          'point-size': 'sqrt(k - 1)',
          'point-color': "colormap(log(k - 2), 'viridis')",
        },
      },
    ],
    display: { 'point-size': 9, 'point-color': '#ff0000' },
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems: partly real values are fine');
  const layer = plot.dataLayers.get('p') as PointsLayer;
  t.deepEqual(
    round(layer.perPoint.sizes),
    [9, 0, 1, 1.4142, 1.7321],
    "k = 0 takes the plot's pointSize 9"
  );
  const colors = round(layer.perPoint.colors)!;
  t.deepEqual(
    colors.slice(0, 12),
    [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1],
    "k ≤ 2 take the inherited color, the plot's"
  );
  t.notDeepEqual(colors.slice(12, 16), [1, 0, 0, 1], 'k = 3 is mapped');
  t.end();
});

test('0540: a finite point set cannot vary pointSize: the 0417 warning', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [{ id: 'p', value: '{ (1, 2), (3, 4) }', display: { 'point-size': 'x' } }],
  } as PlotSpec);
  const [w] = problems(plot);
  t.equal(w?.code, 'display-not-per-sample');
  t.match(w?.message ?? '', /a stepped point set/);
  t.end();
});

/** Spy on a shape renderer's per-instance input, as handed by the layer. */
function spy(layer: ShapesLayer): { last: Record<string, number[] | null> } {
  const r = layer.shapes as unknown as { setPerInstance(v: Record<string, unknown>): void };
  const box = { last: {} as Record<string, number[] | null> };
  const original = r.setPerInstance.bind(r);
  r.setPerInstance = v => {
    box.last = Object.fromEntries(
      Object.entries(v).map(([k, a]) => [k, a ? round(a as ArrayLike<number>) : null])
    );
    original(v);
  };
  return box;
}

test('0581: per-element display is declared on circles, polygons, segments and texts', t => {
  // Ticket 2064 adds `color`, a color expression per element; 2069 removes `colorValue`;
  // 2270 names a shape's paints by part (D58 P6), each of which varies.
  const shape = (type: string) =>
    [
      'line-color',
      'line-width',
      'line-opacity',
      'line-dash-scale',
      'line-halo-width',
      'fill-color',
      'fill-opacity',
      'opacity',
    ].map(p => `${type}-${p}`);
  t.deepEqual(PER_SAMPLE_PROPERTIES.circle, shape('circle'));
  t.deepEqual(PER_SAMPLE_PROPERTIES.polygon, shape('polygon'));
  // Ticket 2267 (D58 P4): a segment is a line.
  t.deepEqual(PER_SAMPLE_PROPERTIES.segment, [
    'line-color',
    'line-width',
    'line-dash-scale',
    'line-opacity',
    'line-halo-width',
    'line-head-size',
  ]);
  // Ticket 2310: the halo's width per text.
  t.deepEqual(PER_SAMPLE_PROPERTIES.text, [
    'text-color',
    'text-size',
    'text-opacity',
    'text-halo-width',
  ]);
  t.end();
});

test('0581: a set of circles varies opacity, lineWidth and color per circle; a slider builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const spec = (display: Record<string, unknown>) =>
    ({
      cells: [SLIDER, { id: 'c', value: '{ circle((k, 0), 0.3) : k in 1..5..1 }', display }],
    }) as PlotSpec;
  plot.set(
    spec({
      'circle-opacity': 'k/5',
      'circle-line-width': 'a*k',
      'circle-line-color': "colormap(normalize(k, 1, 5), 'viridis')",
    })
  );
  t.deepEqual(problems(plot), [], 'no problems: "k is not defined" no more');
  const layer = plot.dataLayers.get('c') as ShapesLayer;
  const r = layer.shapes;
  t.deepEqual(
    r.perInstanceFlags,
    {
      color: true,
      lineWidth: true,
      opacity: true,
      headSize: false,
      dashScale: false,
      fillColor: false,
      lineOpacity: false,
      fillOpacity: false,
    },
    'the flags'
  );
  t.deepEqual(round(layer.lastDrawings!.attributes!['circle-opacity']), [0.2, 0.4, 0.6, 0.8, 1]);
  const box = spy(layer);
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  for (let k = 0; k <= 20; k++) plot.setValue('a', k / 5);
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    '21 slider steps: no shader module, no pipeline'
  );
  t.deepEqual(box.last.lineWidth, [4, 8, 12, 16, 20], 'widths follow a = 4');
  t.deepEqual(box.last.color!.slice(0, 4), mapped('viridis', 0), 'k = 1 at the low end');
  t.deepEqual(box.last.color!.slice(16, 20), mapped('viridis', 1), 'k = 5 at the high end');
  t.equal(r.length, 5, 'five circles');

  // An undefined line width leaves its circle out (not-drawn); an undefined opacity inherits.
  plot.set(spec({ 'circle-line-width': 'sqrt(k - 3)', 'circle-opacity': 'log(k - 2)' }));
  t.deepEqual(problems(plot), [], 'partly real values are fine');
  t.equal(r.length, 3, 'k = 1, 2 are not drawn');
  t.equal(plot.dataLayers.get('c'), layer, 'the same layer');

  // Off again: the uniforms apply.
  plot.set(spec({ 'circle-opacity': 0.5 }));
  t.deepEqual(
    r.perInstanceFlags,
    {
      color: false,
      lineWidth: false,
      opacity: false,
      headSize: false,
      dashScale: false,
      fillColor: false,
      lineOpacity: false,
      fillOpacity: false,
    },
    'off again'
  );
  t.equal(r.length, 5);
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    'turning them on and off builds nothing'
  );
  t.end();
});

test('2270: a set of circles varies its line, fill and whole opacities and its fill color per circle', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const spec = (display: Record<string, unknown>) =>
    ({
      cells: [SLIDER, { id: 'c', value: '{ circle((k, 0), 0.3) : k in 1..5..1 }', display }],
    }) as PlotSpec;
  plot.set(
    spec({
      'circle-line-opacity': 'k/5',
      'circle-fill-opacity': 'a - k/5',
      'circle-opacity': 'k/10',
      'circle-fill-color': "colormap(normalize(k, 1, 5), 'viridis')",
    })
  );
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('c') as ShapesLayer;
  const r = layer.shapes;
  t.deepEqual(
    r.perInstanceFlags,
    {
      color: false,
      lineWidth: false,
      opacity: true,
      headSize: false,
      dashScale: false,
      fillColor: true,
      lineOpacity: true,
      fillOpacity: true,
    },
    'the flags'
  );
  const box = spy(layer);
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 1.2);
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    'a slider step builds nothing'
  );
  t.deepEqual(box.last.lineOpacity, [0.2, 0.4, 0.6, 0.8, 1], 'line opacity per circle');
  t.deepEqual(box.last.fillOpacity, [1, 0.8, 0.6, 0.4, 0.2], 'fill opacity per circle, a = 1.2');
  t.deepEqual(box.last.opacity, [0.1, 0.2, 0.3, 0.4, 0.5], 'the whole opacity per circle');
  t.deepEqual(box.last.fillColor!.slice(0, 4), mapped('viridis', 0), 'k = 1 fills at the low end');
  t.deepEqual(box.last.fillColor!.slice(16, 20), mapped('viridis', 1), 'k = 5 at the high end');
  t.equal(box.last.color, null, 'the outline keeps one color');
  t.end();
});

test('0581: segments vary head size and opacity; polygons color per polygon', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      SLIDER,
      {
        id: 'v',
        value: '{ segment((m, 0), (m, 1)) : m in 0..3..1 }',
        display: { 'line-head-size': '6 + a*m', 'line-opacity': 'headSize_unused' },
      },
    ],
  } as PlotSpec);
  t.ok(problems(plot).length > 0, 'an unknown name is still an error');
  plot.set({
    cells: [
      SLIDER,
      {
        id: 'v',
        value: '{ segment((m, 0), (m, 1)) : m in 0..3..1 }',
        display: { 'line-head': 'end', 'line-head-size': '6 + a*m', 'line-opacity': '1 - m/4' },
      },
      {
        id: 'p',
        value: '{ polygon([(k, 0), (k + 1, 0), (k, 1)]) : k in 0..2..1 }',
        display: {
          'polygon-line-color': "colormap(normalize(k, 0, 2), 'magma')",
          'polygon-fill-color': "colormap(normalize(k, 0, 2), 'magma')",
          'polygon-fill-opacity': 1,
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const segments = plot.dataLayers.get('v') as ShapesLayer;
  t.deepEqual(round(segments.lastDrawings!.attributes!['line-head-size']), [6, 7, 8, 9]);
  t.deepEqual(
    segments.shapes.perInstanceFlags,
    {
      color: false,
      lineWidth: false,
      opacity: true,
      headSize: true,
      dashScale: false,
      fillColor: false,
      lineOpacity: false,
      fillOpacity: false,
    },
    'head sizes and opacities per segment'
  );
  const polygons = plot.dataLayers.get('p') as ShapesLayer;
  t.ok(polygons.shapes.perInstanceFlags.color, 'a color per polygon');
  t.ok(polygons.shapes.perInstanceFlags.fillColor, 'and a fill color per polygon');
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 3);
  t.deepEqual(
    round(segments.lastDrawings!.attributes!['line-head-size']),
    [6, 9, 12, 15],
    'the slider'
  );
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'builds nothing');
  t.end();
});

test('0710: a set of drawings scales its dash per element; a slider builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  // One dash and scale on each type, under its own names (D47).
  const typed = (type: string, d: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(d).map(([k, v]) => [`${type}-${k}`, v]));
  const spec = (display: Record<string, unknown>) =>
    ({
      cells: [
        SLIDER,
        {
          id: 'c',
          value: '{ circle((k, 0), 0.3) : k in 1..4..1 }',
          display: typed('circle', display),
        },
        {
          id: 'p',
          value: '{ polygon([(k, 0), (k + 1, 0), (k, 1)]) : k in 0..2..1 }',
          display: typed('polygon', display),
        },
        {
          id: 'v',
          // A segment is a line (D58 P4): `line-dash`, unprefixed.
          value: '{ segment((k, 0), (k, 1)) : k in 0..3..1 }',
          display,
        },
      ],
    }) as PlotSpec;
  plot.set(spec({ 'line-dash': 'dashed', 'line-dash-scale': 'a * (k % 2)' }));
  t.deepEqual(problems(plot), [], 'no problems');
  const circles = plot.dataLayers.get('c') as ShapesLayer;
  t.deepEqual(
    round(circles.lastDrawings!.attributes!['circle-line-dash-scale']),
    [1, 0, 1, 0],
    'every other one solid'
  );
  for (const id of ['c', 'p', 'v']) {
    const r = (plot.dataLayers.get(id) as ShapesLayer).shapes;
    t.ok(r.perInstanceFlags.dashScale, `${id}: a scale per element`);
    t.ok(r.dashed, `${id}: dashed`);
  }
  const box = spy(circles);
  drawAll(plot, log);
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  for (let k = 0; k <= 8; k++) {
    plot.setValue('a', k / 2);
    drawAll(plot, log);
  }
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'builds nothing');
  t.deepEqual(box.last.dashScale, [4, 0, 4, 0], 'the scales follow a = 4');

  // Per cell, a uniform: 0 is solid; undefined per element inherits it.
  plot.set(spec({ 'line-dash': [6, 4], 'line-dash-scale': 0 }));
  const r = circles.shapes;
  t.notOk(r.perInstanceFlags.dashScale, 'a constant is a uniform');
  t.notOk(r.dashed, 'scale 0: solid');
  plot.set(spec({ 'line-dash': [6, 4], 'line-dash-scale': 'sqrt(k - 3)' }));
  t.deepEqual(problems(plot), [], 'partly real is fine');
  t.equal(r.length, 4, 'an undefined scale draws its circle, at the inherited scale');
  plot.set(spec({ 'line-dash': 'solid', 'line-dash-scale': 'k' }));
  t.notOk(r.dashed, 'no pattern: solid whatever the scale');
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'still nothing');
  t.end();
});

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  fontSize: 32,
  fieldRange: 4,
  glyphs: new Map([...'abcdefghijklmnopqrstuvwxyz0123456789'].map(c => [c, glyph])),
} as unknown as FontAtlas;

test('0581: a set of texts varies fontSize, opacity and color per label', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const services = (plot as unknown as { services: { device: GPUDevice; text: unknown } }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device, 'bgra8unorm', atlas),
  };
  plot.set({
    cells: [
      SLIDER,
      {
        id: 't',
        value: "{ text('k', (k, 0)) : k in 1..3..1 }",
        display: {
          'text-size': '10 + a*k',
          'text-opacity': 'sqrt(k - 2)',
          'text-color': "colormap(normalize(k, 1, 3), 'viridis')",
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('t') as TextLayer;
  t.deepEqual(
    layer.applied.map(a => a.fontSize),
    [11, 12, 13],
    'a size per label'
  );
  t.deepEqual(
    layer.applied.map(a => round(a.color)),
    [
      [...mapped('viridis', 0).slice(0, 3), 1],
      [...mapped('viridis', 0.5).slice(0, 3), 0],
      [...mapped('viridis', 1).slice(0, 3), 1],
    ],
    'a color per label; k = 1 takes the inherited opacity, k = 2 is transparent'
  );
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 2);
  t.deepEqual(
    layer.applied.map(a => a.fontSize),
    [12, 14, 16],
    'the slider'
  );
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'builds nothing');
  t.end();
});

test('2310: a set of texts varies its halo width per label', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const services = (plot as unknown as { services: { device: GPUDevice; text: unknown } }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device, 'bgra8unorm', atlas),
  };
  plot.set({
    cells: [
      SLIDER,
      {
        id: 't',
        value: "{ text('k', (k, 0)) : k in 1..3..1 }",
        display: { 'text-halo-width': 'a * (k - 2)' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('t') as TextLayer;
  t.deepEqual(
    layer.applied.map(a => a.halo.width),
    [2, 0, 1],
    "a width per label; k = 1's is negative, so it takes the inherited width, 2"
  );
  plot.setValue('a', 2);
  t.deepEqual(
    layer.applied.map(a => a.halo.width),
    [2, 0, 2],
    'the slider'
  );
  t.end();
});

test('1380: a set whose members are written out takes a size per member', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      { value: 'a := {-1, 1}' },
      { value: 'b := {1, 2, 3}' },
      { id: 'p', value: '(a, b)', display: { 'point-size': '4 + 2 * b' } },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('p') as PointsLayer;
  t.deepEqual(round(layer.perPoint.sizes), [6, 8, 10, 6, 8, 10], 'a diameter per point');
  t.end();
});

test('2665: a selected label keeps its color, and its halo, with the ring outside them', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const services = (plot as unknown as { services: { device: GPUDevice; text: unknown } }).services;
  services.text = {
    createDataText: () => createDataTextContext(services.device, 'bgra8unorm', atlas),
  };
  const YELLOW = [1, 1, 0, 1];
  Object.assign(plot, { selectionHalo: { width: 4, color: YELLOW } });
  plot.set({
    cells: [
      {
        id: 't',
        value: "{ text('k', (k, 0)) : k in 1..3..1 }",
        display: { 'text-color': '#cccccc' },
      },
    ],
  } as PlotSpec);
  const layer = plot.dataLayers.get('t') as TextLayer & { rings: Map<number, unknown> };
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  const own = structuredClone(layer.applied);
  plot.select('t', 1);
  t.deepEqual(layer.applied, own, 'each keeps its color and its halo');
  t.deepEqual(
    [...layer.rings.keys()],
    [0, 1, 2],
    'every label of the selected set has a ring (ticket 2669)'
  );
  plot.select(null);
  t.equal(layer.rings.size, 0, 'cleared: no ring');
  t.deepEqual(layer.applied, own, 'and its own halo');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'nothing is built'
  );
  t.end();
});

test('2675: the selection’s ring is outside the text’s own halo, or a gap where that is narrower', t => {
  const mark = { color: [1, 0.8, 0, 1] as const, width: 4 };
  t.deepEqual(textRing(0, mark), { color: mark.color, gap: 2, width: 6 }, 'no halo: a gap of 2 px');
  t.deepEqual(textRing(3, mark), { color: mark.color, gap: 3, width: 7 }, 'outside its own halo');
  t.end();
});
