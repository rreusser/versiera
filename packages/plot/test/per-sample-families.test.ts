/**
 * Per-sample display on a family of curves (tickets 0970, 1355): a
 * `color` or `lineWidth` in the family's parameters, the stepped one
 * and the continuous one, arrives per vertex in the sweep's
 * `SetOutput.attributes` and is drawn per vertex, as a parametric
 * curve's is (ticket 0900). A slider in either re-samples with the same
 * kernels: no shader module, no pipeline. These were the mapped grid's
 * tests; ticket 1355 removed the grid, and a polar grid's rays are a family.
 * Ticket 2069 turned the `colorValue` tests to a color expression.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';
import type { Plot } from '../src/declarative/plot.js';
import type { SetOutput } from '@versiera/core/evaluator';
import { LINE_UNIFORMS } from '../src/render/webgpu/data-lines.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

function setUp(spec: unknown): { plot: Plot & Internals; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec as PlotSpec);
  return { plot, log };
}

interface SetLinesState {
  kind: string;
  lastSet: SetOutput | null;
  sampleCount: number;
  renderer: { perVertex: boolean; uniformData: Float32Array };
}

const VIEW = { 'x-range': [-4, 4], 'y-range': [-4, 4] };
const GRID = '{ (u*cos(v), u*sin(v)) : 0 <= u <= 3, v in -pi..pi..pi/5 }';

test('per-sample family of curves — a color in u colors each ray along its length', t => {
  const { plot } = setUp({
    view: VIEW,
    cells: [{ id: 'c', value: GRID, display: { 'line-color': "colormap(normalize(u), 'magma')" } }],
  });
  t.deepEqual(problems(plot), [], 'no problems: not dropped with a warning');
  const layer = plot.dataLayers.get('c') as unknown as SetLinesState;
  t.equal(layer.kind, 'parametric2D');
  t.ok(layer.renderer.perVertex, 'drawn per vertex');
  const out = layer.lastSet!;
  // The fitted call's argument, per vertex (D40 C11).
  const values = out.attributes!.fit_0;
  t.equal(values.length, out.xs.length, 'one value per vertex');
  let worst = 0;
  for (let k = 0; k < values.length; k++) {
    worst = Math.max(worst, Math.abs(values[k] - Math.hypot(out.xs[k], out.ys[k])));
  }
  t.ok(worst < 1e-9, `each value is the vertex's u (worst ${worst})`);
  t.equal(layer.renderer.uniformData[LINE_UNIFORMS.at.flags], 4, 'the color flag is set');
  t.deepEqual(plot.describe('c')?.perSample, ['line-color'], 'describe lists the color');
  t.end();
});

test('per-sample family of curves — a slider in the family or its attributes builds no shader or pipeline', t => {
  const { plot, log } = setUp({
    view: VIEW,
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } },
      {
        id: 'c',
        value: '{ (u*cos(v), a*u*sin(v)) : 0 <= u <= 3, v in -pi..pi..pi/5 }',
        // A written range: a fitted one would re-run once more per step.
        display: {
          'line-color': "colormap(normalize(a*u, 0, 12), 'viridis')",
          'line-width': '1 + a*u/4',
        },
      },
    ],
  });
  t.deepEqual(problems(plot), []);
  const layer = plot.dataLayers.get('c') as unknown as SetLinesState;
  t.equal(
    layer.renderer.uniformData[LINE_UNIFORMS.at.flags],
    5,
    'the width and color flags are set'
  );
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  const before = layer.sampleCount;
  for (let k = 1; k <= 20; k++) {
    const a = k / 5;
    plot.setValue('a', a);
    const out = layer.lastSet!;
    const i = out.xs.length >> 1;
    // The color's per-vertex leaf, `normalize(a*u, 0, 12)` (D40 C6).
    const c = out.attributes!['line-color_0'][i] * 12;
    const w = out.attributes!['line-width'][i];
    if (Math.abs(w - (1 + c / 4)) > 1e-9) t.fail(`a = ${a}: width ${w}, color ${c}`);
  }
  t.equal(layer.sampleCount - before, 20, 'every step re-samples');
  t.equal(log.shaders.length, shaders, '20 steps build no shader module');
  t.equal(log.pipelines, pipelines, 'and no pipeline');
  t.equal(plot.dataLayers.get('c'), layer as unknown, 'the layer is kept');
  t.end();
});

test('per-sample family of curves — turning a per-vertex color on and off builds no pipeline', t => {
  const { plot, log } = setUp({ view: VIEW, cells: [{ id: 'c', value: GRID }] });
  const layer = plot.dataLayers.get('c');
  const pipelines = log.pipelines;
  plot.set({
    view: VIEW,
    cells: [
      { id: 'c', value: GRID, display: { 'line-color': "colormap(normalize(v), 'viridis')" } },
    ],
  });
  t.deepEqual(problems(plot), []);
  t.equal(plot.dataLayers.get('c'), layer, 'the layer is kept');
  const state = layer as unknown as SetLinesState;
  t.equal(state.renderer.uniformData[LINE_UNIFORMS.at.flags], 4, 'colored');
  plot.set({ view: VIEW, cells: [{ id: 'c', value: GRID }] });
  t.equal(state.renderer.uniformData[LINE_UNIFORMS.at.flags], 0, 'and plain again');
  t.equal(log.pipelines, pipelines, 'no pipeline');
  t.end();
});
