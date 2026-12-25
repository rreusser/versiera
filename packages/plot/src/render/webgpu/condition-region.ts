/**
 * A region given by a condition, drawn per pixel (D43 R7, ticket 1005):
 * its inside, its boundary and the boundary's halo, in one pass.
 *
 * Whether a pixel is inside is the condition itself, at its center. The
 * rest is the distance to the region's edge, in device pixels:
 *
 * - Each side of the condition (`a - b` of `a < b`, `region-field.ts` in
 *   math) is taken as straight over the few pixels that matter: its value
 *   and its gradient, from differences one pixel long, make it a line.
 *   The condition over those lines is a small figure of half planes, and
 *   the edge is its nearest point: the foot of the perpendicular on a
 *   line or the meeting of two, whichever is nearest and has the edge
 *   through it. So `a && b` has one outline, round at its corners, with
 *   nothing along a line that another side cuts away, and a strip
 *   thinner than a pixel still has both its edges (the tail under a bell
 *   curve). Combining the distances alone (`max`, `min`) draws a spike at
 *   each sharp corner.
 * - A condition may also turn over where no side passes through 0: at a
 *   jump (`y < floor(x)`), a pole (`x/(x - 1) < 2`), or where a value
 *   ends (`y < sqrt(x)` at `x = 0`). When it can (`jumps`), the pixel
 *   looks along rays for where the condition itself changes, halves the
 *   step that has the change, and joins neighboring rays' changes, as
 *   `implicit-field.ts` does with a change of sign.
 *
 * A fill color with a fitted range (`fitCount`, D40 C11, ticket 2787) has
 * the range pass of `range-fit.ts` too: over the plot, the points the
 * condition holds at and the fill shows, its numbers copied into the
 * module's uniforms.
 *
 * A condition with no jumps costs five evaluations a pixel, and one with
 * them about twenty, however much of the view the region covers. Every
 * width, color and opacity is a uniform.
 */

import type { Viewport, PlotRect } from '../viewport.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickEntry, pickWgsl } from './pick.js';
import { askRender, Late } from './ask-pipeline.js';
import { compileChecked, type CheckedPipeline, type CompileStatus } from './shader-check.js';
import { RangeFit, rangeFitWgsl } from './range-fit.js';

type RGBA = readonly [number, number, number, number];

export interface ConditionRegionOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /**
   * The condition's module (`StageCode.region`), with
   * `versiera_fill_color(p, 0.0)` and `versiera_fill_opacity(p)` declared.
   */
  module: string;
  /** How many sides the condition has. */
  sides: number;
  /** Whether it may change where no side passes through 0. */
  jumps: boolean;
  /** The size of the module's uniforms `U`, 0 when it has none. */
  uniformBytes: number;
  /** What it binds in group 1 after `U`: lookup tables, the color maps. */
  textures: GPUBindGroupEntry[];
  label: string;
  /**
   * How many fitted ranges the fill color has (ticket 2787), which the
   * module then declares `versiera_fit_value` and `versiera_fit_finish` for
   * (`fitAdapters`), and where each one's numbers go in `U` (`fitCopies`).
   */
  fitCount?: number;
  fitCopies?: readonly (readonly [number, number])[];
  /** A fitted range held for the view is due: draw a frame, which refits it. */
  onRefit?: () => void;
}

/** What is painted; widths in CSS pixels, colors not premultiplied. */
export interface ConditionRegionStyle {
  fill: RGBA;
  /** The fill's opacity; one the shader computes takes its place. */
  fillOpacity: number;
  /** Multiplies every part. */
  opacity: number;
  line: RGBA;
  lineWidth: number;
  halo: RGBA;
  /** On each side of the line; 0 for none. */
  haloWidth: number;
}

/** Past this many sides the meetings of two lines are not looked for: the work grows as their cube. */
const CORNER_SIDES = 8;

/** The range pass over the fits' arguments, inside the region (`RangeFitWgslOptions.count`). */
const fitPass = (count: number): string => /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> region_fits: array<vec4f>;

fn region_fit_sample(j: u32, p: vec2f) -> vec2f {
  // What the draw reads, so that both layouts have the module's every binding.
  _ = versiera_fill_color(p, 0.0);
  let shown = versiera_field(p) && !versiera_field_left_out(p) && versiera_fill_opacity(p) != 0.0;
  return vec2f(versiera_fit_value(j, p, 0.0), select(0.0, 1.0, shown));
}
${rangeFitWgsl({
  dataLo: 'V.ranges.xz',
  dataHi: 'V.ranges.yw',
  sample: 'region_fit_sample',
  out: 'region_fits',
  count,
  finish: 'versiera_fit_finish',
})}`;

function shader(sides: number, jumps: boolean): string {
  return /* wgsl */ `
