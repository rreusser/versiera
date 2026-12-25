/**
 * WebGPU renderer for a real scalar field f: ℝ² → ℝ (ticket 0074).
 *
 * Two passes over one generated WGSL module (`fn versiera_field(p) -> f32`,
 * with its helpers and its `UserUniforms` at `@group(1)`; tickets 0054,
 * 0055):
 *
 *   1. **Range** (compute, `range-fit.ts`): the least and greatest value
 *      over the visible data rectangle, or where a pole dominates
 *      (`1 / (x * y)`) the 1st and 99th percentile, written to a storage
 *      buffer. Non-finite samples, and samples a per-pixel `opacity`
 *      hides (ticket 0400), are left out. The draw reads the
 *      range from that buffer, so it never waits on a readback and is
 *      never a frame behind; only the legend's labels read it back (below).
 *   2. **Draw** (fragment, fullscreen triangle): evaluate the field per
 *      pixel and color it (below). Non-finite values are transparent.
 *
 * **Paint** (D58 P9, ticket 2271): the field is its fill, and its
 * contours are layered on it. Per pixel: the fill (one color, the color
 * expression, or none); the contour's halo and then its line over it, in
 * the contour's color at the contour's opacity; then the whole pixel times
 * the field's opacity. The contour's color, width and opacity may each be
 * one value (a uniform) or vary per pixel (`versiera_contour_color`,
 * `_width`, `_opacity`, the layer's adapters); its halo's width and color
 * are uniforms. A renderer built without lines (`lines: false`, a
 * contour opacity that is the constant 0) has no line code at all.
 *
 * **Shading** (D58 P9, ticket 2273): bands between the regular lines
 * move the fill's Oklab lightness, as the complex field's do, at
 * `shadingStrength` (on the complex field's scale) with the profile
 * `shadingExponent`, both uniforms. A renderer built without it
 * (`shading: false`, a strength that is the constant 0, the default) has
 * none of its code.
 *
 * **Where the lines fall** (D58 P9, ticket 2272). The regular lines are
 * the lattice `contourOffset` + n × `contourStep`; the offset is
 * subtracted first, so a large offset with a small step keeps its
 * precision in f32. With `adaptive` off they are drawn exactly, from the
 * value's coordinate on the lattice, and fade out where they close up
 * below about 2 CSS px (`crowd`). With `adaptive` on, `al_lines` (the
 * chunk the complex field's Cartesian grid draws with, ticket 0508) draws
 * octave k of the lattice, its step `contourStep` × `gridSteps`^k, in
 * `octaveCount` octaves that fade in and out with zoom, against the
 * constant loop bound `SF_MAX_OCTAVES`: the count is a uniform. Every
 * octave contains the level `contourOffset`. They follow the value's
 * gradient on screen, not its range, so they do not move while a held
 * range waits to refit. A step of 0 draws no regular lines.
 *
 * **Listed levels** (ticket 2179; D58 P9, ticket 2272) are added to the
 * regular ones: any number of values (ticket 2372), sorted into a
 * read-only storage buffer, `sfLevels`, sized to the list and regrown
 * when it grows, so a new value is a buffer write and a slider in the
 * list builds nothing. A line is drawn at each, its distance in pixels
 * `|v − level| / |∇v|` from the nearest one, which a binary search over
 * the sorted values finds in log₂ n reads per pixel. A
 * level the value only touches (a minimum of 0, `(x² + y² − 1)²` or a gap
 * between two distances) has a kink there, and the 2×2 quad's difference
 * straddling it nearly cancels, so the line would dash. Within a band
 * around a level (`SF_LEVEL_BAND` of the range) each axis's gradient is
 * therefore the larger of the quad's difference and the one-sided
 * difference on the pixel's other side, one more evaluation of the field
 * per axis: at a kink one of the two is the true slope. Outside the band
 * nothing more is evaluated, and with no list nothing at all.
 *
 * The legend ticks the lines drawn: the regular lines' step, or with
 * `adaptive` the finest octave whose ticks are at least 3 px apart on the
 * bar (`sf_adaptiveTick`, twinned by `adaptiveTickF32`), and each listed
 * level.
 *
 * Every display choice (levels, the contour's paint, a flat color) is a
 * uniform, and so is every slider (the user uniforms): none of them
 * builds a shader module or pipeline (ticket 0248). A uniform change (a
 * slider: the field itself changed) re-submits the range pass at once;
 * queue order puts it ahead of the next frame's render pass.
 *
 * **A held range while the view moves** (ticket 0433). A pan or zoom
 * moves the sample grid, so a range refitted every frame changes a
 * little every frame: the colors shift, the contour step jumps between
 * 1-2-5 sizes and the legend relabels, which reads as flicker. A view
 * change therefore does not refit: the draw keeps the range in the
 * buffer. `SETTLE_MS` after the last view change (`Settle`), `onRefit`
 * asks the layer for a frame, and that frame's `setViewport` runs the
 * one range pass if the view has not moved since the frame before. During the
 * gesture the colors, the contour levels and the legend all stay as
 * they were, since all three come from that one buffer; at rest the
 * range is what a fresh load of the view fits. The first fit, before any
 * range exists, runs at once.
 *
 * **Legend** (ticket 0334): six more vertices of the same module paint a
 * color bar over a backing panel, with a tick at each contour level. They
 * are drawn after the field by a second pipeline of the module, its
 * override `SF_LEGEND` true (ticket 2443). As a branch in the field's
 * fragment shader the legend's code cost every pixel of the field, about
 * 210 ms a frame on SwiftShader at 1574×1690 px, though no pixel took it.
 * The bar reads the range on the GPU, as the field does, so its colors
 * are never a frame behind. Its labels are text, so they need the range on the CPU: `setRangeListener`
 * copies the range buffer to a staging buffer after each range pass and
 * maps it asynchronously. At most one map is in flight; a range pass
 * while one is pending only marks it stale, and the next copy goes out
 * when it lands. The labels are a frame or two late during a slider
 * drag, and nothing waits on the GPU.
 *
 * **The fill** (ticket 1316, D40 C6, C7, C11; ticket 2070 removed the
 * renderer's own color map): the flat color `fillColor`, or the cell's
 * color per pixel, `versiera_fill_color(p, v)` from the module (`fill`).
 * Where the expression is undefined the pixel is not drawn, as where the
 * value is not real. The contour levels and the legend follow
 * `versiera_levels_range()`, which the layer may write (`levelsRange`):
 * the range of the color's one fitted call of `value` when it has one
 * (a *bar color*), else the value's own range in view
 * (`sf_valueRange`), from the one-value pass or, with fits, from one more
 * workgroup. With fits (`rangePass`), the pass is the several-value form
 * of `range-fit.ts`: workgroup `j` for fit `j`, its numbers copied into
 * the user uniforms, and the last workgroup the field's own value. A bar
 * color with its ends written has no range pass at all.
 */

import { uniformLayout, writeIdentity } from './uniform-layout.js';
import { clipToDataInverse, type Viewport, type PlotRect } from '../viewport.js';
import { ADAPTIVE_LINES_WGSL } from './adaptive-lines.js';
import { OKLAB_WGSL, SHADING_EXPONENT_MIN, SHADING_UNIT, shadeWgsl } from './oklab.js';
import { MAX_RANGE_FITS, RangeFit, rangeFitWgsl, type RangeListener } from './range-fit.js';
import { PICK_CLASS, PICK_TARGET, PickBinding, pickEntry, pickWgsl } from './pick.js';
import { askCompute, askRender, Late, type Asked } from './ask-pipeline.js';
import {
  allCompiled,
  compileChecked,
  type CheckedPipeline,
  type CompileStatus,
} from './shader-check.js';

/**
 * The listed levels' buffer's least size, in values (ticket 2372): it
 * starts at this and doubles past the list's length when the list
 * outgrows it.
 */
export const SF_LEVELS_MIN_CAPACITY = 16;
/**
 * The most octaves blended (ticket 2272): the shader's loop bound, the
 * property's `SCALAR_FIELD_MAX_OCTAVES` (a test pins it).
 */
export const SF_MAX_OCTAVES = 8;
/** Listed levels: the band, a share of the levels' range, refined by one-sided differences. */
const SF_LEVEL_BAND = '0.1';

