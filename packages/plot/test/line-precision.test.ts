/**
 * Ticket 0165: a curve zoomed in far from the origin keeps its shape.
 *
 * GPU-free: the device records what LineRenderer uploads, and the
 * vertex shader's `u.matrix * vec4f(p.xy, 0, 1)` is replayed in f32
 * (Math.fround after every operation). Each in-view vertex must land
 * within half a pixel of where f64 math puts it.
 */

import test from 'tape';
import { PointRenderer } from '../src/render/webgpu/points.js';
import { LineRenderer } from '../src/render/webgpu/data-lines.js';
import { cutFarPieces } from '../src/render/webgpu/far-geometry.js';
import { dataToCanvas, type PlotRect, type Viewport } from '../src/render/viewport.js';

const g = globalThis as Record<string, unknown>;
g.GPUBufferUsage ??= new Proxy({}, { get: () => 0 });
g.GPUShaderStage ??= new Proxy({}, { get: () => 0 });
g.window ??= { devicePixelRatio: 1 };

const UNIFORM_FLOATS = 60; // 240 bytes since ticket 2654 (the selection halo; 224 since 2268)

/** A no-op device whose queue records every writeBuffer payload. */
function recordingDevice(): { device: GPUDevice; writes: Float32Array[] } {
  const writes: Float32Array[] = [];
  const queue = {
    writeBuffer: (_buf: unknown, _off: number, data: Float32Array) => {
      writes.push(new Float32Array(data));
    },
  };
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === 'queue' ? queue : key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  return { device: proxy as GPUDevice, writes };
}

const f = Math.fround;
const CSS_W = 640;
const CSS_H = 480;
const rect: PlotRect = { x: 48, y: 12, width: 580, height: 440 };

/** Replay the vertex shader in f32 and return CSS-pixel positions. */
function shaderPixels(m: Float32Array, points: Float32Array): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i += 4) {
    const x = points[i];
    const y = points[i + 1];
    const cx = f(f(f(m[0] * x) + f(m[4] * y)) + m[12]);
    const cy = f(f(f(m[1] * x) + f(m[5] * y)) + m[13]);
    out.push([((cx + 1) / 2) * CSS_W, ((1 - cy) / 2) * CSS_H]);
  }
  return out;
}

/** Largest pixel error over in-view samples, after setViewport(viewport). */
function maxPixelError(
  renderer: LineRenderer,
  writes: Float32Array[],
  xs: Float64Array,
  ys: Float64Array,
  viewport: Viewport
): number {
  renderer.setViewport(viewport, rect, CSS_W, CSS_H);
  const uniforms = [...writes].reverse().find(w => w.length === UNIFORM_FLOATS);
  // The points uploaded: those given, or what is left once far pieces are cut (2646).
  const { packed, absolute } = renderer as unknown as {
    packed: Float32Array;
    absolute: Float64Array;
  };
  if (!uniforms || !packed) throw new Error('no uniform or point upload recorded');
  const px = shaderPixels(uniforms, packed);
  const inView = (x: number) => x >= viewport.xRange[0] && x <= viewport.xRange[1];
  const inBoth = (x: number, y: number) =>
    inView(x) && y >= viewport.yRange[0] && y <= viewport.yRange[1];
  const sent = new Set<string>();
  let worst = 0;
  for (let i = 0; i < px.length; i++) {
    const [x, y] = [absolute[2 * i], absolute[2 * i + 1]];
    if (!inView(x)) continue;
    sent.add(`${x},${y}`);
    const [ex, ey] = dataToCanvas(x, y, viewport, rect);
    worst = Math.max(worst, Math.abs(px[i][0] - ex), Math.abs(px[i][1] - ey));
  }
  for (let i = 0; i < xs.length; i++) {
    if (inBoth(xs[i], ys[i]) && !sent.has(`${xs[i]},${ys[i]}`)) return Infinity; // a point lost
  }
  return worst;
}

