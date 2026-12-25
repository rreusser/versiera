/**
 * Generic 2D line renderer wrapping `webgpu-instanced-lines`.
 *
 * The renderer is *coordinate-system agnostic*: it stores points in
 * one shared input space and applies a 4×4 transform matrix uniform.
 * Callers pick the meaning of the input space (data, pixel, etc.) and
 * supply the matrix that maps it to clip space.
 *
 * Two helpers are provided for the common cases:
 *   - dataToClipMatrix(viewport, rect, cssWidth, cssHeight) — for
 *     plot data in (x, y) data coordinates.
 *   - pixelToClipMatrix(cssWidth, cssHeight) — for axes/ticks/labels
 *     in CSS-pixel coordinates of the canvas.
 *
 * Precision: points are uploaded relative to an origin (a sample near
 * the middle of the data), subtracted on the CPU in float64, and the
 * origin is folded back into the matrix in float64 before it is rounded
 * to f32. So a curve zoomed far from (0, 0) keeps f32's relative
 * precision instead of snapping to the f32 grid at its absolute
 * position (ticket 0165). A set's points do not follow the view, so a
 * pan or zoom that leaves the origin far outside the view picks a new
 * one and rewrites the positions (ticket 1240; a `writeBuffer`, no
 * shader or pipeline). Callers pass absolute coordinates and an
 * absolute input → clip matrix; the origin is internal.
 *
 * Line breaks are supported: pass a `breakBefore` array of point
 * indices and those points will start a fresh segment instead of
 * continuing the current one. (Implemented via the `w = 0` sentinel
 * convention of webgpu-instanced-lines.)
 *
 * Per-vertex mode (`perVertex: true`, ticket 0065): each point also
 * carries a width, and a color expression (ticket 1315, D40 C6) gives
 * each point its RGBA, in a third storage buffer, interpolated between
 * points in encoded sRGB; so a curve's `lineWidth` and color can vary
 * along it. An opacity per point (ticket 2266, D58 P3) rides in the
 * point's fourth float and multiplies the color's alpha in place of the
 * line's opacity, and a dash scale per point (ticket 2266) rides beside
 * the arc length. Which of them vary is a uniform flag, so a constant width,
 * color, opacity or dash scale on a per-vertex line costs no other
 * pipeline. The mode is chosen at construction: it is a different shader.
 *
 * Dashes (ticket 0671, `setDash`): the pattern is a uniform and each
 * point carries its arc length on screen, device pixels from the start of
 * its piece, in a second storage buffer. The arc lengths are a prefix sum
 * on the CPU over the projected points, redone at draw time when the
 * points, the zoom or the canvas size changed or the view panned about
 * half a viewport, and only while the line is dashed. Only the length
 * near the view counts (ticket 1013): a curve that runs far off-screen
 * would otherwise reach arc lengths an f32 cannot dash; a segment that
 * leaves the view still runs one pixel of length per pixel, so each point
 * carries its length into it and out of it (ticket 2145,
 * `screenArcLengths`). A solid line is the same module and
 * pipeline with a period of 0, so changing the pattern builds nothing.
 * The pattern restarts at each break; a dash's ends are round, and the
 * line's own caps are dashes cut by its ends.
 *
 * Halo (ticket 2268, D58 P3): `setHalo` gives the line a band of a
 * color on each side, drawn by `drawHalo` before the line, so that it
 * never covers the line where it crosses itself: the same points, buffers
 * and dashes, the stroke grown by the halo on each side, in the halo's
 * color at the line's opacity, premultiplied. Its pipeline is built the
 * first time a halo is drawn; a line with no halo builds none. Per vertex
 * the halo's width may vary along the line (ticket 2310,
 * `LineAttributes.haloWidth`): its own storage buffer, bound to the halo's
 * pipeline alone and made the first time a halo is drawn, grows each
 * vertex's stroke by its own halo.
 */

import { uniformLayout, writeIdentity } from './uniform-layout.js';
import { lineGlowWgsl, REST_GLOW, type SelectionHalo } from './mark.js';
import { drawOnce, partDepth, partWgsl, type OnceParts, type Part } from './frame-depth.js';
import { createGPULines, type GPULines, type JoinType, type CapType } from 'webgpu-instanced-lines';
import type { Viewport, PlotRect } from '../viewport.js';
import { dataToClipMatrix64 } from '../viewport.js';
import { originIsFar, uploadUnits, writeUploadMatrix } from '../upload-origin.js';
import { CUT_SLACK, FAR_PIECE, cutFarPieces } from './far-geometry.js';
import { DASH_FIELDS, DASH_WGSL, dashUniforms, writeDash } from './dash.js';
import {
  PICK_CLASS,
  PICK_TARGET,
  PickBinding,
  PickMembers,
  pickWgsl,
  pickLineEntry,
} from './pick.js';
import { askThrough, Late } from './ask-pipeline.js';

/** A halo drawn straight into the frame: its color is premultiplied. */
const HALO_OVER: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

/** How a line's corners and ends are drawn (ticket 2379). */
export interface LineStroke {
  join: JoinType;
  cap: CapType;
  /** The longest miter, in line widths, before the corner is beveled instead. */
  miterLimit: number;
}

/**
 * The shape of an end, a dash's too, in the fragment stage. `round` is
 * also what the `cap` option's `butt` uses: its geometry stops at the end.
 */
type Ends = 'round' | 'square' | 'butt';

export interface LineRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** Line color in [r, g, b, a] linear (default: [0.122, 0.467, 0.706, 1]) */
  color?: [number, number, number, number];
  /** Multiplies the line's alpha, 0 to 1 (`line-opacity`, ticket 2132; default 1). */
  opacity?: number;
  /** Line width in CSS pixels (default: 1.5) */
  lineWidth?: number;
  /** Join style (default: 'round') */
  join?: JoinType;
  /** Cap style (default: 'round') */
  cap?: CapType;
  /** `setStroke`'s, from the start; it takes the place of `join` and `cap`. */
  stroke?: LineStroke;
  /**
   * Optional blend state. Default: no blending (source pixels overwrite
   * destination). Pass `'alpha'` for standard source-over alpha blending
   * — useful for low-opacity overlays like gridlines on top of a colored
   * background.
   *
   * When `aaWidth > 0` (the default), alpha blending is forced — the AA
   * falloff modulates the source alpha, and a non-blended pipeline would
   * write the partially-transparent source directly onto the destination,
   * producing visible aliasing rings instead of smooth edges.
   */
  blend?: GPUBlendState | 'alpha';
  /**
   * Fake-antialiasing falloff width in CSS pixels (default: 1).
   *
   * When `aaWidth > 0`, the rendered stroke is enlarged by `aaWidth`
   * (`userWidth + aaWidth` total) and the fragment shader applies a
   * linear alpha falloff over the outer `aaWidth`-wide band — full
   * opacity inside `userWidth`, ramping to zero across the AA band
   * along the line's radial coordinate. Set to `0` to disable.
   *
   * The technique is a 1D SDF stroke outline using the library's
   * `lineCoord` varying (`length(lineCoord)` is the normalized radial
   * distance across the rendered geometry). It does not anti-alias
   * along the line's *length* — that's joins/caps territory — but it
   * fixes the axis-aligned staircase that appears on near-horizontal
   * and near-vertical strokes at typical zoom levels.
   */
  aaWidth?: number;
  /** Per-vertex width and color (tickets 0065, 1315); see `setData`'s `attributes`. */
  perVertex?: boolean;
}

/** Per-vertex values for `setData` on a `perVertex` renderer (ticket 0065). */
export interface LineAttributes {
  /** Width in CSS pixels at each point; non-finite or negative draws nothing there. */
  width?: ArrayLike<number>;
  /**
   * The color at each point (ticket 1315, D40 C6): 4 numbers a point,
   * RGBA, encoded sRGB, not premultiplied, each in [0, 1]. It takes the
   * place of the line's color; between two points it is
   * interpolated, and the anti-aliasing multiplies its alpha. The caller
   * has already given an undefined point its color.
   */
  color?: ArrayLike<number>;
  /**
   * The opacity at each point (ticket 2266, D58 P3), clamped to [0, 1]:
   * it takes the place of the line's opacity, multiplies the color's
   * alpha and is interpolated between points. One that is not finite is
   * 0, so the line is not drawn there.
   */
  opacity?: ArrayLike<number>;
  /**
   * The dash scale at each point (ticket 2266): it multiplies the
   * pattern's lengths there, 0 draws solid. One that is not finite or is
   * negative takes the line's scale (`setDashScale`). The pattern runs
   * on at the local scale, so a member of a family with a scale of its
   * own is dashed at that scale throughout.
   */
  dashScale?: ArrayLike<number>;
  /**
   * The halo's width on each side at each point, CSS pixels (ticket
   * 2310, D58 P3): the halo grows the stroke there by it, and it is
   * interpolated between points. One that is not finite or is negative
   * takes the line's halo (`setHalo`).
   */
  haloWidth?: ArrayLike<number>;
  /** 1 at each point of the selected member (ticket 2654): its halo is `setMark`'s. */
  marked?: ArrayLike<number>;
}

const ALPHA_BLEND: GPUBlendState = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