export interface ScalarFieldRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /**
   * The generated module: helpers, `UserUniforms`, `fn versiera_field(p:
   * vec2<f32>) -> f32` and `fn versiera_opacity(p: vec2<f32>, w: f32) -> f32`
   * (the per-pixel opacity, ticket 0400; `1.0` for an opaque field), which
   * takes the pixel's value `w = versiera_field(p)` so the cell's expression
   * is computed once per pixel (ticket 2010).
   */
  wgslModule: string;
  /** Byte size of `UserUniforms` (a multiple of 16), or 0 when the module declares none. */
  userUniformBytes: number;
  /** The module's lookup textures at `@group(1)` after the struct (ticket 0059). */
  userTextures?: readonly GPUBindGroupEntry[];
  /**
   * Called when the view has settled and a held range is due for its
   * refit (ticket 0433): the caller asks for a frame, whose
   * `setViewport` refits it.
   */
  onRefit?: () => void;
  /** Quiet time before a held range is refitted, ms (default `SETTLE_MS`). */
  settleMs?: number;
  /**
   * The range pass (ticket 1316). `'value'` (the default): today's
   * one-value pass over `versiera_field`. `'none'`: no pass and no
   * compute pipeline (a bar color whose range is written). `{ count,
   * copies }`: the several-value pass; the module then declares
   * `versiera_fit_value(j, p, v)` and `versiera_fit_finish(j, lo, hi, n)`
   * (`fitAdapters` with the field's own value as the last fit); `count`
   * workgroups, the fits and one more (1 to `MAX_RANGE_FITS`); and
   * `copies` take fit `j`'s numbers into the user uniforms.
   */
  rangePass?: ScalarFieldRangePass;
  /**
   * The body of `fn versiera_levels_range() -> vec2f` (ticket 1316), the
   * range the contour levels and the legend follow, written into the
   * draw's shader only. Default: `return sf_valueRange();`, the
   * range of the field's value in view.
   */
  levelsRange?: string;
  /**
   * Build the contour lines (ticket 2271; default `true`). `false`, for a
   * contour opacity that is the constant 0, leaves every line's code out
   * of the draw's shader (D58 P2.2): no distance to a level, no halo, no
   * legend ticks.
   */
  lines?: boolean;
  /**
   * Build the shading (ticket 2273; default `true`). `false`, for a
   * shading strength that is the constant 0 (the default), leaves its
   * code out of the draw's shader, as `lines` does (D58 P2.2).
   */
  shading?: boolean;
}

/** How the range pass runs (`ScalarFieldRendererOptions.rangePass`). */
export type ScalarFieldRangePass =
  | 'value'
  | 'none'
  | { count: number; copies: readonly (readonly [number, number])[] };

/**
 * What fills the field (ticket 1316): one color (`fillColor`), the cell's
 * color expression, or nothing (`"scalar-field-color": "none"`, D58 P9:
 * the contours alone).
 */
export type ScalarFieldFill = 'none' | 'flat' | 'expression';
const FILL_CODE: Record<ScalarFieldFill, number> = { none: 0, flat: 1, expression: 2 };

/**
 * The contour's opacity when nothing sets one (D58 P9): the fixed alpha a
 * line over a fill had before it was a property. `scalar-field-contour-opacity`'s
 * declared default is the same number (a test pins it).
 */
export const SF_CONTOUR_OPACITY = 0.5;

/** What the layer sets from the cell's display (ticket 0038). */
export interface ScalarFieldStyle {
  /**
   * Where the lines fall (D58 P9, ticket 2272). `adaptive`: the regular
   * lines in octaves of `octaveSteps` chosen by zoom; else exactly
   * offset + n × step. `step` 0 draws no regular lines.
   */
  adaptive: boolean;
  step: number;
  offset?: number;
  /**
   * More lines at listed values, any number of them (ticket 2372); a
   * value that is not finite draws no line.
   */
  levels?: readonly number[];
  /** With `adaptive`: the ratio between octaves, floored, at least 2 (default 10). */
  octaveSteps?: number;
  /** With `adaptive`: the least distance between the finest lines, CSS px (default 2). */
  spacing?: number;
  /** With `adaptive`: octaves blended, 1 to `SF_MAX_OCTAVES` (default 4). */
  octaveCount?: number;
  /** Contour line width, CSS pixels; a per-pixel one replaces it where defined. */
  lineWidth: number;
  /** The contour's color, straight RGBA 0..1 (default black); a per-pixel one replaces it. */
  contourColor?: readonly [number, number, number, number];
  /** The contour's opacity, 0..1 (default `SF_CONTOUR_OPACITY`); a per-pixel one replaces it. */
  contourOpacity?: number;
  /** The contour's halo: its width in CSS pixels (default 0, none) and its color. */
  haloWidth?: number;
  haloColor?: readonly [number, number, number, number];
  /** The cell's opacity, 0..1 (ticket 0400); a per-pixel one multiplies it. Default 1. */
  opacity?: number;
  /**
   * The shading (D58 P9, ticket 2273): its strength, 0 none (the default),
   * 1 the complex field's default look, and its profile's exponent
   * (default 4). Bands follow the regular lines' lattice.
   */
  shadingStrength?: number;
  shadingExponent?: number;
  /** What fills it (ticket 1316). Default `flat`. */
  fill?: ScalarFieldFill;
  /** The flat color, straight RGBA 0..1: the fill with `fill: 'flat'`. */
  fillColor?: readonly [number, number, number, number];
}

/**
 * Where the legend draws, in CSS pixels from the canvas's top-left, and
 * its colors (straight RGBA, 0..1). `null` hides it.
 */
export interface ScalarFieldLegend {
  /** The backing panel, `[x0, y0, x1, y1]`. */
  panel: readonly [number, number, number, number];
  /** The color bar, `[x0, y0, x1, y1]`: the range's low end at the bottom. */
  bar: readonly [number, number, number, number];
  panelColor: readonly [number, number, number, number];
  borderColor: readonly [number, number, number, number];
}

/**
 * The legend's tick step with adaptive levels (ticket 0509): the finest
 * octave, a power of `steps`, whose multiples are at least 3 px apart on
 * a bar `h` px tall spanning `span`. `adaptiveTickF32` is its twin.
 */
export const ADAPTIVE_TICK_WGSL = /* wgsl */ `
fn sf_adaptiveTick(span: f32, h: f32, steps: f32) -> f32 {
  return pow(steps, ceil(log2(3.0 * span / h) / log2(steps)));
}
`;

/** `sf_adaptiveTick` in JS, rounding to f32 where the shader does. */
export function adaptiveTickF32(span: number, h: number, steps: number): number {
  const f = Math.fround;
  const k = Math.ceil(f(f(Math.log2(f(f(3 * span) / h))) / f(Math.log2(steps))));
  return f(Math.pow(steps, k));
}

/** The layer's uniform block, `F` in the shaders. */
export const FIELD_UNIFORMS = uniformLayout('FieldUniforms', {
  /** Clip space [-1, 1]² → data space, across the plot rect. */
  viewInverse: 'mat4x4f',
  /** The visible data rectangle, for the range pass. */
  dataLo: 'vec2f',
  dataHi: 'vec2f',
  /** The regular lines' step in the value's units, 0 for none (ticket 2272). */
  contourStep: 'f32',
  /**
   * The contour's opacity and width, CSS pixels (ticket 2271): where a
   * per-pixel one is undefined, these.
   */
  contourOpacity: 'f32',
  lineWidth: 'f32',
  /**
   * `scalar-field-shading-strength` (D58 P9, ticket 2273): 0 none, 1 the
   * complex field's default look.
   */
  shadingStrength: 'f32',
  /** The legend (ticket 0334), CSS pixels: panel and bar rects (x0, y0, x1, y1), and their colors. */
  legendPanel: 'vec4f',
  legendBar: 'vec4f',
  legendPanelColor: 'vec4f',
  legendBorderColor: 'vec4f',
  /** The canvas: width and height, CSS pixels, and device pixels per CSS pixel. */
  screen: 'vec4f',
  /** The cell's opacity (ticket 0400), times `versiera_opacity` per pixel. */
  opacity: 'f32',
  /**
   * Adaptive lines (ticket 0509): 1 on, the ratio between octaves and the
   * finest full octave's spacing, CSS px (spacing * octave steps).
   */
  adaptive: 'f32',
  gridSteps: 'f32',
  gridRes: 'f32',
  /**
   * The fill (ticket 1316): 0 none, 1 `fillColor`, 2 the cell's color
   * expression, whose undefined pixels are not drawn (D40 C7, ticket 2070).
   */
  fill: 'f32',
  /** The contour's halo width, CSS pixels; 0 for none (ticket 2271). */
  haloWidth: 'f32',
  /**
   * A bar color's written range ends (ticket 1316): `normalize`'s lo and
   * hi, or `centered`'s center in x; `versiera_levels_range` reads them.
   */
  barEnds: 'vec2f',
  fillColor: 'vec4f',
  /** The contour's color and its halo's (ticket 2271), straight RGBA. */
  contourColor: 'vec4f',
  haloColor: 'vec4f',
  /** How many listed levels there are (ticket 2179); their values are in `sfLevels` (ticket 2372). */
  levelCount: 'f32',
  /** The regular lines' offset, and the octaves blended (ticket 2272). */
  contourOffset: 'f32',
  octaveCount: 'f32',
  /** `scalar-field-shading-exponent` (ticket 2273): the bands' profile. */
  shadingExponent: 'f32',
});
const AT = FIELD_UNIFORMS.at;

/** Shared declarations. */
const COMMON = /* wgsl */ `
${FIELD_UNIFORMS.wgsl}
@group(0) @binding(0) var<uniform> F: FieldUniforms;
`;

/**
 * The range pass (ticket 0606: the chunk is shared with a complex
 * field's part fill, `range-fit.ts`). A sample its per-pixel opacity
 * hides (ticket 0400) is not visible, so it does not shape the fit.
 * (Reading it also keeps the uniforms the opacity alone reads in this
 * pipeline's layout.)
 */
