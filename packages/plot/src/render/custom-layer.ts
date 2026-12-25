/**
 * Custom layer escape hatch (ADR D14): "no shaders in the spec; full
 * shaders in a layer."
 *
 * `plot.attachLayer(options)` straps user-written rendering onto a
 * declaratively-configured plot. The user's frame callback receives
 * the raw render pass plus the interaction-synced view — the library
 * keeps handling canvas/device lifecycle, axes, interactions, and
 * scheduling. Custom layers never participate in spec reconciliation;
 * `plot.set(...)` cannot create, destroy, or reorder them.
 */

import type { RenderLayer, PlotServices, FrameContext } from './layer.js';
import { ZOrder } from './layer.js';
import type { View } from './view.js';

/**
 * When a custom layer re-renders:
 *  - `'reactive'` (default): only when the plot renders anyway — view
 *    changes (pan/zoom/resize), spec updates, or an explicit
 *    `invalidate()`.
 *  - `'continuous'`: every animation frame while attached (for
 *    time-driven visuals). The plot keeps a rAF loop alive as long as
 *    at least one attached layer is continuous.
 */
export type CustomLayerRenderMode = 'reactive' | 'continuous';

/** Setup context passed once to `init`. */
export interface CustomLayerContext {
  device: GPUDevice;
  format: GPUTextureFormat;
  view: View;
  /** Full shared services (device, format, text renderer) for advanced use. */
  services: PlotServices;
}

/** Per-frame context passed to `frame`. */
export interface CustomLayerFrame extends FrameContext {
  pass: GPURenderPassEncoder;
  view: View;
  /**
   * Data-space → clip-space column-major mat4 for the current view,
   * already synced with pan/zoom. Equal to `view.dataToClipMatrix()`.
   */
  viewMatrix: Float32Array;
  /** `performance.now()` at draw time — for continuous-mode animation. */
  time: number;
}

export interface CustomLayerOptions {
  /**
   * Draw order among all layers. Built-in chrome sits at
   * `ZOrder.AxesBackground` (100) / `AxesForeground` (900) /
   * `Labels` (1000); declarative data layers at `ZOrder.Data` (500).
   * Default: `ZOrder.Data + 10` (just above declarative data). Cells
   * share `ZOrder.Data`, the first cell on top (ADR D39); of two
   * attached layers with the same `zOrder`, the later attached is on top.
   */
  zOrder?: number;
  /** Scissor the draw to the plot rect (default true, like data layers). */
  clipToPlotRect?: boolean;
  /** Initial render mode. Default `'reactive'`. */
  render?: CustomLayerRenderMode;
  /**
   * GPU setup (pipelines, buffers). Called once, and again with a new
   * device if the GPU's is lost, after `destroy`.
   */
  init?: (ctx: CustomLayerContext) => void;
  /** Draw. Called with the shared render pass each time the plot renders. */
  frame: (frame: CustomLayerFrame) => void;
  /** Dispose GPU resources. Called on `detach()` and `plot.destroy()`, and before `init` runs again. */
  destroy?: () => void;
  /**
   * True while the layer has work in flight that will change what it
   * draws: a font or texture loading, an image decoding, a pipeline
   * compiling. `plot.whenIdle()` waits while it is true (ticket 0557),
   * so a screenshot is not taken before the layer has drawn. Call
   * `invalidate()` when the work lands. Absent is never busy.
   */
  busy?: () => boolean;
}

/** Handle returned by `plot.attachLayer`. */
export interface AttachedLayer {
  /** Request a re-render (reactive layers whose own inputs changed). */
  invalidate(): void;
  /** Remove the layer from the plot and dispose it. Idempotent. */
  detach(): void;
  /** Switch between reactive and continuous rendering. */
  setRenderMode(mode: CustomLayerRenderMode): void;
  readonly renderMode: CustomLayerRenderMode;
}

/**
 * Adapts CustomLayerOptions to the internal Layer contract so the Plot
 * can treat custom layers uniformly with built-in ones.
 */
export class CustomLayerAdapter implements RenderLayer {
  readonly clipToPlotRect: boolean;
  readonly zOrder: number;
  renderMode: CustomLayerRenderMode;

  private options: CustomLayerOptions;
  private view: View;
  private now: () => number;

  constructor(
    options: CustomLayerOptions,
    view: View,
    services: PlotServices,
    now: () => number = () => performance.now()
  ) {
    this.options = options;
    this.view = view;
    this.now = now;
    this.zOrder = options.zOrder ?? ZOrder.Data + 10;
    this.clipToPlotRect = options.clipToPlotRect ?? true;
    this.renderMode = options.render ?? 'reactive';
    this.init(services);
  }

  private init(services: PlotServices): void {
    const { device, format } = services;
    this.options.init?.({ device, format, view: this.view, services });
  }

  /** The plot has a new GPU device (ticket 2607): let go of the old one's resources and set up again. */
  restart(services: PlotServices): void {
    this.options.destroy?.();
    this.init(services);
  }

  setView(view: View): void {
    this.view = view;
  }

  // Spec reconciliation never reaches custom layers; nothing to update.
  update(_context: unknown): void {}

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.options.frame({
      ...frame,
      pass,
      view: this.view,
      viewMatrix: this.view.dataToClipMatrix(),
      time: this.now(),
    });
  }

  /** The layer's own `busy`, for `plot.whenIdle()` (ticket 0557). */
  busy(): boolean {
    return this.options.busy?.() ?? false;
  }

  destroy(): void {
    this.options.destroy?.();
  }
}
