/**
 * The outline renderer (ADR D35 X1, ticket 0472): typeset formulas drawn
 * from their glyph outlines, with coverage computed per pixel.
 *
 * Each glyph (or rule) is one instanced quad over its bounding box, plus
 * 1.5 CSS px for the antialiased edge. The fragment shader loops over
 * that glyph's segments, computing the nonzero winding number of a ray
 * from the pixel and the distance to the nearest segment, and turns the
 * signed distance in device pixels into coverage over a one-pixel ramp.
 * No texture, no font, no stencil: sharp at every size and pixel ratio.
 *
 * Positions are in data units (less an origin the caller folds into the
 * matrix) and go through the view matrix in the vertex shader, so a
 * formula moves with the data in the same frame. The glyphs are laid
 * out in CSS pixels after that: `fontSize` (px per em) and `offset` are
 * constant under zoom.
 *
 * One shader module and one pipeline, built with the renderer. Moving a
 * formula writes the instance buffer; a new formula writes the segment
 * buffer, and a bigger one than before allocates a buffer and a bind
 * group. Color, size, offset and halo are uniforms. None of it builds a
 * shader module or a pipeline.
 *
 * A halo (ticket 1414) is a second instance of every glyph, drawn first,
 * so that every halo lies under every fill: instances `0..n` are the
 * halos and `n..2n` the fills, and `draw` picks the range. A caller that
 * draws other things between (an axis label's arrow) draws the halos and
 * the fills in two calls.
 */

import { glowWgsl, REST_GLOW, textRing } from './mark.js';
import type { TexOutline } from '../tex-outline.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, PickMembers, pickEntry, pickWgsl } from './pick.js';
import { askRender, type Asked } from './ask-pipeline.js';

/** One formula to draw: its outline, where it sits, and the shift its anchor asks for. */
export interface OutlineItem {
  outline: TexOutline;
  /** Data position, less the caller's origin. */
  at: readonly [number, number];
  /** Shift in em applied before scaling: the anchor's point of the box moves to `at`. */
  shift: readonly [number, number];
  /** It is selected (ticket 2654): its halo is `setMark`'s, or `REST_GLOW` of it for `'faint'`. */
  marked?: boolean | 'faint';
}

/** Uniforms that change per frame or per style. */
export interface OutlineStyle {
  /** Straight (not premultiplied) RGBA. */
  color: readonly [number, number, number, number];
  /** CSS pixels per em. */
  fontSize: number;
  /** CSS pixels after anchoring, `dy` down. */
  offset: readonly [number, number];
  /** An outline of `width` CSS pixels around the glyphs, under them; none when absent or 0. */
  halo?: { color: readonly [number, number, number, number]; width: number };
}

/** Which instances `draw` draws: the halos, the fills, or both (halos first). */
export type OutlinePass = 'halo' | 'fill' | 'both';

export interface OutlineFrame {
  /** Data (less origin) to clip. */
  matrix: Float32Array;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
}

