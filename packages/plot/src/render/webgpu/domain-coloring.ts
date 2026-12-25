/**
 * WebGPU domain-coloring renderer.
 *
 * Visualizes a complex-valued function f: ℂ → ℂ over a 2D viewport.
 * The fill is one color or the cell's color expression, computed per
 * pixel by the module (a complex field's default is the phase wheel,
 * `colormap(fract(arg(@value) / (2 * pi)), 'wheel')`, which math compiles like any
 * color); shading bands, and adaptive log-spaced contour grids in both magnitude and phase
 * give visual cues that stay legible across many zoom levels.
 *
 * Magnitude also fades: towards black at zeros and white at poles, each
 * at its own strength (D58 P8, ticket 2275). The measure is local
 * (tickets 0503, 0504): the mean of log2|f| over a small circle about
 * each point, minus its value there, which by Jensen's formula is
 * positive only near a zero and negative only near a pole, so the fade
 * does not change under pan. A first pass writes log2|f| to a texture at
 * `LOG_SCALE` of the plot's resolution, which the circle samples. Whatever
 * the strengths, the fade is full as |f| leaves f32's range (ticket 0475).
 * A NaN is transparent.
 *
 * The shader is `domain-coloring-wgsl.ts`. Its first form was translated
 * from the GLSL of the author's notebook on domain coloring.
 *
 * Usage pattern:
 *   const dc = new DomainColoringRenderer({ device, format, wgslFunction });
 *   if ((await dc.status).ok) {
 *     dc.setViewport(viewport, plotRect, cssWidth, cssHeight);
 *     dc.draw(pass);
 *   }
 */

import { clipToDataInverse, type Viewport, type PlotRect } from '../viewport.js';
import { compileChecked, type CheckedPipeline, type CompileStatus } from './shader-check.js';
import { SHADING_EXPONENT_MIN, SHADING_GAIN, fromOklab, toOklab } from './oklab.js';
import { MAX_RANGE_FITS, RangeFit } from './range-fit.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickEntry, pickWgsl } from './pick.js';
import { askRender, Late, type Asked } from './ask-pipeline.js';
import {
  DC_CONTOUR,
  DC_MAX_OCTAVES,
  DC_UNIFORMS,
  DEFAULT_FUNCTION,
  DENSITY_SPACING,
  DENSITY_STEPS,
  LOG_SCALE,
  fieldShaderWgsl,
} from './domain-coloring-wgsl.js';
import { writeIdentity } from './uniform-layout.js';

const AT = DC_UNIFORMS.at;

/** The log2|f| texture's largest side, texels. */
const LOG_MAX_SIDE = 2048;

