/**
 * WebGPU text renderer — thin wrapper over the vendored webgpu-text.
 *
 * Hides the atlas-loading boilerplate and exposes the methods
 * downstream code actually uses (createSpan, draw). The font atlas
 * (Roboto Regular MSDF) is loaded asynchronously from the vendored
 * PNG + JSON files; pass URLs that resolve in the host's bundler
 * (Vite serves vendor/webgpu-text/roboto-regular.{png,json} directly).
 */

import {
  createGPUText,
  loadFontAtlas,
  type GPUText,
  type FontAtlas,
  type TextSpanOptions,
  type TextSpan,
} from '../../vendor/webgpu-text/main.js';

/**
 * Premultiplied over. `msdfComposite` returns premultiplied RGBA and the
 * canvas is `alphaMode: 'premultiplied'`, so glyph edges composite over
 * what is below instead of overwriting it, alpha included (ticket 0342:
 * without a blend each glyph punched a hole to the page behind the
 * canvas, a dark fringe on the dark theme).
 */
export const TEXT_BLEND: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

/** The GPUText context the renderer draws with; separate so a test can inspect it. */
export function createTextContext(
  device: GPUDevice,
  format: GPUTextureFormat,
  fontAtlas: FontAtlas
): GPUText {
  return createGPUText(device, {
    fontAtlas,
    colorTargets: { format, blend: TEXT_BLEND },
    // Anchor positions are supplied in CSS pixels (top-left origin).
    // The library's default vertexTransform is identity-on-clip, so
    // without this override pixel-space anchors land far outside the
    // clip cube and every glyph is culled. This converts pixels→clip
    // up front; the pipeline then roundtrips through screen pixels
    // for glyph layout and back to clip via vertexProjection.
    vertexTransform: /* wgsl */ `
      fn getVertex(position: vec4f) -> vec4f {
        let x = position.x / uniforms.resolution.x * 2.0 - 1.0;
        let y = 1.0 - position.y / uniforms.resolution.y * 2.0;
        return vec4f(x, y, position.z, position.w);
      }
    `,
  });
}

/**
 * A GPUText context whose spans are anchored in data units (D34 §5,
 * ticket 0466): the anchor goes through `uniforms.viewMatrix` (the
 * library's default `getVertex`) in the vertex shader, so a label moves
 * with the data in the frame the view changes, and the glyphs are laid
 * out in CSS pixels after it, so their size is constant under zoom.
 * The caller passes the data-to-clip matrix to `draw` each frame; one
 * context per drawing layer, built with the layer (one shader module
 * pair and one pipeline), never on a slider move.
 */
export function createDataTextContext(
  device: GPUDevice,
  format: GPUTextureFormat,
  fontAtlas: FontAtlas
): GPUText {
  return createGPUText(device, {
    fontAtlas,
    colorTargets: { format, blend: TEXT_BLEND },
    initialCapacity: 64,
  });
}

export interface TextRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  atlasUrl: string;
  metadataUrl: string;
}

export class TextRenderer {
  private text: GPUText;

  /**
   * Async factory. Loads the atlas and creates the GPUText context.
   */
  static async create(options: TextRendererOptions): Promise<TextRenderer> {
    const atlas: FontAtlas = await loadFontAtlas(options.device, {
      atlasUrl: options.atlasUrl,
      metadataUrl: options.metadataUrl,
    });
    const text = createTextContext(options.device, options.format, atlas);
    return new TextRenderer(text, options.device, options.format, atlas);
  }

  private constructor(
    text: GPUText,
    private readonly device: GPUDevice,
    private readonly format: GPUTextureFormat,
    private readonly atlas: FontAtlas
  ) {
    this.text = text;
  }

  /**
   * A context of its own for text anchored in data units (ticket 0466),
   * sharing this renderer's font atlas. The caller destroys it.
   */
  createDataText(): GPUText {
    return createDataTextContext(this.device, this.format, this.atlas);
  }

  /** Create a span; caller owns the lifetime via `span.destroy()`. */
  createSpan(options: TextSpanOptions): TextSpan {
    return this.text.createSpan(options);
  }

  /** Measure text at a given font size; useful for label layout. */
  measureText(s: string, fontSize?: number) {
    return this.text.measureText(s, fontSize);
  }

  /**
   * Draw all current spans into `pass`, for a canvas of `css` CSS pixels
   * (font sizes are in CSS pixels) and `px` device pixels.
   */
  draw(pass: GPURenderPassEncoder, css: [number, number], px: [number, number]): void {
    this.text.draw(pass, { resolution: css, canvasSize: px });
  }

  destroy(): void {
    this.text.destroy();
  }
}

export type { GPUText, TextSpan, TextSpanOptions } from '../../vendor/webgpu-text/main.js';
