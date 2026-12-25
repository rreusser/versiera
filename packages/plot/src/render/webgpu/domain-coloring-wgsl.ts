/**
 * The WGSL of a complex field (`domain-coloring.ts`), in the parts the
 * module is put together from, and the layout of its uniforms. A part
 * that takes no argument is a constant.
 */

import { ADAPTIVE_LINES_WGSL } from './adaptive-lines.js';
import { OKLAB_WGSL, SHADING_UNIT, shadeWgsl } from './oklab.js';
import { rangeFitWgsl } from './range-fit.js';
import { uniformLayout } from './uniform-layout.js';

/**
 * One family of contours as the coordinates pick it (D58 P8, ticket
 * 2274): its color and its halo's (straight RGBA), its widths in CSS px.
 */
export const DC_CONTOUR = uniformLayout('DCContour', {
  color: 'vec4f',
  haloColor: 'vec4f',
  width: 'f32',
  opacity: 'f32',
  haloWidth: 'f32',
  /** (spacing / DENSITY_SPACING) * (steps / DENSITY_STEPS), 1 for the classic density. */
  spacingScale: 'f32',
});

/** The renderer's uniform block, `u` in the shader. */
export const DC_UNIFORMS = uniformLayout('DCUniforms', {
  /** Clip space [-1, 1]² → data space (Re, Im). */
  viewInverse: 'mat4x4f',
  /** The visible data rectangle; the local fade's radius scales with it. */
  dataLo: 'vec2f',
  dataHi: 'vec2f',
  /**
   * The data rectangle the log2|f| texture covers: the view plus the
   * local fade's radius on every side (ticket 0504).
   */
  logLo: 'vec2f',
  logHi: 'vec2f',
  /**
   * The fades' strengths (D58 P8, ticket 2275), x towards a zero's black
   * and y towards a pole's white, each s as s / (1 - s) (the scale of
   * ticket 0500's sharpness): the fade is half way at 1/k of its band. 0:
   * none on that side; large: a hard edge.
   */
  fadeK: 'vec2f',
  /**
   * The local fade's radius, as twice a share of the view's diagonal
   * (tickets 0503, 0504). 0: no local fade.
   */
  fadeExtent: 'f32',
  /** Device pixels per CSS pixel. */
  pixelRatio: 'f32',
  /**
   * `complex-field-shading-strength` and `-shading-exponent` (D58 P8,
   * ticket 2273): 0 no shading, 1 twice the default; the bands' profile.
   */
  shadingStrength: 'f32',
  shadingExponent: 'f32',
  /** The cell's opacity (ticket 0400), times `versiera_opacity` per pixel. */
  opacity: 'f32',
  /**
   * The coordinates (ticket 0542) of the shading bands and the contour
   * families: 0 polar (mag and phase), 1 Cartesian (re and im).
   */
  gridMode: 'f32',
  /**
   * The fill: 1 none (only the contour lines, on a transparent
   * background), 4 one color (`fillColor`) and 5 the cell's color
   * expression, `versiera_fill_color` (ticket 1317), whose undefined pixels
   * are not drawn (D40 C7, ticket 2071).
   */
  fill: 'f32',
  /**
   * `complex-field-octave-steps`, floored, at least 2, and
   * `-octave-count`, 1 to `DC_MAX_OCTAVES` (D58 P8, ticket 2274).
   */
  octaveSteps: 'f32',
  octaveCount: 'f32',
  /** A flat fill (ticket 1317): the color, sRGB, and its alpha. */
  fillColor: 'vec4f',
  /** The two families the coordinates pick (ticket 2274): mag or re, and phase or im. */
  contours: { array: DC_CONTOUR, count: 2 },
});

/**
 * The contour families (D58 P8, ticket 2274), in the order of
 * `complex-field-coordinates`' pairs: the first two polar, the last two
 * Cartesian. Each has its adapters in the module.
 */
export const CONTOUR_FAMILIES = ['mag', 'phase', 're', 'im'] as const;
export type ContourFamily = (typeof CONTOUR_FAMILIES)[number];

/**
 * What the shader's density constants (`dc_res`) draw: the finest lines
 * this far apart, CSS px, at this many steps; the argument's are sparser.
 * Measured, not a choice: a spacing is written as a multiple of these.
 */
export const DENSITY_STEPS = 2;
export const DENSITY_SPACING = 2.5;
const DENSITY_PHASE_SPACING = 3.6;
export const DC_MAX_OCTAVES = 8;

/** The log2|f| texture's resolution relative to the plot's pixels (ticket 0504). */
export const LOG_SCALE = 0.25;

/**
 * 4√2 / π. The earlier gradient estimate, hypot(fwidth(w)) / |w|, is
 * √2 (|cos θ| + |sin θ|) |f'| / |f| for holomorphic f, θ the direction of
 * f'. This is its mean over θ, which the sums' density was tuned with.
 */
const GRAD_SCALE = 1.800632632314213;

/** f(z) = z² - 1, opaque, with no expressions. */
export const DEFAULT_FUNCTION = /* wgsl */ `
  fn fOfZ(z: vec2f) -> vec2f {
    let z2 = vec2f(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
    return z2 - vec2f(1.0, 0.0);
  }
  fn versiera_opacity(p: vec2f, w: vec2f) -> f32 {
    return 1.0;
  }
  fn versiera_fill_color(p: vec2f, w: vec2f) -> vec4f {
    return vec4f(0.0, 0.0, 0.0, -1.0);
  }
${CONTOUR_FAMILIES.map(
  f => `  fn versiera_contour_color_${f}(p: vec2f, w: vec2f) -> vec4f {
    return vec4f(0.0, 0.0, 0.0, -1.0);
  }
  fn versiera_contour_opacity_${f}(p: vec2f, w: vec2f, inherited: f32) -> f32 {
    return inherited;
  }
  fn versiera_contour_width_${f}(p: vec2f, w: vec2f, inherited: f32) -> f32 {
    return inherited;
  }
`
).join('')}`;

/**
 * Every contour adapter, used and thrown away (ticket 0941): each pass
 * binds the draw's group 1, so the 'auto' layouts of the draw, the
 * log2|f| pass and the range pass must hold the same user bindings, also
 * one that only a contour's expression reads, in a family the draw does
 * not build.
 */
