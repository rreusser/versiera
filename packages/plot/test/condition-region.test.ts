/**
 * Ticket 1005: a condition that reads the axes is drawn by the
 * conditionRegion layer. A slider in it and every display value are
 * uniforms (nothing is built), and it reads every region's properties.
 */

import './renderers.js';
import test from 'tape';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Cell } from '../src/declarative/spec.js';
import { makePlot } from './make-plot.js';

interface Counts {
  shaders: string[];
  pipelines: number;
  /** The last write to each buffer, by its label up to the colon. */
  writes: Record<string, number[]>;
}

/** A no-op device that counts what is built. */
function countingDevice(counts: Counts): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  const device: Record<string, unknown> = {
    createShaderModule: (desc: { code: string }) => {
      counts.shaders.push(desc.code);
      return proxy;
    },
    createRenderPipeline: () => {
      counts.pipelines++;
      return proxy;
    },
    createBuffer: (desc: { label?: string }) => ({
      name: desc.label?.split(':')[0],
      destroy: () => {},
    }),
    queue: {
      writeBuffer: (
        buffer: { name?: string },
        _offset: number,
        data: Float32Array | ArrayBuffer
      ) => {
        const values = data instanceof ArrayBuffer ? new Float32Array(data) : data;
        if (buffer.name) counts.writes[buffer.name] = [...values];
      },
      writeTexture: () => {},
      submit: () => {},
    },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

interface Internals {
  dataLayers: Map<string, { kind?: string; busy?(): boolean }>;
  currentResolutions: CellResolution[];
}

function stubPlot(): { plot: Plot & Internals; counts: Counts } {
  const counts: Counts = { shaders: [], pipelines: 0, writes: {} };
  const plot: Plot & Internals = makePlot<Internals>({ device: countingDevice(counts) });
  return { plot, counts };
}

const problems = (plot: Plot) => plot.diagnostics().filter(d => d.severity !== 'info');

const cells = (display?: object): Cell[] =>
  [
    { id: 'r', value: '-a < x < a && y > 0', ...(display ? { display } : {}) },
    { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } },
  ] as Cell[];

test('1005: a condition is drawn as a region, in one pass', t => {
  const { plot, counts } = stubPlot();
  plot.set({ cells: cells() });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(plot.dataLayers.get('r')?.kind, 'conditionRegion', 'its layer');
  t.equal(plot.describe('r')?.drawnAs, 'region', 'drawn as a region');
  t.deepEqual([counts.shaders.length, counts.pipelines], [1, 1], 'one module, one pipeline');
  t.end();
});

test('1005: a slider, a display value and a pan build nothing', t => {
  const { plot, counts } = stubPlot();
  plot.set({ cells: cells() });
  const built = counts.shaders.length + counts.pipelines;
  const before = counts.writes['condition-region-uniforms'];
  plot.setValue('a', 2);
  t.notDeepEqual(counts.writes['condition-region-uniforms'], before, 'the slider is a uniform');
  plot.set({
    cells: cells({
      'region-line-width': 5,
      'region-fill-opacity': 0.5,
      'region-line-halo-width': 2,
    }),
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const view = counts.writes['condition-region-view'];
  t.ok(view.includes(2.5), 'half the line width');
  t.ok(view.includes(4.5), 'and half its halo');
  t.ok(view.includes(0.5), "the fill's opacity");
  t.equal(counts.shaders.length + counts.pipelines, built, 'nothing built');
  t.end();
});

test('1005: a region takes the palette color, in its line and its fill', t => {
  const { plot, counts } = stubPlot();
  plot.set({ cells: cells() });
  const view = counts.writes['condition-region-view'];
  t.deepEqual(view.slice(8, 11), view.slice(16, 19), 'the same color');
  t.equal(view[19], 0.25, 'the inside at a quarter');
  t.end();
});

/** The curves of cell `r`'s boundary, one layer per side. */
const edgesOf = (plot: Internals) =>
  (plot.dataLayers.get('r') as unknown as { edges: { lastContour: { xs: Float64Array } | null }[] })
    .edges;

test('2787: a dashed boundary is a curve for each side, and the shader draws none', t => {
  const { plot, counts } = stubPlot();
  plot.set({ cells: cells({ 'region-line-dash': 'dashed', 'region-line-width': 5 }) });
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(plot.dataLayers.get('r')?.kind, 'conditionRegion', 'one layer');
  t.equal(edgesOf(plot).length, 3, '-a < x, x < a and y > 0');
  t.notOk(counts.writes['condition-region-view'].includes(2.5), 'no line in the shader');
  const right = () => Math.max(...edgesOf(plot)[1].lastContour!.xs);
  t.ok(Math.abs(right() - 1) < 1e-8, 'x = a');
  const built = counts.shaders.length + counts.pipelines;
  plot.setValue('a', 0.5);
  t.ok(Math.abs(right() - 0.5) < 1e-9, 'the boundary follows a slider');
  t.equal(counts.shaders.length + counts.pipelines, built, 'which builds nothing');
  plot.set({ cells: cells({ 'region-line-dash': 'dashed', 'region-line-width': 0 }) });
  t.equal(edgesOf(plot).length, 0, 'no line, no curves');
  plot.set({ cells: cells({ 'region-line-dash': 'solid', 'region-line-width': 5 }) });
  t.equal(edgesOf(plot).length, 0, 'solid has none');
  t.ok(counts.writes['condition-region-view'].includes(2.5), "it is the shader's again");
  t.end();
});

test('2787: a dash on the whole plot dashes its regions', t => {
  const { plot } = stubPlot();
  plot.set({ cells: cells() });
  plot.set({ display: { 'region-line-dash': 'dotted' } });
  t.equal(edgesOf(plot).length, 3, 'planned again with the boundary');
  plot.set({ display: { 'region-line-dash': 'solid' } });
  t.equal(edgesOf(plot).length, 0, 'and without it');
  t.end();
});

test('2787: a dashed region leaves the view as a solid one does', t => {
  for (const dash of ['solid', 'dashed']) {
    const { plot } = stubPlot();
    const { view } = plot as unknown as { view: View };
    view.apply({ xRange: null, yRange: null } as never);
    plot.set({ cells: cells({ 'region-line-dash': dash }) });
    t.deepEqual(view.viewport.xRange, [-1, 1], dash);
  }
  t.end();
});

test('2787: a fitted fill color has a range pass, run again by a slider', t => {
  const { plot, counts } = stubPlot();
  const color = "colormap(normalize(x^2 + y^2), 'viridis')";
  plot.set({ cells: cells({ 'region-fill-color': color }) });
  t.deepEqual(problems(plot), [], 'no problems');
  t.match(counts.shaders[0], /fn rangeMain/, 'in its module');
  const built = counts.shaders.length + counts.pipelines;
  plot.setValue('a', 2);
  t.ok(plot.dataLayers.get('r')!.busy!(), 'a new region is measured with the next frame');
  t.equal(counts.shaders.length + counts.pipelines, built, 'nothing built');
  t.end();
});
