/**
 * Ticket 2132: every drawing type has a `<type>-opacity`, and a line's,
 * `line-opacity`, reaches every line renderer (an explicit, an implicit
 * and a parametric curve, and points joined) as a uniform that
 * multiplies the alpha. A slider it reads fades the line without a new
 * shader, pipeline or resample.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { LineRenderer } from '../src/render/webgpu/data-lines.js';
import { PROPERTY_SPEC } from '../src/declarative/properties.js';
import { DISPLAY_PROPERTIES, readOpacity } from '../src/declarative/display.js';
import { drawAll, newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import { LINE_UNIFORMS } from '../src/render/webgpu/data-lines.js';

type Stub = Plot & Internals;

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const rendererOf = (plot: Stub, id: string): LineRenderer =>
  (plot.dataLayers.get(id) as unknown as { renderer: LineRenderer }).renderer;

const LINES = ['curve', 'ring', 'path', 'joined'];

const spec = (opacity: unknown): PlotSpec =>
  ({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: 0, max: 1 } },
      { id: 'curve', value: 'y = sin(x)', display: { 'line-opacity': opacity } },
      { id: 'ring', value: 'x^2 + y^2 = 1', display: { 'line-opacity': opacity } },
      {
        id: 'path',
        value: '{ (cos(t), sin(t)) : 0 <= t <= pi }',
        display: { 'line-opacity': opacity },
      },
      {
        id: 'joined',
        value: 'line((0, 0), (1, 1), (2, 0))',
        display: { 'line-opacity': opacity },
      },
    ],
  }) as PlotSpec;

function setUp(s: PlotSpec): { plot: Stub; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(s);
  return { plot, log };
}

test('2132: every drawing type declares <type>-opacity, a number in [0, 1] defaulting to 1', t => {
  const types = [...new Set(PROPERTY_SPEC.drawings.map(d => d.type))];
  for (const type of types) {
    const p = PROPERTY_SPEC.properties.find(e => e.name === `${type}-opacity`);
    if (!t.ok(p, `${type}-opacity`)) continue;
    t.equal(p!.drawing, type, `${type}-opacity belongs to ${type}`);
    t.equal(p!.type, 'number', `${type}-opacity is a number`);
    t.equal(p!.min, 0, `${type}-opacity min 0`);
    t.equal(p!.max, 1, `${type}-opacity max 1`);
    t.equal(p!.default, 1, `${type}-opacity default 1`);
    t.ok(p!.expression, `${type}-opacity takes an expression`);
    t.ok(p!.label && p!.group, `${type}-opacity has a label and a group`);
  }
  for (const d of DISPLAY_PROPERTIES) {
    const type = PROPERTY_SPEC.drawings.find(e => e.kind === d.kind)!.type;
    t.ok(
      d.properties.some(p => p.name === `${type}-opacity`),
      `the ${d.kind} renderer reads ${type}-opacity`
    );
  }
  t.end();
});

test('2132: readOpacity clamps to [0, 1] and reads anything else as 1', t => {
  t.equal(readOpacity({}, 'line-opacity'), 1, 'not set');
  t.equal(readOpacity({ 'line-opacity': 0.25 }, 'line-opacity'), 0.25);
  t.equal(readOpacity({ 'line-opacity': 2 }, 'line-opacity'), 1, 'above 1');
  t.equal(readOpacity({ 'line-opacity': -1 }, 'line-opacity'), 0, 'below 0');
  t.equal(readOpacity({ 'line-opacity': NaN }, 'line-opacity'), 1, 'NaN');
  t.equal(readOpacity({ 'line-opacity': 'a' }, 'line-opacity'), 1, 'unresolved text');
  t.end();
});

test('2132: line-opacity reaches every line renderer; 1 by default', t => {
  const { plot: plain } = setUp({
    cells: [
      { id: 'curve', value: 'y = sin(x)' },
      { id: 'ring', value: 'x^2 + y^2 = 1' },
      { id: 'path', value: '{ (cos(t), sin(t)) : 0 <= t <= pi }' },
      { id: 'joined', value: 'line((0, 0), (1, 1), (2, 0))' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plain), []);
  for (const id of LINES) t.equal(rendererOf(plain, id).opacity, 1, `${id}: 1 when not written`);

  const { plot } = setUp(spec(0.25));
  t.deepEqual(problems(plot), []);
  for (const id of LINES) t.equal(rendererOf(plot, id).opacity, 0.25, `${id}: 0.25`);
  t.end();
});

test('2132: the opacity is written to the line uniform after the color', t => {
  const { plot, log } = setUp({
    cells: [{ id: 'curve', value: 'y = sin(x)', display: { 'line-opacity': 0.25 } }],
  } as PlotSpec);
  drawAll(plot, log);
  const uniforms = log.writes.filter(([label]) => label === 'line-uniforms').at(-1);
  t.ok(uniforms, 'the line uniform was written');
  t.equal(uniforms?.[1][24], 0.25, 'float 24 of the uniform');
  t.end();
});

test('2132: a slider in line-opacity fades the line and builds nothing', t => {
  const { plot, log } = setUp(spec('a'));
  t.deepEqual(problems(plot), []);
  drawAll(plot, log);
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  const resamples = () =>
    (plot.dataLayers.get('curve') as unknown as { resampleCount: number }).resampleCount;
  const samples = resamples();
  for (const id of LINES) t.equal(rendererOf(plot, id).opacity, 0.5, `${id}: the slider's 0.5`);
  for (const v of [0, 0.75, 1]) {
    plot.setValue('a', v);
    drawAll(plot, log);
    for (const id of LINES) t.equal(rendererOf(plot, id).opacity, v, `${id}: ${v}`);
  }
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline'
  );
  t.equal(resamples(), samples, 'the curve is not resampled');
  t.end();
});

test('2132: the old name `opacity` on a line is an error naming line-opacity', t => {
  const { plot } = setUp({
    cells: [{ id: 'curve', value: 'y = sin(x)', display: { opacity: 0.5 } }],
  } as PlotSpec);
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.ok(
    errors.some(d => /line-opacity/.test(d.message)),
    'the message names line-opacity'
  );
  t.end();
});

// ---- ticket 2266 (D58 P3): an opacity along the curve, a dash scale per curve ----

/** The renderer's uploaded points, (x, y, width, opacity) each, and its flags. */
interface Uploaded {
  packed: Float32Array | null;
  uniformData: Float32Array;
  vertexDashScales: Float64Array | null;
}
const uploaded = (plot: Stub, id: string): Uploaded => rendererOf(plot, id) as unknown as Uploaded;
const flags = (plot: Stub, id: string): number =>
  uploaded(plot, id).uniformData[LINE_UNIFORMS.at.flags];
