/**
 * WebGPU Text - Instanced text rendering for WebGPU
 *
 * Provides efficient batched rendering of multiple text spans using instanced drawing.
 * All spans managed by a context are rendered in a single draw call.
 *
 * Features:
 * - Create persistent text spans that can be updated or destroyed
 * - Automatic buffer compaction when spans are destroyed
 * - SDF-based text rendering for sharp text at any scale
 * - Supports custom vertex and fragment shaders
 */

import {
  PICK_CLASS,
  PICK_TARGET,
  PickBinding,
  PickMembers,
  pickEntry,
  pickWgsl,
} from '../../render/webgpu/pick.js';
import { askRender, Late } from '../../render/webgpu/ask-pipeline.js';

/** Glyph metrics for a single character in the font atlas */
export interface GlyphMetrics {
  /** Character code point */
  char: string;
  /** X position in atlas (pixels) */
  x: number;
  /** Y position in atlas (pixels) */
  y: number;
  /** Width in atlas (pixels) */
  width: number;
  /** Height in atlas (pixels) */
  height: number;
  /** Horizontal offset when rendering (pixels) */
  xOffset: number;
  /** Vertical offset when rendering (pixels) */
  yOffset: number;
  /** How much to advance cursor after this glyph (pixels) */
  xAdvance: number;
}

/** Font atlas data including texture and glyph metrics */
export interface FontAtlas {
  /** The atlas texture */
  texture: GPUTexture;
  /** Texture view for sampling */
  textureView: GPUTextureView;
  /** Atlas width in pixels */
  width: number;
  /** Atlas height in pixels */
  height: number;
  /** Line height in pixels */
  lineHeight: number;
  /** Base font size the atlas was generated at */
  fontSize: number;
  /** SDF field range in atlas pixels */
  fieldRange: number;
  /**
   * The range, in atlas pixels, of the distance outside each glyph's
   * outline held in the atlas's alpha channel, `alpha = 1 - d / range`
   * (Versiera ticket 2015); 0 or absent when alpha holds none. The stroke
   * reads it where the MSDF saturates, so a stroke wider than
   * fieldRange / 2 still outlines the glyph.
   */
  outsideRange?: number;
  /** Glyph metrics indexed by character */
  glyphs: Map<string, GlyphMetrics>;
}

/** Options for creating a GPU text context */
export interface GPUTextContextOptions {
  /** Font atlas to use for rendering */
  fontAtlas: FontAtlas;

  /**
   * WGSL function to transform the anchor position (pre-projection).
   *
   * Called with the span's anchor position (padded to vec4f).
   * Returns clip-space position. The library then performs perspective division.
   *
   * Function signature:
   *   fn getVertex(position: vec4f) -> vec4f
   *
   * Default: applies uniforms.viewMatrix to the position.
   *
   * Example - apply custom MVP matrix:
   * ```wgsl
   * @group(2) @binding(0) var<uniform> mvp: mat4x4f;
   * fn getVertex(position: vec4f) -> vec4f {
   *   return mvp * position;
   * }
   * ```
   */
  vertexTransform?: string;

  /**
   * WGSL function to transform shaped vertices (post-shaping).
   *
   * Called after text has been shaped in screen coordinates.
   * Returns final clip-space position.
   *
   * Function signature:
   *   fn projectVertex(position: vec3f, uv: vec2f, color: vec4f) -> vec4f
   *
   * Parameters:
   *   - position: vertex in screen pixels (x, y, depth)
   *   - uv: texture coordinates
   *   - color: vertex color
   *
   * Default: converts screen pixels to clip space using resolution.
   *
   * Example - render text on a 3D plane:
   * ```wgsl
   * @group(2) @binding(0) var<uniform> planeMatrix: mat4x4f;
   * fn projectVertex(position: vec3f, uv: vec2f, color: vec4f) -> vec4f {
   *   return planeMatrix * vec4f(position, 1.0);
   * }
   * ```
   */
  vertexProjection?: string;

  /** WGSL code for fragment shader - must define getColor function */
  fragmentShaderBody?: string;

  /**
   * Color target configuration (format, blending, write mask).
   */
  colorTargets: GPUColorTargetState | GPUColorTargetState[];

  /**
   * Depth/stencil configuration. If omitted, no depth/stencil testing.
   */
  depthStencil?: GPUDepthStencilState;

  /**
   * Multisample configuration for MSAA.
   */
  multisample?: GPUMultisampleState;

  /**
   * Initial buffer capacity in characters (default: 1024)
   */
  initialCapacity?: number;
}

/** Horizontal text alignment */
export type TextAlign = 'left' | 'center' | 'right';

/** Vertical text alignment */
export type TextBaseline = 'top' | 'middle' | 'bottom' | 'baseline';

/** Position can be 2D, 3D, or 4D homogeneous coordinates */
export type Position2D = [number, number];
export type Position3D = [number, number, number];
export type Position4D = [number, number, number, number];
export type Position = Position2D | Position3D | Position4D;

/** Options for creating a text span */
export interface TextSpanOptions {
  /** The text content */
  text: string;
  /**
   * Anchor position for the text span.
   * - vec2: [x, y] → padded to [x, y, 0, 1]
   * - vec3: [x, y, z] → padded to [x, y, z, 1]
   * - vec4: [x, y, z, w] → used as-is (homogeneous coordinates)
   */
  position: Position;
  /**
   * Screen-space offset added after projection and text shaping.
   * Useful for fine-tuning text position (e.g., label offsets).
   * Default: [0, 0]
   */
  offset?: [number, number];
  /** Font size in pixels relative to canvas resolution (default: 48) */
  fontSize?: number;
  /**
   * Color as [r, g, b, a] (default: [1, 1, 1, 1]). A negative red, with
   * alpha 0, makes the stroke a ring: those many pixels at its outer
   * side, fading outward, and nothing within them (Versiera tickets 2694, 2675).
   */
  color?: [number, number, number, number];
  /** Stroke outline color as [r, g, b, a] (default: [0, 0, 0, 0] - no stroke) */
  strokeColor?: [number, number, number, number];
  /** Stroke outline width in the resolution's pixels, CSS pixels in Versiera (default: 0 - no stroke). A stroked span's glyph quads are padded by it (Versiera ticket 0343). */
  strokeWidth?: number;
  /** Horizontal alignment relative to position (default: 'left') */
  align?: TextAlign;
  /** Vertical alignment relative to position (default: 'baseline') */
  baseline?: TextBaseline;
  /** Put it before the other spans, so its stroke is under theirs (Versiera ticket 2665). Default: after. */
  under?: boolean;
}

/** Properties for updating uniforms */
export interface UpdateUniformsProps {
  /**
   * [width, height] in the coordinate system you want to use.
   * Pass CSS pixels (canvas.width/dpr, canvas.height/dpr) for fontSize to operate
   * in CSS pixels, which gives consistent sizing across device pixel ratios.
   */
  resolution: [number, number];
  /**
   * [width, height] of the render target in device pixels (Versiera ticket
   * 2652): a stroke finds its neighbors from the pixel's own position.
   */
  canvasSize: [number, number];
  /** View/projection matrix (optional, defaults to identity) */
  viewMatrix?: Float32Array;
}