export const LINE_UNIFORMS = uniformLayout('LineUniforms', {
  /** Data (relative to the origin) → clip. */
  matrix: 'mat4x4f',
  /** The *rendered* stroke width, device px: enlarged by `aaWidth` when antialiasing is on. */
  width: 'f32',
  /** The falloff band's width, device px; 0 disables it. */
  aaWidth: 'f32',
  /** Device pixels per CSS pixel; read per vertex only. */
  dpr: 'f32',
  /**
   * Per vertex, bits: 1 width varies, 4 color varies (ticket 1315), 2
   * opacity varies, 8 dash scale varies (ticket 2266), 16 halo width varies
   * (ticket 2310). In every mode, `ALL_MARKED`.
   */
  flags: 'f32',
  color: 'vec4f',
  /** `line-opacity` (ticket 2132), multiplies the alpha. */
  opacity: 'f32',
  /** The dashes are (start, end) pairs, as `dashUniforms` places them. */
  ...DASH_FIELDS,
  /** The halo's color, not premultiplied, and its width on each side, device px (ticket 2268). */
  haloColor: 'vec4f',
  halo: 'f32',
  /** The selection halo's width, device px, and color, not premultiplied (ticket 2654). */
  mark: 'f32',
  markColor: 'vec4f',
});
const AT = LINE_UNIFORMS.at;
/** Flag: the whole line is selected, so the halo in the uniforms is the selection's (ticket 2654). */
const ALL_MARKED = 32;
/** In place of a point's halo width: it is selected, and takes the selection's halo. */
const MARKED = -2;
/** As `MARKED`, at `REST_GLOW` of the halo's alpha: the rest of a cell whose member is picked. */
const FAINT = -3;

// `webgpu-instanced-lines` compiles each shader-body string into its
// own WGSL module, so anything the fragment stage needs at the top
// level (struct decls, bindings) must be repeated. The struct and
// the `u` uniform are shared across both stages — keep them in sync.
// The `points` storage buffer is vertex-stage only.
const UNIFORM_DECLS = /* wgsl */ `
  ${LINE_UNIFORMS.wgsl}

  @group(1) @binding(1) var<uniform> u: LineUniforms;
`;

// The halo's stages (ticket 2268) are these with \`halo\` true: the
// stroke grown by the halo on each side, in the halo's color at the
// line's opacity, premultiplied.
const vertexShaderBody = (halo: boolean, pick = false) => /* wgsl */ `
  ${UNIFORM_DECLS}${pick ? pickWgsl(2) : ''}
  ${ARC_PAIR_WGSL}

  // points[i].xy = input-space coordinates
  // points[i].z  = break-flag (1.0 starts a fresh segment, 0.0 continues)
  // points[i].w  = unused
  @group(1) @binding(0) var<storage, read> points: array<vec4f>;
  // Arc length on screen, device px from the start of the piece (dashes),
  // into the point and out of it (ticket 2145).
  @group(1) @binding(2) var<storage, read> arcs: array<vec2f>;

  struct Vertex {
    position: vec4f,
    width: f32,
    arc: vec2f,${pick ? '\n    member: f32,' : ''}
  };

  fn getVertex(index: u32) -> Vertex {
    let p = points[index];
    let clip = u.matrix * vec4f(p.xy, 0.0, 1.0);
    let w: f32 = select(1.0, 0.0, p.z > 0.5);
    return Vertex(vec4f(clip.xy, 0.0, w), u.width${halo ? ' + 2.0 * u.halo' : ''}, arcPair(arcs[index], index)${
      pick ? ', f32(pickMember(index))' : ''
    });
  }
`;

// A segment's arc length runs from its start's length out to its end's
// length in (ticket 2145, `screenArcLengths`), but the library
// interpolates one value of each point. So a point hands on both, in an
// order set by its index's parity: (out, in) at an even point, (in, out)
// at an odd one. The segment from point i to i + 1 then reads the first
// of its interpolated pair when i is even and the second when i is odd,
// and the fragment stage learns i from the library's `instanceID`
// (negative, -i - 1, at a cap).
const ARC_PAIR_WGSL = /* wgsl */ `
  fn arcPair(inOut: vec2f, index: u32) -> vec2f {
    return select(inOut.yx, inOut, (index & 1u) == 1u);
  }
`;

const SEGMENT_ARC_WGSL = /* wgsl */ `
  fn segmentArc(arcs: vec2f, instanceID: f32) -> f32 {
    let i = round(select(instanceID, -instanceID - 1.0, instanceID < -0.5));
    return select(arcs.x, arcs.y, i - 2.0 * floor(i * 0.5) > 0.5);
  }
`;

/**
 * `strokeEnd(along, lineCoord, radius, halo)`: the distance, device px,
 * that coverage is read from, `along` px past the end of the line or of a
 * dash. Round ends measure from the end's center; flat ones (ticket 2379)
 * take the larger of the distances along and across, so a dash's flat end
 * is where its round one was. A `butt` line's geometry is a square cap's:
 * what is past the line's own end, or its halo's, is faded out over the
 * antialiasing band.
 */
const strokeEndWgsl = (ends: Ends) => /* wgsl */ `
  fn strokeEnd(along: f32, lineCoord: vec2f, radius: f32, halo: f32) -> f32 {
    ${
      ends === 'round'
        ? 'return length(vec2f(along, lineCoord.y * radius));'
        : `let flat_px = max(along, abs(lineCoord.y) * radius);
    return ${
      ends === 'square'
        ? 'flat_px'
        : 'max(flat_px, abs(lineCoord.x) * radius + radius - halo - u.aaWidth)'
    };`
    }
  }
`;

// Distance in device px from the stroke's center line, or with a dash
// pattern from its nearest dash's center segment (ticket 0671).
// In a cap lineCoord.x is the distance past the end, in radii: the end
// cuts the pattern, so a dash there is cut too. A halo goes round each
// dash, the selection's too (ticket 2790).
const strokeDistanceWgsl = (ends: Ends) => /* wgsl */ `
  ${DASH_WGSL}

  ${SEGMENT_ARC_WGSL}

  ${strokeEndWgsl(ends)}

  fn strokeDistance(lineCoord: vec2f, radius: f32, arc: f32, halo: f32) -> f32 {
    if (u.dash.x <= 0.0) {
      return ${
        ends === 'round'
          ? 'length(lineCoord) * radius'
          : 'strokeEnd(abs(lineCoord.x) * radius, lineCoord, radius, halo)'
      };
    }
    let along = dashGap(arc, 1.0) + abs(lineCoord.x) * radius;
    return strokeEnd(along, lineCoord, radius, halo);
  }
`;

/**
 * The halo's color at coverage `d_px` from the center within `radius`
 * (ticket 2268), premultiplied; `color` and `opacity`
 * are WGSL expressions, and `glow` the width a selection's fades over,
 * 0 for a flat one (ticket 2694).
 */
const haloColorWgsl = (color: string, opacity: string, part: Part, glow: string) => /* wgsl */ `
    let cover = select(
      select(1.0, 0.0, d_px > radius_px),
      clamp((radius_px - d_px) / u.aaWidth, 0.0, 1.0),
      u.aaWidth > 0.0
    );${partWgsl(part, 'cover')}
    let glow_px = ${glow};
    let glow = select(1.0, ${lineGlowWgsl('(radius_px - d_px) / max(glow_px, 1e-3)')}, glow_px > 0.0);
    let a = (${color}).a * ${opacity} * cover * glow;
    return vec4f((${color}).rgb * a, a);`;

const fragmentShaderBody = (halo: boolean, ends: Ends, part: Part = 'all') => /* wgsl */ `
  ${UNIFORM_DECLS}
  ${strokeDistanceWgsl(ends)}

  // SDF-style fake AA: alpha = 1 inside (radius − aa/2), ramps linearly
  // to 0 at (radius + aa/2) where radius is the *enlarged* radius
  // (= u.width / 2 in physical pixels). Equivalent to clamping
  // (radius − d_px) / aa to [0, 1]. When aaWidth = 0 the shader returns
  // the unmodulated color (no division-by-zero — the branch checks),
  // and a dashed line's gaps are discarded.
  fn getColor(lineCoord: vec2f, arcs: vec2f, instanceID: f32, triStripCoord: vec2f) -> vec4f {
    let radius_px = (u.width${halo ? ' + 2.0 * u.halo' : ''}) * 0.5;
    let d_px = strokeDistance(lineCoord, radius_px, segmentArc(arcs, instanceID), ${
      halo ? 'u.halo' : '0.0'
    });${
      halo
        ? haloColorWgsl(
            'u.haloColor',
            `select(u.opacity, 1.0, (u32(u.flags) & ${ALL_MARKED}u) != 0u)`,
            part,
            `select(0.0, u.halo, (u32(u.flags) & ${ALL_MARKED}u) != 0u)`
          )
        : `
    if (u.aaWidth <= 0.0) {
      if (u.dash.x > 0.0 && d_px > radius_px) {
        discard;
      }
      return vec4f(u.color.rgb, u.color.a * u.opacity);
    }
    let alpha = clamp((radius_px - d_px) / u.aaWidth, 0.0, 1.0);${partWgsl(part, 'alpha')}
    return vec4f(u.color.rgb, u.color.a * alpha * u.opacity);`
    }
  }
`;

