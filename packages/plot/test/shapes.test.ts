/**
 * Tickets 0467, 0468, 2267: D34's `circle` and `polygon` and D58's `segment` draw, one or
 * a set, through `ShapesLayer` and the instanced renderers of
 * `render/webgpu/shapes.ts`. What reaches the renderer is read from the
 * layer; a slider and every display property is a buffer write, never a
 * shader module or pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import { DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import {
  LINE_HEADS,
  SegmentRenderer,
  CircleRenderer,
  PolygonRenderer,
  sharedEdges,
} from '../src/render/webgpu/shapes.js';
import { drawAll, newLog, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

interface Renderable {
  render(): void;
}

/** A stub plot that can `render()`, recording which cells' layers draw (as omit.test.ts). */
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

const layerOf = (plot: Plot & Internals, id: string) => plot.dataLayers.get(id) as ShapesLayer;
const values = (layer: ShapesLayer) => Array.from(layer.lastDrawings!.values);
const extentOf = (plot: Plot, layer: ShapesLayer) =>
  (plot as unknown as { view: { _layerExtents: Map<object, unknown> } }).view._layerExtents.get(
    layer
  );

test('0467, 2267: circle, polygon and segment have renderers', t => {
  const { plot } = setUp({
    cells: [
      { id: 'c', value: 'circle((0, 0), 1)' },
      { id: 'p', value: 'polygon([(0, 0), (1, 0), (0, 1)])' },
      { id: 'a', value: 'segment((0, 0), (1, 1))' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no warnings or errors');
  for (const id of ['c', 'p', 'a']) {
    t.ok(plot.dataLayers.has(id), `${id} has a layer`);
    t.notOk(/not drawn/.test(plot.describe(id)?.reason ?? ''), plot.describe(id)?.reason);
  }
  t.equal(layerOf(plot, 'c').shapes.constructor, CircleRenderer, 'a circle renderer');
  t.equal(layerOf(plot, 'p').shapes.constructor, PolygonRenderer, 'a polygon renderer');
  t.equal(layerOf(plot, 'a').shapes.constructor, SegmentRenderer, 'a segment renderer');
  t.equal(plot.describe('a')?.drawnAs, 'line', 'a segment is drawn as a line (D58 P4)');
  t.end();
});

test('0467: a circle and a set of circles reach the renderer, with their extent', t => {
  const { plot } = setUp({
    cells: [
      { id: 'one', value: 'circle((1, 2), 0.5)' },
      { id: 'rings', value: '{ circle((k, -1), 0.2*k) : k in 1..5..1 }' },
      { id: 'neg', value: '{ circle((k, 0), k) : k in -1..1..1 }' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  const one = layerOf(plot, 'one');
  t.deepEqual(values(one), [1, 2, 0.5], 'center and radius');
  t.equal(one.shapes.length, 1, 'one instance');
  t.deepEqual(
    extentOf(plot, one),
    { xRange: [0.5, 1.5], yRange: [1.5, 2.5] },
    'the circle reports its bounding box'
  );
  const rings = layerOf(plot, 'rings');
  t.equal(rings.shapes.length, 5, 'five instances');
  t.deepEqual(
    values(rings)
      .filter((_, i) => i % 3 === 2)
      .map(r => Math.round(r * 10) / 10),
    [0.2, 0.4, 0.6, 0.8, 1],
    'radii 0.2k'
  );
  t.equal(layerOf(plot, 'neg').shapes.length, 2, 'a negative radius draws nothing (D34 §2)');
  t.end();
});

test('0467: polygons from listed vertices, from a point set, and as a set', t => {
  const { plot } = setUp({
    cells: [
      { id: 'tri', value: 'polygon([(0, 0), (2, 0), (1, 1)])' },
      { id: 'hex', value: 'polygon([ (cos(t), sin(t)) : t in 0..2*pi..pi/3 ])' },
      { id: 'set', value: '{ polygon([(k, 0), (k + 1, 0), (k, 1)]) : k in 0..2..1 }' },
      {
        id: 'star',
        value: 'polygon([(0, 1), (0.59, -0.81), (-0.95, 0.31), (0.95, 0.31), (-0.59, -0.81)])',
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  const tri = layerOf(plot, 'tri');
  t.deepEqual(values(tri), [0, 0, 2, 0, 1, 1]);
  t.equal(tri.shapes.length, 1);
  t.deepEqual(extentOf(plot, tri), { xRange: [0, 2], yRange: [0, 1] }, 'its vertices');
  const hex = layerOf(plot, 'hex');
  // `0..2*pi..pi/3` includes its end (D53 §2): the last vertex repeats the first.
  const hv = values(hex);
  t.equal(hv.length, 14, 'seven vertices');
  t.ok(
    Math.abs(hv[12] - hv[0]) < 1e-12 && Math.abs(hv[13] - hv[1]) < 1e-12,
    'the last is the first'
  );
  t.equal(hex.shapes.length, 1, 'one polygon');
  t.equal(layerOf(plot, 'set').shapes.length, 3, 'three triangles');
  t.equal(layerOf(plot, 'star').shapes.length, 1, 'a self-intersecting polygon draws');
  t.end();
});

test('0467: polygon bands list every edge that reaches them', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const device = (plot as unknown as { services: { device: GPUDevice } }).services.device;
  const r = new PolygonRenderer({ device, format: 'bgra8unorm' });
  // A 40-gon star: alternate radii 1 and 0.4.
  const n = 40;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let k = 0; k < n; k++) {
    const rho = k % 2 === 0 ? 1 : 0.4;
    xs.push(rho * Math.cos((2 * Math.PI * k) / n));
    ys.push(rho * Math.sin((2 * Math.PI * k) / n));
  }
  // A polygon with two vertices, or one not finite, is left out.
  r.setData([...xs, 0, 1, 0, 1, NaN, 1], [...ys, 0, 1, 0, 0, 0, 1], [0, n, n + 2, n + 6]);
  t.equal(r.length, 1, 'the star; the others are left out');
  t.equal(r.bands[0], 20, 'ceil(n / 2) bands');
  t.equal(log.pipelines, 1, 'one pipeline');
  t.end();
});

test('a polygon edge that ends on a band boundary is in the bands on both sides of it', t => {
  const plot = stubPlot(newLog());
  const device = (plot as unknown as { services: { device: GPUDevice } }).services.device;
  const r = new PolygonRenderer({ device, format: 'bgra8unorm' });
  let uploaded: unknown[] = [];
  const spied = r as unknown as { upload(data: unknown[]): void };
  const upload = spied.upload.bind(r);
  spied.upload = data => {
    uploaded = data;
    upload(data);
  };
  // Symmetric about y = 0, where two vertices lie: the middle band boundary.
  // The shader finds a pixel's band in f32 and may land on either side.
  const n = 160;
  const at = Array.from({ length: n }, (_, k) => (2 * Math.PI * k) / n);
  r.setData(
    at.map(u => Math.cos(3 * u) + 6.8 * Math.cos(u)),
    at.map(u => Math.sin(3 * u) + 6.8 * Math.sin(u)),
    [0, n]
  );
  const [verts, polys, ranges, entries] = uploaded as [
    Float32Array,
    Uint32Array,
    Uint32Array,
    Uint32Array,
  ];
  const box = new Float32Array(polys.buffer);
  const [y0, y1, bands] = [box[1], box[3], r.bands[0]];
  const listed = (b: number, k: number) =>
    entries.subarray(ranges[2 * b], ranges[2 * b] + ranges[2 * b + 1]).includes(k);
  let onBoundary = 0;
  const missing: string[] = [];
  for (let k = 0; k < n; k++) {
    for (const y of [verts[2 * k + 1], verts[2 * ((k + 1) % n) + 1]]) {
      const band = ((y - y0) / (y1 - y0)) * bands;
      const b = Math.round(band);
      if (Math.abs(band - b) > 1e-4 || b === 0 || b === bands) continue;
      onBoundary++;
      for (const side of [b - 1, b]) if (!listed(side, k)) missing.push(`edge ${k}, band ${side}`);
    }
  }
  t.ok(onBoundary >= 4, 'the two vertices at the sides end two edges each on a boundary');
  t.deepEqual(missing, []);
  t.end();
});

test('2783: a polygon keeps its rings of three vertices or more', t => {
  const plot = stubPlot(newLog());
  const device = (plot as unknown as { services: { device: GPUDevice } }).services.device;
  const r = new PolygonRenderer({ device, format: 'bgra8unorm' });
  const gap = [NaN, NaN];
  const square = [0, 0, 1, 0, 1, 1, 0, 1];
  const set = (...polygons: number[][]) => {
    const xy = polygons.flat();
    const starts = [0];
    for (const p of polygons) starts.push(starts[starts.length - 1] + p.length / 2);
    r.setData(
      xy.filter((_, i) => i % 2 === 0),
      xy.filter((_, i) => i % 2 === 1),
      starts
    );
    return [r.length, r.bands[0]];
  };
  t.deepEqual(set([...square, ...gap, ...square]), [1, 4], 'the edges of both rings in its bands');
  t.deepEqual(set([...square, ...gap, 0, 0, 1, 1]), [1, 2], 'a ring of two vertices is left out');
  t.deepEqual(set([0, 0, 1, 1, ...gap, 0, 0]), [0, undefined], 'with no ring left, nothing');
  t.end();
});

test('2783: rings know which side of them is filled', t => {
  // A square, a hole in it wound the same way, and a square that fills the hole.
  const box = (a: number, b: number) => [a, a, b, a, b, b, a, b];
  const rings = [box(0, 4), box(1, 3), box(1, 3)];
  const w = sharedEdges(Float32Array.from(rings.flat()), [
    [
      [0, 4],
      [4, 4],
    ],
    [[8, 4]],
  ]);
  t.ok(w[0] & 0x80000000, 'the outer ring: filled inside');
  t.notOk(w[4] & 0x80000000, 'the hole: filled outside');
  t.deepEqual(
    [...w].map(v => v & 0x7fffffff),
    [0, 0, 0, 0, 2, 2, 2, 2, 1, 1, 1, 1],
    'the square in the hole is its neighbor all round'
  );
  // Two rings of one polygon side by side: the fill is one across the edge.
  const pair = sharedEdges(Float32Array.from([0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 2, 0, 2, 1, 1, 1]), [
    [
      [0, 4],
      [4, 4],
    ],
  ]);
  t.deepEqual(
    [...pair].map(v => v & 0x7fffffff),
    [0, 1, 0, 0, 0, 0, 0, 1],
    'joined to itself along the shared edge alone'
  );
  t.end();
});

test('2227: polygons that share an edge know their neighbor across it', t => {
  // Three unit squares in a row, the middle one wound the other way, and a
  // fourth square on top of the first (overlapping along its edges, not
  // adjacent). The second square's corner (1, 0) is two f32 steps off
  // its neighbor's, as a comprehension's neighbors compute theirs apart.
  const step = 2e-7;
  const squares: number[][] = [
    [0, 0, 1, 0, 1, 1, 0, 1],
    [1 + step, 0, 1, 1, 2, 1, 2, 0],
    [2, 0, 3, 0, 3, 1, 2, 1],
    [0, 0, 1, 0, 1, 1, 0, 1],
  ];
  const verts = Float32Array.from(squares.flat());
  const polygons: [number, number][] = squares.map((_, p) => [4 * p, 4]);
  const w = sharedEdges(
    verts,
    polygons.map(p => [p])
  );
  const across = (p: number, k: number) => w[4 * p + k] & 0x7fffffff;
  // Square 0: edge 1 is x = 1, shared with square 1 (index 1, word 2).
  t.equal(across(0, 1), 2, 'square 0 → square 1 across x = 1');
  t.equal(across(1, 0), 1, 'square 1 → square 0, though wound the other way');
  t.equal(across(1, 2), 3, 'square 1 → square 2 across x = 2');
  t.equal(across(2, 3), 2, 'square 2 → square 1');
  t.equal(across(0, 0) + across(0, 2) + across(0, 3), 0, 'the overlapping copy is no neighbor');
  t.equal(across(3, 1), 0, 'nor is it one across x = 1: square 0 has it already');
  t.ok(w[0] & 0x80000000, 'counterclockwise: inside to the left');
  t.notOk(w[4] & 0x80000000, 'clockwise: inside to the right');
  t.end();
});

test('0468, 2267: segments, one and a set, with extents', t => {
  const { plot } = setUp({
    cells: [
      { id: 'a', value: 'segment((0, 0), (1, 2))' },
      {
        id: 'field',
        value: '{ segment((m, n), (m - n/4, n + m/4)) : m in -2..2..1, n in -2..2..1 }',
      },
      { id: 'z', value: 'segment(0, 1 + i)' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  const a = layerOf(plot, 'a');
  t.deepEqual(values(a), [0, 0, 1, 2], 'start then end');
  t.deepEqual(extentOf(plot, a), { xRange: [0, 1], yRange: [0, 2] });
  t.equal(layerOf(plot, 'field').shapes.length, 25, '25 segments');
  t.deepEqual(values(layerOf(plot, 'z')), [0, 0, 1, 1], 'complex positions');
  t.end();
});

test('0467, 0468: display properties are uniforms; sliders move geometry; nothing is built', t => {
  const cells = (display: Record<string, Record<string, unknown>> = {}) =>
    ({
      cells: [
        { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
        { id: 'c', value: 'circle((0, 0), a)', display: display.c ?? {} },
        { id: 'p', value: 'polygon([(0, 0), (a, 0), (0, 1)])', display: display.p ?? {} },
        { id: 'set', value: '{ circle((k, 0), a/k) : k in 1..3..1 }' },
        { id: 'arr', value: 'segment((0, 0), (1, a))', display: display.arr ?? {} },
      ],
    }) as PlotSpec;
  const { plot, log } = setUp(cells());
  t.deepEqual(problems(plot), []);
  const [c, p, arr, set] = ['c', 'p', 'arr', 'set'].map(id => layerOf(plot, id));
  drawAll(plot, log);
  t.equal(c.shapes.state.fillOpacity, 0, 'a shape is not filled by default (D58 P6)');
  t.deepEqual(c.shapes.state.fill, c.shapes.state.color, 'its fill color is the palette color');
  t.equal(c.shapes.state.lineOpacity, 1, 'an opaque outline');
  t.equal(c.shapes.state.lineWidthPx, 2, 'the curves width');
  t.equal(arr.shapes.state.heads, 0, 'no head by default (D58 P3)');
  t.equal(arr.shapes.state.headSizePx, 10, 'headSize 10');
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  t.equal(built.shaders, 4, 'one module per layer');

  for (let k = 1; k <= 10; k++) {
    plot.setValue('a', 1 + k / 10);
    drawAll(plot, log);
  }
  t.deepEqual(values(c), [0, 0, 2], 'the radius follows a');
  t.deepEqual(values(p), [0, 0, 2, 0, 0, 1], 'a vertex follows a');
  t.deepEqual(values(arr), [0, 0, 1, 2], 'the tip follows a');
  t.equal(Math.round(values(set)[2] * 100) / 100, 2, 'a set follows a');
  t.equal(c.runCount, 11, 'one run per slider step');

  plot.set(
    cells({
      c: {
        'circle-fill-color': '#ff0000',
        'circle-fill-opacity': 1,
        'circle-line-color': '#0000ff',
        'circle-line-width': '1 + a',
        'circle-opacity': 0.5,
      },
      p: { 'polygon-fill-opacity': 1, 'polygon-line-width': 0 },
      arr: { 'line-head': 'both', 'line-head-size': 16, 'line-color': 'black' },
    })
  );
  t.deepEqual(problems(plot), []);
  t.equal(layerOf(plot, 'c'), c, 'the same layer');
  t.deepEqual(c.shapes.state.fill, [1, 0, 0, 1], 'red fill');
  t.equal(c.shapes.state.fillOpacity, 1, 'drawn at fill opacity 1');
  t.deepEqual(c.shapes.state.color, [0, 0, 1, 1], 'blue outline');
  t.equal(c.shapes.state.opacity, 0.5);
  t.equal(c.shapes.state.lineWidthPx, 3, 'lineWidth 1 + a, a = 2');
  plot.setValue('a', 3);
  t.equal(c.shapes.state.lineWidthPx, 4, 'and it follows the slider');
  t.notDeepEqual(p.shapes.state.fill, p.shapes.state.color, 'the fill is not the outline’s color');
  t.equal(p.shapes.state.lineWidthPx, 0, 'no outline');
  t.equal(arr.shapes.state.heads, 3, 'both heads');
  t.equal(arr.shapes.state.headSizePx, 16);
  for (const heads of LINE_HEADS) {
    plot.set(cells({ arr: { 'line-head': heads } }));
  }
  t.equal(arr.shapes.state.heads, 0, 'none');
  plot.set(cells({ arr: { 'line-head': 'sideways' } }));
  t.ok(
    problems(plot).some(
      d => /line-head/.test(d.path?.join('.') ?? '') || /sideways/.test(d.message)
    ),
    'an unknown head is a problem'
  );
  drawAll(plot, log);
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    built,
    'sliders and display changes build no shader module and no pipeline'
  );
  t.end();
});

test('0467, 0468: hidden and omit leave a drawing out without rebuilding it', t => {
  const cells = (hidden: boolean) =>
    ({
      cells: [
        { id: 'show', value: 'show := 1', slider: { min: 0, max: 1 } },
        { id: 'c', value: 'circle((0, 0), 1)', ...(hidden ? { display: { visible: false } } : {}) },
        { id: 'p', value: 'polygon([(0, 0), (1, 0), (0, 1)])', display: { omit: 'show < 0.5' } },
        { id: 'arr', value: 'segment((0, 0), (1, 1))', display: { omit: true } },
      ],
    }) as PlotSpec;
  const { plot, log, drawn } = setUp(cells(false));
  t.deepEqual(problems(plot), []);
  t.deepEqual(drawn().sort(), ['c', 'p'], 'omit: true leaves the segment out');
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.set(cells(true));
  t.deepEqual(drawn(), ['p'], 'a hidden circle is not drawn');
  plot.setValue('show', 0);
  t.deepEqual(drawn(), [], 'an omit of sliders leaves the polygon out');
  plot.setValue('show', 1);
  plot.set(cells(false));
  t.deepEqual(drawn().sort(), ['c', 'p'], 'both back');
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'nothing built');
  t.end();
});

test('0467: omit on a set of circles leaves out the elements where it holds', t => {
  const { plot, log } = setUp({
    cells: [
      { id: 'a', value: 'a := 3', slider: { min: 0, max: 5 } },
      {
        id: 'rings',
        value: '{ circle((k, 0), 0.2) : k in 1..5..1 }',
        display: { omit: 'k > a' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), []);
  const rings = layerOf(plot, 'rings');
  t.equal(rings.shapes.length, 3, 'k = 4, 5 are left out');
  const built = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('a', 1);
  t.equal(rings.shapes.length, 1, 'the slider leaves out more');
  t.deepEqual({ shaders: log.shaders.length, pipelines: log.pipelines }, built, 'nothing built');
  t.end();
});

test('2270: a shape has a line part and a fill part, each with its own opacity (D58 P6)', t => {
  const cells = (c: Record<string, unknown>, p: Record<string, unknown> = {}) =>
    ({
      cells: [
        { id: 'c', value: 'circle((0, 0), 1)', display: c },
        { id: 'p', value: 'polygon([(0, 0), (1, 0), (0, 1)])', display: p },
      ],
    }) as PlotSpec;
  const { plot } = setUp(cells({}));
  t.deepEqual(problems(plot), []);
  const [c, p] = ['c', 'p'].map(id => plot.dataLayers.get(id) as unknown as ShapesLayer);
  const palette = [c.shapes.state.color, p.shapes.state.fill];
  t.notDeepEqual(palette[0], palette[1], 'each takes the next palette color');
  // D68 L4: a circle starts as an outline, and a polygon filled.
  t.deepEqual(c.shapes.state.fill, c.shapes.state.color, 'circle: its fill has its color too');
  t.notDeepEqual(p.shapes.state.color, p.shapes.state.fill, 'polygon: its outline has another');
  t.deepEqual([c.shapes.state.fillOpacity, p.shapes.state.fillOpacity], [0, 1], 'the fills');
  t.deepEqual([c.shapes.state.lineOpacity, p.shapes.state.lineOpacity], [1, 1], 'the outlines');

  // A tint is one property.
  plot.set(cells({ 'circle-fill-opacity': 0.2 }));
  t.deepEqual(problems(plot), []);
  t.equal(c.shapes.state.fillOpacity, Math.fround(0.2), 'a tinted disc');
  t.deepEqual(c.shapes.state.fill, palette[0], 'in the palette color');
  t.equal(c.shapes.state.lineOpacity, 1, 'under a solid outline');

  // No outline; a whole opacity that multiplies both.
  plot.set(cells({ 'circle-fill-opacity': 1, 'circle-line-opacity': 0, 'circle-opacity': 0.5 }));
  t.deepEqual(problems(plot), []);
  t.equal(c.shapes.state.lineOpacity, 0, 'no outline');
  t.equal(c.shapes.state.fillOpacity, 1, 'the disc');
  t.equal(c.shapes.state.opacity, 0.5, 'halves both in the shader');

  // D63 S7: the polygon takes `themeColor(@cell)`, its place among the
  // cells that draw, whether or not the circle before it writes a color.
  plot.set(cells({ 'circle-line-color': 'black' }));
  t.deepEqual(p.shapes.state.fill, palette[1], "a colored circle moves no other cell's color");
  plot.set(cells({ 'circle-fill-color': 'black', 'circle-fill-opacity': 1 }));
  t.deepEqual(
    p.shapes.state.fill,
    palette[1],
    'a circle with only its fill colored takes one for its outline'
  );

  // The old names and keywords are errors naming their replacements.
  const errors = (c: Record<string, unknown>, p: Record<string, unknown> = {}) => {
    plot.set(cells(c, p));
    return problems(plot).map(d => [d.phase, d.path?.at(-1), d.message]);
  };
  const [[phase, key, message]] = errors({ 'circle-color': 'red' });
  t.deepEqual([phase, key], ['schema', 'circle-color'], 'circle-color: a schema error');
  t.match(message as string, /`circle-line-color`/, 'it names circle-line-color');
  t.match(errors({}, { 'polygon-color': 'red' })[0][2] as string, /`polygon-line-color`/);
  for (const kind of ['circle', 'polygon']) {
    for (const keyword of ['none', 'auto']) {
      const e = errors(
        kind === 'circle' ? { 'circle-fill-color': keyword } : {},
        kind === 'polygon' ? { 'polygon-fill-color': keyword } : {}
      );
      t.equal(e.length, 1, `${kind}-fill-color "${keyword}": one error`);
      t.match(
        e[0][2] as string,
        new RegExp(`${kind}-fill-opacity`),
        `${kind}-fill-color "${keyword}": it names ${kind}-fill-opacity`
      );
    }
  }
  t.end();
});

test('0467, 2267: the declared heads are the renderer’s', t => {
  const segment = DISPLAY_PROPERTIES.find(d => d.kind === 'segment');
  t.deepEqual(segment?.properties.find(p => p.name === 'line-head')?.values, [...LINE_HEADS]);
  for (const kind of ['circle', 'polygon']) {
    const props = DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties.map(p => p.name);
    t.deepEqual(
      props,
      [
        ...[
          'line-color',
          'line-width',
          'line-opacity',
          'line-dash',
          'line-dash-scale',
          'line-halo-width',
          'line-halo-color',
          'fill-color',
          'fill-opacity',
          'opacity',
        ].map(p => `${kind}-${p}`),
        'omit',
        'visible',
        'readout',
      ],
      `${kind}'s properties`
    );
  }
  t.end();
});

test('2581: a polygon with an undefined or infinite vertex is not drawn, and says so', t => {
  const { plot } = setUp({
    cells: [
      { id: 'a', value: 'a := 0', slider: { min: 0, max: 2 } },
      { id: 'nan', value: 'polygon([(-1, -1), (1, -1), (log(a - 0.5), 1), (-1, 1)])' },
      { id: 'inf', value: 'polygon([(0, 0), (1, 0), (1/0, 1)])' },
      { id: 'set', value: '{ polygon([(k, 0), (k + 1, 0), (k, 1/k)]) : k in 0..2 }' },
      { id: 'hole', value: 'polygon([(0, 0), (3, 0), (0, 3)], [(1, 1), (1/0, 1), (1, 2)])' },
      { id: 'none', value: 'if(a > 5, polygon([(0, 0), (1, 0), (0, 1)]))' },
    ],
  } as PlotSpec);
  const said = () => problems(plot).map(d => [d.cellId, d.severity, d.message]);
  t.deepEqual(said(), [
    ['nan', 'warning', 'the polygon is not drawn: its vertex 3 is (undefined, 1)'],
    ['inf', 'warning', 'the polygon is not drawn: its vertex 3 is (∞, 1)'],
    ['set', 'warning', '1 of 3 polygons is not drawn: in the first, vertex 3 is (0, ∞)'],
    ['hole', 'warning', 'the polygon is not drawn: its vertex 2 of ring 2 is (∞, 1)'],
  ]);
  const count = (id: string) => (layerOf(plot, id).shapes as PolygonRenderer).bands.length;
  t.deepEqual(['nan', 'inf', 'set', 'hole', 'none'].map(count), [0, 0, 2, 0, 0], 'polygons drawn');
  t.deepEqual(
    extentOf(plot, layerOf(plot, 'set')),
    { xRange: [1, 3], yRange: [0, 1] },
    'the extent is of those drawn'
  );
  plot.setValue('a', 1);
  t.deepEqual(
    said().map(([id]) => id),
    ['inf', 'set', 'hole'],
    'a slider that defines the vertex clears the warning'
  );
  t.end();
});