/** A text span instance */
export interface TextSpan {
  /** Update the text content */
  setText(text: string): void;
  /** Update the anchor position (vec2, vec3, or vec4) */
  setPosition(position: Position): void;
  /** Update the screen-space offset */
  setOffset(offset: [number, number]): void;
  /** Update the font size in pixels */
  setFontSize(fontSize: number): void;
  /** Update the color */
  setColor(color: [number, number, number, number]): void;
  /** Update the stroke outline color */
  setStrokeColor(color: [number, number, number, number]): void;
  /** Update the stroke outline width in pixels */
  setStrokeWidth(width: number): void;
  /** Update horizontal alignment */
  setAlign(align: TextAlign): void;
  /** Update vertical baseline alignment */
  setBaseline(baseline: TextBaseline): void;
  /** Get current text */
  getText(): string;
  /** Get the number of characters (excluding whitespace that doesn't render) */
  getCharacterCount(): number;
  /**
   * The member a pick of this span names (Versiera ticket 2312); its
   * creation index among the context's spans until set.
   */
  setPickMember(member: number): void;
  /** Mark this span for destruction */
  destroy(): void;
  /** Check if this span has been destroyed */
  isDestroyed(): boolean;
}

/** GPU text context for managing multiple text spans */
export interface GPUText {
  /** Create a new text span */
  createSpan(options: TextSpanOptions): TextSpan;
  /** Get bind group layout for additional user data (group 2+) */
  getBindGroupLayout(index: number): GPUBindGroupLayout;
  /** Measure text dimensions at a given font size (defaults to atlas base font size) */
  measureText(text: string, fontSize?: number): { width: number; ascent: number; descent: number };
  /** Update uniforms before the render pass */
  updateUniforms(props: UpdateUniformsProps): void;
  /** Draw all text spans */
  draw(pass: GPURenderPassEncoder, props: UpdateUniformsProps, bindGroups?: GPUBindGroup[]): void;
  /** Get total character count across all active spans */
  getTotalCharacterCount(): number;
  /** Whether any live span has a halo (a stroke) to draw. */
  hasHalos(): boolean;
  /**
   * Draw the fills into a pick target (Versiera ticket 2312, D59 P1), as
   * `entry`: a glyph's pixels name its span's pick member. The pick
   * variant is built at the first call.
   */
  drawPick(pass: GPURenderPassEncoder, props: UpdateUniformsProps, entry: number): void;
  /** Destroy all GPU resources */
  destroy(): void;
}

/** @deprecated Use GPUText instead */
export type GPUTextContext = GPUText;

/** Internal span state */
interface InternalSpan {
  id: number;
  text: string;
  /** Anchor position as vec4f (padded from user input) */
  anchor: [number, number, number, number];
  /** Screen-space offset */
  offset: [number, number];
  /** Font size in pixels */
  fontSize: number;
  color: [number, number, number, number];
  /** Stroke outline color */
  strokeColor: [number, number, number, number];
  /** Stroke outline width in pixels */
  strokeWidth: number;
  align: TextAlign;
  baseline: TextBaseline;
  /** Offset into the character buffer */
  bufferOffset: number;
  /** Number of characters in buffer (may differ from text.length due to whitespace) */
  characterCount: number;
  /** Marked for destruction */
  destroyed: boolean;
  /** Needs buffer update */
  dirty: boolean;
  /** The member a pick names (Versiera ticket 2312). */
  pickMember: number;
}

/**
 * Character instance data layout (per character):
 * All spatial values are in BASE coordinates (at atlas fontSize); shader applies fontSize ratio.
 * - uvRect: vec4f (16 bytes) - [u0, v0, u1, v1] in atlas
 * - color: vec4f (16 bytes) - RGBA color
 * - anchor: vec4f (16 bytes) - span anchor position (homogeneous coords)
 * - strokeColor: vec4f (16 bytes) - stroke outline RGBA color
 * - localPosition: vec2f (8 bytes) - glyph position relative to anchor, BASE coords
 * - offset: vec2f (8 bytes) - screen-space offset (applied post-scale)
 * - size: vec2f (8 bytes) - glyph size in BASE pixels
 * - fontSize: f32 (4 bytes) - font size in pixels (ratio to atlas fontSize)
 * - strokeWidth: f32 (4 bytes) - stroke outline width in resolution (CSS) pixels
 * Total: 96 bytes per character (must be multiple of 16 for WGSL array alignment)
 */
const BYTES_PER_CHARACTER = 96;
const FLOATS_PER_CHARACTER = BYTES_PER_CHARACTER / 4;

/**
 * Create a GPU text rendering context
 */
