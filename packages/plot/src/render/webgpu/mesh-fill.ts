/**
 * A region's fill (D54 §1, ticket 1356): triangles in data units, filled
 * in one color with one shader module and one pipeline, built in the
 * constructor.
 *
 * **One flat shade** (ticket 2652). Where the map that made the region
 * folds over itself its triangles overlap, and drawn with ordinary
 * blending the overlap would be darker. So each pixel is drawn by one
 * triangle alone, the first that covers it, and no pass is needed:
 * `overlaps` lists for each triangle the earlier ones it overlaps (none
 * for a region that does not fold), and its fragments test those. Whether
 * a triangle covers a pixel is decided by the shader, not by the
 * rasterizer: a triangle is drawn as a rectangle around it, and `covers`
 * gives every fragment that asks the same answer, with a pixel on a shared
 * edge in one of the two triangles, so there is no gap and no pixel drawn
 * twice. A fill that does not fold, or is opaque, is drawn as its plain
 * triangles.
 *
 * New triangles (a slider moved) are a buffer write, grown when they no
 * longer fit; a new color is a uniform. Neither builds a module or a
 * pipeline. Coordinates are uploaded as `upload-origin.ts` says.
 *
 * **Zoomed far in** (ticket 2819) a triangle's corners are so many canvases
 * away that `f32` puts the edge between them pixels off, whatever the
 * origin. The triangles are then cut in f64 to a window round the canvas,
 * and again when the view leaves it: a buffer write, once in many canvases
 * of panning. An ordinary view uploads the triangles as given.
 */

import type { Viewport, PlotRect } from '../viewport.js';
import { dataToClipMatrix64 } from '../viewport.js';
import { canvasCenter, uploadUnits, writeUploadMatrix } from '../upload-origin.js';
import { askRender, type Asked } from './ask-pipeline.js';
import { clipTriangles, FAR_PIECE } from './far-geometry.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickWgsl } from './pick.js';

/** Uniforms: the matrix (data relative to the origin → clip), the color, premultiplied, the canvas. */
const UNIFORM_FLOATS = 24;
const COLOR = 16;
const CANVAS = 20;
const PLAIN = 22;

const SHADER = /* wgsl */ `
struct Uniforms {
  matrix: mat4x4f,
  color: vec4f,
  // The canvas, device pixels.
  canvas: vec2f,
  // 1 where no triangle has to leave a pixel to another.
  plain: f32,
}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> points: array<vec2f>;
// A triangle's corners, counterclockwise in data units, and where its
// list of earlier triangles starts; it ends where the next one's starts.
@group(0) @binding(2) var<storage, read> triangles: array<vec4u>;
@group(0) @binding(3) var<storage, read> earlier: array<u32>;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) triangle: u32,
}

// A vertex, device pixels with y up.
fn pixel(v: u32) -> vec2f {
  let c = u.matrix * vec4f(points[v], 0.0, 1.0);
  return (c.xy * 0.5 + 0.5) * u.canvas;
}

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  var o: VOut;
  if (u.plain > 0.0) {
    o.position = u.matrix * vec4f(points[triangles[vi / 3u][vi % 3u]], 0.0, 1.0);
    o.triangle = vi / 3u;
    return o;
  }
  var corners = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0)
  );
  let t = triangles[vi / 6u];
  var a = pixel(t.x);
  var b = pixel(t.y);
  var c = pixel(t.z);
  // A rectangle along its longest edge, a pixel larger than it.
  let ab = distance(a, b);
  let bc = distance(b, c);
  let ca = distance(c, a);
  if (bc >= ab && bc >= ca) {
    let first = a;
    a = b;
    b = c;
    c = first;
  } else if (ca >= ab) {
    let second = b;
    b = a;
    a = c;
    c = second;
  }
  let longest = max(ab, max(bc, ca));
  let along = select(vec2f(1.0, 0.0), (b - a) / longest, longest > 0.0);
  let up = vec2f(-along.y, along.x);
  let height = dot(c - a, up);
  let q = corners[vi % 6u];
  let at = a + along * mix(-1.0, longest + 1.0, q.x)
    + up * mix(min(height, 0.0) - 1.0, max(height, 0.0) + 1.0, q.y);
  o.position = vec4f(at / u.canvas * 2.0 - 1.0, 0.0, 1.0);
  o.triangle = vi / 6u;
  return o;
}

// Whether p, in data units, is on the inner side of the edge a → b. Both triangles beside
// an edge compute it in one direction, so just one of them has p.
fn within(a: u32, b: u32, p: vec2f) -> bool {
  let q = points[min(a, b)];
  let d = points[max(a, b)] - q;
  let s = d.x * (p.y - q.y) - d.y * (p.x - q.x);
  if (a < b) { return s >= 0.0; }
  return s < 0.0;
}

fn covers(t: vec4u, p: vec2f) -> bool {
  return within(t.x, t.y, p) && within(t.y, t.z, p) && within(t.z, t.x, p);
}

@fragment
fn fs(in: VOut) -> @location(0) vec4f {
  if (u.plain > 0.0) { return u.color; }
  // The pixel in data units: the view only scales and moves.
  let clip = vec2f(in.position.x, u.canvas.y - in.position.y) / u.canvas * 2.0 - 1.0;
  let p = (clip - u.matrix[3].xy) / vec2f(u.matrix[0].x, u.matrix[1].y);
  let t = triangles[in.triangle];
  if (!covers(t, p)) { discard; }
  for (var k = t.w; k < triangles[in.triangle + 1u].w; k++) {
    if (covers(triangles[earlier[k]], p)) { discard; }
  }
  return u.color;
}
`;