const WGSL = /* wgsl */ `
struct U {
  m: mat4x4f,
  color: vec4f,
  resolution: vec2f,
  offset: vec2f,
  fontSize: f32,
  dpr: f32,
  halo: f32,
  count: u32,
  haloColor: vec4f,
  // The selection's halo (ticket 2654).
  markColor: vec4f,
  mark: f32,
  // None of it is drawn this near the letters (tickets 2665, 2675).
  gap: f32,
};
@group(0) @binding(0) var<uniform> u: U;

struct Part { bbox: vec4f, at: vec2f, shift: vec2f, range: vec2u, marked: u32 };
@group(0) @binding(1) var<storage, read> parts: array<Part>;
@group(0) @binding(2) var<storage, read> segs: array<vec4f>;

struct V {
  @builtin(position) pos: vec4f,
  @location(0) em: vec2f,
  @location(1) @interpolate(flat) part: u32,
  @location(2) @interpolate(flat) layer: u32,
};

// The first count instances are halos, the next fills of the same parts,
// and the last, drawn before both, the rings of the selected ones.
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
  let k = ii % u.count;
  let layer = ii / u.count;
  let p = parts[k];
  let marked = p.marked != 0u;
  let grow = select(select(0.0, u.halo, layer == 0u), u.mark, layer == 2u);
  let pad = (1.5 + grow) / max(u.fontSize, 1e-3);
  let corner = array(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1))[vi];
  let em = mix(p.bbox.xy - pad, p.bbox.zw + pad, corner);
  let a = u.m * vec4f(p.at, 0.0, 1.0);
  let px = (em + p.shift) * u.fontSize + vec2f(u.offset.x, -u.offset.y);
  var out: V;
  out.pos = vec4f(a.xy / a.w + px * 2.0 / u.resolution, 0.0, 1.0);
  out.em = em;
  out.part = k;
  out.layer = layer;
  if (layer == 2u && !marked) {
    out.pos = vec4f(2.0, 2.0, 0.0, 1.0);
  }
  return out;
}

fn segDist(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  return length(p - a - ab * t);
}

// Part k's signed distance at em, device pixels, inside positive.
fn partDist(k: u32, em: vec2f) -> f32 {
  let r = parts[k].range;
  var winding = 0;
  var d = 1e9;
  for (var k = r.x; k < r.x + r.y; k++) {
    let s = segs[k];
    let a = s.xy;
    let b = s.zw;
    if ((a.y <= em.y) != (b.y <= em.y)) {
      let x = a.x + (em.y - a.y) * (b.x - a.x) / (b.y - a.y);
      if (x > em.x) {
        winding += select(-1, 1, b.y > a.y);
      }
    }
    d = min(d, segDist(em, a, b));
  }
  let dpx = d * u.fontSize * u.dpr;
  return select(-dpx, dpx, winding != 0);
}

// How many parts on each side of one may reach its halo's pixels.
const NEIGHBORS = 8u;

// Whether part j is nearer than sd at em: false past reach CSS px.
fn nearer(j: u32, em: vec2f, sd: f32, reach: f32) -> bool {
  let box = parts[j].bbox;
  let off = length(max(max(box.xy - em, em - box.zw), vec2f(0.0))) * u.fontSize;
  return off <= reach + 1.0 && partDist(j, em) > sd;
}

// Whether another part of v's formula draws this pixel of their halos: the
// nearest does, the first of equals, so that a see-through halo is one
// flat band and the ring's gap is the whole formula's (ticket 2675). The
// slack puts ties, whose rounding the two may see differently, on one side.
fn covered(v: V, sd: f32, reach: f32) -> bool {
  let own = parts[v.part];
  for (var n = 1u; n <= NEIGHBORS && n <= v.part; n++) {
    let j = v.part - n;
    if (any(parts[j].at != own.at) || any(parts[j].shift != own.shift)) { break; }
    if (nearer(j, v.em, sd - 1e-3, reach)) { return true; }
  }
  for (var n = 1u; n <= NEIGHBORS && v.part + n < u.count; n++) {
    let j = v.part + n;
    if (any(parts[j].at != own.at) || any(parts[j].shift != own.shift)) { break; }
    if (nearer(j, v.em, sd + 1e-3, reach)) { return true; }
  }
  return false;
}

@fragment fn fs(v: V) -> @location(0) vec4f {
  // Coverage of a one-pixel ramp: at the outline for a fill, u.halo CSS px
  // out for a halo; the ring from u.gap, fading to u.mark.
  let sd = partDist(v.part, v.em);
  if (v.layer == 2u) {
    if (covered(v, sd, u.mark)) { discard; }
    let left = (u.mark + sd / u.dpr) / max(u.mark - u.gap, 1e-3);
    let a = ${glowWgsl('left')} * clamp(-sd - u.gap * u.dpr, 0.0, 1.0);
    // 2: the rest of a cell whose member is picked.
    let strength = select(1.0, ${REST_GLOW}, parts[v.part].marked == 2u);
    return vec4f(u.markColor.rgb, 1.0) * (u.markColor.a * a * strength); // premultiplied
  }
  if (v.layer == 0u) {
    if (u.haloColor.a < 1.0 && covered(v, sd, u.halo)) { discard; }
    let a = select(0.0, clamp(0.5 + sd + u.halo * u.dpr, 0.0, 1.0), u.halo > 0.0);
    return vec4f(u.haloColor.rgb, 1.0) * (u.haloColor.a * a); // premultiplied
  }
  let cover = clamp(0.5 + sd, 0.0, 1.0);
  return vec4f(u.color.rgb, 1.0) * (u.color.a * cover); // premultiplied
}
`;

const BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

/** Bytes per instance: bbox (16), at (8), shift (8), range (8), marked (4), padded to 16. */
const PART_BYTES = 48;
const UNIFORM_FLOATS = 40;

