/*! Inigo Quilez, 2D distance functions
 * (sdBox, sdTriangle, sdStar5 in Versiera's point markers):
 * https://iquilezles.org/articles/distfunctions2d/
 *
 * SPDX-License-Identifier: MIT
 *
 * Copyright © Inigo Quilez
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to
 * the following conditions:
 *
 * The above copyright notice and this permission notice shall be included
 * in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 * OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
 * IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 * CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
 * TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

/**
 * Point renderer (tickets 0077, 0529): one instanced quad per point,
 * shaded by the signed distance to a marker shape (circle, square,
 * diamond, triangle, triangle-down, cross, plus, star), antialiased,
 * with a fill and a border centered on the outline. Sizes are in CSS
 * pixels, so a marker keeps its size under zoom.
 *
 * Coordinates follow `LineRenderer`'s precision scheme (ticket 0165):
 * points are uploaded relative to an origin near the middle of the data,
 * subtracted in f64, and the origin is folded into the data → clip matrix
 * in f64 before it is rounded to f32.
 *
 * One shader module and one pipeline for every shape, built in the
 * constructor. The shape, colors, border and opacity are uniforms, so
 * changing any of them is a buffer write. New points (a slider moved)
 * are a buffer write; more points than fit is new storage buffers and a
 * new bind group, never a new pipeline.
 *
 * Per point (ticket 0529, for 0400's per-sample display): a diameter,
 * an opacity, a fill, a border color and a border width per point may
 * replace the uniform ones (`setPerPoint`); they live in storage buffers
 * beside the positions, read under a uniform flag, so turning them on or
 * off builds nothing.
 *
 * D58 P5 (ticket 2269): the fill is the marker's body (`point-color`,
 * transparent for `"none"`), the border its own color (`point-line-color`).
 *
 * Halo (ticket 2268, D58 P5): `setHalo` gives every marker a band of a
 * color round the whole of it, outside its border. It is part of the
 * marker (owner, 2026-12-19, ticket 2651): the same quad, a little larger,
 * and one more ring in the fragment, so it costs no draw, pass or pipeline
 * of its own, and an upper marker's halo covers the markers under it, as
 * its border does. It fades with the marker's opacity. A width per point
 * may replace the uniform one (`setPerPoint`).
 *
 * ## Provenance (ticket 1230)
 *
 * The signed-distance functions in the WGSL below (`sdBox`, `sdTriangle`, the
 * equilateral triangle, and `sdStar5`, the five-pointed star) follow Inigo
 * Quilez's 2D distance functions,
 * https://iquilezles.org/articles/distfunctions2d/ and their Shadertoy
 * versions, published under the MIT license, whose notice is the `/*!`
 * block at the top of this file (ticket 1231).
 */

import { uniformLayout, writeIdentity } from './uniform-layout.js';
import type { Viewport, PlotRect } from '../viewport.js';
import { dataToClipMatrix64 } from '../viewport.js';
import { canvasCenter, originIsFar, uploadUnits, writeUploadMatrix } from '../upload-origin.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, PickMembers, pickEntry, pickWgsl } from './pick.js';
import { glowWgsl, MARK_FAINT, REST_GLOW, type Marks, type SelectionHalo } from './mark.js';
import { askRender, type Asked } from './ask-pipeline.js';

/** The marker shapes, in the order the shader numbers them. */
export const MARKERS = [
  'circle',
  'square',
  'diamond',
  'triangle',
  'triangle-down',
  'cross',
  'plus',
  'star',
] as const;
export type Marker = (typeof MARKERS)[number];

type RGBA = [number, number, number, number];

export interface PointRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** The border's color, not premultiplied. Default: the curve blue. */
  lineColor?: RGBA;
  /** Diameter in CSS pixels. Default 6. */
  pointSize?: number;
  /** Default `circle`. */
  marker?: Marker;
  /** The fill, not premultiplied; transparent for a hollow marker. Default: the curve blue. */
  fill?: RGBA;
  /** Border width in CSS pixels, centered on the outline. Default 0. */
  lineWidth?: number;
  /** Multiplies the marker's alpha, 0 to 1. Default 1. */
  opacity?: number;
  /** Antialiasing band in CSS pixels. Default 1. */
  aaWidth?: number;
}