/**
 * The pick variant (D59 P1, ticket 2667): the plain triangles, each the
 * region's. Where they overlap they write the same pixel.
 */
const pickShader = () => /* wgsl */ `${SHADER}${pickWgsl(1)}
@vertex
fn vsPick(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  return u.matrix * vec4f(points[triangles[vi / 3u][vi % 3u]], 0.0, 1.0);
}

@fragment
fn fsPick() -> @location(0) vec4u {
  return pickOut(1.0, 0u, ${PICK_CLASS.fill}u);
}
`;

/** The most overlaps `overlaps` lists, all triangles together. */
const MAX_OVERLAPS = 1 << 21;

/**
 * The triangles (three vertices, counterclockwise) with a rim edge: one no
 * other triangle has in the other direction. The number of triangles over a
 * point changes only across rim edges. So where the area covered twice or
 * more ends, it ends at one, and the triangle inside that edge is itself
 * one of those that meet there. A fold is a rim too: turned
 * counterclockwise, the triangles on its two sides have its edge in the
 * same direction.
 */
export function rim(triangles: ArrayLike<number>): number[] {
  const m = triangles.length;
  let span = 0;
  for (let e = 0; e < m; e++) if (triangles[e] >= span) span = triangles[e] + 1;
  // The directed edges, in an open-addressed table at most half full.
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, 2 * m)));
  const table = new Float64Array(size).fill(-1);
  const slot = (a: number, b: number): number => {
    const key = a * span + b;
    let i = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b)) >>> 0;
    i = (i ^ (i >>> 15)) & (size - 1);
    while (table[i] !== -1 && table[i] !== key) i = (i + 1) & (size - 1);
    return i;
  };
  const next = (e: number) => triangles[e % 3 === 2 ? e - 2 : e + 1];
  for (let e = 0; e < m; e++) {
    const a = triangles[e];
    const b = next(e);
    table[slot(a, b)] = a * span + b;
  }
  const out: number[] = [];
  for (let e = 0; e < m; e++) {
    if (table[slot(next(e), triangles[e])] !== -1) continue;
    out.push(Math.floor(e / 3));
    e += 2 - (e % 3);
  }
  return out;
}

/**
 * For each triangle (three vertices, counterclockwise, with area) the
 * earlier ones whose insides meet its own: triangle `k`'s are
 * `list[starts[k]]` up to `list[starts[k + 1]]`. Two that only share an
 * edge or a corner do not meet. Found through a uniform grid of buckets.
 *
 * Most regions have none, and `rim` shows it at a fraction of the cost: if
 * any two triangles meet, a rim triangle meets another. So the rim is
 * tested first, and all the triangles only when one of it does.
 */