/** sin(x) over a 3×-wide window around a 1e-4-wide view at x = 1000. */
function setup(): {
  renderer: LineRenderer;
  writes: Float32Array[];
  xs: Float64Array;
  ys: Float64Array;
  viewport: Viewport;
} {
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  const cx = 1000;
  const cy = Math.sin(cx);
  const w = 1e-4;
  const n = 4800;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = cx - 1.5 * w + (3 * w * i) / (n - 1);
    ys[i] = Math.sin(xs[i]);
  }
  renderer.setData(xs, ys);
  const viewport: Viewport = {
    xRange: [cx - w / 2, cx + w / 2],
    yRange: [cy - w / 2, cy + w / 2],
  };
  return { renderer, writes, xs, ys, viewport };
}

test('line precision - sin(x) at x = 1000, width 1e-4, draws within half a pixel (0165)', t => {
  const { renderer, writes, xs, ys, viewport } = setup();
  const err = maxPixelError(renderer, writes, xs, ys, viewport);
  t.ok(err < 0.5, `max vertex error ${err.toFixed(3)} px`);
  t.end();
});

test('line precision - sub-pixel pans there do not jitter (0165)', t => {
  const { renderer, writes, xs, ys, viewport } = setup();
  let worst = 0;
  const w = viewport.xRange[1] - viewport.xRange[0];
  for (let k = 1; k <= 20; k++) {
    const d = (k * w) / 997; // a fraction of a pixel per step
    const panned: Viewport = {
      xRange: [viewport.xRange[0] + d, viewport.xRange[1] + d],
      yRange: [viewport.yRange[0] - d, viewport.yRange[1] - d],
    };
    worst = Math.max(worst, maxPixelError(renderer, writes, xs, ys, panned));
  }
  t.ok(worst < 0.5, `max vertex error over 20 pans ${worst.toFixed(3)} px`);
  t.end();
});

test('2580: views outside the exponents of f32 draw within half a pixel', t => {
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  const n = 101;
  // Each data set with the zoom that shows it, then views that only the
  // unit changes for: the points must go up again.
  for (const [wx, wy] of [
    [1, 1],
    [1e-38, 1e-38],
    [1e-100, 1e-100],
    [1e-299, 1e-299],
    [1e38, 1e38],
    [1e100, 1e100],
    [1e299, 1e299],
    [1e38, 1e-40],
  ]) {
    const xs = Float64Array.from({ length: n }, (_, i) => wx * ((2 * i) / (n - 1) - 1));
    const ys = xs.map(x => ((x / wx) * wy) / 2);
    renderer.setData(xs, ys);
    const view = (z: number): Viewport => ({
      xRange: [-wx * z, wx * z],
      yRange: [-wy * z, wy * z],
    });
    for (const z of [1, 1.5, 0.5]) {
      const err = maxPixelError(renderer, writes, xs, ys, view(z));
      t.ok(err < 0.01, `${wx} by ${wy}, zoom ${z}: ${err.toExponential(1)} px`);
    }
  }
  t.end();
});

test('line precision - data near the origin is unchanged', t => {
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  const xs = Float64Array.from([-2, -1, 0, 1, 2]);
  const ys = Float64Array.from([4, 1, 0, 1, 4]);
  renderer.setData(xs, ys);
  const err = maxPixelError(renderer, writes, xs, ys, { xRange: [-3, 3], yRange: [-1, 5] });
  t.ok(err < 1e-3, `max vertex error ${err} px`);
  t.end();
});

/**
 * Ticket 1240: a set's points do not follow the view, so the middle
 * sample can be far from it. `x = 1/(2 - t)`, `y = t - 2` blows up at
 * t = 2: most of its samples are out past 10⁶, and the view is near
 * the start.
 */
function blowUp(): { xs: Float64Array; ys: Float64Array } {
  const n = 400;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = 2 - 1.5 * Math.pow(1e-11, Math.sqrt(i / (n - 1))); // t from 0.5 to 2 − 1.5e-11
    xs[i] = 1 / (2 - t);
    ys[i] = t - 2;
  }
  return { xs, ys };
}

