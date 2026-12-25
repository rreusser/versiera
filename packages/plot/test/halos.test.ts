/**
 * Ticket 2268 (D58 P3, P5, P6): a halo on every line, shape outline and
 * marker. A marker's is a ring of the marker itself. A line's or an
 * outline's layer draws its stroke wider before it, with a pipeline of
 * its own, built the first time a halo is drawn. None takes a pass over
 * the canvas (ticket 2652): width 0,
 * the default, builds none and asks for no pass. A slider in a halo's
 * width builds nothing.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { FrameContext } from '../src/declarative/layer.js';
import type { LineRenderer } from '../src/render/webgpu/data-lines.js';
import type { CircleRenderer, SegmentRenderer } from '../src/render/webgpu/shapes.js';
import type { PointRenderer } from '../src/render/webgpu/points.js';
import { drawAll, newLog, stubPass, stubPlot, type GpuLog, type Internals } from './gpu-stub.js';

type Stub = Plot & Internals;

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

interface Haloed {
  renderer: { hasHalo(): boolean };
  draw(pass: GPURenderPassEncoder, frame: FrameContext): void;
}

const FRAME: FrameContext = {
  canvasPxWidth: 640,
  canvasPxHeight: 480,
  cssWidth: 640,
  cssHeight: 480,
  dpr: 1,
};

interface Kind {
  id: string;
  value: string;
  stem: string;
  type?: string;
}

/** Every kind that draws its halo under its lines, its stem, and what it draws. */
const CELLS: Kind[] = [
  { id: 'curve', value: 'y = sin(x)', stem: 'line-halo' },
  { id: 'ring', value: 'x^2 + y^2 = 1', stem: 'line-halo' },
  { id: 'path', value: '{ (cos(t), sin(2 * t)) : 0 <= t <= 2 * pi }', stem: 'line-halo' },
  { id: 'joined', value: 'line((0, 0), (1, 1), (2, 0))', stem: 'line-halo' },
  { id: 'seg', value: 'segment((0, 0), (1, 1))', stem: 'line-halo' },
  { id: 'disc', value: 'circle((0, 0), 1)', stem: 'circle-line-halo' },
  { id: 'tri', value: 'polygon([(0, 0), (1, 0), (0, 1)])', stem: 'polygon-line-halo' },
];
/** A marker's halo is part of the marker (ticket 2651). */
const DOT: Kind = { id: 'dot', value: '(1, 1)', stem: 'point-halo' };

const spec = (width: unknown, extra: Record<string, unknown> = {}): PlotSpec =>
  ({
    cells: [
      { id: 'a', value: 'a := 3', slider: { min: 0, max: 6 } },
      ...[...CELLS, DOT].map(c => ({
        id: c.id,
        value: c.value,
        display: {
          [`${c.stem}-width`]: width,
          ...extra,
        },
      })),
    ],
  }) as PlotSpec;

function setUp(s: PlotSpec): { plot: Stub; log: GpuLog } {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(s);
  drawAll(plot, log);
  return { plot, log };
}

const layer = (plot: Stub, id: string) => plot.dataLayers.get(id) as unknown as Haloed;

test('2268: width 0, the default, draws no halo and builds no pipeline', t => {
  const { plot, log } = setUp(spec(0));
  t.deepEqual(problems(plot), [], 'no problems');
  for (const c of CELLS) t.equal(layer(plot, c.id).renderer.hasHalo(), false, `${c.id}: no halo`);
  const before = log.pipelines;
  for (const c of CELLS) layer(plot, c.id).draw(stubPass(log), FRAME);
  t.equal(log.pipelines, before, 'drawing no halo builds nothing');
  t.notOk(
    log.drawn.some(l => /halo/.test(l)),
    'and sets no halo pipeline'
  );
  t.end();
});

