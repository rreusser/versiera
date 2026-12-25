/**
 * WebGPU rendering primitives for the plot package.
 *
 * Public API:
 *   - initWebGPU(canvas) — async device + context init
 *   - LineRenderer       — generic 2D lines (data or pixel space)
 *   - dataToClipMatrix / pixelToClipMatrix — coordinate transforms
 *   - AxesRenderer       — frame + gridlines + tick marks
 *
 * Coming next: TextRenderer (vendored webgpu-text wrapper for tick
 * labels), HeatmapRenderer (texture-based 2D field).
 */

export {
  initWebGPU,
  isWebGPUSupported,
  canvasPixelRatio,
  resizeCanvas,
  WebGPUNotSupportedError,
  type WebGPUContext,
  type WebGPUNavigator,
} from './device.js';

export {
  LineRenderer,
  dataToClipMatrix,
  pixelToClipMatrix,
  type LineRendererOptions,
} from './data-lines.js';

export { AxesRenderer, type AxesRendererOptions, type AxesTickInfo } from './axes-renderer.js';

export {
  TextRenderer,
  type TextRendererOptions,
  type TextSpan,
  type TextSpanOptions,
} from './text-renderer.js';

export { DomainColoringRenderer, type DomainColoringRendererOptions } from './domain-coloring.js';