export class OutlineRenderer {
  private readonly device: GPUDevice;
  private readonly pipeline: Asked<GPURenderPipeline>;
  private readonly uniform: GPUBuffer;
  private readonly u = new Float32Array(UNIFORM_FLOATS);
  private readonly uw = new Uint32Array(this.u.buffer);
  private partBuf: GPUBuffer | null = null;
  private segBuf: GPUBuffer | null = null;
  private bindGroup: GPUBindGroup | null = null;
  private instances = 0;
  private mark: OutlineStyle['halo'] | null = null;
  private someMarked = false;
  /** The outlines the segment buffer holds, in order; a move with the same ones writes only instances. */
  private loaded: readonly TexOutline[] = [];
  /** First segment of each loaded outline's first part. */
  private firstSeg: number[] = [];
  private style: OutlineStyle = { color: [0, 0, 0, 1], fontSize: 13, offset: [0, 0] };
  /**
   * Shader modules and pipelines built: one each, and one more each for
   * the pick variant at the first pick. Read by tests.
   */
  readonly built = { modules: 1, pipelines: 1 };
  /** The item each instance (part) belongs to, for the pick (ticket 2312). */
  private partItems = new Uint32Array(0);
  /** The member of each item; null when the item is its own member. */
  private members: ArrayLike<number> | null = null;
  private membersStale = true;
  private pickPipeline: GPURenderPipeline | null = null;
  private pickGroup: GPUBindGroup | null = null;
  private pick: PickBinding | null = null;

