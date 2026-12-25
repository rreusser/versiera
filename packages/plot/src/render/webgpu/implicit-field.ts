/**
 * An implicit curve drawn per pixel: the zero set of a real field
 * `versiera_field(p)`, as a line of a given width.
 *
 * For a curve too dense for lines (`ImplicitCurveLayer`): the CPU
 * contour's cost is its vertices', and a curve that fills the view has
 * one in most cells; this costs the same whatever the curve.
 *
 * A point is on the stroke when the field changes sign within the
 * stroke's radius of it. Each pixel looks along eight rays from its
 * center, at half the radius and at the radius, for the first change of
 * sign, and places the crossing by the linear model and one secant step.
 * Crossings on neighboring rays are joined, and the pixel's distance to
 * the curve is its distance to the nearest such segment. That is the
 * contour's own rule, a curve is drawn where the sides cross, at the
 * scale of a pixel:
 *   - a pole (`tan`) changes sign too, but there the field grows between
 *     the two samples, where at a zero it shrinks;
 *   - a zero touched without crossing (`1 - cos(x - y) = 0`) has no
 *     change of sign. Along a line through the pixel with no crossing,
 *     the parabola through the center and the two half-radius samples
 *     places a minimum of `|v|` that reaches 0 (ticket 2276, D58 P10.6),
 *     a crossing at the vertex, once the field there is near 0 (a pole
 *     can fit the parabola too): at a double zero the parabola is the
 *     field, so the place is exact. That is a field's listed level's
 *     rule, distance to the level, at one more evaluation where it
 *     applies.
 * Where the curve is dense a pixel lies between two branches, each
 * within the radius. Two strokes cover more of it than the nearer one
 * alone, as two lines blend, so the crossings on the far side from the
 * nearest are a second stroke.
 * Nine evaluations for a pixel far from the curve (the center and the
 * near samples, which show the far ones cannot cross); up to seventeen,
 * and one or two more for each ray that crosses, near it.
 *
 * Two simpler estimates were tried and left. `|v| / |∇v|` from
 * differences a pixel long (a scalar field's level line) breaks a dense
 * curve into dots: across a pixel its field is far from linear. Newton's
 * steps along the gradient place the nearest zero well, but midway
 * between two branches the gradient is 0 and they find neither.
 *
 * The line's edge is the line renderer's (`data-lines.ts`): the stroke is
 * `width + 1` CSS px wide and its alpha falls to 0 over the outer one.
 */

import type { Viewport, PlotRect } from '../viewport.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickEntry, pickWgsl } from './pick.js';
import { askRender, Late } from './ask-pipeline.js';
import { compileChecked, type CheckedPipeline, type CompileStatus } from './shader-check.js';

export interface ImplicitFieldOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** Declares `fn versiera_field(p: vec2<f32>) -> f32`, and its uniforms `U` in group 1. */
  module: string;
  /** The size of `U`, 0 when the module has none. */
  uniformBytes: number;
  label: string;
}