test('2268: a halo on every line, outline and marker, its pipeline built once', t => {
  const { plot, log } = setUp(spec(3));
  t.deepEqual(problems(plot), [], 'no problems');
  for (const c of CELLS) t.equal(layer(plot, c.id).renderer.hasHalo(), true, `${c.id}: a halo`);
  const before = log.pipelines;
  log.drawn.length = 0;
  for (const c of CELLS) layer(plot, c.id).draw(stubPass(log), FRAME);
  t.equal(log.pipelines, before, 'built with the layers, not when first drawn (ticket 2460)');
  t.ok(
    ['segments-halo-pipeline', 'circles-halo-pipeline', 'polygons-halo-pipeline'].every(l =>
      log.drawn.includes(l)
    ),
    "the shapes' halos are drawn with their halo pipelines"
  );
  for (const c of CELLS) layer(plot, c.id).draw(stubPass(log), FRAME);
  t.equal(log.pipelines, before, 'drawn again: nothing built');
  // A slider in the width writes a uniform.
  const shaders = log.shaders.length;
  plot.set(spec('a'));
  for (const c of CELLS) layer(plot, c.id).draw(stubPass(log), FRAME);
  const pipelines = log.pipelines;
  plot.setValue('a', 5);
  drawAll(plot, log);
  for (const c of CELLS) layer(plot, c.id).draw(stubPass(log), FRAME);
  t.equal(log.pipelines, pipelines, 'a slider in the width builds no pipeline');
  t.equal(log.shaders.length, shaders, 'and no shader module');
  const line = (plot.dataLayers.get('curve') as unknown as { renderer: LineRenderer }).renderer;
  t.equal(line.haloWidth, 5, "the curve's halo follows the slider");
  t.end();
});

test("2268: the halo's color is the theme's background, on every kind", t => {
  const { plot } = setUp(spec(2));
  const line = (plot.dataLayers.get('curve') as unknown as { renderer: LineRenderer }).renderer;
  t.equal(line.haloWidth, 2, 'the width, CSS px');
  t.equal(plot.describe('curve')?.defaults?.['line-halo-color'], '#ffffff', 'light: white');
  t.equal(plot.describe('dot')?.defaults?.['point-halo-color'], '#ffffff', 'a marker too');
  t.equal(
    plot.describe('disc')?.defaults?.['circle-line-halo-color'],
    '#ffffff',
    "and a circle's outline"
  );
  t.equal(
    plot.describe('ring')?.defaults?.['line-halo-color'],
    '#ffffff',
    'and an implicit curve, which takes no palette color'
  );
  t.end();
});

test('2268: a head has its shaft’s halo', t => {
  const { plot } = setUp({
    cells: [
      {
        id: 'p',
        value: '{ (t, t^2) : 0 <= t <= 1 }',
        display: { 'line-head': 'end', 'line-halo-width': 4 },
      },
    ],
  } as PlotSpec);
  const heads = (plot.dataLayers.get('p') as unknown as { headRenderer: SegmentRenderer })
    .headRenderer;
  t.equal(heads.haloWidth, 4, "the heads' renderer has the line's halo");
  t.equal(heads.hasHalo(), true, 'and draws it');
  t.end();
});