test('line precision - a set whose middle sample is far from the view (1240)', t => {
  const { xs, ys } = blowUp();
  t.ok(
    xs[xs.length >> 1] > 1e4,
    `the middle sample is at x = ${xs[xs.length >> 1].toExponential(1)}`
  );
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  const view: Viewport = { xRange: [-1, 11], yRange: [-2.4, 0.6] };
  renderer.setViewport(view, rect, CSS_W, CSS_H);
  renderer.setData(xs, ys);
  const err = maxPixelError(renderer, writes, xs, ys, view);
  t.ok(err < 0.5, `in view: max vertex error ${err.toFixed(4)} px`);
  t.end();
});

test('line precision - data set before the view, then a pan far along it (1240)', t => {
  const { xs, ys } = blowUp();
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  renderer.setData(xs, ys); // no view yet: the identity matrix
  const near: Viewport = { xRange: [-1, 11], yRange: [-2.4, 0.6] };
  const e1 = maxPixelError(renderer, writes, xs, ys, near);
  t.ok(e1 < 0.5, `near the start: ${e1.toFixed(4)} px`);
  const before = (renderer as unknown as { origin: number[] }).origin;
  const far: Viewport = { xRange: [1e7, 1e7 + 12], yRange: [-1e-7 - 1e-6, 1e-6] };
  const e2 = maxPixelError(renderer, writes, xs, ys, far);
  t.ok(e2 < 0.5, `a pan to x = 10⁷: ${e2.toFixed(4)} px`);
  t.notDeepEqual(
    (renderer as unknown as { origin: number[] }).origin,
    before,
    'the positions were rewritten about a new origin'
  );
  const e3 = maxPixelError(renderer, writes, xs, ys, near);
  t.ok(e3 < 0.5, `and back: ${e3.toFixed(4)} px`);
  t.end();
});

test('line precision - a dashed line keeps counting length across a view far from its origin (1243)', t => {
  // y = 0 from x = 0 to 100; the origin is the middle sample, (50, 0).
  // Zoomed onto x in [0, 4], the origin sits 24 half-viewports right of
  // the view: too near to rebase (1240), far enough that a region
  // measured about it misses the view.
  const n = 1001;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) xs[i] = (100 * i) / (n - 1);
  const { device, writes } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
  renderer.setDash([6, 4]);
  renderer.setData(xs, ys);
  renderer.setViewport({ xRange: [0, 4], yRange: [-1, 1] }, rect, CSS_W, CSS_H);
  (renderer as unknown as { updateArcs(w: number, h: number): void }).updateArcs(CSS_W, CSS_H);
  // Each point's length into it and out of it (ticket 2145).
  const arcs = [...writes].reverse().find(w => w.length === 2 * n);
  if (!arcs) throw new Error('no arc lengths written');
  // Samples 0..40 are in view (x = 0..4), 0.1 apart: rect.width / 40 CSS px each.
  const step = rect.width / 40;
  let worst = 0;
  for (let i = 1; i <= 40; i++) {
    worst = Math.max(worst, Math.abs(arcs[2 * i] - arcs[2 * i - 1] - step));
  }
  t.ok(worst < 1e-3, `every in-view step counts its ${step.toFixed(1)} px (worst error ${worst})`);
  t.end();
});

/** The renderer's uploads, as a test reads them. */
interface Uploaded {
  packed: Float32Array;
  absolute: Float64Array;
  uploaded: { from: readonly number[] | null; breaks: number[] };
}