const TOUCH_CONTOURS_WGSL = /* wgsl */ `
fn dc_touchContours(p: vec2f) {
${CONTOUR_FAMILIES.map(
  f => `  _ = versiera_contour_color_${f}(p, vec2f(0.0));
  _ = versiera_contour_opacity_${f}(p, vec2f(0.0), 0.0);
  _ = versiera_contour_width_${f}(p, vec2f(0.0), 0.0);
`
).join('')}}
`;

/** The uniforms, the log2|f| texture and the shared constants. */
const DECLARATIONS_WGSL = /* wgsl */ `
${DC_CONTOUR.wgsl}
${DC_UNIFORMS.wgsl}
@group(0) @binding(0) var<uniform> u: DCUniforms;
// log2|f| over u.logLo..u.logHi at ${LOG_SCALE} of the plot's pixels, written by
// logMain (ticket 0504): (v * valid, valid), so linear filtering drops
// NaN neighbors. Row 0 is the top (u.logHi.y).
@group(0) @binding(1) var logTex: texture_2d<f32>;
@group(0) @binding(2) var logSampler: sampler;
const PI: f32 = 3.141592653589793;
const HALF_PI_INV: f32 = 0.15915494309189535;
const LN2: f32 = 0.6931471805599453;
const DC_GRAD_SCALE: f32 = ${GRAD_SCALE};
`;

/** A triangle that covers the plane, for the draw and the log2|f| pass. */
const VERTEX_WGSL = /* wgsl */ `
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) ndc: vec2f,
};

// Fullscreen triangle (3 vertices), covering NDC [−1,1]² with overdraw.
@vertex
fn vertexMain(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f( 3.0, -1.0),
    vec2f(-1.0,  3.0),
  );
  let ndc = p[vid];
  var out: VSOut;
  out.clipPos = vec4f(ndc, 0.0, 1.0);
  out.ndc = ndc;
  return out;
}
`;

/** Values by their bits: a compiler may assume there is no NaN or infinity. */
const BITS_WGSL = /* wgsl */ `
fn dc_isNan(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7fffffffu) > 0x7f800000u;
}
fn dc_isInf(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7fffffffu) == 0x7f800000u;
}
// The compiler's not-drawn marker, \`NOT_DRAWN_WGSL\` (3.4028234e38).
fn dc_isMarker(x: f32) -> bool {
  return bitcast<u32>(x) == 0x7f7fffffu;
}
`;

