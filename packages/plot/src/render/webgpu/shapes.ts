/*! Inigo Quilez, 2D distance functions
 * (the isosceles triangle, the ellipse estimate in Versiera's shapes):
 * https://iquilezles.org/articles/distfunctions2d/
 *
 * SPDX-License-Identifier: MIT
 *
 * Copyright © Inigo Quilez
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to
 * the following conditions:
 *
 * The above copyright notice and this permission notice shall be included
 * in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 * OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
 * IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 * CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
 * TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

/**
 * Shape renderers for D34's drawings (tickets 0467, 0468): circles,
 * polygons and segments (D58 P4, ticket 2267), each a set of instances drawn with one shader
 * module and one pipeline, built in the constructor.
 *
 * Geometry is in data units and sizes in CSS pixels (D34 §5): a circle's
 * radius is in data units, so it is an ellipse on screen when the axes
 * are not equal-scaled; a stroke's width and a head's size are in
 * pixels and stay constant under zoom. Every shape is shaded by a signed
 * distance in device pixels, so edges are antialiased and exact at every
 * zoom with no re-tessellation, and the fill and the stroke are composed
 * in one fragment (premultiplied, `one, one-minus-src-alpha`), as 0529's
 * point markers are: a translucent fill never shows through a
 * translucent stroke.
 *
 * Appearance is D58 P6's two parts: the `line` (the outline: `color`,
 * `lineWidth`, centered on the outline, 0 for none, and `lineOpacity`)
 * and the `fill` (`fill`, a color, and `fillOpacity`, 0 for none), and
 * `opacity` multiplies both. Where the line's opacity is below 1 the fill
 * reaches under it, to the outline at 0, so a filled shape with no
 * outline is the whole shape. All of them are uniforms, and new geometry
 * (a slider moved) is a buffer write; more instances than fit is new
 * storage buffers and a new bind group, never a new module or pipeline.
 *
 * **Per instance** (D54 §3, ticket 0581): a collection of drawings may give each
 * instance its own color, `lineWidth`, `opacity`, fill color, line and
 * fill opacities (ticket 2270) and (segments) `headSize` (`setPerInstance`). They live in one more storage buffer,
 * read where a uniform flag says so (as the point markers' per-point
 * sizes and colors, ticket 0529), so turning them on or off builds
 * nothing. A per-instance `lineWidth` that is undefined or negative
 * leaves its instance out (`not-drawn`, ticket 0520); an undefined color,
 * opacity or head size takes the uniform (`unset`).
 *
 * Coordinates follow `LineRenderer`'s precision scheme (ticket 0165):
 * uploaded relative to an origin near the data, subtracted in f64, and
 * the origin folded into the data → clip matrix in f64.
 *
 * **Polygon fill.** A polygon is filled by the **even-odd rule**,
 * computed per fragment: each fragment counts the polygon's edges that
 * cross the horizontal ray to its right, and is inside when the count is
 * odd. So a non-convex polygon fills exactly, and a self-intersecting
 * one (a pentagram drawn as `polygon` of its five points in star order)
 * leaves the regions it winds twice unfilled, as SVG's `fill-rule:
 * evenodd` does. The fill's edge is antialiased by the distance to the
 * nearest edge, which also draws the stroke (round joins). Nothing is
 * triangulated on the CPU, so moving a vertex is a buffer write. To keep
 * the per-fragment cost to a few edges, the edges are bucketed into
 * horizontal bands of the polygon's bounding box on the CPU when the
 * vertices change; a fragment tests only its band's edges for the
 * crossing count, and the bands within its stroke's reach for distance.
 *
 * **Shared edges** (ticket 2227). Two polygons of a set that share an
 * edge would each antialias their side of it, and the second blends
 * over the first, so a translucent region drawn as strips showed a
 * lighter seam along every joint. `sharedEdges` finds, on the CPU, the
 * polygon across each edge (the same two ends, opposite sides); where
 * that neighbor's fill is the same, the edge is no edge of the fill: a
 * pixel there is filled by the one polygon whose even-odd test holds
 * it, wholly, and the fill's antialiasing near the joint's ends is left
 * to the polygon on whose side the pixel is. So the set blends as one
 * shape. The test reads the pixel's position from its framebuffer
 * coordinates, not a varying, so both polygons agree on it exactly. The
 * outline is unchanged: each polygon strokes its own edges. Polygons of
 * different fills, or of different cells, keep antialiased edges.
 *
 * **Dashes** (ticket 0671, `setDash`): the outline of a circle or a
 * polygon, and a segment, may be dashed. The pattern is a uniform
 * (as the line renderer's, `dash.ts`), so a solid outline and a dashed
 * one share the module and pipeline. A circle's position along its
 * outline is its angle (the ellipse's parameter, so an ellipse's dashes
 * stretch a little where it is flattest); a polygon's is its arc length
 * on screen, a per-vertex prefix sum on the CPU redone at draw time when
 * the zoom changes. A closed outline stretches the pattern to fit a whole
 * number of periods, so it has no seam. In a dash's gap the fill reaches
 * the outline. A segment's pattern starts at its first point; its ends
 * stay square.
 *
 * **Dash scale** (ticket 0710): `setDashScale` multiplies the pattern's
 * lengths, and a set may give each instance its own (`PerInstance`'s
 * `dashScale`, the per-instance buffer's free fourth size); 0 draws that
 * instance solid. So a set mixes solid and dashed members with one
 * pattern, a uniform, and the scale a buffer write. The shapes' uniforms
 * hold the pattern's visible lengths rather than `dash.ts`'s dash
 * intervals, and the shader places each dash, its round ends inside its
 * length, at the instance's own scale and width (`dashGapOf`).
 *
 * **Halo** (ticket 2268, D58 P3, P6): `setHalo` gives the outline (a
 * segment's line and heads) a band of a color on each side, drawn by
 * `drawHalo` before the outlines. It is the same module with `HALO` true
 * and a pipeline of its own, built the first time a halo is drawn: the outline's distance grown by
 * the halo, in the halo's color at the line's opacity and the drawing's,
 * premultiplied. A set may give each instance its own width
 * (`PerInstance`'s `haloWidth`). Where an outline has no width there is
 * no halo.
 *
 * **Fill per pixel** (ticket 2547): a circle's or a polygon's fill whose
 * color or opacity reads the plane is a function in WGSL (`PixelFill`),
 * written into the module, its uniforms in bind group 1. The instance's
 * own numbers (what the set's names give it) are a storage buffer there,
 * so a slider and a new set are buffer writes; only a new expression
 * builds a pipeline. Where the function has no value the fill is the
 * inherited one.
 *
 * ## Provenance (ticket 1230)
 *
 * The signed-distance functions in the WGSL below (`sdHead`, the
 * isosceles triangle; `sdEllipse`, the gradient-estimate form) follow Inigo
 * Quilez's 2D distance functions,
 * https://iquilezles.org/articles/distfunctions2d/ and their Shadertoy
 * versions, published under the MIT license, whose notice is the `/*!`
 * block at the top of this file (ticket 1231).
 */

import { lineGlowWgsl, MARK_FAINT, REST_GLOW, type Marks, type SelectionHalo } from './mark.js';
import { drawOnce, partDepth, partWgsl, type OnceParts, type Part } from './frame-depth.js';
import type { Viewport, PlotRect } from '../viewport.js';
import { dataToClipMatrix64 } from '../viewport.js';
import { originIsFar, uploadUnit, uploadUnits, writeUploadMatrix } from '../upload-origin.js';
import { DASH_FIELDS, MAX_DASHES } from './dash.js';
import { uniformLayout, writeIdentity } from './uniform-layout.js';
import { circleOffset, clipSegment, lineAbout, type LineAbout } from './far-geometry.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, PickMembers, pickEntry, pickWgsl } from './pick.js';
import { askRender, Late, type Asked } from './ask-pipeline.js';
import { compileChecked, type CheckedPipeline, type CompileStatus } from './shader-check.js';
import type { LineStroke } from './data-lines.js';

type CapType = LineStroke['cap'];

export type RGBA = [number, number, number, number];
/** A fill's color, not premultiplied; drawn at the fill's opacity (D58 P6). */
export type Fill = RGBA;

/** Which ends of a segment have a head (D58 P3, `line-head`). */
export const LINE_HEADS = ['end', 'start', 'both', 'none'] as const;
export type LineHead = (typeof LINE_HEADS)[number];

export interface ShapeRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** The stroke color, not premultiplied. Default: the curve blue. */
  color?: RGBA;
  /** The fill's color. Default: the stroke color. */
  fill?: Fill;
  /** The fill's opacity, 0 to 1 (D58 P6). Default 0, no fill. */
  fillOpacity?: number;
  /** Stroke width in CSS pixels. Default 2. */
  lineWidth?: number;
  /** The stroke's opacity, 0 to 1 (D58 P6). Default 1. */
  lineOpacity?: number;
  /** Multiplies the alpha of both, 0 to 1. Default 1. */
  opacity?: number;
  /** Antialiasing band in CSS pixels. Default 1. */
  aaWidth?: number;
  /** A fill computed per pixel (ticket 2547): circles and polygons. */
  pixelFill?: PixelFill;
}

/** A fill computed per pixel (ticket 2547). */
export interface PixelFill {
  /**
   * WGSL: `fn versiera_fill_color(p: vec2<f32>, w: f32) -> vec4<f32>`, not
   * premultiplied, its alpha below 0 where there is none (`w` is a
   * field's value, 0 here), and
   * `fn versiera_fill_opacity(p: vec2<f32>) -> f32`, below 0 where there is
   * none, `p` in data units; with the uniforms `U` at group 1, binding 0,
   * when `uniformBytes` is not 0. With `inputs`, both read the private
   * array `versiera_in`, which the renderer fills per instance.
   */
  wgsl: string;
  uniformBytes: number;
  /** How many numbers each instance has (`PerInstance.fillInputs`). */
  inputs: number;
  /** The other resources the module declares in group 1. */
  entries: readonly GPUBindGroupEntry[];
}

/** The instances' numbers' binding in group 1, past any the module declares. */
const FILL_INPUTS_BINDING = 15;

/** The largest f32: what a shader reads as no value (math's not-drawn marker). */
const NO_VALUE = 3.4028234663852886e38;

/** `paint`: instance `ii`'s style, with its fill at a framebuffer position. */
function paintWgsl(fill: PixelFill | undefined): string {
  if (!fill) {
    return /* wgsl */ `
fn paint(s: Style, ii: u32, px: vec2f) -> Style {
  return s;
}
`;
  }
  const load =
    fill.inputs === 0
      ? ''
      : `for (var k = 0u; k < ${fill.inputs}u; k++) {
    versiera_in[k] = fillInputs[ii * ${fill.inputs}u + k];
  }`;
  return /* wgsl */ `
${fill.wgsl}
${
  fill.inputs === 0
    ? ''
    : `@group(1) @binding(${FILL_INPUTS_BINDING}) var<storage, read> fillInputs: array<f32>;`
}
fn paint(s: Style, ii: u32, px: vec2f) -> Style {
  var o = s;
  ${load}
  let p = pixelData(px) * u.unit + u.origin;
  let c = versiera_fill_color(p, 0.0);
  if (c.a >= 0.0) {
    o.fill = c;
  }
  let a = versiera_fill_opacity(p);
  if (a >= 0.0) {
    o.fillOpacity = min(a, 1.0);
  }
  return o;
}
`;
}

/**
 * Per-instance appearance (ticket 0581), indexed like `setData`'s input
 * (instance `i` of the arrays given there), each optional: `color` is
 * `[r, g, b, a, …]` not premultiplied (a non-finite entry takes the
 * uniform color), as is `fillColor`; `lineWidth` and `headSize` CSS
 * pixels, `opacity`, `lineOpacity` and `fillOpacity` 0–1.
 * A `lineWidth` that is not a finite number of at least 0 leaves its
 * instance out; any other non-finite value takes the uniform.
 */
export interface PerInstance {
  color?: ArrayLike<number> | null;
  lineWidth?: ArrayLike<number> | null;
  opacity?: ArrayLike<number> | null;
  headSize?: ArrayLike<number> | null;
  /**
   * Multiplies the dash pattern's lengths (ticket 0710); 0 is solid. A
   * value that is not a finite number of at least 0 takes the uniform.
   */
  dashScale?: ArrayLike<number> | null;
  /** The fill's color (ticket 2270), as `color`. */
  fillColor?: ArrayLike<number> | null;
  /** The outline's opacity (ticket 2270). */
  lineOpacity?: ArrayLike<number> | null;
  /** The fill's opacity (ticket 2270). */
  fillOpacity?: ArrayLike<number> | null;
  /** A per-pixel fill's numbers (`PixelFill.inputs`, ticket 2547), a column each. */
  fillInputs?: readonly ArrayLike<number>[] | null;
  /**
   * The halo's width on each side, CSS pixels (ticket 2268). A value that
   * is not a finite number of at least 0 takes the uniform.
   */
  haloWidth?: ArrayLike<number> | null;
}

export interface SegmentRendererOptions extends ShapeRendererOptions {
  /** Which ends have a head. Default `'none'`. */
  heads?: LineHead;
  /** The head's length in CSS pixels. Default 10. */
  headSize?: number;
  /** How an end with no head is drawn (ticket 2782). Default `'butt'`. */
  cap?: CapType;
}

