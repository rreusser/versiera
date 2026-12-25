/**
 * Display values that are only partly real (ADR D38, ticket 0520): each
 * number property declares what an undefined value means, the renderers
 * receive `NaN` per sample where it is undefined, and a uniform value
 * that is undefined hides the drawing (`not-drawn`) or lets the inherited
 * value apply (`unset`), with a warning that follows the slider and no
 * new shader or pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { CurveOutput, ContourOutput } from '@versiera/core/evaluator';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Plot } from '../src/declarative/plot.js';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { DISPLAY_PROPERTIES, undefinedMeaning } from '../src/declarative/display.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import { DC_CONTOUR, DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';

const VIEW = { 'x-range': [-3, 3], 'y-range': [-3, 3] } as const;

// The domain coloring's offscreen texture (as complex-field-grid.test.ts).
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

interface Renderable {
  render(): void;
}

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

/** A stub plot that can `render()`, recording which cells' layers draw. */
function setUp(spec: PlotSpec): {
  plot: Plot & Internals & Renderable;
  log: GpuLog;
  drawn: () => string[];
} {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals & Renderable;
  const internals = plot as unknown as Record<string, unknown>;
  internals.canvas = { width: 0, height: 0, style: {} };
  internals.gpu = {
    device: (internals.services as { device: GPUDevice }).device,
    context: { getCurrentTexture: () => ({ createView: () => ({}) }) },
  };
  plot.set({ view: VIEW, ...spec } as PlotSpec);
  const drawn = () => {
    const out: string[] = [];
    for (const [id, layer] of plot.dataLayers) {
      (layer as unknown as { draw: () => void }).draw = () => out.push(id);
    }
    plot.render();
    return out;
  };
  return { plot, log, drawn };
}

const curveSamples = (plot: Plot & Internals, id: string): CurveOutput =>
  (plot.dataLayers.get(id) as unknown as { lastSamples: CurveOutput }).lastSamples;

const infosAt = (plot: Plot, property: string): string[] =>
  plot
    .diagnostics()
    .filter(d => d.severity === 'info' && d.path?.[2] === 'display' && d.path[3] === property)
    .map(d => d.message);

test('partial display — every number property declares what undefined means (D38 R2)', t => {
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      if (p.type !== 'number') continue;
      const want =
        p.name.endsWith('line-width') ||
        // A contour's width (D58 P9, P8): no line there.
        /^(scalar|complex)-field(-\w+)?-contour-width$/.test(p.name) ||
        p.name === 'scalar-field-opacity' ||
        p.name === 'complex-field-opacity' ||
        // A segment's opacity is inherited where undefined, as a shape's (ticket 2267).
        (p.name === 'line-opacity' && d.kind !== 'segment')
          ? 'not-drawn'
          : 'unset';
      t.equal(p.undefined, want, `${d.kind}.${p.name}: ${want}`);
    }
  }
  t.equal(undefinedMeaning('explicit2D', 'line-color'), undefined, 'a color has none');
  t.equal(undefinedMeaning('points', 'point-opacity'), 'unset', "a point's opacity is unset");
  t.end();
});

