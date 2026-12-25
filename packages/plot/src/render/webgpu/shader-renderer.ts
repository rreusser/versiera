/**
 * The renderer for a shader cell's module (ADR D31 §3–§4, ticket 0068).
 *
 * The module comes whole from math's codegen (`gpu-shader` stage): the
 * `View` struct at `@group(0)`, the cell's `Inputs` at `@group(1)`, a
 * vertex stage that draws a 4-vertex triangle strip over the visible
 * data range, and a fragment stage returning
 * `mainImage(fragCoord, p) * view.opacity`.
 * This class owns the GPU side only: the pipeline, built and checked
 * once per module (`compileChecked`, ticket 0314), the `View` buffer,
 * written on every view change, and the `Inputs` buffer, written with
 * the evaluator's packed bytes. Neither write builds a module or a
 * pipeline (ticket 0248).
 *
 * Output is premultiplied RGBA, blended `one, one-minus-src-alpha` over
 * what is already drawn (D31 §4): opaque color hides what is below,
 * `vec4f(0)` leaves it untouched.
 */

import type { Viewport, PlotRect } from '../viewport.js';
import { dataToClipMatrix } from '../viewport.js';
import { compileChecked, type CheckedPipeline, type CompileStatus } from './shader-check.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickEntry, pickWgsl } from './pick.js';
import { askRender, Late } from './ask-pipeline.js';

export interface ShaderRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** The generated module. */
  module: string;
  /** Its vertex and fragment entry points. */
  vertexEntry: string;
  fragmentEntry: string;
  /**
   * Bytes of the `View` struct at `@group(0) @binding(0)`: math's
   * `SHADER_VIEW_BYTES`, passed in so the renderer imports no math
   * (ticket 0079).
   */
  viewBytes: number;
  /** Bytes of the `Inputs` struct at `@group(1) @binding(0)`; 0 when there is none. */
  inputBytes: number;
  /** Names the GPU objects, for error messages and capture tools: the cell id. */
  label: string;
  /** Where the cell's own text sits in `module`, for mapping compile messages. */
  userText?: [number, number];
}

export class ShaderRenderer {
  private readonly device: GPUDevice;
  private readonly checked: CheckedPipeline;
  private readonly viewBuffer: GPUBuffer;
  private readonly viewData: Float32Array;
  private readonly viewGroup: Late<GPUBindGroup>;
  private readonly inputBuffer: GPUBuffer | null = null;
  private readonly inputGroup: Late<GPUBindGroup> | null = null;
  /** Settles once the device has compiled the module; nothing is drawn before. */
  readonly status: Promise<CompileStatus>;
  private readonly options: ShaderRendererOptions;
  /** The pick variant (ticket 2312), built at the first pick after the module compiled. */
  private pickPipeline: GPURenderPipeline | null = null;
  private pickGroups: GPUBindGroup[] | null = null;
  private pick: PickBinding | null = null;

  constructor(options: ShaderRendererOptions) {
    const device = (this.device = options.device);
    this.viewData = new Float32Array(options.viewBytes / 4);
    const checked = compileChecked(device, {
      code: options.module,
      label: `shader-cell:${options.label}`,
      region: options.userText,
      createPipeline: module =>
        askRender(
          device,
          {
            label: `shader-cell-pipeline:${options.label}`,
            layout: 'auto',
            vertex: { module, entryPoint: options.vertexEntry },
            fragment: {
              module,
              entryPoint: options.fragmentEntry,
              targets: [
                {
                  format: options.format,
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
    this.checked = checked;
    this.status = checked.status;
    this.options = options;

    this.viewData[VIEW_OPACITY] = 1;
    this.viewBuffer = device.createBuffer({
      label: `shader-cell-view:${options.label}`,
      size: options.viewBytes,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    // Made when the cell is first drawn, so never with a failed pipeline,
    // whose bind group layouts are invalid too.
    const group = (index: number, buffer: GPUBuffer) =>
      new Late(() =>
        device.createBindGroup({
          layout: this.checked.ready!.getBindGroupLayout(index),
          entries: [{ binding: 0, resource: { buffer } }],
        })
      );
    this.viewGroup = group(0, this.viewBuffer);
    if (options.inputBytes > 0) {
      this.inputBuffer = device.createBuffer({
        label: `shader-cell-inputs:${options.label}`,
        size: options.inputBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.inputGroup = group(1, this.inputBuffer);
    }
  }

  /** The `View` geometry for the current viewport (D31 §2). */
  setView(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number, dpr: number) {
    const m = dataToClipMatrix(viewport, rect, cssWidth, cssHeight);
    const d = this.viewData;
    d.set(m, 0);
    // dataToClip is a scale and a translation, so its inverse is too.
    const [sx, sy, tx, ty] = [m[0], m[5], m[12], m[13]];
    d.fill(0, 16, 32);
    d[16] = 1 / sx;
    d[21] = 1 / sy;
    d[26] = 1;
    d[28] = -tx / sx;
    d[29] = -ty / sy;
    d[31] = 1;
    d[32] = viewport.xRange[0];
    d[33] = viewport.yRange[0];
    d[34] = viewport.xRange[1];
    d[35] = viewport.yRange[1];
    d[36] = rect.width * dpr;
    d[37] = rect.height * dpr;
    this.flushView();
  }

  setOpacity(opacity: number): void {
    this.viewData[VIEW_OPACITY] = opacity;
    this.flushView();
  }

  /** The evaluator's packed `Inputs` bytes. A buffer write only. */
  setInputs(bytes: ArrayBuffer): void {
    if (!this.inputBuffer) return;
    // Float32Array views the bytes, it does not convert: `u32` fields keep their bits.
    this.device.queue.writeBuffer(this.inputBuffer, 0, new Float32Array(bytes));
  }

  draw(pass: GPURenderPassEncoder): void {
    const pipeline = this.checked.ready;
    if (!pipeline) return;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.viewGroup.value);
    if (this.inputGroup) pass.setBindGroup(1, this.inputGroup.value);
    pass.draw(4);
  }

  /**
   * Draw the cell into the pick target (D59 P1, ticket 2312), as
   * `entry`: the pixels its `mainImage` gives an alpha, a fill.
   */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.checked.ready) return;
    const device = this.device;
    const options = this.options;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: `shader-cell-pick:${options.label}`,
        code: pickEntry(
          options.module + pickWgsl(2),
          options.fragmentEntry,
          'pickIn',
          '0u',
          `${PICK_CLASS.fill}u`
        ),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: `shader-cell-pick-pipeline:${options.label}`,
        layout: 'auto',
        vertex: { module, entryPoint: options.vertexEntry },
        fragment: { module, entryPoint: options.fragmentEntry, targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-strip' },
      });
    }
    const pipeline = this.pickPipeline;
    this.pickGroups ??= [
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.viewBuffer } }],
      }),
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(1),
        entries: this.inputBuffer ? [{ binding: 0, resource: { buffer: this.inputBuffer } }] : [],
      }),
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
    this.inputBuffer?.destroy();
  }

  private flushView(): void {
    this.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData);
  }
}

/** `view.opacity`'s float index: after 2 × 16 floats of matrices and 3 × vec2f. */
const VIEW_OPACITY = 38;
