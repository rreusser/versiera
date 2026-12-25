/**
 * `COLOR_WGSL`: the color library in WGSL (D40 C3, C4; ticket 1312).
 * One chunk a shader includes whole. A color is a `vec4f` with the
 * meaning of `Rgba`: encoded sRGB, not premultiplied, r, g and b
 * possibly outside [0, 1], alpha in [0, 1].
 *
 * | WGSL | JavaScript |
 * | --- | --- |
 * | `color_map(index, t)`, `color_<name>(t)` | `mapColor` (`maps.ts`) |
 * | `color_rgb`, `color_hsl`, `color_oklch` | `rgb`, `hsl`, `oklch` (`operations.ts`) |
 * | `color_interpolateOklab`, `…SRGB`, `…Linear` | the mixes |
 * | `color_gradientSegment` | `gradientSegment` |
 * | `color_withAlpha`, `color_lighten`, `color_darken` | the same names |
 * | `color_clamp` | `clampColor` (`css.ts`) |
 * | `color_srgbToLinear`, `color_linearToSrgb`, `color_toOklab`, `color_fromOklab` | `srgbToLinearRgb`, `linearRgbToSrgb`, `srgbToOklab`, `oklabToSrgb` (`spaces.ts`) |
 *
 * The numbers come from `spaces.ts` and `maps.ts`; each formula is
 * written once here and once in JavaScript, and the tests run both. The
 * conversions hold for values outside [0, 1]: the transfer curve is
 * extended by symmetry (`sign(c) * f(abs(c))`) and the cube root is
 * `sign(x) * pow(abs(x), 1.0 / 3.0)`, because WGSL's `pow` of a
 * negative number is not defined. The prefix `color_` keeps these apart
 * from plot's `cm_` functions while a shader holds both.
 */

import { EMBER_WGSL, PHASE_STYLE_WGSL } from './arb.js';
import { COLOR_MAPS, MAP_FUNCTIONS_WGSL, colorMapEntry } from './maps.js';
import {
  LINEAR_SRGB_TO_LMS,
  LMS_TO_LINEAR_SRGB,
  LMS_TO_OKLAB,
  OKLAB_TO_LMS,
  type Mat3,
} from './spaces.js';

/** A WGSL float literal: always with a decimal point. */
const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

/** A row-major matrix as WGSL's column-major `mat3x3f`. */
const mat3 = (m: Mat3): string =>
  `mat3x3f(${[0, 1, 2].map(j => `vec3f(${[0, 1, 2].map(i => f(m[i][j])).join(', ')})`).join(', ')})`;

const CONVERSIONS_WGSL = `fn color_srgbToLinear(c: vec3f) -> vec3f {
  let a = abs(c);
  return sign(c) * select(pow((a + 0.055) / 1.055, vec3f(2.4)), a / 12.92, a <= vec3f(0.04045));
}
fn color_linearToSrgb(c: vec3f) -> vec3f {
  let a = abs(c);
  return sign(c) * select(1.055 * pow(a, vec3f(1.0 / 2.4)) - 0.055, a * 12.92, a <= vec3f(0.0031308));
}
fn color_toOklab(srgb: vec3f) -> vec3f {
  let lms = ${mat3(LINEAR_SRGB_TO_LMS)} * color_srgbToLinear(srgb);
  let q = sign(lms) * pow(abs(lms), vec3f(1.0 / 3.0));
  return ${mat3(LMS_TO_OKLAB)} * q;
}
fn color_fromOklab(lab: vec3f) -> vec3f {
  let q = ${mat3(OKLAB_TO_LMS)} * lab;
  return color_linearToSrgb(${mat3(LMS_TO_LINEAR_SRGB)} * (q * q * q));
}`;