/** The uniforms, shared by the three shaders. */
const UNIFORMS = uniformLayout('Shapes', {
  /** Data (relative to the origin) → clip. */
  matrix: 'mat4x4f',
  /** The fill, not premultiplied. */
  fill: 'vec4f',
  /** The line, not premultiplied. */
  stroke: 'vec4f',
  /** The canvas in device pixels. */
  viewport: 'vec2f',
  /** Device pixels, as is `aa`. */
  lineWidth: 'f32',
  aa: 'f32',
  opacity: 'f32',
  /** Device pixels (segments). */
  headSize: 'f32',
  /** Bit 0 at the end, bit 1 at the start; bits 2 and 3 the caps, round and square (segments). */
  heads: 'f32',
  /** Per-instance values in use (`PER_*`). */
  flags: 'f32',
  /** The line's opacity and the fill's (ticket 2270). */
  lineOpacity: 'f32',
  fillOpacity: 'f32',
  /** The halo's width on each side, device px (ticket 2268), and the selection halo's (ticket 2654). */
  haloWidth: 'f32',
  markWidth: 'f32',
  /**
   * `dash.z` is the dash scale (ticket 0710). `dashes` holds the visible
   * lengths, dash then gap: each instance's width places their round ends.
   */
  ...DASH_FIELDS,
  /** The halo's color, not premultiplied (ticket 2268). */
  haloColor: 'vec4f',
  /** The data coordinates' origin (ticket 2547), and the unit they are uploaded in. */
  origin: 'vec2f',
  unit: 'vec2f',
  /** The selection halo's color, not premultiplied (ticket 2654). */
  markColor: 'vec4f',
});
const AT = UNIFORMS.at;

/** Flags: which per-instance values the shaders read (ticket 0581). */
const PER_COLOR = 1;
const PER_LINE_WIDTH = 2;
const PER_OPACITY = 4;
const PER_HEAD_SIZE = 8;
/** Ticket 2270: the fill's color. */
const PER_FILL_COLOR = 16;
/** Ticket 0710: the dash scale. */
const PER_DASH_SCALE = 32;
/** Ticket 2270: the line's and the fill's opacities. */
const PER_LINE_OPACITY = 64;
const PER_FILL_OPACITY = 128;
/** Ticket 2268: the halo's width. */
const PER_HALO_WIDTH = 256;
/** Ticket 2654: every instance is selected, so the halo in the uniforms is the selection's. */
const ALL_MARKED = 512;
/** In place of an instance's halo width: it is selected, and takes the selection's halo. */
const MARKED = -2;
/** As `MARKED`, at `REST_GLOW` of the halo's alpha: the rest of a cell whose member is picked. */
const FAINT = -3;
/** Every per-instance flag. */
const PER_ANY =
  PER_HALO_WIDTH |
  PER_COLOR |
  PER_LINE_WIDTH |
  PER_OPACITY |
  PER_HEAD_SIZE |
  PER_DASH_SCALE |
  PER_FILL_COLOR |
  PER_LINE_OPACITY |
  PER_FILL_OPACITY;
/** Lengths the uniforms hold (`dashLengths` gives at most 14: an odd 7 doubled). */
const DASH_LENGTHS = 2 * MAX_DASHES;
/**
 * Floats per instance: color (4), fill color (4), then lineWidth,
 * opacity, headSize (device px), dashScale, then the line's and the
 * fill's opacities, the halo's width (device px) and one unused.
 */
const INSTANCE_FLOATS = 16;

/** A head's half-width, as a multiple of its length. */
export const HEAD_ASPECT = 0.4;

/**
 * The uniforms, and per-instance values at `binding` (ticket 0581);
 * `halo` makes the module the halo's (ticket 2268).
 */
const uniformsWgsl = (
  binding: number,
  halo: boolean,
  pick = false,
  part: Part = 'all'
) => /* wgsl */ `
// The halo's module (ticket 2268): the outline's halo, not the drawing.
const HALO: bool = ${halo};

${UNIFORMS.wgsl}
@group(0) @binding(0) var<uniform> u: Shapes;

// Per instance (ticket 0581): color and fill color (alpha < 0 for
// none), then lineWidth, opacity and headSize, device pixels, and the
// dash scale (ticket 0710), then the line's and the fill's opacities
// (ticket 2270) and the halo's width (ticket 2268); < 0 for none.
struct Inst {
  color: vec4f,
  fill: vec4f,
  sizes: vec4f,
  parts: vec4f,
};
@group(0) @binding(${binding}) var<storage, read> inst: array<Inst>;

// An instance's appearance: the uniforms, or its own values where a flag says so.
struct Style {
  fill: vec4f,
  stroke: vec4f,
  lineWidth: f32,
  opacity: f32,
  headSize: f32,
  dashScale: f32,
  lineOpacity: f32,
  fillOpacity: f32,
  halo: f32,
  // The halo's color, its alpha faded with the drawing.
  haloColor: vec4f,
  marked: bool,
};

fn styleOf(ii: u32) -> Style {
  var s = Style(
    u.fill, u.stroke, u.lineWidth, u.opacity, u.headSize, u.dash.z, u.lineOpacity, u.fillOpacity, u.haloWidth,
    u.haloColor, (u32(u.flags) & ${ALL_MARKED}u) != 0u
  );
  let f = u32(u.flags);
  if ((f & ${PER_ANY}u) != 0u) {
    let p = inst[ii];
    if ((f & ${PER_COLOR}u) != 0u && p.color.a >= 0.0) {
      s.stroke = p.color;
    }
    if ((f & ${PER_FILL_COLOR}u) != 0u && p.fill.a >= 0.0) {
      s.fill = p.fill;
    }
    if ((f & ${PER_LINE_OPACITY}u) != 0u && p.parts.x >= 0.0) {
      s.lineOpacity = p.parts.x;
    }
    if ((f & ${PER_FILL_OPACITY}u) != 0u && p.parts.y >= 0.0) {
      s.fillOpacity = p.parts.y;
    }
    if ((f & ${PER_LINE_WIDTH}u) != 0u) {
      s.lineWidth = max(p.sizes.x, 0.0);
    }
    if ((f & ${PER_OPACITY}u) != 0u && p.sizes.y >= 0.0) {
      s.opacity = p.sizes.y;
    }
    if ((f & ${PER_HEAD_SIZE}u) != 0u && p.sizes.z >= 0.0) {
      s.headSize = p.sizes.z;
    }
    if ((f & ${PER_DASH_SCALE}u) != 0u && p.sizes.w >= 0.0) {
      s.dashScale = p.sizes.w;
    }
    if ((f & ${PER_HALO_WIDTH}u) != 0u && !s.marked) {
      if (p.parts.z == ${MARKED}.0 || p.parts.z == ${FAINT}.0) {
        s.marked = true;
        s.halo = u.markWidth;
        s.haloColor = u.markColor;
        if (p.parts.z == ${FAINT}.0) { s.haloColor.a *= ${REST_GLOW}; }
      } else if (p.parts.z >= 0.0) {
        s.halo = p.parts.z;
      }
    }
  }
  if (!s.marked) {
    s.haloColor.a *= s.lineOpacity * s.opacity;
  }
  return s;
}

// The halo's color at coverage cover (ticket 2268), premultiplied: it
// fades with the line's opacity and the drawing's, the selection's not.
// The selection's fades with the distance out from the ink (ticket 2694).
fn haloPaint(cover: f32, out: f32, s: Style) -> vec4f {${partWgsl(part, 'cover')}
  let glow = select(1.0, ${lineGlowWgsl('1.0 - out / max(s.halo, 1e-3)')}, s.marked);
  let a = cover * s.haloColor.a * glow;
  if (a <= 0.0) {
    discard;
  }
  return vec4f(s.haloColor.rgb * a, a);
}

// The pattern's period for an instance, device pixels; 0 (or less) is
// solid (tickets 0671, 0710). So is the selection's halo where there is no
// outline to dash; elsewhere it goes round each dash (ticket 2790).
fn dashPeriod(s: Style) -> f32 {
  if (HALO && s.marked && s.lineWidth <= 0.0) {
    return 0.0;
  }
  return u.dash.x * s.dashScale;
}

// The distance along the outline, device pixels, from position along to
// the nearest dash of the pattern at the instance's scale, 0 inside one.
// Each visible length holds its dash's round ends, at the instance's own
// width, so the center-line segment is the length less the width (0, a
// dot, when shorter). stretch scales the pattern (a closed outline fits a
// whole number of periods); 1 for none. Only call it when dashPeriod > 0.
fn dashGapOf(along: f32, stretch: f32, s: Style) -> f32 {
  let k = s.dashScale;
  let period = u.dash.x * k;
  let q = along / stretch;
  let m = q - period * floor(q / period);
  var g = 1e30;
  var t = 0.0;
  let n = min(u32(u.dash.y), ${DASH_LENGTHS}u);
  for (var i = 0u; i + 1u < n; i += 2u) {
    let on = u.dashes[i / 4u][i % 4u] * k;
    let off = u.dashes[(i + 1u) / 4u][(i + 1u) % 4u] * k;
    let e = 0.5 * min(on, s.lineWidth);
    let a = t + e;
    let b = t + on - e;
    // The dash, and its copies a period either side (the pattern wraps).
    let d0 = max(max(a - m, m - b), 0.0);
    let d1 = max(max(a + period - m, m - b - period), 0.0);
    let d2 = max(max(a - period - m, m - b + period), 0.0);
    g = min(g, min(d0, min(d1, d2)));
    t += on + off;
  }
  return g * stretch;
}

// Device pixels per data unit, on each axis (the matrix is axis-aligned).
fn pxPerData() -> vec2f {
  return abs(vec2f(u.matrix[0][0], u.matrix[1][1])) * 0.5 * u.viewport;
}

// A framebuffer position (the canvas is the viewport) in data units
// relative to the origin; the matrix is axis-aligned.
fn pixelData(px: vec2f) -> vec2f {
  let clip = vec2f(px.x / u.viewport.x * 2.0 - 1.0, 1.0 - px.y / u.viewport.y * 2.0);
  return (clip - vec2f(u.matrix[3][0], u.matrix[3][1])) / vec2f(u.matrix[0][0], u.matrix[1][1]);
}

// Fill and stroke from a signed distance in device pixels (negative
// inside), premultiplied; as the point markers (ticket 0529). The fill
// stops at the stroke's inner edge under an opaque line and reaches
// under it as the line's opacity falls, to the outline at 0 (ticket
// 2270), so a fill with no outline is the whole shape.
fn shade(d: f32, s: Style) -> vec4f {
  return shadeFill(d, d, s);
}

// shade, with the fill's edge at signed distance dFill: a polygon's edge
// shared with a neighbor of the same fill is no edge of the fill (ticket
// 2227), so the two fill their pixels once between them.
fn shadeFill(d: f32, dFill: f32, s: Style) -> vec4f {
  let aa = max(u.aa, 1e-3);
  let hw = 0.5 * s.lineWidth;
  if (HALO) {
    // The band round the outline, grown by the halo on each side.
    // The selection's is there with no outline too (ticket 2654).
    if ((hw <= 0.0 && !s.marked) || s.halo <= 0.0) {
      discard;
    }
    let r = hw + s.halo;
    return haloPaint(clamp(0.5 - (d - r) / aa, 0.0, 1.0) - clamp(0.5 - (d + r) / aa, 0.0, 1.0), abs(d) - hw, s);
  }
  let outer = clamp(0.5 - (d - hw) / aa, 0.0, 1.0);
  let inner = clamp(0.5 - (d + hw) / aa, 0.0, 1.0);
  let whole = clamp(0.5 - dFill / aa, 0.0, 1.0);
  let lo = s.lineOpacity;
  let fa = s.fill.a * s.fillOpacity;
  let sa = s.stroke.a * lo;
  // With no line the fill's inside is the whole of it.
  let under = mix(whole, select(whole, inner, hw > 0.0), lo);
  let fill = s.fill.rgb * fa * under;
  let border = s.stroke.rgb * sa * (outer - inner);
  let alpha = (fa * under + sa * (outer - inner)) * s.opacity;
  if (alpha <= 0.0) {
    discard;
  }
  ${shadeReturn('sa * (outer - inner) >= fa * under', pick)}
}

// A dashed outline (ticket 0671): along is the distance along the
// outline to the nearest dash, device pixels, so a dash has round ends. In
// a gap the fill reaches the outline; under a dash the stroke covers it.
fn shadeDashed(d: f32, along: f32, s: Style) -> vec4f {
  return shadeDashedFill(d, d, along, s);
}

// shadeDashed, with the fill's edge at signed distance dFill (as shadeFill).
fn shadeDashedFill(d: f32, dFill: f32, along: f32, s: Style) -> vec4f {
  let aa = max(u.aa, 1e-3);
  let hw = 0.5 * s.lineWidth;
  if (HALO) {
    // Round each dash, grown by the halo.
    // The selection's is there with no outline too (ticket 2654).
    if ((hw <= 0.0 && !s.marked) || s.halo <= 0.0) {
      discard;
    }
    return haloPaint(clamp(0.5 - (length(vec2f(along, d)) - hw - s.halo) / aa, 0.0, 1.0), length(vec2f(along, d)) - hw, s);
  }
  let g = select(0.0, clamp(0.5 - (length(vec2f(along, d)) - hw) / aa, 0.0, 1.0), hw > 0.0);
  let lo = s.lineOpacity;
  let inner = max(clamp(0.5 - dFill / aa, 0.0, 1.0) - g * lo, 0.0);
  let fa = s.fill.a * s.fillOpacity;
  let sa = s.stroke.a * lo;
  let fill = s.fill.rgb * fa * inner;
  let border = s.stroke.rgb * sa * g;
  let alpha = (fa * inner + sa * g) * s.opacity;
  if (alpha <= 0.0) {
    discard;
  }
  ${shadeReturn('sa * g >= fa * inner', pick)}
}

// How much a closed outline of length perimeter stretches the pattern
// to hold a whole number of periods.
fn dashStretch(perimeter: f32, period: f32) -> f32 {
  let k = max(1.0, round(perimeter / period));
  return max(perimeter, 1e-6) / (k * period);
}

// The corners of a quad's two triangles, in [-1, 1]².
fn corner(vi: u32) -> vec2f {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );
  return corners[vi];
}
`;

