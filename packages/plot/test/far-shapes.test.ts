/**
 * Tickets 2451, 2560: a shape far larger than the view. A segment and a
 * polygon are clipped in f64 before they go to the GPU, and a circle is
 * given about the canvas center, so what is uploaded is small enough on
 * screen for f32. Panned, the outline and its dashes stay where they are
 * in the data. GPU-free, on the stub device.
 */

import './renderers.js';
import test from 'tape';
import { circleOffset, lineAbout, sumOfProducts } from '../src/render/webgpu/far-geometry.js';
import { PointRenderer } from '../src/render/webgpu/points.js';
import { CircleRenderer, PolygonRenderer, SegmentRenderer } from '../src/render/webgpu/shapes.js';
import { dataToCanvas, type PlotRect, type Viewport } from '../src/render/viewport.js';
import { uploadUnit } from '../src/render/upload-origin.js';
import { newLog, stubDevice, stubPass } from './gpu-stub.js';

const W = 640;
const H = 480;
const RECT: PlotRect = { x: 48, y: 12, width: 580, height: 440 };
const DASH = [12, 8];
const PERIOD = 20;

/** A renderer that records its uploaded ends, back in data units. */
class Recorded extends SegmentRenderer {
  uploads: number[][] = [];
  relative: number[] = [];
  protected override upload(data: readonly (ArrayBufferView | null)[]): void {
    if (data[0]) this.relative = [...(data[0] as Float32Array)];
    super.upload(data);
    if (data[0]) this.uploads.push(this.relative);
  }
  /** The last uploaded ends, in data units. */
  get uploaded(): number[] {
    return this.relative.map((v, k) => v + this.origin[k % 2]);
  }
}

function drawn(segments: number[][], dashed = false) {
  const log = newLog();
  const r = new Recorded({ device: stubDevice(log, () => []), format: 'bgra8unorm', lineWidth: 2 });
  if (dashed) r.setDash(DASH);
  const column = (c: number) => segments.map(s => s[c]);
  r.setData(column(0), column(1), column(2), column(3));
  const at = (viewport: Viewport): number[] => {
    r.setViewport(viewport, RECT, W, H);
    r.draw(stubPass(log), W, H);
    return r.uploaded;
  };
  return { r, at };
}

const VIEW: Viewport = { xRange: [-4, 4], yRange: [-3, 3] };
const pan = (dx: number, dy = 0): Viewport => ({
  xRange: [VIEW.xRange[0] + dx, VIEW.xRange[1] + dx],
  yRange: [VIEW.yRange[0] + dy, VIEW.yRange[1] + dy],
});

/** Device-pixel positions of the ends `[x0, y0, x1, y1]`. */
function pixels(e: readonly number[], v: Viewport): [number, number][] {
  return [dataToCanvas(e[0], e[1], v, RECT), dataToCanvas(e[2], e[3], v, RECT)];
}

test('2451: a segment with a far end uploads a short one on the same line', t => {
  const cases: [string, number[]][] = [
    ['far end', [-3.6, -2.6, 1e8, 1e7]],
    ['far start', [1e8, 1e7, -3.6, -2.6]],
    ['both far', [-1e8, -1e8, 1e8, 1e8]],
    ['both far, level', [-1e12, 1, 1e12, 1]],
  ];
  for (const [name, s] of cases) {
    const px = pixels(drawn([s]).at(VIEW), VIEW);
    t.ok(Math.hypot(px[1][0] - px[0][0], px[1][1] - px[0][1]) < 5000, `${name}: short on screen`);
    // Where the line meets the view's left or right edge region: its height at x = 1.
    const [p, q] = px;
    const [x] = dataToCanvas(1, 0, VIEW, RECT);
    const y = p[1] + ((x - p[0]) / (q[0] - p[0])) * (q[1] - p[1]);
    const slope = (s[3] - s[1]) / (s[2] - s[0]);
    const near = Math.abs(s[0]) <= Math.abs(s[2]) ? [s[0], s[1]] : [s[2], s[3]];
    const exact = name.startsWith('both') ? 1 : near[1] + slope * (1 - near[0]);
    const [, want] = dataToCanvas(1, exact, VIEW, RECT);
    t.ok(Math.abs(y - want) < 0.01, `${name}: on the line (${y.toFixed(3)}, ${want.toFixed(3)})`);
  }
  const near = drawn([[-3.6, -2.6, 1e8, 1e7]]).at(VIEW);
  t.ok(Math.abs(near[0] + 3.6) < 1e-6 && Math.abs(near[1] + 2.6) < 1e-6, 'a near end is not cut');
  t.end();
});

