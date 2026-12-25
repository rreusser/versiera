/**
 * Ticket 2312 (D59 P1, P2): the pick pass. How a hit is read from a pick
 * image (points before lines before fills, then the nearest), the pick
 * variant of a fragment entry, and that the variants are built at the
 * first pick and never again: not by a second pick, not by a slider move.
 *
 * GPU-free, on the stub device of gpu-stub.ts. The pixels themselves are
 * checked in headless Chromium by the docs pick test.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { PickEntries } from '../src/render/layer.js';
import type { PickImage } from '../src/render/webgpu/pick-pass.js';
import { intersectRects } from '../src/render/webgpu/pick-pass.js';
import { allHits, nearestHit, pickWindow } from '../src/declarative/pick.js';
import { createGPULines } from 'webgpu-instanced-lines';
import { PICK_CLASS, pickEntry, pickLineEntry, pickWgsl } from '../src/render/webgpu/pick.js';
import {
  newLog,
  settle,
  stubDevice,
  stubPass,
  stubPlot,
  type GpuLog,
  type Internals,
} from './gpu-stub.js';

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** A `width` × `height` image at (x, y) with `pixels` set: [x, y, entry, class, member]. */
function image(
  rect: { x: number; y: number; width: number; height: number },
  pixels: [number, number, number, number, number][]
): PickImage {
  const rowWords = 64 * Math.ceil((rect.width * 2) / 64);
  const data = new Uint32Array(rowWords * rect.height);
  for (const [x, y, entry, cls, member] of pixels) {
    const at = (y - rect.y) * rowWords + (x - rect.x) * 2;
    data[at] = entry * 4 + cls;
    data[at + 1] = member;
  }
  return { rect, rowWords, data };
}

const whole = { x: 0, y: 0, width: 20, height: 20 };

test('2312: a pick reads the pixel under the position, and nothing elsewhere', t => {
  const img = image(whole, [[5, 5, 1, PICK_CLASS.fill, 0]]);
  t.deepEqual(
    nearestHit(img, 5.5, 5.5, 0),
    { entry: 1, cls: 2, member: 0, x: 5, y: 5, d2: 0 },
    'the pixel'
  );
  t.ok(nearestHit(img, 5.9, 5.1, 0), 'anywhere in it');
  t.equal(nearestHit(img, 6.5, 5.5, 0), null, 'not its neighbor, with no radius');
  t.equal(nearestHit(img, 6.5, 5.5, 0.9), null, 'nor within less than a pixel');
  t.ok(nearestHit(img, 6.5, 5.5, 1), 'a radius of a pixel reaches it');
  t.end();
});

test('2312: within the radius, points before lines before fills, then the nearest', t => {
  // A field everywhere, a line two pixels away, a point four away.
  const pixels: [number, number, number, number, number][] = [];
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) pixels.push([x, y, 1, 2, 0]);
  const img = image(whole, pixels);
  const set = (x: number, y: number, entry: number, cls: number, member: number) => {
    const at = y * img.rowWords + x * 2;
    img.data[at] = entry * 4 + cls;
    img.data[at + 1] = member;
  };
  set(12, 10, 2, PICK_CLASS.line, 3);
  set(10, 14, 3, PICK_CLASS.point, 7);
  set(10, 5, 3, PICK_CLASS.point, 8);
  const q = [10.5, 10.5] as const;
  t.equal(nearestHit(img, ...q, 0)?.entry, 1, 'with no radius, the field under the position');
  t.equal(nearestHit(img, ...q, 2)?.entry, 2, 'a thin line within the radius wins over the field');
  const point = nearestHit(img, ...q, 4.5);
  t.deepEqual([point?.entry, point?.member], [3, 7], 'a point within it wins over the line');
  set(10, 7, 3, PICK_CLASS.point, 9);
  t.equal(nearestHit(img, ...q, 4.5)?.member, 9, 'the nearer of two points');
  t.end();
});