/**
 * In the pick variant (ticket 2312), `shade` returns the pixel's class in
 * red: the line where the outline's ink is the larger, else the fill.
 */
function shadeReturn(line: string, pick: boolean): string {
  if (!pick) return 'return vec4f((fill + border) * s.opacity, alpha);';
  return `return vec4f(select(${PICK_CLASS.fill}.0, ${PICK_CLASS.line}.0, ${line}), 0.0, 0.0, alpha);`;
}

const circleWgsl = (halo: boolean, pick = false, fill?: PixelFill, part?: Part) => /* wgsl */ `
${uniformsWgsl(2, halo, pick, part)}
${paintWgsl(fill)}
// (cx, cy, r, 0): center relative to the origin, radius, data units. One
// far larger than the canvas (r < 0, ticket 2560) is given about the canvas
// center instead, o: (angle, along, -r, g), where (o - center) / semi-axes
// is sqrt(1 + g) at that angle, and along is the dashes' position there.
@group(0) @binding(1) var<storage, read> circles: array<vec4f>;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) axes: vec2f,
  @location(2) @interpolate(flat) ii: u32,
};

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let c = circles[ii];
  let center = u.matrix * vec4f(c.xy, 0.0, 1.0);
  // The semi-axes of the ellipse on screen, device pixels.
  let axes = abs(c.z) * pxPerData();
  let st = styleOf(ii);
  let half = axes + vec2f(0.5 * st.lineWidth + st.halo + u.aa);
  let k = corner(vi);
  // The quad, clipped to just past the canvas (NDC ±1.5): zoomed in, a
  // circle is far larger than the screen, and a varying interpolated
  // across a triangle that size in f32 puts the circle pixels off. The
  // clipped corner's offset from the center is exact, and so is its
  // interpolation.
  let far = c.z < 0.0;
  let c0 = select(center.xy / center.w, vec2f(0.0), far);
  let p = select(clamp(c0 + k * half * 2.0 / u.viewport, vec2f(-1.5), vec2f(1.5)), k * 1.5, far);
  var o: VOut;
  o.pos = vec4f(p * center.w, center.z, center.w);
  o.local = (p - c0) * 0.5 * u.viewport;
  o.axes = axes;
  o.ii = ii;
  return o;
}

// Signed distance to an ellipse with semi-axes ab, device pixels: exact
// for a circle, first order in general (iq's gradient estimate), which is
// what the antialiasing band and a stroke of a few pixels need.
fn sdEllipse(p: vec2f, ab: vec2f) -> f32 {
  if (abs(ab.x - ab.y) < 1e-3 * max(ab.x, ab.y)) {
    return length(p) - ab.x;
  }
  let k0 = length(p / ab);
  let k1 = length(p / (ab * ab));
  if (k1 <= 0.0) {
    return -min(ab.x, ab.y);
  }
  return k0 * (k0 - 1.0) / k1;
}

// The same distance for one far larger than the canvas (ticket 2560), at
// p from the canvas center: |q / ab|² - 1 from its value there, so no two
// numbers the size of the radius are subtracted.
fn sdFarEllipse(p: vec2f, ab: vec2f, u0: vec2f, g: f32) -> f32 {
  let w0 = u0 * sqrt(max(1.0 + g, 0.0));
  let dw = p / ab;
  let e = g + 2.0 * dot(w0, dw) + dot(dw, dw);
  let k0 = sqrt(max(1.0 + e, 0.0));
  // Well inside, where both lengths round to 0 near the center.
  if (k0 < 0.5) {
    return (k0 - 1.0) * min(ab.x, ab.y);
  }
  let k1 = length((w0 + dw) / ab);
  return k0 * e / ((k0 + 1.0) * k1);
}

@fragment
fn fragmentMain(i: VOut) -> @location(0) vec4f {
  let ab = max(i.axes, vec2f(1e-4));
  let c = circles[i.ii];
  let far = c.z < 0.0;
  let u0 = vec2f(cos(c.x), sin(c.x));
  var d: f32;
  if (far) {
    d = sdFarEllipse(i.local, ab, u0, c.w);
  } else {
    d = sdEllipse(i.local, ab);
  }
  let st = paint(styleOf(i.ii), i.ii, i.pos.xy);
  let period = dashPeriod(st);
  if (period <= 0.0) {
    return shade(d, st);
  }
  // Ramanujan's perimeter, and the position along it by the parameter angle.
  let h = (3.0 * ab.x + ab.y) * (ab.x + 3.0 * ab.y);
  let perimeter = 3.14159265 * (3.0 * (ab.x + ab.y) - sqrt(h));
  if (far) {
    let dw = i.local / ab;
    let turned = atan2(u0.x * dw.y - u0.y * dw.x, sqrt(max(1.0 + c.w, 0.0)) + dot(u0, dw));
    return shadeDashed(d, dashGapOf(c.y + turned * perimeter / 6.28318531, 1.0, st), st);
  }
  let turn = fract(atan2(i.local.y / ab.y, i.local.x / ab.x) / 6.28318531 + 1.0);
  return shadeDashed(d, dashGapOf(turn * perimeter, dashStretch(perimeter, period), st), st);
}
`;

const polygonWgsl = (halo: boolean, pick = false, fill?: PixelFill, part?: Part) => /* wgsl */ `
${uniformsWgsl(7, halo, pick, part)}
${paintWgsl(fill)}
struct Poly {
  // Bounding box relative to the origin: (xmin, ymin, xmax, ymax), data units.
  box: vec4f,
  // First vertex, vertex count, first band, band count; the band count's
  // bit 31 is set when the polygon has more than one ring.
  first: u32,
  count: u32,
  band0: u32,
  bands: u32,
};
@group(0) @binding(1) var<storage, read> verts: array<vec2f>;
@group(0) @binding(2) var<storage, read> polys: array<Poly>;
// Per band: (first entry in edges, entry count). After the bands of a
// polygon with several rings, per vertex: its ring's (first vertex, count).
@group(0) @binding(3) var<storage, read> bandRanges: array<vec2u>;
// Edge k of a polygon joins its vertices k and nextOf(k).
@group(0) @binding(4) var<storage, read> edges: array<u32>;
// Per vertex: the outline's length on screen from its ring's first
// vertex, device pixels (dashes, ticket 0671; zero while solid).
@group(0) @binding(5) var<storage, read> arcs: array<f32>;
// Per edge (ticket 2227): 1 + the polygon on its other side, 0 for none,
// and bit 31 when this polygon's inside is to the edge's left.
@group(0) @binding(6) var<storage, read> across: array<u32>;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) data: vec2f,
  @location(1) @interpolate(flat) poly: u32,
};

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let p = polys[ii];
  // The box grown by the stroke, its halo and the antialiasing band, in data units.
  let st = styleOf(ii);
  let grow = vec2f(0.5 * st.lineWidth + st.halo + u.aa) / max(pxPerData(), vec2f(1e-30));
  let lo = p.box.xy - grow;
  let hi = p.box.zw + grow;
  let k = corner(vi) * 0.5 + 0.5;
  let d = mix(lo, hi, k);
  var o: VOut;
  o.pos = u.matrix * vec4f(d, 0.0, 1.0);
  o.data = d;
  o.poly = ii;
  return o;
}

fn bandCount(p: Poly) -> u32 {
  return p.bands & 0x7fffffffu;
}

// The (first vertex, count) of the ring vertex k of p is on (ticket 2783).
fn ringOf(p: Poly, k: u32) -> vec2u {
  if ((p.bands & 0x80000000u) == 0u) {
    return vec2u(0u, p.count);
  }
  return bandRanges[p.band0 + bandCount(p) + k];
}

// The vertices after and before k on its ring.
fn nextOf(p: Poly, k: u32) -> u32 {
  let r = ringOf(p, k);
  return r.x + (k - r.x + 1u) % r.y;
}

fn prevOf(p: Poly, k: u32) -> u32 {
  let r = ringOf(p, k);
  return r.x + (k - r.x + r.y - 1u) % r.y;
}

// Whether edge k (from vertex k to the next) of polygon ii is shared with a
// neighbor of the same fill (ticket 2227), at the pixel px where a fill
// varies (ticket 2547): no edge of the fill, then. a is ii's own style.
fn joined(p: Poly, a: Style, k: u32, px: vec2f) -> bool {
  let w = across[p.first + k] & 0x7fffffffu;
  if (w == 0u) {
    return false;
  }
  let b = paint(styleOf(w - 1u), w - 1u, px);
  return all(a.fill == b.fill) && a.fillOpacity == b.fillOpacity && a.opacity == b.opacity;
}

// Whether q (device px) lies beyond joined edge k, on its neighbor's side.
fn beyond(p: Poly, k: u32, q: vec2f, s: vec2f) -> bool {
  let a = verts[p.first + k] * s;
  let b = verts[p.first + nextOf(p, k)] * s;
  let ab = b - a;
  let left = ab.x * (q.y - a.y) - ab.y * (q.x - a.x) > 0.0;
  return left != ((across[p.first + k] & 0x80000000u) != 0u);
}

fn bandOf(y: f32, p: Poly) -> i32 {
  let h = (p.box.w - p.box.y) / f32(bandCount(p));
  if (h <= 0.0) {
    return 0;
  }
  return clamp(i32(floor((y - p.box.y) / h)), 0, i32(bandCount(p)) - 1);
}

@fragment
fn fragmentMain(i: VOut) -> @location(0) vec4f {
  let p = polys[i.poly];
  let st = paint(styleOf(i.poly), i.poly, i.pos.xy);
  // The pixel's center in data units, from its framebuffer position
  // rather than an interpolated varying (ticket 2227): two polygons that
  // share an edge must agree exactly on which side of it a pixel lies,
  // and each polygon's quad interpolates its own rounding.
  let here = pixelData(i.pos.xy);
  let s = pxPerData();
  let q = here * s;
  // Even-odd: the edges of this fragment's band that cross the ray to its right.
  var inside = false;
  let own = bandRanges[p.band0 + u32(bandOf(here.y, p))];
  for (var e = own.x; e < own.x + own.y; e++) {
    let k = edges[e];
    let a = verts[p.first + k];
    let b = verts[p.first + nextOf(p, k)];
    if ((a.y > here.y) != (b.y > here.y)) {
      let x = a.x + (here.y - a.y) * (b.x - a.x) / (b.y - a.y);
      if (x > here.x) {
        inside = !inside;
      }
    }
  }
  // Distance to the nearest edge within the stroke's reach (and its
  // halo's), device pixels.
  let reach = 0.5 * st.lineWidth + st.halo + u.aa;
  var d = reach + 1.0;
  // The same for the fill, leaving out the edges it shares with a
  // neighbor of the same fill, and their ends on the neighbor's side
  // (ticket 2227): there the neighbor's own fill takes over, so the two
  // blend as one shape with no seam.
  var dFill = d;
  // The nearest edge, and the position along its ring (dashes).
  var nearest = 0u;
  var along = 0.0;
  let r = reach / max(s.y, 1e-30);
  let b0 = bandOf(here.y - r, p);
  let b1 = bandOf(here.y + r, p);
  for (var band = b0; band <= b1; band++) {
    let range = bandRanges[p.band0 + u32(band)];
    for (var e = range.x; e < range.x + range.y; e++) {
      let k = edges[e];
      let a = verts[p.first + k] * s;
      let b = verts[p.first + nextOf(p, k)] * s;
      let ab = b - a;
      let t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
      let dk = length(q - a - ab * t);
      if (dk < d) {
        d = dk;
        nearest = k;
        along = arcs[p.first + k] + t * length(ab);
      }
      if (dk < dFill && !joined(p, st, k, i.pos.xy)) {
        let prev = prevOf(p, k);
        let next = nextOf(p, k);
        let cut =
          (t <= 0.0 && joined(p, st, prev, i.pos.xy) && beyond(p, prev, q, s)) ||
          (t >= 1.0 && joined(p, st, next, i.pos.xy) && beyond(p, next, q, s));
        if (!cut) {
          dFill = dk;
        }
      }
    }
  }
  let signed = select(d, -d, inside);
  let signedFill = select(dFill, -dFill, inside);
  let period = dashPeriod(st);
  if (period <= 0.0) {
    return shadeFill(signed, signedFill, st);
  }
  // Each ring's dashes fit its own length.
  let ring = ringOf(p, nearest);
  let last = p.first + ring.x + ring.y - 1u;
  let perimeter = arcs[last] + length((verts[p.first + ring.x] - verts[last]) * s);
  return shadeDashedFill(
    signed, signedFill, dashGapOf(along, dashStretch(perimeter, period), st), st
  );
}
`;