const OPERATIONS_WGSL = `fn color_clamp(c: vec4f) -> vec4f {
  return clamp(c, vec4f(0.0), vec4f(1.0));
}
fn color_rgb(r: f32, g: f32, b: f32, a: f32) -> vec4f {
  return vec4f(r, g, b, clamp(a, 0.0, 1.0));
}
fn color_hsl(h: f32, s: f32, l: f32, a: f32) -> vec4f {
  let hh = (h - 360.0 * floor(h / 360.0)) / 30.0;
  let m = max(s, 0.0) * min(l, 1.0 - l);
  let k = (vec3f(0.0, 8.0, 4.0) + hh) % vec3f(12.0);
  let c = l - m * max(vec3f(-1.0), min(min(k - 3.0, 9.0 - k), vec3f(1.0)));
  return vec4f(c, clamp(a, 0.0, 1.0));
}
fn color_oklch(l: f32, c: f32, h: f32, a: f32) -> vec4f {
  let r = h * 0.017453292519943295;
  return vec4f(color_fromOklab(vec3f(l, c * cos(r), c * sin(r))), clamp(a, 0.0, 1.0));
}
fn color_interpolateOklab(a: vec4f, b: vec4f, t: f32) -> vec4f {
  let k = clamp(t, 0.0, 1.0);
  let alpha = mix(a.a, b.a, k);
  let p = mix(color_toOklab(a.rgb) * a.a, color_toOklab(b.rgb) * b.a, k) / max(alpha, 1e-6);
  return vec4f(color_fromOklab(p), alpha);
}
fn color_interpolateSRGB(a: vec4f, b: vec4f, t: f32) -> vec4f {
  let k = clamp(t, 0.0, 1.0);
  let alpha = mix(a.a, b.a, k);
  let p = mix(a.rgb * a.a, b.rgb * b.a, k) / max(alpha, 1e-6);
  return vec4f(p, alpha);
}
fn color_interpolateLinear(a: vec4f, b: vec4f, t: f32) -> vec4f {
  let k = clamp(t, 0.0, 1.0);
  let alpha = mix(a.a, b.a, k);
  let p = mix(color_srgbToLinear(a.rgb) * a.a, color_srgbToLinear(b.rgb) * b.a, k) / max(alpha, 1e-6);
  return vec4f(color_linearToSrgb(p), alpha);
}
fn color_gradientSegment(n: f32, t: f32) -> vec2f {
  let s = clamp(t, 0.0, 1.0) * (n - 1.0);
  let i = min(floor(s), n - 2.0);
  return vec2f(i, s - i);
}
fn color_withAlpha(c: vec4f, a: f32) -> vec4f {
  return vec4f(c.rgb, clamp(a, 0.0, 1.0));
}
fn color_lighten(c: vec4f, k: f32) -> vec4f {
  let lab = color_toOklab(c.rgb);
  return vec4f(color_fromOklab(vec3f(lab.x + k, lab.y, lab.z)), c.a);
}
fn color_darken(c: vec4f, k: f32) -> vec4f {
  return color_lighten(c, -k);
}`;

/**
 * A WGSL expression for one map at `t` (WGSL text of an `f32`), as
 * `color_map` and `mapColor` read it: every map clamps t to [0, 1], a
 * cyclic one too (D40 C3, ticket 2083); the channels are clamped to [0, 1] and
 * the alpha is 1. `map` is an index into `COLOR_MAPS` or a short name;
 * null for an unknown one. `color_map`'s branches are written with it,
 * and a shader that calls one chosen map directly uses the same text.
 * `t` appears once in the result.
 */
export function mapCallWgsl(map: number | string, t: string): string | null {
  const entry = colorMapEntry(map);
  if (!entry) return null;
  return `vec4f(clamp(color_${entry.name}(clamp(${t}, 0.0, 1.0)), vec3f(0.0), vec3f(1.0)), 1.0)`;
}

/**
 * `color_map(index: f32, t: f32) -> vec4f`: the map at
 * `COLOR_MAPS[index]`, as `mapCallWgsl` writes it. The index is an `f32`
 * so that a uniform can choose the map (D40 C6). Its branches come from
 * the table; each clamps t to [0, 1].
 */
const COLOR_MAP_WGSL = [
  'fn color_map(index: f32, t: f32) -> vec4f {',
  ...COLOR_MAPS.map((_, i) =>
    i < COLOR_MAPS.length - 1
      ? `  if (index < ${f(i + 0.5)}) { return ${mapCallWgsl(i, 't')}; }`
      : `  return ${mapCallWgsl(i, 't')};`
  ),
  '}',
].join('\n');

/**
 * The library without the maps (ticket 2061): the conversions, the
 * sources and the operations. A field's module holds this, and reads a
 * map from the table of every map (`map-table.ts`), not its formula.
 */
export const COLOR_OPERATIONS_WGSL = /* wgsl */ `${CONVERSIONS_WGSL}
${OPERATIONS_WGSL}
${EMBER_WGSL}
${PHASE_STYLE_WGSL}
`;

/**
 * The whole library: the maps and `color_map`, the conversions, the
 * sources and the operations. WGSL functions may come in any order.
 */
export const COLOR_WGSL = /* wgsl */ `${COLOR_OPERATIONS_WGSL}${MAP_FUNCTIONS_WGSL}
${COLOR_MAP_WGSL}
`;