test('2646: a piece between two far points is drawn where it passes the view', t => {
  const view: Viewport = { xRange: [-1, 1], yRange: [-0.75, 0.75] };
  for (const a of [1e7, 1e10, 6e10, 1e12, 1e17, 1e100]) {
    const { device, writes } = recordingDevice();
    const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
    // A near piece, the far one through the origin, a near piece.
    renderer.setData([0.5, 0.6, -a, a, 0.7, 0.8], [0.5, 0.5, -a / 2, a / 2, -0.5, -0.5]);
    renderer.setViewport(view, rect, CSS_W, CSS_H);
    const { packed, absolute, uploaded } = renderer as unknown as Uploaded;
    const uniforms = [...writes].reverse().find(w => w.length === UNIFORM_FLOATS)!;
    const px = shaderPixels(uniforms, packed);
    const [ox, oy] = dataToCanvas(0, 0, view, rect);
    let best = Infinity;
    for (let i = 0; i + 1 < px.length; i++) {
      if (packed[4 * i + 2] > 0.5 || packed[4 * i + 6] > 0.5) continue; // a break
      const [p, q] = [px[i], px[i + 1]];
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      const along = ((ox - p[0]) * dx + (oy - p[1]) * dy) / (dx * dx + dy * dy);
      if (!(along >= 0 && along <= 1)) continue;
      best = Math.min(best, Math.abs((ox - p[0]) * dy - (oy - p[1]) * dx) / Math.hypot(dx, dy));
    }
    t.ok(best < 0.5, `±${a}: ${best.toExponential(1)} px from the origin`);
    t.ok(uploaded.from !== null, 'it was cut');
    for (const x of [0.5, 0.6, 0.7, 0.8])
      t.ok(absolute.includes(x), `the near point at ${x} stays`);
  }
  t.end();
});

test('2646: a cut piece takes its color and width from where it is cut', t => {
  const a = 1e10;
  const cut = cutFarPieces([-a, a], [0, 0], 2, null, { cx: a / 2, cy: 0, sx: 1, sy: 1 })!;
  t.deepEqual(cut.from, [0, 0], 'both ends lie on the one piece');
  t.ok(
    cut.t.every(v => Math.abs(v - 0.75) < 1e-8),
    `three quarters along: ${cut.t}`
  );
  t.ok(cut.xs[0] < a / 2 && cut.xs[1] > a / 2, 'on either side of the view');
  const { device } = recordingDevice();
  const renderer = new LineRenderer({ device, format: 'bgra8unorm', perVertex: true });
  renderer.setViewport({ xRange: [a / 2 - 1, a / 2 + 1], yRange: [-1, 1] }, rect, CSS_W, CSS_H);
  renderer.setData([-a, a], [0, 0], undefined, { width: [2, 10] });
  const { packed } = renderer as unknown as Uploaded;
  t.deepEqual([packed[2], packed[6]].map(Math.round), [8, 8], 'the width there');
  t.equal(
    cutFarPieces([-a, a], [5, 5], 2, null, { cx: 0, cy: 0, sx: 1, sy: 1 })!.xs.length,
    0,
    'a piece that misses the window is left out'
  );
  t.equal(
    cutFarPieces([-a, a], [0, 0], 2, new Set([1]), { cx: 0, cy: 0, sx: 1, sy: 1 }),
    null,
    'a break is not a piece'
  );
  t.end();
});

test('2646: a pan uploads points again only when a cut is needed', t => {
  const pans = (xs: number[], ys: number[]) => {
    const { device, writes } = recordingDevice();
    const renderer = new LineRenderer({ device, format: 'bgra8unorm' });
    renderer.setData(xs, ys);
    const at = (c: number) =>
      renderer.setViewport({ xRange: [c - 1, c + 1], yRange: [-1, 1] }, rect, CSS_W, CSS_H);
    at(0);
    const before = writes.filter(w => w.length !== UNIFORM_FLOATS).length;
    for (let k = 1; k <= 20; k++) at(k * 0.05);
    const near = writes.filter(w => w.length !== UNIFORM_FLOATS).length - before;
    at(50);
    return { near, far: writes.filter(w => w.length !== UNIFORM_FLOATS).length - before - near };
  };
  t.deepEqual(pans([-2, -1, 0, 1, 2], [0, 1, 0, 1, 0]), { near: 0, far: 0 }, 'no far piece');
  const far = pans([-1e9, 1e9], [0, 0]);
  t.equal(far.near, 0, 'a far piece: not within the cut window');
  t.ok(far.far > 0, 'and again past it');
  t.end();
});

