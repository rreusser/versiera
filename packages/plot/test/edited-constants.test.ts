/**
 * An edit that changes only a constant the plan holds is drawn (ticket
 * 2562): a layer keeps its samples while its stage's key is equal, so the
 * key holds every such constant.
 *
 * GPU-free, as in implicit-curve.test.ts.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Cell } from '../src/declarative/spec.js';
import type { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';
import type { Function1DLayer } from '../src/plot-types/explicit2d.js';
import { makePlot } from './make-plot.js';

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
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

interface Internals {
  dataLayers: Map<string, unknown>;
}

function stubPlot(counts: Counts): Plot & Internals & { view: View } {
  const plot: Plot & Internals & { view: View } = makePlot<Internals & { view: View }>({
    device: countingDevice(counts),
    view: { xRange: [-2, 2], yRange: [-1.5, 1.5] },
  });
  return plot;
}

/** `cells` by id, set one after another on one plot; the key of `c`'s stage after each. */
function keys(sets: readonly Record<string, string>[]): string[] {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  return sets.map(cells => {
    plot.set({ cells: Object.entries(cells).map(([id, value]) => ({ id, value }) as Cell) });
    const stages = (plot as unknown as { cellStages: Map<string, { key: string }> }).cellStages;
    return stages.get('c')?.key ?? 'no stage';
  });
}

test('2562: a family of graphs follows an edit to the set it is lifted over', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  const set = (omega: string, y0: string) => {
    plot.set({
      cells: [
        { id: 'sinc', value: 'sinc(x) := sin(x)/x' },
        { id: 'omega', value: `omega := ${omega}` },
        { id: 'phi', value: 'phi := 1' },
        { id: 'y0', value: `y0 := ${y0}` },
        { id: 'c', value: 'y = y0 + sinc(omega * x)' },
      ] as Cell[],
    });
    const layer = plot.dataLayers.get('c') as Function1DLayer;
    return { layer, most: Math.max(...layer.lastSamples!.ys.filter(Number.isFinite)) };
  };
  const first = set('{1, 2, 3}', '{0, 1, 2}');
  t.ok(Math.abs(first.most - 3) < 0.01, `the highest curve peaks at 2 + 1 (${first.most})`);
  const second = set('{1, 2, 3}', '{0, 1, 4}');
  t.ok(Math.abs(second.most - 5) < 0.01, `y0 edited: at 4 + 1 (${second.most})`);
  t.equal(second.layer, first.layer, 'by the same layer');
  const n = second.layer.resampleCount;
  set('{1, 2, 5}', '{0, 1, 4}');
  t.equal(second.layer.resampleCount, n + 1, 'omega edited: sampled again');
  set('{1, 2, 5}', '{0, 1, 4}');
  t.equal(second.layer.resampleCount, n + 1, 'nothing edited: not');
  t.end();
});

test('2562: a family of implicit curves follows an edit to its set', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  const widest = (r: string) => {
    plot.set({
      cells: [
        { id: 'r', value: `r := ${r}` },
        { id: 'c', value: 'x^2 + y^2 = r^2' },
      ] as Cell[],
    });
    return Math.max(...(plot.dataLayers.get('c') as ImplicitCurveLayer).lastContour!.xs);
  };
  t.ok(Math.abs(widest('{0.5, 1}') - 1) < 1e-3);
  t.ok(Math.abs(widest('{0.5, 0.75}') - 0.75) < 1e-3, 'the outer circle shrinks');
  t.end();
});

test('2562: every constant an edit can change is in the key', t => {
  const edits: [string, Record<string, string>, Record<string, string>][] = [
    ['a list', { L: 'L := [1, 2]', c: 'y = L * x' }, { L: 'L := [1, 3]', c: 'y = L * x' }],
    ['a range of graphs', { c: '{ y = k*x : k in 1..3 }' }, { c: '{ y = k*x : k in 1..4 }' }],
    ['its step', { c: '{ y = k*x : k in 1..3 }' }, { c: '{ y = k*x : k in 1..3..0.5 }' }],
    ['a range of circles', { c: '{ x^2 + y^2 = k : k in 1..2 }' }, { c: '{ x^2 + y^2 = k : k in 1..3 }' }],
    ['points over a list', { c: '{ (v, 1) : v in [1, 2] }' }, { c: '{ (v, 1) : v in [1, 3] }' }],
    ['a point', { c: '(1, 2)' }, { c: '(1, 3)' }],
    ['a drawing', { c: 'circle((0, 0), 1)' }, { c: 'circle((0, 0), 2)' }],
    ['a label over a range', { c: "{ text('a', (k, 0)) : k in 1..3 }" }, { c: "{ text('b', (k, 0)) : k in 1..3 }" }],
  ]; // prettier-ignore
  for (const [name, before, after] of edits) {
    const [a, b, again] = keys([before, after, before]);
    t.notEqual(a, 'no stage', `${name}: draws`);
    t.notEqual(a, b, `${name}: an edit changes the key`);
    t.equal(a, again, `${name}: and undoing it restores it`);
  }
  t.end();
});

test('2562: an edit to another cell keeps the key', t => {
  for (const c of [
    'y = L * x',
    'x^2 + y^2 = L',
    '{ (k, k^2) : k in 1..3 }',
    "{ text('a', (k, 0)) : k in 1..3 }",
    '{ (t, t^2) : 0 <= t <= 1 }',
  ]) {
    const [a, b] = keys([
      { other: 'y = 1', L: 'L := [1, 2]', c },
      { other: 'y = sin(3*x) + x^2', L: 'L := [1, 2]', c },
    ]);
    t.equal(a, b, c);
  }
  t.end();
});
