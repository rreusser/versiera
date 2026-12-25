/**
 * The pick pass's target and readback (D59 P1, P2, ticket 2312).
 *
 * `capture` draws one or more groups of layers, each into the cleared
 * pick target, scissored to a window, and copies the window of each to
 * one mapped buffer: an image per group. The plot draws all its layers
 * as one group for `pick` (the whole canvas at rest, a small window
 * around the pointer while the view moves) and each layer as its own
 * group for `pickAll`.
 *
 * The target is made at the first capture, and again when the canvas
 * changes size. Nothing here exists for a plot nobody picks from.
 */

import { PICK_FORMAT } from './pick.js';

/** A rectangle of device pixels. */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A window of the pick target read back: `data[(y - rect.y) * rowWords +
 * (x - rect.x) * 2]` is pixel (x, y)'s `r` (entry * 4 + class, 0 for
 * none) and the next word its `g` (the member).
 */
export interface PickImage {
  rect: PixelRect;
  rowWords: number;
  data: Uint32Array;
}

/** Draws a group of layers into the pass, each scissored inside `window`. */
export type PickGroup = (pass: GPURenderPassEncoder, window: PixelRect) => void;

/** Bytes per pixel of `rg32uint`. */
const PIXEL_BYTES = 8;

export class PickPass {
  private readonly device: GPUDevice;
  private texture: GPUTexture | null = null;
  private view: GPUTextureView | null = null;
  /** The buffer the last whole capture is mapped from: unmapped and destroyed at the next. */
  private held: GPUBuffer | null = null;
  private destroyed = false;

  constructor(device: GPUDevice) {
    this.device = device;
  }

  /**
   * Draw each group into the target (`width` × `height`, the canvas's
   * device pixels) and read back `window` of each. `hold`: the images
   * view a buffer kept mapped until the next held capture (the plot's
   * at-rest image), instead of copies of a buffer let go at once.
   * Resolves to null when the device is lost or the pass destroyed.
   */
  async capture(
    width: number,
    height: number,
    window: PixelRect,
    groups: readonly PickGroup[],
    hold = false
  ): Promise<PickImage[] | null> {
    if (this.destroyed || groups.length === 0 || window.width <= 0 || window.height <= 0) {
      return null;
    }
    const device = this.device;
    if (!this.texture || this.texture.width !== width || this.texture.height !== height) {
      this.texture?.destroy();
      this.texture = device.createTexture({
        label: 'pick-target',
        size: [width, height],
        format: PICK_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      this.view = this.texture.createView();
    }
    const texture = this.texture;
    const rowBytes = Math.ceil((window.width * PIXEL_BYTES) / 256) * 256;
    const imageBytes = rowBytes * window.height;
    const buffer = device.createBuffer({
      label: 'pick-readback',
      size: imageBytes * groups.length,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = device.createCommandEncoder({ label: 'pick' });
    groups.forEach((draw, i) => {
      const pass = encoder.beginRenderPass({
        label: 'pick',
        colorAttachments: [
          { view: this.view!, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' },
        ],
      });
      draw(pass, window);
      pass.end();
      encoder.copyTextureToBuffer(
        { texture, origin: [window.x, window.y] },
        { buffer, offset: i * imageBytes, bytesPerRow: rowBytes, rowsPerImage: window.height },
        [window.width, window.height]
      );
    });
    device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
    } catch {
      buffer.destroy();
      return null;
    }
    if (this.destroyed) {
      buffer.destroy();
      return null;
    }
    const range = buffer.getMappedRange();
    const rowWords = rowBytes / 4;
    const images = groups.map((_, i) => {
      const view = new Uint32Array(range, i * imageBytes, imageBytes / 4);
      return { rect: { ...window }, rowWords, data: hold ? view : view.slice() };
    });
    if (hold) {
      this.release();
      this.held = buffer;
    } else {
      buffer.unmap();
      buffer.destroy();
    }
    return images;
  }

  /** Let go of the held image's buffer. */
  release(): void {
    if (!this.held) return;
    this.held.unmap();
    this.held.destroy();
    this.held = null;
  }

  destroy(): void {
    this.destroyed = true;
    this.release();
    this.texture?.destroy();
    this.texture = null;
    this.view = null;
  }
}

/** `a` ∩ `b`, or null when they do not overlap. */
export function intersectRects(a: PixelRect, b: PixelRect): PixelRect | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}