struct RegionView {
  // xmin, xmax, ymin, ymax.
  ranges: vec4f,
  // The plot rectangle in device pixels: x, y, width, height.
  rect: vec4f,
  // Not premultiplied, each part's opacity in its alpha.
  line: vec4f,
  halo: vec4f,
  fill: vec4f,
  // Half the line's width and half its halo's, device pixels; a CSS
  // pixel, which an edge fades over; the whole region's opacity.
  half_line: f32,
  half_halo: f32,
  aa: f32,
  opacity: f32,
};
@group(0) @binding(0) var<uniform> V: RegionView;

const REGION_SIDES: i32 = ${sides};
const REGION_JUMPS: bool = ${jumps};
override REGION_PICK: bool = false;
const REGION_FAR: f32 = 1.0e6;
alias RegionSides = array<f32, ${sides}>;
alias RegionNormals = array<vec2f, ${sides}>;

// The pick class of the pixel: the boundary or the inside.
var<private> region_class: u32 = ${PICK_CLASS.fill}u;

@vertex
fn region_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 2.0 - 1.0, f32(i >> 1u) * 2.0 - 1.0, 0.0, 1.0);
}

// The change of a side over one pixel, from its value at the center and
// half a pixel each way; one that is no number is left out.
fn region_slope(a: f32, m: f32, b: f32) -> f32 {
  let ok_a = abs(a) < 3.0e38;
  let ok_b = abs(b) < 3.0e38;
  if (ok_a && ok_b) { return b - a; }
  if (ok_b) { return 2.0 * (b - m); }
  if (ok_a) { return 2.0 * (m - a); }
  return 0.0;
}

// The condition's signed distance at an offset from the pixel, its sides
// read as the lines s + dot(n, q).
fn region_at(s: RegionSides, n: RegionNormals, q: vec2f) -> f32 {
  var moved: RegionSides;
  for (var i = 0; i < REGION_SIDES; i++) { moved[i] = s[i] + dot(n[i], q); }
  return versiera_field_combine(moved);
}

// The distance from the pixel to the nearest edge of the lines' figure.
fn region_lines(s: RegionSides, n: RegionNormals, reach: f32) -> f32 {
  // The combination of distances is never past the edge, only short of it.
  if (abs(versiera_field_combine(s)) > reach) { return REGION_FAR; }
  var d = REGION_FAR;
  for (var i = 0; i < REGION_SIDES; i++) {
    let di = abs(s[i]);
    if (di < min(d, reach)) {
      let q = -s[i] * n[i];
      if (abs(region_at(s, n, q)) < 0.01) {
        // Two sides that meet back to back (x < 0 || x >= 0) have the
        // region on both hands: no edge.
        let e = 0.05 * n[i];
        if (region_at(s, n, q + e) > 0.0 || region_at(s, n, q - e) > 0.0) { d = di; }
      }
    }
    if (REGION_SIDES > ${CORNER_SIDES}) { continue; }
    for (var j = 0; j < i; j++) {
      let det = n[i].x * n[j].y - n[i].y * n[j].x;
      if (abs(det) < 1.0e-3) { continue; }
      let q = vec2f(s[j] * n[i].y - s[i] * n[j].y, s[i] * n[j].x - s[j] * n[i].x) / det;
      let l = length(q);
      if (l < min(d, reach) && abs(region_at(s, n, q)) < 0.01) { d = l; }
    }
  }
  if (REGION_SIDES > ${CORNER_SIDES} && d == REGION_FAR) { d = abs(versiera_field_combine(s)); }
  return d;
}

// The distance from the origin to the segment a b.
fn region_segment(a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  let h = clamp(-dot(a, ab) / max(dot(ab, ab), 1.0e-20), 0.0, 1.0);
  return length(a + ab * h);
}