test('2451: dashes of a clipped segment stay put under a pan', t => {
  const { at } = drawn([[-1e6, 1, 1e6, 1]], true);
  const perUnit = RECT.width / 8;
  // The phase of the dash at x = 0, in device pixels from the uploaded start.
  const phase = (v: Viewport) => {
    const p = (-at(v)[0] * perUnit) % PERIOD;
    return Math.min(p, PERIOD - p);
  };
  const first = phase(VIEW);
  for (const dx of [0.013, 0.4, 3, 11.7]) {
    const d = Math.abs(phase(pan(dx)) - first);
    t.ok(d < 0.02, `panned by ${dx}: moved ${d.toFixed(4)} px`);
  }
  t.end();
});

test('2451: an ordinary segment uploads once, and once again after it was clipped', t => {
  const { r, at } = drawn([[-1, -1, 1, 1]]);
  for (const dx of [0, 1, 2]) at(pan(dx));
  t.equal(r.uploads.length, 1, 'no upload on a pan');
  const far = drawn([[-1, -1, 1000, 1000]]);
  far.at(VIEW);
  far.at(VIEW);
  t.equal(far.r.uploads.length, 2, 'clipped once for one view');
  const wide = far.at({ xRange: [-4000, 4000], yRange: [-3000, 3000] });
  t.deepEqual(wide.map(Math.round), [-1, -1, 1000, 1000], 'zoomed out, its own ends again');
  const outside = drawn([[-1e8, 50, 1e8, 50]]).at(VIEW);
  const [[x, y]] = pixels(outside, VIEW);
  t.ok(x > W || y < 0 || y > H, 'one that misses the view is outside the canvas');
  t.end();
});

/** Records a renderer's last upload to each of its storage buffers. */
class RecordedPolygon extends PolygonRenderer {
  sent: ArrayBufferView[] = [];
  protected override upload(data: readonly (ArrayBufferView | null)[]): void {
    this.sent ??= [];
    data.forEach((d, k) => {
      if (d) this.sent[k] = d;
    });
    super.upload(data);
  }
  /** The vertices in data units, and each one's dash position. */
  get outlineNow(): { x: number; y: number; arc: number }[] {
    const [verts, , , , arcs] = this.sent as Float32Array[];
    return Array.from(arcs, (arc, k) => ({
      x: verts[2 * k] + this.origin[0],
      y: verts[2 * k + 1] + this.origin[1],
      arc,
    }));
  }
}

class RecordedCircle extends CircleRenderer {
  circle: number[] = [];
  protected override upload(data: readonly (ArrayBufferView | null)[]): void {
    if (data[0]) this.circle = [...(data[0] as Float32Array)];
    super.upload(data);
  }
}

const PX = RECT.width / 8;
const PY = RECT.height / 6;
/** How far apart two dash positions are, on a pattern of one period. */
const apart = (a: number, b: number) => {
  const d = (((a - b) % PERIOD) + PERIOD) % PERIOD;
  return Math.min(d, PERIOD - d);
};

test('2560: a polygon with far vertices is clipped, its dashes where they were', t => {
  const log = newLog();
  const r = new RecordedPolygon({ device: stubDevice(log, () => []), format: 'bgra8unorm' });
  r.setDash(DASH);
  r.setData([-3, 1e6, -3], [-2, -2, 1e6], [0, 3]);
  const at = (v: Viewport) => {
    r.setViewport(v, RECT, W, H);
    r.draw(stubPass(log), W, H);
    return r.outlineNow;
  };
  // The dash position at x = 1 on the level side, from the side's start.
  const phase = (v: Viewport) => {
    const ring = at(v);
    const k = ring.findIndex((p, j) => {
      const q = ring[(j + 1) % ring.length];
      return Math.abs(p.y + 2) < 1e-3 && Math.abs(q.y + 2) < 1e-3;
    });
    return ring[k].arc + (1 - ring[k].x) * PX;
  };
  const first = at(VIEW);
  t.ok(
    first.every(p => Math.abs(p.x) < 50 && Math.abs(p.y) < 50),
    'every uploaded vertex is near the view'
  );
  t.ok(
    first.some(p => Math.abs(p.x + 3) < 1e-5 && Math.abs(p.y + 2) < 1e-5),
    'the near vertex is kept'
  );
  const before = phase(VIEW);
  for (const [dx, dy] of [
    [0.4, 0],
    [2, 0.7],
    [40, 0],
  ]) {
    const v = pan(dx, dy);
    const ring = at(v);
    const shift = apart(phase(v), before);
    t.ok(shift < 0.05, `panned by ${dx}, ${dy}: the dashes moved ${shift.toFixed(4)} px`);
    t.ok(ring.length >= 3, 'and it is still a polygon');
  }
  at(pan(-100));
  const c = -100;
  t.ok(
    r.outlineNow.every(p => p.x > c + 4 || p.y > 3),
    'one that misses the view is outside the canvas'
  );
  t.deepEqual(
    at({ xRange: [-4e6, 4e6], yRange: [-3e6, 3e6] }).map(p => [Math.round(p.x), Math.round(p.y)]),
    [
      [-3, -2],
      [1000000, -2],
      [-3, 1000000],
    ],
    'zoomed out, its own vertices again'
  );
  t.end();
});