/** `implicit_ok`: a value at or past 3e38 is the not-drawn marker (`NOT_DRAWN_WGSL`), or not finite. */
const SHADER = /* wgsl */ `
struct ImplicitView {
  // xmin, xmax, ymin, ymax.
  ranges: vec4f,
  // The plot rectangle in device pixels: x, y, width, height.
  rect: vec4f,
  color: vec4f,
  // The stroke's radius and its falloff, device pixels; opacity.
  radius: f32,
  aa: f32,
  opacity: f32,
  pad: f32,
};
@group(0) @binding(0) var<uniform> V: ImplicitView;

@vertex
fn implicit_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 2.0 - 1.0, f32(i >> 1u) * 2.0 - 1.0, 0.0, 1.0);
}

fn implicit_ok(v: f32) -> bool {
  return abs(v) < 3.0e38;
}

const IMPLICIT_NONE: f32 = 1.0e30;
// A touching zero (ticket 2276): a minimum of |v| no higher than this
// share of the parabola's rise over half the radius is on the zero.
const IMPLICIT_TOUCH: f32 = 0.05;
// A ray is sampled at the radius only where the field could reach 0 by
// then: where its change over the first half, this many times over,
// would. 2 is a linear field's change over the whole ray and 4 a
// parabola's from its vertex (a pixel midway between two branches).
const IMPLICIT_REACH: f32 = 4.5;
// Eight unit directions, 45° apart.
const IMPLICIT_RAYS = array<vec2f, 8>(
  vec2f(1.0, 0.0), vec2f(0.70710678, 0.70710678), vec2f(0.0, 1.0), vec2f(-0.70710678, 0.70710678),
  vec2f(-1.0, 0.0), vec2f(-0.70710678, -0.70710678), vec2f(0.0, -1.0), vec2f(0.70710678, -0.70710678),
);

// Where, between ta and tb pixels along the ray e from p, the field
// crosses 0, given its values there of opposite sign; IMPLICIT_NONE when
// the change of sign is a pole's.
fn implicit_crossing(p: vec2f, e: vec2f, ta: f32, va: f32, tb: f32, vb: f32) -> f32 {
  let ma = abs(va);
  let mb = abs(vb);
  // An end on the zero.
  if (ma <= 1.0e-6 * mb) { return ta; }
  if (mb <= 1.0e-6 * ma) { return tb; }
  // False position, twice. Toward a zero the field shrinks and toward a
  // pole it grows: the second point's is under both ends' at a zero. (The
  // first's need not be: near a maximum beside the zero it is between
  // them.)
  var lo = vec2f(ta, va);
  var hi = vec2f(tb, vb);
  var t = ta;
  var m = ma;
  for (var k = 0; k < 2; k++) {
    let wl = abs(lo.y);
    let wh = abs(hi.y);
    t = lo.x + (hi.x - lo.x) * wl / (wl + wh);
    let w = versiera_field(p + e * t);
    if (!implicit_ok(w)) { return IMPLICIT_NONE; }
    m = abs(w);
    if (w * lo.y < 0.0) { hi = vec2f(t, w); } else { lo = vec2f(t, w); }
    if (m < min(ma, mb)) { break; }
  }
  if (!(m < min(ma, mb))) { return IMPLICIT_NONE; }
  let wl = abs(lo.y);
  let wh = abs(hi.y);
  if (wl + wh == 0.0) { return t; }
  return lo.x + (hi.x - lo.x) * wl / (wl + wh);
}

// The distance from the origin to the segment a b.
fn implicit_segment(a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  let h = clamp(-dot(a, ab) / max(dot(ab, ab), 1.0e-20), 0.0, 1.0);
  return length(a + ab * h);
}

@fragment
fn implicit_fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  // Data units per device pixel; y runs down the screen.
  let s = vec2f(
    (V.ranges.y - V.ranges.x) / V.rect.z,
    -(V.ranges.w - V.ranges.z) / V.rect.w,
  );
  let p = vec2f(V.ranges.x, V.ranges.w) + (at.xy - V.rect.xy) * s;
  let v = versiera_field(p);
  if (!implicit_ok(v)) { discard; }
  let half = 0.5 * V.radius;
  // The first crossing along each ray, in pixels from the center.
  var cross: array<f32, 8>;
  // Each ray's sample at half the radius, for the touching zeros below.
  var at_half: array<f32, 8>;
  var any = false;
  // A change of sign that is a pole's, or a value that is not drawn,
  // within the radius: no touching zero is looked for beside it.
  var pole = false;
  for (var k = 0; k < 8; k++) {
    // The ray in data units per pixel along it.
    let e = IMPLICIT_RAYS[k] * s;
    var t = IMPLICIT_NONE;
    let a = versiera_field(p + e * half);
    at_half[k] = a;
    if (implicit_ok(a)) {
      if (a * v <= 0.0) {
        t = implicit_crossing(p, e, 0.0, v, half, a);
        pole = pole || t >= IMPLICIT_NONE;
      } else if (v * (v + IMPLICIT_REACH * (a - v)) <= 0.0) {
        let b = versiera_field(p + e * V.radius);
        if (implicit_ok(b) && b * a <= 0.0) {
          t = implicit_crossing(p, e, half, a, V.radius, b);
          pole = pole || t >= IMPLICIT_NONE;
        }
      }
    } else {
      pole = true;
    }
    cross[k] = t;
    any = any || t < IMPLICIT_NONE;
  }
  // A zero touched without a change of sign (ticket 2276): along each
  // line through the center with no crossing, the parabola through the
  // two half-radius samples and the center. Where |v| has a minimum on
  // the ray's side that the parabola puts at 0 (within IMPLICIT_TOUCH of
  // its rise over half the radius), the zero is there. At a double zero
  // (\`1 - cos(x - y)\`) the parabola is the field, so the place is exact.
  for (var k = 0; k < 8 && !pole; k++) {
    let ap = at_half[k];
    let am = at_half[(k + 4) % 8];
    if (cross[k] < IMPLICIT_NONE || !implicit_ok(ap) || !implicit_ok(am)) { continue; }
    let sg = sign(v);
    let wp = sg * ap;
    let wm = sg * am;
    let w0 = abs(v);
    if (!(wp > 0.0 && wm > 0.0)) { continue; }
    // w(t) = A t² + B t + w0 over the ray, t in pixels.
    let curv = (wp + wm - 2.0 * w0) / (2.0 * half * half);
    let slope = (wp - wm) / (2.0 * half);
    if (!(curv > 0.0)) { continue; }
    let tv = -slope / (2.0 * curv);
    let wv = w0 - slope * slope / (4.0 * curv);
    // Near 0 on the parabola's own scale, its rise over half the radius:
    // samples that blow up (a pole) do not widen it.
    let tol = IMPLICIT_TOUCH * curv * half * half;
    if (tv > 0.0 && tv <= V.radius && wv <= tol) {
      // The parabola fits any three samples; the field at its vertex says
      // whether it is a zero (near a pole, \`tan(x y) = 1\`, it is not).
      let at = versiera_field(p + IMPLICIT_RAYS[k] * s * tv);
      // And well under the center's: where the samples are noise (f32
      // beside a pole), the vertex is not lower than the pixel.
      if (implicit_ok(at) && abs(at) <= min(tol, 0.5 * w0)) {
        cross[k] = tv;
        any = true;
      }
    }
  }
  if (!any) { discard; }
  // Each ray's distance to the curve: its crossing, or the segment to a
  // neighbor's. Two neighbors' crossings on one straight curve are no
  // nearer than cos 45° of the nearer crossing.
  var dist: array<f32, 8>;
  var near = 0;
  for (var k = 0; k < 8; k++) {
    var d = cross[k];
    if (d < IMPLICIT_NONE) {
      let j = (k + 1) % 8;
      let i = (k + 7) % 8;
      let here = IMPLICIT_RAYS[k] * d;
      if (cross[j] < IMPLICIT_NONE) {
        let joined = implicit_segment(here, IMPLICIT_RAYS[j] * cross[j]);
        d = min(d, max(joined, 0.70710678 * min(cross[k], cross[j])));
      }
      if (cross[i] < IMPLICIT_NONE) {
        let joined = implicit_segment(here, IMPLICIT_RAYS[i] * cross[i]);
        d = min(d, max(joined, 0.70710678 * min(cross[k], cross[i])));
      }
    }
    dist[k] = d;
    if (d < dist[near]) { near = k; }
  }
  // The far side's: the three rays that point away from the nearest.
  let far = min(dist[(near + 3) % 8], min(dist[(near + 4) % 8], dist[(near + 5) % 8]));
  let a1 = clamp((V.radius - dist[near]) / V.aa, 0.0, 1.0);
  let a2 = clamp((V.radius - far) / V.aa, 0.0, 1.0);
  let alpha = 1.0 - (1.0 - a1) * (1.0 - a2);
  if (!(alpha > 0.0)) { discard; }
  return vec4f(V.color.rgb, V.color.a * V.opacity * alpha);
}
`;