function computeShader(module: string, count?: number): string {
  if (count !== undefined) {
    // Several values (ticket 1316): fit j's argument for j below the
    // last workgroup, the field's own value for the last.
    return /* wgsl */ `${COMMON}
@group(0) @binding(1) var<storage, read_write> rangeOut: array<vec4f>;

${module}

fn sf_sample(j: u32, p: vec2f) -> vec2f {
  let v = versiera_field(p);
  let shown = versiera_opacity(p, v) > 0.0;
  // As the draw's, so this pass's layout holds every user binding, also
  // those only a color or the contour reads.
  _ = versiera_fill_color(p, v);
${CONTOUR_BINDINGS}
  return vec2f(versiera_fit_value(j, p, v), select(0.0, 1.0, shown));
}
${rangeFitWgsl({ dataLo: 'F.dataLo', dataHi: 'F.dataHi', sample: 'sf_sample', out: 'rangeOut', count, finish: 'versiera_fit_finish' })}`;
  }
  return /* wgsl */ `${COMMON}
@group(0) @binding(1) var<storage, read_write> rangeOut: array<vec4f>;

${module}

fn sf_sample(p: vec2f) -> vec2f {
  // The value once, handed to the opacity (ticket 2010). Where omit holds
  // it is the marker, which the fit leaves out whatever the opacity is.
  let v = versiera_field(p);
${CONTOUR_BINDINGS}
  return vec2f(v, select(0.0, 1.0, versiera_opacity(p, v) > 0.0));
}
${rangeFitWgsl({ dataLo: 'F.dataLo', dataHi: 'F.dataHi', sample: 'sf_sample', out: 'rangeOut' })}`;
}

/**
 * The contour's adapters, called where nothing else needs them, so that
 * every pipeline's layout holds the user bindings only they read (the
 * pipelines share one bind group's entries).
 */
const CONTOUR_BINDINGS = `  _ = versiera_contour_color(p, v);
  _ = versiera_contour_opacity(p, v, 0.0);
  _ = versiera_contour_width(p, v, 0.0);`;

/** The default `versiera_levels_range`: the value's range in view (tickets 1316, 2070). */
const LEVELS_RANGE_DEFAULT = 'return sf_valueRange();';

/**
 * The listed levels (tickets 2179, 2272): the band and the nearest level.
 */
const LISTED_LEVELS_WGSL = /* wgsl */ `
// Listed levels (ticket 2179): the band, a share of the levels' range,
// in which a pixel takes its gradient from one-sided differences too.
const SF_LEVEL_BAND: f32 = ${SF_LEVEL_BAND};

// A line's coverage at d device pixels from its center, its edge
// (the half width, or the halo's) at edge: the line renderer's ramp
// (\`data-lines.ts\`), linear over one CSS pixel, ramp device pixels,
// centered on the edge. So an equation's lines and a field's contours of
// one width have the same edge (ticket 2276, D58 P10).
fn sf_cover(edge: f32, d: f32, ramp: f32) -> f32 {
  return clamp((edge - d) / ramp + 0.5, 0.0, 1.0);
}

// The listed level nearest v, and |v - level|: (level, distance);
// (0, 3e38) with none. The levels are sorted (ticket 2372): a binary
// search finds the first at or above v, and the nearest is it or the one
// before. Written with a constant bound and selects: SwiftShader ran a
// \`while\` with branches far slower on a heavy field (voronoi-sites), and
// 400 levels drew about 3× faster than a loop over all of them.
fn sf_nearestLevel(v: f32) -> vec2f {
  let n = min(u32(F.levelCount), arrayLength(&sfLevels));
  var lo = 0u;
  var count = n;
  for (var i = 0u; i < 32u && count > 0u; i++) {
    let half = count / 2u;
    let below = sfLevels[lo + half] < v;
    lo = select(lo, lo + half + 1u, below);
    count = select(half, count - half - 1u, below);
  }
  var best = vec2f(0.0, 3.0e38);
  if (lo < n) {
    let e = abs(v - sfLevels[lo]);
    if (e < best.y) { best = vec2f(sfLevels[lo], e); }
  }
  if (lo > 0u) {
    let e = abs(v - sfLevels[lo - 1u]);
    if (e < best.y) { best = vec2f(sfLevels[lo - 1u], e); }
  }
  return best;
}

// The quad's gradient g of v, each axis made the larger of it and the
// one-sided difference on the pixel's other side: the quad's left (even)
// pixel looks left, its right one right, and so on up. A kink the quad
// straddles (a level the value only touches) cancels in the quad's
// difference, not here. ex and ey are the position's steps to the next
// pixel.
// Returns the gradient and, in .zw, the one-sided samples vx and vy.
fn sf_oneSided(pos: vec2f, v: f32, g: vec2f, ex: vec2f, ey: vec2f, clip: vec2f) -> vec4f {
  let sx = sf_side(clip.x);
  let sy = sf_side(clip.y);
  let vx = versiera_field(pos + sx * ex);
  let vy = versiera_field(pos + sy * ey);
  var out = g;
  if (abs(vx) < 3.0e38) { out.x = max(out.x, abs(vx - v)); }
  if (abs(vy) < 3.0e38) { out.y = max(out.y, abs(vy - v)); }
  return vec4f(out, vx, vy);
}

// The side a pixel's one-sided difference looks to: -1 for the quad's
// left (or top) pixel, 1 for its right (or bottom) one.
fn sf_side(c: f32) -> f32 {
  return select(1.0, -1.0, fract(c * 0.5) < 0.5);
}

// A level the value touches without crossing (ticket 2276, D58 P10.6):
// along one axis, e = v - level at -1, 0 and 1 pixels, all of one sign.
// The parabola through them has its vertex at the level when the level
// is touched there (at a double zero the parabola is the value). Returns
// the vertex's signed place in pixels and the tolerance it was found to,
// or 0 where there is no such vertex (a vertex at the pixel itself is on
// the level, where |v - level| is 0).
// |v - level| / |∇v| is half the distance at a double zero, so a touched
// level would be drawn twice as wide.
// An axis's samples also have an extremum at the level where the level
// crosses along the other axis: the top of a closed contour, or lines
// dense across it (ticket 2432). There \`across\`, the value's change a
// pixel along the other axis, is large against the parabola's curvature
// (about 1 / the pixel's size in the value's units); at a touch it is the
// curvature times the distance to the vertex times the tangent of the
// axis's angle to the touched line. Past SF_TOUCH_ACROSS that tangent the
// axis runs nearly along the line, and the other axis finds the touch.
const SF_TOUCH: f32 = 0.05;
const SF_TOUCH_ACROSS: f32 = 8.0;
fn sf_touchAxis(em: f32, e0: f32, ep: f32, across: f32) -> vec2f {
  let sg = sign(e0);
  let wm = sg * em;
  let w0 = sg * e0;
  let wp = sg * ep;
  if (!(wm > 0.0 && w0 > 0.0 && wp > 0.0)) { return vec2f(0.0); }
  let a = 0.5 * (wp + wm) - w0;
  let b = 0.5 * (wp - wm);
  if (!(a > 0.0)) { return vec2f(0.0); }
  // Near 0 against the samples. (The quad's neighbor comes from the
  // quad's difference, which need not be this pixel's row: the parabola
  // is not exact, so the tolerance is the samples', not its own rise.)
  let tol = SF_TOUCH * max(wm, wp);
  if (abs(w0 - b * b / (4.0 * a)) > tol) { return vec2f(0.0); }
  let t = -b / (2.0 * a);
  if (across > SF_TOUCH_ACROSS * 2.0 * a * max(1.0, abs(t))) { return vec2f(0.0); }
  return vec2f(t, tol);
}

// Whether the value at a vertex is at the level: the parabola fits any
// three samples (a pole's too), the value there says whether it is a zero.
fn sf_touchAt(pos: vec2f, level: f32, tol: f32) -> bool {
  let at = versiera_field(pos);
  return abs(at) < 3.0e38 && abs(at - level) <= tol;
}

// The distance to a touched level from both axes' vertices, as two
// crossings of one straight line join: -1 when neither axis has one.
fn sf_touch(pos: vec2f, level: f32, e0: f32, q: vec2f, side: vec2f, ex: vec2f, ey: vec2f, clip: vec2f) -> f32 {
  let sx = sf_side(clip.x);
  let sy = sf_side(clip.y);
  // The quad's neighbor is on the other side: at -s, e0 - s * q.
  var e = array<vec3f, 2>(
    vec3f(e0 - sx * q.x, e0, side.x),
    vec3f(e0 - sy * q.y, e0, side.y),
  );
  if (sx < 0.0) { e[0] = e[0].zyx; }
  if (sy < 0.0) { e[1] = e[1].zyx; }
  let vx = sf_touchAxis(e[0].x, e[0].y, e[0].z, abs(q.y));
  let vy = sf_touchAxis(e[1].x, e[1].y, e[1].z, abs(q.x));
  var tx = -1.0;
  var ty = -1.0;
  if (vx.x != 0.0 && sf_touchAt(pos + ex * vx.x, level, vx.y)) { tx = abs(vx.x); }
  if (vy.x != 0.0 && sf_touchAt(pos + ey * vy.x, level, vy.y)) { ty = abs(vy.x); }
  if (tx < 0.0 && ty < 0.0) { return -1.0; }
  if (tx < 0.0) { return ty; }
  if (ty < 0.0) { return tx; }
  return tx * ty / max(length(vec2f(tx, ty)), 1e-30);
}
`;

