/**
 * The color sources and operations (D40 C2, C4; ticket 1312), in
 * JavaScript: `rgb`, `hsl`, `oklch`, the three mixes, `gradient`, `withAlpha`,
 * `lighten` and `darken`. Their WGSL twins are in `wgsl.ts`, written
 * from the same formulas; `operations.test.ts` runs both and holds them
 * equal.
 *
 * A color is an `Rgba`: encoded sRGB, not premultiplied, r, g and b
 * possibly outside [0, 1], alpha in [0, 1]. D40 C4: the final color is
 * clamped to sRGB at the root only, so nothing here clamps r, g or b
 * (`hsl` clamps a saturation below 0, as CSS does, and nothing else). Every
 * function clamps an alpha it is given.
 */

import type { Rgba } from './css.js';
import {
  hslToSrgb,
  lchToLab,
  linearRgbToSrgb,
  oklabToSrgb,
  srgbToLinearRgb,
  srgbToOklab,
  type Vec3,
} from './spaces.js';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** sRGB channels in 0 to 1, taken as they are; the alpha clamped. */
export function rgb(r: number, g: number, b: number, a = 1): Rgba {
  return [r, g, b, clamp01(a)];
}

/**
 * HSL, CSS's formula: the hue in degrees (any real number; it wraps), a
 * saturation below 0 clamped to 0, and nothing else clamped, as CSS
 * Color 4 reads `hsl()` (D40 C2, C4; ticket 2042): `s` above 1 and `l`
 * outside [0, 1] go through the formula, and the color is clamped to
 * sRGB when it is drawn, so `hsl(10, 1.5, 0.5)` is
 * `color('hsl(10 150% 50%)')`.
 */
export function hsl(h: number, s: number, l: number, a = 1): Rgba {
  const [r, g, b] = hslToSrgb([h, Math.max(0, s), l]);
  return [r, g, b, clamp01(a)];
}

/** OKLCh: the hue in degrees. Not clamped: it may be out of the sRGB gamut. */
export function oklch(L: number, C: number, h: number, a = 1): Rgba {
  const [r, g, b] = oklabToSrgb(lchToLab([L, C, h]));
  return [r, g, b, clamp01(a)];
}

const identity = (c: Vec3): Vec3 => c;

/**
 * The mix of `a` and `b` at `t` in the space `to` leads into and `from`
 * back out of: t clamped to [0, 1], each color's coordinates multiplied
 * by its own alpha, the coordinates and the alpha mixed linearly, the
 * coordinates divided by `max(alpha, 1e-6)` (D40 C4: alpha interpolates
 * premultiplied). Two colors of alpha 0 mix to transparent black.
 */
function premultipliedMix(
  a: Rgba,
  b: Rgba,
  t: number,
  to: (c: Vec3) => Vec3,
  from: (c: Vec3) => Vec3
): Rgba {
  const k = clamp01(t);
  const pa = to([a[0], a[1], a[2]]).map(x => x * a[3]);
  const pb = to([b[0], b[1], b[2]]).map(x => x * b[3]);
  const alpha = a[3] + (b[3] - a[3]) * k;
  const d = Math.max(alpha, 1e-6);
  const p: Vec3 = [
    (pa[0] + (pb[0] - pa[0]) * k) / d,
    (pa[1] + (pb[1] - pa[1]) * k) / d,
    (pa[2] + (pb[2] - pa[2]) * k) / d,
  ];
  const [r, g, bl] = from(p);
  return [r, g, bl, alpha];
}

/** The mix in Oklab: perceptually even (D40 C4). */
export function interpolateOklab(a: Rgba, b: Rgba, t: number): Rgba {
  return premultipliedMix(a, b, t, srgbToOklab, oklabToSrgb);
}

/** The mix of the encoded sRGB channels. */
export function interpolateSRGB(a: Rgba, b: Rgba, t: number): Rgba {
  return premultipliedMix(a, b, t, identity, identity);
}

/** The mix in linear-light sRGB. */
export function interpolateLinear(a: Rgba, b: Rgba, t: number): Rgba {
  return premultipliedMix(a, b, t, srgbToLinearRgb, linearRgbToSrgb);
}

/**
 * Where `t` falls among `n` evenly spaced stops (two or more): the
 * segment `i` from stop `i` to stop `i + 1`, and `u` in [0, 1] along it.
 * `t` is clamped to [0, 1]; `t = 1` is the end of the last segment. With
 * two stops, `i` is 0 and `u` is `t` clamped, so a gradient of two stops
 * is the mix itself. `color_gradientSegment` in `wgsl.ts` is the twin.
 */
export function gradientSegment(n: number, t: number): { i: number; u: number } {
  const s = clamp01(t) * (n - 1);
  const i = Math.min(Math.floor(s), n - 2);
  return { i, u: s - i };
}

/** The mix of each gradient space (D40 C3): `gradient('oklab', …)` mixes as `interpolateOklab`. */
export const GRADIENT_MIXES = {
  oklab: interpolateOklab,
  srgb: interpolateSRGB,
  linear: interpolateLinear,
} as const;

/**
 * `gradient(space, t, c0, c1, …)` (D40 C3): the color at `t` along
 * evenly spaced stops, two or more, each segment mixed in `space` as the
 * matching `interpolate…` function mixes. `t` is clamped to [0, 1].
 */
export function gradient(
  space: keyof typeof GRADIENT_MIXES,
  t: number,
  stops: readonly Rgba[]
): Rgba {
  if (stops.length < 2) throw new Error('a gradient has two or more stops');
  const { i, u } = gradientSegment(stops.length, t);
  return GRADIENT_MIXES[space](stops[i], stops[i + 1], u);
}

/** `c` with its alpha replaced by `a`, clamped to [0, 1]. */
export function withAlpha(c: Rgba, a: number): Rgba {
  return [c[0], c[1], c[2], clamp01(a)];
}

/**
 * `c` with its Oklab lightness L raised by `k`; Oklab a and b and the
 * alpha kept, L not clamped (D40 C4, C13).
 */
export function lighten(c: Rgba, k: number): Rgba {
  const [L, A, B] = srgbToOklab([c[0], c[1], c[2]]);
  const [r, g, b] = oklabToSrgb([L + k, A, B]);
  return [r, g, b, c[3]];
}

/** `lighten(c, -k)`. */
export function darken(c: Rgba, k: number): Rgba {
  return lighten(c, -k);
}