test('2312: pickAll keeps the nearest pixel of each entry and member, top layer first', t => {
  const top = image(whole, [
    [3, 3, 2, PICK_CLASS.point, 1],
    [4, 3, 2, PICK_CLASS.point, 1],
    [3, 4, 2, PICK_CLASS.point, 2],
  ]);
  const pixels: [number, number, number, number, number][] = [];
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) pixels.push([x, y, 1, 2, 0]);
  const below = image(whole, pixels);
  const hits = allHits([top, below], 3.5, 3.5, 2);
  t.deepEqual(
    hits.map(h => [h.entry, h.member, h.x, h.y]),
    [
      [2, 1, 3, 3],
      [2, 2, 3, 4],
      [1, 0, 3, 3],
    ],
    'one hit per member, the nearest pixel, in stacking order'
  );
  t.end();
});

test('2312: the window around a position, clipped to the canvas', t => {
  t.deepEqual(pickWindow(10.5, 10.5, 0, 100, 100), { x: 10, y: 10, width: 1, height: 1 });
  t.deepEqual(pickWindow(10.5, 10.5, 3, 100, 100), { x: 7, y: 7, width: 7, height: 7 });
  t.deepEqual(pickWindow(1, 99, 4, 100, 100), { x: 0, y: 95, width: 6, height: 5 });
  t.equal(pickWindow(-10, 5, 2, 100, 100), null, 'off the canvas');
  t.deepEqual(
    intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 8, width: 10, height: 10 }),
    { x: 5, y: 8, width: 5, height: 2 }
  );
  t.equal(
    intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 2, height: 2 }),
    null
  );
  t.end();
});

test('2312: a pick entry wraps the color entry, attributes and all', t => {
  const code = `
struct V { @location(0) a: f32 };
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.a); }
@fragment
fn implicit_fs(@builtin(position) at: vec4f) -> @location(0) vec4f { return at; }
`;
  const a = pickEntry(code + pickWgsl(1), 'fs', 'pickIn', '7u', '1u');
  t.ok(a.includes('fn fs_color(v: V) -> vec4f'), 'the color entry is a function');
  t.ok(a.includes('fn fs(pickIn: V) -> @location(0) vec4u'), 'the entry returns the id');
  t.ok(a.includes('pickOut(pickColor.a, 7u, 1u)'), 'its member and class');
  const b = pickEntry(code, 'implicit_fs', 'pickIn', '0u', '1u');
  t.ok(b.includes('fn implicit_fs_color(at: vec4f) -> vec4f'), 'a builtin parameter');
  t.ok(
    b.includes('fn implicit_fs(@builtin(position) pickIn: vec4f) -> @location(0) vec4u'),
    'keeps its attribute on the entry'
  );
  t.throws(() => pickEntry(code, 'missing', 'p', '0u', '0u'), /no fragment entry/);
  t.end();
});

type Stub = Plot & Internals;

const spec = {
  cells: [
    { id: 'a', value: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'curve', value: 'y = a * sin(x)' },
    { id: 'ring', value: 'x^2 + y^2 = a' },
    { id: 'pts', value: '[(0, 0), (a, 1), (1, a)]' },
    { id: 'curves', value: '{ (k * cos(t), a * sin(t)) : k in 1..3, 0 <= t <= pi }' },
    { id: 'disc', value: 'circle((0, 0), a)' },
    { id: 'poly', value: 'polygon([(0, 0), (a, 0), (0, 1)])' },
    { id: 'arr', value: 'segment((0, 0), (a, 1))', display: { 'line-head': 'end' } },
    { id: 'heat', value: 'a * x * y' },
    { id: 'region', value: '{ (x, y) : -a <= x <= a, 0 <= y <= 1 }' },
    { id: 'cf', value: 'z^2 - a' },
  ],
} as unknown as PlotSpec;