/**
 * A listed level crossed inside a pixel (ticket 2586). Where the whole
 * crossing lies between two pixels, as in `atan(50 * u)` or `sign(u)` at
 * 0, both see a flat value, and |v - level| / |∇v| is far too large. Such a
 * crossing is found by the sign of v - level around the pixel, not by its
 * gradient there.
 */
const STEEP_LEVELS_WGSL = /* wgsl */ `
// Pixels from pos along dir (a pixel's step) to the level, within reach,
// or 1e30 without a crossing: halved to 1/32 of the reach, then linear. A
// pole changes sign too, but its values grow as the gap closes.
fn sf_ray(pos: vec2f, dir: vec2f, level: f32, e0: f32, reach: f32) -> f32 {
  let end = versiera_field(pos + dir * reach) - level;
  if (!(abs(end) < 3.0e38) || !(end * sign(e0) < 0.0)) { return 1e30; }
  var t0 = 0.0;
  var t1 = reach;
  var a = e0;
  var b = end;
  for (var i = 0; i < 5; i++) {
    let t = 0.5 * (t0 + t1);
    let m = versiera_field(pos + dir * t) - level;
    if (!(abs(m) < 3.0e38)) { return 1e30; }
    if (m * sign(e0) > 0.0) {
      t0 = t;
      a = m;
    } else {
      t1 = t;
      b = m;
    }
  }
  if (abs(a) > 2.0 * abs(e0) || abs(b) > 2.0 * abs(end)) { return 1e30; }
  return t0 + (t1 - t0) * abs(a) / (abs(a) + abs(b));
}

// Whether the level passes within \`edge\` pixels of the quad: each of its
// pixels reads its own corner of a square that reaches that far, and a line
// through the square separates its corners. In uniform control flow.
fn sf_crossedNear(pos: vec2f, v: f32, level: f32, ex: vec2f, ey: vec2f, edge: f32, clip: vec2f) -> bool {
  let sx = sf_side(clip.x);
  let sy = sf_side(clip.y);
  let corner = versiera_field(pos + edge * (sx * ex + sy * ey));
  let c0 = select(v, corner, abs(corner) < 3.0e38);
  let c1 = c0 - sx * dpdxFine(c0);
  let c2 = c0 - sy * dpdyFine(c0);
  let c3 = c1 - sy * dpdyFine(c1);
  let far = sign(v - level) * (vec4f(c0, c1, c2, c3) - level);
  return min(min(far.x, far.y), min(far.z, far.w)) < 0.0;
}

// The distance to the level from the nearest crossing on each axis, as two
// crossings of one straight line join; 1e30 without one.
fn sf_steep(pos: vec2f, level: f32, e0: f32, ex: vec2f, ey: vec2f, reach: f32) -> f32 {
  let tx = min(sf_ray(pos, ex, level, e0, reach), sf_ray(pos, -ex, level, e0, reach));
  let ty = min(sf_ray(pos, ey, level, e0, reach), sf_ray(pos, -ey, level, e0, reach));
  if (tx > 1e29 || ty > 1e29) { return min(tx, ty); }
  return tx * ty / max(length(vec2f(tx, ty)), 1e-30);
}
`;

/**
 * The regular lines' lattice (D58 P9, ticket 2272), which the lines and
 * the shading's bands (ticket 2273) both read: the value's coordinate
 * \`s\` in steps, its distance \`d\` from the nearest line, the crowd fade
 * and the gradient \`g\` per CSS px of the coordinate from the offset.
 */
const LATTICE_WGSL = /* wgsl */ `
  // Distances in device pixels. Derivatives are taken in uniform control
  // flow, before anything branches on the value. Lengths a reader sees
  // (the crowd fade, the halo) are in CSS pixels, dpr device pixels each
  // (ticket 1026); the line's width comes in device pixels, and the
  // anti-aliasing ramp is one CSS pixel, the line renderer's (\`sf_cover\`).
  let dpr = F.screen.z;
  // A non-finite neighbor reads as 0, so lines crowd there and fade out.
  let vD = select(0.0, v, abs(v) < 3.0e38);
  // The regular lines (ticket 2272): offset + n × step. The offset is
  // subtracted first, and then the lattice's multiple at or below the
  // range's low end, so far from 0 the subtraction, not the division,
  // absorbs the magnitude.
  let hasStep = F.contourStep > 0.0;
  let step = select(1.0, F.contourStep, hasStep);
  let base = floor((r.x - F.contourOffset) / step) * step;
  let s = ((vD - F.contourOffset) - base) / step;
  // The isotropic screen gradient (ticket 1008): fwidth's |dpdx| + |dpdy|
  // overstates it by up to √2 where a level runs diagonally.
  var fw = length(vec2f(dpdx(s), dpdy(s)));
  // Adaptive lines (ticket 0509): the lattice's coordinate from the
  // offset, and its gradient per CSS px.
  var g = length(vec2f(dpdx(vD), dpdy(vD))) * dpr / step;
  let adaptive = F.adaptive > 0.5;
  // A pixel's steps, from the view: the position's own differences round to
  // 0 far from the origin.
  let ex = F.viewInverse[0].xy * dpdx(in.ndc.x);
  let ey = F.viewInverse[1].xy * dpdy(in.ndc.y);
  // Where the quad's differences may be rounding (ticket 2587): the change
  // a pixel is under a few of the value's ulps, or a small one where the quad is far from a
  // plane. There the noise is measured, and the gradient over more pixels.
  let slope = length(vec2f(dpdx(vD), dpdy(vD)));
  let twist = abs(dpdxFine(dpdyFine(vD)));
  var resolved = 1.0;
  if (hasStep && (slope < 2e-6 * abs(vD) || (twist > 0.02 * slope && slope < 1e-3 * abs(vD)))) {
    var m = sf_measure(pos, vD, ex, ey);
    // Beside a hidden or undefined value: the quad's own slope, which is
    // itself rounding unless it is several ulps.
    if (m.x < 0.0) { m = vec2f(slope, 3e-7 * abs(vD)); }
    let shift = m.y / max(m.x * dpr, 1e-30);
    if (shift > 0.02) {
      g = m.x * dpr / step;
      fw = m.x / step;
      resolved = al_resolved(shift);
    }
  }
  let d = abs(fract(s + 0.5) - 0.5) / max(fw, 1e-6);
  // Fixed lines fade out where they close up below about 2 CSS px:
  // fw * dpr is lines per CSS pixel, so the fade runs from 3.3 to 2 px
  // apart at every pixel ratio.
  let crowd = select(0.0, 1.0 - smoothstep(0.3, 0.5, fw * dpr), hasStep) * resolved;
`;

/**
 * The contour lines' coverage, \`core\` and \`halo\` (D58 P9, tickets 2271,
 * 2272): the regular lines, fixed or adaptive, and the listed levels,
 * whichever is nearer. After \`LATTICE_WGSL\`.
 */
const LINES_WGSL = /* wgsl */ `
  let halfWidth = 0.5 * versiera_contour_width(pos, v, F.lineWidth) * dpr;
  let haloEdge = halfWidth + F.haloWidth * dpr;
  let ad = sf_adaptiveLines((vD - F.contourOffset) / step, g, halfWidth / dpr, 0.5 / dpr, F.haloWidth) * select(0.0, resolved, hasStep);
  // A plateau is exactly on a line everywhere, or nowhere: no line there,
  // as \`al_lines\` has it (ticket 2586).
  let lined = select(0.0, crowd, fw > 0.0);
  var core = select(sf_cover(halfWidth, d, dpr) * lined, ad.x, adaptive);
  var halo = select(sf_cover(haloEdge, d, dpr) * lined, ad.y, adaptive);
  // The listed levels (ticket 2179): the distance to the nearest. The
  // quad's differences of v (fine: this pixel's row and column) and of the
  // position are taken here, in uniform control flow.
  let qd = vec2f(dpdxFine(vD), dpdyFine(vD));
  var gq = abs(qd);
  let near = sf_nearestLevel(vD);
  var dw = 3.0e38;
  // Within the band, one-sided differences too (\`sf_oneSided\`), and a
  // level touched without crossing at its distance (\`sf_touch\`).
  if (near.y <= SF_LEVEL_BAND * (r.y - r.x)) {
    let sided = sf_oneSided(pos, vD, gq, ex, ey, in.clipPos.xy);
    gq = sided.xy;
    dw = near.y / max(length(gq), 1e-30);
    if (abs(sided.z) < 3.0e38 && abs(sided.w) < 3.0e38) {
      let touch = sf_touch(pos, near.x, vD - near.x, qd, sided.zw - near.x, ex, ey, in.clipPos.xy);
      if (touch >= 0.0) { dw = touch; }
    }
  } else {
    dw = near.y / max(length(gq), 1e-30);
  }
  if (F.levelCount > 0.5) {
    let edge = haloEdge + 0.5 * dpr;
    let crossed = sf_crossedNear(pos, vD, near.x, ex, ey, edge, in.clipPos.xy);
    // Far from the level in value but near by the gradient: a pole, where
    // |v| / |∇v| is the distance to it, or a steep crossing. The search says.
    let doubtful = dw < edge && near.y > SF_LEVEL_BAND * (r.y - r.x);
    if (dw > 0.0 && abs(v) < 3.0e38 && (crossed || doubtful)) {
      let steep = sf_steep(pos, near.x, vD - near.x, ex, ey, 2.0 * edge);
      dw = select(min(dw, steep), steep, doubtful);
    }
  }
  core = max(core, sf_cover(halfWidth, dw, dpr));
  halo = max(halo, sf_cover(haloEdge, dw, dpr));
`;