export interface DomainColoringRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /**
   * WGSL body declaring `fn fOfZ(z: vec2f) -> vec2f`, `fn
   * versiera_opacity(p: vec2f, w: vec2f) -> f32` (the per-pixel opacity,
   * ticket 0400; `1.0` for an opaque field), `fn versiera_fill_color(p:
   * vec2f, w: vec2f) -> vec4f` (the fill's color expression, alpha -1
   * where it is undefined) and, for each contour family `<f>` of `mag`,
   * `phase`, `re` and `im` (D58 P8, ticket 2274), `fn
   * versiera_contour_color_<f>(p, w) -> vec4f` (alpha -1 where it is not
   * an expression or undefined) and `fn versiera_contour_opacity_<f>(p, w,
   * inherited: f32) -> f32` and `versiera_contour_width_<f>`, the
   * per-pixel number or `inherited`. Each takes the pixel's value `w =
   * fOfZ(p)`, so an attribute that reads `value` does not compute it again
   * (ticket 2010). It brings whatever helpers it needs. If omitted,
   * defaults to `f(z) = z² - 1`, opaque, with no expressions.
   */
  wgslFunction?: string;
  /**
   * Byte size of the user-uniform struct that `wgslFunction` declares at
   * `@group(1) @binding(0)` (docs/compiler.md §5), a multiple of 16; 0 or
   * omitted when it declares none. The renderer binds a buffer of this
   * size there and `setUserUniforms` writes it, so a program value
   * changes without a new shader module or pipeline (ticket 0248).
   */
  userUniformBytes?: number;
  /** The function's lookup textures at `@group(1)` after the struct (ticket 0059). */
  userTextures?: readonly GPUBindGroupEntry[];
  /**
   * Whether the module draws each of the two contour families the
   * coordinates pick (D58 P8, P2.2; ticket 2274): the first (`mag` or
   * `re`) and the second (`phase` or `im`). A family whose opacity is the
   * constant 0 is built without its line code; its sum still shades the
   * fill, so the picture is the same. Both by default.
   */
  lines?: readonly [boolean, boolean];
  /**
   * How many fitted ranges the color has (ticket 1314, D40 C11): 0 to
   * `MAX_RANGE_FITS`. With any, `wgslFunction` also declares `fn
   * versiera_fit_value(j: u32, p: vec2f, w: vec2f) -> f32`, fit `j`'s
   * argument at `p` whose value is `w`, and `fn versiera_fit_finish(j: u32,
   * lo: f32, hi: f32, n: u32) -> vec2f`, the numbers its slots take from
   * the range (math's `fitRangeWgsl`); the module then has a range pass,
   * one workgroup per fit. With none, neither is declared and there is no
   * range pass.
   */
  fitCount?: number;
  /**
   * Where fit `j`'s numbers go in the user uniforms (ticket 1314): pairs
   * `[sourceByte, targetByte]`, 4 bytes each, from the range buffer (fit
   * `j` at byte `16 j`: `x` at `16 j`, `y` at `16 j + 4`) to the struct's
   * fields. Copied on the GPU after each range pass and after each user
   * uniform upload, so the draw reads the fitted numbers and is never a
   * frame behind them. They follow from the module's text, which a
   * renderer never changes.
   */
  fitCopies?: readonly (readonly [number, number])[];
  /**
   * Called when the view has settled and a held fitted range is due for
   * its refit (tickets 0433, 1314): the caller asks for a frame, whose
   * `setViewport` refits it.
   */
  onRefit?: () => void;
}

/** The shading's gain (ticket 1973, D40 C13), from `oklab.ts`, where the scalar field's shading reads it too. */
export { SHADING_GAIN };

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * `rgb` (sRGB, 0–1) shaded by the band term d: its Oklab lightness moved
 * by `SHADING_GAIN * d`, clamped in and out. The CPU twin of `dc_shade`
 * (ticket 1973). d = 0 returns `rgb` itself: the shader skips the step
 * where the shading's strength is 0, since the round trip is not exact.
 */
export function shadeColor(rgb: readonly number[], d: number): [number, number, number] {
  if (d === 0) return [rgb[0], rgb[1], rgb[2]];
  const lab = toOklab(rgb.map(clamp01));
  lab[0] += SHADING_GAIN * d;
  const out = fromOklab(lab);
  return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2])];
}

const FADE_EXTENT_DEFAULT = 0.1;
/** `complex-field-zero-fade-strength` and `-pole-fade-strength` (ticket 2275). */
export const FADE_STRENGTH_DEFAULT = 0.5;
/** The largest `fadeK`, for a strength of 1: a hard edge, kept finite. */
const FADE_K_MAX = 1e6;
/** `complex-field-octave-steps`' and `-contour-spacing`'s defaults (ticket 2684). */
export const OCTAVE_STEPS_DEFAULT = 6;
export const CONTOUR_SPACING_DEFAULT = 2;
/** `complex-field-octave-count`'s default and most (D58 P8, ticket 2274). */
export const OCTAVE_COUNT_DEFAULT = 5;
/** `complex-field-shading-exponent`'s default (ticket 2684). */
export const SHADING_EXPONENT_DEFAULT = 2;
/** `complex-field-shading-strength` unset (ticket 2690). */
export const SHADING_STRENGTH_DEFAULT = 0.5;

/**
 * The coordinates the shading bands and the contours follow (ticket
 * 0542): |w| and arg w (the families `mag` and `phase`), or re w and im w
 * (`re` and `im`).
 */
export type Coordinates = 'polar' | 'cartesian';
/**
 * What fills the plane under the contours: nothing (the lines alone),
 * one color (`setFillColor`) or the cell's color expression,
 * `versiera_fill_color` (ticket 1317), whose undefined pixels are not
 * drawn (D40 C7, ticket 2071). A complex field's default fill, the phase
 * wheel, is a color expression (ticket 2062). The codes are the shader's
 * (0, the renderer's own wheel, and 2 and 3, a part through a colormap,
 * are gone: tickets 2071 and 1314).
 */