/** The fades towards a zero's black and a pole's white. */
const FADE_WGSL = /* wgsl */ `
// The fade towards a pole's white (and, mirrored, a zero's black) is
// an atan in log2|w| centered DC_FADE_CENTER octaves inside f32's
// limit, DC_FADE_WIDTH octaves wide, so its tail is long: it falls off
// as 1 / distance, not exponentially. It is rescaled to be exactly 0 at
// |w| = 1, so ordinary values keep their color, and exactly 1 at the
// limit (2^128 for white, the smallest normal 2^-126 for black), so it
// meets the solid pole and zero colors without a step. About 10% at
// 2^±80 (~1e±24), 50% at 2^±100.
const DC_FADE_LIMIT_HI: f32 = 128.0;
const DC_FADE_LIMIT_LO: f32 = 126.0;
const DC_FADE_CENTER: f32 = 28.0;
const DC_FADE_WIDTH: f32 = 8.0;

// l: log2|w| (or its negative, for black); limit: where the fade is 1.
fn dc_fade(l: f32, limit: f32) -> f32 {
  let c = limit - DC_FADE_CENTER;
  let f = atan((l - c) / DC_FADE_WIDTH);
  let f0 = atan(-c / DC_FADE_WIDTH);
  let f1 = atan(DC_FADE_CENTER / DC_FADE_WIDTH);
  return clamp((f - f0) / (f1 - f0), 0.0, 1.0);
}

// The zero and pole fade. "auto" is local (tickets 0503, 0504): by
// Jensen's formula the mean of log2|f| over a circle of radius R about
// z, minus log2|f(z)|, is the sum over the zeros within R of
// log2(R / |z - a|) minus the same over the poles. So it is 0 where
// there are none, > 0 near a zero (towards black) and < 0 near a pole
// (towards white), growing with the order and the closeness. It does
// not depend on anything outside the circle, so a pan does not change
// it. R is 0.5 * fadeExtent of the view's diagonal, so a halo keeps
// its size on screen under zoom. The circle reads DC_J_K samples from
// the log2|f| texture.
const DC_J_K: u32 = 24u;
// The measure, in octaves, at which the fade is half way (fadeK = 1).
const DC_J_W: f32 = 3.0;
// Each sample's difference from the center is capped (the fade is all
// but full at this depth), and the mean drops the lowest and highest
// sample: one that lands on a zero or pole, a center about R from it,
// would otherwise mark the center with a dot.
const DC_J_CAP: f32 = 12.0;
// The texture is f16: |measure| below this many octaves is rounding,
// not a zero or pole, so it counts as none.
const DC_J_DEAD: f32 = 0.125;

// (2/π) atan((k x)²): zero slope at 0 (no visible edge), half at
// x = 1/k, then a long tail to 1. x <= 0: none.
fn dc_ramp(x: f32, k: f32) -> f32 {
  let y = max(x, 0.0) * k;
  return atan(y * y) * (2.0 / PI);
}

// log2|f| at p from the texture, and whether it is a number.
fn dc_logAt(p: vec2f) -> vec2f {
  let uv = (p - u.logLo) / (u.logHi - u.logLo);
  let t = textureSampleLevel(logTex, logSampler, vec2f(uv.x, 1.0 - uv.y), 0.0);
  if (t.y < 0.5) { return vec2f(0.0, 0.0); }
  return vec2f(t.x / t.y, 1.0);
}

// log2|f| at p from f itself, and whether it is a number.
fn dc_logOf(p: vec2f) -> vec2f {
  let w = fOfZ(p);
  if (dc_isNan(w.x) || dc_isNan(w.y) || dc_isMarker(w.x)) { return vec2f(0.0); }
  let hi = max(abs(w.x), abs(w.y));
  if (dc_isInf(hi)) { return vec2f(160.0, 1.0); }
  if (hi == 0.0) { return vec2f(-160.0, 1.0); }
  return vec2f(clamp(dc_log2Abs(w), -160.0, 160.0), 1.0);
}

// The mean of the circle's samples without its lowest and highest, the
// \`n\` samples from \`start\` on moved by \`by\`.
fn dc_ringMean(e: ptr<function, array<f32, DC_J_K>>, start: u32, n: u32, by: f32) -> f32 {
  var sum = 0.0;
  var lo = DC_J_CAP;
  var hi = -DC_J_CAP;
  for (var k = 0u; k < DC_J_K; k++) {
    let v = (*e)[(start + k) % DC_J_K] + select(0.0, by, k < n);
    let c = clamp(v, -DC_J_CAP, DC_J_CAP);
    sum += c;
    lo = min(lo, c);
    hi = max(hi, c);
  }
  return (sum - lo - hi) / f32(DC_J_K - 2u);
}

// The smallest jump of log2|f| taken for a branch cut's, in octaves: a
// smaller one marks nothing.
const DC_J_JUMP: f32 = 0.25;
// Halvings of the gap between two samples that find a jump's place.
const DC_J_HALVES: u32 = 5u;

// The ring's mean, \`mean\` as sampled, without what a branch cut adds
// (ticket 2589). Jensen's formula needs an f that is continuous inside
// the circle. Where |f| jumps across a cut, the samples beyond it are
// the other side's values, which read as a zero beside a pole.
//
// A step between two samples that is large beside one of its neighbors
// is halved with f itself, from half a sample before it to half a
// sample after, as the texture's texels put its edge a little off. Across a cut the jump stays as large however
// small the gap, between two flat sides; a steep f's shrinks, and a zero
// or a pole on the ring has steep sides. Two jumps are a cut that crosses
// the circle: the arc beyond it, the shorter one, is moved back. One is
// a cut that ends inside, and the center may be on either side of it.
fn dc_uncut(e: ptr<function, array<f32, DC_J_K>>, mean: f32, z: vec2f, r: f32, c: f32) -> f32 {
  const K = DC_J_K;
  const TURN = 2.0 * PI / f32(DC_J_K);
  var largest = 0.0;
  for (var k = 0u; k < K; k++) {
    largest = max(largest, abs((*e)[(k + 1u) % K] - (*e)[k]));
  }
  var tries: array<u32, 6>;
  var count = 0u;
  for (var k = 0u; k < K; k++) {
    let b = (*e)[k];
    let d = (*e)[(k + 1u) % K];
    let beside = min(abs(b - (*e)[(k + K - 1u) % K]), abs((*e)[(k + 2u) % K] - d));
    if (abs(d - b) > max(DC_J_JUMP + 2.0 * beside, 0.2 * largest)) {
      if (count == 6u) { return mean; }
      tries[count] = k;
      count++;
    }
  }
  var found = 0u;
  var after = vec2u(0u);
  var place = vec2f(0.0);
  var by = vec2f(0.0);
  for (var i = 0u; i < count; i++) {
    // Sample k is at k + 0.5 on the ring.
    let start = f32(tries[i]);
    var t0 = start;
    var t1 = start + 2.0;
    var v0 = 0.0;
    var v1 = 0.0;
    var first = 0.0;
    var last = 0.0;
    var valid = true;
    // The two ends, then the halvings: one call of f.
    for (var h = 0u; h < DC_J_HALVES + 2u; h++) {
      let t = select(select(0.5 * (t0 + t1), t1, h == 1u), t0, h == 0u);
      let v = dc_logOf(z + r * vec2f(cos(t * TURN), sin(t * TURN)));
      // An overflow or a zero (dc_logOf's ±160) is no flat side: beside
      // an essential singularity the halvings land on them on both sides,
      // and a run of them would read as a cut between two flat sides.
      valid = valid && v.y > 0.5 && abs(v.x) < 160.0;
      if (h == 0u) {
        v0 = v.x;
        first = v.x;
      } else if (h == 1u) {
        v1 = v.x;
        last = v.x;
      } else if (abs(v.x - v0) > abs(v1 - v.x)) {
        v1 = v.x;
        t1 = t;
      } else {
        v0 = v.x;
        t0 = t;
      }
      // Most are no cut, and show it at once: no step, or sides too steep.
      if (!valid || (h > 0u && (abs(v1 - v0) <= DC_J_JUMP
          || abs(v0 - first) + abs(last - v1) >= 0.5 * abs(v1 - v0)))) {
        valid = false;
        break;
      }
    }
    let jump = v1 - v0;
    let sides = abs(v0 - first) + abs(last - v1);
    if (valid && abs(jump) > DC_J_JUMP && sides < 0.5 * abs(jump)) {
      let here = 0.5 * (t0 + t1);
      let at = here % f32(K);
      let apart = abs(at - place.x);
      // The gap beside it may have found it already.
      let other = abs(at - place.y);
      if ((found > 0u && min(apart, f32(K) - apart) < 0.5)
        || (found > 1u && min(other, f32(K) - other) < 0.5)) { continue; }
      if (found == 2u) { return mean; }
      let next = u32(at + 0.5) % K;
      after[found] = next;
      place[found] = at;
      by[found] = jump;
      found++;
      // The texture's filter may have mixed the two sides in the samples
      // beside it: read them along the sides.
      let ahead = floor(here + 0.5) + 0.5;
      let back = ahead - 1.0;
      (*e)[(next + K - 1u) % K] = mix(first, v0, clamp((back - start) / max(t0 - start, 1e-3), 0.0, 1.0)) - c;
      (*e)[next] = mix(v1, last, clamp((ahead - t1) / max(start + 2.0 - t1, 1e-3), 0.0, 1.0)) - c;
    }
  }
  if (found == 0u) { return mean; }
  if (found == 1u) {
    // What any side agrees on: 0 when they differ in sign.
    let m = dc_ringMean(e, after.x, K / 2u, -by.x);
    let lo = min(mean, min(m, m + by.x));
    let hi = max(mean, max(m, m + by.x));
    return clamp(0.0, lo, hi);
  }
  if (by.x * by.y > 0.0) { return mean; }
  // The arc from the first jump on is above the other by this.
  let jump = 0.5 * (by.x - by.y);
  let n = (after.y + K - after.x) % K;
  if ((place.y - place.x + f32(K)) % f32(K) < 0.5 * f32(K)) {
    return dc_ringMean(e, after.x, n, -jump);
  }
  return dc_ringMean(e, after.y, K - n, jump);
}

// The local measure at z, whose log2|f| is l: octaves, > 0 near a zero.
fn dc_jensen(z: vec2f, l: f32) -> f32 {
  let r = 0.5 * u.fadeExtent * length(u.dataHi - u.dataLo);
  if (r <= 0.0) { return 0.0; }
  let c = clamp(l, -160.0, 160.0);
  var ring: array<f32, DC_J_K>;
  var sum = 0.0;
  var n = 0.0;
  var lo = DC_J_CAP;
  var hi = -DC_J_CAP;
  for (var k = 0u; k < DC_J_K; k++) {
    let t = (f32(k) + 0.5) * (2.0 * PI / f32(DC_J_K));
    let v = dc_logAt(z + r * vec2f(cos(t), sin(t)));
    if (v.y > 0.5) {
      ring[k] = v.x - c;
      let e = clamp(v.x - c, -DC_J_CAP, DC_J_CAP);
      sum += e;
      n += 1.0;
      lo = min(lo, e);
      hi = max(hi, e);
    }
  }
  if (n < 2.5) { return 0.0; }
  var d = (sum - lo - hi) / (n - 2.0);
  if (n == f32(DC_J_K) && abs(d) > DC_J_DEAD) { d = dc_uncut(&ring, d, z, r, c); }
  return sign(d) * max(abs(d) - DC_J_DEAD, 0.0);
}

// (toBlack, toWhite) at z, whose log2|f| is l: the local fades near
// zeros and poles, each side at its strength; 0 on a side is none.
fn dc_rangeFade(z: vec2f, l: f32) -> vec2f {
  if (!(u.fadeK.x > 0.0 || u.fadeK.y > 0.0)) { return vec2f(0.0); }
  let d = dc_jensen(z, l);
  var out = vec2f(0.0);
  if (u.fadeK.x > 0.0) { out.x = dc_ramp(d / DC_J_W, u.fadeK.x); }
  if (u.fadeK.y > 0.0) { out.y = dc_ramp(-d / DC_J_W, u.fadeK.y); }
  return out;
}
`;