/** No lines (ticket 2271): what the paint below reads of them. */
const NO_LINES_WGSL = /* wgsl */ `
  // Built without lines (a contour opacity of the constant 0): none.
${CONTOUR_BINDINGS.replaceAll('(p, v', '(pos, v')}
  // The levels' binding stays in the layout, which every pipeline's
  // bind group shares (ticket 2372).
  _ = arrayLength(&sfLevels);
  let core = 0.0;
  let halo = 0.0;
`;

/**
 * The shading's band term \`shade\` (D58 P9, ticket 2273), d in
 * [-strength · SF_SHADING_UNIT, +…], the complex field's scale: one band
 * between neighboring regular lines, their octaves' with \`adaptive\`
 * (\`al_lines\`' bands) and one a step without, faded where those lines
 * crowd; none with step 0 or strength 0. After \`LATTICE_WGSL\`.
 */
const SHADING_WGSL = /* wgsl */ `
  var band = 0.0;
  if (F.shadingStrength > 0.0 && hasStep && F.fill > 0.5) {
    if (adaptive) {
      let n = clamp(i32(F.octaveCount), 1, SF_MAX_OCTAVES);
      let lat = al_lines((vD - F.contourOffset) / step, 0.0, g, F.gridRes, F.gridSteps, SF_MAX_OCTAVES, n,
        vec2f(0.0, 1.0), vec2f(0.0, 1.0), F.shadingExponent, vec2f(0.0));
      band = (2.0 * lat.y - 1.0) * resolved;
    } else {
      // al_octaves' band at one octave: towards the line, the profile
      // eases to the middle over 2/3 CSS px, which smooths its jump.
      band = 2.0 * (al_contrast(fract(-s), F.shadingExponent) - 0.5) * min(1.0, d / dpr * 1.5) * crowd;
    }
  }
  let shade = F.shadingStrength * SF_SHADING_UNIT * band;
`;

/**
 * The draw pass. `lines`: with the contour lines (ticket 2271); without,
 * none of their code. `shading` likewise, for the shading (ticket 2273).
 */