const RANGES = 0;
const RECT = 4;
const COLOR = 8;
const RADIUS = 12;
const AA = 13;
const OPACITY = 14;
const VIEW_FLOATS = 16;

export class ImplicitFieldRenderer {
  private readonly device: GPUDevice;
  private readonly checked: CheckedPipeline;
  /** Settles once the device has compiled the module; nothing is drawn before. */
  readonly status: Promise<CompileStatus>;
  private readonly viewBuffer: GPUBuffer;
  private readonly viewData = new Float32Array(VIEW_FLOATS);
  private readonly viewGroup: Late<GPUBindGroup>;
  private readonly userBuffer: GPUBuffer | null = null;
  private readonly userGroup: Late<GPUBindGroup> | null = null;
  private dpr: number;
  private widthCss = 2;
  /** The module's source, for the pick variant (ticket 2312). */
  private readonly source: string;
  private pickPipeline: GPURenderPipeline | null = null;
  private pickGroups: GPUBindGroup[] | null = null;
  private pick: PickBinding | null = null;

  constructor(options: ImplicitFieldOptions) {
    const device = (this.device = options.device);
    this.dpr = window.devicePixelRatio || 1;
    this.checked = compileChecked(device, {
      label: `implicit-field:${options.label}`,
      code: (this.source = `${options.module}\n${SHADER}`),
      region: [0, options.module.length],
      createPipeline: module =>
        askRender(
          device,
          {
            label: `implicit-field-pipeline:${options.label}`,
            layout: 'auto',
            vertex: { module, entryPoint: 'implicit_vs' },
            fragment: {
              module,
              entryPoint: 'implicit_fs',
              targets: [
                {
                  format: options.format,
                  // The line renderer's: color not premultiplied.
                  blend: {
                    color: {
                      srcFactor: 'src-alpha',
                      dstFactor: 'one-minus-src-alpha',
                      operation: 'add',
                    },
                    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                  },
                },
              ],
            },
            primitive: { topology: 'triangle-strip' },
          },
          true
        ),
    });
    this.status = this.checked.status;
    this.viewData[OPACITY] = 1;
    this.viewBuffer = device.createBuffer({
      label: `implicit-field-view:${options.label}`,
      size: VIEW_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.viewGroup = this.groupOf(0, this.viewBuffer);
    if (options.uniformBytes > 0) {
      this.userBuffer = device.createBuffer({
        label: `implicit-field-uniforms:${options.label}`,
        size: options.uniformBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.userGroup = this.groupOf(1, this.userBuffer);
    }
    this.setLineWidth(this.widthCss);
  }

  /** Bind group `index`, whose one binding is `buffer`. */
  private groupOf(index: number, buffer: GPUBuffer): Late<GPUBindGroup> {
    return new Late(() =>
      this.device.createBindGroup({
        layout: this.checked.ready!.getBindGroupLayout(index),
        entries: [{ binding: 0, resource: { buffer } }],
      })
    );
  }

  setViewport(viewport: Viewport, rect: PlotRect, dpr: number): void {
    const d = this.viewData;
    this.dpr = dpr;
    d[RANGES] = viewport.xRange[0];
    d[RANGES + 1] = viewport.xRange[1];
    d[RANGES + 2] = viewport.yRange[0];
    d[RANGES + 3] = viewport.yRange[1];
    d[RECT] = rect.x * dpr;
    d[RECT + 1] = rect.y * dpr;
    d[RECT + 2] = rect.width * dpr;
    d[RECT + 3] = rect.height * dpr;
    this.setLineWidth(this.widthCss);
  }

  setColor(r: number, g: number, b: number, a: number): void {
    this.viewData.set([r, g, b, a], COLOR);
    this.flush();
  }

  /** The line's width in CSS px: the stroke is one more, its outer one the falloff. */
  setLineWidth(cssPx: number): void {
    this.widthCss = cssPx;
    this.viewData[RADIUS] = cssPx > 0 ? ((cssPx + 1) / 2) * this.dpr : 0;
    this.viewData[AA] = this.dpr;
    this.flush();
  }

  setOpacity(opacity: number): void {
    this.viewData[OPACITY] = Math.min(1, Math.max(0, opacity));
    this.flush();
  }

  /** The field's uniforms, packed by the evaluator for the module's layout. */
  setUniforms(bytes: ArrayBuffer): void {
    if (this.userBuffer) this.device.queue.writeBuffer(this.userBuffer, 0, bytes);
  }

  draw(pass: GPURenderPassEncoder): void {
    const pipeline = this.checked.ready;
    if (!pipeline) return;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.viewGroup.value);
    if (this.userGroup) pass.setBindGroup(1, this.userGroup.value);
    pass.draw(4);
  }

  /**
   * Draw the curve into the pick target (D59 P1, ticket 2312), as
   * `entry`, a line. The variant is built at the first call.
   */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.checked.ready) return;
    const device = this.device;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: 'implicit-field-pick',
        code: pickEntry(
          this.source + pickWgsl(2),
          'implicit_fs',
          'pickIn',
          '0u',
          `${PICK_CLASS.line}u`
        ),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: 'implicit-field-pick-pipeline',
        layout: 'auto',
        vertex: { module, entryPoint: 'implicit_vs' },
        fragment: { module, entryPoint: 'implicit_fs', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-strip' },
      });
    }
    const pipeline = this.pickPipeline;
    this.pickGroups ??= [
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.viewBuffer } }],
      }),
      ...(this.userBuffer
        ? [
            device.createBindGroup({
              layout: pipeline.getBindGroupLayout(1),
              entries: [{ binding: 0, resource: { buffer: this.userBuffer } }],
            }),
          ]
        : // An empty group 1: group 2 follows it.
          [device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [] })]),
    ];
    this.pick ??= new PickBinding(device);
    pass.setPipeline(pipeline);
    this.pickGroups.forEach((g, i) => pass.setBindGroup(i, g));
    pass.setBindGroup(2, this.pick.bindGroup(pipeline.getBindGroupLayout(2), entry));
    pass.draw(4);
  }

  destroy(): void {
    this.pick?.destroy();
    this.viewBuffer.destroy();
    this.userBuffer?.destroy();
  }

  private flush(): void {
    this.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData);
  }
}