const segmentWgsl = (
  halo: boolean,
  _pick = false,
  _fill?: PixelFill,
  part: Part = 'all'
) => /* wgsl */ `
${uniformsWgsl(2, halo, false, part)}
// (start.x, start.y, end.x, end.y), relative to the origin, data units.
@group(0) @binding(1) var<storage, read> segments: array<vec4f>;

struct VOut {
  @builtin(position) pos: vec4f,
  // Device pixels along the segment (0 at its start) and across it.
  @location(0) local: vec2f,
  // Length on screen, head length, head half-width, device pixels.
  @location(1) @interpolate(flat) dims: vec3f,
  @location(2) @interpolate(flat) ii: u32,
};

@vertex
fn vertexMain(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let a = segments[ii];
  let st = styleOf(ii);
  let t = u.matrix * vec4f(a.xy, 0.0, 1.0);
  let q = u.matrix * vec4f(a.zw, 0.0, 1.0);
  let half = 0.5 * u.viewport;
  let tp = t.xy * half;
  let qp = q.xy * half;
  let along = qp - tp;
  let len = length(along);
  let dir = select(vec2f(1.0, 0.0), along / len, len > 1e-6);
  let across = vec2f(-dir.y, dir.x);
  let heads = u32(u.heads);
  let n = f32(countOneBits(heads & 3u));
  // A segment shorter than its heads draws only the heads, scaled down.
  var head = st.headSize;
  if (n > 0.0 && len < n * head) {
    head = len / n;
  }
  let hw = ${HEAD_ASPECT} * head;
  let pad = u.aa + 1.0 + st.halo;
  let w = max(select(0.0, hw, n > 0.0), 0.5 * st.lineWidth) + pad;
  let k = corner(vi);
  let past = pad + select(0.0, 0.5 * st.lineWidth, (heads & 12u) != 0u);
  let x = mix(-past, len + past, k.x * 0.5 + 0.5);
  let y = k.y * w;
  let px = tp + dir * x + across * y;
  var o: VOut;
  o.pos = vec4f(px / half, 0.0, 1.0);
  o.local = vec2f(x, y);
  o.dims = vec3f(len, head, hw);
  o.ii = ii;
  return o;
}

// A head: its point at the origin, its base at x = h, half-width
// w. iq's isosceles triangle with the axes swapped (its apex at the
// origin, opening along +y).
fn sdHead(p: vec2f, h: f32, w: f32) -> f32 {
  let q0 = vec2f(w, h);
  let pp = vec2f(abs(p.y), p.x);
  let a = pp - q0 * clamp(dot(pp, q0) / dot(q0, q0), 0.0, 1.0);
  let b = pp - q0 * vec2f(clamp(pp.x / q0.x, 0.0, 1.0), 1.0);
  let s = -sign(q0.y);
  let d = min(vec2f(dot(a, a), s * (pp.x * q0.y - pp.y * q0.x)),
              vec2f(dot(b, b), s * (pp.y - q0.y)));
  return -sqrt(d.x) * sign(d.y);
}

@fragment
fn fragmentMain(i: VOut) -> @location(0) vec4f {
  let len = i.dims.x;
  let h = i.dims.y;
  let w = i.dims.z;
  let st = styleOf(i.ii);
  let heads = u32(u.heads);
  let atTip = (heads & 1u) != 0u;
  let atTail = (heads & 2u) != 0u;
  var d = 1e9;
  // The shaft ends halfway into a head, so no butt end shows past its sides.
  let x0 = select(0.0, 0.5 * h, atTail);
  let x1 = select(len, len - 0.5 * h, atTip);
  if (st.lineWidth > 0.0 && x1 > x0) {
    // The caps (ticket 2782), at an end with no head: a line's, so that a
    // segment and a line between two points are the same picture.
    let r = 0.5 * st.lineWidth;
    let round = (heads & 4u) != 0u;
    let capped = (heads & 12u) != 0u;
    let b0 = x0 - select(0.0, r, capped && !atTail);
    let b1 = x1 + select(0.0, r, capped && !atTip);
    // Corners stay square outside too, so a halo's are, as a line's.
    d = max(max(b0 - i.local.x, i.local.x - b1), abs(i.local.y) - r);
    if (round) {
      if (!atTail && i.local.x < x0) {
        d = length(i.local - vec2f(x0, 0.0)) - r;
      } else if (!atTip && i.local.x > x1) {
        d = length(i.local - vec2f(x1, 0.0)) - r;
      }
    }
    if (dashPeriod(st) > 0.0) {
      // Dashes from the start (ticket 0671), their ends as the caps are.
      // The pattern does not run back past the start.
      let gap = dashGapOf(clamp(i.local.x, x0, x1) - x0, 1.0, st) + max(x0 - i.local.x, 0.0);
      d = max(d, select(gap, length(vec2f(gap, i.local.y)), round) - r);
    }
  }
  if (atTip && h > 0.0) {
    d = min(d, sdHead(vec2f(len - i.local.x, i.local.y), h, w));
  }
  if (atTail && h > 0.0) {
    d = min(d, sdHead(i.local, h, w));
  }
  let aa = max(u.aa, 1e-3);
  if (HALO) {
    // Round the line and its heads, grown by the halo.
    if (st.halo <= 0.0) {
      discard;
    }
    return haloPaint(clamp(0.5 - (d - st.halo) / aa, 0.0, 1.0), d, st);
  }
  let cover = clamp(0.5 - d / aa, 0.0, 1.0);${partWgsl(part, 'cover')}
  let alpha = cover * st.stroke.a * st.lineOpacity * st.opacity;
  if (alpha <= 0.0) {
    discard;
  }
  return vec4f(st.stroke.rgb * alpha, alpha);
}
`;

const PREMULTIPLIED: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
};

/** A shape's module: the drawing or its halo, all of it or a part. */
type ShapeCode = (halo: boolean, pick?: boolean, fill?: PixelFill, part?: Part) => string;

/** Storage buffers a renderer owns, by binding, regrown as needed. */
interface Storage {
  buffer: GPUBuffer | null;
  bytes: number;
}

/**
 * The part the three renderers share: the pipeline, the uniforms, the
 * matrix with its origin, the pixel ratio, and storage buffers that grow
 * and are rebound (never a new pipeline).
 */
abstract class InstancedShapes {
  protected device: GPUDevice;
  /** The drawing's pipeline; null while a per-pixel fill's module compiles (ticket 2820). */
  protected readonly drawing: { readonly ready: GPURenderPipeline | null };
  /** For a per-pixel fill, whose module has the reader's expression: whether the device took it. */
  readonly status: Promise<CompileStatus> | null = null;
  protected uniformBuffer: GPUBuffer;
  protected uniforms = new Float32Array(UNIFORMS.floats);
  protected bindGroup: Late<GPUBindGroup> | null = null;
  protected count = 0;
  protected storages: Storage[];
  protected baseMatrix: Float64Array = new Float64Array([
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
  ]);
  protected origin: [number, number] = [0, 0];
  /** The units the data is uploaded in, per axis (`uploadUnit`, ticket 2580). */
  protected unit: [number, number] = [1, 1];
  protected dpr: number;
  private lineWidthCss: number;
  private aaCss: number;
  /** The dash pattern's visible lengths, CSS px; empty for solid (ticket 0671). */
  private dashLengths: readonly number[] = [];
  /** Multiplies the pattern (ticket 0710); 0 is solid. */
  private dashScaleValue = 1;
  /** Per-instance values (ticket 0581); empty when none. */
  protected perInstance: PerInstance = {};
  /** The input indices of the instances last uploaded, in order. */
  protected kept: readonly number[] = [];
  /** The halo's width on each side, CSS px (ticket 2268); 0 for none. */
  private haloCss = 0;
  private haloRgba: SelectionHalo['color'] = [0, 0, 0, 0];
  /** `setMark`'s halo and the instances it is round, by input index. */
  private mark: SelectionHalo | null = null;
  private marks: Marks = null;
  /** The halo's pipeline (ticket 2268), built at the first halo drawn. */
  private haloPipeline: Asked<GPURenderPipeline> | null = null;
  /** Its bind group over this renderer's buffers; null when they changed. */
  private haloBindGroup: GPUBindGroup | null = null;
  private readonly label: string;
  private readonly code: ShapeCode;
  /** The core's and the edge's pipelines of the strokes, and of their halos (ticket 2653). */
  private once: Record<
    'line' | 'halo',
    { pipelines: Asked<GPURenderPipeline>[]; groups: GPUBindGroup[] | null } | null
  > = { line: null, halo: null };
  /** The per-pixel fill (ticket 2547), its uniforms and its instances' numbers. */
  private readonly fill: PixelFill | undefined;
  private readonly fillUniforms: GPUBuffer | null = null;
  private fillInputs: GPUBuffer | null = null;
  /** Group 1 for the drawing's pipeline and the pick's; null when a buffer changed. */
  private fillGroup: GPUBindGroup | null = null;
  private fillPickGroup: GPUBindGroup | null = null;
  private readonly format: GPUTextureFormat;
  /** The pick variant (ticket 2312), built at the first pick drawn, and its bind group. */
  private pickPipeline: GPURenderPipeline | null = null;
  private pickBindGroup: GPUBindGroup | null = null;
  private pick: PickBinding | null = null;
  /** Each input instance's member (`setMembers`); null when instance `i` is member `i`. */
  private members: ArrayLike<number> | null = null;
  private membersStale = true;
  /** The pick entry's member and class, WGSL over its input `pickIn` and the color `pickColor`. */
  private readonly pickOf: { member: string; cls: string };

