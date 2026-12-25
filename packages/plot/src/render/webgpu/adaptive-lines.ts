/**
 * Adaptive, faded contour lines of a value (D37 §3, ticket 0508): the one
 * implementation in the codebase, a WGSL chunk that a renderer includes
 * beside `COLORMAP_WGSL`. The domain coloring
 * (`domain-coloring.ts`) draws all four of its families with it (log2|w|
 * and arg w on the polar grid, re w and im w on the Cartesian one); the
 * scalar field (`scalar-field.ts`) includes it for adaptive real levels
 * (ticket 0509) and its octaves of a step (ticket 2272).
 *
 * A family's lines sit where its value v is a multiple of steps^k. `n`
 * octaves k = tier, tier + 1, … are summed, each weighted so that the
 * finest fades out as its lines close up on screen and a coarser one
 * fades in, which keeps the lines' spacing on screen even at any zoom.
 * The tier and the blend come from the value's gradient: `logspacing =
 * log_steps(g * res)`, its floor the tier and its fraction the blend.
 * The same sum gives the polar fill's shading bands (`shadeSign` picks
 * their direction), so bands and lines follow one choice.
 *
 * The phase family's octave (`dc_phaseLines` in `domain-coloring.ts`)
 * is the one family that does not go through `al_lines`: arg w is
 * periodic, and its octave is written as (|arg| + 1) · steps^-tier in a
 * form that keeps a tiny argument's precision (ticket 0502). It calls
 * `al_octaves` with that octave, so the sum itself is still this one.
 *
 * Names are prefixed `al_`. `adaptiveOctaves` is the octave and weight
 * arithmetic's JS twin (as `adaptiveTickF32` twins `sf_adaptiveTick`).
 */