// The distance to where the condition changes, looked for along rays.
fn region_changes(p: vec2f, step: vec2f, inside: bool, reach: f32) -> f32 {
  let rays = select(8, 16, reach > 5.0);
  let turn = 6.28318531 / f32(rays);
  let steps = clamp(i32(ceil(reach / 2.0)), 2, 6);
  var at: array<f32, 16>;
  for (var k = 0; k < rays; k++) {
    let e = vec2f(cos(turn * f32(k)), sin(turn * f32(k))) * step;
    at[k] = REGION_FAR;
    var lo = 0.0;
    for (var i = 1; i <= steps; i++) {
      var hi = reach * f32(i) / f32(steps);
      if (versiera_field(p + e * hi) != inside) {
        for (var b = 0; b < 5; b++) {
          let mid = 0.5 * (lo + hi);
          if (versiera_field(p + e * mid) == inside) { lo = mid; } else { hi = mid; }
        }
        at[k] = 0.5 * (lo + hi);
        break;
      }
      lo = hi;
    }
  }
  var d = REGION_FAR;
  for (var k = 0; k < rays; k++) {
    let j = (k + 1) % rays;
    d = min(d, at[k]);
    if (at[k] < REGION_FAR && at[j] < REGION_FAR) {
      let a = vec2f(cos(turn * f32(k)), sin(turn * f32(k))) * at[k];
      let b = vec2f(cos(turn * f32(j)), sin(turn * f32(j))) * at[j];
      // Two changes on one straight edge are no nearer than this.
      d = min(d, max(region_segment(a, b), cos(turn) * min(at[k], at[j])));
    }
  }
  return d;
}

fn region_over(top: vec4f, alpha: f32, under: vec4f) -> vec4f {
  let a = top.a * alpha;
  return vec4f(top.rgb * a, a) + under * (1.0 - a);
}