export type Fill = 'none' | 'flat' | 'expression';
const FILL_CODE: Record<Fill, number> = {
  none: 1,
  flat: 4,
  expression: 5,
};

/**
 * One contour family's uniforms (D58 P8, ticket 2274): its color and
 * halo color (RGBA 0..1), its width and halo width in CSS px, its
 * opacity, and the least distance between its finest lines, CSS px.
 */
export interface ContourStyle {
  color: readonly number[];
  width: number;
  opacity: number;
  haloWidth: number;
  haloColor: readonly number[];
  spacing: number;
}

/** A family's default uniforms (D58 P8): black, 1 px, 0.2, no halo, 2 px apart at least. */
export const CONTOUR_DEFAULT: ContourStyle = {
  color: [0, 0, 0, 1],
  width: 1,
  opacity: 0.2,
  haloWidth: 0,
  haloColor: [1, 1, 1, 1],
  spacing: CONTOUR_SPACING_DEFAULT,
};

export class DomainColoringRenderer {
  private device: GPUDevice;
  private readonly checked: CheckedPipeline;
  private uniformBuffer: GPUBuffer;
  private bindGroup: Late<GPUBindGroup> | null = null;
  private uniformData: Float32Array;
  private userUniformBuffer: GPUBuffer | null = null;
  private userBindGroup: Late<GPUBindGroup> | null = null;
  private userUniformData: Float32Array | null = null;
  private dprPx: number;
  /** The log2|f| pass (ticket 0504), from the same module. */
  private logPipeline: Asked<GPURenderPipeline> | null = null;
  private logBindGroup: Late<GPUBindGroup> | null = null;
  private userLogBindGroup: Late<GPUBindGroup> | null = null;
  private logTexture: GPUTexture;
  /**
   * The color's fitted ranges (ticket 1314): the range pass, from this
   * module's `rangeMain`, one workgroup per fit, built the first time it
   * runs; and where its numbers go in the user uniforms.
   */
  private readonly fit: RangeFit;
  private readonly fitCount: number;
  private readonly fitCopies: readonly (readonly [number, number])[];
  private module: GPUShaderModule | null = null;
  private fitPipeline: GPUComputePipeline | null = null;
  private fitGroup: GPUBindGroup | null = null;
  private userFitGroup: GPUBindGroup | null = null;
  private userEntries: readonly GPUBindGroupEntry[] = [];
  private readonly logSampler: GPUSampler;
  /** Whether the log2|f| texture is stale: its inputs changed since the last pass. */
  private logDirty = true;
  /** Whether the module compiled; until it has, no pass runs. */
  private compiled = false;
  /** The view and plot pixels the texture was last sized for. */
  private logKey = '';
  private destroyed = false;
  /** The module's source: the pick variant's is it with a pick entry (ticket 2312). */
  private source = '';
  /** The pick variant, built at the first pick drawn, and its bind groups. */
  private pickPipeline: GPURenderPipeline | null = null;
  private pickGroups: GPUBindGroup[] | null = null;
  private pick: PickBinding | null = null;
  /**
   * Settles once the device has compiled the module (ticket 0314). Until
   * it is `{ ok: true }`, drawing would invalidate the whole frame.
   */
  readonly status: Promise<CompileStatus>;

