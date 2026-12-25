/**
 * Per-sample display over a plane (ticket 0400): an implicit curve's
 * `lineWidth` and `color` in its variables arrive per contour
 * vertex and are drawn per vertex; a field's `opacity` in its variables
 * is a function in the field's module that the renderer multiplies in.
 * A slider in either is a re-run or a uniform write: no shader module,
 * no pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import { PER_SAMPLE_RENDERERS } from '../src/declarative/display.js';
import { chooseDrawingFor } from '../src/plot-types/main.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import type { Plot } from '../src/declarative/plot.js';
import type { ContourOutput } from '@versiera/core/evaluator';
import { LINE_UNIFORMS } from '../src/render/webgpu/data-lines.js';
import { DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

function setUp(spec: unknown): { plot: Plot & Internals; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec as PlotSpec);
  return { plot, log };
}

interface ImplicitState {
  kind: string;
  lastContour: ContourOutput | null;
  contourCount: number;
  renderer: { perVertex: boolean; uniformData: Float32Array };
}

const VIEW = { 'x-range': [-3, 3], 'y-range': [-3, 3] };

test('per-sample plane — the renderer table agrees with PER_SAMPLE_RENDERERS', t => {
  for (const [meaning, kinds] of Object.entries(PER_SAMPLE_RENDERERS)) {
    const drawing = chooseDrawingFor(meaning as never, undefined).drawing;
    t.ok(kinds.includes(drawing.kind), `${meaning} draws with ${drawing.kind}`);
  }
  t.end();
});

test('per-sample plane — an implicit curve colors and widens per vertex', t => {
  const { plot } = setUp({
    view: VIEW,
    cells: [
      {
        id: 'c',
        value: 'x^2 + y^2 = 4',
        // Ticket 2069: a color expression, where this was `colorValue`.
        display: {
          'line-color': "colormap(normalize(atan2(y, x)), 'magma')",
          'line-width': '1 + y^2',
        },
      },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const layer = plot.dataLayers.get('c') as unknown as ImplicitState;
  t.equal(layer.kind, 'implicit2D');
  t.ok(layer.renderer.perVertex, 'drawn per vertex');
  const out = layer.lastContour!;
  // The fitted call's argument, per vertex (D40 C11).
  const color = out.attributes!.fit_0;
  const width = out.attributes!['line-width'];
  let worst = 0;
  for (let k = 0; k < out.xs.length; k++) {
    if (!Number.isFinite(out.xs[k])) continue;
    worst = Math.max(
      worst,
      Math.abs(color[k] - Math.atan2(out.ys[k], out.xs[k])),
      Math.abs(width[k] - (1 + out.ys[k] ** 2))
    );
  }
  t.ok(worst < 1e-9, `values at the vertices (worst ${worst})`);
  t.equal(
    layer.renderer.uniformData[LINE_UNIFORMS.at.flags],
    5,
    'the width and color flags are set'
  );
  t.end();
});

test('per-sample plane — a slider in an implicit attribute builds no shader or pipeline', t => {
  const { plot, log } = setUp({
    view: VIEW,
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } },
      { id: 'c', value: 'x^2 + y^2 = 4', display: { 'line-width': '1 + a * abs(x)' } },
    ],
  });
  t.deepEqual(problems(plot), []);
  const layer = plot.dataLayers.get('c') as unknown as ImplicitState;
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const before = layer.contourCount;
  for (let k = 1; k <= 20; k++) {
    const a = k / 5;
    plot.setValue('a', a);
    const out = layer.lastContour!;
    const i = out.xs.length >> 1;
    const w = out.attributes!['line-width'][i];
    if (Math.abs(w - (1 + a * Math.abs(out.xs[i]))) > 1e-9) t.fail(`a = ${a}: width ${w}`);
  }
  t.equal(layer.contourCount - before, 20, 'every step re-contours');
  t.equal(log.shaders.length, shaders, '20 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('c'), layer as unknown, 'the layer is kept');
  t.end();
});

test('per-sample plane — a scalar field multiplies in its per-pixel opacity', t => {
  const { plot, log } = setUp({
    view: VIEW,
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } },
      { id: 'f', value: 'x * y', display: { 'scalar-field-opacity': 'exp(-(x^2 + y^2) / a)' } },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const module = log.shaders.find(s => s.includes('fn sf_field'))!;
  t.ok(module, 'the field module');
  t.ok(
    module.includes('fn versiera_field_scalar_field_opacity(p: vec2<f32>) -> f32 {'),
    'the opacity function'
  );
  t.ok(module.includes('let o = versiera_field_scalar_field_opacity(p);'), 'behind the adapter');
  t.ok(
    module.includes('let po = versiera_opacity(') && module.includes('F.opacity * po'),
    'multiplied in the fragment shader'
  );
  const range = log.shaders.find(s => s.includes('fn rangeMain'))!;
  t.ok(
    range.includes('versiera_opacity(p, v) > 0.0'),
    'the range pass reads it too, so its uniforms stay in that layout'
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 1; k <= 20; k++) plot.setValue('a', k / 5);
  t.equal(log.shaders.length, shaders, '20 slider steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('per-sample plane — a complex field too; a uniform opacity is a uniform', t => {
  const { plot, log } = setUp({
    view: VIEW,
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
      {
        id: 'w',
        value: '(z - 1) / (z + 1)',
        display: { 'complex-field-opacity': 'min(1, abs(z) / 2)' },
      },
      { id: 'g', value: 'sin(z)', display: { 'complex-field-opacity': 'a' } },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const modules = log.shaders.filter(s => s.includes('fn fOfZ'));
  t.equal(modules.length, 2, 'two domain colorings');
  const [varying, plain] = modules.sort(
    (p, q) =>
      Number(q.includes('versiera_field_complex_field_opacity')) -
      Number(p.includes('versiera_field_complex_field_opacity'))
  );
  t.ok(
    varying.includes('let o = versiera_field_complex_field_opacity(p);'),
    'one varies per pixel'
  );
  t.ok(plain.includes('return 1.0;'), 'the other is opaque per pixel');
  const g = plot.dataLayers.get('g') as unknown as { renderer: { uniformData: Float32Array } };
  t.equal(
    g.renderer.uniformData[DC_UNIFORMS.at.opacity],
    0.5,
    "the slider's value is the uniform opacity"
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('a', 0.25);
  t.equal(g.renderer.uniformData[DC_UNIFORMS.at.opacity], 0.25, 'and follows it');
  t.equal(log.shaders.length, shaders, 'with no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('per-sample plane — describe lists the properties that vary, through a definition too (0499)', t => {
  const { plot } = setUp({
    view: VIEW,
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
      { value: 'w := (z - 5) / (z - 3 - i)' },
      { id: 'f', value: 'w', display: { 'complex-field-opacity': 'min(1, log(abs(w))^2)' } },
      {
        id: 'g',
        value: 'sin(x) * y',
        display: { 'scalar-field-opacity': 'a', 'scalar-field-color': 'tomato' },
      },
      {
        id: 'c',
        value: 'x^2 + y^2 = 4',
        display: { 'line-width': '1 + y^2', 'line-color': 'oklch(0.7, 0.15, 360 * a)' },
      },
      {
        id: 'e',
        value: 'y = sin(x)',
        display: { 'line-color': "colormap(normalize(x), 'magma')" },
      },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(
    plot.describe('f')?.perSample,
    ['complex-field-opacity'],
    'opacity reads z only through w, and varies over the plane'
  );
  t.equal(plot.describe('g')?.perSample, undefined, 'a slider is the same everywhere');
  t.deepEqual(
    plot.describe('c')?.perSample,
    ['line-width'],
    'only the varying one: a color that follows a slider is one color for the drawing'
  );
  t.deepEqual(plot.describe('e')?.perSample, ['line-color'], 'a color that varies along the curve');
  t.end();
});