export function overlaps(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  triangles: ArrayLike<number>,
  /** The triangles of the rim, when they are known. */
  edge: readonly number[] = rim(triangles)
): { starts: Uint32Array; list: Uint32Array } {
  const n = triangles.length / 3;
  const starts = new Uint32Array(n + 1);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let k = 0; k < triangles.length; k++) {
    const x = xs[triangles[k]];
    const y = ys[triangles[k]];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  // The corners relative to the region's size on each axis, so that no
  // unit matters: corner `e` of triangle `k` is at `3k + e`.
  const px = new Float64Array(3 * n);
  const py = new Float64Array(3 * n);
  for (let k = 0; k < px.length; k++) {
    px[k] = (xs[triangles[k]] - x0) / (x1 - x0);
    py[k] = (ys[triangles[k]] - y0) / (y1 - y0);
  }
  // Each triangle's box, and the buckets it is in: columns `i0..i1`, rows `j0..j1`.
  const box = new Float64Array(4 * n);
  const cells = new Uint8Array(4 * n);
  const g = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(n / 2))));
  for (let k = 0; k < n; k++) {
    const [c, o] = [3 * k, 4 * k];
    box[o] = Math.min(px[c], px[c + 1], px[c + 2]);
    box[o + 1] = Math.max(px[c], px[c + 1], px[c + 2]);
    box[o + 2] = Math.min(py[c], py[c + 1], py[c + 2]);
    box[o + 3] = Math.max(py[c], py[c + 1], py[c + 2]);
    for (let e = o; e < o + 4; e++) cells[e] = Math.min(g - 1, Math.floor(box[e] * g));
  }
  if (!rimMeets()) return { starts, list: new Uint32Array(0) };

  // The buckets as one list (compressed rows): counted, then filled with
  // each triangle once it has been tested, so a bucket holds the earlier ones.
  const from = new Uint32Array(g * g + 1);
  for (let k = 0; k < n; k++) {
    const o = 4 * k;
    for (let i = cells[o]; i <= cells[o + 1]; i++) {
      for (let j = cells[o + 2]; j <= cells[o + 3]; j++) from[i * g + j + 1]++;
    }
  }
  for (let i = 0; i < g * g; i++) from[i + 1] += from[i];
  const to = from.slice(0, g * g);
  const items = new Uint32Array(from[g * g]);
  const seen = new Int32Array(n).fill(-1);
  const list: number[] = [];
  for (let k = 0; k < n; k++) {
    starts[k] = list.length;
    const o = 4 * k;
    for (let i = cells[o]; i <= cells[o + 1]; i++) {
      for (let j = cells[o + 2]; j <= cells[o + 3]; j++) {
        const at = i * g + j;
        for (let q = from[at]; q < to[at]; q++) {
          const m = items[q];
          if (seen[m] === k || list.length >= MAX_OVERLAPS) continue;
          seen[m] = k;
          if (meets(k, m)) list.push(m);
        }
        items[to[at]++] = k;
      }
    }
  }
  starts[n] = list.length;
  return { starts, list: new Uint32Array(list) };

  /** Whether an edge of triangle `s` has all of triangle `t` on its outer side. */
  function separates(s: number, t: number): boolean {
    const c = 3 * t;
    for (let e = 0; e < 3; e++) {
      const a = 3 * s + e;
      const b = e === 2 ? a - 2 : a + 1;
      const ax = px[a];
      const ay = py[a];
      const dx = px[b] - ax;
      const dy = py[b] - ay;
      // An overlap thinner than this, relative to the region, is rounding.
      // Not `Math.hypot`, which is several times slower.
      const limit = 1e-7 * Math.sqrt(dx * dx + dy * dy);
      if (
        dx * (py[c] - ay) - dy * (px[c] - ax) <= limit &&
        dx * (py[c + 1] - ay) - dy * (px[c + 1] - ax) <= limit &&
        dx * (py[c + 2] - ay) - dy * (px[c + 2] - ax) <= limit
      ) {
        return true;
      }
    }
    return false;
  }

  function meets(k: number, m: number): boolean {
    const [o, q] = [4 * k, 4 * m];
    if (box[q] >= box[o + 1] || box[q + 1] <= box[o]) return false;
    if (box[q + 2] >= box[o + 3] || box[q + 3] <= box[o + 2]) return false;
    return !separates(k, m) && !separates(m, k);
  }

  /** Whether a rim triangle meets any other: the rim in the buckets, each triangle against them. */
  function rimMeets(): boolean {
    // Each bucket is a linked list: its first entry, then each entry's next.
    const first = new Int32Array(g * g).fill(-1);
    const after: number[] = [];
    const items: number[] = [];
    for (const k of edge) {
      const o = 4 * k;
      for (let i = cells[o]; i <= cells[o + 1]; i++) {
        for (let j = cells[o + 2]; j <= cells[o + 3]; j++) {
          after.push(first[i * g + j]);
          first[i * g + j] = items.length;
          items.push(k);
        }
      }
    }
    const tested = new Int32Array(n).fill(-1);
    for (let k = 0; k < n; k++) {
      const o = 4 * k;
      for (let i = cells[o]; i <= cells[o + 1]; i++) {
        for (let j = cells[o + 2]; j <= cells[o + 3]; j++) {
          for (let q = first[i * g + j]; q >= 0; q = after[q]) {
            const m = items[q];
            if (m === k || tested[m] === k) continue;
            tested[m] = k;
            if (meets(k, m)) return true;
          }
        }
      }
    }
    return false;
  }
}