/**
 * The contour families (tickets 0493, 0542; D58 P8, ticket 2274): each is
 * the same octave sum, `ADAPTIVE_LINES_WGSL`'s `al_octaves` (ticket 0508),
 * so all four look alike and only the contoured values differ. The same
 * sums give the shading bands. A family returns (lines, shading, halo):
 * lines and halo 1 off them, falling towards 0 on them.
 */
const FAMILIES_WGSL = /* wgsl */ `
const DC_BIAS: vec2f = vec2f(0.0);
// The octaves' loop bound (ticket 2274): the count is a uniform.
const DC_MAX_OCTAVES: i32 = ${DC_MAX_OCTAVES};

// The phase family: arg w in turns (carg), its gradient in radians.
// (|carg| + 1) · steps^-tier, the upstream octave, written so a tiny
// carg keeps its precision: the + 1 rounded away an arg of 1e-6 and
// put every pixel on the arg = 0 line (ticket 0502). For the usual
// tier <= 0 the shift steps^-tier is a whole number of periods, so
// fract drops it; a coarse tier keeps its fractional shift. That whole
// number is exact (tickets 2392, 2587): pow is exp2(y log2 x) on a GPU, so
// a steps that is not a power of 2 gives 215.99998 for 6^3, whose fract
// is a shift of almost 1, a whole period of the finest octave but a
// fraction of each coarser one's. steps is a whole number (setContours).
fn dc_phaseLines(carg: f32, g: f32, res: f32, steps: f32, n: i32, width: vec2f, halo: vec2f, contrastPower: f32) -> vec3f {
  let invlog2base = 1.0 / log2(steps);
  let logspacing = clamp(log2(g * res) * invlog2base, -50.0, 50.0);
  let logtier = floor(logspacing);
  let tierScale = al_power(steps, -logtier);
  let octave0 = (abs(carg) * tierScale + fract(tierScale)) * sign(carg);
  let scale0 = pow(steps, logtier) / g * 2.0;
  if (!(g > 0.0)) { return vec3f(1.0, 0.5, 1.0); }
  return al_octaves(octave0, logspacing, scale0, steps, DC_MAX_OCTAVES, n, width, halo, contrastPower, 1.0, DC_BIAS);
}

// The sums' density: (magnitude, phase), from the upstream notebook. The
// finest lines are then at least DENSITY_SPACING px apart at 2
// steps; the phase's, 3.6 px there, are brought to the same (ticket 2673).
// The bands' profile, once the constant DC_CONTRAST_POWER (4), is
// complex-field-shading-exponent, a uniform (ticket 2273).
const DC_STEPS: f32 = 2.0;
const DC_SCALE: f32 = 0.1;

fn dc_res() -> vec2f {
  return vec2f(DC_SCALE) * vec2f(1.0, ${(DENSITY_SPACING / DENSITY_PHASE_SPACING).toFixed(10)} / 6.28) * 20.0 * vec2f(DC_STEPS);
}

// A sum's distance from a line, in its own units, per CSS px of distance
// on screen (ticket 2274): the sums take a gradient scaled by
// DC_GRAD_SCALE (and, for a value in log2 or turns, by its unit), which
// sets their density, so a width in CSS px is divided by these. al_lines
// (mag, re, im): its gradient is DC_GRAD_SCALE * LN2 times the value's.
// dc_phaseLines: 8 / (2π) turns' worth over DC_GRAD_SCALE.
const DC_PX_LINES: f32 = ${(GRAD_SCALE * Math.LN2).toFixed(10)};
const DC_PX_PHASE: f32 = ${((GRAD_SCALE * 2 * Math.PI) / 8).toFixed(10)};

// The families (ticket 2101, 2274), as the shader numbers them.
const DC_FAMILY_MAG: i32 = 1;
const DC_FAMILY_PHASE: i32 = 2;
const DC_FAMILY_RE: i32 = 3;
const DC_FAMILY_IM: i32 = 4;

// The families' gradients per device pixel and the noise they are read
// through (ticket 2587), all relative to |w|: f at 2 and 4 pixels to each
// side, as f / w - 1, whose real part is the change of log|w| and whose
// imaginary part that of arg w. noise is -1 where the samples do not say.
// The rounding of each family's own value, at least: of a GPU's log2 and
// atan2, and of re w and im w.
const DC_ROUNDING: vec4f = vec4f(2.4e-7, 2.4e-7, 3e-8, 3e-8);
struct DCMeasure { grads: vec4f, noise: f32 };
fn dc_measure(z: vec2f, w: vec2f, ex: vec2f, ey: vec2f) -> DCMeasure {
  var slope: array<vec2f, 2>;
  var noise = 0.0;
  for (var axis = 0; axis < 2; axis++) {
    let e = 2.0 * select(ey, ex, axis == 0);
    let a2 = dc_change(z - 2.0 * e, w);
    let a1 = dc_change(z - e, w);
    let b1 = dc_change(z + e, w);
    let b2 = dc_change(z + 2.0 * e, w);
    let most = max(max(abs(a2), abs(a1)), max(abs(b1), abs(b2)));
    if (!(max(most.x, most.y) < 0.5)) { return DCMeasure(vec4f(0.0), -1.0); }
    slope[axis] = 0.5 * vec2f(al_slope(a2.x, a1.x, b1.x, b2.x), al_slope(a2.y, a1.y, b1.y, b2.y));
    noise = max(noise, max(al_noise(a2.x, a1.x, b1.x, b2.x), al_noise(a2.y, a1.y, b1.y, b2.y)));
  }
  // The changes of re w and im w, over |w|.
  let t = w / max(abs(w.x), abs(w.y));
  let n = t / length(t);
  let re = vec2f(slope[0].x * n.x - slope[0].y * n.y, slope[1].x * n.x - slope[1].y * n.y);
  let im = vec2f(slope[0].x * n.y + slope[0].y * n.x, slope[1].x * n.y + slope[1].y * n.x);
  let grads = vec4f(length(vec2f(slope[0].x, slope[1].x)), length(vec2f(slope[0].y, slope[1].y)), length(re), length(im));
  return DCMeasure(grads, noise);
}
// f(z) / w - 1, by way of w's larger part, so |w|^2 does not overflow.
fn dc_change(z: vec2f, w: vec2f) -> vec2f {
  let m = max(abs(w.x), abs(w.y));
  let c = w / m;
  let d = (fOfZ(z) - w) / m;
  return vec2f(dot(d, c), d.y * c.x - d.x * c.y) / dot(c, c);
}

// One family's sum (ticket 2101), logMag as (whole, rest): (lines, shading bands, halo), the
// lines 1 off them. grads is (|∇ log|w||, |∇ arg w|, |∇ re w|, |∇ im w|)
// per CSS pixel, scaled alike; width and halo are a line's and its
// halo's edges, in CSS px from the line's middle (ticket 2274); power
// the bands' profile, complex-field-shading-exponent (ticket 2273).
fn dc_family(kind: i32, w: vec2f, logMag: vec2f, carg: f32, grads: vec4f, res: vec2f, steps: f32, n: i32, width: vec2f, halo: vec2f, power: f32) -> vec3f {
  let wl = width / DC_PX_LINES;
  let hl = halo / DC_PX_LINES;
  switch kind {
    case DC_FAMILY_MAG: { return al_lines(logMag.x, logMag.y, grads.x, res.x, steps, DC_MAX_OCTAVES, n, wl, hl, power, DC_BIAS); }
    case DC_FAMILY_PHASE: { return dc_phaseLines(carg, grads.y, res.y, steps, n, width / DC_PX_PHASE, halo / DC_PX_PHASE, power); }
    case DC_FAMILY_RE: { return al_lines(w.x, 0.0, grads.z, res.x, steps, DC_MAX_OCTAVES, n, wl, hl, power, DC_BIAS); }
    default: { return al_lines(w.y, 0.0, grads.w, res.x, steps, DC_MAX_OCTAVES, n, wl, hl, power, DC_BIAS); }
  }
}
`;

