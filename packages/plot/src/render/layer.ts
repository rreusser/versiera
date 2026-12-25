/**
 * The render side of the layer contract (ticket 0079): what anything
 * that draws into the plot's render pass needs, with no definition, cell
 * or math in it. The per-cell `Layer` (`declarative/layer.ts`) extends
 * `RenderLayer` with what a drawn cell adds: `update`, `rerun`, `setStyle`.
 * A custom layer (`custom-layer.ts`, ADR D14) is a `RenderLayer`.
 */

import type { View } from './view.js';
import type { TextRenderer } from './webgpu/text-renderer.js';
import type { TexTypesetter } from './tex-outline.js';

/**
 * Shared resources owned by Plot, passed to layer factories. GPU only:
 * the compiler stays with the plot (ticket 0079); layers consume a
 * compiled `CellStage` and never compile or evaluate.
 */
export interface PlotServices {
  /**
   * Whether shader cells may draw (D31 S3): `Plot.create(el, { shaders })`,
   * default true. With false a shader cell is a `plan` error.
   */
  shaders?: boolean;
  device: GPUDevice;
  format: GPUTextureFormat;
  /** Lazily-loaded MSDF text renderer; null if `Plot.create` had no atlas options. */
  text: TextRenderer | null;
  /**
   * The host's TeX typesetter (`PlotCreateOptions.tex`, D35 X2; ticket
   * 0472); absent when the plot was created without one.
   */
  tex?: TexTypesetter | null;
}

/** What the plot asks of anything it draws. */
export interface RenderLayer {
  /**
   * Called whenever the View's viewport / plotRect / dpr changes. The
   * layer recomputes any view-dependent state (matrices, tick label
   * positions). Cheap — no pipeline rebuild.
   */
  setView(view: View): void;

  /** Draw into the given pass. Plot applies scissor before/after as needed. */
  draw(pass: GPURenderPassEncoder, frame: FrameContext): void;

  /** Dispose of GPU resources. */
  destroy(): void;

  /**
   * Whether the Plot should restrict this layer's draw to the plot
   * rect via `setScissorRect`. Foreground chrome (frame, tick labels)
   * sets this to false; data layers (data lines, fields, heatmaps)
   * set true.
   */
  readonly clipToPlotRect: boolean;

  /** Draw order; smaller draws first. Built-in chrome occupies fixed slots. */
  readonly zOrder: number;

  /**
   * Draw into the pick target (D59 P1, ticket 2312): the same pixels as
   * `draw`, each holding an entry from `entries` and a member, with the
   * pick variants of the layer's renderers (`webgpu/pick.ts`). Called
   * only when something picks; a layer without it is not picked.
   */
  drawPick?(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void;
}

/**
 * The entries of a pick pass (D59 P5): what a pixel names. A layer adds
 * one for each thing it draws into the pass and draws it with the number
 * `add` returns. `kind` is what a hit names; every entry is a
 * `'drawing'` today, and something no cell draws (a curve's marked
 * roots, say) adds an entry of its own kind. `cellId` defaults to the
 * cell of the layer being drawn.
 */
export interface PickEntries {
  add(kind?: string, cellId?: string): number;
}

/** Per-frame parameters passed to `Layer.draw`. */
export interface FrameContext {
  canvasPxWidth: number;
  canvasPxHeight: number;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
}

/** Standard z-order slots used by built-in chrome. */
export const ZOrder = {
  AxesBackground: 100, // gridlines + tick marks
  Data: 500, // user-cell layers
  AxesForeground: 900, // frame
  Labels: 1000, // tick labels
} as const;