test('partial display — example 1: a width undefined for x < 0 hides the curve there', t => {
  const { plot, drawn } = setUp({
    cells: [{ id: 'c', value: 'y = sin(x)', display: { 'line-width': 'sqrt(x)' } }] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.match(infosAt(plot, 'line-width')[0] ?? '', /there the curve is not drawn/, 'the info');
  const s = curveSamples(plot, 'c');
  const w = s.attributes!['line-width'];
  let bad = 0;
  for (let k = 0; k < s.xs.length; k++) {
    const x = s.xs[k];
    if (x < 0 ? !Number.isNaN(w[k]) : Math.abs(w[k] - Math.sqrt(x)) > 1e-9) bad++;
  }
  t.equal(bad, 0, 'NaN for x < 0, √x elsewhere: the renderer draws width 0 there');
  t.deepEqual(drawn(), ['c'], 'drawn');
  t.end();
});

// Ticket 2069: examples 4 and 5 colored through `colorValue`; a color
// expression says the same (D40 C8), and its undefined samples take the
// inherited color (D40 C7).
test('partial display — example 4: a color undefined for x ≤ 0 takes the inherited color', t => {
  const { plot } = setUp({
    cells: [
      { id: 'c', value: 'y = sin(x)', display: { 'line-color': "colormap(log(x), 'viridis')" } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.match(infosAt(plot, 'line-color')[0] ?? '', /there it takes the inherited color/, 'the info');
  const s = curveSamples(plot, 'c');
  const v = s.attributes!['line-color_0'];
  let bad = 0;
  for (let k = 0; k < s.xs.length; k++) {
    if (s.xs[k] <= 0 === Number.isFinite(v[k])) bad++;
  }
  t.equal(bad, 0, 'not finite exactly for x ≤ 0');
  t.end();
});

test('partial display — example 5: an implicit curve colored by log(y) per vertex', t => {
  const { plot } = setUp({
    cells: [
      { id: 'c', value: 'x^2 + y^2 = 4', display: { 'line-color': "colormap(log(y), 'viridis')" } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const out = (plot.dataLayers.get('c') as unknown as { lastContour: ContourOutput }).lastContour;
  const v = out.attributes!['line-color_0'];
  let bad = 0;
  for (let k = 0; k < v.length; k++) {
    const y = out.ys[k];
    if (Number.isNaN(y) || Math.abs(y) < 1e-6) continue;
    if (y < 0 === Number.isFinite(v[k])) bad++;
  }
  t.ok(v.length > 0, `${v.length} vertices`);
  t.equal(bad, 0, 'undefined below the axis, finite above');
  t.end();
});

test('partial display — examples 6 and 7: a field opacity off its real domain is guarded', t => {
  const { plot, log } = setUp({
    cells: [
      { id: 'f', value: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(x)' } },
      { id: 'w', value: 'w := (z - 5) / (z - 3 - i)' },
      { id: 'g', value: 'w', display: { 'complex-field-opacity': 'sqrt(abs(w) - 1)' } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const scalar = log.shaders.find(s => s.includes('fn sf_field'))!;
  t.ok(
    scalar.includes('fn versiera_field_scalar_field_opacity'),
    'the scalar field has its opacity function'
  );
  t.match(
    scalar.slice(scalar.indexOf('fn versiera_field_scalar_field_opacity')),
    /select\(3\.4028234e38, sqrt\(/,
    'ℝ⊥ sqrt, the marker off its domain'
  );
  t.ok(scalar.includes('abs(o) < 3.4028234e38'), 'which the adapter reads as opacity 0');
  const complex = log.shaders.find(
    s => s.includes('fn fOfZ') && s.includes('versiera_field_complex_field_opacity')
  );
  t.ok(complex, 'the complex field has its opacity function');
  t.end();
});

test('partial display — example 8: a uniform field opacity through 0 hides it, with no rebuild', t => {
  const { plot, log, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := 0.25', slider: { min: -1, max: 1 } },
      { id: 'f', value: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(a)' } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems at a = 0.25');
  t.deepEqual(drawn(), ['f'], 'drawn');
  const layer = plot.dataLayers.get('f');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = -10; k <= 10; k++) {
    plot.setValue('a', k / 10);
    const hidden = k < 0;
    t.deepEqual(drawn(), hidden ? [] : ['f'], `a = ${k / 10}: ${hidden ? 'hidden' : 'drawn'}`);
    const warnings = problems(plot);
    if (hidden) {
      t.deepEqual(
        warnings.map(d => [d.severity, d.message, d.path]),
        [
          [
            'warning',
            `\`scalar-field-opacity\` is not real at a = −${Math.abs(k / 10)} (\`sqrt(a)\`); the field is not drawn`,
            ['cells', 1, 'display', 'scalar-field-opacity'],
          ],
        ],
        'the warning names the value'
      );
    } else t.deepEqual(warnings, [], 'no warning');
  }
  t.equal(log.shaders.length, shaders, '21 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('f'), layer, 'the layer is kept');
  t.end();
});

test('partial display — example 9: a uniform width asin(a) at 1.5 hides the curve', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := 1.5', slider: { min: -2, max: 2 } },
      { id: 'c', value: 'y = sin(x)', display: { 'line-width': 'asin(a)' } },
    ] as Cell[],
  });
  t.deepEqual(drawn(), [], 'not drawn');
  t.deepEqual(
    problems(plot).map(d => d.message),
    ['`line-width` is not real at a = 1.5 (`asin(a)`); the curve is not drawn'],
    'with the warning'
  );
  plot.setValue('a', 0.5);
  t.deepEqual(drawn(), ['c'], 'a = 0.5: drawn');
  t.deepEqual(problems(plot), [], 'and the warning is gone');
  const layer = plot.dataLayers.get('c') as unknown as { renderer: { lineWidthCss: number } };
  t.ok(Math.abs(layer.renderer.lineWidthCss - Math.asin(0.5)) < 1e-9, 'at width asin(0.5)');
  t.end();
});

test('partial display — example 10: an undefined exponent lets the inherited value apply', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := -0.5', slider: { min: -1, max: 1 } },
      { id: 'g', value: 'sin(z)', display: { 'complex-field-shading-exponent': 'sqrt(a)' } },
    ] as Cell[],
  });
  t.deepEqual(drawn(), ['g'], 'drawn');
  t.deepEqual(
    problems(plot).map(d => d.message),
    [
      '`complex-field-shading-exponent` is not real at a = −0.5 (`sqrt(a)`); the inherited 2 applies',
    ],
    'with the warning'
  );
  const layer = plot.dataLayers.get('g') as unknown as {
    renderer: { uniformData: Float32Array };
  };
  t.ok(
    Math.abs(layer.renderer.uniformData[DC_UNIFORMS.at.shadingExponent] - 2) < 1e-6,
    'exponent 2'
  );
  plot.setValue('a', 0.64);
  t.deepEqual(problems(plot), [], 'a = 0.64: no warning');
  t.ok(
    Math.abs(layer.renderer.uniformData[DC_UNIFORMS.at.shadingExponent] - 0.8) < 1e-6,
    'exponent √0.64 = 0.8'
  );
  t.end();
});

test('partial display — an undefined contour spacing lets the default apply (tickets 0507, 2274)', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := -100', slider: { min: -400, max: 400 } },
      {
        id: 'g',
        value: 'sin(z)',
        display: {
          'complex-field-octave-steps': 10,
          'complex-field-mag-contour-spacing': 'sqrt(a)',
        },
      },
    ] as Cell[],
  });
  t.deepEqual(drawn(), ['g'], 'drawn');
  t.deepEqual(
    problems(plot).map(d => d.message),
    [
      '`complex-field-mag-contour-spacing` is not real at a = −100 (`sqrt(a)`); the inherited 2 applies',
    ],
    'with the warning'
  );
  const layer = plot.dataLayers.get('g') as unknown as {
    renderer: { uniformData: Float32Array };
  };
  // The first family's spacing scale (D58 P8).
  const scale = () =>
    layer.renderer.uniformData[DC_UNIFORMS.at.contours + DC_CONTOUR.at.spacingScale];
  t.ok(Math.abs(scale() - 4) < 1e-6, 'spacing 2 at steps 10: scale 4');
  plot.setValue('a', 400);
  t.deepEqual(problems(plot), [], 'a = 400: no warning');
  t.ok(Math.abs(scale() - 40) < 1e-6, 'spacing √400 = 20: scale 40');
  t.end();
});

test('partial display — an out-of-range uniform value keeps its own wording', t => {
  const { plot, drawn } = setUp({
    cells: [
      { id: 'a', value: 'a := -1', slider: { min: -2, max: 2 } },
      { id: 'c', value: 'y = sin(x)', display: { 'line-width': 'a' } },
    ] as Cell[],
  });
  t.deepEqual(drawn(), ['c'], 'drawn at the inherited width (D38 "Not decided here")');
  t.match(problems(plot)[0]?.message ?? '', /at least 0, got -1, from `a`; it is not applied/);
  t.end();
});

test('partial display — example 16: a width and omit compose', t => {
  const { plot } = setUp({
    cells: [
      { id: 'c', value: 'y = sin(x)', display: { 'line-width': 'sqrt(x)', omit: 'x > 2' } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const s = curveSamples(plot, 'c');
  const w = s.attributes!['line-width'];
  let bad = 0;
  for (let k = 0; k < s.xs.length; k++) {
    const x = s.xs[k];
    if (x > 2.001 && !Number.isNaN(s.ys[k])) bad++; // left out by omit
    if (x < 0 && !Number.isNaN(w[k])) bad++; // hidden by the width
    if (x >= 0 && x < 1.999 && (Number.isNaN(s.ys[k]) || Number.isNaN(w[k]))) bad++;
  }
  t.equal(bad, 0, 'omit leaves out x > 2, the width hides x < 0, 0 ≤ x ≤ 2 is drawn');
  t.end();
});