// Per-vertex mode (ticket 0065). points[i] = (x, y, z, 0). z is the width in
// CSS px, and -1 for the break sentinel (w = 0). The width and the color
// reach the fragment stage as varyings; the AA band uses the interpolated
// radius. A width of 0 (or undefined) draws nothing there, not even the AA
// band.
const perVertexVertexBody = (halo: boolean, ends: Ends, pick = false) => /* wgsl */ `
  ${UNIFORM_DECLS}${pick ? pickWgsl(2) : ''}
  ${ARC_PAIR_WGSL}

  // points[i].w is the opacity there, read when flag 2 is set (ticket 2266).
  @group(1) @binding(0) var<storage, read> points: array<vec4f>;
  // (arc length in the pattern's units into the point and out of it,
  // ticket 2145; dash scale, ticket 2266; unused) at each point.
  @group(1) @binding(2) var<storage, read> arcs: array<vec4f>;
  // The color at each point (ticket 1315); read when flag 4 is set.
  @group(1) @binding(3) var<storage, read> colors: array<vec4f>;${
    halo
      ? `
  // The halo's width at each point, CSS px, negative for the line's
  // (ticket 2310), ${MARKED} where it is selected (ticket 2654); read when
  // flag 16 is set. The halo's pipeline alone binds it.
  @group(1) @binding(4) var<storage, read> halos: array<f32>;`
      : ''
  }

  struct Vertex {
    position: vec4f,
    width: f32,
    radius: f32,
    color: vec4f,
    arc: vec2f,
    dashScale: f32,${pick ? '\n    member: f32,' : ''}${
      haloVaries(halo, ends) ? '\n    haloPx: f32,' : ''
    }${halo ? '\n    glowPx: f32,' : ''}
  };

  fn getVertex(index: u32) -> Vertex {
    let p = points[index];
    let clip = u.matrix * vec4f(p.xy, 0.0, 1.0);
    let w: f32 = select(1.0, 0.0, p.z < 0.0);
    let core = max(p.z, 0.0) * u.dpr;
    let flags = u32(u.flags);
    let varies = (flags & 1u) != 0u;
    let allMarked = (flags & ${ALL_MARKED}u) != 0u;${
      halo
        ? `
    let own = select(-1.0, halos[index], (flags & 16u) != 0u && !allMarked);
    let faint = own == ${FAINT}.0;
    let marked = own == ${MARKED}.0 || faint;
    let grow = 2.0 * select(select(u.halo, own * u.dpr, own >= 0.0), u.mark, marked);`
        : `
    let grow = 0.0;`
    }
    let width = select(u.width + grow, select(0.0, core + grow + u.aaWidth, core > 0.0), varies);
    // The halo's color, its alpha times the opacity there (ticket 2268).
    // The halo reads no line color, but its pipeline shares the line's
    // bind group entries, so its auto layout must keep colors.
    var color = ${
      halo
        ? 'select(u.haloColor, u.markColor, marked);\n    _ = colors[index]'
        : 'select(u.color, colors[index], (flags & 4u) != 0u)'
    };
    ${
      halo
        ? `if (!allMarked && !marked) {
      color.a = color.a * select(u.opacity, p.w, (flags & 2u) != 0u);
    }
    if (faint) {
      color.a = color.a * ${REST_GLOW};
    }`
        : `if ((flags & 2u) != 0u) {
      color.a = color.a * p.w;
    }`
    }${
      halo
        ? `
    // A point with no halo draws none, not the halo's color under the line (ticket 2310).
    if (grow <= 0.0) {
      color.a = 0.0;
    }`
        : ''
    }
    let a = arcs[index];
    let k = select(1.0, a.z, (flags & 8u) != 0u);
    return Vertex(
      vec4f(clip.xy, 0.0, w), width, width * 0.5, color, arcPair(a.xy, index), k${
        pick ? ', f32(pickMember(index))' : ''
      }${haloVaries(halo, ends) ? ', grow * 0.5' : ''}${
        halo ? ', select(0.0, grow * 0.5, allMarked || marked)' : ''
      }
    );
  }
`;

/** Per vertex, whether the halo's width reaches the fragment stage: only a butt end reads it. */
function haloVaries(halo: boolean, ends: Ends): boolean {
  return halo && ends === 'butt';
}

// Per vertex the arc length is in the pattern's units (device px over
// the local dash scale, ticket 2266), so a gap is scaled back to device
// px; a scale of 0 or less there draws solid. The dash's round ends keep
// the line's width at any scale.
const perVertexFragmentBody = (halo: boolean, ends: Ends, part: Part = 'all') => /* wgsl */ `
  ${UNIFORM_DECLS}
  ${DASH_WGSL}
  ${SEGMENT_ARC_WGSL}
  ${strokeEndWgsl(ends)}

  fn strokeDistance(lineCoord: vec2f, radius: f32, arc: f32, scale: f32, halo: f32) -> f32 {
    if (u.dash.x <= 0.0 || scale <= 0.0) {
      return ${
        ends === 'round'
          ? 'length(lineCoord) * radius'
          : 'strokeEnd(abs(lineCoord.x) * radius, lineCoord, radius, halo)'
      };
    }
    let along = dashGap(arc, 1.0) * scale + abs(lineCoord.x) * radius;
    return strokeEnd(along, lineCoord, radius, halo);
  }

  fn getColor(
    lineCoord: vec2f, radius: f32, vertexColor: vec4f, arcs: vec2f, dashScale: f32,${
      haloVaries(halo, ends) ? ' haloPx: f32,' : ''
    }${halo ? ' glowPx: f32,' : ''}
    instanceID: f32, triStripCoord: vec2f
  ) -> vec4f {
    let arc = segmentArc(arcs, instanceID);
    let flags = u32(u.flags);
    // A color or an opacity per vertex is in the vertex's color (the
    // halo's is there always).
    let color = ${halo ? 'vertexColor' : 'select(u.color, vertexColor, (flags & 6u) != 0u)'};
    // An opacity per vertex takes the place of the line's.
    ${halo ? '' : 'let opacity = select(u.opacity, 1.0, (flags & 2u) != 0u);\n    '}let d_px = strokeDistance(lineCoord, radius, arc, dashScale, ${haloVaries(halo, ends) ? 'haloPx' : '0.0'});${
      halo
        ? `
    let radius_px = radius;${haloColorWgsl('color', '1.0', part, 'glowPx')}`
        : `
    if (u.aaWidth <= 0.0) {
      if (u.dash.x > 0.0 && dashScale > 0.0 && d_px > radius) {
        discard;
      }
      return vec4f(color.rgb, color.a * opacity);
    }
    let alpha = clamp((radius - d_px) / u.aaWidth, 0.0, 1.0);${partWgsl(part, 'alpha')}
    return vec4f(color.rgb, color.a * alpha * opacity);`
    }
  }
`;

/**
 * The pick variant's fragment stage (ticket 2312): the line's own
 * `getColor`, and `pickLine`, which the entry calls in its place
 * (`pickDevice`), writing the coverage's pixel with the member the
 * vertices carry.
 */
const pickFragmentBody = (perVertex: boolean, ends: Ends) => /* wgsl */ `
  ${perVertex ? perVertexFragmentBody(false, ends) : fragmentShaderBody(false, ends)}
  ${pickWgsl(2)}
  fn pickLine(lineCoord: vec2f, ${
    perVertex ? 'radius: f32, vertexColor: vec4f, arcs: vec2f, dashScale: f32' : 'arcs: vec2f'
  }, member: f32, instanceID: f32, triStripCoord: vec2f) -> vec4u {
    let c = getColor(lineCoord, ${
      perVertex ? 'radius, vertexColor, arcs, dashScale' : 'arcs'
    }, instanceID, triStripCoord);
    return pickOut(c.a, u32(round(member)), ${PICK_CLASS.line}u);
  }
`;

/**
 * The device `createGPULines` builds the pick variant with: its fragment
 * entry returns the pick target's `vec4u` from `pickLine` in place of
 * `getColor`'s color. Everything else is the device's own.
 */
