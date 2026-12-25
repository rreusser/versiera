/**
 * The frame's depth buffer (ticket 2653), used as a counter and not as a
 * distance: a drawing that must not build up where it overlaps itself is
 * drawn at a depth nearer than everything before it, and only where the
 * buffer is farther. Its first fragment at a pixel claims it, the rest of
 * the drawing fails the test there, and the next drawing is nearer again.
 *
 * The depth is the viewport's (`minDepth` = `maxDepth`), so no shader or
 * uniform knows of it. Everything else draws with `FRAME_DEPTH`, which
 * neither tests nor writes.
 */

const DEPTH_FORMAT: GPUTextureFormat = 'depth16unorm';
/** The clear value, in steps of the format. */
const FARTHEST = 65535;

/** The depth state of a pipeline that draws in the frame and ignores depth. */
export const FRAME_DEPTH: GPUDepthStencilState = {
  format: DEPTH_FORMAT,
  depthWriteEnabled: false,
  depthCompare: 'always',
};

/** The depth state of a pipeline whose fragments claim their pixels (`drawOnce`). */
export const CLAIMS_DEPTH: GPUDepthStencilState = {
  format: DEPTH_FORMAT,
  depthWriteEnabled: true,
  depthCompare: 'less',
};

interface Counter {
  /** The nearest depth drawn so far, in steps. */
  nearest: number;
  width: number;
  height: number;
}

/** The passes that have a depth buffer. A pick's and a test's have none. */
const counters = new WeakMap<GPURenderPassEncoder, Counter>();

/** The frame's depth texture, as large as the canvas, and its attachment. */
export class FrameDepth {
  private texture: GPUTexture | null = null;

  constructor(private readonly device: GPUDevice) {}

  /** What a pass on a canvas of this size attaches. Its contents never leave the pass. */
  attachment(width: number, height: number): GPURenderPassDepthStencilAttachment {
    if (!this.texture || this.texture.width !== width || this.texture.height !== height) {
      this.texture?.destroy();
      this.texture = this.device.createTexture({
        label: 'frame-depth',
        size: [width, height],
        format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    return {
      view: this.texture.createView(),
      depthClearValue: 1,
      depthLoadOp: 'clear',
      depthStoreOp: 'discard',
    };
  }

  /** Count depths in `pass`, which has the attachment. */
  count(pass: GPURenderPassEncoder, width: number, height: number): void {
    counters.set(pass, { nearest: FARTHEST, width, height });
  }

  destroy(): void {
    this.texture?.destroy();
    this.texture = null;
  }
}

/**
 * Which of a drawing's pixels a pipeline draws: all, or for `drawOnce`
 * those covered whole (`core`), or the rest (`edge`).
 */
export type Part = 'all' | 'core' | 'edge';

/** The WGSL that leaves out the other part's pixels, given the coverage `cover`. */
export const partWgsl = (part: Part, cover: string): string =>
  part === 'all'
    ? ''
    : `
    if (${part === 'core' ? `${cover} < 1.0` : `${cover} <= 0.0 || ${cover} >= 1.0`}) { discard; }`;

/** The depth state of a part's pipeline. */
export const partDepth = (part: Part): GPUDepthStencilState =>
  part === 'all' ? FRAME_DEPTH : CLAIMS_DEPTH;

/** A drawing's two parts, each a draw call. */
export interface OnceParts {
  core(): void;
  edge(): void;
}

/**
 * Draw `drawings` as one so that no pixel takes it twice: their cores,
 * then their edges a step farther back, so that an edge is drawn only
 * where there is no core. False, with nothing drawn, in a pass with no
 * depth buffer or none of its depths left.
 */
export function drawOnce(pass: GPURenderPassEncoder, drawings: readonly OnceParts[]): boolean {
  const c = counters.get(pass);
  if (!c || c.nearest < 2) return false;
  const at = (step: number) => {
    const z = step / FARTHEST;
    pass.setViewport(0, 0, c.width, c.height, z, z);
  };
  at(c.nearest - 2);
  for (const d of drawings) d.core();
  at(c.nearest - 1);
  for (const d of drawings) d.edge();
  pass.setViewport(0, 0, c.width, c.height, 0, 1);
  c.nearest -= 2;
  return true;
}

/** A renderer of strokes: lines, or segments and heads. */
export interface Stroker {
  draw(pass: GPURenderPassEncoder, width: number, height: number): void;
  drawHalo(pass: GPURenderPassEncoder, width: number, height: number): void;
  /**
   * The strokes' parts, or with `halo` their halos', where they are to
   * take each pixel once; null where they build up, or draw nothing.
   */
  onceParts(
    pass: GPURenderPassEncoder,
    width: number,
    height: number,
    halo: boolean
  ): OnceParts | null;
}

/**
 * Draw the strokes of several renderers, or their halos, as one drawing
 * where each is to take a pixel once: a line and its heads, which overlap.
 */
export function drawTogether(
  pass: GPURenderPassEncoder,
  strokers: readonly Stroker[],
  width: number,
  height: number,
  halo: boolean
): void {
  if (strokers.length > 1) {
    const parts = strokers.map(s => s.onceParts(pass, width, height, halo));
    if (parts.every(p => p !== null) && drawOnce(pass, parts)) return;
  }
  for (const s of strokers) {
    if (halo) s.drawHalo(pass, width, height);
    else s.draw(pass, width, height);
  }
}