  constructor(device: GPUDevice, format: GPUTextureFormat) {
    this.device = device;
    const module = device.createShaderModule({ label: 'tex outline', code: WGSL });
    this.pipeline = askRender(device, {
      label: 'tex outline',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format, blend: BLEND }] },
      primitive: { topology: 'triangle-list' },
    });
    this.uniform = device.createBuffer({
      label: 'tex outline uniforms',
      size: UNIFORM_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  setStyle(style: OutlineStyle): void {
    this.style = style;
  }

  /** The selection's halo, round the items that are `marked`, outside the style's own (ticket 2654). */
  setMark(halo: OutlineStyle['halo'] | null): void {
    this.mark = halo ?? null;
  }

  /** The formulas to draw, replacing the last ones. */
  setItems(items: readonly OutlineItem[]): void {
    const outlines = items.map(i => i.outline);
    const same =
      outlines.length === this.loaded.length && outlines.every((o, k) => o === this.loaded[k]);
    if (!same) this.loadSegments(outlines);
    const count = outlines.reduce((n, o) => n + o.parts.length, 0);
    const data = new ArrayBuffer(Math.max(count, 1) * PART_BYTES);
    const f = new Float32Array(data);
    const w = new Uint32Array(data);
    let i = 0;
    const partItems = new Uint32Array(count);
    items.forEach((item, k) => {
      let seg = this.firstSeg[k];
      for (const p of item.outline.parts) {
        partItems[i] = k;
        const o = (i * PART_BYTES) / 4;
        f.set(p.bbox, o);
        f[o + 4] = item.at[0];
        f[o + 5] = item.at[1];
        f[o + 6] = item.shift[0];
        f[o + 7] = item.shift[1];
        w[o + 8] = seg;
        w[o + 9] = p.segments.length / 4;
        w[o + 10] = item.marked === 'faint' ? 2 : item.marked ? 1 : 0;
        seg += p.segments.length / 4;
        i++;
      }
    });
    if (!this.partBuf || this.partBuf.size < data.byteLength) {
      this.partBuf?.destroy();
      this.partBuf = this.device.createBuffer({
        label: 'tex outline parts',
        size: grow(data.byteLength),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroup = null;
      this.pickGroup = null;
    }
    this.device.queue.writeBuffer(this.partBuf, 0, data);
    this.instances = count;
    this.someMarked = items.some(i => i.marked);
    this.partItems = partItems;
    this.membersStale = true;
  }

  /**
   * The member of each item `setItems` takes, in order, for the pick:
   * null (the default) when each item is the member of its index.
   */
  setMembers(members: ArrayLike<number> | null): void {
    this.members = members;
    this.membersStale = true;
  }

  private loadSegments(outlines: readonly TexOutline[]): void {
    let total = 0;
    this.firstSeg = outlines.map(o => {
      const first = total;
      for (const p of o.parts) total += p.segments.length / 4;
      return first;
    });
    const segs = new Float32Array(Math.max(total, 1) * 4);
    let at = 0;
    for (const o of outlines) {
      for (const p of o.parts) {
        segs.set(p.segments, at);
        at += p.segments.length;
      }
    }
    if (!this.segBuf || this.segBuf.size < segs.byteLength) {
      this.segBuf?.destroy();
      this.segBuf = this.device.createBuffer({
        label: 'tex outline segments',
        size: grow(segs.byteLength),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroup = null;
      this.pickGroup = null;
    }
    this.device.queue.writeBuffer(this.segBuf, 0, segs);
    this.loaded = outlines;
  }

  /** Whether a halo is drawn: a width and a color that is not transparent. */
  get haloed(): boolean {
    if (this.someMarked && this.mark) return true;
    const h = this.style.halo;
    return h !== undefined && h.width > 0 && h.color[3] > 0;
  }

  /**
   * Draw the formulas: `'both'` (the default) draws every halo, then every
   * fill; `'halo'` and `'fill'` draw one of them, for a caller that draws
   * something between. Without a halo, `'halo'` draws nothing.
   */
  draw(pass: GPURenderPassEncoder, frame: OutlineFrame, which: OutlinePass = 'both'): void {
    if (this.instances === 0 || !this.partBuf || !this.segBuf) return;
    const haloed = this.haloed;
    if (which === 'halo' && !haloed) return;
    this.writeUniforms(frame);
    this.bindGroup ??= this.device.createBindGroup({
      label: 'tex outline',
      layout: this.pipeline.value.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: { buffer: this.partBuf } },
        { binding: 2, resource: { buffer: this.segBuf } },
      ],
    });
    pass.setPipeline(this.pipeline.value);
    pass.setBindGroup(0, this.bindGroup);
    const n = this.instances;
    if (which !== 'fill' && this.someMarked && this.mark) pass.draw(6, n, 0, 2 * n);
    if (which === 'halo') pass.draw(6, n, 0, 0);
    else if (which === 'fill' || !haloed) pass.draw(6, n, 0, n);
    else pass.draw(6, 2 * n, 0, 0);
  }

  /**
   * Draw the fills into the pick target (D59 P1, ticket 2312), as
   * `entry`: a pixel is the member of the formula it covers. A halo is
   * not picked. The variant is built at the first call.
   */
  drawPick(pass: GPURenderPassEncoder, frame: OutlineFrame, entry: number): void {
    if (this.instances === 0 || !this.partBuf || !this.segBuf) return;
    const device = this.device;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: 'tex outline pick',
        code: pickEntry(
          WGSL + pickWgsl(1),
          'fs',
          'pickIn',
          'pickMember(pickIn.part)',
          `${PICK_CLASS.point}u`
        ),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: 'tex outline pick',
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-list' },
      });
      this.built.modules++;
      this.built.pipelines++;
    }
    const pipeline = this.pickPipeline;
    this.writeUniforms(frame);
    this.pickGroup ??= device.createBindGroup({
      label: 'tex outline pick',
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: { buffer: this.partBuf } },
        { binding: 2, resource: { buffer: this.segBuf } },
      ],
    });
    const pick = (this.pick ??= new PickBinding(device));
    if (this.membersStale) {
      const members = this.members;
      pick.setMembers(
        PickMembers.table,
        members ? this.partItems.map(k => members[k] ?? k) : this.partItems
      );
      this.membersStale = false;
    }
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.pickGroup);
    pass.setBindGroup(1, pick.bindGroup(pipeline.getBindGroupLayout(1), entry));
    const n = this.instances;
    pass.draw(6, n, 0, n);
  }

  private writeUniforms(frame: OutlineFrame): void {
    const haloed = this.haloed;
    const s = this.style;
    const u = this.u;
    u.set(frame.matrix, 0);
    u.set(s.color, 16);
    u[20] = frame.cssWidth;
    u[21] = frame.cssHeight;
    u[22] = s.offset[0];
    u[23] = s.offset[1];
    u[24] = s.fontSize;
    u[25] = frame.dpr;
    u[26] = haloed ? (s.halo?.width ?? 0) : 0;
    this.uw[27] = this.instances;
    u.set(s.halo?.color ?? [0, 0, 0, 0], 28);
    const ring = this.mark ? textRing(s.halo?.width, this.mark) : null;
    u.set(ring?.color ?? [0, 0, 0, 0], 32);
    u[36] = ring?.width ?? 0;
    u[37] = ring?.gap ?? 0;
    this.device.queue.writeBuffer(this.uniform, 0, u);
  }

  destroy(): void {
    this.pick?.destroy();
    this.pickGroup = null;
    this.uniform.destroy();
    this.partBuf?.destroy();
    this.segBuf?.destroy();
    this.partBuf = null;
    this.segBuf = null;
    this.bindGroup = null;
    this.instances = 0;
  }
}

/** A buffer size with room to grow: the next power of two, at least 256 bytes. */
function grow(bytes: number): number {
  return Math.max(256, 2 ** Math.ceil(Math.log2(bytes)));
}