test('2783: a far polygon keeps the rings near the view, and a hole round it', t => {
  const log = newLog();
  const r = new RecordedPolygon({ device: stubDevice(log, () => []), format: 'bgra8unorm' });
  const box = (a: number, b: number) => [
    [a, a],
    [b, a],
    [b, b],
    [a, b],
  ];
  const rings = [...box(-1e8, 1e8), [NaN, NaN], ...box(-1e7, 1e7), [NaN, NaN], ...box(5e7, 6e7)];
  r.setData(
    rings.map(p => p[0]),
    rings.map(p => p[1]),
    [0, rings.length]
  );
  r.setViewport(VIEW, RECT, W, H);
  r.draw(stubPass(log), W, H);
  const [, polys, ranges] = r.sent as Uint32Array[];
  t.equal(r.outlineNow.length, 8, 'the outer ring and the hole, each the window round the canvas');
  const [, count, band0, bands] = polys.slice(4);
  t.equal(count, 8, 'one polygon');
  t.ok(bands & 0x80000000, 'marked as more than one ring');
  const table = 2 * (band0 + (bands & 0x7fffffff));
  t.deepEqual(
    [...ranges.slice(table)],
    [0, 4, 0, 4, 0, 4, 0, 4, 4, 4, 4, 4, 4, 4, 4, 4],
    'each vertex with its ring'
  );
  t.end();
});

test('2560: a circle far larger than the view is given about the canvas center', t => {
  const log = newLog();
  const r = new RecordedCircle({ device: stubDevice(log, () => []), format: 'bgra8unorm' });
  r.setDash(DASH);
  const R = 1e6;
  r.setData([R], [0], [R]);
  const at = (v: Viewport) => {
    r.setViewport(v, RECT, W, H);
    r.draw(stubPass(log), W, H);
    return r.circle;
  };
  // The canvas center, data units (the plot rect is not centered on it).
  const [x0] = [-4 + ((W / 2 - RECT.x) / RECT.width) * 8];
  const yc = -3 + ((RECT.y + RECT.height - H / 2) / RECT.height) * 6;
  const exact = (dx: number) => {
    const [x, y] = [x0 + dx - R, yc];
    return (x / R + 1) * (x / R - 1) + (y / R) ** 2;
  };
  for (const dx of [0, 0.5, -3]) {
    const [, , radius, g] = at(pan(dx));
    t.equal(radius, -R, 'marked as given about the center');
    t.ok(Math.abs(g / exact(dx) - 1) < 1e-4, `panned by ${dx}: ${g} for ${exact(dx)}`);
  }
  // Panned along the outline, the dash position there advances by the pan,
  // at the outline's mean scale: it runs with the ellipse's parameter angle.
  const a = at(VIEW)[1];
  const b = at(pan(0, 1.3))[1];
  t.ok(apart(a - b, (1.3 * (PX + PY)) / 2) < 0.05, 'the dashes stay put under a pan');
  t.equal(at({ xRange: [-4e6, 4e6], yRange: [-3e6, 3e6] })[2], R, 'zoomed out, as given again');
  t.end();
});

/** The view of half-width `w` about (0, 0), and the canvas center in it. */
const around = (w: number): Viewport => ({ xRange: [-w, w], yRange: [-0.75 * w, 0.75 * w] });

