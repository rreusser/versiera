/**
 * WebGPU device + canvas configuration.
 *
 * Encapsulates the boilerplate of requesting an adapter, asking for a
 * device, and configuring a canvas's WebGPU context with the
 * preferred format. Returns a small `WebGPUContext` object that
 * downstream renderers consume.
 */

export interface WebGPUContext {
  device: GPUDevice;
  context: GPUCanvasContext;
  /** Preferred swap-chain format (e.g. 'bgra8unorm') */
  format: GPUTextureFormat;
  canvas: HTMLCanvasElement;
}

export class WebGPUNotSupportedError extends Error {
  constructor(reason: string) {
    super(`WebGPU not available: ${reason}`);
    this.name = 'WebGPUNotSupportedError';
  }
}

/** The slice of `Navigator` that {@link isWebGPUSupported} reads. */
export interface WebGPUNavigator {
  gpu?: Pick<GPU, 'requestAdapter'> | null;
}

/**
 * Whether this environment can run a `Plot`: `navigator.gpu` exists
 * and an adapter can be requested. Never throws; resolves `false` on
 * any failure. Call it before `Plot.create` to choose between the plot
 * and a fallback message (ticket 0131):
 *
 *     if (await isWebGPUSupported()) await Plot.create(el);
 *     else el.textContent = 'This plot needs a browser with WebGPU.';
 *
 * `Plot.create` can still throw `WebGPUNotSupportedError` (the adapter
 * can be lost between the check and the call), so keep a `catch` too.
 *
 * @param nav - the navigator to inspect; defaults to the global one.
 *   Tests pass a stub.
 */
export async function isWebGPUSupported(
  nav: WebGPUNavigator | undefined = globalThis.navigator as WebGPUNavigator | undefined
): Promise<boolean> {
  try {
    if (!nav || !nav.gpu) return false;
    return (await nav.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

/**
 * Initialize WebGPU for a canvas. Throws `WebGPUNotSupportedError`
 * with a clear message when the browser/environment can't run WebGPU,
 * so callers can render a fallback message instead of a blank canvas.
 */
export async function initWebGPU(canvas: HTMLCanvasElement): Promise<WebGPUContext> {
  if (!('gpu' in navigator) || !navigator.gpu) {
    throw new WebGPUNotSupportedError(
      'navigator.gpu is undefined (use a WebGPU-capable browser, e.g. Chrome 113+ or Safari 18+)'
    );
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new WebGPUNotSupportedError('no adapter available (GPU may be disabled)');
  }
  // A device has the default limit (8192) unless it asks for the adapter's,
  // and a canvas wider than it draws nothing (ticket 2606).
  const { maxTextureDimension2D } = adapter.limits;
  const device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D } });
  const context = canvas.getContext('webgpu');
  if (!context) {
    device.destroy();
    throw new WebGPUNotSupportedError('canvas.getContext("webgpu") returned null');
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: 'premultiplied',
  });
  return { device, context, format, canvas };
}

/**
 * Release what {@link initWebGPU} made (ticket 0760): unconfigure the
 * canvas context and destroy the device, so `device.lost` resolves with
 * reason `'destroyed'` and every buffer and texture made on it is freed
 * now, not when the collector finds it. Work already submitted is the
 * last; nothing may be submitted after.
 */
export function releaseWebGPU(gpu: WebGPUContext): void {
  gpu.context.unconfigure();
  gpu.device.destroy();
}

/**
 * Device pixels per CSS pixel for a canvas of this CSS size: the
 * screen's, or less where the canvas would pass `most` device pixels a
 * side, the largest texture the device has (ticket 2606). Past it
 * nothing is drawn.
 */
export function canvasPixelRatio(cssWidth: number, cssHeight: number, most = Infinity): number {
  return Math.min(window.devicePixelRatio || 1, most / Math.max(cssWidth, cssHeight, 1));
}

/**
 * Resize a WebGPU-configured canvas to its CSS size at `dpr` device
 * pixels per CSS pixel, the screen's by default. `canvasPixelRatio` gives
 * one that fits the device's largest texture. Returns the CSS size and
 * the ratio, so callers can compute layout-relative coordinates.
 */
export function resizeCanvas(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  dpr: number = window.devicePixelRatio || 1
): { cssWidth: number; cssHeight: number; dpr: number } {
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  // Every frame asks. Writing the size the canvas already has is not free:
  // 0.1 ms a frame in Chrome (ticket 2722).
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return { cssWidth, cssHeight, dpr };
}