/** The shading by the families' bands. */
const SHADING_WGSL = /* wgsl */ `
// The shading's band term d in [-1, 1] from the two sums' bands, each
// band's strength the strength times DC_SHADING_UNIT (the term the
// wheel's fit used to read as 2 * shading - 1).
fn dc_bands(magShading: f32, phaseShading: f32, shadingOpacity: vec2f) -> f32 {
  return 2.0 * (shadingOpacity.y * (0.5 - phaseShading) + shadingOpacity.x * (magShading - 0.5));
}

// Shading (ticket 1973, D40 C13): the fill's Oklab lightness moved by
// DC_SHADING_GAIN * d, hue and chroma kept (oklab.ts's shadeWgsl).
${shadeWgsl('dc')}
// complex-field-shading-strength 1 (D58 P8, ticket 2273): twice
// the old shading times its contrast, 1 * 0.35 (ticket 2674).
const DC_SHADING_UNIT: f32 = ${SHADING_UNIT};
`;

/** A family's paint: its uniforms, or its per-pixel expressions. */
const PAINT_WGSL = /* wgsl */ `
// One family's paint at p (D58 P8, ticket 2274): (color, width,
// opacity), each the family's expression where it is one, else the
// uniform. Slot 0 is mag or re, slot 1 phase or im: only the two the
// coordinates pick are computed (a branch on a uniform).
struct DCPaint {
  color: vec4f,
  width: f32,
  opacity: f32,
};
fn dc_paint(slot: u32, cartesian: bool, p: vec2f, w: vec2f) -> DCPaint {
  let k = u.contours[slot];
  var c = vec4f(0.0, 0.0, 0.0, -1.0);
  var width = k.width;
  var opacity = k.opacity;
  if (slot == 0u) {
    if (cartesian) {
      c = versiera_contour_color_re(p, w);
      width = versiera_contour_width_re(p, w, width);
      opacity = versiera_contour_opacity_re(p, w, opacity);
    } else {
      c = versiera_contour_color_mag(p, w);
      width = versiera_contour_width_mag(p, w, width);
      opacity = versiera_contour_opacity_mag(p, w, opacity);
    }
  } else {
    if (cartesian) {
      c = versiera_contour_color_im(p, w);
      width = versiera_contour_width_im(p, w, width);
      opacity = versiera_contour_opacity_im(p, w, opacity);
    } else {
      c = versiera_contour_color_phase(p, w);
      width = versiera_contour_width_phase(p, w, width);
      opacity = versiera_contour_opacity_phase(p, w, opacity);
    }
  }
  var out: DCPaint;
  out.color = select(k.color, c, c.a >= 0.0);
  out.width = max(width, 0.0);
  out.opacity = clamp(opacity, 0.0, 1.0);
  return out;
}

// A line's edges, CSS px from its middle: half its width, feathered by
// half a device pixel either side; none at width 0.
fn dc_edges(width: f32) -> vec2f {
  let f = 0.5 / u.pixelRatio;
  return vec2f(max(0.0, 0.5 * width - f), 0.5 * width + f);
}
`;