export const ADAPTIVE_LINES_WGSL = /* wgsl */ `
// A triangle wave: 0 at the integers, 1 half way between, slope 4.
fn al_tri(x: f32) -> f32 {
  return 4.0 * abs(fract(x - 0.5) - 0.5);
}
// The shading bands' profile: x in [0, 1] pushed towards 0 and 1 by power.
fn al_contrast(xIn: f32, power: f32) -> f32 {
  let x = 2.0 * xIn - 1.0;
  return 0.5 + 0.5 * pow(abs(x), power) * sign(x);
}

// Octave i of n's weight: the two ends are (almost) 0, so the finest
// octave fades out and the coarsest fades in; bias tilts the middle.
fn al_weight(i: i32, n: i32, bias: vec2f) -> f32 {
  if (i == 0 || i == n) { return 1e-4; }
  return 1.0 + f32(i) * bias.x + bias.y * f32(i * i);
}

// The octave sum over n octaves. The loop runs count times, a constant
// at the call site, so the compiler can unroll it; octaves past n
// weigh 0, so n (at most count) may come from a uniform (gridSteps,
// ticket 0507) without a loop of runtime length. octave0 is
// v / steps^tier (the finest octave's coordinate: whole numbers on its
// lines), scale0 converts its triangle wave to a distance from the
// line, width = (inner, outer) the line's edge, halo the same for a
// wider band under each line (gridHalo, ticket 0605), contrastPower and
// shadeSign the bands. Returns (lines, bands, halo): lines is 1 off the
// lines and falls towards 0 on them, and halo likewise off and on the
// wider band.
fn al_octaves(
  octave0: f32,
  logspacing: f32,
  scale0: f32,
  steps: f32,
  count: i32,
  n: i32,
  width: vec2f,
  halo: vec2f,
  contrastPower: f32,
  shadeSign: f32,
  bias: vec2f,
) -> vec3f {
  let logtier = floor(logspacing);
  let invSteps = 1.0 / steps;
  var octave = octave0;
  var scaleFactor = scale0;
  var total = 0.0;
  var grid = 0.0;
  var shading = 0.0;
  var haloSum = 0.0;
  for (var i: i32 = 0; i < count; i++) {
    // Past n nothing is added: a scale past f32's range would make
    // 0 × inf a NaN in the sums (ticket 2272: n is a uniform below count).
    if (i >= n) { break; }
    let on = select(0.0, 1.0, i < n);
    let w = on * mix(al_weight(i, n, bias), al_weight(i + 1, n, bias), 1.0 - logspacing + logtier);
    total = total + w;
    let gridValue = al_tri(octave) * scaleFactor;
    grid = grid + w * smoothstep(width.x, width.y, gridValue);
    haloSum = haloSum + w * smoothstep(halo.x, halo.y, gridValue);
    let value = fract(shadeSign * octave);
    shading = shading + w * (0.5 + (al_contrast(value, contrastPower) - 0.5) * min(1.0, gridValue * 1.5));
    scaleFactor = scaleFactor * steps;
    octave = octave * invSteps;
  }
  return vec3f(grid / total, shading / total, haloSum / total);
}

// base^k for a whole k, by squaring: a GPU's pow is exp2(y log2 x), off by
// about 1e-6 of itself, which a large value's lines would move by.
fn al_power(base: f32, k: f32) -> f32 {
  var left = u32(abs(k));
  var square = base;
  var out = 1.0;
  for (var i = 0; i < 6; i++) {
    if ((left & 1u) == 1u) { out = out * square; }
    square = square * square;
    left = left >> 1u;
  }
  return select(out, 1.0 / out, k < 0.0);
}

// How much of a line or band is drawn where noise in the value would move
// it by shift CSS px (ticket 2587): all of it, then none, never broken.
fn al_resolved(shift: f32) -> f32 {
  return 1.0 - smoothstep(0.3, 0.6, shift);
}

// The standard deviation of the noise in five evenly spaced samples, from
// their differences from the middle one: the fourth difference, where a
// smooth function has almost nothing and noise sqrt(70) times its own.
fn al_noise(a2: f32, a1: f32, b1: f32, b2: f32) -> f32 {
  return abs(a2 + b2 - 4.0 * (a1 + b1)) / 8.3666;
}
// Their least-squares slope, per sample.
fn al_slope(a2: f32, a1: f32, b1: f32, b2: f32) -> f32 {
  return 0.1 * (2.0 * (b2 - a2) + (b1 - a1));
}

// The lines of a value v = hi + lo whose gradient is g (its change per CSS px,
// times a renderer's scale): res sets the density, steps the ratio
// between octaves, count, n and halo as in al_octaves. A value flat in
// f32 has no gradient: the sum's scale is infinite and its grid NaN,
// which reads as on a line. Nothing to contour: no line, neutral shading
// (ticket 0502).
fn al_lines(hi: f32, lo: f32, g: f32, res: f32, steps: f32, count: i32, n: i32, width: vec2f, halo: vec2f, contrastPower: f32, bias: vec2f) -> vec3f {
  let invlog2base = 1.0 / log2(steps);
  let logspacing = clamp(log2(g * res) * invlog2base, -50.0, 50.0);
  let logtier = floor(logspacing);
  // The coordinate in the finest octave's steps. A multiple of the coarsest
  // octave's step, which is a line of every octave, is taken off hi first,
  // so the value's size costs no digits (ticket 2587). Not for steps that is
  // not whole, whose octaves share no lines, or past f32's range.
  let fine = al_power(steps, logtier);
  let coarse = al_power(steps, logtier + f32(n - 1));
  let v = hi + lo;
  let e = log2(abs(v)) * invlog2base - logtier;
  var octave0 = pow(steps, e) * sign(v);
  if (steps == round(steps) && min(fine, coarse) > 1e-30 && max(fine, coarse) < 1e30) {
    octave0 = ((hi - round(hi / coarse) * coarse) + lo) / fine;
  }
  let scale0 = pow(steps, logtier) / g * 0.25;
  if (!(g > 0.0)) { return vec3f(1.0, 0.5, 1.0); }
  return al_octaves(octave0, logspacing, scale0, steps, count, n, width, halo, contrastPower, -1.0, bias);
}
`;

/** One octave of the sum: its lines' step in the value, and its weight. */
export interface AdaptiveOctave {
  /** The lines sit at multiples of this: steps^(tier + i). */
  step: number;
  /** The octave's share of the sum, 0..1 (the weights sum to 1). */
  weight: number;
}

/**
 * `al_lines`'s octave and weight arithmetic in JS, rounding to f32 where
 * the shader does: for a value whose gradient is `g` (as `al_lines`
 * takes it), the `n` octaves summed, finest first. A legend or a test
 * reads which lines are drawn, and how strongly, from it.
 */
export function adaptiveOctaves(
  g: number,
  res: number,
  steps: number,
  n: number,
  bias: readonly [number, number] = [0, 0]
): AdaptiveOctave[] {
  const f = Math.fround;
  const invlog2base = f(1 / f(Math.log2(steps)));
  const logspacing = Math.min(50, Math.max(-50, f(f(Math.log2(f(g * res))) * invlog2base)));
  const logtier = Math.floor(logspacing);
  const weight = (i: number): number =>
    i === 0 || i === n ? 1e-4 : f(1 + f(i * bias[0]) + f(bias[1] * i * i));
  const blend = f(f(1 - logspacing) + logtier);
  const raw: number[] = [];
  for (let i = 0; i < n; i++) raw.push(f(weight(i) + f(f(weight(i + 1) - weight(i)) * blend)));
  const total = raw.reduce((a, b) => f(a + b), 0);
  return raw.map((w, i) => ({ step: Math.pow(steps, logtier + i), weight: f(w / total) }));
}