export function createGPUText(device: GPUDevice, options: GPUTextContextOptions): GPUText {
  const {
    fontAtlas,
    vertexTransform = defaultVertexTransform,
    vertexProjection = defaultVertexProjection,
    fragmentShaderBody = defaultFragmentShaderBody,
    colorTargets,
    depthStencil,
    multisample,
    initialCapacity = 1024,
  } = options;

  // Normalize colorTargets to array
  const targets = Array.isArray(colorTargets) ? colorTargets : [colorTargets];

  // Internal state
  let spans: InternalSpan[] = [];
  let nextSpanId = 0;
  let needsCompaction = false;
  let totalCharacterCount = 0;
  let bufferCapacity = initialCapacity;

  // Create character instance buffer
  let characterBuffer = device.createBuffer({
    label: 'gpu-text-characters',
    size: bufferCapacity * BYTES_PER_CHARACTER,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });

  // CPU-side character data for updates
  let characterData = new Float32Array(bufferCapacity * FLOATS_PER_CHARACTER);
  // The characters `characterData` has and the GPU does not (Versiera ticket
  // 2610): one range, written once a draw, however many spans changed.
  let staleFrom = Infinity;
  let staleTo = 0;

  // Uniform buffer: resolution (8) + fontScale (4) + fieldRange (4) + atlasSize (8) + strokeInstances (4) + outsideRange (4) + viewMatrix (64) + canvasSize (8, padded to 16) = 112 bytes
  const uniformBuffer = device.createBuffer({
    label: 'gpu-text-uniforms',
    size: 112,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  // Create sampler for font atlas
  const sampler = device.createSampler({
    label: 'gpu-text-sampler',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });

  // Generate shader code
  const vertexShader = createVertexShader(vertexTransform, vertexProjection);
  const fragmentShader = createFragmentShader(fragmentShaderBody);

  // Create shader modules
  const vertexModule = device.createShaderModule({
    label: 'gpu-text-vertex',
    code: vertexShader,
  });

  const fragmentModule = device.createShaderModule({
    label: 'gpu-text-fragment',
    code: fragmentShader,
  });

  // Create pipeline
  // (Asked for, Versiera ticket 2648: taken at the first frame.)
  const pipeline = askRender(device, {
    label: 'gpu-text',
    layout: 'auto',
    vertex: {
      module: vertexModule,
      entryPoint: 'vertexMain',
    },
    fragment: {
      module: fragmentModule,
      entryPoint: 'fragmentMain',
      targets,
    },
    primitive: {
      topology: 'triangle-strip',
      stripIndexFormat: undefined,
      cullMode: 'none',
    },
    depthStencil,
    multisample,
  });

  // Create bind groups
  // Group 0: Library uniforms
  const uniformBindGroupOf = (p: GPURenderPipeline) =>
    device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
    });
  const uniformBindGroup = new Late(() => uniformBindGroupOf(pipeline.value));

  // Group 1: Font atlas and character data
  const lateFontBindGroup = (p: Late<GPURenderPipeline>) =>
    new Late(() => createFontBindGroup(p.value));
  let fontBindGroup = lateFontBindGroup(pipeline);

  function createFontBindGroup(p: GPURenderPipeline): GPUBindGroup {
    return device.createBindGroup({
      layout: p.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: fontAtlas.textureView },
        { binding: 2, resource: { buffer: characterBuffer } },
      ],
    });
  }

  // Track uniform state for dirty checking
  let lastResX = -1;
  let lastResY = -1;
  let lastCanvasX = -1;
  let lastCanvasY = -1;
  let uniformsWritten = false;
  // Stroke-pass instances (Versiera ticket 0343): 0 when no span is
  // stroked, else every character once more, drawn first, so that all
  // halos lie under all fills and no glyph's halo covers its neighbor.
  let strokeInstances = 0;
  let lastStrokeInstances = 0;

  // Versiera ticket 0577: a character the atlas has no glyph for draws as
  // U+FFFD (the replacement character, a visible box), not nothing; any
  // whitespace but a tab or a newline spaces as a space.
  const MISSING = '\ufffd';
  function isSpace(char: string): boolean {
    return char !== '\t' && char !== '\n' && /^\s$/u.test(char);
  }
  function glyphOf(char: string): GlyphMetrics | undefined {
    return fontAtlas.glyphs.get(char) ?? fontAtlas.glyphs.get(MISSING);
  }

  // Helper to get renderable character count (excluding spaces etc that don't need quads)
  function getCharacterCount(text: string): number {
    let count = 0;
    for (const char of text) {
      if (char !== '\t' && char !== '\n' && !isSpace(char) && glyphOf(char)) {
        count++;
      }
    }
    return count;
  }

  // Helper to ensure buffer capacity
  function ensureCapacity(requiredCount: number): void {
    if (requiredCount <= bufferCapacity) return;

    // Double capacity until sufficient
    let newCapacity = bufferCapacity;
    while (newCapacity < requiredCount) {
      newCapacity *= 2;
    }

    // Create new buffer
    const newBuffer = device.createBuffer({
      label: 'gpu-text-characters',
      size: newCapacity * BYTES_PER_CHARACTER,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // Create new CPU data array
    const newData = new Float32Array(newCapacity * FLOATS_PER_CHARACTER);
    newData.set(characterData);

    // The new buffer is empty: the next draw writes all of it.
    staleFrom = 0;
    staleTo = newCapacity;

    // Clean up old buffer
    characterBuffer.destroy();
    characterBuffer = newBuffer;
    characterData = newData;
    bufferCapacity = newCapacity;

    // Recreate bind group with new buffer
    fontBindGroup = lateFontBindGroup(pipeline);
    pickFontBindGroup = null;
  }

  // Helper to measure text metrics
  function measureText(
    text: string,
    scale: number
  ): { width: number; ascent: number; descent: number } {
    let width = 0;
    let ascent = 0; // Distance from baseline to top (positive)
    let descent = 0; // Distance from baseline to bottom (positive)

    for (const char of text) {
      if (isSpace(char)) {
        const spaceGlyph = fontAtlas.glyphs.get(' ');
        width += spaceGlyph ? spaceGlyph.xAdvance * scale : fontAtlas.fontSize * 0.3 * scale;
        continue;
      }
      if (char === '\t') {
        const spaceGlyph = fontAtlas.glyphs.get(' ');
        const spaceWidth = spaceGlyph ? spaceGlyph.xAdvance : fontAtlas.fontSize * 0.3;
        width += spaceWidth * 4 * scale;
        continue;
      }
      if (char === '\n') continue;

      const glyph = glyphOf(char);
      if (!glyph) continue;

      width += glyph.xAdvance * scale;

      // yOffset is negative for glyphs above baseline
      const glyphTop = -glyph.yOffset * scale; // Distance above baseline
      const glyphBottom = glyph.height * scale - glyphTop; // Distance below baseline

      ascent = Math.max(ascent, glyphTop);
      descent = Math.max(descent, glyphBottom);
    }

    return { width, ascent, descent };
  }

  // Helper to write character data for a span
  function writeSpanCharacters(span: InternalSpan): void {
    const {
      text,
      anchor,
      offset: spanOffset,
      fontSize,
      color,
      strokeColor,
      strokeWidth,
      bufferOffset,
      align,
      baseline,
    } = span;
    // Convert fontSize to scale factor relative to atlas fontSize
    const scale = fontSize / fontAtlas.fontSize;
    const atlasWidth = fontAtlas.width;
    const atlasHeight = fontAtlas.height;

    // Measure text at base scale (scale=1) for alignment
    // Scale is applied uniformly in the shader
    const metrics = measureText(text, 1.0);

    // Calculate horizontal offset based on alignment (in base coordinates)
    let alignOffsetX = 0;
    if (align === 'center') {
      alignOffsetX = -metrics.width / 2;
    } else if (align === 'right') {
      alignOffsetX = -metrics.width;
    }

    // Calculate vertical offset based on baseline (in base coordinates)
    let alignOffsetY = 0;
    if (baseline === 'top') {
      alignOffsetY = metrics.ascent;
    } else if (baseline === 'middle') {
      alignOffsetY = (metrics.ascent - metrics.descent) / 2;
    } else if (baseline === 'bottom') {
      alignOffsetY = -metrics.descent;
    }

    // localPosition stored in BASE coordinates (unscaled)
    // The shader applies scale uniformly to localPosition, size, and quad corners
    let cursorX = alignOffsetX;
    let cursorY = alignOffsetY;
    let charIndex = 0;

    for (const char of text) {
      // Handle whitespace (advance in base coordinates)
      if (isSpace(char)) {
        const spaceGlyph = fontAtlas.glyphs.get(' ');
        if (spaceGlyph) {
          cursorX += spaceGlyph.xAdvance;
        } else {
          cursorX += fontAtlas.fontSize * 0.3;
        }
        continue;
      }
      if (char === '\t') {
        const spaceGlyph = fontAtlas.glyphs.get(' ');
        const spaceWidth = spaceGlyph ? spaceGlyph.xAdvance : fontAtlas.fontSize * 0.3;
        cursorX += spaceWidth * 4;
        continue;
      }
      if (char === '\n') {
        continue;
      }

      const glyph = glyphOf(char);
      if (!glyph) continue;

      const dataOffset = (bufferOffset + charIndex) * FLOATS_PER_CHARACTER;

      // UV rect [u0, v0, u1, v1] - offset 0
      characterData[dataOffset + 0] = glyph.x / atlasWidth;
      characterData[dataOffset + 1] = glyph.y / atlasHeight;
      characterData[dataOffset + 2] = (glyph.x + glyph.width) / atlasWidth;
      characterData[dataOffset + 3] = (glyph.y + glyph.height) / atlasHeight;

      // Color - offset 4
      characterData[dataOffset + 4] = color[0];
      characterData[dataOffset + 5] = color[1];
      characterData[dataOffset + 6] = color[2];
      characterData[dataOffset + 7] = color[3];

      // Anchor (vec4f) - offset 8
      characterData[dataOffset + 8] = anchor[0];
      characterData[dataOffset + 9] = anchor[1];
      characterData[dataOffset + 10] = anchor[2];
      characterData[dataOffset + 11] = anchor[3];

      // Stroke color (vec4f) - offset 12
      characterData[dataOffset + 12] = strokeColor[0];
      characterData[dataOffset + 13] = strokeColor[1];
      characterData[dataOffset + 14] = strokeColor[2];
      characterData[dataOffset + 15] = strokeColor[3];

      // Local position in BASE coordinates (unscaled) - offset 16
      characterData[dataOffset + 16] = cursorX + glyph.xOffset;
      characterData[dataOffset + 17] = cursorY + glyph.yOffset;

      // Offset (screen-space) - offset 18
      characterData[dataOffset + 18] = spanOffset[0];
      characterData[dataOffset + 19] = spanOffset[1];

      // Size (glyph dimensions in base pixels) - offset 20
      characterData[dataOffset + 20] = glyph.width;
      characterData[dataOffset + 21] = glyph.height;

      // Scale - offset 22
      characterData[dataOffset + 22] = scale;

      // Stroke width - offset 23
      characterData[dataOffset + 23] = strokeWidth;

      cursorX += glyph.xAdvance;
      charIndex++;
    }

    staleFrom = Math.min(staleFrom, bufferOffset);
    staleTo = Math.max(staleTo, bufferOffset + span.characterCount);
    span.dirty = false;
  }

  // Compact storage by removing destroyed spans
  function compact(): void {
    if (!needsCompaction) return;

    // Filter out destroyed spans
    const activeSpans = spans.filter(s => !s.destroyed);

    // Rebuild character buffer
    let newOffset = 0;
    for (const span of activeSpans) {
      if (span.bufferOffset !== newOffset) {
        // Need to move this span's data
        span.bufferOffset = newOffset;
        span.dirty = true;
      }
      newOffset += span.characterCount;
    }

    // Update total count
    totalCharacterCount = newOffset;
    spans = activeSpans;
    needsCompaction = false;
  }

  // Helper to pad position to vec4f
  function padPosition(pos: Position): [number, number, number, number] {
    if (pos.length === 2) {
      return [pos[0], pos[1], 0, 1];
    } else if (pos.length === 3) {
      return [pos[0], pos[1], pos[2], 1];
    } else {
      return [pos[0], pos[1], pos[2], pos[3]];
    }
  }

  // Flush all dirty spans to the GPU, in one write
  function flushDirtySpans(): void {
    for (const span of spans) {
      if (!span.destroyed && span.dirty) {
        writeSpanCharacters(span);
      }
    }
    const to = Math.min(staleTo, totalCharacterCount);
    if (staleFrom < to) {
      device.queue.writeBuffer(
        characterBuffer,
        staleFrom * BYTES_PER_CHARACTER,
        characterData,
        staleFrom * FLOATS_PER_CHARACTER,
        (to - staleFrom) * FLOATS_PER_CHARACTER
      );
    }
    staleFrom = Infinity;
    staleTo = 0;
  }

  // The pick variant (Versiera ticket 2312): built at the first pick.
  let pickPipeline: GPURenderPipeline | null = null;
  let pickUniformBindGroup: GPUBindGroup | null = null;
  let pickFontBindGroup: GPUBindGroup | null = null;
  let pick: PickBinding | null = null;

  // What a draw does before it draws: compact, write the dirty spans and
  // the uniforms.
  function prepare(text: GPUText, props: UpdateUniformsProps): void {
    // Compact if needed
    if (needsCompaction) {
      compact();
    }

    // Flush all dirty spans to the GPU
    flushDirtySpans();

    const stroked = spans.some(sp => !sp.destroyed && sp.strokeWidth > 0 && sp.strokeColor[3] > 0);
    strokeInstances = stroked ? totalCharacterCount : 0;

    text.updateUniforms(props);
    if (strokeInstances !== lastStrokeInstances) {
      device.queue.writeBuffer(uniformBuffer, 24, new Float32Array([strokeInstances]));
      lastStrokeInstances = strokeInstances;
    }
  }

  return {
    createSpan(opts: TextSpanOptions): TextSpan {
      const charCount = getCharacterCount(opts.text);

      // Ensure we have capacity
      ensureCapacity(totalCharacterCount + charCount);

      const span: InternalSpan = {
        id: nextSpanId++,
        text: opts.text,
        anchor: padPosition(opts.position),
        offset: opts.offset ?? [0, 0],
        fontSize: opts.fontSize ?? fontAtlas.fontSize,
        color: opts.color ? ([...opts.color] as [number, number, number, number]) : [1, 1, 1, 1],
        strokeColor: opts.strokeColor
          ? ([...opts.strokeColor] as [number, number, number, number])
          : [0, 0, 0, 0],
        strokeWidth: opts.strokeWidth ?? 0,
        align: opts.align ?? 'left',
        baseline: opts.baseline ?? 'baseline',
        bufferOffset: totalCharacterCount,
        characterCount: charCount,
        destroyed: false,
        dirty: true,
        pickMember: nextSpanId - 1,
      };

      if (opts.under) {
        // The next draw lays the spans out again, this one first.
        spans.unshift(span);
        needsCompaction = true;
      } else {
        spans.push(span);
      }
      totalCharacterCount += charCount;

      return {
        setText(text: string): void {
          if (span.destroyed) return;
          const newCharCount = getCharacterCount(text);

          if (newCharCount !== span.characterCount) {
            // Character count changed: the next draw lays the spans out
            // again, once for all of them, each in its place in the order.
            const total = totalCharacterCount + newCharCount - span.characterCount;
            ensureCapacity(total);
            span.text = text;
            span.characterCount = newCharCount;
            span.dirty = true;
            totalCharacterCount = total;
            needsCompaction = true;
          } else {
            span.text = text;
            span.dirty = true;
          }
        },

        setPosition(position: Position): void {
          if (span.destroyed) return;
          span.anchor = padPosition(position);
          span.dirty = true;
        },

        setOffset(offset: [number, number]): void {
          if (span.destroyed) return;
          span.offset = [...offset] as [number, number];
          span.dirty = true;
        },

        setFontSize(fontSize: number): void {
          if (span.destroyed) return;
          span.fontSize = fontSize;
          span.dirty = true;
        },

        setColor(color: [number, number, number, number]): void {
          if (span.destroyed) return;
          span.color = [...color] as [number, number, number, number];
          span.dirty = true;
        },

        setStrokeColor(color: [number, number, number, number]): void {
          if (span.destroyed) return;
          span.strokeColor = [...color] as [number, number, number, number];
          span.dirty = true;
        },

        setStrokeWidth(width: number): void {
          if (span.destroyed) return;
          span.strokeWidth = width;
          span.dirty = true;
        },

        setAlign(align: TextAlign): void {
          if (span.destroyed) return;
          span.align = align;
          span.dirty = true;
        },

        setBaseline(baseline: TextBaseline): void {
          if (span.destroyed) return;
          span.baseline = baseline;
          span.dirty = true;
        },

        getText(): string {
          return span.text;
        },

        getCharacterCount(): number {
          return span.characterCount;
        },

        setPickMember(member: number): void {
          span.pickMember = member;
        },

        destroy(): void {
          if (span.destroyed) return;
          span.destroyed = true;
          needsCompaction = true;
        },

        isDestroyed(): boolean {
          return span.destroyed;
        },
      };
    },

    getBindGroupLayout(index: number): GPUBindGroupLayout {
      return pipeline.value.getBindGroupLayout(index);
    },

    measureText(
      text: string,
      fontSize?: number
    ): { width: number; ascent: number; descent: number } {
      const scale = (fontSize ?? fontAtlas.fontSize) / fontAtlas.fontSize;
      return measureText(text, scale);
    },

    updateUniforms(props: UpdateUniformsProps): void {
      const { resolution, canvasSize, viewMatrix } = props;

      const needsUpdate =
        !uniformsWritten ||
        resolution[0] !== lastResX ||
        resolution[1] !== lastResY ||
        canvasSize[0] !== lastCanvasX ||
        canvasSize[1] !== lastCanvasY ||
        viewMatrix !== undefined;

      if (needsUpdate) {
        const uniformData = new ArrayBuffer(112);
        const f32 = new Float32Array(uniformData);

        // Resolution
        f32[0] = resolution[0];
        f32[1] = resolution[1];

        // Font scale is always 1.0 - text is shaped in pixels and scale
        // is applied relative to the canvas resolution at draw time
        f32[2] = 1.0;

        // Field range from atlas metadata (default to 4 if not specified)
        f32[3] = (fontAtlas as any).fieldRange ?? 4;

        // Atlas size
        f32[4] = fontAtlas.width;
        f32[5] = fontAtlas.height;

        // Stroke-pass instance count (Versiera ticket 0343), then the
        // alpha channel's outside-distance range (ticket 2015)
        f32[6] = strokeInstances;
        f32[7] = fontAtlas.outsideRange ?? 0;
        lastStrokeInstances = strokeInstances;

        // View matrix (identity if not provided)
        if (viewMatrix) {
          f32.set(viewMatrix, 8); // Offset by 8 floats (32 bytes for alignment)
        } else {
          // Identity matrix
          f32[8] = 1;
          f32[9] = 0;
          f32[10] = 0;
          f32[11] = 0;
          f32[12] = 0;
          f32[13] = 1;
          f32[14] = 0;
          f32[15] = 0;
          f32[16] = 0;
          f32[17] = 0;
          f32[18] = 1;
          f32[19] = 0;
          f32[20] = 0;
          f32[21] = 0;
          f32[22] = 0;
          f32[23] = 1;
        }

        f32[24] = canvasSize[0];
        f32[25] = canvasSize[1];

        device.queue.writeBuffer(uniformBuffer, 0, uniformData);

        lastResX = resolution[0];
        lastResY = resolution[1];
        lastCanvasX = canvasSize[0];
        lastCanvasY = canvasSize[1];
        uniformsWritten = true;
      }
    },

    draw(
      pass: GPURenderPassEncoder,
      props: UpdateUniformsProps,
      bindGroups: GPUBindGroup[] = []
    ): void {
      prepare(this, props);

      if (totalCharacterCount === 0) return;

      pass.setPipeline(pipeline.value);
      pass.setBindGroup(0, uniformBindGroup.value);
      pass.setBindGroup(1, fontBindGroup.value);

      // User bind groups (2+)
      for (let i = 0; i < bindGroups.length; i++) {
        pass.setBindGroup(i + 2, bindGroups[i]);
      }

      // Draw 4 vertices (triangle strip quad) per character instance,
      // after a stroke pass over the same characters when any is stroked.
      pass.draw(4, strokeInstances + totalCharacterCount);
    },

    hasHalos(): boolean {
      return spans.some(sp => !sp.destroyed && sp.strokeWidth > 0 && sp.strokeColor[3] > 0);
    },

    drawPick(pass: GPURenderPassEncoder, props: UpdateUniformsProps, entry: number): void {
      prepare(this, props);
      if (totalCharacterCount === 0) return;
      if (!pickPipeline) {
        const vertex = device.createShaderModule({
          label: 'gpu-text-pick-vertex',
          code: createVertexShader(vertexTransform, vertexProjection, true),
        });
        const fragment = device.createShaderModule({
          label: 'gpu-text-pick-fragment',
          code: pickEntry(
            createFragmentShader(fragmentShaderBody, true) + pickWgsl(2),
            'fragmentMain',
            'pickIn',
            'pickMember(pickIn.pickChar)',
            `${PICK_CLASS.point}u`
          ),
        });
        pickPipeline = device.createRenderPipeline({
          label: 'gpu-text-pick',
          layout: 'auto',
          vertex: { module: vertex, entryPoint: 'vertexMain' },
          fragment: { module: fragment, entryPoint: 'fragmentMain', targets: [PICK_TARGET] },
          primitive: { topology: 'triangle-strip', stripIndexFormat: undefined, cullMode: 'none' },
        });
      }
      pickUniformBindGroup ??= uniformBindGroupOf(pickPipeline);
      pickFontBindGroup ??= createFontBindGroup(pickPipeline);
      const binding = (pick ??= new PickBinding(device));
      // Each character's member: its span's.
      const members = new Uint32Array(totalCharacterCount);
      for (const span of spans) {
        if (span.destroyed) continue;
        members.fill(span.pickMember, span.bufferOffset, span.bufferOffset + span.characterCount);
      }
      binding.setMembers(PickMembers.table, members);
      pass.setPipeline(pickPipeline);
      pass.setBindGroup(0, pickUniformBindGroup);
      pass.setBindGroup(1, pickFontBindGroup);
      pass.setBindGroup(2, binding.bindGroup(pickPipeline.getBindGroupLayout(2), entry));
      // The fills alone, past the stroke instances: a halo is not picked.
      pass.draw(4, totalCharacterCount, 0, strokeInstances);
    },

    getTotalCharacterCount(): number {
      return totalCharacterCount;
    },

    destroy(): void {
      characterBuffer.destroy();
      uniformBuffer.destroy();
      pick?.destroy();
    },
  };
}

/**
 * Default vertex transform - applies viewMatrix to convert anchor to clip space
 */
const defaultVertexTransform = /* wgsl */ `
fn getVertex(position: vec4f) -> vec4f {
  return uniforms.viewMatrix * position;
}
`;

/**
 * Default vertex projection - converts screen pixels to clip space
 */
const defaultVertexProjection = /* wgsl */ `
fn projectVertex(position: vec3f, uv: vec2f, color: vec4f) -> vec4f {
  // Convert screen pixels to clip space (NDC with Y flipped)
  let x = position.x / uniforms.resolution.x * 2.0 - 1.0;
  let y = 1.0 - position.y / uniforms.resolution.y * 2.0;
  return vec4f(x, y, position.z, 1.0);
}
`;

/**
 * MSDF utility functions injected into every fragment shader.
 * Custom shaders can call these to avoid copy-pasting the MSDF pipeline.
 */
const msdfUtilities = /* wgsl */ `
// Median of three values - core of MSDF technique.
// The median preserves sharp corners that single-channel SDF would round off.
fn msdfMedian3(r: f32, g: f32, b: f32) -> f32 {
  return max(min(r, g), min(max(r, g), b));
}

// Compute screen pixel range - how many screen pixels the SDF field range spans.
// This is the proper way to determine antialiasing width for SDF rendering.
fn msdfScreenPxRange(uv: vec2f) -> f32 {
  let unitRange = uniforms.fieldRange / uniforms.atlasSize;
  let screenTexSize = 1.0 / fwidth(uv);
  return max(0.5 * dot(unitRange, screenTexSize), 1.0);
}

// The distance outside the outline at atlas uv c, in physical pixels,
// from the atlas's alpha channel (Versiera ticket 2015).
fn msdfAlphaDistance(c: vec2f, pxPerTexel: f32) -> f32 {
  let a = textureSampleLevel(fontAtlas, fontSampler, c, 0.0).a;
  return (1.0 - a) * uniforms.outsideRange * pxPerTexel;
}

// The distance outside the outline, physical pixels, given \`atRect\`, the
// distance at the fragment's uv clamped to its glyph's rect. Inside the
// rect that is the answer. Past it the distance is at most |p - c| + d(c)
// for any point c of the rect; the clamped point alone is exact for a
// straight nearest edge but cuts notches at a glyph's corners once a halo
// reaches far past the rect, so the least over points along both axes
// within \`reach\` px is taken (ticket 2015).
fn msdfFarDistance(atRect: f32, outside: f32, uv: vec2f, lo: vec2f, hi: vec2f, pxPerTexel: f32, reach: f32) -> f32 {
  var best = atRect + outside;
  if (outside <= 0.0) {
    return best;
  }
  let uvPerPx = 1.0 / (uniforms.atlasSize * pxPerTexel);
  let c0 = clamp(uv, lo, hi);
  let step = uvPerPx * (reach / 8.0);
  for (var k = -8; k <= 8; k++) {
    if (k == 0) {
      continue;
    }
    let t = step * f32(k);
    let cx = clamp(c0 + vec2f(t.x, 0.0), lo, hi);
    let cy = clamp(c0 + vec2f(0.0, t.y), lo, hi);
    best = min(best, msdfAlphaDistance(cx, pxPerTexel) + length((uv - cx) / uvPerPx));
    best = min(best, msdfAlphaDistance(cy, pxPerTexel) + length((uv - cy) / uvPerPx));
  }
  return best;
}

// How much of a pixel a glyph's stroke covers, 0 to 1 (Versiera tickets
// 0343, 2015, 2652). \`uv\` is the pixel in the atlas, past the glyph's
// rect [lo, hi] too; \`width\` the stroke's, physical pixels.
// The MSDF encodes distance only to 0.5 * fieldRange atlas px past the
// outline and saturates beyond, inside the glyph's rect as well as past
// it, so a stroke wider than that would cover every saturated texel: the
// glyph's whole box. When the atlas holds the true distance outside the
// outline in alpha, the stroke reads it where the MSDF is within a texel
// of saturating, and past the rect msdfFarDistance carries it on. Without
// one, past the rect the distance to it carries the MSDF's on.
fn msdfStrokeCover(uv: vec2f, lo: vec2f, hi: vec2f, pxPerTexel: f32, width: f32, fade: f32) -> f32 {
  let inside = clamp(uv, lo, hi);
  let msdf = textureSampleLevel(fontAtlas, fontSampler, inside, 0.0);
  let outside = length((uv - inside) * uniforms.atlasSize) * pxPerTexel;
  let sd = msdfMedian3(msdf.r, msdf.g, msdf.b);
  let within = max(uniforms.fieldRange * pxPerTexel, 1.0) * (sd - 0.5);
  var d = within - outside;
  if (uniforms.outsideRange > 0.0) {
    let saturated = sd < 1.0 / uniforms.fieldRange;
    if (saturated || outside > 0.0) {
      let atRect = select(-within, (1.0 - msdf.a) * uniforms.outsideRange * pxPerTexel, saturated);
      d = -msdfFarDistance(atRect, outside, uv, lo, hi, pxPerTexel, width + 1.0);
    }
  }
  return select(clamp(d + width + 0.5, 0.0, 1.0), clamp((d + width) / max(fade, 1e-3), 0.0, 1.0), fade > 0.0);
}

// The fill, antialiased, as premultiplied-alpha RGBA (rgb already
// multiplied by a): draw it with a premultiplied-over blend, { srcFactor:
// 'one', dstFactor: 'one-minus-src-alpha' } (Versiera ticket 0342). A
// stroke is drawn by its own instances, before every fill (ticket 0343).
fn msdfComposite(uv: vec2f, color: vec4f, strokeColor: vec4f, strokeWidth: f32, msdf: vec4f) -> vec4f {
  let sd = msdfMedian3(msdf.r, msdf.g, msdf.b);
  let pxRange = msdfScreenPxRange(uv);
  let fillA = color.a * clamp(pxRange * (sd - 0.5) + 0.5, 0.0, 1.0);
  return vec4f(color.rgb * fillA, fillA);
}
`;

/**
 * Default fragment shader body - calls msdfComposite for standard MSDF rendering
 */
const defaultFragmentShaderBody = /* wgsl */ `
fn getColor(uv: vec2f, color: vec4f, strokeColor: vec4f, strokeWidth: f32, msdf: vec4f, anchor: vec4f) -> vec4f {
  return msdfComposite(uv, color, strokeColor, strokeWidth, msdf);
}
`;

/** The characters, as both stages read them. */
const characterWgsl = /* wgsl */ `
// Character instance data - ordered for proper WGSL alignment
// All spatial values (localPosition, size) are in BASE coordinates (at atlas fontSize).
// The shader applies fontSize ratio to compute final screen positions.
struct CharacterInstance {
  uvRect: vec4f,         // [u0, v0, u1, v1] - offset 0
  color: vec4f,          // RGBA - offset 16
  anchor: vec4f,         // Span anchor position (homogeneous) - offset 32
  strokeColor: vec4f,    // Stroke outline RGBA - offset 48
  localPosition: vec2f,  // Glyph position relative to anchor, BASE coords - offset 64
  offset: vec2f,         // Screen-space offset (post-scale) - offset 72
  size: vec2f,           // Glyph size in BASE pixels - offset 80
  scale: f32,            // fontSize / atlasFontSize ratio - offset 88
  strokeWidth: f32,      // Stroke outline width, resolution (CSS) pixels - offset 92
}
// Total: 96 bytes

@group(1) @binding(2) var<storage, read> characters: array<CharacterInstance>;
`;

/**
 * Create the vertex shader
 */
function createVertexShader(
  vertexTransform: string,
  vertexProjection: string,
  pick = false
): string {
  return /* wgsl */ `
//------------------------------------------------------------------------------
// GPU Text Vertex Shader
//------------------------------------------------------------------------------
//
// Pipeline:
// 1. getVertex(anchor) -> clip space position
// 2. Perspective division -> NDC
// 3. NDC -> screen pixels
// 4. Text shaping (add local glyph position)
// 5. Add screen offset
// 6. projectVertex() -> final clip space position
//
//------------------------------------------------------------------------------

struct Uniforms {
  resolution: vec2f,
  fontScale: f32,      // Global font scale factor (typically 1.0)
  fieldRange: f32,     // SDF field range in atlas pixels
  atlasSize: vec2f,    // Atlas texture dimensions
  strokeInstances: f32, // Leading stroke-pass instances, 0 for none (Versiera ticket 0343)
  outsideRange: f32,   // Atlas alpha: distance outside the outline, atlas px; 0 for none (ticket 2015)
  viewMatrix: mat4x4f,
  canvasSize: vec2f,   // Device pixels (Versiera ticket 2652)
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

${characterWgsl}

struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) strokeColor: vec4f,
  @location(3) strokeWidth: f32,
  @location(4) anchor: vec4f,
  // 1 for the stroke pass, 0 for the fill pass (ticket 0343).
  @location(5) @interpolate(flat) stroke: u32,
  // The character, and where its span's glyphs are laid out from, CSS px
  // (ticket 2652).
  @location(6) @interpolate(flat) index: u32,
  @location(7) @interpolate(flat) origin: vec2f,${pick ? '\n  // The character, for the pick (Versiera ticket 2312).\n  @location(8) @interpolate(flat) pickChar: u32,' : ''}
}

// User-defined or default vertex transform (anchor -> clip space)
${vertexTransform}

// User-defined or default vertex projection (screen pixels -> clip space)
${vertexProjection}

@vertex
fn vertexMain(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32
) -> VertexOutput {
  var output: VertexOutput;

  // The first uniforms.strokeInstances instances are the stroke pass,
  // the rest the fill pass, over the same characters (ticket 0343).
  let strokeCount = u32(uniforms.strokeInstances);
  let strokePass = instanceIndex < strokeCount;
  let char = characters[select(instanceIndex - strokeCount, instanceIndex, strokePass)];

  // Quad corners: 0=TL, 1=TR, 2=BL, 3=BR (triangle strip order)
  let corners = array<vec2f, 4>(
    vec2f(0.0, 0.0),  // Top-left
    vec2f(1.0, 0.0),  // Top-right
    vec2f(0.0, 1.0),  // Bottom-left
    vec2f(1.0, 1.0),  // Bottom-right
  );
  let corner = corners[vertexIndex];

  // 1. Transform anchor position (user-defined, e.g., MVP multiplication)
  let clipPos = getVertex(char.anchor);

  // 2. Perspective division: clip space -> NDC
  let ndc = clipPos.xyz / clipPos.w;

  // 3. NDC -> screen pixels
  let screenAnchor = vec2f(
    (ndc.x * 0.5 + 0.5) * uniforms.resolution.x,
    (0.5 - ndc.y * 0.5) * uniforms.resolution.y  // Y flipped for screen coords
  );

  // 4. Text shaping: compute glyph vertex position relative to anchor
  // Apply fontScale for resolution-relative sizing
  let effectiveScale = char.scale * uniforms.fontScale;
  let quadSize = char.size * effectiveScale;
  // A stroked glyph's quad grows by the stroke width (+1 px for its
  // antialiasing) on each side, so a wide halo has room; the UVs run on
  // past the glyph's rect, and the fragment clamps them (ticket 0343).
  // A plain glyph keeps its quad.
  let stroked = char.strokeWidth > 0.0 && char.strokeColor.a > 0.0;
  let pad = select(0.0, char.strokeWidth + 1.0, stroked && strokePass);
  let quadPos = corner * (quadSize + 2.0 * pad) - pad;
  let glyphOffset = char.localPosition * effectiveScale + quadPos;

  // 5. Add screen-space offset and compute final screen position
  let screenPos = screenAnchor + char.offset + glyphOffset;

  // 6. Interpolate UVs (past the rect by the padding)
  let uv = char.uvRect.xy + (char.uvRect.zw - char.uvRect.xy) * (quadPos / quadSize);

  // 7. Apply post-projection (user-defined transformation to clip space)
  output.position = projectVertex(vec3f(screenPos, ndc.z), uv, char.color);
  output.uv = uv;
  output.color = char.color;
  output.strokeColor = char.strokeColor;
  output.strokeWidth = char.strokeWidth;
  output.anchor = char.anchor;
  output.stroke = select(0u, 1u, strokePass);
  output.index = select(instanceIndex - strokeCount, instanceIndex, strokePass);
  output.origin = screenAnchor + char.offset;${pick ? '\n  output.pickChar = select(instanceIndex - strokeCount, instanceIndex, strokePass);' : ''}
  // A plain glyph has nothing to draw in the stroke pass: off screen.
  if (strokePass && !stroked) {
    output.position = vec4f(2.0, 2.0, 0.0, 1.0);
  }

  return output;
}
`;
}

/**
 * Create the fragment shader
 */
function createFragmentShader(userCode: string, pick = false): string {
  return /* wgsl */ `
//------------------------------------------------------------------------------
// GPU Text Fragment Shader
//------------------------------------------------------------------------------

struct Uniforms {
  resolution: vec2f,
  fontScale: f32,
  fieldRange: f32,
  atlasSize: vec2f,
  strokeInstances: f32,
  outsideRange: f32,
  viewMatrix: mat4x4f,
  canvasSize: vec2f,   // Device pixels (Versiera ticket 2652)
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(1) @binding(0) var fontSampler: sampler;
@group(1) @binding(1) var fontAtlas: texture_2d<f32>;
${characterWgsl}
struct FragmentInput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) strokeColor: vec4f,
  @location(3) strokeWidth: f32,
  @location(4) anchor: vec4f,
  @location(5) @interpolate(flat) stroke: u32,
  @location(6) @interpolate(flat) index: u32,
  @location(7) @interpolate(flat) origin: vec2f,${pick ? '\n  @location(8) @interpolate(flat) pickChar: u32,' : ''}
}

// MSDF utility functions (always available)
${msdfUtilities}

// User-defined or default fragment shader body
${userCode}

// How many glyphs on each side of one may reach its stroke's pixels.
const STROKE_NEIGHBORS = 8;

// How much of the pixel at \`css\` glyph k's stroke covers, for a span laid
// out from \`origin\`. Every glyph that asks computes this from the same
// numbers, so they agree on it to the last bit.
fn strokeCover(k: u32, css: vec2f, origin: vec2f) -> f32 {
  let char = characters[k];
  let scale = char.scale * uniforms.fontScale;
  // Atlas texels from the glyph's corner.
  let t = (css - origin) / scale - char.localPosition;
  let pad = (char.strokeWidth + 1.0) / scale;
  if (any(t < vec2f(-pad)) || any(t > char.size + pad)) {
    return 0.0;
  }
  let pxPerCss = uniforms.canvasSize.x / uniforms.resolution.x;
  let uv = char.uvRect.xy + t / uniforms.atlasSize;
  return msdfStrokeCover(uv, char.uvRect.xy, char.uvRect.zw, scale * pxPerCss, char.strokeWidth * pxPerCss, max(-char.color.r, 0.0) * pxPerCss);
}

// Whether glyph j is laid out in the same span as k.
fn sameSpan(j: u32, k: u32) -> bool {
  let a = characters[j];
  let b = characters[k];
  return all(a.anchor == b.anchor) && all(a.offset == b.offset) && a.scale == b.scale &&
    a.strokeWidth == b.strokeWidth && all(a.strokeColor == b.strokeColor);
}

// A glyph's stroke (Versiera ticket 2652). Neighboring glyphs' strokes
// overlap, and a see-through one would darken there, so each pixel is
// drawn by one glyph alone: the one that covers it most, the first of
// equals. A span's strokes are one flat band with no pass of their own.
fn strokePaint(input: FragmentInput) -> vec4f {
  let k = input.index;
  let css = input.position.xy * uniforms.resolution / uniforms.canvasSize;
  let cover = strokeCover(k, css, input.origin);
  if (cover <= 0.0) {
    discard;
  }
  for (var n = 1u; n <= u32(STROKE_NEIGHBORS) && n <= k; n++) {
    if (!sameSpan(k - n, k)) {
      break;
    }
    if (strokeCover(k - n, css, input.origin) >= cover) {
      discard;
    }
  }
  let count = u32(uniforms.strokeInstances);
  for (var n = 1u; n <= u32(STROKE_NEIGHBORS) && k + n < count && cover < 1.0; n++) {
    if (!sameSpan(k + n, k)) {
      break;
    }
    if (strokeCover(k + n, css, input.origin) > cover) {
      discard;
    }
  }
  // A ring's cover is 1 at its inner side, the whole span's, and within.
  let ring = max(-characters[k].color.r, 0.0) * uniforms.canvasSize.x / uniforms.resolution.x;
  let a = input.strokeColor.a * select(cover, smoothstep(0.0, 1.0, cover) * clamp((1.0 - cover) * ring, 0.0, 1.0), ring > 0.0);
  return vec4f(input.strokeColor.rgb * a, a);
}

@fragment
fn fragmentMain(input: FragmentInput) -> @location(0) vec4f {
  let msdf = textureSample(fontAtlas, fontSampler, input.uv);
  let fill = getColor(input.uv, input.color, input.strokeColor, input.strokeWidth, msdf, input.anchor);
  if (input.stroke == 1u) {
    return strokePaint(input);
  }
  return fill;
}
`;
}

/**
 * Options for loading a pre-generated MSDF font atlas
 */
export interface LoadFontAtlasOptions {
  /** URL to the atlas PNG image */
  atlasUrl: string;
  /** URL to the atlas JSON metadata */
  metadataUrl: string;
}

/**
 * Metadata format from msdf-atlas-gen (via our Docker script)
 */
interface AtlasMetadata {
  width: number;
  height: number;
  fontSize: number;
  lineHeight: number;
  ascender?: number;
  descender?: number;
  fieldRange: number;
  /** Alpha holds the distance outside each outline over this many atlas px (Versiera ticket 2015). */
  outsideRange?: number;
  yOrigin?: string;
  glyphs: Array<{
    char: string;
    unicode: number;
    x: number;
    y: number;
    width: number;
    height: number;
    xOffset: number;
    yOffset: number;
    xAdvance: number;
  }>;
}

/**
 * Load a pre-generated MSDF font atlas from PNG + JSON files
 * Use this with atlases generated by msdf-atlas-gen (via Docker or CLI)
 */
export async function loadFontAtlas(
  device: GPUDevice,
  options: LoadFontAtlasOptions
): Promise<FontAtlas> {
  const { atlasUrl, metadataUrl } = options;

  // Load metadata and image in parallel
  const [metadataResponse, imageResponse] = await Promise.all([
    fetch(metadataUrl),
    fetch(atlasUrl),
  ]);

  if (!metadataResponse.ok) {
    throw new Error(`Failed to load atlas metadata: ${metadataResponse.statusText}`);
  }
  if (!imageResponse.ok) {
    throw new Error(`Failed to load atlas image: ${imageResponse.statusText}`);
  }

  const metadata: AtlasMetadata = await metadataResponse.json();
  const imageBlob = await imageResponse.blob();
  // Alpha is data (the outside distance, ticket 2015), not coverage: no
  // premultiplying, which would round the MSDF in RGB, and no color
  // conversion.
  const imageBitmap = await createImageBitmap(imageBlob, {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });

  // Create GPU texture
  const texture = device.createTexture({
    label: 'font-atlas-msdf',
    size: [metadata.width, metadata.height, 1],
    format: 'rgba8unorm',
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });

  device.queue.copyExternalImageToTexture({ source: imageBitmap }, { texture }, [
    metadata.width,
    metadata.height,
  ]);

  // Convert glyphs to Map
  const glyphs = new Map<string, GlyphMetrics>();
  for (const glyph of metadata.glyphs) {
    glyphs.set(glyph.char, {
      char: glyph.char,
      x: glyph.x,
      y: glyph.y,
      width: glyph.width,
      height: glyph.height,
      xOffset: glyph.xOffset,
      yOffset: glyph.yOffset,
      xAdvance: glyph.xAdvance,
    });
  }

  return {
    texture,
    textureView: texture.createView(),
    width: metadata.width,
    height: metadata.height,
    lineHeight: metadata.lineHeight,
    fontSize: metadata.fontSize,
    fieldRange: metadata.fieldRange ?? 4,
    outsideRange: metadata.outsideRange ?? 0,
    glyphs,
  };
}