  constructor(
    options: ShapeRendererOptions,
    label: string,
    code: ShapeCode,
    storages: number,
    pickOf: { member: string; cls: string }
  ) {
    this.pickOf = pickOf;
    this.device = options.device;
    this.dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    this.lineWidthCss = Math.max(0, options.lineWidth ?? 2);
    this.aaCss = Math.max(0, options.aaWidth ?? 1);
    this.label = label;
    this.code = code;
    this.fill = options.pixelFill;
    if (this.fill && this.fill.uniformBytes > 0) {
      this.fillUniforms = this.device.createBuffer({
        label: `${label}-fill-uniforms`,
        size: this.fill.uniformBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    this.format = options.format;
    if (this.fill) {
      const checked = this.createChecked(this.fill);
      this.drawing = checked;
      this.status = checked.status;
    } else {
      const pipeline = this.createPipeline(false);
      this.drawing = {
        get ready() {
          return pipeline.value;
        },
      };
    }
    this.uniformBuffer = this.device.createBuffer({
      label: `${label}-uniforms`,
      size: UNIFORMS.floats * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.storages = Array.from({ length: storages }, () => ({ buffer: null, bytes: 0 }));
    const u = this.uniforms;
    writeIdentity(u, AT.matrix);
    const color = options.color ?? [0.122, 0.467, 0.706, 1];
    u.set(color, AT.stroke);
    u.set(options.fill ?? color, AT.fill);
    u[AT.opacity] = clamp01(options.opacity ?? 1);
    u[AT.lineOpacity] = clamp01(options.lineOpacity ?? 1);
    u[AT.fillOpacity] = clamp01(options.fillOpacity ?? 0);
    this.writeSizes();
  }

  /**
   * The pipeline of the drawing, or with `halo` of its halo (ticket
   * 2268), or of a part of either. None reads a per-pixel fill: the halo
   * is the outline's, and only strokes are drawn in parts.
   */
  private createPipeline(halo: boolean, part: Part = 'all'): Asked<GPURenderPipeline> {
    const label = `${this.label}${halo ? '-halo' : ''}${part === 'all' ? '' : `-${part}`}`;
    const code = this.code(halo, false, undefined, part);
    const module = this.device.createShaderModule({ label, code });
    return askRender(this.device, this.descriptor(label, module, part));
  }

  /** The pipeline of a drawing with a per-pixel fill, checked before it draws. */
  private createChecked(fill: PixelFill): CheckedPipeline {
    const code = this.code(false, false, fill);
    const at = code.indexOf(fill.wgsl);
    return compileChecked(this.device, {
      label: this.label,
      code,
      region: [at, at + fill.wgsl.length],
      createPipeline: module => askRender(this.device, this.descriptor(this.label, module), true),
    });
  }

  private descriptor(label: string, module: GPUShaderModule, part: Part = 'all') {
    return {
      label: `${label}-pipeline`,
      layout: 'auto',
      vertex: { module, entryPoint: 'vertexMain' },
      fragment: {
        module,
        entryPoint: 'fragmentMain',
        targets: [{ format: this.format, blend: PREMULTIPLIED }],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: partDepth(part),
    } satisfies Parameters<typeof askRender>[1];
  }

  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    this.baseMatrix = dataToClipMatrix64(viewport, rect, cssWidth, cssHeight);
    this.writeMatrix();
  }

  /**
   * The halo (ticket 2268): `widthCss` CSS pixels on each side of the
   * outline, 0 for none, in `color` (not premultiplied; its alpha is the
   * halo's strength). Uniform writes.
   */
  setHalo(widthCss: number, color: readonly [number, number, number, number]): void {
    this.haloCss = Number.isFinite(widthCss) && widthCss > 0 ? widthCss : 0;
    this.haloRgba = [color[0], color[1], color[2], color[3]];
    this.writeSizes();
  }

  /**
   * The halo of what is selected (ticket 2654): in place of the instances' own
   * and not faded with it, round the instances
   * `marks` says. Call before `setData`, which uploads it.
   */
  setMark(halo: SelectionHalo | null, marks: Marks): void {
    this.mark = halo;
    this.marks = halo ? marks : null;
    this.writeSizes();
  }

  /** Whether any instance has a halo to draw. */
  hasHalo(): boolean {
    if (!this.bindGroup || this.count === 0) return false;
    if (this.haloCss > 0 || this.marks !== null) return true;
    const w = this.perInstance.haloWidth;
    return !!w && this.kept.some(i => w[i] > 0);
  }

  /**
   * Draw the halos, before the outlines: the outline grown on each side.
   * The pipeline is built at the first call.
   */
  drawHalo(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (!this.hasHalo()) return;
    const once = this.onceParts(pass, canvasPxWidth, canvasPxHeight, true);
    if (once && drawOnce(pass, [once])) return;
    this.prepareDraw(canvasPxWidth, canvasPxHeight);
    this.prepareHalo();
    this.haloBindGroup ??= this.device.createBindGroup({
      layout: this.haloPipeline!.value.getBindGroupLayout(0),
      entries: this.bindings(),
    });
    pass.setPipeline(this.haloPipeline!.value);
    pass.setBindGroup(0, this.haloBindGroup);
    pass.draw(6, this.count);
  }

  /** The halo's width on each side, CSS pixels. Read by tests. */
  get haloWidth(): number {
    return this.haloCss;
  }

  /** Build the halo's pipeline now (a width a slider may raise from 0): nothing else. */
  prepareHalo(): void {
    this.haloPipeline ??= this.createPipeline(true);
  }

  /**
   * Whether the drawing is strokes alone, which are drawn once a pixel
   * when see-through. A shape with an inside is not: where two shapes
   * overlap, their fills build up.
   */
  protected readonly strokesOnly: boolean = false;

  /**
   * Ask now for the pipelines of the strokes, or of the halos, drawn once
   * a pixel (ticket 2653): where they are see-through, or a slider may
   * make them so.
   */
  prepareOnce(halo: boolean): void {
    if (!halo && !this.strokesOnly) return;
    this.once[halo ? 'halo' : 'line'] ??= {
      pipelines: [this.createPipeline(halo, 'core'), this.createPipeline(halo, 'edge')],
      groups: null,
    };
  }

  /**
   * The strokes' core and edge, or their halos', where each pixel is to
   * take them once (D58 P1.6): see-through, in one opacity and one color.
   * Null where they build up, or have nothing to draw.
   */
  onceParts(
    pass: GPURenderPassEncoder,
    canvasPxWidth: number,
    canvasPxHeight: number,
    halo: boolean
  ): OnceParts | null {
    const u = this.uniforms;
    const strength = u[AT.opacity] * u[AT.lineOpacity] * (halo ? u[AT.haloColor + 3] : 1);
    // A selected shape's halo is drawn over whatever it crosses.
    if (halo && this.marks !== null) return null;
    // (The halo has one color.)
    const varying = PER_OPACITY | PER_LINE_OPACITY | (halo ? 0 : PER_COLOR);
    if (strength >= 1 || (u[AT.flags] & varying) !== 0) return null;
    if (halo ? !this.hasHalo() : !this.strokesOnly || !this.bindGroup || this.count === 0) {
      return null;
    }
    const draw = (k: 0 | 1) => () => {
      this.prepareDraw(canvasPxWidth, canvasPxHeight);
      this.prepareOnce(halo);
      const made = this.once[halo ? 'halo' : 'line']!;
      made.groups ??= made.pipelines.map(p =>
        this.device.createBindGroup({
          layout: p.value.getBindGroupLayout(0),
          entries: this.bindings(),
        })
      );
      pass.setPipeline(made.pipelines[k].value);
      pass.setBindGroup(0, made.groups[k]);
      pass.draw(6, this.count);
    };
    return { core: draw(0), edge: draw(1) };
  }

  /** The per-pixel fill's uniforms, packed for its module (ticket 2547). */
  setFillUniforms(bytes: ArrayBuffer): void {
    if (this.fillUniforms) this.device.queue.writeBuffer(this.fillUniforms, 0, bytes);
  }

  /** The kept instances' numbers for the per-pixel fill (ticket 2547). */
  private uploadFillInputs(kept: readonly number[]): void {
    const n = this.fill?.inputs ?? 0;
    if (n === 0) return;
    const columns = this.perInstance.fillInputs ?? [];
    const data = new Float32Array(Math.max(4, kept.length * n));
    kept.forEach((i, k) => {
      for (let j = 0; j < n; j++) {
        const v = Math.fround(columns[j]?.[i] ?? NaN);
        data[k * n + j] = Number.isFinite(v) ? v : NO_VALUE;
      }
    });
    if (!this.fillInputs || this.fillInputs.size < data.byteLength) {
      this.fillInputs?.destroy();
      this.fillInputs = this.device.createBuffer({
        label: `${this.label}-fill-inputs`,
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.fillGroup = null;
      this.fillPickGroup = null;
    }
    this.device.queue.writeBuffer(this.fillInputs, 0, data);
  }

  /** The per-pixel fill's bind group for `pipeline`, or null when it needs none. */
  private fillBindings(pipeline: GPURenderPipeline): GPUBindGroup | null {
    const fill = this.fill;
    if (!fill) return null;
    const entries: GPUBindGroupEntry[] = [
      ...(this.fillUniforms ? [{ binding: 0, resource: { buffer: this.fillUniforms } }] : []),
      ...fill.entries,
      ...(this.fillInputs
        ? [{ binding: FILL_INPUTS_BINDING, resource: { buffer: this.fillInputs } }]
        : []),
    ];
    if (entries.length === 0) return null;
    return this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries });
  }

  /** Device pixels per CSS pixel; sizes follow it. */
  setPixelRatio(dpr: number): void {
    if (!(dpr > 0) || dpr === this.dpr) return;
    this.dpr = dpr;
    this.writeSizes();
    if (this.flagsInUse() !== 0) this.writeInstances();
  }

  /**
   * Per-instance color, `lineWidth`, `opacity` and `headSize` (ticket
   * 0581), fill color and the two parts' opacities (ticket 2270), for the instances of the next `setData` (which applies them);
   * `{}` for none, so the uniforms apply. Buffer writes only: a flag
   * says which the shader reads.
   */
  setPerInstance(values: PerInstance): void {
    this.perInstance = values;
  }

  /** Which per-instance values are in use, for tests. */
  get perInstanceFlags(): {
    color: boolean;
    lineWidth: boolean;
    opacity: boolean;
    headSize: boolean;
    dashScale: boolean;
    fillColor: boolean;
    lineOpacity: boolean;
    fillOpacity: boolean;
  } {
    const f = this.uniforms[AT.flags];
    return {
      color: (f & PER_COLOR) !== 0,
      lineWidth: (f & PER_LINE_WIDTH) !== 0,
      opacity: (f & PER_OPACITY) !== 0,
      headSize: (f & PER_HEAD_SIZE) !== 0,
      dashScale: (f & PER_DASH_SCALE) !== 0,
      fillColor: (f & PER_FILL_COLOR) !== 0,
      lineOpacity: (f & PER_LINE_OPACITY) !== 0,
      fillOpacity: (f & PER_FILL_OPACITY) !== 0,
    };
  }

  /** Whether input instance `i` is drawn: a per-instance width must be a number ≥ 0. */
  protected drawnInstance(i: number): boolean {
    const w = this.perInstance.lineWidth;
    return !w || (Number.isFinite(w[i]) && w[i] >= 0);
  }

  private flagsInUse(): number {
    const p = this.perInstance;
    return (
      (p.color ? PER_COLOR : 0) |
      (p.lineWidth ? PER_LINE_WIDTH : 0) |
      (p.opacity ? PER_OPACITY : 0) |
      (p.headSize ? PER_HEAD_SIZE : 0) |
      (p.dashScale ? PER_DASH_SCALE : 0) |
      (p.fillColor ? PER_FILL_COLOR : 0) |
      (p.lineOpacity ? PER_LINE_OPACITY : 0) |
      (p.fillOpacity ? PER_FILL_OPACITY : 0) |
      (p.haloWidth || (this.marks && this.marks !== 'all') ? PER_HALO_WIDTH : 0) |
      (this.marks === 'all' ? ALL_MARKED : 0)
    );
  }

  /**
   * The per-instance buffer for the instances `kept` (input indices, in
   * upload order), and the flags. Call from `setData` as the last storage.
   */
  protected instanceData(kept: readonly number[]): Float32Array {
    this.kept = kept;
    this.membersStale = true;
    const p = this.perInstance;
    const flags = this.flagsInUse();
    const out = new Float32Array(Math.max(INSTANCE_FLOATS, kept.length * INSTANCE_FLOATS));
    if (flags !== 0) {
      kept.forEach((i, k) => {
        const o = k * INSTANCE_FLOATS;
        const rgba = (c: ArrayLike<number> | null | undefined, at: number) => {
          if (c && [0, 1, 2, 3].every(j => Number.isFinite(c[4 * i + j]))) {
            out.set([c[4 * i], c[4 * i + 1], c[4 * i + 2], c[4 * i + 3]], at);
          } else out[at + 3] = -1;
        };
        const unit = (v: number | undefined) =>
          v !== undefined && Number.isFinite(v) ? clamp01(v) : -1;
        rgba(p.color, o);
        rgba(p.fillColor, o + 4);
        out[o + 8] = p.lineWidth ? Math.max(0, p.lineWidth[i]) * this.dpr : 0;
        out[o + 9] = unit(p.opacity?.[i]);
        const h = p.headSize?.[i];
        out[o + 10] = h !== undefined && Number.isFinite(h) && h >= 0 ? h * this.dpr : -1;
        const ds = p.dashScale?.[i];
        out[o + 11] = ds !== undefined && Number.isFinite(ds) && ds >= 0 ? ds : -1;
        out[o + 12] = unit(p.lineOpacity?.[i]);
        out[o + 13] = unit(p.fillOpacity?.[i]);
        const hw = p.haloWidth?.[i];
        out[o + 14] = hw !== undefined && Number.isFinite(hw) && hw >= 0 ? hw * this.dpr : -1;
        if (this.marks && this.marks !== 'all' && this.marks[i])
          out[o + 14] = this.marks[i] === MARK_FAINT ? FAINT : MARKED;
      });
    }
    const u = this.uniforms;
    u[AT.flags] = flags;
    this.flush();
    this.uploadFillInputs(kept);
    return out;
  }

  /**
   * The member of the collection each input instance is (ticket 2312);
   * null when instance `i` is member `i`. Read only by a pick.
   */
  setMembers(members: ArrayLike<number> | null): void {
    this.members = members;
    this.membersStale = true;
  }

  /**
   * Draw the instances into the pick target (D59 P1, ticket 2312), as
   * `entry`: their own coverage, the outline as a line and the inside as
   * a fill, each pixel its instance's member. Built at the first call.
   */
  drawPick(
    pass: GPURenderPassEncoder,
    canvasPxWidth: number,
    canvasPxHeight: number,
    entry: number
  ): void {
    if (!this.bindGroup || this.count === 0 || !this.drawing.ready) return;
    this.prepareDraw(canvasPxWidth, canvasPxHeight);
    if (!this.pickPipeline) {
      const label = `${this.label}-pick`;
      const code = pickEntry(
        this.code(false, true, this.fill) + pickWgsl(this.fill ? 2 : 1),
        'fragmentMain',
        'pickIn',
        `pickMember(pickIn.${this.pickOf.member})`,
        this.pickOf.cls
      );
      const module = this.device.createShaderModule({ label, code });
      this.pickPipeline = this.device.createRenderPipeline({
        label: `${label}-pipeline`,
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-list' },
      });
    }
    const pick = (this.pick ??= new PickBinding(this.device));
    if (this.membersStale) {
      this.membersStale = false;
      const m = this.members;
      pick.setMembers(
        PickMembers.table,
        Uint32Array.from(this.kept, i => (m ? (m[i] ?? i) : i))
      );
    }
    this.pickBindGroup ??= this.device.createBindGroup({
      layout: this.pickPipeline.getBindGroupLayout(0),
      entries: this.bindings(),
    });
    pass.setPipeline(this.pickPipeline);
    pass.setBindGroup(0, this.pickBindGroup);
    this.fillPickGroup ??= this.fillBindings(this.pickPipeline);
    if (this.fillPickGroup) pass.setBindGroup(1, this.fillPickGroup);
    const at = this.fill ? 2 : 1;
    pass.setBindGroup(at, pick.bindGroup(this.pickPipeline.getBindGroupLayout(at), entry));
    pass.draw(6, this.count);
  }

  /** Rewrite the per-instance buffer alone (the pixel ratio changed). */
  private writeInstances(): void {
    const data: (ArrayBufferView | null)[] = this.storages.map(() => null);
    data[data.length - 1] = this.instanceData(this.kept);
    this.upload(data);
  }

  /** The stroke color, the `line` part's (D58 P6). */
  setColor(r: number, g: number, b: number, a = 1): void {
    this.uniforms.set([r, g, b, a], AT.stroke);
    this.flush();
  }

  /** The fill's color, the `fill` part's (D58 P6). */
  setFill(fill: Fill): void {
    this.uniforms.set(fill, AT.fill);
    this.flush();
  }

  /** The stroke's opacity, 0 to 1 (ticket 2270). */
  setLineOpacity(opacity: number): void {
    this.uniforms[AT.lineOpacity] = clamp01(opacity);
    this.flush();
  }

  /** The fill's opacity, 0 to 1; 0 is no fill (ticket 2270). */
  setFillOpacity(opacity: number): void {
    this.uniforms[AT.fillOpacity] = clamp01(opacity);
    this.flush();
  }

  /**
   * The dash pattern (ticket 0671): visible lengths in CSS px, alternating
   * dash and gap, even in number; empty for a solid outline. A uniform
   * write: no shader or pipeline.
   */
  setDash(lengths: readonly number[]): void {
    const same =
      lengths.length === this.dashLengths.length &&
      lengths.every((v, i) => v === this.dashLengths[i]);
    if (same) return;
    this.dashLengths = [...lengths];
    this.writeSizes();
  }

  /**
   * The dash scale (ticket 0710): multiplies the pattern's lengths; 0
   * draws solid. A uniform write.
   */
  setDashScale(scale: number): void {
    const k = Number.isFinite(scale) ? Math.max(0, scale) : 1;
    if (k === this.dashScaleValue) return;
    this.dashScaleValue = k;
    this.writeSizes();
  }

  /**
   * Whether any outline may be drawn dashed: a pattern, and a scale above
   * 0 or one per instance. Read by tests, and before a draw (a polygon's
   * arc lengths).
   */
  get dashed(): boolean {
    const u = this.uniforms;
    return u[AT.dash] > 0 && (u[AT.dash + 2] > 0 || (u[AT.flags] & PER_DASH_SCALE) !== 0);
  }

  /** The stroke width in CSS pixels. */
  get lineWidth(): number {
    return this.lineWidthCss;
  }

  /** Stroke width in CSS pixels; 0 for none. */
  setLineWidth(cssPx: number): void {
    this.lineWidthCss = Math.max(0, cssPx);
    this.writeSizes();
  }

  setOpacity(opacity: number): void {
    this.uniforms[AT.opacity] = clamp01(opacity);
    this.flush();
  }

  /** Instances currently uploaded. */
  get length(): number {
    return this.count;
  }

  /** The uniforms as last written, for tests. */
  get state(): {
    fill: number[];
    color: number[];
    lineWidthPx: number;
    opacity: number;
    lineOpacity: number;
    fillOpacity: number;
    headSizePx: number;
    heads: number;
    cap: CapType;
  } {
    const u = this.uniforms;
    return {
      fill: [...u.subarray(AT.fill, AT.fill + 4)],
      color: [...u.subarray(AT.stroke, AT.stroke + 4)],
      lineWidthPx: u[AT.lineWidth],
      opacity: u[AT.opacity],
      lineOpacity: u[AT.lineOpacity],
      fillOpacity: u[AT.fillOpacity],
      headSizePx: u[AT.headSize],
      heads: u[AT.heads] & 3,
      cap: u[AT.heads] & 4 ? 'round' : u[AT.heads] & 8 ? 'square' : 'butt',
    };
  }

  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (!this.bindGroup || this.count === 0) return;
    const once = this.onceParts(pass, canvasPxWidth, canvasPxHeight, false);
    if (once && drawOnce(pass, [once])) return;
    const pipeline = this.drawing.ready;
    if (!pipeline) return;
    this.prepareDraw(canvasPxWidth, canvasPxHeight);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.bindGroup.value);
    this.fillGroup ??= this.fillBindings(pipeline);
    if (this.fillGroup) pass.setBindGroup(1, this.fillGroup);
    pass.draw(6, this.count);
  }

  /** The canvas size, and what a dashed outline reads on screen, up to date before a draw. */
  private prepareDraw(canvasPxWidth: number, canvasPxHeight: number): void {
    const u = this.uniforms;
    if (u[AT.viewport] !== canvasPxWidth || u[AT.viewport + 1] !== canvasPxHeight) {
      u[AT.viewport] = canvasPxWidth;
      u[AT.viewport + 1] = canvasPxHeight;
      this.flush();
    }
    this.beforeDraw();
    if (this.dashed) this.beforeDashedDraw();
  }

  /** Data units → signed device pixels from the canvas center: the scales, and the center's data point. */
  protected canvasFrame(): {
    w: number;
    h: number;
    sx: number;
    sy: number;
    cx: number;
    cy: number;
  } {
    const m = this.baseMatrix;
    const [w, h] = [this.uniforms[AT.viewport], this.uniforms[AT.viewport + 1]];
    return {
      w,
      h,
      sx: (m[0] * w) / 2,
      sy: (m[5] * h) / 2,
      cx: -m[12] / m[0],
      cy: -m[13] / m[5],
    };
  }

  /**
   * Whether the data must go up again, about the canvas center: the
   * origin is so far from the canvas that `f32` offsets from it are coarse
   * there (ticket 2581), or the view takes another unit.
   */
  protected stale(): boolean {
    const [ux, uy] = this.unitNow();
    if (ux !== this.unit[0] || uy !== this.unit[1]) return true;
    return originIsFar(this.baseMatrix, this.origin);
  }

  /** The units for the view now, per axis (`uploadUnit`, ticket 2580). */
  protected unitNow(): [number, number] {
    return uploadUnits(this.baseMatrix);
  }

  /** The dash period of kept instance `k`, device pixels; 0 for solid. */
  protected periodOf(k: number): number {
    const scales = this.perInstance.dashScale;
    const own = scales ? scales[this.kept[k]] : NaN;
    return this.uniforms[AT.dash] * (own >= 0 ? own : this.uniforms[AT.dash + 2]);
  }

  /** Bring anything that follows the view up to date before any draw (long segments' ends). */
  protected beforeDraw(): void {}

  /** Bring anything a dashed outline reads on screen up to date (polygons' arc lengths). */
  protected beforeDashedDraw(): void {}

  destroy(): void {
    this.uniformBuffer.destroy();
    this.fillUniforms?.destroy();
    this.fillInputs?.destroy();
    for (const s of this.storages) s.buffer?.destroy();
    this.pick?.destroy();
  }

  /**
   * Write `data` to the storage buffers (binding `k + 1` is `data[k]`),
   * growing any that is too small; a grown buffer means a new bind group.
   */
  protected upload(data: readonly (ArrayBufferView | null)[]): void {
    let grown = this.bindGroup === null;
    data.forEach((view, k) => {
      if (view === null) return;
      const s = this.storages[k];
      const bytes = Math.max(16, align4(view.byteLength));
      if (s.buffer === null || bytes > s.bytes) {
        s.buffer?.destroy();
        s.bytes = Math.max(bytes, s.bytes * 2);
        s.buffer = this.device.createBuffer({
          label: `${this.label}-data-${k + 1}`,
          size: s.bytes,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        grown = true;
      }
      if (view.byteLength > 0) {
        this.device.queue.writeBuffer(
          s.buffer,
          0,
          view.buffer,
          view.byteOffset,
          align4(view.byteLength)
        );
      }
    });
    if (grown) {
      this.bindGroup = new Late(() =>
        this.device.createBindGroup({
          layout: this.drawing.ready!.getBindGroupLayout(0),
          entries: this.bindings(),
        })
      );
      this.haloBindGroup = null;
      this.pickBindGroup = null;
      for (const made of [this.once.line, this.once.halo]) if (made) made.groups = null;
    }
  }

  /** The uniforms and the storage buffers, by binding: what both pipelines read. */
  private bindings(): GPUBindGroupEntry[] {
    return [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      ...this.storages.map((s, k) => ({ binding: k + 1, resource: { buffer: s.buffer! } })),
    ];
  }

  /** Move the origin to `(ox, oy)`; the caller uploads data relative to it, in `unit`. */
  protected setOrigin(
    ox: number,
    oy: number,
    unit: readonly [number, number] = this.unitNow()
  ): void {
    const [x, y] = this.origin;
    if (ox === x && oy === y && unit[0] === this.unit[0] && unit[1] === this.unit[1]) return;
    this.origin = [ox, oy];
    this.unit = [unit[0], unit[1]];
    this.writeMatrix();
  }

  protected writeSizes(): void {
    this.uniforms[AT.lineWidth] = this.lineWidthCss * this.dpr;
    // (The base constructor calls this before `haloCss` is set.)
    const all = this.marks === 'all' ? this.mark : null;
    this.uniforms[AT.haloWidth] = (all?.width ?? this.haloCss ?? 0) * this.dpr;
    this.uniforms.set(all?.color ?? this.haloRgba ?? [0, 0, 0, 0], AT.haloColor);
    this.uniforms[AT.markWidth] = (this.mark?.width ?? 0) * this.dpr;
    this.uniforms.set(this.mark?.color ?? [0, 0, 0, 0], AT.markColor);
    this.uniforms[AT.aa] = this.aaCss * this.dpr;
    // The visible lengths, device px: the shader places the dashes, their
    // round ends at each instance's width (ticket 0710). (The base
    // constructor calls this before the fields are set.)
    const lengths = this.dashLengths ?? [];
    const n = lengths.length >= 2 ? Math.min(lengths.length, DASH_LENGTHS) & ~1 : 0;
    const u = this.uniforms;
    let period = 0;
    for (let i = 0; i < DASH_LENGTHS; i++) {
      const v = i < n ? lengths[i] * this.dpr : 0;
      u[AT.dashes + i] = v;
      period += v;
    }
    u[AT.dash] = period;
    u[AT.dash + 1] = n;
    u[AT.dash + 2] = this.dashScaleValue ?? 1;
    u[AT.dash + 3] = 0;
    this.flush();
  }

  /** `baseMatrix · translate(origin) · scale(unit)`, summed in f64, rounded once. */
  private writeMatrix(): void {
    const [ox, oy] = this.origin;
    const unit = this.unit;
    writeUploadMatrix(this.baseMatrix, this.origin, unit, this.uniforms.subarray(AT.matrix));
    this.uniforms[AT.origin] = ox;
    this.uniforms[AT.origin + 1] = oy;
    // For a fill that reads x or y, which `f32` holds no further than this.
    this.uniforms[AT.unit] = Math.min(2 ** 120, Math.max(2 ** -120, unit[0]));
    this.uniforms[AT.unit + 1] = Math.min(2 ** 120, Math.max(2 ** -120, unit[1]));
    this.flush();
  }

  protected flush(): void {
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniforms);
  }
}

/**
 * Device pixels above which a segment is clipped on the CPU (ticket
 * 2451), and a circle's radius above which it is given about the canvas
 * center (ticket 2560): longer than any canvas, and short enough that an
 * `f32` distance along it is good to a hundredth of a pixel.
 */
const LONG_PX = 2 ** 14;

/**
 * Device pixels of curvature radius past which an outline is straight on
 * any canvas, to a ten-thousandth of a pixel (ticket 2581). A circle
 * larger than that is given as one of this size, which `f32` holds, at
 * the same distance.
 */
const FLAT_PX = 2 ** 40;

/**
 * Device pixels above which a polygon is clipped on the CPU (ticket 2560).
 * Higher than `LONG_PX`, since a clip finds its bands and shared edges
 * again; an `f32` position is still good to a thirtieth of a pixel.
 */
const LARGE_POLYGON_PX = 2 ** 18;

/** Circles, one quad per circle (ticket 0467). */
export class CircleRenderer extends InstancedShapes {
  /** The kept circles, data units: `[cx, cy, r]` each. */
  private circles = new Float64Array(0);
  /** The view the uploaded circles were placed for; null for the data as given. */
  private placed: string | null = null;

  constructor(options: ShapeRendererOptions) {
    super(options, 'circles', circleWgsl, 2, { member: 'ii', cls: 'u32(pickColor.r)' });
  }

  /**
   * Replace the circles: centers and radii in data units. A circle whose
   * numbers are not finite, or whose radius is negative, is left out
   * (D34 §2, D10).
   */
  setData(cx: ArrayLike<number>, cy: ArrayLike<number>, r: ArrayLike<number>): void {
    const n = Math.min(cx.length, cy.length, r.length);
    const keep: number[] = [];
    for (let i = 0; i < n; i++) {
      if (
        Number.isFinite(cx[i]) &&
        Number.isFinite(cy[i]) &&
        Number.isFinite(r[i]) &&
        r[i] >= 0 &&
        this.drawnInstance(i)
      ) {
        keep.push(i);
      }
    }
    this.circles = new Float64Array(keep.length * 3);
    keep.forEach((i, k) => this.circles.set([cx[i], cy[i], r[i]], 3 * k));
    this.placeAsGiven(this.instanceData(keep));
    this.count = keep.length;
  }

  /** One unit for both axes: a circle has one radius. */
  protected override unitNow(): [number, number] {
    const s = uploadUnit(Math.max(Math.abs(this.baseMatrix[0]), Math.abs(this.baseMatrix[5])));
    return [s, s];
  }

  /** Upload the circles as given, relative to one's center or to `about`. */
  private placeAsGiven(instances: Float32Array | null, about?: [number, number]): void {
    const c = this.circles;
    const n = c.length / 3;
    const mid = 3 * (n >> 1);
    const [ox, oy] = about ?? (n > 0 ? [c[mid], c[mid + 1]] : [0, 0]);
    const packed = new Float32Array(Math.max(4, n * 4));
    const [s] = this.unitNow();
    for (let k = 0; k < n; k++) {
      packed.set([(c[3 * k] - ox) / s, (c[3 * k + 1] - oy) / s, c[3 * k + 2] / s], 4 * k);
    }
    this.upload([packed, instances]);
    this.setOrigin(ox, oy);
    this.placed = null;
  }

  /**
   * Give the circles too large on screen for `f32` (`LONG_PX`, ticket
   * 2560) about the canvas center, in f64, as the shader reads them.
   * Buffer writes, on a change of view alone, and none while no circle is
   * that large.
   */
  protected override beforeDraw(): void {
    const c = this.circles;
    const { w, h, sx, sy, cx, cy } = this.canvasFrame();
    const scale = Math.max(Math.abs(sx), Math.abs(sy));
    let large = false;
    for (let k = 2; k < c.length && !large; k += 3) large = c[k] * scale > LONG_PX;
    if (!large || !(sx !== 0 && sy !== 0)) {
      if (this.placed !== null || this.stale()) this.placeAsGiven(null, [cx, cy]);
      return;
    }
    const u = this.uniforms;
    const key = [sx, sy, cx, cy, w, h, u[AT.dash], u[AT.dash + 2]].join();
    if (this.placed === key) return;
    const n = c.length / 3;
    const packed = new Float32Array(Math.max(4, n * 4));
    const [s] = this.unitNow();
    for (let k = 0; k < n; k++) {
      const [x, y, r] = c.subarray(3 * k, 3 * k + 3);
      if (!(r * scale > LONG_PX)) {
        packed.set([(x - cx) / s, (y - cy) / s, r / s], 4 * k);
        continue;
      }
      const [a, b] = [r * Math.abs(sx), r * Math.abs(sy)];
      // The canvas center from the circle's, in semi-axes.
      const [wx, wy] = [((cx - x) * sx) / a, ((cy - y) * sy) / b];
      const k0 = Math.hypot(wx, wy);
      const g = circleOffset(x, y, r, cx, cy, scale);
      if (g > 0 && (k0 * g) / ((k0 + 1) * Math.hypot(wx / a, wy / b)) > 2 * (w + h)) {
        // Not near the canvas: a point outside it.
        packed.set([(2 * w) / sx / s, (2 * h) / sy / s, 0], 4 * k);
        continue;
      }
      const angle = Math.atan2(wy, wx);
      const period = this.periodOf(k);
      let along = 0;
      if (period > 0 && a + b < 1e150) {
        const perimeter = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
        const turn = angle / (2 * Math.PI) + (angle < 0 ? 1 : 0);
        along = (turn * Math.max(1, Math.round(perimeter / period)) * period) % period;
      }
      const flat = Math.max(1, curvatureRadius(a, b, angle) / FLAT_PX);
      packed.set([angle, along, -r / flat / s, Math.max(-1, g * flat)], 4 * k);
    }
    this.upload([packed, null]);
    this.setOrigin(cx, cy);
    this.placed = key;
  }
}

/** The ellipse's radius of curvature at the parameter angle `t`. */
function curvatureRadius(a: number, b: number, t: number): number {
  const m = Math.max(a, b);
  const [p, q] = [a / m, b / m];
  return (m * Math.hypot(p * Math.sin(t), q * Math.cos(t)) ** 3) / (p * q);
}

/** Bands per polygon at most, and edge entries per upload at most. */
const MAX_BANDS = 256;
const MAX_BAND_ENTRIES = 1 << 22;
/**
 * How near a band's boundary an edge's end is listed on both sides of it,
 * in bands. The shader finds a pixel's band in f32, and may put a pixel
 * level with a vertex on the boundary in the other band than f64 does. An
 * edge missing there flips the crossing count along the whole row. The
 * f32 error is a few ulps of at most `MAX_BANDS`, under 1e-4.
 */
const BAND_SLACK = 1e-3;

/** Polygons (ticket 0467): one quad per polygon over its bounding box. */
export class PolygonRenderer extends InstancedShapes {
  /** Bands used by the last upload, per polygon. Read by tests. */
  bands: number[] = [];

  /** The uploaded vertices relative to the origin, and each ring's (first, count). */
  private outline: { verts: Float32Array; rings: [number, number][] } = {
    verts: new Float32Array(0),
    rings: [],
  };
  /** The kept polygons' rings: vertices in data units, (x, y) each. */
  private given: Float64Array[][] = [];
  /** Each kept polygon's width and height, data units. */
  private sizes: [number, number][] = [];
  /** The view the uploaded polygons were clipped for; null for the data as given. */
  private placed: string | null = null;
  /** The scale the arc lengths were summed at, device px per data unit; null when stale. */
  private arcScale: [number, number] | null = null;

  constructor(options: ShapeRendererOptions) {
    super(options, 'polygons', polygonWgsl, 7, { member: 'poly', cls: 'u32(pickColor.r)' });
  }

  /**
   * Replace the polygons: polygon `k`'s vertices are
   * `(xs[i], ys[i])` for `starts[k] <= i < starts[k + 1]`, in order, the
   * last joined to the first. A `NaN` pair ends a ring and starts the
   * next (ticket 2783): the even-odd rule fills across all of them. A
   * ring with fewer than three vertices is left out, and so is a polygon
   * with no ring left or with another vertex that is not finite.
   */
  setData(xs: ArrayLike<number>, ys: ArrayLike<number>, starts: readonly number[]): void {
    const keptPolygons: number[] = [];
    this.given = [];
    for (let k = 0; k + 1 < starts.length; k++) {
      const rings: number[][] = [[]];
      let whole = true;
      for (let i = starts[k]; i < starts[k + 1]; i++) {
        if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) {
          rings[rings.length - 1].push(xs[i], ys[i]);
        } else if (Number.isNaN(xs[i]) && Number.isNaN(ys[i])) rings.push([]);
        else whole = false;
      }
      const kept = rings.filter(ring => ring.length >= 6);
      if (whole && kept.length > 0 && this.drawnInstance(k)) {
        this.given.push(kept.map(ring => Float64Array.from(ring)));
        keptPolygons.push(k);
      }
    }
    this.sizes = this.given.map(rings => {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of rings) {
        for (let k = 0; k < p.length; k += 2) {
          [x0, x1] = [Math.min(x0, p[k]), Math.max(x1, p[k])];
          [y0, y1] = [Math.min(y0, p[k + 1]), Math.max(y1, p[k + 1])];
        }
      }
      return [x1 - x0, y1 - y0];
    });
    this.placeAsGiven(this.instanceData(keptPolygons));
    this.count = this.given.length;
  }

  /** Upload the polygons as given, relative to one's vertex or to `about`. */
  private placeAsGiven(instances: Float32Array | null, about?: [number, number]): void {
    const rings = this.given.flat();
    const total = rings.reduce((n, p) => n + p.length / 2, 0);
    let at = total >> 1;
    let origin: [number, number] = [0, 0];
    for (const p of rings) {
      if (at < p.length / 2) {
        origin = [p[2 * at], p[2 * at + 1]];
        break;
      }
      at -= p.length / 2;
    }
    this.place(this.given, about ?? origin, instances);
    this.placed = null;
  }

  /**
   * Upload `polygons` (rings, data units) relative to `(ox, oy)`, with their
   * bands and shared edges; `arcs` per vertex, or zeros until the first
   * dashed draw, when the canvas size is known.
   */
  private place(
    polygons: readonly (readonly ArrayLike<number>[])[],
    [ox, oy]: readonly [number, number],
    instances: Float32Array | null,
    arcs?: Float32Array
  ): void {
    const [ux, uy] = this.unitNow();
    const sizeOf = (rings: readonly ArrayLike<number>[]) =>
      rings.reduce((n, ring) => n + ring.length / 2, 0);
    const total = polygons.reduce((n, rings) => n + sizeOf(rings), 0);
    const verts = new Float32Array(Math.max(2, total * 2));
    const polys = new ArrayBuffer(Math.max(32, polygons.length * 32));
    const boxes = new Float32Array(polys);
    const ints = new Uint32Array(polys);
    const ranges: number[] = [];
    const entries: number[] = [];
    this.bands = [];
    /** Each polygon's rings, (first, count) into `verts`. */
    const placed: [number, number][][] = [];
    let first = 0;
    polygons.forEach((rings, p) => {
      const n = sizeOf(rings);
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      const local = new Float32Array(2 * n);
      // Each ring's (first, count) in the polygon.
      const spans: [number, number][] = [];
      let k = 0;
      for (const vs of rings) {
        spans.push([k, vs.length / 2]);
        for (let j = 0; j < vs.length; j += 2, k++) {
          const x = Math.fround((vs[j] - ox) / ux);
          const y = Math.fround((vs[j + 1] - oy) / uy);
          local[2 * k] = x;
          local[2 * k + 1] = y;
          [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
        }
      }
      verts.set(local, 2 * first);
      const budget = Math.max(1, Math.floor((MAX_BAND_ENTRIES - entries.length) / n));
      const bands = y1 > y0 ? Math.max(1, Math.min(MAX_BANDS, Math.ceil(n / 2), budget)) : 1;
      this.bands.push(bands);
      const band0 = ranges.length / 2;
      const h = (y1 - y0) / bands;
      const buckets: number[][] = Array.from({ length: bands }, () => []);
      const bandOf = (y: number, slack: number) =>
        h > 0 ? Math.min(bands - 1, Math.max(0, Math.floor((y - y0) / h + slack))) : 0;
      for (const [from, count] of spans) {
        for (let j = 0; j < count; j++) {
          const ya = local[2 * (from + j) + 1];
          const yb = local[2 * (from + ((j + 1) % count)) + 1];
          for (
            let b = bandOf(Math.min(ya, yb), -BAND_SLACK);
            b <= bandOf(Math.max(ya, yb), BAND_SLACK);
            b++
          ) {
            buckets[b].push(from + j);
          }
        }
      }
      for (const bucket of buckets) {
        ranges.push(entries.length, bucket.length);
        for (const k of bucket) entries.push(k);
      }
      const several = spans.length > 1;
      if (several) {
        for (const [from, count] of spans) {
          for (let j = 0; j < count; j++) ranges.push(from, count);
        }
      }
      boxes.set([x0, y0, x1, y1], 8 * p);
      ints.set([first, n, band0, several ? (bands | 0x80000000) >>> 0 : bands], 8 * p + 4);
      placed.push(spans.map(([from, count]) => [first + from, count]));
      first += n;
    });
    this.outline = { verts, rings: placed.flat() };
    this.arcScale = null;
    this.upload([
      verts,
      new Uint32Array(polys),
      Uint32Array.from(ranges.length > 0 ? ranges : [0, 0]),
      Uint32Array.from(entries.length > 0 ? entries : [0]),
      arcs ?? new Float32Array(Math.max(1, total)),
      sharedEdges(verts, placed),
      instances,
    ]);
    this.setOrigin(ox, oy);
  }

  /**
   * Clip the polygons too large on screen for `f32` (`LARGE_POLYGON_PX`,
   * ticket 2560) to a window round the canvas, in f64. The sides the clip
   * adds are outside the canvas. Uploads on a change of view alone, and
   * none while no polygon is that large.
   */
  protected override beforeDraw(): void {
    const { w, h, sx, sy, cx, cy } = this.canvasFrame();
    const isLarge = ([dx, dy]: readonly [number, number]) =>
      Math.max(dx * Math.abs(sx), dy * Math.abs(sy)) > LARGE_POLYGON_PX;
    if (!(sx !== 0 && sy !== 0) || !this.sizes.some(isLarge)) {
      if (this.placed !== null || this.stale()) this.placeAsGiven(null, [cx, cy]);
      return;
    }
    const u = this.uniforms;
    const key = [sx, sy, cx, cy, w, h, u[AT.dash], u[AT.dash + 2]].join();
    if (this.placed === key) return;
    const half: [number, number] = [Math.abs((1.5 * w) / sx), Math.abs((1.5 * h) / sy)];
    const arcs: number[] = [];
    const out = this.given.map((rings, k) => {
      const period = this.periodOf(k);
      const large = isLarge(this.sizes[k]);
      const kept: number[][] = [];
      for (const p of rings) {
        const ring = ringOf(p, cx, cy, sx, sy);
        if (!large) {
          for (const v of ring) arcs.push(v.leave);
          kept.push(ring.flatMap(v => [v.x, v.y]));
          continue;
        }
        const perimeter = ring[0].arrive;
        let cut = clipRing(ring, half);
        // Not near the canvas.
        if (cut.length < 3) continue;
        const dashed = period > 0 && perimeter < 1e150;
        // The last side one the clip added: its arc length is free, and is
        // chosen to make the perimeter whole periods, so the shader does
        // not stretch the pattern again.
        const added = cut.findIndex((v, j) => onWindow(v, cut[(j + 1) % cut.length], half));
        if (added >= 0) cut = [...cut.slice(added + 1), ...cut.slice(0, added + 1)];
        const whole = dashed ? Math.max(1, Math.round(perimeter / period)) / perimeter : 0;
        const last = cut[cut.length - 1];
        const side = Math.hypot((cut[0].x - last.x) * sx, (cut[0].y - last.y) * sy);
        cut.forEach((v, j) => {
          if (!dashed) arcs.push(0);
          else if (j < cut.length - 1) arcs.push((v.leave * whole * period) % period);
          else arcs.push((Math.ceil(side / period) + 1) * period - side);
        });
        kept.push(cut.flatMap(v => [v.x, v.y]));
      }
      if (kept.length === 0) {
        // No ring near the canvas: a point outside it.
        kept.push(Array(3).fill(half).flat());
        arcs.push(0, 0, 0);
      }
      return kept;
    });
    // Already relative to the canvas center.
    this.place(out, [0, 0], null, Float32Array.from(arcs));
    this.setOrigin(cx, cy);
    this.placed = key;
  }

  /** Sum the outlines' arc lengths on screen when the zoom or the vertices changed. */
  protected override beforeDashedDraw(): void {
    // Large polygons were placed with theirs.
    if (this.placed !== null) return;
    const u = this.uniforms;
    const sx = (Math.abs(u[AT.matrix]) * u[AT.viewport]) / 2;
    const sy = (Math.abs(u[AT.matrix + 5]) * u[AT.viewport + 1]) / 2;
    if (this.arcScale && this.arcScale[0] === sx && this.arcScale[1] === sy) return;
    this.arcScale = [sx, sy];
    const { verts, rings } = this.outline;
    const arcs = new Float32Array(Math.max(1, verts.length / 2));
    for (const [first, n] of rings) {
      let s = 0;
      for (let k = 1; k < n; k++) {
        const a = first + k - 1;
        const b = first + k;
        s += Math.hypot(
          (verts[2 * b] - verts[2 * a]) * sx,
          (verts[2 * b + 1] - verts[2 * a + 1]) * sy
        );
        arcs[b] = s;
      }
    }
    this.upload([null, null, null, null, arcs, null, null]);
  }
}

/**
 * A polygon's vertex for `clipRing`, relative to the canvas center, data
 * units, with the outline's length on screen (device pixels) where its
 * side arrives and where the next leaves: they differ at the first, where
 * the outline closes. `line` is the line of the side that leaves; none
 * for one the clip added along the box.
 */
interface RingVertex {
  x: number;
  y: number;
  arrive: number;
  leave: number;
  line?: LineAbout;
}

function ringOf(
  p: ArrayLike<number>,
  cx: number,
  cy: number,
  sx: number,
  sy: number
): RingVertex[] {
  const ring: RingVertex[] = [];
  const scale = Math.max(Math.abs(sx), Math.abs(sy));
  let s = 0;
  for (let k = 0; k < p.length; k += 2) {
    if (k > 0) s += Math.hypot((p[k] - p[k - 2]) * sx, (p[k + 1] - p[k - 1]) * sy);
    const next = (k + 2) % p.length;
    const line = lineAbout(p[k], p[k + 1], p[next], p[next + 1], cx, cy, scale);
    ring.push({ x: p[k] - cx, y: p[k + 1] - cy, arrive: s, leave: s, line });
  }
  const n = p.length;
  ring[0].arrive = s + Math.hypot((p[0] - p[n - 2]) * sx, (p[1] - p[n - 1]) * sy);
  return ring;
}

/**
 * `ring` clipped to the box of half-size `half` about 0 (Sutherland and
 * Hodgman's clipping). The box is convex, so the even-odd fill inside it
 * is the polygon's own; sides added along the box join its pieces. A
 * side is cut on the line through its own ends (ticket 2581): measured
 * from a far end, the near one would be lost.
 */
function clipRing(ring: RingVertex[], half: readonly [number, number]): RingVertex[] {
  let out = ring;
  for (const axis of ['x', 'y'] as const) {
    const other = axis === 'x' ? 'y' : 'x';
    for (const sign of [-1, 1]) {
      const bound = sign * half[axis === 'x' ? 0 : 1];
      const from = out;
      out = [];
      from.forEach((a, k) => {
        const b = from[(k + 1) % from.length];
        const aIn = sign * a[axis] <= sign * bound;
        if (aIn) out.push(a);
        if (aIn === sign * b[axis] <= sign * bound) return;
        const t = (bound - a[axis]) / (b[axis] - a[axis]);
        const s = a.leave + t * (b.arrive - a.leave);
        const v: RingVertex = { x: bound, y: bound, arrive: s, leave: s };
        const l = a.line;
        if (!l) v[other] = a[other] + t * (b[other] - a[other]);
        else if (axis === 'x') v.y = (l.dy * bound - l.c) / l.dx;
        else v.x = (l.dx * bound + l.c) / l.dy;
        // Coming in, the rest of the side follows; going out, the box does.
        if (!aIn && l) v.line = l;
        out.push(v);
      });
    }
  }
  return out;
}

/** Whether the side from `a` to `b` runs along the box `clipRing` clipped to. */
function onWindow(a: RingVertex, b: RingVertex, half: readonly [number, number]): boolean {
  return (a.x === b.x && Math.abs(a.x) === half[0]) || (a.y === b.y && Math.abs(a.y) === half[1]);
}

type Ring = readonly [first: number, count: number];

/**
 * Whether `ring` lies inside an odd number of the other `rings` of its
 * polygon, as a hole does: the polygon is then outside the ring. Asked
 * at the middle of its first side.
 */
function insideOthers(verts: ArrayLike<number>, ring: Ring, rings: readonly Ring[]): boolean {
  const [first] = ring;
  const x = (verts[2 * first] + verts[2 * first + 2]) / 2;
  const y = (verts[2 * first + 1] + verts[2 * first + 3]) / 2;
  let inside = false;
  for (const other of rings) {
    if (other === ring) continue;
    const [from, n] = other;
    for (let k = 0; k < n; k++) {
      const a = 2 * (from + k);
      const b = 2 * (from + ((k + 1) % n));
      if (verts[a + 1] > y === verts[b + 1] > y) continue;
      const t = (y - verts[a + 1]) / (verts[b + 1] - verts[a + 1]);
      if (verts[a] + t * (verts[b] - verts[a]) > x) inside = !inside;
    }
  }
  return inside;
}

/**
 * For each edge of `polygons` (their rings, each `[first, count]` into the
 * (x, y) pairs `verts`; edge k joins vertex k and the next), the polygon on its other
 * side (ticket 2227): the word is 1 + that polygon's index, 0 for none,
 * with bit 31 set when the edge's own polygon lies to its left. Two
 * polygons share an edge when its ends are the same two points, to a few
 * f32 steps (a comprehension's neighbors compute them apart), and they
 * lie on opposite sides of it: two that overlap along it do not. Two
 * rings of one polygon that share an edge share it whichever side they
 * lie on (ticket 2783): the fill is the same on both sides of it.
 */
export function sharedEdges(
  verts: ArrayLike<number>,
  polygons: readonly (readonly Ring[])[]
): Uint32Array {
  const out = new Uint32Array(Math.max(1, verts.length >> 1));
  let extent = 0;
  for (let i = 0; i < verts.length; i++) extent = Math.max(extent, Math.abs(verts[i]));
  // Points weld when within a tenth of a cell; a point near a cell's edge
  // looks in the next cell too.
  const cell = Math.max(extent, 1e-30) * 2 ** -16;
  const near = 0.1;
  const grid = new Map<string, number[]>();
  const ids = new Int32Array(out.length);
  const cellsOf = (r: number) => {
    const c = Math.round(r);
    return Math.abs(r - c) > 0.5 - near ? [c, r > c ? c + 1 : c - 1] : [c];
  };
  for (let v = 0; v < ids.length; v++) {
    const rx = verts[2 * v] / cell;
    const ry = verts[2 * v + 1] / cell;
    let id = -1;
    search: for (const cx of cellsOf(rx)) {
      for (const cy of cellsOf(ry)) {
        for (const w of grid.get(`${cx},${cy}`) ?? []) {
          if (
            Math.abs(verts[2 * w] / cell - rx) <= near &&
            Math.abs(verts[2 * w + 1] / cell - ry) <= near
          ) {
            id = w;
            break search;
          }
        }
      }
    }
    ids[v] = id >= 0 ? id : v;
    // Only a point that welded to none goes in the grid: points that weld
    // share its id, and listing them too made many coincident corners
    // (a complex whose triangles share vertices) quadratic.
    if (id >= 0) continue;
    const key = `${Math.round(rx)},${Math.round(ry)}`;
    const list = grid.get(key);
    if (list) list.push(v);
    else grid.set(key, [v]);
  }
  // Each edge by its two welded ends, lower first, with the side its polygon is on.
  const edges = new Map<string, { at: number; poly: number; left: boolean; ring: Ring }[]>();
  const addRing = (ring: Ring, poly: number, rings: readonly Ring[]) => {
    const [first, n] = ring;
    let area = 0;
    for (let k = 0; k < n; k++) {
      const a = first + k;
      const b = first + ((k + 1) % n);
      area += verts[2 * a] * verts[2 * b + 1] - verts[2 * b] * verts[2 * a + 1];
    }
    if (area === 0) return;
    const left = area > 0 !== (rings.length > 1 && insideOthers(verts, ring, rings));
    for (let k = 0; k < n; k++) {
      const a = ids[first + k];
      const b = ids[first + ((k + 1) % n)];
      if (a === b) continue;
      if (left) out[first + k] = 0x80000000;
      // Seen from the lower end to the higher: on which side the polygon is.
      const side = a < b ? left : !left;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const seen = edges.get(key);
      const mate = seen?.find(
        e => (e.poly !== poly ? e.left !== side : e.ring !== ring) && !(out[e.at] & 0x7fffffff)
      );
      if (mate) {
        out[first + k] = (out[first + k] | (mate.poly + 1)) >>> 0;
        out[mate.at] = (out[mate.at] | (poly + 1)) >>> 0;
      }
      const entry = { at: first + k, poly, left: side, ring };
      if (seen) seen.push(entry);
      else edges.set(key, [entry]);
    }
  };
  polygons.forEach((rings, poly) => rings.forEach(ring => addRing(ring, poly, rings)));
  return out;
}

/**
 * Segments (tickets 0468, 2267): a data-space line, pixel-space heads,
 * one quad per segment. With a line width of 0 it draws only the heads,
 * which is how a curve's heads are drawn (`set-lines.ts`).
 */
export class SegmentRenderer extends InstancedShapes {
  protected override readonly strokesOnly = true;
  private headCss: number;
  private heads: LineHead;
  private cap: CapType;

  constructor(options: SegmentRendererOptions) {
    super({ ...options, fillOpacity: 0 }, 'segments', segmentWgsl, 2, {
      member: 'ii',
      cls: `${PICK_CLASS.line}u`,
    });
    this.headCss = Math.max(0, options.headSize ?? 10);
    this.heads = options.heads ?? 'none';
    this.cap = options.cap ?? 'butt';
    this.uniforms[AT.heads] = headBits(this.heads) | capBits(this.cap);
    this.writeSizes();
  }

  /** The kept segments' ends, data units: `[x0, y0, x1, y1]` each. */
  private ends = new Float64Array(0);
  /** What the uploaded ends were placed for: null for the data as given. */
  private placed: string | null = null;

  /** Replace the segments: from `(x0, y0)` to `(x1, y1)`, data units. */
  setData(
    x0: ArrayLike<number>,
    y0: ArrayLike<number>,
    x1: ArrayLike<number>,
    y1: ArrayLike<number>
  ): void {
    const n = Math.min(x0.length, y0.length, x1.length, y1.length);
    const keep: number[] = [];
    for (let i = 0; i < n; i++) {
      if ([x0[i], y0[i], x1[i], y1[i]].every(Number.isFinite) && this.drawnInstance(i)) {
        keep.push(i);
      }
    }
    this.ends = new Float64Array(keep.length * 4);
    keep.forEach((i, k) => this.ends.set([x0[i], y0[i], x1[i], y1[i]], 4 * k));
    this.placeAsGiven(this.instanceData(keep));
    this.count = keep.length;
  }

  /** Upload the ends as given, relative to a segment's start. */
  private placeAsGiven(instances: Float32Array | null, about?: [number, number]): void {
    const n = this.ends.length / 4;
    const mid = 4 * (n >> 1);
    const origin = about ?? (n > 0 ? [this.ends[mid], this.ends[mid + 1]] : [0, 0]);
    const packed = new Float32Array(Math.max(4, this.ends.length));
    const unit = this.unitNow();
    this.ends.forEach((v, k) => (packed[k] = (v - origin[k % 2]) / unit[k % 2]));
    this.upload([packed, instances]);
    this.setOrigin(origin[0], origin[1]);
    this.placed = null;
  }

  /**
   * Clip the segments too long on screen for `f32` (`LONG_PX`, ticket
   * 2451) to a window round the canvas, in f64, and upload every end
   * relative to the view's center: one to a point at 1e8 is then an
   * ordinary line. Buffer writes, on a change of view alone, and none
   * while no segment is long. The cut ends, their heads and caps are
   * outside the canvas.
   */
  protected override beforeDraw(): void {
    const u = this.uniforms;
    const { w, h, sx, sy, cx, cy } = this.canvasFrame();
    const ends = this.ends;
    const lengthOf = (k: number) =>
      Math.hypot((ends[k + 2] - ends[k]) * sx, (ends[k + 3] - ends[k + 1]) * sy);
    let long = false;
    for (let k = 0; k < ends.length && !long; k += 4) long = lengthOf(k) > LONG_PX;
    if (!long || !(sx !== 0 && sy !== 0)) {
      if (this.placed !== null || this.stale()) this.placeAsGiven(null, [cx, cy]);
      return;
    }
    const key = [sx, sy, cx, cy, w, h, u[AT.dash], u[AT.dash + 2], u[AT.headSize]].join();
    if (this.placed === key) return;
    // Relative to the canvas center, data units.
    const out = new Float32Array(Math.max(4, ends.length));
    const [vx, vy] = this.unitNow();
    const scale = Math.max(Math.abs(sx), Math.abs(sy));
    const [ux, uy] = [sx / scale, sy / scale];
    // Half the window, device pixels: the canvas and as much again on each side.
    const half: [number, number] = [1.5 * w + u[AT.headSize], 1.5 * h + u[AT.headSize]];
    for (let k = 0; k < ends.length; k += 4) {
      const [x0, y0, x1, y1] = ends.subarray(k, k + 4);
      if (!(lengthOf(k) > LONG_PX)) {
        out.set([(x0 - cx) / vx, (y0 - cy) / vy, (x1 - cx) / vx, (y1 - cy) / vy], k);
        continue;
      }
      const l = lineAbout(x0, y0, x1, y1, cx, cy, scale);
      const period = this.periodOf(k / 4);
      const cut = clipSegment(
        [(x0 - cx) * sx, (y0 - cy) * sy],
        [(x1 - cx) * sx, (y1 - cy) * sy],
        { dx: l.dx * ux, dy: l.dy * uy, c: l.c * ux * sy },
        half,
        // Dashes are measured from the start: cut whole periods off, so they stay put.
        off => (period > 0 ? off % period : 0)
      );
      // One not near the canvas: a point outside it.
      const [a, b, c, d] = cut ?? [half[0], half[1], half[0], half[1]];
      out.set([a / sx / vx, b / sy / vy, c / sx / vx, d / sy / vy], k);
    }
    this.upload([out, null]);
    this.setOrigin(cx, cy);
    this.placed = key;
  }

  /** Which ends have a head. */
  setHeads(heads: LineHead): void {
    this.heads = heads;
    this.uniforms[AT.heads] = headBits(heads) | capBits(this.cap);
    this.flush();
  }

  /** How an end with no head is drawn, and a dash's ends: a uniform (ticket 2782). */
  setCap(cap: CapType): void {
    this.cap = cap;
    this.setHeads(this.heads);
  }

  /** The head's length in CSS pixels. */
  setHeadSize(cssPx: number): void {
    this.headCss = Math.max(0, cssPx);
    this.writeSizes();
  }

  protected override writeSizes(): void {
    // The base constructor calls this before `headCss` is set.
    this.uniforms[AT.headSize] = (this.headCss ?? 0) * this.dpr;
    super.writeSizes();
  }
}

function capBits(cap: CapType): number {
  return cap === 'round' ? 4 : cap === 'square' ? 8 : 0;
}

function headBits(heads: LineHead): number {
  switch (heads) {
    case 'end':
      return 1;
    case 'start':
      return 2;
    case 'both':
      return 3;
    default:
      return 0;
  }
}

function align4(n: number): number {
  return Math.ceil(n / 4) * 4;
}

function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1;
}