  constructor(options: DomainColoringRendererOptions) {
    this.device = options.device;
    this.dprPx = window.devicePixelRatio || 1;

    const userUniformBytes = options.userUniformBytes ?? 0;
    // A fit's numbers reach the struct by copy: with no struct there is none.
    const fitCount = userUniformBytes > 0 ? (options.fitCount ?? 0) : 0;
    const wgslFunction = options.wgslFunction ?? DEFAULT_FUNCTION;
    this.fitCount = Math.min(Math.max(Math.round(fitCount), 0), MAX_RANGE_FITS);

    // Ticket 0314: built in a validation error scope and checked; a
    // layer draws only once `status` says the module compiled.
    const wgsl = fieldShaderWgsl({
      wgslFunction,
      lines: options.lines ?? [true, true],
      fitCount: this.fitCount,
    });
    this.source = wgsl;
    const at = wgsl.indexOf(wgslFunction);
    const checked = compileChecked(this.device, {
      code: wgsl,
      label: 'domain-coloring',
      region: at >= 0 ? [at, at + wgslFunction.length] : undefined,
      createPipeline: module => {
        this.module = module;
        this.logPipeline = askRender(
          this.device,
          {
            label: 'domain-coloring-log-pipeline',
            layout: 'auto',
            vertex: { module, entryPoint: 'vertexMain' },
            fragment: { module, entryPoint: 'logMain', targets: [{ format: 'rg16float' }] },
            primitive: { topology: 'triangle-list' },
            depthStencil: null,
          },
          true
        );
        return askRender(
          this.device,
          {
            label: 'domain-coloring-pipeline',
            layout: 'auto',
            vertex: { module, entryPoint: 'vertexMain' },
            fragment: {
              module,
              entryPoint: 'fragmentMain',
              // Source-over, for `opacity` (ticket 0400); opaque at 1.
              targets: [
                {
                  format: options.format,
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
            primitive: { topology: 'triangle-list' },
          },
          true
        );
      },
    });
    this.checked = checked;
    this.status = checked.status;
    void this.status.then(s => {
      this.compiled = s.ok;
      this.logDirty = true;
      if (s.ok && this.fitActive) this.fit.refit();
    });

    this.fitCopies = this.fitCount > 0 ? (options.fitCopies ?? []) : [];
    this.fit = new RangeFit({
      device: this.device,
      label: 'domain-coloring',
      onRefit: options.onRefit,
      encode: pass => this.encodeFit(pass),
      count: Math.max(this.fitCount, 1),
      copies: () =>
        this.userUniformBuffer
          ? { target: this.userUniformBuffer, pairs: this.fitCopies }
          : undefined,
    });

    this.uniformBuffer = this.device.createBuffer({
      label: 'domain-coloring-uniforms',
      size: DC_UNIFORMS.floats * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.uniformData = new Float32Array(DC_UNIFORMS.floats);
    writeIdentity(this.uniformData, AT.viewInverse);
    // Sane defaults
    this.uniformData[AT.pixelRatio] = this.dprPx;
    this.uniformData[AT.shadingStrength] = SHADING_STRENGTH_DEFAULT;
    this.uniformData[AT.shadingExponent] = SHADING_EXPONENT_DEFAULT;
    this.uniformData[AT.opacity] = 1;
    this.uniformData.set([0, 0, 0, 1], AT.fillColor);
    this.uniformData[AT.fadeK] = this.uniformData[AT.fadeK + 1] = 1; // strength 0.5
    this.uniformData[AT.fadeExtent] = FADE_EXTENT_DEFAULT;
    this.uniformData[AT.octaveSteps] = OCTAVE_STEPS_DEFAULT;
    this.uniformData[AT.octaveCount] = OCTAVE_COUNT_DEFAULT;
    // Faint black lines over the fill: the polar grid.
    this.writeContour(0, CONTOUR_DEFAULT);
    this.writeContour(1, CONTOUR_DEFAULT);
    this.uniformData[AT.dataHi] = this.uniformData[AT.dataHi + 1] = 1;
    this.uniformData[AT.logHi] = this.uniformData[AT.logHi + 1] = 1;

    this.logSampler = this.device.createSampler({
      label: 'domain-coloring-log',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.logTexture = this.createLogTexture(1, 1);

    // An invalid pipeline makes these invalid too; the scope keeps that
    // out of the console, and `status` has already said why.
    this.device.pushErrorScope('validation');
    this.bindLog();
    if (this.logPipeline) {
      this.logBindGroup = this.groupOf(() => this.logPipeline!.value, 0, [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
      ]);
    }
    this.flushUniforms();

    if (userUniformBytes > 0) {
      this.userUniformBuffer = this.device.createBuffer({
        label: 'domain-coloring-user-uniforms',
        size: userUniformBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.userUniformData = new Float32Array(userUniformBytes / 4);
      this.bindUser(options.userTextures ?? []);
    }
    void Promise.resolve(this.device.popErrorScope()).catch(() => {});
  }

  private createLogTexture(width: number, height: number): GPUTexture {
    return this.device.createTexture({
      label: 'domain-coloring-log',
      size: { width, height },
      format: 'rg16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }

  /** Bind group `index` of `pipeline` over these entries, made when it is first used: once the module compiled. */
  private groupOf(
    pipeline: () => GPURenderPipeline,
    index: number,
    entries: GPUBindGroupEntry[]
  ): Late<GPUBindGroup> {
    return new Late(() =>
      this.device.createBindGroup({ layout: pipeline().getBindGroupLayout(index), entries })
    );
  }

  /** The draw's group 0: the uniforms and the log2|f| texture. */
  private bindLog(): void {
    this.pickGroups = null;
    this.bindGroup = this.groupOf(() => this.checked.ready!, 0, [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: this.logTexture.createView() },
      { binding: 2, resource: this.logSampler },
    ]);
  }

  /** Bind the user struct and these lookup textures (ticket 0059): a bind group, no pipeline. */
  setUserTextures(textures: readonly GPUBindGroupEntry[]): void {
    this.device.pushErrorScope('validation');
    this.bindUser(textures);
    void Promise.resolve(this.device.popErrorScope()).catch(() => {});
    this.logDirty = true;
  }

  private bindUser(textures: readonly GPUBindGroupEntry[]): void {
    if (!this.userUniformBuffer) return;
    const entries = [{ binding: 0, resource: { buffer: this.userUniformBuffer } }, ...textures];
    this.userEntries = entries;
    this.pickGroups = null;
    if (this.fitPipeline) {
      this.userFitGroup = this.device.createBindGroup({
        layout: this.fitPipeline.getBindGroupLayout(1),
        entries,
      });
    }
    this.userBindGroup = this.groupOf(() => this.checked.ready!, 1, entries);
    if (this.logPipeline) {
      this.userLogBindGroup = this.groupOf(() => this.logPipeline!.value, 1, entries);
    }
  }

  /**
   * Write the user-uniform struct's `f32` fields in order: `values[k]`
   * lands at byte offset `4 * k`. A uniform write only; no shader or
   * pipeline is built. The log2|f| texture is redrawn on the next view.
   */
  setUserUniforms(values: ArrayLike<number>, refit = true): void {
    if (!this.userUniformBuffer || !this.userUniformData) return;
    const data = this.userUniformData;
    const n = Math.min(values.length, data.length);
    for (let k = 0; k < n; k++) data[k] = values[k];
    this.device.queue.writeBuffer(this.userUniformBuffer, 0, data);
    this.logDirty = true;
    // A slider changed the field: the fitted ranges refit at once, and the
    // pass copies its numbers over the ones just written. A write that
    // only follows the view (tables re-baked) passes false: the view's
    // refit waits for it to settle (ticket 0433), and the last fit's
    // numbers are copied back over the evaluator's (ticket 1314).
    if (!this.fitActive) return;
    if (refit || !this.fit.hasFit) this.fit.refit();
    else this.fit.recopy();
  }

  /**
   * Whether the color has a fitted range, so the range pass runs (ticket
   * 1314). Otherwise nothing is fitted: a color with no fit, or with its
   * ends written, costs nothing.
   */
  private get fitActive(): boolean {
    return this.fitCount > 0;
  }

  /** Whether an auto range will change without a new input: a refit held for the view. */
  get fitBusy(): boolean {
    return this.fitActive && this.fit.busy;
  }

  /** Each fitted range now, read back once (`RangeFit.readOnce`). */
  async readRanges(): Promise<[number, number][] | null> {
    return this.fitActive ? this.fit.readOnce() : null;
  }

  /** Make a held refit due now; the next `setViewport` runs it. Tests use it. */
  settleFit(): void {
    this.fit.settleNow();
  }

  /**
   * The range pass's commands, or false with nothing to fit. Its
   * pipeline comes from the compiled module the first time it is
   * needed, with the renderer's first fit, never by a slider (which
   * cannot change the module).
   */
  private encodeFit(pass: GPUComputePassEncoder): boolean {
    if (!this.compiled || !this.module || this.destroyed || !this.fitActive) return false;
    if (!this.fitPipeline) {
      this.device.pushErrorScope('validation');
      this.fitPipeline = this.device.createComputePipeline({
        label: 'domain-coloring-range-pipeline',
        layout: 'auto',
        compute: { module: this.module, entryPoint: 'rangeMain' },
      });
      this.fitGroup = this.device.createBindGroup({
        layout: this.fitPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuffer } },
          { binding: 3, resource: { buffer: this.fit.buffer } },
        ],
      });
      if (this.userUniformBuffer) {
        this.userFitGroup = this.device.createBindGroup({
          layout: this.fitPipeline.getBindGroupLayout(1),
          entries: this.userEntries,
        });
      }
      void Promise.resolve(this.device.popErrorScope()).catch(() => {});
    }
    pass.setPipeline(this.fitPipeline);
    if (this.fitGroup) pass.setBindGroup(0, this.fitGroup);
    if (this.userFitGroup) pass.setBindGroup(1, this.userFitGroup);
    return true;
  }

  /** Device pixels per CSS pixel, for the next `setViewport`. */
  setPixelRatio(dpr: number): void {
    if (!(dpr > 0)) return;
    this.dprPx = dpr;
    this.uniformData[AT.pixelRatio] = dpr;
  }

  /**
   * Called every frame, before the frame's pass: sets the view and, if
   * anything it depends on changed, redraws the log2|f| texture, which
   * the queue then orders before the frame's draw (ticket 0504).
   */
  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    this.uniformData.set(clipToDataInverse(viewport, rect, cssWidth, cssHeight), AT.viewInverse);
    const [x0, x1] = viewport.xRange;
    const [y0, y1] = viewport.yRange;
    this.uniformData.set([x0, y0, x1, y1], AT.dataLo);

    // The texture covers the view plus the local fade's radius, at
    // LOG_SCALE of the plot's pixels, capped at LOG_MAX_SIDE a side.
    const radius = 0.5 * this.uniformData[AT.fadeExtent] * Math.hypot(x1 - x0, y1 - y0);
    const lo = [x0 - radius, y0 - radius];
    const hi = [x1 + radius, y1 + radius];
    const side = (px: number, span: number, padded: number): number =>
      Math.max(
        1,
        Math.min(LOG_MAX_SIDE, Math.ceil(((px * this.dprPx * LOG_SCALE) / span) * padded))
      );
    const w = side(rect.width, x1 - x0, hi[0] - lo[0]);
    const h = side(rect.height, y1 - y0, hi[1] - lo[1]);
    const key = [lo[0], lo[1], hi[0], hi[1], w, h].join();
    if (key !== this.logKey) {
      this.logKey = key;
      this.uniformData.set(lo, AT.logLo);
      this.uniformData.set(hi, AT.logHi);
      this.logDirty = true;
      if (w !== this.logTexture.width || h !== this.logTexture.height) {
        this.logTexture.destroy();
        this.logTexture = this.createLogTexture(w, h);
        this.device.pushErrorScope('validation');
        this.bindLog();
        void Promise.resolve(this.device.popErrorScope()).catch(() => {});
      }
    }
    this.flushUniforms();
    if (this.logDirty) this.drawLog();
    // The fitted ranges: held while the view moves (tickets 0433, 1314).
    if (this.fitActive) this.fit.view([x0, y0, x1, y1]);
  }

  /**
   * Whether either side fades, which reads the texture. With no fill
   * (`"color": "none"`) nothing is faded, so the pass is skipped (ticket
   * 0506). Every other fill reads it (D40 C13).
   */
  private get usesLog(): boolean {
    const m = this.uniformData;
    const fill = m[AT.fill] !== 1;
    return (m[AT.fadeK] > 0 || m[AT.fadeK + 1] > 0) && m[AT.fadeExtent] > 0 && fill;
  }

  /** Redraw the log2|f| texture (ticket 0504). */
  private drawLog(): void {
    if (!this.compiled || !this.logPipeline || !this.logBindGroup || this.destroyed) return;
    this.logDirty = false;
    if (!this.usesLog) return;
    const encoder = this.device.createCommandEncoder({ label: 'domain-coloring-log' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.logTexture.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.logPipeline.value);
    pass.setBindGroup(0, this.logBindGroup.value);
    if (this.userLogBindGroup) pass.setBindGroup(1, this.userLogBindGroup.value);
    pass.draw(3, 1, 0, 0);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  /**
   * The fades (D58 P8, ticket 2275): `zero` darkens towards zeros,
   * `pole` lightens towards poles. Each strength in [0, 1] maps to
   * s / (1 - s), the scale of ticket 0500's sharpness, so 0.5 is the
   * default, 0 no fade on that side, 1 a hard edge, and equal steps
   * from 0.5 scale it by equal factors. `extent` in [0, 1] sets the
   * local fade's radius: 0.5 * extent of the view's diagonal (tickets
   * 0503, 0504). Uniform writes; the texture is redrawn on the next
   * view if the radius changed or a side turned on.
   */
  setFade(
    zero = FADE_STRENGTH_DEFAULT,
    pole = FADE_STRENGTH_DEFAULT,
    extent = FADE_EXTENT_DEFAULT
  ): void {
    const before = this.usesLog;
    const e = Number.isFinite(extent) ? Math.min(Math.max(extent, 0), 1) : FADE_EXTENT_DEFAULT;
    this.uniformData[AT.fadeExtent] = e;
    const k = (strength: number): number => {
      const s = Number.isFinite(strength)
        ? Math.min(Math.max(strength, 0), 1)
        : FADE_STRENGTH_DEFAULT;
      return s >= 1 ? FADE_K_MAX : Math.min(s / (1 - s), FADE_K_MAX);
    };
    this.uniformData[AT.fadeK] = k(zero);
    this.uniformData[AT.fadeK + 1] = k(pole);
    this.flushUniforms();
    // The radius is in the texture's key, so a new extent resizes it.
    if (this.usesLog && !before) this.logDirty = true;
  }

  /**
   * `complex-field-shading-strength` (D58 P8, ticket 2273): 0 none, no upper
   * limit, as the lightness is clamped. A uniform.
   */
  setShadingStrength(v: number): void {
    this.uniformData[AT.shadingStrength] = Number.isFinite(v)
      ? Math.max(0, v)
      : SHADING_STRENGTH_DEFAULT;
    this.flushUniforms();
  }
  /**
   * `complex-field-shading-exponent` (ticket 2273): the bands' profile,
   * 1 a linear ramp, above 0 (smaller is held at `SHADING_EXPONENT_MIN`).
   * A uniform.
   */
  setShadingExponent(v: number): void {
    this.uniformData[AT.shadingExponent] = Number.isFinite(v)
      ? Math.max(SHADING_EXPONENT_MIN, v)
      : SHADING_EXPONENT_DEFAULT;
    this.flushUniforms();
  }
  /** The cell's opacity (ticket 0400); a per-pixel one multiplies it in the shader. */
  setOpacity(v: number): void {
    this.uniformData[AT.opacity] = v;
    this.flushUniforms();
  }

  /**
   * The coordinates of the shading and the contours, and the fill
   * (tickets 0493, 0542): uniforms, no rebuild.
   */
  setGrid(coordinates: Coordinates, fill: Fill): void {
    const before = this.usesLog;
    this.uniformData[AT.gridMode] = coordinates === 'cartesian' ? 1 : 0;
    // An unknown fill (a caller outside the types) draws the lines alone.
    this.uniformData[AT.fill] = FILL_CODE[fill] ?? FILL_CODE.none;
    this.flushUniforms();
    if (this.usesLog && !before) this.logDirty = true;
  }

  /**
   * A flat fill's color (ticket 1317): sRGB 0..1 and an alpha that thins
   * the fill as `fillOpacity` does. Read with the fill "flat" only: a
   * color expression's undefined pixels are not drawn (D40 C7, ticket
   * 2071). A uniform write.
   */
  setFillColor(rgba: readonly number[]): void {
    const c = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v : d);
    this.uniformData.set(
      [c(rgba[0], 0), c(rgba[1], 0), c(rgba[2], 0), c(rgba[3], 1)],
      AT.fillColor
    );
    this.flushUniforms();
  }

  /**
   * The two contour families the coordinates pick (D58 P8, ticket 2274):
   * the first (`mag` or `re`) and the second (`phase` or `im`), and the
   * octaves all four and the shading share: `steps` floored, at least 2,
   * `count` rounded into 1..`DC_MAX_OCTAVES`. Uniform writes; a family's
   * per-pixel expressions are in the module.
   */
  setContours(a: ContourStyle, b: ContourStyle, steps: number, count: number): void {
    const st = Number.isFinite(steps) ? Math.max(2, Math.floor(steps)) : OCTAVE_STEPS_DEFAULT;
    const n = Number.isFinite(count) ? Math.round(count) : OCTAVE_COUNT_DEFAULT;
    this.uniformData[AT.octaveSteps] = st;
    this.uniformData[AT.octaveCount] = Math.min(DC_MAX_OCTAVES, Math.max(1, n));
    this.writeContour(0, a, st);
    this.writeContour(1, b, st);
    this.flushUniforms();
  }

  private writeContour(j: 0 | 1, c: ContourStyle, steps = OCTAVE_STEPS_DEFAULT): void {
    const ch = (v: number | undefined, d: number) =>
      v !== undefined && Number.isFinite(v) ? v : d;
    const rgba = (v: readonly number[], d: readonly number[]) =>
      [0, 1, 2, 3].map(i => Math.min(1, Math.max(0, ch(v[i], d[i]))));
    const at = AT.contours + j * DC_CONTOUR.floats;
    const spacing = Math.max(1, ch(c.spacing, CONTOUR_SPACING_DEFAULT));
    const u = this.uniformData;
    u.set(rgba(c.color, CONTOUR_DEFAULT.color), at + DC_CONTOUR.at.color);
    u.set(rgba(c.haloColor, CONTOUR_DEFAULT.haloColor), at + DC_CONTOUR.at.haloColor);
    u[at + DC_CONTOUR.at.width] = Math.max(0, ch(c.width, 1));
    u[at + DC_CONTOUR.at.opacity] = Math.min(
      1,
      Math.max(0, ch(c.opacity, CONTOUR_DEFAULT.opacity))
    );
    u[at + DC_CONTOUR.at.haloWidth] = Math.max(0, ch(c.haloWidth, 0));
    // The sums' density (ticket 2673): the finest octave appears where
    // its lines are the spacing apart, and is full where they are
    // steps times that. 1 is the classic one (ticket 0507).
    u[at + DC_CONTOUR.at.spacingScale] = (spacing / DENSITY_SPACING) * (steps / DENSITY_STEPS);
  }

  private flushUniforms(): void {
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);
  }

  draw(pass: GPURenderPassEncoder): void {
    const pipeline = this.checked.ready;
    if (!this.bindGroup || !pipeline) return;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.bindGroup.value);
    if (this.userBindGroup) pass.setBindGroup(1, this.userBindGroup.value);
    pass.draw(3, 1, 0, 0);
  }

  /**
   * Draw the field into the pick target (D59 P1, ticket 2312), as
   * `entry`: the pixels it colors. Built at the first call, once the
   * module has compiled.
   */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.bindGroup || !this.compiled || this.destroyed) return;
    const device = this.device;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: 'domain-coloring-pick',
        code: pickEntry(
          this.source + pickWgsl(2),
          'fragmentMain',
          'pickIn',
          '0u',
          `${PICK_CLASS.fill}u`
        ),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: 'domain-coloring-pick-pipeline',
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-list' },
      });
    }
    const pipeline = this.pickPipeline;
    this.pickGroups ??= [
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.uniformBuffer } },
          { binding: 1, resource: this.logTexture.createView() },
          { binding: 2, resource: this.logSampler },
        ],
      }),
      ...(this.userUniformBuffer
        ? [
            device.createBindGroup({
              layout: pipeline.getBindGroupLayout(1),
              entries: this.userEntries,
            }),
          ]
        : // An empty group 1: group 2 follows it.
          [device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [] })]),
    ];
    this.pick ??= new PickBinding(device);
    pass.setPipeline(pipeline);
    this.pickGroups.forEach((g, i) => pass.setBindGroup(i, g));
    pass.setBindGroup(2, this.pick.bindGroup(pipeline.getBindGroupLayout(2), entry));
    pass.draw(3, 1, 0, 0);
  }

  destroy(): void {
    this.pick?.destroy();
    this.destroyed = true;
    this.fit.destroy();
    this.logTexture.destroy();
    this.uniformBuffer.destroy();
    this.userUniformBuffer?.destroy();
  }
}