const UNIFORMS = uniformLayout('U', {
  /** Data (relative to the origin) → clip. */
  matrix: 'mat4x4f',
  /** The inside, not premultiplied. */
  fill: 'vec4f',
  /** The border, not premultiplied. */
  stroke: 'vec4f',
  /** The canvas in device pixels. */
  viewport: 'vec2f',
  /** Half the diameter, device pixels, as are `aa` and `lineWidth`. */
  radius: 'f32',
  aa: 'f32',
  lineWidth: 'f32',
  /** An index into `MARKERS`. */
  shape: 'f32',
  opacity: 'f32',
  /** Per-point values in use (`PER_POINT_*`), and `ALL_MARKED`. */
  flags: 'f32',
  /** Device pixels, 0 for none (ticket 2268), and the selection halo's (ticket 2654). */
  haloWidth: 'f32',
  markWidth: 'f32',
  /** Not premultiplied, as is the selection halo's. */
  haloColor: 'vec4f',
  markColor: 'vec4f',
});
const AT = UNIFORMS.at;

/**
 * The storage buffers, in the order of their bindings. A per-point one has
 * room for the points only while they use it: a million of them would
 * hold 48 MB of sizes and colors that no shader reads (ticket 2848).
 */
const COLUMNS = ['data', 'sizes', 'colors', 'line-colors'] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_BYTES: Record<Column, number> = {
  data: 8,
  sizes: 16,
  colors: 16,
  'line-colors': 16,
};

const PER_POINT_SIZE = 1;
const PER_POINT_COLOR = 2;
const PER_POINT_OPACITY = 8;
const PER_POINT_LINE_COLOR = 32;
const PER_POINT_LINE_WIDTH = 64;
const PER_POINT_HALO_WIDTH = 128;
/** Every point is selected: the halo in the uniforms is the selection's (ticket 2654). */
const ALL_MARKED = 256;
/** In place of a point's halo width: it is selected, and takes the selection's halo. */
const MARKED = -2;
/** As `MARKED`, at `REST_GLOW` of the halo's alpha: the rest of a cell whose member is picked. */
const FAINT = -3;

/**
 * How far each shape reaches from the center, as a multiple of the
 * radius (half `pointSize`): the quad covers the farthest. The shapes are
 * scaled so they look about as heavy as the circle.
 */
const EXTENT = 1.3;

/**
 * The pick variant's module (ticket 2312): the markers' module with each
 * quad's instance carried to the fragment, which writes its member.
 */
const pickModule = (): string =>
  pickEntry(
    wgsl(true) + pickWgsl(1),
    'fragmentMain',
    'pickIn',
    'pickMember(pickIn.ii)',
    `${PICK_CLASS.point}u`
  );