/** Draw every data layer's pick pass into a recording pass; the entries each added. */
function drawPicks(plot: Stub, log: GpuLog): Map<string, number> {
  const pass = stubPass(log);
  const frame = { canvasPxWidth: 640, canvasPxHeight: 480, cssWidth: 640, cssHeight: 480, dpr: 1 };
  const added = new Map<string, number>();
  for (const [id, layer] of plot.dataLayers) {
    let n = 0;
    const entries: PickEntries = { add: () => ++n };
    layer.drawPick?.(pass, frame, entries);
    added.set(id, n);
  }
  return added;
}

test('2312: the pick variants are built at the first pick, then never again', async t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(spec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'no errors'
  );
  await settle();
  const pass = stubPass(log);
  const frame = { canvasPxWidth: 640, canvasPxHeight: 480, cssWidth: 640, cssHeight: 480, dpr: 1 };
  const view = (plot as unknown as { view: import('../src/render/view.js').View }).view;
  for (const layer of plot.dataLayers.values()) {
    layer.setView(view);
    layer.draw(pass, frame);
  }
  const colorShaders = log.shaders.length;
  t.notOk(
    log.shaders.some(s => s.includes('pickOut')),
    'drawing builds no pick variant'
  );
  const color = log.pipelines;

  const added = drawPicks(plot, log);
  for (const id of [
    'curve',
    'ring',
    'pts',
    'curves',
    'disc',
    'poly',
    'arr',
    'heat',
    'cf',
    'region',
  ]) {
    t.equal(added.get(id), 1, `${id} adds one entry`);
  }
  const picks = log.shaders.slice(colorShaders);
  t.ok(picks.length > 0 && picks.every(s => s.includes('pickOut')), 'the first pick builds them');
  const built = log.pipelines;
  t.ok(built > color, 'with their pipelines');

  drawPicks(plot, log);
  t.equal(log.pipelines, built, 'a second pick builds no pipeline');
  t.equal(log.shaders.length, colorShaders + picks.length, 'nor a module');

  plot.setValue('a', 1.5);
  for (const layer of plot.dataLayers.values()) {
    layer.setView(view);
    layer.draw(pass, frame);
  }
  drawPicks(plot, log);
  t.equal(log.pipelines, built, 'a slider move and a pick after it build no pipeline');
  t.equal(log.shaders.length, colorShaders + picks.length, 'nor a module');
  t.end();
});

test("2824: the line library's fragment entry is replaced, and says so when it changed", t => {
  const log = newLog();
  createGPULines(
    stubDevice(log, () => []),
    {
      colorTargets: { format: 'rg32uint' },
      vertexShaderBody: `struct Vertex { position: vec4f, width: f32 }
      fn getVertex(i: u32) -> Vertex { return Vertex(vec4f(0.0), 1.0); }`,
      fragmentShaderBody: `fn getColor(lineCoord: vec2f) -> vec4f { return vec4f(1.0); }
      fn pickLine(lineCoord: vec2f) -> vec4u { return vec4u(1u); }`,
    } as never
  );
  const written = log.shaders.filter(s => s.includes('fragmentMain'));
  t.equal(written.length, 1, 'the installed library writes one fragment module');
  const patched = pickLineEntry(written[0]);
  t.match(patched, /fn fragmentMain\(input: FragmentInput\) -> @location\(0\) vec4u \{/);
  t.match(patched, /return pickLine\(input\.lineCoord/);

  const vertex = log.shaders.find(s => !s.includes('fn pickLine('))!;
  t.equal(pickLineEntry(vertex), vertex, 'the vertex module is left alone');
  const changes: [string, string][] = [
    ['fn fragmentMain(input: FragmentInput)', 'fn fragmentMain(in: FragmentInput)'],
    ['return getColor(', 'let c = getColor('],
  ];
  for (const [from, to] of changes) {
    const changed = written[0].replace(from, to);
    t.notEqual(changed, written[0], `a copy with ${to}`);
    t.throws(() => pickLineEntry(changed), /webgpu-instanced-lines/, 'throws, naming the library');
  }
  t.end();
});
