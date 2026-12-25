/**
 * `display.omit` in the viewer (ADR D36, ticket 0487): declared on every
 * drawing but a shader; a plot-level one is a schema problem; one of
 * sliders skips the draw while it is true, with no new shader, pipeline
 * or sample; one that varies is the compiler's, and `describe` says so.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Plot } from '../src/declarative/plot.js';
import type { Cell, PlotSpec } from '../src/declarative/spec.js';
import { checkDisplay, displayExpressions } from '../src/declarative/display.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

interface Renderable {
  render(): void;
}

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
  plot.set(spec);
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

const slider = (id: string, value: number): Cell =>
  ({ id, value: `${id} := ${value}`, slider: { min: 0, max: 1 } }) as Cell;

test('omit: declared per cell; a plot-level omit is a schema problem (D36 M6)', t => {
  t.deepEqual(checkDisplay({ omit: 'x^2 + y^2 < 1' }, 'cell').problems, [], 'a condition');
  t.deepEqual(checkDisplay({ omit: true }, 'cell').problems, [], 'or true or false');
  t.match(
    checkDisplay({ omit: 3 }, 'cell').problems[0]?.message ?? '',
    /expected a condition/,
    'a number is not one'
  );
  t.deepEqual(
    checkDisplay({ omit: 'x < 0' }, 'plot').problems,
    [
      {
        key: 'omit',
        message: 'omit is per cell; it reads x and y, which a plot-level value cannot',
      },
    ],
    'plot level: refused'
  );
  t.deepEqual(
    displayExpressions({ omit: false, lineWidth: 2 }),
    { omit: 'false' },
    'false is text'
  );
  t.end();
});

test('omit: a condition of sliders skips the draw, with no new shader or pipeline (D36 §4)', t => {
  const { plot, log, drawn } = setUp({
    cells: [
      slider('show', 1),
      { id: 'c', value: 'y = sin(x)', display: { omit: 'show < 0.5' } } as Cell,
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(drawn(), ['c'], 'show = 1: drawn');
  const layer = plot.dataLayers.get('c');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 0; k <= 20; k++) {
    plot.setValue('show', k / 20);
    t.deepEqual(drawn(), k / 20 < 0.5 ? [] : ['c'], `show = ${k / 20}`);
  }
  t.equal(log.shaders.length, shaders, '21 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('c'), layer, 'the layer is kept');
  t.deepEqual(problems(plot), [], 'no problems: hiding it is what was asked (D36 §5)');
  t.end();
});

test('omit: true hides the drawing; false and a varying condition draw it', t => {
  const { drawn } = setUp({
    cells: [
      { id: 'a', value: 'y = sin(x)', display: { omit: true } },
      { id: 'b', value: 'y = cos(x)', display: { omit: '1 > 2' } },
      { id: 'c', value: 'y = x', display: { omit: 'x^2 + y^2 < 1' } },
      { id: 'f', value: 'sin(x) * y', display: { omit: 'true' } },
    ] as Cell[],
  });
  t.deepEqual(drawn().sort(), ['b', 'c'], 'a and the field f are skipped; b and c drawn');
  t.end();
});

test('omit: describe appends the condition; the value is unchanged (D36 §1)', t => {
  const { plot } = setUp({
    cells: [{ id: 'c', value: 'y = sin(x)', display: { omit: 'x^2 + y^2 < 1' } } as Cell],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.match(
    plot.describe('c')?.reason ?? '',
    /, leaving out where `x\^2 \+ y\^2 < 1` \(display\.omit\)$/,
    plot.describe('c')?.reason
  );
  t.deepEqual(plot.describe('c')?.perSample, ['omit'], 'it varies per sample');
  t.end();
});

test('omit: a shader cell is told once that it does not apply', t => {
  const { plot } = setUp({
    cells: [
      {
        id: 'sh',
        shader: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
        display: { omit: 'x < 0' },
      } as Cell,
    ],
  });
  const at = plot.diagnostics().filter(d => d.path?.[2] === 'display' && d.path?.[3] === 'omit');
  t.deepEqual(
    at.map(d => [d.severity, d.code]),
    [['warning', 'display-not-applicable']],
    'one warning'
  );
  t.end();
});

// The domain coloring's offscreen texture (as complex-field-grid.test.ts).
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

test('omit: on a field, per pixel in its shader; a slider in it builds nothing (ticket 0488)', t => {
  const { plot, log, drawn } = setUp({
    view: { 'x-range': [-3, 3], 'y-range': [-3, 3] },
    cells: [
      { id: 'r', value: 'r := 1', slider: { min: 0.2, max: 2 } },
      { id: 'f', value: 'sin(x) * cos(y)', display: { omit: 'x^2 + y^2 < r^2' } },
      { id: 'g', value: '1 / z', display: { omit: 'abs(z) < r' } },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems: no display-not-per-sample warning any more');
  t.deepEqual(drawn().sort(), ['f', 'g'], 'both drawn');
  const scalar = log.shaders.find(s => s.includes('fn sf_field'))!;
  t.ok(scalar.includes('fn versiera_field_omit(p: vec2<f32>) -> bool'), 'the scalar field module');
  t.ok(scalar.includes('versiera_field_omit(p));'), 'folded into its entry');
  const complex = log.shaders.find(
    s => s.includes('fn fOfZ') && s.includes('versiera_field_omit')
  )!;
  t.ok(complex, 'the domain coloring module');
  t.ok(complex.includes('if (isNan || omitted) { discard; }'), 'which leaves the marker out');
  t.ok(complex.includes('dc_isMarker(w.x)'), 'in the log pass too');
  t.match(
    plot.describe('f')?.reason ?? '',
    /, leaving out where `x\^2 \+ y\^2 < r\^2` \(display\.omit\)$/,
    'describe says so'
  );
  t.deepEqual(plot.describe('g')?.perSample, ['omit'], 'it varies per pixel');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 0; k <= 20; k++) plot.setValue('r', 0.2 + (1.8 * k) / 20);
  t.equal(log.shaders.length, shaders, '21 slider steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});

test('omit: inpolygon clips a field; a slider vertex builds nothing (ticket 0510)', t => {
  const { plot, log, drawn } = setUp({
    view: { 'x-range': [-3, 3], 'y-range': [-2, 2] },
    cells: [
      { id: 'a', value: 'a := 0.2', slider: { min: -1, max: 1.9 } },
      { id: 'v4', value: 'v4 := a * i' },
      {
        id: 'g',
        value: '(z^2 - 1) / (z^2 + 1)',
        display: { omit: '!inpolygon(z, -2 - 1.5i, 2 - 1.5i, 2 + 1.5i, v4, -2 + 1.5i)' },
      },
      { id: 'p', value: 'polygon([-2 - 1.5i, 2 - 1.5i, 2 + 1.5i, v4, -2 + 1.5i])' },
    ] as Cell[],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  t.deepEqual(drawn().sort(), ['g', 'p'], 'both drawn');
  const complex = log.shaders.find(s => s.includes('versiera_field_omit'))!;
  t.ok(complex.includes('fn versiera_pip_edge('), 'the edge helper is in the module');
  t.equal(
    complex.split('versiera_pip_edge(p,').length - 1,
    5,
    'the test is unrolled over the five edges'
  );
  t.deepEqual(plot.describe('g')?.perSample, ['omit'], 'it varies per pixel');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  for (let k = 0; k <= 20; k++) plot.setValue('a', -1 + (2.9 * k) / 20);
  t.equal(log.shaders.length, shaders, '21 slider steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.end();
});