test('2581: offsets from far lines and circles are exact', t => {
  t.equal(
    sumOfProducts([
      [1e16, 1e16],
      [3, 7],
      [-1e16, 1e16],
    ]),
    21,
    'what is left of a sum that cancels'
  );
  for (const a of [1, 1e14, 1e17, 1e100, 1e300]) {
    for (const [cx, cy] of [
      [0, 0],
      [0.25, -0.5],
      [1e-17, 3e-17],
    ]) {
      // Past the exponents a double has: an offset of 1e-317.
      if (a * Math.abs(1 / (cy || 1)) > 1e305) continue;
      const l = lineAbout(-a, -a / 2, a, a / 2, cx, cy);
      const want = (cy - cx / 2) / Math.hypot(1, 0.5);
      const got = l.c / Math.hypot(l.dx, l.dy);
      t.ok(Math.abs(got - want) <= 1e-15 * Math.abs(want), `line ±${a} about (${cx}, ${cy})`);
      // (x² + (y + a)²) / a² - 1 = (x² + y² + 2ay) / a²
      const power = (cx * cx + cy * cy) / a / a + (2 * cy) / a;
      const g = circleOffset(0, -a, a, cx, cy);
      t.ok(Math.abs(g - power) <= 1e-13 * Math.abs(power), `circle of radius ${a}: ${g}`);
    }
  }
  t.end();
});

test('2581: short of where a double is too coarse, the plain difference agrees', t => {
  for (const a of [1e3, 1e6, 1e8]) {
    const [cx, cy] = [0.3, -0.7];
    const at = (scale?: number) => {
      const l = lineAbout(-a, -a / 2, a, a / 3, cx, cy, scale);
      return l.c / Math.hypot(l.dx, l.dy);
    };
    t.ok(Math.abs(at(266) - at()) * 266 < 1e-4, `line ±${a}, in pixels`);
    const off = (circleOffset(0, -a, a, cx, cy, 266) - circleOffset(0, -a, a, cx, cy)) * (a / 2);
    t.ok(Math.abs(off) * 266 < 1e-4, `circle of radius ${a}, in pixels`);
  }
  t.end();
});

test('2581: a segment with far ends passes the view where its line does', t => {
  const check = (name: string, s: number[], v: Viewport, at: [number, number]) => {
    const { r, at: draw } = drawn([s]);
    draw(v);
    // The uploaded ends and the point, device pixels from the origin.
    const [ox, oy] = r.origin;
    const [kx, ky] = [RECT.width, RECT.height].map(
      (n, c) => n / ((c ? v.yRange : v.xRange)[1] - (c ? v.yRange : v.xRange)[0])
    );
    const [x0, y0, x1, y1] = r.relative.map((e, k) => e * r.unit[k % 2] * (k % 2 ? ky : kx));
    const [px, py] = [(at[0] - ox) * kx, (at[1] - oy) * ky];
    const d =
      Math.abs((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)) / Math.hypot(x1 - x0, y1 - y0);
    t.ok(d < 0.01, `${name}: ${d.toExponential(1)} px from the line`);
    t.ok(Math.hypot(x1 - x0, y1 - y0) < 5000, `${name}: short on screen`);
  };
  for (const a of [1e14, 1e17, 1e100, 1e300]) {
    check(`±${a}`, [-a, -a / 2, a, a / 2], around(1), [0, 0]);
    check(`one end at ${a}`, [0.5, 0.5, a, a], around(1), [0.5, 0.5]);
  }
  for (const w of [1e-15, 1e-17, 1e-30]) {
    check(`unit, zoomed to ${w}`, [-1, 0.25, 1, -0.25], around(w), [0, 0]);
  }
  t.end();
});

test('2581: a polygon with one far vertex keeps its sides', t => {
  for (const a of [1e15, 1e20, 1e300]) {
    const log = newLog();
    const r = new RecordedPolygon({ device: stubDevice(log, () => []), format: 'bgra8unorm' });
    r.setData([-1, 1, a], [-1, -1, a], [0, 3]);
    r.setViewport(around(2), RECT, W, H);
    r.draw(stubPass(log), W, H);
    const ring = r.outlineNow;
    const near = (x: number, y: number) => ring.findIndex(p => Math.hypot(p.x - x, p.y - y) < 1e-5);
    const [i, j] = [near(-1, -1), near(1, -1)];
    t.ok(i >= 0 && j >= 0, `${a}: the near vertices are kept`);
    const before = ring[(i + ring.length - 1) % ring.length];
    const after = ring[(j + 1) % ring.length];
    t.ok(Math.abs(before.y - before.x) < 1e-5, `${a}: y = x comes back to (-1, -1)`);
    t.ok(Math.abs((after.y + 1) / (after.x - 1) - 1) < 1e-5, `${a}: slope 1 leaves (1, -1)`);
  }
  t.end();
});