test('2268: on a set, a halo width may vary per member', t => {
  const { plot } = setUp({
    cells: [
      {
        id: 'c',
        value: '{ circle((k, 0), 0.3) : k in 1..3..1 }',
        display: { 'circle-line-halo-width': 'k - 1' },
      },
      {
        id: 'p',
        value: '{ (k, 0) : k in 1..3..1 }',
        display: { 'point-halo-width': 'k' },
      },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const circles = (plot.dataLayers.get('c') as unknown as { renderer: CircleRenderer }).renderer;
  t.equal(circles.haloWidth, 0, 'no width for the cell');
  t.equal(circles.hasHalo(), true, 'but some circles have one');
  const points = (plot.dataLayers.get('p') as unknown as { renderer: PointRenderer }).renderer;
  t.equal(points.state.perPointHaloWidth, true, 'and some points');
  t.end();
});

test('2651: a marker and its halo are one draw of one pipeline', t => {
  const { plot, log } = setUp({
    cells: [{ id: 'p', value: '(1, 1)', display: { 'point-halo-width': 3 } }],
  } as PlotSpec);
  const l = plot.dataLayers.get('p') as unknown as { renderer: PointRenderer; drawHalo?: unknown };
  t.equal(l.drawHalo, undefined, 'the layer draws no halo apart');

  t.equal(l.renderer.state.haloWidthPx, 3, 'its width is a uniform of the marker');
  t.notOk(
    log.shaders.some(c => /points-halo/.test(c)),
    'no module for it'
  );
  t.end();
});

test('2652: nothing a layer draws takes a pass of its own', t => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const begins = (readdirSync(src, { recursive: true }) as string[])
    .filter(f => f.endsWith('.ts') && readFileSync(src + f, 'utf8').includes('beginRenderPass('))
    .sort();
  t.deepEqual(begins, [
    'declarative/plot.ts', // the frame
    'render/webgpu/domain-coloring.ts', // a small texture of log |f|, not the canvas
    'render/webgpu/pick-pass.ts',
  ]);
  t.end();
});

test('2652: a halo is drawn before its line, in the same pass, see-through or not', t => {
  for (const color of ['#ffffff', '#ffffff80']) {
    const { plot, log } = setUp({
      cells: [
        {
          id: 'c',
          value: 'circle((0, 0), 1)',
          display: { 'circle-line-halo-width': 3, 'circle-line-halo-color': color },
        },
      ],
    } as PlotSpec);
    log.drawn.length = 0;
    layer(plot, 'c').draw(stubPass(log), FRAME);
    t.deepEqual(log.drawn, ['circles-halo-pipeline', 'circles-pipeline'], color);
  }
  t.end();
});

/** The halo's width at each uploaded point of a curve's line renderer (ticket 2310). */
const vertexHalos = (plot: Stub, id: string): Float32Array | null =>
  (plot.dataLayers.get(id) as unknown as { renderer: LineRenderer }).renderer.haloWidths;

test('2310: a halo width varies along the curve, on every curve kind', t => {
  const kinds: { id: string; value: string; halo: string; at: number }[] = [
    { id: 'curve', value: 'y = sin(x)', halo: '4 * exp(-x^2)', at: 4 },
    { id: 'ring', value: 'x^2 + y^2 = 1', halo: '4 * exp(-x^2)', at: 4 },
    { id: 'path', value: '{ (t, sin(t)) : -3 <= t <= 3 }', halo: '4 * exp(-t^2)', at: 4 },
    {
      id: 'joined',
      value: '{ line((k, 0), (k, 1)) : k in -3..3 }',
      halo: '4 * exp(-k^2)',
      at: 4,
    },
  ];
  const { plot, log } = setUp({
    cells: kinds.map(k => ({
      id: k.id,
      value: k.value,
      display: { 'line-halo-width': k.halo },
    })),
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems: no halo-width-per-sample limit');
  for (const k of kinds) {
    const halos = vertexHalos(plot, k.id);
    t.ok(halos && halos.length > 2, `${k.id}: a width per vertex`);
    const max = halos ? Math.max(...halos) : 0;
    const min = halos ? Math.min(...[...halos].filter(h => h >= 0)) : 0;
    t.ok(Math.abs(max - k.at) < 0.5, `${k.id}: it swells to ${k.at} near 0 (${max})`);
    t.ok(min < max / 2, `${k.id}: and thins away from it (${min})`);
    t.equal(
      layer(plot, k.id).renderer.hasHalo(),
      true,
      `${k.id}: a halo, with no width for the cell`
    );
    layer(plot, k.id).draw(stubPass(log), FRAME);
  }
  t.equal(
    (plot.dataLayers.get('ring') as unknown as { dashed: boolean }).dashed,
    true,
    'an implicit curve whose halo varies is drawn as lines'
  );
  t.end();
});

test('2268: a haloed implicit curve is drawn as lines', t => {
  const { plot } = setUp({
    cells: [{ id: 'ring', value: 'x^2 + y^2 = 1', display: { 'line-halo-width': 2 } }],
  } as PlotSpec);
  const l = plot.dataLayers.get('ring') as unknown as { dashed: boolean };
  t.equal(l.dashed, true, 'lines only, as a dashed curve');
  t.end();
});

test('2268: a width a slider raises from 0 builds nothing on the move', t => {
  const s = spec('a');
  (s.cells[0] as { value: string }).value = 'a := 0';
  const { plot, log } = setUp(s);
  t.deepEqual(problems(plot), [], 'no problems');
  for (const c of CELLS) t.equal(layer(plot, c.id).renderer.hasHalo(), false, `${c.id}: none at 0`);
  const pipelines = log.pipelines;
  const shaders = log.shaders.length;
  plot.setValue('a', 4);
  drawAll(plot, log);
  for (const c of CELLS) {
    t.equal(layer(plot, c.id).renderer.hasHalo(), true, `${c.id}: a halo at 4`);
    layer(plot, c.id).draw(stubPass(log), FRAME);
  }
  t.equal(log.pipelines, pipelines, 'no pipeline built by the move');
  t.equal(log.shaders.length, shaders, 'and no shader module');
  t.end();
});