export function renderShader(
  module: string,
  count?: number,
  levelsRange = LEVELS_RANGE_DEFAULT,
  lines = true,
  shading = true
): string {
  // With several values (ticket 1316) the buffer is an array; the
  // value's own range is then the last entry.
  const decl = count !== undefined ? `array<vec4f, ${count}>` : 'vec4f';
  const fitted = count !== undefined ? `rangeIn[${count - 1}]` : 'rangeIn';
  const lattice = lines || shading;
  const distance =
    (lattice ? LATTICE_WGSL : '') +
    (lines ? LINES_WGSL : NO_LINES_WGSL) +
    (shading ? SHADING_WGSL : '');
  return /* wgsl */ `${COMMON}
@group(0) @binding(1) var<storage, read> rangeIn: ${decl};
// The listed levels, sorted (ticket 2372): \`levelCount\` of them.
@group(0) @binding(2) var<storage, read> sfLevels: array<f32>;

${module}
${
  lattice
    ? `// The adaptive lines (ticket 0508), shared with the complex field: the
// one implementation adaptive real levels (ticket 0509) and the shading's
// bands (ticket 2273) call.
${ADAPTIVE_LINES_WGSL}
// The octaves' loop bound (ticket 2272): the count is a uniform.
const SF_MAX_OCTAVES: i32 = ${SF_MAX_OCTAVES};
// The value's gradient per device pixel and its noise (ticket 2587), from
// samples 2 and 4 pixels to each side; (-1, 0) where one is not a number.
fn sf_measure(pos: vec2f, v: f32, ex: vec2f, ey: vec2f) -> vec2f {
  let a = sf_around(pos, v, 2.0 * ex);
  let b = sf_around(pos, v, 2.0 * ey);
  let all = max(abs(a), abs(b));
  if (!(max(max(all.x, all.y), max(all.z, all.w)) < 1.0e38)) { return vec2f(-1.0, 0.0); }
  let slope = vec2f(al_slope(a.x, a.y, a.z, a.w), al_slope(b.x, b.y, b.z, b.w));
  let noise = max(al_noise(a.x, a.y, a.z, a.w), al_noise(b.x, b.y, b.z, b.w));
  return vec2f(0.5 * length(slope), max(noise, 3e-8 * abs(v)));
}
fn sf_around(pos: vec2f, v: f32, e: vec2f) -> vec4f {
  return vec4f(versiera_field(pos - 2.0 * e), versiera_field(pos - e), versiera_field(pos + e), versiera_field(pos + 2.0 * e)) - v;
}`
    : ''
}
${
  shading
    ? `// The shading (D58 P9, ticket 2273): the complex field's step and scale.
${OKLAB_WGSL}
${shadeWgsl('sf')}
const SF_SHADING_UNIT: f32 = ${SHADING_UNIT};`
    : ''
}
${
  lines
    ? `${ADAPTIVE_TICK_WGSL}
// A line's coverage is its octaves' share of the sum (a full octave's
// lines about 1 / 3, a coarser octave's, which every finer one shares,
// more); this boost brings a full octave near the fixed levels' ink.
const SF_ADAPTIVE_BOOST: f32 = ${SF_ADAPTIVE_BOOST};
${LISTED_LEVELS_WGSL}
${STEEP_LEVELS_WGSL}
// Adaptive lines' coverage (ticket 0509), (core, halo), 0..1: the
// lines of v, whose gradient is g per CSS px, at a half width and its
// feather in CSS px, and the halo's width past the line (ticket 2271). A
// flat value (g = 0) has none.
fn sf_adaptiveLines(v: f32, g: f32, halfWidth: f32, feather: f32, haloWidth: f32) -> vec2f {
  // One call gives both (ticket 0605's halo edge): .x the line, .z the halo.
  let n = clamp(i32(F.octaveCount), 1, SF_MAX_OCTAVES);
  let lines = al_lines(v, 0.0, g, F.gridRes, F.gridSteps, SF_MAX_OCTAVES, n,
    vec2f(max(0.0, halfWidth - feather), halfWidth + feather),
    vec2f(halfWidth + haloWidth - feather, halfWidth + haloWidth + feather), 1.0, vec2f(0.0));
  return min(vec2f(1.0), (1.0 - lines.xz) * SF_ADAPTIVE_BOOST);
}`
    : ''
}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) ndc: vec2f,
};

// Vertices 0-2: a fullscreen triangle for the field. 3-8: the legend's
// panel, as two triangles, drawn by the legend's pipeline.
@vertex
fn vertexMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var out: VSOut;
  if (vid < 3u) {
    var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
    out.clipPos = vec4f(p[vid], 0.0, 1.0);
    out.ndc = p[vid];
    return out;
  }
  var corner = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
  );
  let css = mix(F.legendPanel.xy, F.legendPanel.zw, corner[vid - 3u]);
  let clip = vec2f(css.x / F.screen.x * 2.0 - 1.0, 1.0 - css.y / F.screen.y * 2.0);
  out.clipPos = vec4f(clip, 0.0, 1.0);
  out.ndc = clip;
  return out;
}

// The contour's opacity when nothing sets one (D58 P9): a legend tick
// at it is 0.45 of the way to the contour's color.
const SF_CONTOUR_OPACITY: f32 = ${SF_CONTOUR_OPACITY};

// The range of the field's value in view (ticket 2070): the fit, a flat
// one widened by ½ each way. The levels of a field of one color.
fn sf_valueRange() -> vec2f {
  let e = ${fitted}.xy;
  return select(e, e + vec2f(-0.5, 0.5), e.x == e.y);
}

// The range the contour levels and the legend follow (ticket 1316): the
// value's, or with a color expression the range its layer gives.
fn versiera_levels_range() -> vec2f {
  ${levelsRange}
}

// The fill's color and its alpha (ticket 1316): one color, the color
// expression, or none (alpha 0). Where the expression is undefined its
// alpha is below 0, and the pixel is not drawn (D40 C7, ticket 2070).
fn sf_fillColor(p: vec2f, v: f32) -> vec4f {
  if (F.fill < 0.5) { return vec4f(0.0); }
  if (F.fill < 1.5) { return vec4f(F.fillColor.rgb, clamp(F.fillColor.a, 0.0, 1.0)); }
  return versiera_fill_color(p, v);
}

// The contour's color at p (ticket 2271): its expression where it is
// defined, else the color the cascade gives.
fn sf_contourColor(p: vec2f, v: f32) -> vec4f {
  let c = versiera_contour_color(p, v);
  return clamp(select(F.contourColor, c, c.a >= 0.0), vec4f(0.0), vec4f(1.0));
}
// The legend: a color bar from the range's low end (bottom) to its high
// end (top), with a tick at each contour level, over a backing panel.
// Positions are CSS pixels; no derivatives, so it may branch freely.
fn sf_legend(fragPos: vec2f) -> vec4f {
  let p = fragPos / F.screen.z;
  let bar = F.legendBar;
  // 1 CSS px border around the bar.
  let outer = p.x >= bar.x - 1.0 && p.x < bar.z + 1.0 && p.y >= bar.y - 1.0 && p.y < bar.w + 1.0;
  let inner = p.x >= bar.x && p.x < bar.z && p.y >= bar.y && p.y < bar.w;
  if (inner) {
    let h = bar.w - bar.y;
    let t = (bar.w - p.y) / h;
    // The bar's color at the value its height stands for (ticket 1316):
    // a color expression is drawn by its own function, so a reversed
    // scale or a slider in it shows on the bar.
    // With no fill expression the bar is the contour's color (its levels
    // follow that color's range, see \`versiera_levels_range\`).
    let r = versiera_levels_range();
    let barFill = F.fill > 1.5;
    let fc = select(sf_contourColor(vec2f(0.0), mix(r.x, r.y, t)), sf_fillColor(vec2f(0.0), mix(r.x, r.y, t)), barFill);
    // Where the color is undefined the bar shows the panel, as the field
    // shows what lies under it (ticket 2070).
    let c = select(F.legendPanelColor.rgb, fc.rgb, fc.a >= 0.0);
    ${
      lines
        ? `// A tick in the contour's color (ticket 2271), as strong as its
    // opacity: 0.45 at the default.
    let level = mix(r.x, r.y, t);
    let cc = sf_contourColor(vec2f(0.0), level);
    let co = clamp(versiera_contour_opacity(vec2f(0.0), level, F.contourOpacity), 0.0, 1.0);
    let strength = 0.45 * min(1.0 / SF_CONTOUR_OPACITY, co * cc.a / SF_CONTOUR_OPACITY);
    // Ticks at the lines drawn (ticket 2272), 1 px: the regular lines'
    // step while they stay 3 px apart, with adaptive lines the finest
    // octave 3 px apart (ticket 0509); and each listed level.
    let span = r.y - r.x;
    let hasStep = F.contourStep > 0.0;
    let step = select(1.0, F.contourStep, hasStep);
    let adaptive = F.adaptive > 0.5;
    let tickStep = select(step, step * sf_adaptiveTick(span / step, h, F.gridSteps), adaptive);
    let spacing = h * tickStep / span;
    let base = floor((r.x - F.contourOffset) / tickStep) * tickStep;
    let s = ((level - F.contourOffset) - base) / tickStep;
    let dist = abs(fract(s + 0.5) - 0.5) * spacing;
    let regular = select(0.0, 1.0 - smoothstep(0.25, 0.75, dist), hasStep && spacing >= 3.0);
    let listed = 1.0 - smoothstep(0.25, 0.75, sf_nearestLevel(level).y * h / span);
    let tick = max(regular, listed);
    // On a bar of the contour's own colors a tick is the panel's color.
    let ink = select(F.legendPanelColor.rgb, cc.rgb, barFill);
    return vec4f(mix(c, ink, strength * tick), 1.0);`
        : `// No lines, no ticks (ticket 2271).
    return vec4f(c, 1.0);`
    }
  }
  if (outer) { return F.legendBorderColor; }
  return F.legendPanelColor;
}

// True in the legend's pipeline (ticket 2443), so each pipeline runs
// only its own code: the field's has none of the legend's, which every
// fragment of the field ran (masked off, on SwiftShader) while it was a
// branch on a vertex output. The branch is uniform, so the field's
// derivatives stay in uniform control flow, and both pipelines read the
// same bindings.
override SF_LEGEND: bool = false;

@fragment
fn fragmentMain(in: VSOut) -> @location(0) vec4f {
  // The range buffer stays in the layout when nothing else reads it (a
  // color whose range is written, ticket 1316).
  _ = ${fitted};
  if (SF_LEGEND) { return sf_legend(in.clipPos.xy); }
  return sf_field(in);
}

fn sf_field(in: VSOut) -> vec4f {
  let hom = F.viewInverse * vec4f(in.ndc, 0.0, 1.0);
  let pos = hom.xy / hom.w;
  let v = versiera_field(pos);
  let r = versiera_levels_range();
${distance}
  if (!(abs(v) < 3.0e38)) { return vec4f(0.0); }
  // The fill (ticket 1316). Where it is undefined the pixel is not drawn,
  // as where the value is not real: neither the fill nor the level lines
  // (D40 C7, ticket 2070). No fill (D58 P9) has alpha 0.
  let fc = sf_fillColor(pos, v);
  if (!(fc.a >= 0.0)) { return vec4f(0.0); }
  // Ticket 0400: an undefined opacity (NaN) draws nothing.
  let po = versiera_opacity(pos, v);
  let o = F.opacity * po;
  let opacity = select(0.0, clamp(o, 0.0, 1.0), o >= 0.0);
  // D58 P9, in straight alpha (the pipeline's blend) through
  // premultiplied sums: the fill, shaded; the contour's halo and then its line
  // over it, at the contour's opacity; the whole pixel times the field's
  // opacity.
  ${
    shading
      ? `// The fill shaded (ticket 2273); with no shade, untouched, since the
  // Oklab round trip is not bit-exact.
  var rgb = select(sf_shade(fc.rgb, shade), fc.rgb, shade == 0.0) * fc.a;`
      : 'var rgb = fc.rgb * fc.a;'
  }
  var a = fc.a;
  ${
    lines
      ? `let co = clamp(versiera_contour_opacity(pos, v, F.contourOpacity), 0.0, 1.0);
  let ha = F.haloColor.a * co * select(0.0, halo, F.haloWidth > 0.0);
  rgb = F.haloColor.rgb * ha + rgb * (1.0 - ha);
  a = ha + a * (1.0 - ha);
  let cc = sf_contourColor(pos, v);
  let la = cc.a * co * select(0.0, core, halfWidth > 0.0);
  rgb = cc.rgb * la + rgb * (1.0 - la);
  a = la + a * (1.0 - la);`
      : ''
  }
  if (a <= 0.0) { return vec4f(0.0); }
  return vec4f(rgb / a, a * opacity);
}
`;
}

/** Adaptive lines' ink's boost (ticket 0509). */
const SF_ADAPTIVE_BOOST = '1.5';
/** Adaptive lines' defaults (D58 P9): steps per octave, spacing in CSS px, octaves blended. */
export const SF_OCTAVE_STEPS_DEFAULT = 10;
export const SF_SPACING_DEFAULT = 2;
export const SF_OCTAVE_COUNT_DEFAULT = 4;

export class ScalarFieldRenderer {
  private readonly device: GPUDevice;
  private dpr: number;
  private readonly render: CheckedPipeline;
  /** The same module with `SF_LEGEND` true: the legend's quad (ticket 2443); see `prepareLegend`. */
  private legendPipeline: Asked<GPURenderPipeline> | null = null;
  private readonly createLegend: () => Asked<GPURenderPipeline>;
  /** Its bind groups, built at the first legend drawn after a rebind. */
  private legendGroups: GPUBindGroup[] | null = null;
  private readonly compute: CheckedPipeline<GPUComputePipeline> | null = null;
  /** Settles once the device has compiled both modules; nothing is drawn before. */
  readonly status: Promise<CompileStatus>;
  private readonly uniformBuffer: GPUBuffer;
  /** The range pass and its buffer, held while the view moves (tickets 0433, 0606). */
  private readonly range: RangeFit;
  private renderGroup: Late<GPUBindGroup>;
  /**
   * The listed levels, sorted (ticket 2372), and how many values the
   * buffer holds: a longer list grows it, which rebuilds the bind groups
   * that read it and no pipeline.
   */
  private levelsBuffer: GPUBuffer;
  private levelsCapacity = SF_LEVELS_MIN_CAPACITY;
  private levelsData = new Float32Array(SF_LEVELS_MIN_CAPACITY);
  private readonly computeGroup: Late<GPUBindGroup> | null = null;
  /** Whether a range pass runs, and with several values (ticket 1316). */
  private readonly pass: 'value' | 'none' | 'fits';
  private readonly uniformData = new Float32Array(FIELD_UNIFORMS.floats);
  private readonly userBuffer: GPUBuffer | null = null;
  private readonly userData: Float32Array | null = null;
  private userRenderGroup: Late<GPUBindGroup> | null = null;
  private userComputeGroup: Late<GPUBindGroup> | null = null;
  private legendShown = false;
  /** The render module's source: the pick variant's is it with a pick entry (ticket 2312). */
  private readonly renderSource: string;
  /** The bind groups' entries, for the pick pipeline's own groups. */
  private renderEntries: GPUBindGroupEntry[];
  private userEntries: GPUBindGroupEntry[] | null = null;
  /** The pick variant, built at the first pick drawn, and its bind groups. */
  private pickPipeline: GPURenderPipeline | null = null;
  private pickGroups: GPUBindGroup[] | null = null;
  private pick: PickBinding | null = null;