/** The opacity of each uploaded point. */
const opacities = (plot: Stub, id: string): number[] => {
  const p = uploaded(plot, id).packed!;
  return Array.from({ length: p.length / 4 }, (_, i) => p[4 * i + 3]);
};

const ALONG: Record<string, string> = {
  curve: 'exp(-x^2)',
  ring: 'abs(x)',
  path: 't / 6',
  joined: 'k / 5',
};

const along = (): PlotSpec =>
  ({
    cells: [
      { id: 'curve', value: 'y = sin(x)', display: { 'line-opacity': ALONG.curve } },
      { id: 'ring', value: 'x^2 + y^2 = 1', display: { 'line-opacity': ALONG.ring } },
      {
        id: 'path',
        value: '{ (cos(t), sin(t)) : 0 <= t <= 6 }',
        display: { 'line-opacity': ALONG.path },
      },
      {
        id: 'joined',
        value: '{ line((k, 0), (k + 1, 1)) : k in 0..5 }',
        display: { 'line-opacity': ALONG.joined },
      },
    ],
  }) as PlotSpec;

test('2266: line-opacity varies along an explicit, implicit and parametric curve, and per line of a set', t => {
  const { plot } = setUp(along());
  t.deepEqual(problems(plot), [], 'no diagnostic');
  for (const id of LINES) {
    t.ok((flags(plot, id) & 2) !== 0, `${id}: the opacity varies per vertex (flag 2)`);
    const o = opacities(plot, id);
    t.ok(o.length > 2, `${id}: points uploaded`);
    t.ok(Math.max(...o) > Math.min(...o), `${id}: it differs along the line`);
  }
  // Each against its expression.
  const curve = plot.dataLayers.get('curve') as unknown as {
    lastSamples: { xs: Float64Array; attributes: Record<string, Float64Array> };
  };
  const s = curve.lastSamples;
  let worst = 0;
  for (let i = 0; i < s.xs.length; i++) {
    worst = Math.max(worst, Math.abs(s.attributes['line-opacity'][i] - Math.exp(-(s.xs[i] ** 2))));
  }
  t.ok(worst < 1e-9, `exp(-x^2) at each sample (worst ${worst})`);
  const joined = opacities(plot, 'joined');
  t.deepEqual(
    joined.map(v => Math.round(v * 5)),
    [0, 0, 0, 1, 1, 0, 2, 2, 0, 3, 3, 0, 4, 4, 0, 5, 5],
    'k / 5 at both ends of each line, and a break between two'
  );
  t.end();
});