test('2581: a circle too large for f32 is given as a flat one, as far away', t => {
  for (const a of [1e13, 1e17, 1e100, 1e300]) {
    const log = newLog();
    const r = new RecordedCircle({ device: stubDevice(log, () => []), format: 'bgra8unorm' });
    r.setData([0], [-a], [a]);
    r.setViewport(around(1), RECT, W, H);
    r.draw(stubPass(log), W, H);
    const [, , radius, g] = r.circle;
    // The circle passes the view as y = 0: its distance from the canvas center.
    const cy = -0.75 + ((RECT.y + RECT.height - H / 2) / RECT.height) * 1.5;
    const d = (g * -radius) / 2;
    t.ok(Number.isFinite(radius) && radius < 0, `${a}: a radius f32 holds`);
    t.ok(Math.abs(d - cy) * RECT.height < 0.01, `${a}: ${d} from the center, for ${cy}`);
  }
  t.end();
});

test('2581: a far member does not move the near ones', t => {
  const { r, at } = drawn([
    [-0.8, -0.2, -0.6, 0],
    [1e12, 0, 1e12 + 1, 0],
    [0.8, -0.2, 0.6, 0],
  ]);
  const ends = at(around(1));
  [-0.8, -0.2, -0.6, 0].forEach((v, k) => t.ok(Math.abs(ends[k] - v) < 1e-6, `segment end ${v}`));
  const uploads = r.uploads.length;
  at({ xRange: [-0.9, 1.1], yRange: [-0.75, 0.75] });
  t.equal(r.uploads.length, uploads, 'a pan uploads nothing more');

  const written: Float32Array[] = [];
  const device = stubDevice(newLog(), () => []);
  const queue = {
    writeBuffer: (_b: unknown, _o: number, d: ArrayBufferView) => {
      if (d instanceof Float32Array && d.length === 6) written.push(Float32Array.from(d));
    },
  };
  const points = new PointRenderer({
    device: new Proxy(device, {
      get: (d, k) => (k === 'queue' ? queue : Reflect.get(d, k)),
    }) as GPUDevice,
    format: 'bgra8unorm',
  });
  points.setData([-0.5, 1e12, 0.5], [0.5, 0, 0.6]);
  points.setViewport(around(1), RECT, W, H);
  const last = written[written.length - 1];
  t.ok(Math.abs(last[4] - last[0] - 1) < 1e-6, 'near points are a unit apart, as given');
  t.end();
});

test('2580: shapes in views outside the exponents of f32', t => {
  for (const w of [1e-299, 1e-100, 1e-38, 1, 1e38, 1e100, 1e299]) {
    const { r, at } = drawn([[-0.5 * w, 0, 0.5 * w, 0.25 * w]]);
    at(around(w));
    [-0.5, 0, 0.5, 0.25].forEach((v, k) => {
      const got = (r.relative[k] * r.unit[k % 2]) / w + r.origin[k % 2] / w;
      t.ok(Math.abs(got - v) < 1e-6, `${w}: segment end ${v}`);
    });

    const circle = new RecordedCircle({
      device: stubDevice(newLog(), () => []),
      format: 'bgra8unorm',
    });
    circle.setData([0.25 * w], [0], [0.5 * w]);
    circle.setViewport(around(w), RECT, W, H);
    circle.draw(stubPass(newLog()), W, H);
    t.ok(Math.abs((circle.circle[2] * circle.unit[0]) / w - 0.5) < 1e-6, `${w}: a radius`);
    t.equal(circle.unit[0], circle.unit[1], 'one unit for both axes');

    const polygon = new RecordedPolygon({
      device: stubDevice(newLog(), () => []),
      format: 'bgra8unorm',
    });
    polygon.setData([0, 0.5 * w, 0], [0, 0, 0.5 * w], [0, 3]);
    polygon.setViewport(around(w), RECT, W, H);
    polygon.draw(stubPass(newLog()), W, H);
    const verts = polygon.sent[0] as Float32Array;
    const side = ((verts[2] - verts[0]) * polygon.unit[0]) / w;
    t.ok(Math.abs(side - 0.5) < 1e-6, `${w}: a polygon's side`);
  }
  t.end();
});

test('2580: an ordinary view has the unit 1, so nothing changes in it', t => {
  for (const w of [1e-15, 1e-6, 1, 1e6, 1e15]) t.equal(uploadUnit(2 / w), 1, `${w} wide`);
  for (const w of [1e-300, 1e-30, 1e30, 1e300]) {
    const u = uploadUnit(2 / w);
    t.equal(Math.abs(Math.log2(u) % 64), 0, `${w} wide: a power of 2^64`);
    t.ok(Math.abs(Math.log2((2 / w) * u)) <= 40, 'and the scale is ordinary');
  }
  t.end();
});