/** The draw, with the line code of the families `lines` says. */
function fragmentWgsl(lines: readonly [boolean, boolean]): string {
  // D58 P8 (ticket 2274): each of the two families the coordinates pick,
  // its paint, its edges and its compositing; a family whose opacity is
  // the constant 0 (lines[j] false) is built without them (P2.2), its sum
  // kept for the shading.
  const slot = (j: 0 | 1) => (j === 0 ? 'A' : 'B');
  const paints = ([0, 1] as const)
    .map(j => (lines[j] ? `  let paint${slot(j)} = dc_paint(${j}u, cartesian, z, w);\n` : ''))
    .join('');
  const edges = (j: 0 | 1) =>
    lines[j]
      ? `dc_edges(paint${slot(j)}.width), dc_edges(paint${slot(j)}.width) + vec2f(u.contours[${j}].haloWidth)`
      : 'vec2f(0.0), vec2f(0.0)';
  const halo = (j: 0 | 1) => {
    const k = slot(j);
    return `  let ha${k} = u.contours[${j}].haloColor.a * paint${k}.opacity * select(0.0, 1.0 - fam${k}.z, u.contours[${j}].haloWidth > 0.0);
  rgb = u.contours[${j}].haloColor.rgb * ha${k} + rgb * (1.0 - ha${k});
  a = ha${k} + a * (1.0 - ha${k});
`;
  };
  const line = (j: 0 | 1) => {
    const k = slot(j);
    return `  let la${k} = paint${k}.color.a * paint${k}.opacity * select(0.0, 1.0 - fam${k}.x, paint${k}.width > 0.0);
  rgb = paint${k}.color.rgb * la${k} + rgb * (1.0 - la${k});
  a = la${k} + a * (1.0 - la${k});
`;
  };
  const on = ([0, 1] as const).filter(j => lines[j]);
  const composite = [...on.map(halo), ...on.map(line)].join('');

  return /* wgsl */ `
@fragment
fn fragmentMain(in: VSOut) -> @location(0) vec4f {
  // Map NDC to data-space complex z via the inverse view matrix.
  let zHom = u.viewInverse * vec4f(in.ndc, 0.0, 1.0);
  let z = zHom.xy / zHom.w;
  let w = fOfZ(z);

  // Classify w by its bits: a shader compiler may assume no NaN or
  // infinity and fold a self-comparison test away.
  let hi = max(abs(w.x), abs(w.y));
  let lo = min(abs(w.x), abs(w.y));
  let isNan = dc_isNan(w.x) || dc_isNan(w.y);
  // The not-drawn marker (D36 §3, ticket 0488): \`display.omit\` leaves
  // the pixel out. It is exactly the largest finite f32, so neither a
  // pole's infinity nor a large value is one.
  let omitted = dc_isMarker(w.x);
  let isPole = !isNan && !omitted && dc_isInf(hi);
  let isZero = !isNan && hi == 0.0;
  let finite = !(isNan || omitted || isPole || isZero);

  // log2|w| without squaring: hi * sqrt(1 + t²) with t = lo / hi ≤ 1.
  // Finite for every finite nonzero w, subnormals included where the
  // device keeps them (a device that flushes them makes them zeros).
  let hiSafe = select(1.0, hi, finite);
  let t = select(0.0, lo / hiSafe, finite);
  var logMag = log2(hiSafe) + 0.5 * log2(1.0 + t * t);
  // A device that flushes subnormals gives log2 = -inf for one.
  let zeroLike = isZero || (finite && logMag < -1000.0);
  // The unit vector w / |w|, scaled by 1 / hi first so it never
  // overflows; its derivative's length is |∇ arg w|.
  let s = select(vec2f(1.0, 0.0), w / hiSafe, finite);
  let unit = s / length(s);

  // Screen derivatives in uniform control flow, before any branch. A
  // pixel whose neighbor is a zero or pole sees a clamped log2|w|
  // (past f32's ±150), so its contours crowd instead of turning NaN.
  let logMagD = select(select(0.0, 160.0, isPole), clamp(logMag, -160.0, 160.0), finite);
  // In two parts, the exponent and the mantissa's log (ticket 2587): the
  // whole part costs the rest no digits, in the lines' places and gradients.
  let parts = frexp(hiSafe);
  let split = finite && !zeroLike;
  let logParts = select(vec2f(logMagD, 0.0), vec2f(f32(parts.exp), log2(parts.fract) + 0.5 * log2(1.0 + t * t)), split);
  let dLogX2 = dpdx(logParts);
  let dLogY2 = dpdy(logParts);
  let dLogX = dLogX2.x + dLogX2.y;
  let dLogY = dLogY2.x + dLogY2.y;
  let twists = dpdxFine(dpdyFine(logParts));
  let twist = length(vec3f((twists.x + twists.y) * LN2, dpdxFine(dpdyFine(unit))));
  let ex = u.viewInverse[0].xy * dpdx(in.ndc.x);
  let ey = u.viewInverse[1].xy * dpdy(in.ndc.y);
  let dUnitX = dpdx(unit);
  let dUnitY = dpdy(unit);
  // The Cartesian families' gradients, of re w and im w per device
  // pixel; huge near a pole, where their lines crowd and fade.
  let wD = select(vec2f(0.0), w, finite);
  let dWX = dpdx(wD);
  let dWY = dpdy(wD);

  let linesOnly = u.fill > 0.5 && u.fill < 1.5;
  // The fill (tickets 1317, 2071): one color, or the cell's color
  // expression, which is undefined where its alpha is below 0 (D40 C7).
  let expression = u.fill > 4.5;
  let exprColor = versiera_fill_color(z, w);
  let undefinedColor = expression && !(exprColor.a >= 0.0);
  // A zero imaginary part by itself, as math's carg: its sign is not kept.
  let arg = select(atan2(w.y, w.x), select(0.0, 3.14159265, w.x < 0.0), w.y == 0.0);
  let carg = arg * HALF_PI_INV;
  let fillRgb = select(u.fillColor.rgb, exprColor.rgb, expression);
  // The color's own alpha thins the fill (D58 P8: \`fillOpacity\` is
  // gone); no fill has none.
  let fillA = select(select(clamp(u.fillColor.a, 0.0, 1.0), clamp(exprColor.a, 0.0, 1.0), expression), 0.0, linesOnly);
  let cartesian = u.gridMode > 0.5;
  let o = u.opacity * versiera_opacity(z, w);
  // Ticket 0400: an undefined opacity (NaN) draws nothing.
  let alpha = select(0.0, clamp(o, 0.0, 1.0), o >= 0.0);
  // The families' paint (ticket 2274), in uniform control flow.
${paints}  dc_touchContours(z);
  if (isNan || omitted) { discard; }
  if (linesOnly && (!finite || zeroLike)) { return vec4f(0.0); }
  // A fill ends at a pole's white and a zero's black, the fades' ends
  // at f32's limits (ticket 1973, D40 C13), whatever the fades'
  // strengths (D58 P8, ticket 2275) and whether or not its color is
  // defined there: a default field's arg is not a number at an infinite
  // value, so its overflow regions stay white. These exits come before
  // the undefined color's (ticket 2071).
  if (isPole) { return vec4f(1.0, 1.0, 1.0, 1.0); }
  if (zeroLike) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  // Where the color is undefined the pixel is not drawn, fill and lines
  // (D40 C7, ticket 2071), as a not-a-number value.
  if (undefinedColor) { discard; }

  // Gradients per CSS pixel. For holomorphic f the polar two both equal
  // |f'| / |f|; computing them apart keeps conj(z) and friends right.
  // DC_GRAD_SCALE matches the earlier fwidth-of-w estimate on average.
  let magGrad = length(vec2f(dLogX, dLogY)) * LN2 * DC_GRAD_SCALE * u.pixelRatio;
  let phaseGrad = length(vec2f(length(dUnitX), length(dUnitY))) * DC_GRAD_SCALE * u.pixelRatio;

  // The two families' sums (ticket 0542): log2|w| and arg w in polar
  // coordinates, re w and im w in Cartesian ones, the same sum for each.
  // Each gives the family's lines (x, 1 off the lines), its shading
  // bands (y) and its halo (z), so the shading and the lines follow one
  // choice. Cartesian gradients are scaled as magGrad is, so their lines
  // have the polar families' spacing.
  let steps = u.octaveSteps;
  let n = clamp(i32(u.octaveCount), 1, DC_MAX_OCTAVES);
  let gScale = LN2 * DC_GRAD_SCALE * u.pixelRatio;
  var grads = vec4f(magGrad, phaseGrad, length(vec2f(dWX.x, dWY.x)) * gScale, length(vec2f(dWX.y, dWY.y)) * gScale);
  // Where the quad's differences may be rounding (ticket 2587): the change
  // a pixel is under a few ulps, or a small one where the quad is far from a plane. There the
  // noise is measured, and the gradients over more pixels.
  var resolved = vec4f(1.0);
  let slope = max(magGrad, phaseGrad) / (DC_GRAD_SCALE * u.pixelRatio);
  if (slope < 2e-6 || (twist > 0.02 * slope && slope < 1e-3)) {
    var m = dc_measure(z, w, ex, ey);
    // Beside an undefined value or a jump: the quad's own gradients, which
    // are themselves rounding unless they are several ulps.
    if (m.noise < 0.0) {
      m = DCMeasure(grads / (DC_GRAD_SCALE * u.pixelRatio * vec4f(1.0, 1.0, vec2f(length(w) * LN2))), 3e-7);
    }
    let shift = max(vec4f(m.noise), DC_ROUNDING) / max(m.grads * u.pixelRatio, vec4f(1e-30));
    if (any(shift > vec4f(0.02))) {
      let wide = m.grads * DC_GRAD_SCALE * u.pixelRatio * vec4f(1.0, 1.0, vec2f(length(w) * LN2));
      let use4 = shift > vec4f(0.02);
      grads = select(grads, wide, use4);
      resolved = select(vec4f(1.0), vec4f(al_resolved(shift.x), al_resolved(shift.y), al_resolved(shift.z), al_resolved(shift.w)), use4);
    }
  }
  let kindA = select(DC_FAMILY_MAG, DC_FAMILY_RE, cartesian);
  let kindB = select(DC_FAMILY_PHASE, DC_FAMILY_IM, cartesian);
  let famA = mix(vec3f(1.0, 0.5, 1.0), dc_family(kindA, w, logParts, carg, grads, dc_res() * u.contours[0].spacingScale, steps, n, ${edges(0)}, u.shadingExponent), resolved[kindA - 1]);
  let famB = mix(vec3f(1.0, 0.5, 1.0), dc_family(kindB, w, logParts, carg, grads, dc_res() * u.contours[1].spacingScale, steps, n, ${edges(1)}, u.shadingExponent), resolved[kindB - 1]);

  // D58 P8's order (ticket 2274): the color, shaded and faded; each
  // family's halo and then its lines over it, at the family's opacity;
  // the pixel times complex-field-opacity. Where the shading's strength
  // is 0 the fill passes untouched: the Oklab round trip is not
  // bit-exact, and strength 0 keeps its pixels.
  var rgb = vec3f(0.0);
  var a = 0.0;
  if (!linesOnly) {
    let strength = u.shadingStrength * DC_SHADING_UNIT;
    let d = dc_bands(famA.y, famB.y, vec2f(strength));
    let shaded = select(dc_shade(fillRgb, d), fillRgb, strength == 0.0);
    // Fade to the pole's white and the zero's black as |w| nears the
    // ends of f32's range, whatever the strengths, so a region that
    // overflows ends in a long gradient, not an edge; and near zeros
    // and poles at ordinary magnitudes, each at its strength (ticket
    // 2275).
    let ranged = dc_rangeFade(z, logMag);
    let toWhite = max(dc_fade(logMag, DC_FADE_LIMIT_HI), ranged.y);
    let toBlack = max(dc_fade(-logMag, DC_FADE_LIMIT_LO), ranged.x);
    rgb = mix(mix(shaded, vec3f(1.0), toWhite), vec3f(0.0), toBlack) * fillA;
    a = fillA;
  }
  // Premultiplied sums; the halos of both families under both lines.
${composite}
  if (a <= 0.0) { return vec4f(0.0); }
  return vec4f(rgb / a, a * alpha);
}
`;
}

