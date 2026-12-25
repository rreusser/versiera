/**
 * `@versiera/plot/render` — the renderer on its own (vision goal 3,
 * ticket 0079).
 *
 * Everything under `src/render/` draws numbers it is given: WebGPU
 * renderers, the viewport transforms, tick placement, the `View` and its
 * interactions, and the layer contract. None of it imports `@versiera/core`
 * or the declarative side; the lint zone in `eslint.config.js` holds that.
 * Usable without a definition, a compiler or an evaluator.
 */

// WebGPU device, lines, axes, text, domain coloring.
export * from './webgpu/main.js';

// Pure view math: no GPU or DOM.
export {
  dataToCanvas,
  canvasToData,
  panViewportPx,
  zoomViewportAt,
  dataToClipMatrix64,
  type Viewport,
  type PlotRect,
} from './viewport.js';
export {
  niceTicks,
  formatTick,
  tickLabel,
  stepTicks,
  axisTicks,
  type TickResult,
} from './axes/ticks.js';

// The view the layers draw against, and the gestures that move it.
export { View } from './view.js';
export type {
  ResolvedView,
  ViewMargins,
  ViewListener,
  ViewDefinition,
  LayerExtent,
} from './view.js';
export {
  attachInteractions,
  DEFAULT_INTERACTIONS,
  type Interaction,
  type AttachOptions,
} from './interactions.js';

// The layer contract: what the plot asks of anything it draws (ADR D14).
export { ZOrder } from './layer.js';
export type { RenderLayer, PlotServices, FrameContext } from './layer.js';
export type {
  CustomLayerOptions,
  CustomLayerContext,
  CustomLayerFrame,
  CustomLayerRenderMode,
  AttachedLayer,
} from './custom-layer.js';
