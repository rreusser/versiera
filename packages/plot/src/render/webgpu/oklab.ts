/**
 * sRGB ↔ Oklab (Björn Ottosson, https://bottosson.github.io/posts/oklab/,
 * public domain / MIT), for the fields' shading: `shadeWgsl`'s `dc_shade`
 * (the complex field) and `sf_shade` (the scalar field, ticket 2273), and
 * their CPU twin `shadeColor` in `domain-coloring.ts`, move a fill's Oklab
 * lightness (D40 C13, ticket 1973).
 *
 * Why plot has a second Oklab: the renderer may not import math (the
 * render boundary, `docs/architecture/plot.md`). Math's is `srgbToOklab` /
 * `oklabToSrgb` in `packages/core/src/color/spaces.ts`;
 * `packages/plot/test/oklab.test.ts` holds the two equal. Moved
 * unchanged from the color maps' old file (ticket 2072): the WGSL
 * keeps its `cm_` names and its bytes, since the field's shader embeds
 * it and a changed text is a changed module.
 */

/** Linear sRGB → LMS, cube-rooted LMS → Oklab, and their inverses (Björn Ottosson). */
const TO_LMS = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
] as const;
const LMS_TO_LAB = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
] as const;
const LAB_TO_LMS = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
] as const;
const FROM_LMS = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
] as const;

/** A WGSL float literal: always with a decimal point. */
const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
/** `a * x.r + b * x.g + c * x.b`, as WGSL. */
const dot = (row: readonly number[], x: readonly string[]): string =>
  row
    .map((k, i) => (k === 1 ? x[i] : `${f(Math.abs(k))} * ${x[i]}`))
    .map((term, i) =>
      i === 0 ? (row[0] < 0 ? `-${term}` : term) : row[i] < 0 ? ` - ${term}` : ` + ${term}`
    )
    .join('');

/**
 * The sRGB ↔ Oklab conversions (Björn Ottosson), sRGB in 0–1:
 * `cm_srgbToLinear`, `cm_linearToSrgb`, `cm_toOklab`, `cm_fromOklab`.
 * In the complex field's shader, whose shading shifts a fill's Oklab
 * lightness (ticket 1973, D40 C13). `cm_toOklab` takes the cube root
 * with `pow`, so its input must be in gamut (clamp it).
 */
export const OKLAB_WGSL = /* wgsl */ `fn cm_srgbToLinear(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}
fn cm_linearToSrgb(c: vec3f) -> vec3f {
  let k = max(c, vec3f(0.0));
  return select(1.055 * pow(k, vec3f(1.0 / 2.4)) - 0.055, k * 12.92, k <= vec3f(0.0031308));
}
fn cm_toOklab(srgb: vec3f) -> vec3f {
  let c = cm_srgbToLinear(srgb);
  let l = ${dot(TO_LMS[0], ['c.r', 'c.g', 'c.b'])};
  let m = ${dot(TO_LMS[1], ['c.r', 'c.g', 'c.b'])};
  let s = ${dot(TO_LMS[2], ['c.r', 'c.g', 'c.b'])};
  let q = pow(vec3f(l, m, s), vec3f(1.0 / 3.0));
  return vec3f(
    ${dot(LMS_TO_LAB[0], ['q.x', 'q.y', 'q.z'])},
    ${dot(LMS_TO_LAB[1], ['q.x', 'q.y', 'q.z'])},
    ${dot(LMS_TO_LAB[2], ['q.x', 'q.y', 'q.z'])},
  );
}
fn cm_fromOklab(lab: vec3f) -> vec3f {
  let l = ${dot(LAB_TO_LMS[0], ['lab.x', 'lab.y', 'lab.z'])};
  let m = ${dot(LAB_TO_LMS[1], ['lab.x', 'lab.y', 'lab.z'])};
  let s = ${dot(LAB_TO_LMS[2], ['lab.x', 'lab.y', 'lab.z'])};
  let c = vec3f(l * l * l, m * m * m, s * s * s);
  return cm_linearToSrgb(vec3f(
    ${dot(FROM_LMS[0], ['c.x', 'c.y', 'c.z'])},
    ${dot(FROM_LMS[1], ['c.x', 'c.y', 'c.z'])},
    ${dot(FROM_LMS[2], ['c.x', 'c.y', 'c.z'])},
  ));
}
`;

/**
 * The shading's gain (ticket 1973, D40 C13): a band term d moves the
 * fill's Oklab lightness by `SHADING_GAIN * d`, hue and chroma kept. It is
 * D40 C13's least-squares fit of that model to the wheel's old shading
 * term (an sRGB offset, the second column of the wheel's first matrix
 * in `@versiera/core/color`, times d) over 720
 * hues by 10 band values; within half a just-noticeable difference of it.
 */
export const SHADING_GAIN = 0.1097;

/**
 * A shading strength of 1 (D58 P8, P9; ticket 2273): the band's weight
 * it stands for, twice the product of the old `complex-field-shading` (1)
 * and `complex-field-shading-contrast` (0.35): strength 1 is twice the
 * complex field's shading before the two were one property (ticket 2674).
 */
export const SHADING_UNIT = 0.7;

/**
 * The least shading exponent a renderer writes (ticket 2273): the
 * profile's `pow(|x|, exponent)` is undefined at 0⁰, so an exponent of 0
 * or below is held here, which is already a hard step between two tones.
 */
export const SHADING_EXPONENT_MIN = 1e-3;

/**
 * The shading step as WGSL (ticket 1973, D40 C13), its names prefixed
 * `prefix` (`dc`, `sf`): `<prefix>_shade(fill, d)` moves the fill's
 * Oklab lightness by `<PREFIX>_SHADING_GAIN * d`, hue and chroma kept.
 * Clamped in, since `cm_toOklab`'s cube root is a pow, and out, since it
 * is a color on a screen. Needs `OKLAB_WGSL`.
 */
export function shadeWgsl(prefix: string): string {
  const P = prefix.toUpperCase();
  return /* wgsl */ `const ${P}_SHADING_GAIN: f32 = ${SHADING_GAIN};
fn ${prefix}_shade(fill: vec3f, d: f32) -> vec3f {
  var lab = cm_toOklab(clamp(fill, vec3f(0.0), vec3f(1.0)));
  lab.x += ${P}_SHADING_GAIN * d;
  return clamp(cm_fromOklab(lab), vec3f(0.0), vec3f(1.0));
}
`;
}

// ---- the same conversions in JavaScript ----

type Rgb = [number, number, number];
const mul = (m: readonly (readonly number[])[], v: readonly number[]): Rgb =>
  m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Rgb;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => {
  const k = Math.max(c, 0);
  return k <= 0.0031308 ? k * 12.92 : 1.055 * k ** (1 / 2.4) - 0.055;
};
/** sRGB (0–1) → Oklab: the JS twin of `cm_toOklab`. */
export const toOklab = (srgb: readonly number[]): Rgb =>
  mul(LMS_TO_LAB, mul(TO_LMS, srgb.map(toLinear)).map(Math.cbrt));
/** Oklab → sRGB, unclamped: the JS twin of `cm_fromOklab`. */
export const fromOklab = (lab: readonly number[]): Rgb =>
  mul(
    FROM_LMS,
    mul(LAB_TO_LMS, lab).map(x => x * x * x)
  ).map(toSrgb) as Rgb;