const wgsl = (pick = false) => /* wgsl */ `
${UNIFORMS.wgsl}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> pts: array<vec2f>;
// Per point: (radius, opacity, border width, halo width); lengths in
// device pixels, a negative border width for a point not drawn, a
// negative halo width for the uniform's, ${MARKED} for the selection's.
@group(0) @binding(2) var<storage, read> sizes: array<vec4f>;
// Per point: the fill, and the border's color.
@group(0) @binding(3) var<storage, read> colors: array<vec4f>;
@group(0) @binding(4) var<storage, read> lineColors: array<vec4f>;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) corner: vec2f,
  @location(1) @interpolate(flat) radius: f32,
  @location(2) @interpolate(flat) fill: vec4f,
  @location(3) @interpolate(flat) stroke: vec4f,
  @location(4) @interpolate(flat) lineWidth: f32,
  @location(5) @interpolate(flat) halo: f32,
  // The halo's color, its alpha faded with the point.
  @location(6) @interpolate(flat) haloColor: vec4f,
  // 1 for the selection's halo, which fades outward (ticket 2694).
  @location(7) @interpolate(flat) glow: f32,${pick ? '\n  @location(8) @interpolate(flat) ii: u32,' : ''}
};

fn hasFlag(bit: u32) -> bool {
  return (u32(u.flags) & bit) != 0u;
}

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );
  let c = corners[vi];
  var radius = u.radius;
  if (hasFlag(1u)) { radius = sizes[ii].x; }
  var fill = u.fill;
  if (hasFlag(2u)) { fill = colors[ii]; }
  var stroke = u.stroke;
  if (hasFlag(32u)) { stroke = lineColors[ii]; }
  var lineWidth = u.lineWidth;
  if (hasFlag(64u)) { lineWidth = sizes[ii].z; }
  // A point's own opacity scales its fill and border (u.opacity is then 1).
  var opacity = 1.0;
  if (hasFlag(8u)) {
    opacity = sizes[ii].y;
    fill.a *= opacity;
    stroke.a *= opacity;
  }
  // The halo's width and the point's opacity (ticket 2268).
  var halo = u.haloWidth;
  var haloColor = u.haloColor;
  var glow = 1.0;
  if (!hasFlag(${ALL_MARKED}u)) {
    if (hasFlag(128u) && (sizes[ii].w == ${MARKED}.0 || sizes[ii].w == ${FAINT}.0)) {
      halo = u.markWidth;
      haloColor = u.markColor;
      if (sizes[ii].w == ${FAINT}.0) { haloColor.a *= ${REST_GLOW}; }
    } else {
      glow = 0.0;
      if (hasFlag(128u) && sizes[ii].w >= 0.0) { halo = sizes[ii].w; }
      haloColor.a *= opacity * u.opacity;
    }
  }
  let p = u.matrix * vec4f(pts[ii], 0.0, 1.0);
  let half =
    radius * ${EXTENT.toFixed(2)} + 0.5 * max(lineWidth, 0.0) + halo + u.aa;
  var o: VOut;
  o.pos = vec4f(p.xy + c * half * 2.0 / u.viewport * p.w, p.z, p.w);
  // An undefined border width leaves the point out: a quad outside clip space.
  if (lineWidth < 0.0) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); }
  o.corner = c * half;
  o.radius = radius;
  o.fill = fill;
  o.stroke = stroke;
  o.lineWidth = max(lineWidth, 0.0);
  o.halo = halo;
  o.haloColor = haloColor;
  o.glow = glow;${pick ? '\n  o.ii = ii;' : ''}
  return o;
}

fn sdBox(p: vec2f, b: vec2f) -> f32 {
  let d = abs(p) - b;
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}

// An equilateral triangle, centroid at the origin, pointing up; r is half its side.
fn sdTriangle(q: vec2f, r: f32) -> f32 {
  let k = sqrt(3.0);
  var p = vec2f(abs(q.x) - r, q.y + r / k);
  if (p.x + k * p.y > 0.0) {
    p = vec2f(p.x - k * p.y, -k * p.x - p.y) / 2.0;
  }
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}

fn sdPlus(p: vec2f, arm: f32, thick: f32) -> f32 {
  return min(sdBox(p, vec2f(arm, thick)), sdBox(p, vec2f(thick, arm)));
}

// A five-pointed star pointing up: outer radius r, inner radius rf * r (roughly).
fn sdStar5(q: vec2f, r: f32, rf: f32) -> f32 {
  let k1 = vec2f(0.809016994375, -0.587785252292);
  let k2 = vec2f(-k1.x, k1.y);
  var p = vec2f(abs(q.x), q.y);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  let ba = rf * vec2f(-k1.y, k1.x) - vec2f(0.0, 1.0);
  let h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

// Signed distance in device pixels to the marker of radius r; negative inside.
fn markerDistance(shape: u32, p: vec2f, r: f32) -> f32 {
  let s = 0.70710678;
  switch shape {
    case 1u: { return sdBox(p, vec2f(0.85 * r)); }
    case 2u: { return sdBox(vec2f(p.x + p.y, p.y - p.x) * s, vec2f(1.15 * r * s)); }
    case 3u: { return sdTriangle(p + vec2f(0.0, 0.1 * r), 1.05 * r); }
    case 4u: { return sdTriangle(vec2f(p.x, 0.1 * r - p.y), 1.05 * r); }
    case 5u: { return sdPlus(vec2f(p.x + p.y, p.y - p.x) * s, 1.1 * r, 0.28 * r); }
    case 6u: { return sdPlus(p, 1.1 * r, 0.28 * r); }
    case 7u: { return sdStar5(p - vec2f(0.0, 0.08 * r), 1.3 * r, 0.45); }
    default: { return length(p) - r; }
  }
}

@fragment
fn fragmentMain(i: VOut) -> @location(0) vec4f {
  let d = markerDistance(u32(u.shape), i.corner, i.radius);
  let aa = max(u.aa, 1e-3);
  let hw = 0.5 * i.lineWidth;
  // Coverage of the whole marker (fill and border) and of the fill alone.
  let outer = clamp(0.5 - (d - hw) / aa, 0.0, 1.0);
  let inner = clamp(0.5 - (d + hw) / aa, 0.0, 1.0);
  let fill = i.fill.rgb * i.fill.a * inner;
  let border = i.stroke.rgb * i.stroke.a * (outer - inner);
  // Premultiplied.
  var out = vec4f(fill + border, i.fill.a * inner + i.stroke.a * (outer - inner)) * u.opacity;
  if (${pick ? 'false' : 'i.halo > 0.0'}) {
    // The halo, round the whole marker and under it. A pick of it is no pick of the marker.
    let cover = clamp(0.5 - (d - hw - i.halo) / aa, 0.0, 1.0);
    let glow = ${glowWgsl('1.0 - (d - hw) / i.halo')};
    let a = cover * i.haloColor.a * select(1.0, glow, i.glow > 0.0);
    out += vec4f(i.haloColor.rgb, 1.0) * a * (1.0 - out.a);
  }
  if (out.a <= 0.0) {
    discard;
  }
  return out;
}
`;

