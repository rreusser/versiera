/**
 * Per-sample display expressions (ticket 0065): a curve's `lineWidth`
 * or `color` that depends on the curve's variable arrives with the
 * samples and is drawn per vertex; a slider in it re-runs the curve's
 * stage with no new shader or pipeline; a problem is a diagnostic at the
 * property and the curve still draws. Ticket 2069 turned the tests that
 * used `colorValue` to `lineWidth` or a color expression.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { PER_SAMPLE_PROPERTIES } from '../src/declarative/display.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import type { Plot } from '../src/declarative/plot.js';
import type { CurveOutput } from '@versiera/core/evaluator';
import { LINE_UNIFORMS } from '../src/render/webgpu/data-lines.js';

// A color expression on a scalar field reads a map table, a texture.
const g = globalThis as Record<string, unknown>;
g.GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const slider = (value = 'm := 1'): Cell => ({ id: 'm', value, slider: { min: 0, max: 5 } }) as Cell;

const curve = (display: Record<string, unknown>, value = 'sin(x)'): Cell =>
  ({ id: 'curve', value, display }) as unknown as Cell;

interface LayerState {
  lastSamples: CurveOutput | null;
  resampleCount: number;
  currentColor: number[];
  renderer: { perVertex: boolean; uniformData: Float32Array };
}

const layerOf = (plot: Plot & Internals): LayerState =>
  plot.dataLayers.get('curve') as unknown as LayerState;

function setUp(spec: PlotSpec): { plot: Plot & Internals; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  return { plot, log };
}

test('per-sample display — the declarations', t => {
  t.deepEqual(PER_SAMPLE_PROPERTIES, {
    // Ticket 1315: a curve's color varies per sample.
    // Ticket 2310: a halo's width varies along a curve.
    'explicit-curve': [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
    ],
    'implicit-curve': [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
    ],
    'scalar-field': [
      'scalar-field-color',
      'scalar-field-contour-color',
      'scalar-field-contour-width',
      'scalar-field-contour-opacity',
      'scalar-field-opacity',
    ],
    // D58 P8 (ticket 2274): each contour family's color, width and opacity.
    'complex-field': [
      ...['mag', 'phase', 're', 'im'].flatMap(f =>
        ['color', 'width', 'opacity'].map(a => `complex-field-${f}-contour-${a}`)
      ),
      'complex-field-color',
      'complex-field-opacity',
    ],
    // Ticket 1005: the inside of a condition's region.
    'condition-region': ['region-fill-color', 'region-fill-opacity'],
    // Ticket 2064: a set's color varies per element.
    'point-set': [
      'point-color',
      'point-size',
      'point-line-color',
      'point-line-width',
      'point-opacity',
      // Ticket 2268: a halo's width per point of a set.
      'point-halo-width',
    ],
    // Ticket 2782: per line of a set of lines.
    line: [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
      'line-head-size',
    ],
    'parametric-curve': [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
      'line-head-size',
    ],
    trajectory: [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
      'line-head-size',
      'point-color',
      'point-size',
      'point-line-color',
      'point-line-width',
      'point-opacity',
      // Ticket 2268: a halo's width per point of a set.
      'point-halo-width',
    ],
    circle: [
      'circle-line-color',
      'circle-line-width',
      'circle-line-opacity',
      'circle-line-dash-scale',
      'circle-line-halo-width',
      'circle-fill-color',
      'circle-fill-opacity',
      'circle-opacity',
    ],
    polygon: [
      'polygon-line-color',
      'polygon-line-width',
      'polygon-line-opacity',
      'polygon-line-dash-scale',
      'polygon-line-halo-width',
      'polygon-fill-color',
      'polygon-fill-opacity',
      'polygon-opacity',
    ],
    // Ticket 2267 (D58 P4): a segment is a line.
    // Ticket 2268: a halo's width per element of a set.
    segment: [
      'line-color',
      'line-width',
      'line-dash-scale',
      'line-opacity',
      'line-halo-width',
      'line-head-size',
    ],
    text: ['text-color', 'text-size', 'text-opacity', 'text-halo-width'],
  });
  t.end();
});

test('per-sample display — lineWidth varies along the curve, per vertex', t => {
  const { plot } = setUp({ cells: [curve({ 'line-width': '1 + x^2' })] });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = layerOf(plot);
  t.ok(layer.renderer.perVertex, 'drawn per vertex');
  const s = layer.lastSamples!;
  const w = s.attributes?.['line-width'];
  t.ok(w && w.length === s.xs.length, 'one width per sample');
  let worst = 0;
  for (let k = 0; k < s.xs.length; k++)
    worst = Math.max(worst, Math.abs(w![k] - (1 + s.xs[k] ** 2)));
  t.ok(worst < 1e-9, `widths are 1 + x² (worst error ${worst})`);
  t.equal(
    layer.renderer.uniformData[LINE_UNIFORMS.at.flags],
    1,
    'the width flag is set, the color flag is not'
  );
  t.end();
});

test('per-sample display — a slider re-runs the stage, with no shader or pipeline', t => {
  const { plot, log } = setUp({
    cells: [
      slider(),
      curve({
        'line-width': '1 + m * abs(x)',
        'line-color': "colormap(normalize(m * x, -20, 20), 'viridis')",
      }),
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = layerOf(plot);
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 1; k <= 30; k++) {
    const m = k / 10;
    plot.setValue('m', m);
    const s = layer.lastSamples!;
    const i = s.xs.length >> 1;
    const w = s.attributes!['line-width'][i];
    // The color's per-sample leaf, `normalize(m * x, -20, 20)` (D40 C6).
    const c = s.attributes!['line-color_0'][i];
    const expected = (m * s.xs[i] + 20) / 40;
    if (Math.abs(w - (1 + m * Math.abs(s.xs[i]))) > 1e-9 || Math.abs(c - expected) > 1e-9) {
      t.fail(`m = ${m}: width ${w}, color value ${c} at x = ${s.xs[i]}`);
    }
  }
  t.pass('every step resampled the attributes at the new m');
  t.equal(log.shaders.length, shaders, '30 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(layerOf(plot), layer, 'the layer is kept');
  t.end();
});

test('per-sample display — y on an explicit curve is the drawn value (D40 C5, ticket 0562)', t => {
  const { plot } = setUp({ cells: [curve({ 'line-width': '1 + 3 * abs(y)' })] });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = layerOf(plot);
  t.ok(layer.renderer.perVertex, 'drawn per vertex');
  const s = layer.lastSamples!;
  const w = s.attributes!['line-width'];
  let worst = 0;
  for (let k = 0; k < s.xs.length; k++) {
    worst = Math.max(worst, Math.abs(w[k] - (1 + 3 * Math.abs(Math.sin(s.xs[k])))));
  }
  t.ok(worst < 1e-9, `widths are 1 + 3|sin(x)| (worst error ${worst})`);
  t.end();
});

test('per-sample display — editing only the attribute resamples', t => {
  const { plot } = setUp({ cells: [curve({ 'line-width': '1 + x^2' })] });
  const layer = layerOf(plot);
  const before = layer.resampleCount;
  plot.set({ cells: [curve({ 'line-width': '2 + x^2' })] });
  t.ok(layerOf(plot).resampleCount > before, 'a new attribute is a new picture');
  const s = layerOf(plot).lastSamples!;
  t.ok(Math.abs(s.attributes!['line-width'][0] - (2 + s.xs[0] ** 2)) < 1e-9);
  t.end();
});

test('per-sample display — problems are diagnostics at the property; the curve draws', t => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ 'line-width': 'x + 2i' }, /is never real \(its imaginary part is always 2\)/],
    [{ 'line-width': 'sqrt(z)' }, /real number/],
    [{ 'line-width': 'q' }, /`q` is not defined/],
  ];
  for (const [display, message] of cases) {
    const { plot } = setUp({ cells: [curve(display)] });
    const all = problems(plot);
    const key = Object.keys(display)[0];
    t.equal(all.length, 1, `${key}: one problem`);
    t.match(all[0]?.message ?? '', message, `${key}: ${all[0]?.message}`);
    t.deepEqual(all[0]?.path, ['cells', 0, 'display', key], `${key}: at the property`);
    t.ok(plot.dataLayers.has('curve'), `${key}: the curve still draws`);
  }
  const { plot } = setUp({
    cells: [
      {
        id: 'f',
        value: 'x * y',
        display: { 'scalar-field-contour-halo-width': 'x' },
      } as unknown as Cell,
    ],
  });
  t.equal(problems(plot)[0]?.code, 'display-reads');
  t.end();
});

test('per-sample display — named colors work as before', t => {
  const { plot } = setUp({ cells: [curve({ 'line-color': 'red', 'line-width': '3' })] });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = layerOf(plot);
  t.equal(
    layer.renderer.uniformData[LINE_UNIFORMS.at.flags],
    0,
    'nothing varies: the plain width and color'
  );
  t.deepEqual(layer.currentColor, [1, 0, 0, 1]);
  t.end();
});

// Ticket 0434: the curve's one renderer draws with or without a color
// per vertex, so neither direction of the switch builds anything. Ticket
// 2069: a color expression, where this was `colorValue`.
test('per-sample display — setting and clearing a per-sample color builds no shader or pipeline', t => {
  const varying = "colormap(normalize(a * cos(x), -2, 2), 'viridis')";
  const constant = 'oklch(0.7, 0.15, 360 * a)';
  const spec = (color?: string): PlotSpec =>
    ({
      cells: [
        { id: 'a', value: 'a := 1', slider: { min: 0.2, max: 1.6 } },
        { id: 'curve', value: 'y = a * sin(x)', display: color ? { 'line-color': color } : {} },
      ],
    }) as unknown as PlotSpec;
  const { plot, log } = setUp(spec(varying));
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = layerOf(plot);
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 0; k < 4; k++) {
    plot.set(spec());
    t.equal(
      layerOf(plot).renderer.uniformData[LINE_UNIFORMS.at.flags],
      0,
      `clear ${k + 1}: the color flag is off`
    );
    plot.set(spec(varying));
    t.equal(
      layerOf(plot).renderer.uniformData[LINE_UNIFORMS.at.flags],
      4,
      `set ${k + 1}: the color flag is on`
    );
    plot.set(spec(constant));
    t.equal(
      layerOf(plot).renderer.uniformData[LINE_UNIFORMS.at.flags],
      0,
      `constant ${k + 1}: one color, no flag`
    );
  }
  t.equal(log.shaders.length, shaders, '12 switches build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(layerOf(plot), layer, 'the layer is kept');
  t.end();
});

// Ticket 0417: editing the statement so the drawing changes keeps the
// display; what does not apply to the new drawing is not an error.
test('per-sample display — a statement that changes drawing keeps its display', t => {
  const display = {
    'line-color': "colormap(normalize(a * cos(x), -2, 2), 'coolwarm')",
    'line-width': '1 + 4 * abs(sin(x))',
  };
  const spec = (value: string): PlotSpec =>
    ({
      cells: [
        { id: 'a', value: 'a := 1', slider: { min: 0.2, max: 1.6 } },
        { id: 'curve', value, display },
      ],
    }) as unknown as PlotSpec;
  const { plot } = setUp(spec('y = a * sin(x)'));
  t.deepEqual(problems(plot), [], 'an explicit curve: no problems');
  t.ok(layerOf(plot).renderer.perVertex, 'drawn per vertex');

  // Ticket 0400: an implicit curve varies both too.
  plot.set(spec('y^2 = a * sin(x)'));
  t.deepEqual(problems(plot), [], 'an implicit curve: no problems');
  const implicit = plot.dataLayers.get('curve') as unknown as {
    kind: string;
    lastContour: { attributes?: Record<string, Float64Array> } | null;
  };
  t.equal(implicit.kind, 'implicit2D', 'the implicit curve draws');
  const attributes = Object.keys(implicit.lastContour?.attributes ?? {});
  t.ok(
    attributes.includes('line-color_0') && attributes.includes('line-width'),
    `with both per vertex: ${attributes}`
  );

  // A field draws no line: `line-color` does not apply to it (D47), and
  // `line-width`, which varies, is reported where it may vary.
  plot.set(spec('a * sin(x) * y'));
  const all = plot.diagnostics().filter(d => d.cellId === 'curve' && d.path?.[2] === 'display');
  const byKey = new Map(all.map(d => [d.path?.[3], d]));
  t.deepEqual([...byKey.keys()].sort(), ['line-color', 'line-width'], 'one diagnostic each');
  t.equal(byKey.get('line-color')?.code, 'display-not-applicable', '`line-color` does not apply');
  t.equal(
    plot.diagnostics().filter(d => d.severity === 'error').length,
    0,
    'a scalar field: no errors'
  );
  const d = byKey.get('line-width')!;
  t.equal(d.severity, 'warning', '`line-width` is a warning');
  t.equal(d.code, 'display-not-per-sample', '`line-width` is coded');
  t.match(d.message, /can vary on an explicit curve/, '`line-width` names where it varies');
  const field = plot.dataLayers.get('curve') as unknown as { kind: string };
  t.equal(field.kind, 'scalarField', 'the field draws');

  plot.set(spec('y = a * sin(x)'));
  t.deepEqual(problems(plot), [], 'back to an explicit curve: no problems');
  t.ok(layerOf(plot).renderer.perVertex, 'drawn per vertex again, with no edit to display');
  t.ok(layerOf(plot).lastSamples?.attributes?.['line-width'], 'the widths are sampled again');
  t.end();
});
