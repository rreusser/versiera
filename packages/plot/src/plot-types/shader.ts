/**
 * shader — the layer that draws a shader cell (ADR D31, ticket 0068).
 *
 * Math's codegen turns a `gpu-shader` stage into a whole WGSL module:
 * the `View` and `Inputs` structs, the cell's text spliced in verbatim,
 * and the entry points (`compiler/shader-module.ts`). This layer hands
 * it to `ShaderRenderer` and feeds the two uniform buffers: the view on
 * every pan or zoom, and the evaluator's packed `Inputs` on every value
 * change. Neither builds a module or a pipeline: the module text is the
 * same for every value of every name it reads (ticket 0248). A new
 * pipeline is built only when the text, or the set of names, changes.
 *
 * A compile error is a `gpu` diagnostic at `cells[i].shader`, with the
 * line and column inside the cell's own text and its source range
 * (D31 §6, ticket 0314). An error in the prelude (a library bug) has no
 * range. While a new module compiles, the last good one stays on screen.
 *
 * Z-order is cell order (D31 §4): the reconciler draws data layers in
 * the order of the cells, and every shader is a premultiplied
 * `one, one-minus-src-alpha` blend over what is below it.
 */

import { ShaderRenderer } from '../render/webgpu/shader-renderer.js';
import { formatProblem } from '../render/webgpu/shader-check.js';
import { RendererSlot } from './renderer-slot.js';
import {
  NO_REPORTER,
  ZOrder,
  type CellStage,
  type FrameContext,
  type PickEntries,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { SHADER_FRAGMENT_ENTRY, SHADER_VERTEX_ENTRY, SHADER_VIEW_BYTES } from '@versiera/core';

/** The module and its layout for a shader cell's stage. */
interface ShaderCode {
  module: string;
  vertexEntry: string;
  fragmentEntry: string;
  viewBytes: number;
  inputBytes: number;
  userText?: [number, number];
}

function shaderCode(stage: CellStage): ShaderCode {
  const code = stage.code;
  if (stage.stage.kind !== 'gpu-shader' || code?.kind !== 'wgsl') {
    throw new Error(`a shader layer needs a shader cell's stage, but ${stage.drawable.reason}`);
  }
  return {
    module: code.module,
    vertexEntry: SHADER_VERTEX_ENTRY,
    fragmentEntry: SHADER_FRAGMENT_ENTRY,
    viewBytes: SHADER_VIEW_BYTES,
    inputBytes: code.uniformLayout.fields.length > 0 ? code.uniformLayout.size : 0,
    userText: code.userText,
  };
}

export class ShaderLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'shader';

  private readonly slot: RendererSlot<ShaderRenderer>;
  private module: string;
  private opacity = 1;
  private readonly services: LayerCreateContext['services'];
  private readonly cellId: string;

  constructor(ctx: LayerCreateContext) {
    this.services = ctx.services;
    this.cellId = ctx.cell.id;
    const code = shaderCode(ctx.stage);
    this.module = code.module;
    this.slot = new RendererSlot(this.createRenderer(code), {
      report: ctx.report ?? NO_REPORTER,
      // Inside the cell's text: a line of the shader and its range in
      // `cells[i].shader`. Outside it (the prelude): the message alone.
      problem: p => ({
        message: formatProblem(p, 'the shader'),
        ...(p.range ? { path: ['shader'], range: p.range } : {}),
      }),
    });
    this.applyDisplay(ctx.display);
    this.setView(ctx.view);
    this.writeInputs(ctx.stage);
  }

  setView(view: View): void {
    for (const r of this.slot.all) {
      r.setView(view.viewport, view.plotRect, view.cssWidth, view.cssHeight, view.dpr);
    }
  }

  update(context: LayerUpdateContext): void {
    if (context.stage) {
      const code = shaderCode(context.stage);
      if (code.module !== this.module) {
        const renderer = this.createRenderer(code);
        this.slot.put(renderer);
        this.module = code.module;
        renderer.setOpacity(this.opacity);
        this.setView(context.view);
      }
      this.writeInputs(context.stage);
    }
    this.applyDisplay(context.display);
  }

  rerun(stage: CellStage): void {
    this.writeInputs(stage);
  }

  busy(): boolean {
    return this.slot.compiling;
  }

  draw(pass: GPURenderPassEncoder, _frame: FrameContext): void {
    this.slot.shown?.draw(pass);
  }

  drawPick(pass: GPURenderPassEncoder, _frame: FrameContext, entries: PickEntries): void {
    this.slot.shown?.drawPick(pass, entries.add());
  }

  destroy(): void {
    this.slot.destroy();
  }

  private createRenderer(code: ShaderCode): ShaderRenderer {
    return new ShaderRenderer({
      device: this.services.device,
      format: this.services.format,
      label: this.cellId,
      module: code.module,
      vertexEntry: code.vertexEntry,
      fragmentEntry: code.fragmentEntry,
      viewBytes: code.viewBytes,
      inputBytes: code.inputBytes,
      userText: code.userText,
    });
  }

  /** The evaluator's packed `Inputs` bytes: a buffer write, nothing more. */
  private writeInputs(stage: CellStage): void {
    if (stage.code?.kind !== 'wgsl' || stage.code.uniformLayout.fields.length === 0) return;
    this.slot.current.setInputs(stage.evaluator.packUniforms(stage.stage.id));
  }

  /** `shader-opacity` (declared in `declarative/display.ts`) multiplies the output. */
  private applyDisplay(display: { [k: string]: unknown }): void {
    const opacity = display['shader-opacity'];
    if (typeof opacity !== 'number' || opacity === this.opacity) return;
    this.opacity = opacity;
    for (const r of this.slot.all) r.setOpacity(opacity);
  }
}