function pickDevice(device: GPUDevice): GPUDevice {
  return new Proxy(device, {
    get(target, prop) {
      if (prop === 'createShaderModule') {
        return (d: GPUShaderModuleDescriptor) =>
          target.createShaderModule({ ...d, code: pickLineEntry(d.code) });
      }
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

/** An opacity in [0, 1]; a value that is not finite is 1. */
function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

// The matrix math lives in viewport.ts (pure, no GPU deps) so the View
// can expose it to custom layers; re-exported here for existing consumers.
export { dataToClipMatrix, pixelToClipMatrix } from '../viewport.js';

export class LineRenderer {
  private device: GPUDevice;
  private gpuLines: Late<GPULines>;
  private uniformBuffer: GPUBuffer;
  private dataBuffer: GPUBuffer | null = null;
  private dataLength: number = 0;
  /** The points the buffers have room for (ticket 2610); at least `dataLength`. */
  private capacity = 0;
  private bindGroup: Late<GPUBindGroup> | null = null;
  private uniformData: Float32Array;
  /**
   * The caller's input → clip matrix, column-major, in float64. The
   * uploaded matrix is this with `origin` folded in.
   */
  private baseMatrix: Float64Array = new Float64Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]);
  /** Input-space point subtracted from every uploaded vertex. */
  private origin: [number, number] = [0, 0];
  /** The units the vertices are uploaded in, per axis (`uploadUnit`, ticket 2580). */
  private unit: [number, number] = [1, 1];
  private dprPx: number;
  /** User-requested stroke width in CSS px (before AA enlargement). */
  private userWidthCss: number;
  /** AA falloff band width in CSS px; 0 = AA disabled. */
  private aaWidthCss: number;
  /** Per-vertex width and color (ticket 0065). */
  readonly perVertex: boolean;
  /** The dash pattern's visible lengths, CSS px; empty for solid (ticket 0671). */
  private dashLengths: readonly number[] = [];
  /** The line's dash scale (ticket 2266): multiplies the pattern's lengths, 0 solid. */
  private dashScaleValue = 1;
  /**
   * Per-vertex mode: the dash scale at each uploaded point as given (NaN
   * where it takes the line's), or null when it does not vary (ticket 2266).
   */
  private vertexDashScales: Float64Array | null = null;
  /**
   * The uploaded points relative to the origin, f64, as (x, y) pairs, NaN
   * for a break sentinel: what the arc lengths are summed over.
   */
  private relative: Float64Array = new Float64Array(0);
  /**
   * The uploaded points in absolute input coordinates, f64, as (x, y)
   * pairs (a break sentinel repeats the next point), and the packed
   * upload itself: what a new origin rewrites (ticket 1240).
   */
  private absolute: Float64Array = new Float64Array(0);
  private packed: Float32Array | null = null;
  /** Whether `setMatrix` has been called: before it there is no view to be near. */
  private hasView = false;
  private arcBuffer: GPUBuffer | null = null;
  /** Per-vertex mode: the color at each uploaded point, 16 bytes each (ticket 1315). */
  private colorBuffer: GPUBuffer | null = null;
  /**
   * What the arc lengths were last summed for: the matrix's linear part,
   * its translation in half viewports, and the canvas size. Null when they are stale (new points, or never).
   */
  private arcKey: number[] | null = null;
  private readonly format: GPUTextureFormat;
  private readonly colorTargets: GPUColorTargetState;
  private join: JoinType;
  /** The cap's geometry, and the ends' shape in the fragment stage. */
  private cap: CapType;
  private ends: Ends = 'round';
  /** `setStroke`'s miter limit; undefined for the library's. */
  private miterLimit: number | undefined;
  private stroke: LineStroke | null = null;
  /** Times the line's pipelines were built again for a new join or cap. Read by tests. */
  strokeBuilds = 0;
  /** The halo's lines (ticket 2268), built at the first halo drawn. */
  private haloLines: Late<GPULines> | null = null;
  /** `setHalo`'s halo; width in CSS px. */
  private ownHalo: SelectionHalo = { width: 0, color: [0, 0, 0, 0] };
  /** `setMark`'s halo, and whether it is round the whole line. */
  private mark: SelectionHalo | null = null;
  private allMarked = false;
  /** Whether some of the uploaded points are marked. */
  private someMarked = false;
  /** The halo pipeline's bind group over this line's buffers; null when they changed. */
  private haloBindGroup: GPUBindGroup | null = null;
  /**
   * Per-vertex mode: the halo's width at each uploaded point, CSS px, -1
   * where it takes the line's; null when it does not vary (ticket 2310).
   */
  private vertexHalos: Float32Array | null = null;
  /** The widest of `vertexHalos`, CSS px: whether any point has a halo of its own. */
  private vertexHaloMax = 0;
  /** Their buffer, the halo pipeline's alone, made at the first halo drawn. */
  private haloBuffer: GPUBuffer | null = null;
  /** Whether `vertexHalos` has changed since `haloBuffer` was written. */
  private haloBufferStale = true;
  /** The pick variant (ticket 2312), built at the first pick drawn. */
  private pickLines: GPULines | null = null;
  /** Its bind group over this line's buffers; null when they changed. */
  private pickBindGroup: GPUBindGroup | null = null;
  private pick: PickBinding | null = null;
  /** The member of each input point (`setMembers`); null for one drawing. */
  private members: ArrayLike<number> | null = null;
  /** The last upload's count, its breaks in range, sorted, and the given point of each when cut. */
  private uploaded: { n: number; breaks: number[]; from: readonly number[] | null } = {
    n: 0,
    breaks: [],
    from: null,
  };
  /** The last `setData`, which the uploaded points may be a cut of (`cutFar`). */
  private source: {
    xs: ArrayLike<number>;
    ys: ArrayLike<number>;
    n: number;
    breaks: ReadonlySet<number> | null;
    attributes: LineAttributes;
    /** The longest piece along each axis. */
    longest: [number, number];
  } | null = null;
  /** The view the pieces were last looked at for, and whether any was cut; null when none could be. */
  private cutFor: { cx: number; cy: number; sx: number; sy: number; cut: boolean } | null = null;
  /** Whether the members of the uploaded points must be written before a pick. */
  private membersStale = true;

  constructor(options: LineRendererOptions) {
    this.device = options.device;
    this.dprPx = window.devicePixelRatio || 1;

    this.uniformBuffer = this.device.createBuffer({
      label: 'line-uniforms',
      size: LINE_UNIFORMS.floats * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.uniformData = new Float32Array(LINE_UNIFORMS.floats);
    writeIdentity(this.uniformData, AT.matrix);

    this.userWidthCss = options.lineWidth ?? 1.5;
    this.aaWidthCss = Math.max(0, options.aaWidth ?? 1);
    this.perVertex = options.perVertex ?? false;
    this.uniformData[AT.dpr] = this.dprPx;
    // Rendered geometry width = user width + AA band width.
    this.uniformData[AT.width] = (this.userWidthCss + this.aaWidthCss) * this.dprPx;
    this.uniformData[AT.aaWidth] = this.aaWidthCss * this.dprPx;
    const color = options.color ?? [0.122, 0.467, 0.706, 1];
    this.uniformData.set(color, AT.color);
    this.uniformData[AT.opacity] = clamp01(options.opacity ?? 1);

    // AA modulates the source alpha; without alpha blending the
    // modulated alpha would be written to the framebuffer's alpha
    // channel without compositing the RGB, producing visible
    // aliasing rings. Force alpha blending whenever AA is enabled,
    // unless the caller already passed a blend state explicitly.
    let blend: GPUBlendState | undefined =
      options.blend === 'alpha' ? ALPHA_BLEND : (options.blend as GPUBlendState | undefined);
    if (!blend && this.aaWidthCss > 0) {
      blend = ALPHA_BLEND;
    }
    const colorTargets: GPUColorTargetState = blend
      ? { format: options.format, blend }
      : { format: options.format };

    this.format = options.format;
    this.join = options.join ?? 'round';
    this.cap = options.cap ?? 'round';
    this.colorTargets = colorTargets;
    if (options.stroke) this.adoptStroke(options.stroke);
    this.gpuLines = this.createLines(colorTargets, false);

    this.flushUniforms();
  }

  /** The line's stages, or with `halo` the halo's (ticket 2268), in a pipeline for `colorTargets`. */
  private createLines(
    colorTargets: GPUColorTargetState,
    halo: boolean,
    part: Part = 'all'
  ): Late<GPULines> {
    const options = {
      colorTargets,
      vertexShaderBody: this.perVertex
        ? perVertexVertexBody(halo, this.ends)
        : vertexShaderBody(halo),
      fragmentShaderBody: this.perVertex
        ? perVertexFragmentBody(halo, this.ends, part)
        : fragmentShaderBody(halo, this.ends, part),
      depthStencil: partDepth(part),
      join: this.join,
      cap: this.cap,
    };
    return askThrough(this.device, device => createGPULines(device, options));
  }

  private adoptStroke(stroke: LineStroke): void {
    this.stroke = { ...stroke };
    this.join = stroke.join;
    // A butt end is drawn on a square cap's geometry, so that it is antialiased.
    this.cap = stroke.cap === 'round' ? 'round' : 'square';
    this.ends = stroke.cap;
    this.miterLimit = stroke.miterLimit;
  }

  /**
   * The line's corners and ends, and its dashes' ends (ticket 2379). The
   * miter limit is a uniform; a new join or cap builds the line's
   * pipelines again, so it is a constant of the display.
   */
  setStroke(stroke: LineStroke): void {
    const was = this.stroke;
    this.adoptStroke(stroke);
    if (was && was.join === stroke.join && was.cap === stroke.cap) return;
    this.strokeBuilds++;
    this.gpuLines.ifMade?.destroy();
    this.gpuLines = this.createLines(this.colorTargets, false);
    if (this.bindGroup) this.bindGroup = this.lineBindGroup();
    const halo = this.haloLines !== null;
    this.haloLines?.ifMade?.destroy();
    this.haloLines = null;
    this.haloBindGroup = null;
    if (halo) this.prepareHalo();
    this.pickLines?.destroy();
    this.pickLines = null;
    this.pickBindGroup = null;
    const once = { line: this.once.line !== null, halo: this.once.halo !== null };
    this.destroyOnce();
    if (once.line) this.prepareOnce(false);
    if (once.halo) this.prepareOnce(true);
  }

  private lineBindGroup(): Late<GPUBindGroup> {
    return new Late(() =>
      this.device.createBindGroup({
        layout: this.gpuLines.value.getBindGroupLayout(1),
        entries: this.bindings(),
      })
    );
  }

  /** What every draw of the line, its halo and its pick gives the library. */
  private drawProps(canvasPxWidth: number, canvasPxHeight: number) {
    return {
      vertexCount: this.dataLength,
      resolution: [canvasPxWidth, canvasPxHeight] as [number, number],
      ...(this.join === 'miter' && this.miterLimit !== undefined
        ? { miterLimit: this.miterLimit }
        : {}),
    };
  }

  /** Device pixels per CSS pixel; widths, the halo and dashes follow it. */
  setPixelRatio(dpr: number): void {
    if (!(dpr > 0) || dpr === this.dprPx) return;
    this.dprPx = dpr;
    const u = this.uniformData;
    u[AT.dpr] = dpr;
    u[AT.width] = (this.userWidthCss + this.aaWidthCss) * dpr;
    u[AT.aaWidth] = this.aaWidthCss * dpr;
    this.writeHaloUniforms();
    if (this.dashLengths.length > 0) this.writeDash();
    else this.flushUniforms();
  }

  /**
   * The halo (ticket 2268, D58 P3): `widthCss` CSS pixels on each side,
   * 0 for none, in `color` (not premultiplied; its alpha is the halo's
   * strength, and the line's opacity multiplies it). A uniform write.
   */
  setHalo(widthCss: number, color: readonly [number, number, number, number]): void {
    const w = Number.isFinite(widthCss) && widthCss > 0 ? widthCss : 0;
    this.ownHalo = { width: w, color: [color[0], color[1], color[2], color[3]] };
    if (this.writeHaloUniforms()) this.flushUniforms();
  }

  /**
   * The halo of what is selected (ticket 2654): in place of the line's own
   * and not faded with it, round all of the line
   * with `all`, else round the points `setData` gives as `marked`.
   */
  setMark(halo: SelectionHalo | null, all: boolean): void {
    this.mark = halo;
    this.allMarked = halo !== null && all;
    if (this.writeHaloUniforms()) this.flushUniforms();
  }

  /** The halos' uniforms, the line's and the selection's. Whether any changed. */
  private writeHaloUniforms(): boolean {
    const u = this.uniformData;
    const before = [...u.subarray(AT.haloColor, AT.markColor + 4), u[AT.flags]];
    const { width, color } = this.allMarked ? this.mark! : this.ownHalo;
    u.set(color, AT.haloColor);
    u[AT.halo] = width * this.dprPx;
    u[AT.mark] = (this.mark?.width ?? 0) * this.dprPx;
    u.set(this.mark?.color ?? [0, 0, 0, 0], AT.markColor);
    u[AT.flags] = (u[AT.flags] & ~ALL_MARKED) | (this.allMarked ? ALL_MARKED : 0);
    return [...u.subarray(AT.haloColor, AT.markColor + 4), u[AT.flags]].some(
      (v, i) => v !== before[i]
    );
  }

  /** The halo's width on each side, CSS pixels. Read by tests. */
  get haloWidth(): number {
    return this.uniformData[AT.halo] / this.dprPx;
  }

  /** Build the halo's pipeline now (a width a slider may raise from 0): nothing else. */
  prepareHalo(): void {
    this.haloLines ??= this.createLines({ format: this.format, blend: HALO_OVER }, true);
  }

  /** Whether the line has a halo to draw: its own, or at a point (ticket 2310). */
  hasHalo(): boolean {
    return (
      (this.uniformData[AT.halo] > 0 || this.vertexHaloMax > 0) &&
      this.bindGroup !== null &&
      this.dataLength >= 2
    );
  }

  /** The halo's widths per point, CSS px, -1 for the line's; null when it is one. Read by tests. */
  get haloWidths(): Float32Array | null {
    return this.vertexHalos;
  }

  /**
   * Draw the halo, before the line: the line, wider. The pipeline is
   * built at the first call.
   */
  drawHalo(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (!this.hasHalo()) return;
    if (this.dashed) this.updateArcs(canvasPxWidth, canvasPxHeight);
    this.prepareHalo();
    if (this.perVertex) this.writeHalos();
    const props = this.drawProps(canvasPxWidth, canvasPxHeight);
    const once = this.onceParts(pass, canvasPxWidth, canvasPxHeight, true);
    if (once && drawOnce(pass, [once])) return;
    this.haloBindGroup ??= this.device.createBindGroup({
      layout: this.haloLines!.value.getBindGroupLayout(1),
      entries: this.bindings(true),
    });
    this.haloLines!.value.draw(pass, props, [this.haloBindGroup]);
  }

  /**
   * How many points to have room for, for `n` of them (ticket 2610): as
   * many as now while they fit and fill an eighth, so a curve whose length
   * changes every frame keeps its buffers; past that twice as many, or
   * what one binding may hold.
   */
  private capacityFor(n: number): number {
    const have = this.capacity;
    // Never none: an empty line binds its buffers too.
    if (have === 0) return Math.max(64, n);
    if (n <= have && (have <= 1024 || n * 8 >= have)) return have;
    if (n < have) return Math.max(64, n);
    const most = Math.floor((this.device.limits?.maxStorageBufferBindingSize ?? Infinity) / 16);
    return Math.max(n, Math.min(2 * have, most));
  }

  /**
   * Per vertex, the halo's widths into their buffer (ticket 2310): made
   * before a halo is drawn, so a line with no halo has none.
   */
  private writeHalos(): void {
    if (!this.haloBuffer) {
      this.haloBuffer = this.device.createBuffer({
        label: 'line-halos',
        size: this.capacity * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.haloBindGroup = null;
      this.haloBufferStale = true;
    }
    if (!this.haloBufferStale) return;
    this.haloBufferStale = false;
    const halos = this.vertexHalos;
    if (halos && halos.length === this.dataLength) {
      this.device.queue.writeBuffer(this.haloBuffer, 0, halos);
    }
  }

  /** The buffers the pipelines read, by binding; with `halo` the halo's too (ticket 2310). */
  private bindings(halo = false): GPUBindGroupEntry[] {
    return [
      { binding: 0, resource: { buffer: this.dataBuffer! } },
      { binding: 1, resource: { buffer: this.uniformBuffer } },
      { binding: 2, resource: { buffer: this.arcBuffer! } },
      ...(this.colorBuffer ? [{ binding: 3, resource: { buffer: this.colorBuffer } }] : []),
      ...(halo && this.haloBuffer ? [{ binding: 4, resource: { buffer: this.haloBuffer } }] : []),
    ];
  }

  /**
   * The dash pattern (ticket 0671): visible lengths in CSS px,
   * alternating dash and gap, even in number (`declarative/dash.ts`'s
   * `dashLengths`); empty for a solid line. A uniform write: no shader
   * or pipeline.
   */
  setDash(lengths: readonly number[]): void {
    const same =
      lengths.length === this.dashLengths.length &&
      lengths.every((v, i) => v === this.dashLengths[i]);
    if (same) return;
    this.dashLengths = [...lengths];
    this.writeDash();
  }

  /** Whether the line is drawn dashed. Read by tests. */
  get dashed(): boolean {
    return this.uniformData[AT.dash] > 0;
  }

  /**
   * The dash scale (ticket 2266): multiplies the pattern's lengths; 0
   * draws solid; not finite or negative reads as 1. A uniform write, or
   * per vertex new arc lengths at the next draw: no shader or pipeline.
   */
  setDashScale(scale: number): void {
    const k = Number.isFinite(scale) && scale >= 0 ? scale : 1;
    if (k === this.dashScaleValue) return;
    this.dashScaleValue = k;
    // Per vertex, a point with no scale of its own takes this one.
    if (this.vertexDashScales) this.arcKey = null;
    else this.writeDash();
  }

  /** The line's dash scale. Read by tests. */
  get dashScale(): number {
    return this.dashScaleValue;
  }

  /** The dash uniforms for the current pattern, scale, width and pixel ratio. */
  private writeDash(): void {
    const was = this.dashed;
    // A scale per vertex is applied along the line; the pattern is its own.
    const k = this.vertexDashScales ? 1 : this.dashScaleValue;
    writeDash(
      this.uniformData,
      AT,
      dashUniforms(
        k === 1 ? this.dashLengths : this.dashLengths.map(l => l * k),
        this.userWidthCss,
        this.dprPx
      )
    );
    // Turning dashes on sums the arc lengths at the next draw.
    if (this.dashed && !was) this.arcKey = null;
    this.flushUniforms();
  }

  /**
   * Replace the line's points. `breakBefore` is an array of input
   * indices at which a fresh segment should start. For each in-range
   * non-zero break index a sentinel point (w=0 in clip space) is
   * inserted *between* the previous run's last point and the new
   * run's first point. webgpu-instanced-lines treats sentinels as
   * invalid endpoints and skips the adjacent segments, so the
   * discontinuity reads as a visual break without losing any real
   * endpoints.
   *
   * The arrays are kept, not copied: a view may need far pieces cut again.
   *
   * `attributes` (per-vertex mode only, tickets 0065, 1315, 2266, 2310):
   * a width, a color, an opacity, a dash scale and a halo width per point.
   * One left out is the line's uniform width, color, opacity, dash scale
   * or halo.
   */
  setData(
    xs: ArrayLike<number>,
    ys: ArrayLike<number>,
    breakBefore?: ArrayLike<number>,
    attributes: LineAttributes = {}
  ): void {
    const n = Math.min(xs.length, ys.length);
    const breaks = breakBefore ? new Set<number>(Array.from(breakBefore)) : null;
    // The longest piece along each axis: whether a view can need one cut.
    let [dx, dy] = [0, 0];
    for (let i = 1; i < n; i++) {
      const ax = Math.abs(xs[i] - xs[i - 1]);
      const ay = Math.abs(ys[i] - ys[i - 1]);
      if (!(ax < Infinity && ay < Infinity)) continue;
      if (ax > dx) dx = ax;
      if (ay > dy) dy = ay;
    }
    this.source = { xs, ys, n, breaks, attributes, longest: [dx, dy] };
    this.cutFor = null;
    if (!this.cutFar()) this.uploadPoints(xs, ys, n, breaks, attributes, null);
  }

  /**
   * Cut the pieces too long for `f32` to a window round the view (ticket
   * 2646), and upload what is left; the points as given again when none
   * is. Returns whether the points are now cut. The cut is kept while the
   * view stays well inside its window, so dashes hold still under a pan.
   */
  private cutFar(): boolean {
    const s = this.source;
    const m = this.baseMatrix;
    const [sx, sy] = [m[0], m[5]];
    const far =
      s !== null &&
      this.hasView &&
      Math.max(s.longest[0] * Math.abs(sx), s.longest[1] * Math.abs(sy)) > FAR_PIECE &&
      [m[1], m[3], m[4], m[7]].every(v => v === 0);
    const was = this.cutFor;
    const view = { cx: -m[12] / sx, cy: -m[13] / sy, sx, sy };
    if (far && was !== null && was.sx === sx && was.sy === sy) {
      const moved = [(view.cx - was.cx) * sx, (view.cy - was.cy) * sy];
      if (moved.every(d => Math.abs(d) < CUT_SLACK)) return was.cut;
    }
    const cut = far ? cutFarPieces(s.xs, s.ys, s.n, s.breaks, view) : null;
    this.cutFor = far ? { ...view, cut: cut !== null } : null;
    if (cut === null) {
      if (was?.cut && s !== null) {
        this.uploadPoints(s.xs, s.ys, s.n, s.breaks, s.attributes, null);
      }
      return false;
    }
    const between = (of: ArrayLike<number> | undefined, size = 1) =>
      of &&
      Float64Array.from({ length: cut.from.length * size }, (_, k) => {
        const [i, c] = [Math.floor(k / size), k % size];
        const [from, w] = [cut.from[i], cut.t[i]];
        const v = of[from * size + c];
        return w === 0 ? v : v + w * (of[(from + 1) * size + c] - v);
      });
    const a = s!.attributes;
    this.uploadPoints(
      cut.xs,
      cut.ys,
      cut.xs.length,
      new Set(cut.breaks),
      {
        width: between(a.width),
        color: between(a.color, 4),
        opacity: between(a.opacity),
        dashScale: between(a.dashScale),
        haloWidth: between(a.haloWidth),
        marked: between(a.marked),
      },
      cut.from
    );
    return true;
  }

  /** Upload points: those given, or the cut ones, with the given point each comes `from`. */
  private uploadPoints(
    xs: ArrayLike<number>,
    ys: ArrayLike<number>,
    n: number,
    breakSet: ReadonlySet<number> | null,
    attributes: LineAttributes,
    from: readonly number[] | null
  ): void {
    // Where a polyline starts after the first, as a flag per point: the
    // loop below asks it of every point, a set would hash each index.
    const starts = new Uint8Array(n);
    let outN = n;
    for (const idx of breakSet ?? []) {
      if (!(idx > 0 && idx < n)) continue;
      starts[idx] = 1;
      outN++;
    }

    // Subtract the origin in f64 so the f32 values keep their precision.
    const [ox, oy] = pickOrigin(xs, ys, n);
    const [ux, uy] = this.unit;
    const packed = new Float32Array(outN * 4);
    const absolute = new Float64Array(outN * 2);
    // Per-vertex mode: z is the width (negative: the break sentinel).
    // Otherwise z is the break flag. w is unused.
    const pv = this.perVertex;
    const { width, color, opacity, dashScale, haloWidth, marked } = attributes;
    this.someMarked = pv && marked !== undefined;
    const scales = pv && dashScale ? new Float64Array(outN).fill(NaN) : null;
    // The halo's width per point (ticket 2310); a break sentinel takes the point after it.
    const halos = pv && (haloWidth || marked) ? new Float32Array(outN).fill(-1) : null;
    let haloMax = 0;
    const relative = new Float64Array(outN * 2);
    // Per-vertex mode with a color (ticket 1315): one RGBA per uploaded
    // point; a break sentinel takes the point after it.
    const colors = pv && color ? new Float32Array(outN * 4) : null;
    let o = 0;
    for (let i = 0; i < n; i++) {
      if (colors) {
        const sentinel = starts[i];
        for (let s = 0; s <= sentinel; s++) {
          for (let c = 0; c < 4; c++) colors[(o + s) * 4 + c] = color![i * 4 + c];
        }
      }
      if (halos) {
        const h = haloWidth ? haloWidth[i] : -1;
        const m = marked?.[i] ?? 0;
        const v = m >= 1.5 ? FAINT : m ? MARKED : Number.isFinite(h) && h >= 0 ? h : -1;
        haloMax = Math.max(haloMax, v === MARKED || v === FAINT ? (this.mark?.width ?? 0) : v);
        halos[o] = v;
        if (starts[i]) halos[o + 1] = v;
      }
      if (starts[i]) {
        // Sentinel: position is irrelevant once w=0; reuse the upcoming
        // real point's coords to keep the buffer's numeric range tame.
        packed[o * 4] = (xs[i] - ox) / ux;
        packed[o * 4 + 1] = (ys[i] - oy) / uy;
        absolute[o * 2] = xs[i];
        absolute[o * 2 + 1] = ys[i];
        packed[o * 4 + 2] = pv ? -1 : 1; // → w = 0 in vertex shader
        packed[o * 4 + 3] = 0;
        relative[o * 2] = NaN;
        relative[o * 2 + 1] = NaN;
        o++;
      }
      packed[o * 4] = (xs[i] - ox) / ux;
      packed[o * 4 + 1] = (ys[i] - oy) / uy;
      absolute[o * 2] = xs[i];
      absolute[o * 2 + 1] = ys[i];
      relative[o * 2] = xs[i] - ox;
      relative[o * 2 + 1] = ys[i] - oy;
      if (pv) {
        const wi = width ? width[i] : 0;
        const w = Number.isFinite(wi) && wi > 0 ? wi : 0;
        packed[o * 4 + 2] = w;
        // An undefined opacity is 0: the line is not drawn there (ticket 2266).
        packed[o * 4 + 3] = opacity ? (Number.isFinite(opacity[i]) ? clamp01(opacity[i]) : 0) : 0;
        if (scales) {
          const k = dashScale![i];
          scales[o] = Number.isFinite(k) && k >= 0 ? k : NaN;
        }
      } else {
        packed[o * 4 + 2] = 0; // valid endpoint
        packed[o * 4 + 3] = 0;
      }
      o++;
    }
    if (pv) {
      const flags =
        (width ? 1 : 0) +
        (opacity ? 2 : 0) +
        (colors ? 4 : 0) +
        (scales ? 8 : 0) +
        (halos ? 16 : 0) +
        (this.allMarked ? ALL_MARKED : 0);
      this.vertexHalos = halos;
      this.vertexHaloMax = haloMax;
      this.haloBufferStale = true;
      const scaled = this.vertexDashScales !== null;
      this.vertexDashScales = scales;
      if (this.uniformData[AT.flags] !== flags) {
        this.uniformData[AT.flags] = flags;
        this.flushUniforms();
      }
      // The line's scale moves between the pattern and the arc lengths.
      if (scaled !== (scales !== null)) this.writeDash();
    }

    this.relative = relative;
    this.absolute = absolute;
    this.packed = packed;
    this.arcKey = null;
    this.uploaded = {
      n,
      from,
      breaks: breakSet ? [...breakSet].filter(i => i > 0 && i < n).sort((a, b) => a - b) : [],
    };
    this.membersStale = true;
    this.dataLength = outN;
    const capacity = this.capacityFor(outN);
    if (!this.dataBuffer || capacity !== this.capacity) {
      this.capacity = capacity;
      this.dataBuffer?.destroy();
      this.arcBuffer?.destroy();
      this.colorBuffer?.destroy();
      this.haloBuffer?.destroy();
      this.haloBuffer = null;
      this.dataBuffer = this.device.createBuffer({
        label: 'line-points',
        size: capacity * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      // Zero until the line is dashed: a solid line never reads it. Each
      // point has its arc length into it and out of it (ticket 2145), and
      // per vertex its dash scale (ticket 2266).
      this.arcBuffer = this.device.createBuffer({
        label: 'line-arcs',
        size: capacity * (pv ? 16 : 8),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      // Per vertex, the shader always declares the colors (ticket 1315):
      // unread until a color is set, so a curve without one costs a
      // buffer of its size and no other pipeline.
      this.colorBuffer = pv
        ? this.device.createBuffer({
            label: 'line-colors',
            size: capacity * 16,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          })
        : null;
      this.bindGroup = this.lineBindGroup();
      this.haloBindGroup = null;
      this.pickBindGroup = null;
    }
    this.device.queue.writeBuffer(this.dataBuffer, 0, packed);
    if (colors && this.colorBuffer) this.device.queue.writeBuffer(this.colorBuffer, 0, colors);

    if (ox !== this.origin[0] || oy !== this.origin[1]) {
      this.origin = [ox, oy];
      this.writeMatrix();
    }
  }

  /**
   * Set the input → clip-space transform matrix directly (column-major,
   * absolute input coordinates). Pass a Float64Array to keep precision
   * far from the origin; a Float32Array works as before.
   */
  setMatrix(mat: ArrayLike<number>): void {
    if (mat.length !== 16) throw new Error('LineRenderer.setMatrix expects 16 floats');
    for (let i = 0; i < 16; i++) this.baseMatrix[i] = mat[i];
    this.hasView = true;
    this.cutFar();
    this.writeMatrix();
  }

  /** Convenience: data-space → clip-space transform (the common case). */
  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    this.setMatrix(dataToClipMatrix64(viewport, rect, cssWidth, cssHeight));
  }

  /**
   * Upload `baseMatrix · translate(origin) · scale(unit)`. The
   * translation column is summed in f64 and rounded to f32 once, as a
   * clip-space-sized number.
   */
  private writeMatrix(): void {
    const m = this.baseMatrix;
    const unit = uploadUnits(m);
    const rescaled = unit[0] !== this.unit[0] || unit[1] !== this.unit[1];
    this.unit = unit;
    if (!this.rebaseIfFar() && rescaled) this.repack();
    writeUploadMatrix(m, this.origin, unit, this.uniformData.subarray(AT.matrix));
    this.flushUniforms();
  }

  /**
   * When the origin is far outside the view (`originIsFar`), take the point nearest the view as
   * the new origin and rewrite the uploaded positions (ticket 1240).
   * A set's points do not follow the view, so without this a pan along
   * a curve that runs far out draws it from f32 values far from the
   * origin, snapped to a coarse grid. Returns whether it did.
   */
  private rebaseIfFar(): boolean {
    if (!this.packed || !this.dataBuffer || !this.hasView) return false;
    const m = this.baseMatrix;
    const [ox, oy] = this.origin;
    if (!originIsFar(m, this.origin)) return false;
    const abs = this.absolute;
    const next = nearestToView(abs, abs.length / 2, m);
    if (next === null || (next[0] === ox && next[1] === oy)) return false;
    const [nx, ny] = next;
    const rel = this.relative;
    for (let k = 0; k < rel.length / 2; k++) {
      if (Number.isNaN(rel[k * 2])) continue;
      rel[k * 2] = abs[k * 2] - nx;
      rel[k * 2 + 1] = abs[k * 2 + 1] - ny;
    }
    this.origin = [nx, ny];
    this.arcKey = null;
    this.repack();
    return true;
  }

  /** Write the positions again, about the current origin and in the current unit. */
  private repack(): void {
    const { packed, absolute } = this;
    if (!packed || !this.dataBuffer) return;
    const [ox, oy] = this.origin;
    const [ux, uy] = this.unit;
    for (let k = 0; k < absolute.length / 2; k++) {
      packed[k * 4] = (absolute[k * 2] - ox) / ux;
      packed[k * 4 + 1] = (absolute[k * 2 + 1] - oy) / uy;
    }
    this.device.queue.writeBuffer(this.dataBuffer, 0, packed);
  }

  /** The line's uniform width, CSS px. */
  get lineWidthCss(): number {
    return this.userWidthCss;
  }

  setLineWidth(cssPx: number): void {
    this.userWidthCss = cssPx;
    this.uniformData[AT.width] = (this.userWidthCss + this.aaWidthCss) * this.dprPx;
    // A dash's round ends lie inside its length, which depends on the width.
    if (this.dashLengths.length > 0) this.writeDash();
    else this.flushUniforms();
  }

  setColor(r: number, g: number, b: number, a: number = 1): void {
    this.uniformData.set([r, g, b, a], AT.color);
    this.flushUniforms();
  }

  /**
   * `line-opacity` (ticket 2132): multiplies the alpha of every pixel the
   * line draws, from 0 to 1 (clamped; not finite reads as 1). A uniform
   * write: no shader or pipeline.
   */
  setOpacity(opacity: number): void {
    const o = clamp01(opacity);
    if (this.uniformData[AT.opacity] === o) return;
    this.uniformData[AT.opacity] = o;
    this.flushUniforms();
  }

  /** The line's opacity. Read by tests. */
  get opacity(): number {
    return this.uniformData[AT.opacity];
  }

  private flushUniforms(): void {
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);
  }

  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (!this.bindGroup || this.dataLength < 2) return;
    if (this.dashed) this.updateArcs(canvasPxWidth, canvasPxHeight);
    const props = this.drawProps(canvasPxWidth, canvasPxHeight);
    const once = this.onceParts(pass, canvasPxWidth, canvasPxHeight, false);
    if (once && drawOnce(pass, [once])) return;
    this.gpuLines.value.draw(pass, props, [this.bindGroup.value]);
  }

  /**
   * The core's and the edge's pipelines of the line, and of its halo, and
   * their bind groups over `buffers` (ticket 2653).
   */
  private once: Record<
    'line' | 'halo',
    { lines: Late<GPULines>[]; groups: GPUBindGroup[]; buffers: GPUBindGroupEntry[] } | null
  > = { line: null, halo: null };

  /**
   * Ask now for the pipelines of the line, or its halo, drawn once a
   * pixel: where it is see-through, or a slider may make it so.
   */
  prepareOnce(halo: boolean): void {
    const target = halo ? { format: this.format, blend: HALO_OVER } : this.colorTargets;
    this.once[halo ? 'halo' : 'line'] ??= {
      lines: [this.createLines(target, halo, 'core'), this.createLines(target, halo, 'edge')],
      groups: [],
      buffers: [],
    };
  }

  /**
   * The line's core and edge, or its halo's, where each pixel is to take
   * it once (D58 P1.6): it is see-through, in one opacity and one color
   * all along. Null where it builds up, or has nothing to draw.
   */
  onceParts(
    pass: GPURenderPassEncoder,
    canvasPxWidth: number,
    canvasPxHeight: number,
    halo: boolean
  ): OnceParts | null {
    const u = this.uniformData;
    const strength = halo ? u[AT.haloColor + 3] * u[AT.opacity] : u[AT.opacity];
    // A selected line's halo is drawn over whatever it crosses.
    if (halo && (this.allMarked || this.someMarked)) return null;
    // Flags: an opacity per point, a color per point. (The halo has one color.)
    if (strength >= 1 || (u[AT.flags] & (halo ? 2 : 6)) !== 0) return null;
    if (halo ? !this.hasHalo() : !this.bindGroup || this.dataLength < 2) return null;
    const draw = (k: 0 | 1) => () => {
      if (this.dashed) this.updateArcs(canvasPxWidth, canvasPxHeight);
      if (halo && this.perVertex) this.writeHalos();
      this.prepareOnce(halo);
      const made = this.once[halo ? 'halo' : 'line']!;
      const entries = this.bindings(halo);
      const bufferOf = (e: GPUBindGroupEntry) => (e.resource as GPUBufferBinding).buffer;
      const same =
        made.buffers.length === entries.length &&
        made.buffers.every((e, i) => bufferOf(e) === bufferOf(entries[i]));
      if (!same) {
        made.buffers = entries;
        made.groups = made.lines.map(l =>
          this.device.createBindGroup({ layout: l.value.getBindGroupLayout(1), entries })
        );
      }
      const props = this.drawProps(canvasPxWidth, canvasPxHeight);
      made.lines[k].value.draw(pass, props, [made.groups[k]]);
    };
    return { core: draw(0), edge: draw(1) };
  }

  private destroyOnce(): void {
    for (const key of ['line', 'halo'] as const) {
      for (const l of this.once[key]?.lines ?? []) l.ifMade?.destroy();
      this.once[key] = null;
    }
  }

  /**
   * The member of the collection each point of the next `setData` (and
   * the last) belongs to, by input index (ticket 2312); null when the
   * line is one drawing. Read only by a pick.
   */
  setMembers(members: ArrayLike<number> | null): void {
    this.members = members;
    this.membersStale = true;
  }

  /**
   * Draw the line into the pick target (D59 P1, ticket 2312): its own
   * coverage, as `entry`, each pixel with its point's member. The variant
   * is built at the first call.
   */
  drawPick(
    pass: GPURenderPassEncoder,
    canvasPxWidth: number,
    canvasPxHeight: number,
    entry: number
  ): void {
    if (!this.bindGroup || this.dataLength < 2) return;
    if (this.dashed) this.updateArcs(canvasPxWidth, canvasPxHeight);
    this.pickLines ??= createGPULines(pickDevice(this.device), {
      colorTargets: PICK_TARGET,
      vertexShaderBody: this.perVertex
        ? perVertexVertexBody(false, this.ends, true)
        : vertexShaderBody(false, true),
      fragmentShaderBody: pickFragmentBody(this.perVertex, this.ends),
      join: this.join,
      cap: this.cap,
    });
    const pick = (this.pick ??= new PickBinding(this.device));
    if (this.membersStale) {
      this.membersStale = false;
      const members = this.members;
      if (!members) pick.setMembers(PickMembers.none);
      else {
        // A break's sentinel takes the member of the point after it.
        const { n, breaks, from } = this.uploaded;
        const out = new Uint32Array(this.dataLength);
        let o = 0;
        let b = 0;
        for (let i = 0; i < n && o < out.length; i++) {
          const m = members[from ? from[i] : i] ?? 0;
          if (b < breaks.length && breaks[b] === i) {
            out[o++] = m;
            b++;
          }
          out[o++] = m;
        }
        pick.setMembers(PickMembers.table, out);
      }
    }
    const group = pick.bindGroup(this.pickLines.getBindGroupLayout(2), entry);
    this.pickBindGroup ??= this.device.createBindGroup({
      layout: this.pickLines.getBindGroupLayout(1),
      entries: this.bindings(),
    });
    this.pickLines.draw(pass, this.drawProps(canvasPxWidth, canvasPxHeight), [
      this.pickBindGroup,
      group,
    ]);
  }

  /**
   * Sum the arc lengths on screen (ticket 0671) unless the points, the
   * matrix (its translation to half a viewport) and the canvas size are
   * what they were summed for. A queue write before the pass is submitted, so this frame's draw
   * reads it.
   */
  private updateArcs(canvasPxWidth: number, canvasPxHeight: number): void {
    const m = this.baseMatrix;
    // The translation in half viewports: the sum counts a viewport either
    // side of the view, so a pan shorter than that keeps it (ticket 1013).
    const key = [
      m[0],
      m[1],
      m[3],
      m[4],
      m[5],
      m[7],
      Math.round(m[12]),
      Math.round(m[13]),
      canvasPxWidth,
      canvasPxHeight,
    ];
    if (this.arcKey && key.every((v, i) => v === this.arcKey![i])) return;
    this.arcKey = key;
    if (!this.arcBuffer) return;
    // `relative` is the points less the origin, so measure them with the
    // matrix that has the origin folded in (the one uploaded). With the
    // bare matrix the counted region slid off the view by the origin's
    // clip position, and a zoom-in left the far part solid (ticket 1243).
    const folded = new Float64Array(16);
    writeUploadMatrix(m, this.origin, [1, 1], folded);
    if (!this.perVertex) {
      const arcs = screenArcLengths(this.relative, folded, canvasPxWidth, canvasPxHeight);
      this.device.queue.writeBuffer(this.arcBuffer, 0, arcs);
      return;
    }
    // Per vertex (ticket 2266): each point's scale, its own or the line's,
    // and the arc length in the pattern's units at that scale.
    const n = this.relative.length >> 1;
    const own = this.vertexDashScales;
    const scales = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = own ? own[i] : NaN;
      scales[i] = Number.isNaN(k) ? this.dashScaleValue : k;
    }
    const arcs = screenArcLengths(
      this.relative,
      folded,
      canvasPxWidth,
      canvasPxHeight,
      own ? scales : undefined
    );
    const out = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) {
      out[4 * i] = arcs[2 * i];
      out[4 * i + 1] = arcs[2 * i + 1];
      out[4 * i + 2] = scales[i];
    }
    this.device.queue.writeBuffer(this.arcBuffer, 0, out);
  }

  destroy(): void {
    this.uniformBuffer.destroy();
    this.dataBuffer?.destroy();
    this.arcBuffer?.destroy();
    this.colorBuffer?.destroy();
    this.haloBuffer?.destroy();
    this.gpuLines.ifMade?.destroy();
    this.haloLines?.ifMade?.destroy();
    this.destroyOnce();
    this.pickLines?.destroy();
    this.pick?.destroy();
  }
}

/**
 * The arc length on screen at each point, device pixels from the start of
 * its piece (ticket 0671), as two values: `[2i]` as the end of the segment
 * into point `i`, `[2i + 1]` as the start of the segment out of it. The
 * shader interpolates a segment from its start's second value to its
 * end's first. `points` are (x, y) pairs in input space, `matrix` the
 * column-major input → clip matrix, and the canvas `width` × `height`
 * device pixels. A non-finite point (a break sentinel, NaN) ends a piece;
 * the next starts again at 0.
 *
 * Only the part of each segment inside the view grown by a viewport on
 * every side (clip coordinates in [-3, 3]) adds to the length carried on
 * (ticket 1013). A curve sampled far off-screen, such as a polynomial's
 * branches, would otherwise put lengths of 10⁸ px and more on its visible
 * points. An f32 steps by more than a dash period there, so the pattern
 * turns to noise. A pan within the margin moves no length.
 *
 * A segment that crosses that region's edge still runs at one pixel of
 * length per pixel along it (ticket 2145): its values are those of a line
 * through the length where it enters, so the far end's value may be
 * large, and it is that segment's alone. A point with one length could
 * not be both the far end of a segment leaving the region and the start
 * of the next one back, and the segment leaving it stretched its dashes
 * into long tapered slivers along a pole's asymptote. A segment whose two
 * ends are both far out, longer than `EXACT_ARC` px, keeps the length it
 * has inside: an f32 cannot hold its ends finely enough to dash it.
 *
 * With `scales` (ticket 2266), a dash scale at each point, a segment's
 * length is divided by the mean of its ends' scales, so the length is in
 * the pattern's units and the pattern runs at the local scale; a segment
 * whose scale is 0 (solid) adds nothing.
 */
export function screenArcLengths(
  points: ArrayLike<number>,
  matrix: ArrayLike<number>,
  width: number,
  height: number,
  scales?: ArrayLike<number>
): Float32Array {
  const n = points.length >> 1;
  const out = new Float32Array(2 * n);
  const hx = width / 2;
  const hy = height / 2;
  let s = 0;
  let px = NaN;
  let py = NaN;
  for (let i = 0; i < n; i++) {
    const x = points[2 * i];
    const y = points[2 * i + 1];
    const w = matrix[3] * x + matrix[7] * y + matrix[15];
    const sx = ((matrix[0] * x + matrix[4] * y + matrix[12]) / w) * hx;
    const sy = ((matrix[1] * x + matrix[5] * y + matrix[13]) / w) * hy;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) {
      s = 0;
      px = py = NaN;
      continue;
    }
    if (Number.isFinite(px)) {
      let d = Math.hypot(sx - px, sy - py);
      if (scales) {
        const k = (scales[i - 1] + scales[i]) / 2;
        d = k > 0 ? d / k : 0;
      }
      const span = d > 0 ? insideSpan(px / hx, py / hy, sx / hx, sy / hy) : null;
      if (!span) {
        out[2 * i - 1] = s;
        out[2 * i] = s;
      } else {
        const [t0, t1] = span;
        if (t0 > 0 && t1 < 1 && d > EXACT_ARC) {
          out[2 * i - 1] = s;
          out[2 * i] = s + (t1 - t0) * d;
        } else {
          out[2 * i - 1] = Math.max(-MAX_ARC, s - t0 * d);
          out[2 * i] = Math.min(MAX_ARC, s + (1 - t0) * d);
        }
        s += (t1 - t0) * d;
      }
    } else {
      s = 0;
      out[2 * i] = 0;
    }
    out[2 * i + 1] = s;
    px = sx;
    py = sy;
  }
  return out;
}

/**
 * The longest segment, device px, with both ends outside the counted
 * region that is dashed at its true length: an f32 holds its ends' arc
 * lengths to within a pixel (ticket 2145).
 */
const EXACT_ARC = 2 ** 24;

/** An arc length an f32 holds, and a varying interpolates, without overflow. */
const MAX_ARC = 1e30;

/** The half-width of the region, clip coordinates, whose length counts. */
const ARC_REGION = 3;

/**
 * The part of the segment from (ax, ay) to (bx, by), clip coordinates,
 * inside the square [-ARC_REGION, ARC_REGION]², as parameters [t0, t1]
 * along it (Liang–Barsky), or null when none of it is.
 */
function insideSpan(ax: number, ay: number, bx: number, by: number): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const edges: [number, number][] = [
    [-dx, ax + ARC_REGION],
    [dx, ARC_REGION - ax],
    [-dy, ay + ARC_REGION],
    [dy, ARC_REGION - ay],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return t1 > t0 ? [t0, t1] : null;
}

/**
 * The finite point of the (x, y) pairs `xy` nearest the center of the
 * view `m` maps to clip space (in its larger clip coordinate), or null
 * if there is none.
 */
function nearestToView(xy: Float64Array, n: number, m: ArrayLike<number>): [number, number] | null {
  let best = Infinity;
  let at = -1;
  for (let i = 0; i < n; i++) {
    const x = xy[i * 2];
    const y = xy[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const d = Math.max(
      Math.abs(m[0] * x + m[4] * y + m[12]),
      Math.abs(m[1] * x + m[5] * y + m[13])
    );
    if (d < best) {
      best = d;
      at = i;
    }
  }
  return at < 0 ? null : [xy[at * 2], xy[at * 2 + 1]];
}

/**
 * The finite point nearest the middle of the data, or (0, 0) if there
 * is none. The middle of a curve's samples is near the view it was
 * sampled for, and skipping non-finite or edge values keeps one huge
 * outlier from becoming the origin. A set's samples do not follow the
 * view, so its middle may be far from it: `rebaseIfFar` then moves the
 * origin to the point nearest the view (ticket 1240).
 */
function pickOrigin(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number): [number, number] {
  const mid = n >> 1;
  for (let d = 0; d <= mid + 1; d++) {
    for (const i of [mid - d, mid + d]) {
      if (i < 0 || i >= n) continue;
      if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) return [xs[i], ys[i]];
    }
  }
  return [0, 0];
}