/** The log2|f| pass, which the local fades read. */
const LOG_PASS_WGSL = /* wgsl */ `
// The log2|f| pass (ticket 0504): LOG_SCALE texels a plot pixel over
// u.logLo..u.logHi, (v * valid, valid). Zeros and poles are ±160 and a
// NaN is invalid, as in the draw.
fn dc_log2Abs(w: vec2f) -> f32 {
  let hi = max(abs(w.x), abs(w.y));
  let lo = min(abs(w.x), abs(w.y));
  let t = lo / hi;
  return log2(hi) + 0.5 * log2(1.0 + t * t);
}

@fragment
fn logMain(in: VSOut) -> @location(0) vec4f {
  let p = mix(u.logLo, u.logHi, in.ndc * 0.5 + 0.5);
  // Ticket 0941: the pass binds the draw's group 1, so its 'auto' layout
  // must hold every user binding the draw's does, also those only the
  // opacities read (a slider in an opacity alone). These unused calls
  // make them statically used; the compiler drops them. Their value
  // argument is any value, as the results are thrown away (ticket 2010).
  _ = versiera_opacity(p, vec2f(0.0));
  dc_touchContours(p);
  _ = versiera_fill_color(p, vec2f(0.0));
  let w = fOfZ(p);
  let hi = max(abs(w.x), abs(w.y));
  // A NaN, and a pixel display.omit leaves out (ticket 0488), is invalid.
  if (dc_isNan(w.x) || dc_isNan(w.y) || dc_isMarker(w.x)) { return vec4f(0.0); }
  var v = 0.0;
  if (dc_isInf(hi)) {
    v = 160.0;
  } else if (hi == 0.0) {
    v = -160.0;
  } else {
    v = clamp(dc_log2Abs(w), -160.0, 160.0);
  }
  return vec4f(v, 1.0, 0.0, 1.0);
}
`;