@fragment
fn region_fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  // Data units per device pixel; y runs down the screen.
  let step = vec2f(
    (V.ranges.y - V.ranges.x) / V.rect.z,
    -(V.ranges.w - V.ranges.z) / V.rect.w,
  );
  let p = vec2f(V.ranges.x, V.ranges.w) + (at.xy - V.rect.xy) * step;
  if (versiera_field_left_out(p)) { discard; }
  let h = versiera_field_sides(p);
  let t = versiera_field_truths(h);
  let inside = versiera_field_combine(t) < 0.0;

  // The furthest an edge can be and still paint this pixel.
  let half = max(V.half_line, V.half_halo);
  let reach = 1.08 * select(0.5, half + 0.5 * V.aa, half > 0.0);
  let dx = vec2f(0.5 * step.x, 0.0);
  let dy = vec2f(0.0, 0.5 * step.y);
  let left = versiera_field_sides(p - dx);
  let right = versiera_field_sides(p + dx);
  let up = versiera_field_sides(p - dy);
  let down = versiera_field_sides(p + dy);
  var s: RegionSides;
  var n: RegionNormals;
  for (var i = 0; i < REGION_SIDES; i++) {
    let m = h[i];
    let g = vec2f(region_slope(left[i], m, right[i]), region_slope(up[i], m, down[i]));
    let size = length(g);
    s[i] = t[i] * REGION_FAR;
    n[i] = vec2f(0.0);
    // Straight enough to be a line, where it may not be: beside a jump or
    // a pole the changes below are the edge.
    let bend = abs(left[i] + right[i] - 2.0 * m) + abs(up[i] + down[i] - 2.0 * m);
    let straight = !REGION_JUMPS || bend < 0.2 * (abs(g.x) + abs(g.y));
    if (abs(m) < 3.0e38 && size < 3.0e38 && size * REGION_FAR > abs(m) && straight) {
      s[i] = t[i] * abs(m) / size;
      // Toward where the side does not hold.
      n[i] = g / size * select(-1.0, 1.0, (t[i] < 0.0) == (m < 0.0));
    }
  }
  var d = region_lines(s, n, reach);
  if (REGION_JUMPS) { d = min(d, region_changes(p, step, inside, reach)); }

  // The inside, over half a pixel either way of the edge.
  let own = versiera_fill_color(p, 0.0);
  let faded = versiera_fill_opacity(p);
  var fill = V.fill;
  if (own.a >= 0.0) { fill = vec4f(own.rgb, own.a * V.fill.a); }
  if (faded >= 0.0) {
    fill.a = clamp(faded, 0.0, 1.0) * select(1.0, own.a, own.a >= 0.0);
  }
  let cover = clamp(0.5 - select(d, -d, inside), 0.0, 1.0);
  var color = region_over(fill, cover, vec4f(0.0));
  if (V.half_halo > 0.0 && !REGION_PICK) {
    color = region_over(V.halo, clamp((V.half_halo + 0.5 * V.aa - d) / V.aa, 0.0, 1.0), color);
  }
  if (V.half_line > 0.0) {
    let on = clamp((V.half_line + 0.5 * V.aa - d) / V.aa, 0.0, 1.0);
    if (on * V.line.a > 0.0) { region_class = ${PICK_CLASS.line}u; }
    color = region_over(V.line, on, color);
  }
  color *= V.opacity;
  if (!(color.a > 0.0)) { discard; }
  return color;
}
`;
}

const RANGES = 0;
const RECT = 4;
const LINE = 8;
const HALO = 12;
const FILL = 16;
const HALF_LINE = 20;
const HALF_HALO = 21;
const AA = 22;
const OPACITY = 23;
const VIEW_FLOATS = 24;

export class ConditionRegionRenderer {
  private readonly device: GPUDevice;
  private readonly checked: CheckedPipeline;
  /** Settles once the device has compiled the module; nothing is drawn before. */
  readonly status: Promise<CompileStatus>;
  private readonly viewBuffer: GPUBuffer;
  private readonly viewData = new Float32Array(VIEW_FLOATS);
  private readonly viewGroup: Late<GPUBindGroup>;
  private readonly userBuffer: GPUBuffer | null = null;
  private textures: GPUBindGroupEntry[];
  private userGroup: GPUBindGroup | null = null;
  private dpr = window.devicePixelRatio || 1;
  private style: ConditionRegionStyle | null = null;
  /** The module's source, for the pick variant. */
  private readonly source: string;
  private pickPipeline: GPURenderPipeline | null = null;
  private pickViewGroup: GPUBindGroup | null = null;
  private pickUserGroup: GPUBindGroup | null = null;
  private pick: PickBinding | null = null;
  /** The fill color's fitted ranges, or null when it has none. */
  private readonly fit: RangeFit | null = null;
  private fitPipeline: GPUComputePipeline | null = null;
  private fitViewGroup: GPUBindGroup | null = null;
  private fitUserGroup: GPUBindGroup | null = null;

  constructor(options: ConditionRegionOptions) {
    const device = (this.device = options.device);
    this.textures = options.textures;
    const fits = options.fitCount ?? 0;
    const text = [options.module, shader(options.sides, options.jumps)];
    this.checked = compileChecked(device, {
      label: `condition-region:${options.label}`,
      code: (this.source = [...text, ...(fits > 0 ? [fitPass(fits)] : [])].join('\n')),
      region: [0, options.module.length],
      createPipeline: module =>
        askRender(
          device,
          {
            label: `condition-region-pipeline:${options.label}`,
            layout: 'auto',
            vertex: { module, entryPoint: 'region_vs' },
            fragment: {
              module,
              entryPoint: 'region_fs',
              targets: [
                {
                  format: options.format,
                  // The parts are laid over one another in the shader: premultiplied.
                  blend: {
                    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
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
    this.viewBuffer = device.createBuffer({
      label: `condition-region-view:${options.label}`,
      size: VIEW_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.viewGroup = new Late(() => this.groupOfView(this.checked.ready!));
    if (options.uniformBytes > 0) {
      this.userBuffer = device.createBuffer({
        label: `condition-region-uniforms:${options.label}`,
        size: options.uniformBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    if (fits > 0) {
      this.fit = new RangeFit({
        device,
        label: `condition-region-fit:${options.label}`,
        encode: pass => this.encodeFit(pass),
        count: fits,
        copies: () =>
          this.userBuffer ? { target: this.userBuffer, pairs: options.fitCopies ?? [] } : undefined,
        ...(options.onRefit ? { onRefit: options.onRefit } : {}),
      });
    }
  }

  /** The range pass's commands. Its pipeline is made with the first fit, never by a slider. */
  private encodeFit(pass: GPUComputePassEncoder): boolean {
    if (!this.checked.ready) return false;
    const pipeline = (this.fitPipeline ??= this.device.createComputePipeline({
      label: 'condition-region-range-pipeline',
      layout: 'auto',
      compute: { module: this.checked.module, entryPoint: 'rangeMain' },
    }));
    pass.setPipeline(pipeline);
    this.fitViewGroup ??= this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewBuffer } },
        { binding: 1, resource: { buffer: this.fit!.buffer } },
      ],
    });
    pass.setBindGroup(0, this.fitViewGroup);
    if (this.readsUser) pass.setBindGroup(1, (this.fitUserGroup ??= this.groupOfUser(pipeline)));
    return true;
  }

  /** Whether a fitted range will change without a new input: a refit held for the view. */
  get fitBusy(): boolean {
    return this.fit?.busy ?? false;
  }

  /** Each fitted range now, read back once (`RangeFit.readOnce`). */
  async readRanges(): Promise<[number, number][] | null> {
    return this.fit ? this.fit.readOnce() : null;
  }

  private groupOfView(pipeline: GPURenderPipeline): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.viewBuffer } }],
    });
  }

  /** What the condition reads: its numbers, then its tables. */
  private groupOfUser(pipeline: GPURenderPipeline | GPUComputePipeline): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [
        ...(this.userBuffer ? [{ binding: 0, resource: { buffer: this.userBuffer } }] : []),
        ...this.textures,
      ],
    });
  }

  private get readsUser(): boolean {
    return this.userBuffer !== null || this.textures.length > 0;
  }

  /** New tables, whose size changed. */
  setTextures(textures: GPUBindGroupEntry[]): void {
    this.textures = textures;
    this.userGroup = null;
    this.pickUserGroup = null;
    this.fitUserGroup = null;
  }

  setViewport(viewport: Viewport, rect: PlotRect, dpr: number): void {
    const d = this.viewData;
    this.dpr = dpr;
    d.set([...viewport.xRange, ...viewport.yRange], RANGES);
    d.set([rect.x * dpr, rect.y * dpr, rect.width * dpr, rect.height * dpr], RECT);
    this.write();
    // The fitted ranges: held while the view moves (ticket 0433).
    this.fit?.view([...viewport.xRange, ...viewport.yRange]);
  }

  setStyle(style: ConditionRegionStyle): void {
    this.style = style;
    this.write();
  }

  private write(): void {
    const { style, dpr, viewData: d } = this;
    if (style) {
      const half = (style.lineWidth / 2) * dpr;
      d.set(style.line, LINE);
      d.set(style.halo, HALO);
      d.set(style.fill, FILL);
      d[FILL + 3] *= style.fillOpacity;
      d[HALF_LINE] = half;
      d[HALF_HALO] = style.haloWidth > 0 ? half + style.haloWidth * dpr : 0;
      d[OPACITY] = style.opacity;
    }
    d[AA] = dpr;
    this.device.queue.writeBuffer(this.viewBuffer, 0, d);
  }

  /**
   * The condition's numbers, packed by the evaluator for the module's
   * layout. `refit`: they are new, so fitted ranges are measured again
   * with the next frame; otherwise the last ones are put back over the
   * evaluator's start values.
   */
  setUniforms(bytes: ArrayBuffer, refit = true): void {
    if (!this.userBuffer) return;
    this.device.queue.writeBuffer(this.userBuffer, 0, bytes);
    if (refit || !this.fit?.hasFit) this.fit?.refit();
    else this.fit.recopy();
  }

  draw(pass: GPURenderPassEncoder): void {
    const pipeline = this.checked.ready;
    if (!pipeline) return;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.viewGroup.value);
    if (this.readsUser) pass.setBindGroup(1, (this.userGroup ??= this.groupOfUser(pipeline)));
    pass.draw(4);
  }

  /** Draw into the pick target as `entry` (D59 P1): the boundary a line, the inside a fill. */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.checked.ready) return;
    const device = this.device;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: 'condition-region-pick',
        code: pickEntry(this.source + pickWgsl(2), 'region_fs', 'pickIn', '0u', 'region_class'),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: 'condition-region-pick-pipeline',
        layout: 'auto',
        vertex: { module, entryPoint: 'region_vs' },
        fragment: {
          module,
          entryPoint: 'region_fs',
          constants: { REGION_PICK: 1 },
          targets: [PICK_TARGET],
        },
        primitive: { topology: 'triangle-strip' },
      });
    }
    const pipeline = this.pickPipeline;
    this.pick ??= new PickBinding(device);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, (this.pickViewGroup ??= this.groupOfView(pipeline)));
    // Empty where the condition reads nothing: group 2 follows it.
    pass.setBindGroup(1, (this.pickUserGroup ??= this.groupOfUser(pipeline)));
    pass.setBindGroup(2, this.pick.bindGroup(pipeline.getBindGroupLayout(2), entry));
    pass.draw(4);
  }

  destroy(): void {
    this.pick?.destroy();
    this.fit?.destroy();
    this.viewBuffer.destroy();
    this.userBuffer?.destroy();
  }
}