test('2606: a line takes a new pixel ratio: its width, falloff and halo follow it', t => {
  const uniforms = (r: LineRenderer) =>
    Array.from((r as unknown as { uniformData: Float32Array }).uniformData);
  const make = () => {
    const r = new LineRenderer({ device: recordingDevice().device, format: 'bgra8unorm' });
    r.setLineWidth(3);
    r.setHalo(2, [1, 1, 1, 1]);
    r.setDash([4, 2]);
    return r;
  };
  const w = (globalThis as unknown as { window: { devicePixelRatio: number } }).window;
  const was = w.devicePixelRatio;
  w.devicePixelRatio = 2;
  const made = uniforms(make());
  w.devicePixelRatio = was;
  const moved = make();
  t.notDeepEqual(uniforms(moved), made, 'another ratio');
  moved.setPixelRatio(2);
  t.deepEqual(uniforms(moved), made, 'as one made at it');
  t.equal(moved.haloWidth, 2, 'the halo in CSS pixels is kept');
  t.end();
});

test('2610: a line whose length changes keeps its buffers', t => {
  const made: number[] = [];
  const { device } = recordingDevice();
  const counted = new Proxy(device, {
    get: (d, key) =>
      key === 'createBuffer'
        ? (desc: { label?: string; size: number }) => {
            if (desc.label === 'line-points') made.push(desc.size / 16);
            return { destroy: () => {} };
          }
        : key === 'limits'
          ? { maxStorageBufferBindingSize: 16 * 10000 }
          : d[key as keyof GPUDevice],
  });
  let line = new LineRenderer({ device: counted, format: 'bgra8unorm' });
  const points = (n: number) => {
    const before = made.length;
    const xs = Float64Array.from({ length: n }, (_, k) => k);
    line.setData(xs, xs);
    return made.slice(before);
  };
  t.deepEqual(points(0), [64], 'an empty line has a buffer to bind');
  line = new LineRenderer({ device: counted, format: 'bgra8unorm' });
  t.deepEqual(points(1000), [1000], 'room for what it draws');
  t.deepEqual(points(1010), [2000], 'past that, twice as much');
  for (const n of [1500, 400, 1999, 1000, 2000])
    t.deepEqual(points(n), [], `${n}: the same buffer`);
  t.deepEqual(points(6000), [6000], 'a long one gets what it needs');
  t.deepEqual(points(7000), [10000], 'no more than one binding may hold');
  t.deepEqual(points(1300), [], 'an eighth of the room is enough to keep it');
  t.deepEqual(points(100), [100], 'far less gives the memory back');
  t.end();
});

test('2848: points hold room for sizes and colors only while they use them', t => {
  const made: [string, number][] = [];
  const { device } = recordingDevice();
  const counted = new Proxy(device, {
    get: (d, key) =>
      key === 'createBuffer'
        ? (desc: { label: string; size: number }) => {
            if (desc.label !== 'points-uniforms') made.push([desc.label, desc.size]);
            return { destroy: () => {} };
          }
        : key === 'limits'
          ? { maxStorageBufferBindingSize: 1 << 27 }
          : d[key as keyof GPUDevice],
  });
  const points = new PointRenderer({ device: counted, format: 'bgra8unorm' });
  const buffers = (draw: () => void) => {
    const before = made.length;
    draw();
    return made.slice(before);
  };
  const set = (n: number) => () => {
    const xs = Float64Array.from({ length: n }, (_, k) => k);
    points.setData(xs, xs);
  };
  t.deepEqual(buffers(set(1000)), [['points-data', 8000]], 'positions alone');
  t.deepEqual(
    buffers(() => points.setPerPoint(new Float32Array(1000).fill(4), null)),
    [['points-sizes', 16000]],
    'a size each'
  );
  t.deepEqual(buffers(set(900)), [], 'fewer: the same buffers');
  t.deepEqual(buffers(set(1100)), [['points-data', 16000]], 'more: twice the room');
  t.deepEqual(
    buffers(set(10)),
    [
      ['points-data', 80],
      ['points-sizes', 160],
    ],
    'far fewer give it back'
  );
  t.end();
});