export class PointRenderer {
  private device: GPUDevice;
  private pipeline: Asked<GPURenderPipeline>;
  private readonly format: GPUTextureFormat;
  private uniformBuffer: GPUBuffer;
  private uniforms = new Float32Array(UNIFORMS.floats);
  private readonly buffers = new Map<Column, { buffer: GPUBuffer; capacity: number }>();
  private count = 0;
  /** Of the buffers as they are; null until the next draw makes it. */
  private bindGroup: GPUBindGroup | null = null;
  private baseMatrix: Float64Array = new Float64Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]);
  private origin: [number, number] = [0, 0];
  /** The units the points are uploaded in, per axis (`uploadUnit`, ticket 2580). */
  private unit: [number, number] = [1, 1];
  /** The points, data units: the arrays `setData` was given. */
  private xs: ArrayLike<number> = [];
  private ys: ArrayLike<number> = [];
  private dpr: number;
  private sizeCss: number;
  private lineWidthCss: number;
  private aaCss: number;
  private perPointSizesCss: Float32Array | null = null;
  private perPointColors: Float32Array | null = null;
  private perPointOpacities: Float32Array | null = null;
  private perPointLineColors: Float32Array | null = null;
  private perPointLineWidthsCss: Float32Array | null = null;
  private perPointHaloWidthsCss: Float32Array | null = null;
  /** The halo's width, CSS px (ticket 2268); 0 for none. */
  private haloCss = 0;
  private haloRgba: SelectionHalo['color'] = [0, 0, 0, 0];
  /** `setMark`'s halo and the points it is round. */
  private mark: SelectionHalo | null = null;
  private marks: Marks = null;
  /** The opacity of every point, unless each has its own. */
  private opacity = 1;
  /** The pick variant (ticket 2312), built at the first pick drawn, and its bind group. */
  private pickPipeline: GPURenderPipeline | null = null;
  private pickBindGroup: GPUBindGroup | null = null;
  private pick: PickBinding | null = null;
  /** Each uploaded point's member (`setMembers`); null when the points are the members. */
  private members: ArrayLike<number> | null = null;

  constructor(options: PointRendererOptions) {
    this.device = options.device;
    this.dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    this.sizeCss = options.pointSize ?? 6;
    this.lineWidthCss = Math.max(0, options.lineWidth ?? 0);
    this.aaCss = Math.max(0, options.aaWidth ?? 1);
    this.format = options.format;
    this.pipeline = this.createPipeline();
    this.uniformBuffer = this.device.createBuffer({
      label: 'points-uniforms',
      size: UNIFORMS.floats * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const u = this.uniforms;
    writeIdentity(u, AT.matrix);
    u.set(options.lineColor ?? [0.122, 0.467, 0.706, 1], AT.stroke);
    u.set(options.fill ?? [0.122, 0.467, 0.706, 1], AT.fill);
    this.opacity = clamp01(options.opacity ?? 1);
    u[AT.opacity] = this.opacity;
    u[AT.shape] = shapeIndex(options.marker);
    this.writeSize();
  }

  private createPipeline(): Asked<GPURenderPipeline> {
    const module = this.device.createShaderModule({ label: 'points', code: wgsl() });
    return askRender(this.device, {
      label: 'points-pipeline',
      layout: 'auto',
      vertex: { module, entryPoint: 'vertexMain' },
      fragment: {
        module,
        entryPoint: 'fragmentMain',
        targets: [
          {
            format: this.format,
            // The fragment writes premultiplied color (fill, border and
            // halo composed).
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    });
  }

  /**
   * The halo (ticket 2268): `widthCss` CSS pixels round each marker,
   * outside its border, 0 for none, in `color` (not premultiplied; its
   * alpha is the halo's strength). Uniform writes.
   */
  setHalo(widthCss: number, color: readonly [number, number, number, number]): void {
    this.haloCss = Number.isFinite(widthCss) && widthCss > 0 ? widthCss : 0;
    this.haloRgba = [color[0], color[1], color[2], color[3]];
    this.writeSize();
  }

  /**
   * The halo of what is selected (ticket 2654): in place of the points' own
   * and not faded with it, round the points `marks` says.
   */
  setMark(halo: SelectionHalo | null, marks: Marks): void {
    const next = halo ? marks : null;
    const same =
      halo === this.mark &&
      (next === this.marks ||
        (next instanceof Uint8Array &&
          this.marks instanceof Uint8Array &&
          next.length === this.marks.length &&
          next.every((v, i) => v === (this.marks as Uint8Array)[i])));
    if (same) return;
    this.mark = halo;
    this.marks = next;
    this.writeSize();
    this.writePerPoint();
  }

  /**
   * The member of the collection each point of `setData` is (ticket
   * 2312), by index; null when point `i` is member `i`. Read only by a pick.
   */
  setMembers(members: ArrayLike<number> | null): void {
    this.members = members;
    this.pick?.setMembers(
      members ? PickMembers.table : PickMembers.identity,
      members ? new Uint32Array(members) : null
    );
  }

  /**
   * Draw the markers into the pick target (D59 P1, ticket 2312), as
   * `entry`: their own coverage, each its member. The pipeline is built at
   * the first call.
   */
  drawPick(
    pass: GPURenderPassEncoder,
    canvasPxWidth: number,
    canvasPxHeight: number,
    entry: number
  ): void {
    if (this.count === 0) return;
    if (this.sizeCss <= 0 && this.perPointSizesCss === null) return;
    this.writeViewport(canvasPxWidth, canvasPxHeight);
    if (!this.pickPipeline) {
      const module = this.device.createShaderModule({ label: 'points-pick', code: pickModule() });
      this.pickPipeline = this.device.createRenderPipeline({
        label: 'points-pick-pipeline',
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-list' },
      });
    }
    if (!this.pick) {
      this.pick = new PickBinding(this.device);
      this.setMembers(this.members);
    }
    this.pickBindGroup ??= this.device.createBindGroup({
      layout: this.pickPipeline.getBindGroupLayout(0),
      entries: this.bindings(),
    });
    pass.setPipeline(this.pickPipeline);
    pass.setBindGroup(0, this.pickBindGroup);
    pass.setBindGroup(1, this.pick.bindGroup(this.pickPipeline.getBindGroupLayout(1), entry));
    pass.draw(6, this.count);
  }

  /**
   * Replace the points. Non-finite ones are the caller's to leave out. The
   * arrays are kept, not copied: a view far from the origin uploads them again.
   */
  setData(xs: ArrayLike<number>, ys: ArrayLike<number>): void {
    const n = Math.min(xs.length, ys.length);
    const before = this.count;
    this.xs = xs;
    this.ys = ys;
    this.count = n;
    this.reserve('data', n);
    this.place(n > 0 ? [xs[n >> 1], ys[n >> 1]] : [0, 0]);
    // Whether the per-point arrays match the points depends on the count alone.
    if (n !== before) this.writePerPoint();
    this.writeMatrix();
  }

  /** Upload the points relative to `origin`. */
  private place(origin: [number, number]): void {
    const { xs, ys, count } = this;
    const [ox, oy] = origin;
    const [ux, uy] = this.unit;
    const packed = new Float32Array(Math.max(2, 2 * count));
    for (let i = 0; i < count; i++) {
      packed[2 * i] = (xs[i] - ox) / ux;
      packed[2 * i + 1] = (ys[i] - oy) / uy;
    }
    this.device.queue.writeBuffer(this.reserve('data', count), 0, packed);
    this.origin = origin;
  }

  /**
   * Per-point diameters (CSS pixels) and fills (`[r, g, b, a, …]`, not
   * premultiplied), in the order of `setData`'s points; null for none, so
   * `pointSize` or the fill applies. A diameter that is not a finite
   * number of at least 0 hides its point. `opacities`, one per point, from
   * 0 to 1, replace `opacity` for their points (ticket 2161). The border's
   * colors and widths (CSS pixels) per point replace `setLineColor` and
   * `setLineWidth` (ticket 2269); a width that is not a finite number of
   * at least 0 leaves its point out. The halo's widths (CSS pixels,
   * ticket 2268) replace `setHalo`'s; one that is not a finite number of
   * at least 0 takes it. Buffer writes only.
   */
  setPerPoint(
    sizes: ArrayLike<number> | null,
    colors: ArrayLike<number> | null,
    opacities: ArrayLike<number> | null = null,
    lineColors: ArrayLike<number> | null = null,
    lineWidths: ArrayLike<number> | null = null,
    haloWidths: ArrayLike<number> | null = null
  ): void {
    this.perPointHaloWidthsCss = haloWidths ? new Float32Array(haloWidths) : null;
    this.perPointSizesCss = sizes ? new Float32Array(sizes) : null;
    this.perPointColors = colors ? new Float32Array(colors) : null;
    this.perPointOpacities = opacities ? new Float32Array(opacities) : null;
    this.perPointLineColors = lineColors ? new Float32Array(lineColors) : null;
    this.perPointLineWidthsCss = lineWidths ? new Float32Array(lineWidths) : null;
    this.writePerPoint();
  }

  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    this.baseMatrix = dataToClipMatrix64(viewport, rect, cssWidth, cssHeight);
    this.writeMatrix();
  }

  /** Device pixels per CSS pixel; sizes follow it. */
  setPixelRatio(dpr: number): void {
    if (!(dpr > 0) || dpr === this.dpr) return;
    this.dpr = dpr;
    this.writeSize();
    this.writePerPoint();
  }

  /** Diameter in CSS pixels. */
  setPointSize(cssPx: number): void {
    this.sizeCss = Math.max(0, cssPx);
    this.writeSize();
  }

  /** The border's color, not premultiplied. */
  setLineColor(r: number, g: number, b: number, a = 1): void {
    this.uniforms.set([r, g, b, a], AT.stroke);
    this.flush();
  }

  /** The fill, not premultiplied; `[0, 0, 0, 0]` for a hollow marker. */
  setFill(r: number, g: number, b: number, a = 1): void {
    this.uniforms.set([r, g, b, a], AT.fill);
    this.flush();
  }

  setMarker(marker: Marker): void {
    this.uniforms[AT.shape] = shapeIndex(marker);
    this.flush();
  }

  /** Border width in CSS pixels; 0 for none. */
  setLineWidth(cssPx: number): void {
    this.lineWidthCss = Math.max(0, cssPx);
    this.writeSize();
  }

  setOpacity(opacity: number): void {
    this.opacity = clamp01(opacity);
    if ((this.uniforms[AT.flags] & PER_POINT_OPACITY) === 0)
      this.uniforms[AT.opacity] = this.opacity;
    this.flush();
  }

  /** Points currently uploaded. */
  get length(): number {
    return this.count;
  }

  /** The uniforms as last written, for tests: the shape, colors and sizes in effect. */
  get state(): {
    marker: Marker;
    fill: number[];
    lineColor: number[];
    radiusPx: number;
    lineWidthPx: number;
    opacity: number;
    perPointSize: boolean;
    perPointColor: boolean;
    perPointLineColor: boolean;
    perPointLineWidth: boolean;
    perPointHaloWidth: boolean;
    haloWidthPx: number;
    haloColor: number[];
  } {
    const u = this.uniforms;
    const flags = u[AT.flags];
    return {
      marker: MARKERS[u[AT.shape]],
      fill: [...u.subarray(AT.fill, AT.fill + 4)],
      lineColor: [...u.subarray(AT.stroke, AT.stroke + 4)],
      radiusPx: u[AT.radius],
      lineWidthPx: u[AT.lineWidth],
      opacity: u[AT.opacity],
      perPointSize: (flags & PER_POINT_SIZE) !== 0,
      perPointColor: (flags & PER_POINT_COLOR) !== 0,
      perPointLineColor: (flags & PER_POINT_LINE_COLOR) !== 0,
      perPointLineWidth: (flags & PER_POINT_LINE_WIDTH) !== 0,
      perPointHaloWidth: (flags & PER_POINT_HALO_WIDTH) !== 0,
      haloWidthPx: u[AT.haloWidth],
      haloColor: [...u.subarray(AT.haloColor, AT.haloColor + 4)],
    };
  }

  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (this.count === 0) return;
    if (this.sizeCss <= 0 && this.perPointSizesCss === null) return;
    this.writeViewport(canvasPxWidth, canvasPxHeight);
    this.bindGroup ??= this.device.createBindGroup({
      layout: this.pipeline.value.getBindGroupLayout(0),
      entries: this.bindings(),
    });
    pass.setPipeline(this.pipeline.value);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(6, this.count);
  }

  private writeViewport(canvasPxWidth: number, canvasPxHeight: number): void {
    const u = this.uniforms;
    if (u[AT.viewport] !== canvasPxWidth || u[AT.viewport + 1] !== canvasPxHeight) {
      u[AT.viewport] = canvasPxWidth;
      u[AT.viewport + 1] = canvasPxHeight;
      this.flush();
    }
  }

  /** The uniforms and the storage buffers, by binding: what both pipelines read. */
  private bindings(): GPUBindGroupEntry[] {
    return [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      ...COLUMNS.map((column, k) => ({
        binding: k + 1,
        // One the points do not use still has to be bound: room for one point.
        resource: { buffer: this.buffers.get(column)?.buffer ?? this.reserve(column, 1) },
      })),
    ];
  }

  destroy(): void {
    this.uniformBuffer.destroy();
    for (const { buffer } of this.buffers.values()) buffer.destroy();
    this.pick?.destroy();
  }

  /** The buffer of `column`, with room for `n` points. A new one is bound at the next draw. */
  private reserve(column: Column, n: number): GPUBuffer {
    const held = this.buffers.get(column);
    const room = held?.capacity ?? 0;
    // Far fewer points than before give the memory back, as a line's do.
    if (held && n <= room && 8 * Math.max(1, n) >= room) return held.buffer;
    held?.buffer.destroy();
    // Twice as many as before (ticket 2610), so a count that grows every frame seldom lands here.
    const bytes = COLUMN_BYTES[column];
    const most = Math.floor((this.device.limits?.maxStorageBufferBindingSize ?? Infinity) / bytes);
    const capacity = Math.max(1, n, n > room ? Math.min(2 * room, most) : 0);
    const buffer = this.device.createBuffer({
      label: `points-${column}`,
      size: capacity * bytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.buffers.set(column, { buffer, capacity });
    this.bindGroup = null;
    this.pickBindGroup = null;
    return buffer;
  }

  /** Upload the per-point arrays that match the points, and set the flags. */
  private writePerPoint(): void {
    const n = this.count;
    const sizes = this.perPointSizesCss;
    const colors = this.perPointColors;
    const opacities = this.perPointOpacities;
    const lineColors = this.perPointLineColors;
    const lineWidths = this.perPointLineWidthsCss;
    const haloWidths = this.perPointHaloWidthsCss;
    const useSizes = sizes !== null && sizes.length >= n && n > 0;
    const useColors = colors !== null && colors.length >= 4 * n && n > 0;
    const useOpacities = opacities !== null && opacities.length >= n && n > 0;
    const useLineColors = lineColors !== null && lineColors.length >= 4 * n && n > 0;
    const useLineWidths = lineWidths !== null && lineWidths.length >= n && n > 0;
    const ownHalos = haloWidths !== null && haloWidths.length >= n;
    const marks = this.marks instanceof Uint8Array && this.marks.length >= n ? this.marks : null;
    const useHaloWidths = n > 0 && (ownHalos || marks !== null);
    if (useSizes || useOpacities || useLineWidths || useHaloWidths) {
      // (radius, opacity, border width, halo width) per point, one vec4f each.
      const quads = new Float32Array(4 * n);
      for (let i = 0; i < n; i++) {
        const s = useSizes ? sizes[i] : 0;
        quads[4 * i] = Number.isFinite(s) && s >= 0 ? (s / 2) * this.dpr : 0;
        quads[4 * i + 1] = useOpacities ? clamp01(opacities[i]) : 1;
        const w = useLineWidths ? lineWidths[i] : 0;
        quads[4 * i + 2] = Number.isFinite(w) && w >= 0 ? w * this.dpr : -1;
        const h = ownHalos ? haloWidths[i] : -1;
        quads[4 * i + 3] =
          marks?.[i] === MARK_FAINT
            ? FAINT
            : marks?.[i]
              ? MARKED
              : Number.isFinite(h) && h >= 0
                ? h * this.dpr
                : -1;
      }
      this.device.queue.writeBuffer(this.reserve('sizes', n), 0, quads);
    }
    if (useColors) {
      this.device.queue.writeBuffer(this.reserve('colors', n), 0, colors.subarray(0, 4 * n));
    }
    if (useLineColors) {
      this.device.queue.writeBuffer(
        this.reserve('line-colors', n),
        0,
        lineColors.subarray(0, 4 * n)
      );
    }
    const u = this.uniforms;
    u[AT.flags] =
      (useSizes ? PER_POINT_SIZE : 0) |
      (useColors ? PER_POINT_COLOR : 0) |
      (useOpacities ? PER_POINT_OPACITY : 0) |
      (useLineColors ? PER_POINT_LINE_COLOR : 0) |
      (useLineWidths ? PER_POINT_LINE_WIDTH : 0) |
      (useHaloWidths ? PER_POINT_HALO_WIDTH : 0) |
      (this.marks === 'all' ? ALL_MARKED : 0);
    // A point's own opacity replaces the uniform one.
    u[AT.opacity] = useOpacities ? 1 : this.opacity;
    this.flush();
  }

  private writeSize(): void {
    this.uniforms[AT.radius] = (this.sizeCss / 2) * this.dpr;
    this.uniforms[AT.lineWidth] = this.lineWidthCss * this.dpr;
    const all = this.marks === 'all' ? this.mark : null;
    this.uniforms[AT.haloWidth] = (all?.width ?? this.haloCss) * this.dpr;
    this.uniforms.set(all?.color ?? this.haloRgba, AT.haloColor);
    this.uniforms[AT.markWidth] = (this.mark?.width ?? 0) * this.dpr;
    this.uniforms.set(this.mark?.color ?? [0, 0, 0, 0], AT.markColor);
    this.uniforms[AT.aa] = this.aaCss * this.dpr;
    this.flush();
  }

  /**
   * `baseMatrix · translate(origin) · scale(unit)`, summed in f64, rounded once. An
   * origin far outside the canvas moves to its center first (ticket
   * 2581): offsets from a far point are too coarse in `f32` here.
   */
  private writeMatrix(): void {
    const m = this.baseMatrix;
    const unit = uploadUnits(m);
    const rescaled = unit[0] !== this.unit[0] || unit[1] !== this.unit[1];
    this.unit = unit;
    if (this.count > 0 && originIsFar(m, this.origin)) this.place(canvasCenter(m));
    else if (this.count > 0 && rescaled) this.place(this.origin);
    writeUploadMatrix(m, this.origin, unit, this.uniforms);
    this.flush();
  }

  private flush(): void {
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniforms);
  }
}

function shapeIndex(marker: Marker | undefined): number {
  const i = MARKERS.indexOf(marker ?? 'circle');
  return i < 0 ? 0 : i;
}

function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1;
}