/** Half-canvases from its center to the edge of the window the triangles are cut to. */
const WINDOW = 64;
/** How much farther than the canvas's edge the window must reach, in half-canvases. */
const WINDOW_MARGIN = 1;

/** Triangles as uploaded: vertices, data units less an origin, (x, y) each, and three indices per triangle. */
interface Mesh {
  origin: [number, number];
  points: Float64Array;
  triangles: Uint32Array;
}

/** The color is premultiplied. */
const OVER: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

export interface MeshFillOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
}

export class MeshFillRenderer {
  private readonly device: GPUDevice;
  private readonly pipeline: Asked<GPURenderPipeline>;
  private readonly uniformBuffer: GPUBuffer;
  private bindGroup: GPUBindGroup | null = null;
  /** The pick variant, made at the first pick. */
  private pick: { pipeline: GPURenderPipeline; binding: PickBinding } | null = null;
  private pickBindGroup: GPUBindGroup | null = null;
  private readonly uniforms = new Float32Array(UNIFORM_FLOATS);
  private baseMatrix: Float64Array = new Float64Array(16);
  /** The mesh given, about its center: its triangles with area, counterclockwise. */
  private whole: Mesh = {
    origin: [0, 0],
    points: new Float64Array(0),
    triangles: new Uint32Array(),
  };
  /** Half its box's width and height, data units. */
  private size: [number, number] = [0, 0];
  /** The mesh uploaded: `whole`, or cut to the window. */
  private shown: Mesh = this.whole;
  /** The window `shown` was cut to, about its origin: half its width and height, data units. */
  private window: [number, number] | null = null;
  /** The units the vertices are uploaded in, per axis (`uploadUnit`, ticket 2580). */
  private unit: [number, number] = [1, 1];
  /** Whether `overlaps` is still to be found for the triangles: an opaque fill needs none. */
  private overlapsDue = false;
  /** The last triangles whose rim was found, and it. */
  private rimmed: { triangles: Uint32Array; rim: readonly number[] } | null = null;
  private pointBuffer: GPUBuffer | null = null;
  private triangleBuffer: GPUBuffer | null = null;
  private earlierBuffer: GPUBuffer | null = null;
  /** The color, not premultiplied, and the opacity that multiplies its alpha. */
  private color: [number, number, number, number] = [0, 0, 0, 0];
  private opacity = 1;