test('2266: an undefined opacity is not drawn there; above 1 is 1', t => {
  const { plot } = setUp({
    cells: [
      { id: 'curve', value: 'y = sin(x)', display: { 'line-opacity': 'sqrt(x)' } },
      {
        id: 'joined',
        value: '{ line((k, 0), (k + 1, 1)) : k in 0..4 }',
        display: { 'line-opacity': 'k - 1' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no error or warning');
  const curve = plot.dataLayers.get('curve') as unknown as {
    lastSamples: { xs: Float64Array };
  };
  const xs = curve.lastSamples.xs;
  const o = opacities(plot, 'curve');
  t.equal(o.length, xs.length, 'no break in the curve');
  t.ok(
    xs.every((x, i) => (x < 0 ? o[i] === 0 : true)),
    'where sqrt(x) is undefined the opacity is 0'
  );
  t.ok(
    xs.every((x, i) => (x > 1 ? o[i] === 1 : true)),
    'where sqrt(x) is above 1 it is 1'
  );
  t.deepEqual(
    opacities(plot, 'joined'),
    [0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1],
    'k - 1 clamped to [0, 1]'
  );
  t.ok(
    plot.diagnostics().some(d => d.cellId === 'curve' && /not drawn/.test(d.message)),
    'the info says where it is not drawn'
  );
  t.end();
});

test('2266: an opacity along the curve replaces the line opacity, and clears with no new pipeline', t => {
  // The cells of `along()`, each with one opacity.
  const one = (opacity: number): PlotSpec => {
    const s = along();
    return {
      ...s,
      cells: s.cells.map(c => ({ ...c, display: { ...c.display, 'line-opacity': opacity } })),
    } as PlotSpec;
  };
  const { plot, log } = setUp(one(0.25));
  drawAll(plot, log);
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  for (const id of LINES) t.equal(flags(plot, id) & 2, 0, `${id}: one opacity`);
  plot.set(along());
  drawAll(plot, log);
  for (const id of LINES) t.ok((flags(plot, id) & 2) !== 0, `${id}: an opacity per vertex`);
  plot.set(one(0.5));
  drawAll(plot, log);
  for (const id of LINES) {
    t.equal(flags(plot, id) & 2, 0, `${id}: one opacity again`);
    t.equal(rendererOf(plot, id).opacity, 0.5, `${id}: 0.5`);
  }
  // The implicit curve's per-pixel field is built again for its new
  // stage: an opacity per vertex has none (a width per vertex neither).
  const fields = log.shaders.slice(before.shaders).filter(c => /versiera_field/.test(c));
  t.deepEqual(
    { shaders: log.shaders.length - fields.length, pipelines: log.pipelines - fields.length },
    before,
    'no line shader module or pipeline'
  );
  t.end();
});

test('2266: line-width varies per line of a set of lines', t => {
  const { plot } = setUp({
    cells: [
      {
        id: 'joined',
        value: '{ line((k, 0), (k + 1, 1)) : k in 0..4 }',
        display: { 'line-width': '1 + k' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no diagnostic');
  t.ok((flags(plot, 'joined') & 1) !== 0, 'the width varies per vertex (flag 1)');
  const p = uploaded(plot, 'joined').packed!;
  t.deepEqual(
    Array.from({ length: 5 }, (_, i) => p[12 * i + 2]),
    [1, 2, 3, 4, 5],
    '1 + k at each line'
  );
  t.end();
});

const FAMILY = '{ (t, k + sin(t)) : 0 <= t <= 6, k in 0..3 }';

test('2266: line-dash-scale "k % 2" dashes every other member of a family', t => {
  const { plot, log } = setUp({
    cells: [
      {
        id: 'family',
        value: FAMILY,
        display: { 'line-dash': 'dashed', 'line-dash-scale': 'k % 2' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no diagnostic');
  drawAll(plot, log);
  const r = uploaded(plot, 'family');
  t.ok((flags(plot, 'family') & 8) !== 0, 'the dash scale varies per vertex (flag 8)');
  const layer = plot.dataLayers.get('family') as unknown as {
    lastSet: { ys: Float64Array; xs: Float64Array };
  };
  const { xs, ys } = layer.lastSet;
  const scales = [...r.vertexDashScales!].filter(v => !Number.isNaN(v));
  t.equal(scales.length, xs.length, 'one scale per point');
  // Each point's member is the integer part of y - sin(x).
  t.ok(
    scales.every((k, i) => k === Math.round(ys[i] - Math.sin(xs[i])) % 2),
    'members 0 and 2 solid (0), 1 and 3 dashed (1)'
  );
  t.ok(rendererOf(plot, 'family').dashed, 'the pattern is drawn');
  t.end();
});

test('2266: one line-dash-scale scales the pattern; 0 is solid; a slider rescales it, resampling nothing', t => {
  const { plot, log } = setUp({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 2 } },
      {
        id: 'curve',
        value: 'y = sin(x)',
        display: { 'line-dash': [6, 4], 'line-dash-scale': 'a' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  drawAll(plot, log);
  const r = rendererOf(plot, 'curve');
  const period = () => uploaded(plot, 'curve').uniformData[LINE_UNIFORMS.at.dash];
  const dpr = period() / 10;
  t.equal(r.dashScale, 1, "the slider's 1");
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  const resamples = () =>
    (plot.dataLayers.get('curve') as unknown as { resampleCount: number }).resampleCount;
  const samples = resamples();
  plot.setValue('a', 2);
  drawAll(plot, log);
  t.equal(period(), 20 * dpr, 'scale 2 doubles the period');
  plot.setValue('a', 0);
  drawAll(plot, log);
  t.notOk(r.dashed, 'scale 0 is solid');
  t.equal(resamples(), samples, 'not resampled');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline'
  );
  t.end();
});