/** The fitted ranges' buffer. */
const FIT_OUT_WGSL = /* wgsl */ `
// The color's fitted ranges (ticket 1314): fit j's numbers, one vec4f a fit
// (the buffer is 16 bytes a fit), written by
// the range pass (rangeMain) as (versiera_fit_finish(j, lo, hi, n), n,
// percentile), then copied into the user uniforms, where the draw reads them.
@group(0) @binding(3) var<storage, read_write> fitOut: array<vec4f>;
`;

/**
 * The color's fitted ranges (ticket 1314, D40 C11): the range pass over
 * fit j's argument, one workgroup per fit, the pixels a per-pixel opacity
 * or fillOpacity hides left out; and a value that is not finite, which is
 * how an undefined argument arrives (D40 C7), left out by the pass.
 */
const fitPassWgsl = (count: number): string => /* wgsl */ `
fn dc_fitSample(j: u32, p: vec2f) -> vec2f {
  let w = fOfZ(p);
  let shown = versiera_opacity(p, w) > 0.0 && !dc_isMarker(w.x);
  // Ticket 0941: as logMain's, so this pass's layout holds every user
  // binding, also those only the color or a contour reads.
  _ = versiera_fill_color(p, w);
  dc_touchContours(p);
  return vec2f(versiera_fit_value(j, p, w), select(0.0, 1.0, shown));
}
${rangeFitWgsl({
  dataLo: 'u.dataLo',
  dataHi: 'u.dataHi',
  sample: 'dc_fitSample',
  out: 'fitOut',
  count,
  finish: 'versiera_fit_finish',
})}`;

/** What the module is built for. */
export interface FieldShader {
  /** The field and its per-pixel expressions (`DomainColoringRendererOptions.wgslFunction`). */
  wgslFunction: string;
  /** Whether each family the coordinates pick draws its lines. */
  lines: readonly [boolean, boolean];
  /** How many fitted ranges the color has; 0 for no range pass. */
  fitCount: number;
}

/** The whole module: the draw, the log2|f| pass and, with fits, the range pass. */
export function fieldShaderWgsl({ wgslFunction, lines, fitCount }: FieldShader): string {
  return [
    DECLARATIONS_WGSL,
    fitCount > 0 ? FIT_OUT_WGSL : '',
    wgslFunction,
    TOUCH_CONTOURS_WGSL,
    VERTEX_WGSL,
    BITS_WGSL,
    FADE_WGSL,
    ADAPTIVE_LINES_WGSL,
    OKLAB_WGSL,
    FAMILIES_WGSL,
    SHADING_WGSL,
    PAINT_WGSL,
    fragmentWgsl(lines),
    LOG_PASS_WGSL,
    fitCount > 0 ? fitPassWgsl(fitCount) : '',
  ].join('\n');
}