  constructor(options: MeshFillOptions) {
    this.device = options.device;
    const module = this.device.createShaderModule({ label: 'mesh-fill', code: SHADER });
    this.pipeline = askRender(this.device, {
      label: 'mesh-fill',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: options.format, blend: OVER }] },
      primitive: { topology: 'triangle-list' },
    });
    this.uniformBuffer = this.device.createBuffer({
      label: 'mesh-fill-uniforms',
      size: UNIFORM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    const m = dataToClipMatrix64(viewport, rect, cssWidth, cssHeight);
    this.baseMatrix = m;
    const unit = uploadUnits(m);
    const rescaled = unit[0] !== this.unit[0] || unit[1] !== this.unit[1];
    this.unit = unit;
    if (this.cut()) {
      this.place();
      this.writeTriangles();
    } else if (rescaled) this.place();
    this.writeUniforms();
  }

  /** Take for `shown` what this view needs of the mesh; whether that is new. */
  private cut(): boolean {
    const m = this.baseMatrix;
    const scale = [Math.abs(m[0]), Math.abs(m[5])];
    /** How far past the canvas center a box reaches on each axis, in half-canvases: its far side, or its near one. */
    const reach = (
      [x, y]: readonly [number, number],
      half: readonly [number, number],
      sign: 1 | -1
    ) =>
      [Math.abs(m[0] * x + m[12]), Math.abs(m[5] * y + m[13])].map(
        (away, k) => half[k] * scale[k] + sign * away
      );
    if (!(Math.max(...reach(this.whole.origin, this.size, 1)) > FAR_PIECE)) {
      const was = this.shown;
      this.window = null;
      this.shown = this.whole;
      return was !== this.whole;
    }
    if (
      this.window &&
      Math.min(...reach(this.shown.origin, this.window, -1)) >= 1 + WINDOW_MARGIN &&
      Math.max(this.window[0] * scale[0], this.window[1] * scale[1]) <= FAR_PIECE
    ) {
      return false;
    }
    const origin = canvasCenter(m);
    this.window = [WINDOW / scale[0], WINDOW / scale[1]];
    const { origin: from, points, triangles } = this.whole;
    this.shown = {
      origin,
      ...clipTriangles(points, triangles, [origin[0] - from[0], origin[1] - from[1]], this.window),
    };
    return true;
  }

  /** The fill's color, not premultiplied, and the opacity that multiplies its alpha. */
  setColor(color: readonly [number, number, number, number], opacity: number): void {
    this.color = [color[0], color[1], color[2], color[3]];
    this.opacity = Math.min(1, Math.max(0, opacity));
    if (this.overlapsDue) this.writeTriangles();
    this.writeUniforms();
  }

  /** Whether anything would be drawn. */
  visible(): boolean {
    return this.shown.triangles.length > 0 && this.color[3] * this.opacity > 0;
  }

  /** Replace the triangles: vertices in data units, three indices per triangle. */
  setData(xs: ArrayLike<number>, ys: ArrayLike<number>, triangles: Uint32Array): void {
    const kept: number[] = [];
    for (let k = 0; k + 2 < triangles.length; k += 3) {
      const [a, b, c] = [triangles[k], triangles[k + 1], triangles[k + 2]];
      const area = (xs[b] - xs[a]) * (ys[c] - ys[a]) - (xs[c] - xs[a]) * (ys[b] - ys[a]);
      if (area > 0) kept.push(a, b, c);
      else if (area < 0) kept.push(a, c, b);
    }
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const v of kept) {
      const x = xs[v];
      const y = ys[v];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const empty = kept.length === 0;
    const origin: [number, number] = empty ? [0, 0] : [(x0 + x1) / 2, (y0 + y1) / 2];
    this.size = empty ? [0, 0] : [(x1 - x0) / 2, (y1 - y0) / 2];
    this.whole = {
      origin,
      points: new Float64Array(xs.length * 2),
      triangles: new Uint32Array(kept),
    };
    for (let i = 0; i < xs.length; i++) {
      this.whole.points[2 * i] = xs[i] - origin[0];
      this.whole.points[2 * i + 1] = ys[i] - origin[1];
    }
    this.window = null;
    this.cut();
    this.place();
    this.writeTriangles();
    this.writeUniforms();
  }

  /** Upload the triangles, with the earlier ones each overlaps where the fill is see-through. */
  private writeTriangles(): void {
    const { points, triangles } = this.shown;
    const n = triangles.length / 3;
    const translucent = this.color[3] * this.opacity < 1;
    this.overlapsDue = !translucent && n > 0;
    const at = (axis: number) => {
      const out = new Float64Array(points.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = points[2 * i + axis];
      return out;
    };
    const { starts, list } =
      translucent && n > 0
        ? overlaps(at(0), at(1), triangles, this.rimOf(triangles))
        : { starts: new Uint32Array(n + 1), list: new Uint32Array(0) };
    const rows = new Uint32Array(4 * (n + 1));
    for (let k = 0; k <= n; k++) {
      if (k < n) {
        rows[4 * k] = triangles[3 * k];
        rows[4 * k + 1] = triangles[3 * k + 1];
        rows[4 * k + 2] = triangles[3 * k + 2];
      }
      rows[4 * k + 3] = starts[k];
    }
    this.uniforms[PLAIN] = list.length === 0 ? 1 : 0;
    this.triangleBuffer = this.fit(this.triangleBuffer, rows.byteLength);
    this.device.queue.writeBuffer(this.triangleBuffer, 0, rows);
    this.earlierBuffer = this.fit(this.earlierBuffer, list.byteLength);
    if (list.length > 0) this.device.queue.writeBuffer(this.earlierBuffer, 0, list);
  }

  /** `rim(triangles)`, kept while the triangles are the same: a slider mostly moves their corners alone. */
  private rimOf(triangles: Uint32Array): readonly number[] {
    const was = this.rimmed?.triangles;
    if (!was || was.length !== triangles.length || triangles.some((v, k) => v !== was[k])) {
      this.rimmed = { triangles, rim: rim(triangles) };
    }
    return this.rimmed!.rim;
  }

  /** Upload the vertices about the origin, in the current unit. */
  private place(): void {
    const { points } = this.shown;
    const vertices = new Float32Array(points.length);
    const [ux, uy] = this.unit;
    for (let i = 0; i < vertices.length; i += 2) {
      vertices[i] = points[i] / ux;
      vertices[i + 1] = points[i + 1] / uy;
    }
    this.pointBuffer = this.fit(this.pointBuffer, vertices.byteLength);
    if (vertices.byteLength > 0) this.device.queue.writeBuffer(this.pointBuffer, 0, vertices);
  }

  /** A buffer of at least `bytes`, the one given when it is large enough. */
  private fit(buffer: GPUBuffer | null, bytes: number): GPUBuffer {
    const size = Math.max(16, Math.ceil(bytes / 4) * 4);
    if (buffer && buffer.size >= size) return buffer;
    buffer?.destroy();
    this.bindGroup = null;
    this.pickBindGroup = null;
    return this.device.createBuffer({
      label: 'mesh-fill-data',
      size: Math.max(size, (buffer?.size ?? 0) * 2),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** The matrix, and the color premultiplied. */
  private writeUniforms(): void {
    writeUploadMatrix(this.baseMatrix, this.shown.origin, this.unit, this.uniforms);
    const a = this.color[3] * this.opacity;
    this.uniforms[COLOR] = this.color[0] * a;
    this.uniforms[COLOR + 1] = this.color[1] * a;
    this.uniforms[COLOR + 2] = this.color[2] * a;
    this.uniforms[COLOR + 3] = a;
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniforms);
  }

  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (!this.visible() || !this.pointBuffer || !this.triangleBuffer || !this.earlierBuffer) return;
    const u = this.uniforms;
    if (u[CANVAS] !== canvasPxWidth || u[CANVAS + 1] !== canvasPxHeight) {
      u.set([canvasPxWidth, canvasPxHeight], CANVAS);
      this.device.queue.writeBuffer(this.uniformBuffer, 0, u);
    }
    this.bindGroup ??= this.device.createBindGroup({
      layout: this.pipeline.value.getBindGroupLayout(0),
      entries: [this.uniformBuffer, this.pointBuffer, this.triangleBuffer, this.earlierBuffer].map(
        (buffer, binding) => ({ binding, resource: { buffer } })
      ),
    });
    pass.setPipeline(this.pipeline.value);
    pass.setBindGroup(0, this.bindGroup);
    const n = this.shown.triangles.length;
    pass.draw(this.uniforms[PLAIN] > 0 ? n : 2 * n);
  }

  /** Draw the fill into the pick target as `entry`, where it shows (ticket 2667). */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.visible() || !this.pointBuffer || !this.triangleBuffer) return;
    if (!this.pick) {
      const module = this.device.createShaderModule({
        label: 'mesh-fill-pick',
        code: pickShader(),
      });
      this.pick = {
        pipeline: this.device.createRenderPipeline({
          label: 'mesh-fill-pick',
          layout: 'auto',
          vertex: { module, entryPoint: 'vsPick' },
          fragment: { module, entryPoint: 'fsPick', targets: [PICK_TARGET] },
          primitive: { topology: 'triangle-list' },
        }),
        binding: new PickBinding(this.device),
      };
    }
    const { pipeline, binding } = this.pick;
    this.pickBindGroup ??= this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [this.uniformBuffer, this.pointBuffer, this.triangleBuffer].map((buffer, b) => ({
        binding: b,
        resource: { buffer },
      })),
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.pickBindGroup);
    pass.setBindGroup(1, binding.bindGroup(pipeline.getBindGroupLayout(1), entry));
    pass.draw(this.shown.triangles.length);
  }

  destroy(): void {
    this.pick?.binding.destroy();
    this.uniformBuffer.destroy();
    this.pointBuffer?.destroy();
    this.triangleBuffer?.destroy();
    this.earlierBuffer?.destroy();
  }
}