  constructor(options: ScalarFieldRendererOptions) {
    const device = (this.device = options.device);
    this.dpr = window.devicePixelRatio || 1;
    const rangePass = options.rangePass ?? 'value';
    const fits = typeof rangePass === 'object' ? rangePass : null;
    this.pass = fits ? 'fits' : rangePass === 'none' ? 'none' : 'value';
    const count = fits ? Math.min(Math.max(Math.round(fits.count), 1), MAX_RANGE_FITS) : undefined;

    this.renderSource = renderShader(
      options.wgslModule,
      count,
      options.levelsRange,
      options.lines ?? true,
      options.shading ?? true
    );
    // Messages count lines in the field's own module (ticket 2820).
    const region = (code: string): [number, number] => {
      const at = code.indexOf(options.wgslModule);
      return [at, at + options.wgslModule.length];
    };
    // The field's pipeline and the legend's (ticket 2443): one module, its
    // override `SF_LEGEND` false or true. The legend's is built for a field
    // that may show one (`prepareLegend`).
    const pipeline = (module: GPUShaderModule, legend: boolean) =>
      askRender(
        device,
        {
          label: legend ? 'scalar-field-legend-pipeline' : 'scalar-field-pipeline',
          layout: 'auto',
          vertex: { module, entryPoint: 'vertexMain' },
          fragment: {
            module,
            entryPoint: 'fragmentMain',
            ...(legend ? { constants: { SF_LEGEND: 1 } } : {}),
            targets: [
              {
                format: options.format,
                blend: {
                  color: {
                    srcFactor: 'src-alpha',
                    dstFactor: 'one-minus-src-alpha',
                    operation: 'add',
                  },
                  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                },
              },
            ],
          },
          primitive: { topology: 'triangle-list' },
        },
        true
      );
    const render = (this.render = compileChecked(device, {
      label: 'scalar-field',
      code: this.renderSource,
      region: region(this.renderSource),
      createPipeline: module => pipeline(module, false),
    }));
    this.createLegend = () => pipeline(render.module, true);
    if (this.pass !== 'none') {
      const code = computeShader(options.wgslModule, count);
      this.compute = compileChecked(device, {
        label: 'scalar-field-range',
        code,
        region: region(code),
        createPipeline: module =>
          askCompute(
            device,
            {
              label: 'scalar-field-range-pipeline',
              layout: 'auto',
              compute: { module, entryPoint: 'rangeMain' },
            },
            true
          ),
      });
    }
    this.status = allCompiled([render.status, ...(this.compute ? [this.compute.status] : [])]);

    this.uniformBuffer = device.createBuffer({
      label: 'scalar-field-uniforms',
      size: FIELD_UNIFORMS.floats * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.range = new RangeFit({
      device,
      label: 'scalar-field',
      onRefit: options.onRefit,
      settleMs: options.settleMs,
      count,
      copies: () =>
        fits && this.userBuffer ? { target: this.userBuffer, pairs: fits.copies } : undefined,
      encode: pass => {
        // Not before the device accepts the module: the `setViewport` of
        // the first frame after that fits, and is drawn in that frame.
        const pipeline = this.compute?.ready;
        if (!pipeline || !this.computeGroup) return false;
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this.computeGroup.value);
        if (this.userComputeGroup) pass.setBindGroup(1, this.userComputeGroup.value);
        return true;
      },
    });
    const u = this.uniformData;
    writeIdentity(u, AT.viewInverse);
    u[AT.dataHi] = u[AT.dataHi + 1] = 1;
    u[AT.contourStep] = 1;
    u[AT.adaptive] = 1;
    u[AT.octaveCount] = SF_OCTAVE_COUNT_DEFAULT;
    u[AT.contourOpacity] = SF_CONTOUR_OPACITY;
    u[AT.lineWidth] = 1;
    u[AT.contourColor + 3] = 1;
    u.set([1, 1, 1, 1], AT.haloColor);
    u[AT.screen] = u[AT.screen + 1] = 1;
    u[AT.screen + 2] = this.dpr;
    u[AT.opacity] = 1;
    u[AT.gridSteps] = SF_OCTAVE_STEPS_DEFAULT;
    u[AT.gridRes] = SF_SPACING_DEFAULT * SF_OCTAVE_STEPS_DEFAULT;
    u[AT.fillColor + 3] = 1;

    const entries = [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: { buffer: this.range.buffer } },
    ];
    this.levelsBuffer = this.createLevelsBuffer();
    this.renderEntries = this.levelsEntries();
    this.renderGroup = this.groupOf(this.render, 0, this.renderEntries);
    // The range pass reads no levels: its group is the first two.
    if (this.compute) {
      this.computeGroup = this.groupOf(this.compute, 0, entries);
    }

    if (options.userUniformBytes > 0) {
      this.userBuffer = device.createBuffer({
        label: 'scalar-field-user-uniforms',
        size: options.userUniformBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.userData = new Float32Array(options.userUniformBytes / 4);
      this.setUserTextures(options.userTextures ?? []);
    }
    this.flush();
  }

  /** The listed levels' buffer at the current capacity (ticket 2372). */
  private createLevelsBuffer(): GPUBuffer {
    return this.device.createBuffer({
      label: 'scalar-field-contour-levels',
      size: this.levelsCapacity * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  /** The draw's group 0: the uniforms, the range and the levels. */
  private levelsEntries(): GPUBindGroupEntry[] {
    return [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: { buffer: this.range.buffer } },
      { binding: 2, resource: { buffer: this.levelsBuffer } },
    ];
  }

  /**
   * Write the listed levels (ticket 2372): sorted, the values that are
   * not finite left out. A list longer than the buffer regrows it to the
   * next power of two and rebuilds the draw's bind groups; else a buffer
   * write. Returns how many are drawn.
   */
  private writeLevels(levels: readonly number[]): number {
    const sorted = levels.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
    if (sorted.length > this.levelsCapacity) {
      let capacity = this.levelsCapacity;
      while (capacity < sorted.length) capacity *= 2;
      this.levelsCapacity = capacity;
      this.levelsData = new Float32Array(capacity);
      this.levelsBuffer.destroy();
      this.levelsBuffer = this.createLevelsBuffer();
      this.renderEntries = this.levelsEntries();
      this.renderGroup = this.groupOf(this.render, 0, this.renderEntries);
      this.pickGroups = null;
      this.legendGroups = null;
    }
    const data = this.levelsData;
    data.fill(0);
    data.set(sorted);
    this.device.queue.writeBuffer(this.levelsBuffer, 0, data, 0, Math.max(sorted.length, 1));
    return sorted.length;
  }

  /** Bind group `index` of a pipeline over these entries, made when it is first used: once it is ready. */
  private groupOf(
    from: CheckedPipeline<GPURenderPipeline | GPUComputePipeline>,
    index: number,
    entries: GPUBindGroupEntry[]
  ): Late<GPUBindGroup> {
    return new Late(() =>
      this.device.createBindGroup({ layout: from.ready!.getBindGroupLayout(index), entries })
    );
  }

  /**
   * Build the legend's pipeline now, for a field whose display asks for a
   * legend: whether it fits, and so is drawn, may change with a slider or
   * the plot's size, which build nothing.
   */
  prepareLegend(): void {
    this.legendPipeline ??= this.createLegend();
  }

  /** Bind the user struct and these lookup textures (ticket 0059): a bind group, no pipeline. */
  setUserTextures(textures: readonly GPUBindGroupEntry[]): void {
    if (!this.userBuffer) return;
    const entries = [{ binding: 0, resource: { buffer: this.userBuffer } }, ...textures];
    this.userEntries = entries;
    this.pickGroups = null;
    this.legendGroups = null;
    this.userRenderGroup = this.groupOf(this.render, 1, entries);
    if (this.compute) {
      this.userComputeGroup = this.groupOf(this.compute, 1, entries);
    }
  }

  /**
   * Write the user-uniform struct (the evaluator's packed slots) and,
   * with `refit` (the default: a slider moved, so the field changed),
   * refit the range at once. A write that only follows the view (lookup
   * tables re-baked for it) passes `false`: the view's own refit is held
   * until it settles (ticket 0433).
   */
  setUserUniforms(values: ArrayLike<number>, refit = true): void {
    if (!this.userBuffer || !this.userData) return;
    const n = Math.min(values.length, this.userData.length);
    for (let k = 0; k < n; k++) this.userData[k] = values[k];
    this.device.queue.writeBuffer(this.userBuffer, 0, this.userData);
    if (this.pass === 'none') return;
    if (refit) this.range.refit();
    else if (this.pass === 'fits' && this.range.hasFit) {
      // The upload put the evaluator's numbers back in the fit slots:
      // the last fit's go over them again (ticket 1314).
      this.range.recopy();
    } else this.range.fitIfNone();
  }

  /** Whether a view change is waiting to refit the range (ticket 0433). */
  get refitPending(): boolean {
    return this.pass !== 'none' && this.range.pending;
  }

  /**
   * Whether the range will change without a new input (ticket 0525): a
   * refit waiting for the view to settle, or a readback in flight whose
   * listener has not heard it yet.
   */
  get busy(): boolean {
    return this.pass !== 'none' && this.range.busy;
  }

  /** Whether this renderer has a range pass (ticket 1316: none for a written bar range). */
  get hasRangePass(): boolean {
    return this.pass !== 'none';
  }

  /** Make a held refit due now instead of when the view settles; the next `setViewport` runs it. Tests use it. */
  settleNow(): void {
    this.range.settleNow();
  }

  /** Device pixels per CSS pixel, for the next `setViewport`. */
  setPixelRatio(dpr: number): void {
    if (!(dpr > 0)) return;
    this.dpr = dpr;
    this.uniformData[AT.screen + 2] = dpr;
  }

  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    const u = this.uniformData;
    u.set(clipToDataInverse(viewport, rect, cssWidth, cssHeight), AT.viewInverse);
    u[AT.dataLo] = viewport.xRange[0];
    u[AT.dataLo + 1] = viewport.yRange[0];
    u[AT.dataHi] = viewport.xRange[1];
    u[AT.dataHi + 1] = viewport.yRange[1];
    u[AT.screen] = cssWidth;
    u[AT.screen + 1] = cssHeight;
    this.flush();
    if (this.pass === 'none') return;
    // Plot calls this every frame: only a moved data rectangle refits,
    // and that refit waits for the view to settle (ticket 0433).
    this.range.view([
      viewport.xRange[0],
      viewport.yRange[0],
      viewport.xRange[1],
      viewport.yRange[1],
    ]);
  }

  /** Place the legend, or hide it with `null`. A uniform write; no pipeline. */
  setLegend(legend: ScalarFieldLegend | null): void {
    this.legendShown = legend !== null;
    if (!legend) return;
    const u = this.uniformData;
    u.set(legend.panel, AT.legendPanel);
    u.set(legend.bar, AT.legendBar);
    u.set(legend.panelColor, AT.legendPanelColor);
    u.set(legend.borderColor, AT.legendBorderColor);
    this.flush();
  }

  /**
   * Hear the fitted range (`[lo, hi]`, as the pass wrote it) after every
   * range pass, asynchronously. `null`
   * stops the readback. With several values (ticket 1316), `entry` says
   * which: fit `j`'s numbers (`versiera_fit_finish`'s), or the last, the
   * field's own range.
   */
  setRangeListener(listener: RangeListener | null, entry = 0): void {
    if (this.pass === 'none') return;
    this.range.setListener(listener, entry);
  }

  /** Each value's fitted range now, read back once (`RangeFit.readOnce`). */
  async readRanges(): Promise<[number, number][] | null> {
    return this.pass === 'none' ? null : this.range.readOnce();
  }

  /**
   * A bar color's written range ends (ticket 1316): `normalize`'s `lo`
   * and `hi`, or `centered`'s center and 0. A uniform write.
   */
  setBarEnds(a: number, b: number): void {
    const u = this.uniformData;
    const x = Number.isFinite(a) ? a : 0;
    const y = Number.isFinite(b) ? b : 0;
    if (u[AT.barEnds] === Math.fround(x) && u[AT.barEnds + 1] === Math.fround(y)) return;
    u[AT.barEnds] = x;
    u[AT.barEnds + 1] = y;
    this.flush();
  }

  setStyle(style: ScalarFieldStyle): void {
    const u = this.uniformData;
    const ch = (v: number | undefined, d: number) =>
      v !== undefined && Number.isFinite(v) ? v : d;
    // Where the lines fall (D58 P9, ticket 2272).
    u[AT.adaptive] = style.adaptive ? 1 : 0;
    u[AT.contourStep] = Math.max(0, ch(style.step, 1));
    u[AT.contourOffset] = ch(style.offset, 0);
    u[AT.levelCount] = this.writeLevels(style.levels ?? []);
    const steps = Math.max(2, Math.floor(ch(style.octaveSteps, SF_OCTAVE_STEPS_DEFAULT)));
    u[AT.gridSteps] = steps;
    u[AT.gridRes] = Math.max(1, ch(style.spacing, SF_SPACING_DEFAULT)) * steps;
    u[AT.octaveCount] = Math.min(
      SF_MAX_OCTAVES,
      Math.max(1, Math.round(ch(style.octaveCount, SF_OCTAVE_COUNT_DEFAULT)))
    );
    const rgba = (c: readonly number[] | undefined, d: readonly number[], at: number) =>
      u.set(
        [0, 1, 2, 3].map(i => ch(c?.[i], d[i])),
        at
      );
    u[AT.lineWidth] = Math.max(0, ch(style.lineWidth, 1));
    u[AT.opacity] = style.opacity ?? 1;
    // The shading (ticket 2273): uniforms, so a slider builds nothing.
    u[AT.shadingStrength] = Math.max(0, ch(style.shadingStrength, 0));
    u[AT.shadingExponent] = Math.max(SHADING_EXPONENT_MIN, ch(style.shadingExponent, 4));
    u[AT.fill] = FILL_CODE[style.fill ?? 'flat'];
    rgba(style.fillColor, [0, 0, 0, 1], AT.fillColor);
    // The contour's paint (ticket 2271).
    u[AT.contourOpacity] = ch(style.contourOpacity, SF_CONTOUR_OPACITY);
    u[AT.haloWidth] = Math.max(0, ch(style.haloWidth, 0));
    rgba(style.contourColor, [0, 0, 0, 1], AT.contourColor);
    rgba(style.haloColor, [1, 1, 1, 1], AT.haloColor);
    this.flush();
  }

  private flush(): void {
    this.device.queue.writeBuffer(this.uniformBuffer, 0, this.uniformData);
  }

  draw(pass: GPURenderPassEncoder): void {
    const pipeline = this.render.ready;
    if (!pipeline) return;
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.renderGroup.value);
    if (this.userRenderGroup) pass.setBindGroup(1, this.userRenderGroup.value);
    pass.draw(3, 1, 0, 0);
    if (!this.legendShown) return;
    // The legend's quad, vertices 3-8, over the field (ticket 2443).
    this.prepareLegend();
    const legend = this.legendPipeline!.value;
    this.legendGroups ??= [
      this.device.createBindGroup({
        layout: legend.getBindGroupLayout(0),
        entries: this.renderEntries,
      }),
      ...(this.userEntries
        ? [
            this.device.createBindGroup({
              layout: legend.getBindGroupLayout(1),
              entries: this.userEntries,
            }),
          ]
        : []),
    ];
    pass.setPipeline(legend);
    this.legendGroups.forEach((g, i) => pass.setBindGroup(i, g));
    pass.draw(6, 1, 3, 0);
  }

  /**
   * Draw the field into the pick target (D59 P1, ticket 2312), as
   * `entry`: the pixels the field colors, not its legend. Built at the
   * first call.
   */
  drawPick(pass: GPURenderPassEncoder, entry: number): void {
    if (!this.render.ready) return;
    const device = this.device;
    if (!this.pickPipeline) {
      const module = device.createShaderModule({
        label: 'scalar-field-pick',
        code: pickEntry(
          this.renderSource + pickWgsl(2),
          'fragmentMain',
          'pickIn',
          '0u',
          `${PICK_CLASS.fill}u`
        ),
      });
      this.pickPipeline = device.createRenderPipeline({
        label: 'scalar-field-pick-pipeline',
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [PICK_TARGET] },
        primitive: { topology: 'triangle-list' },
      });
    }
    const pipeline = this.pickPipeline;
    this.pickGroups ??= [
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: this.renderEntries,
      }),
      ...(this.userEntries
        ? [
            device.createBindGroup({
              layout: pipeline.getBindGroupLayout(1),
              entries: this.userEntries,
            }),
          ]
        : // An empty group 1: group 2 follows it.
          [device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [] })]),
    ];
    this.pick ??= new PickBinding(device);
    pass.setPipeline(pipeline);
    this.pickGroups.forEach((g, i) => pass.setBindGroup(i, g));
    pass.setBindGroup(2, this.pick.bindGroup(pipeline.getBindGroupLayout(2), entry));
    pass.draw(3, 1, 0, 0);
  }

  destroy(): void {
    this.range.destroy();
    this.uniformBuffer.destroy();
    this.levelsBuffer.destroy();
    this.userBuffer?.destroy();
    this.pick?.destroy();
  }
}
