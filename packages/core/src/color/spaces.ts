/**
 * Color-space conversions (D40 C2, C10): encoded sRGB, linear-light
 * sRGB, Oklab and OKLCh, CIE XYZ (D65 and D50), CIE Lab and LCh, HSL,
 * HWB and Display P3.
 *
 * Every conversion takes and returns out-of-range values (D40 C4: a
 * color is clamped to sRGB once, when it is drawn). The sRGB transfer
 * curve is extended by symmetry, as CSS Color 4 does, and the Oklab cube
 * root is `Math.cbrt`, which takes a negative number.
 *
 * Each conversion is its own function and each matrix an exported
 * constant, so the WGSL twins (ticket 1312) can be written from the same
 * data and tested against these.
 *
 * Sources of the constants (published values, not ported code):
 * - sRGB and Display P3 → XYZ, the D50 and D65 white points, and the
 *   Bradford adaptation: CSS Color Module Level 4,
 *   https://www.w3.org/TR/css-color-4/ (§ "Sample code for color
 *   conversions" gives the same matrices). The inverses here were
 *   computed from the forward matrices in double precision.
 * - Oklab: Björn Ottosson, https://bottosson.github.io/posts/oklab/
 *   (public domain / MIT). The forward matrices are his; the inverses
 *   were computed from them in double precision, so a round trip is
 *   exact to rounding.
 */

/** Three channels. */
export type Vec3 = readonly [number, number, number];
/** A 3 × 3 matrix, row-major. */
export type Mat3 = readonly [Vec3, Vec3, Vec3];

/** `m · v`. */
export function multiply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

// ---- the sRGB transfer curve ----

/** One encoded sRGB channel to linear light, extended to all reals by symmetry. */
export function srgbToLinear(c: number): number {
  const a = Math.abs(c);
  const linear = a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4);
  return c < 0 ? -linear : linear;
}

/** One linear-light channel to encoded sRGB, extended to all reals by symmetry. */
export function linearToSrgb(c: number): number {
  const a = Math.abs(c);
  const encoded = a <= 0.0031308 ? a * 12.92 : 1.055 * Math.pow(a, 1 / 2.4) - 0.055;
  return c < 0 ? -encoded : encoded;
}

/** Encoded sRGB (or Display P3, which shares the curve) to linear light. */
export function srgbToLinearRgb(c: Vec3): Vec3 {
  return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

/** Linear light to encoded sRGB (or Display P3). */
export function linearRgbToSrgb(c: Vec3): Vec3 {
  return [linearToSrgb(c[0]), linearToSrgb(c[1]), linearToSrgb(c[2])];
}

// ---- Oklab ----

/** Linear sRGB → LMS (Ottosson). */
export const LINEAR_SRGB_TO_LMS: Mat3 = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
/** LMS → linear sRGB: the inverse of `LINEAR_SRGB_TO_LMS`. */
export const LMS_TO_LINEAR_SRGB: Mat3 = [
  [4.076741661347994, -3.3077115904081933, 0.23096992872942784],
  [-1.268438004092176, 2.6097574006633715, -0.34131939631021946],
  [-0.004196086541837046, -0.7034186144594494, 1.7076147009309446],
];
/** Cube-rooted LMS → Oklab (Ottosson). */
export const LMS_TO_OKLAB: Mat3 = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
/** Oklab → cube-rooted LMS: the inverse of `LMS_TO_OKLAB`. */
export const OKLAB_TO_LMS: Mat3 = [
  [0.9999999984505199, 0.39633779217376786, 0.2158037580607588],
  [1.0000000088817607, -0.10556134232365634, -0.0638541747717059],
  [1.000000054672411, -0.08948418209496577, -1.291485537864092],
];

/** Linear sRGB → Oklab. */
export function linearSrgbToOklab(c: Vec3): Vec3 {
  const lms = multiply(LINEAR_SRGB_TO_LMS, c);
  return multiply(LMS_TO_OKLAB, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
}

/** Oklab → linear sRGB. */
export function oklabToLinearSrgb(lab: Vec3): Vec3 {
  const lms = multiply(OKLAB_TO_LMS, lab);
  return multiply(LMS_TO_LINEAR_SRGB, [lms[0] ** 3, lms[1] ** 3, lms[2] ** 3]);
}

/** Encoded sRGB → Oklab. */
export function srgbToOklab(c: Vec3): Vec3 {
  return linearSrgbToOklab(srgbToLinearRgb(c));
}

/** Oklab → encoded sRGB. */
export function oklabToSrgb(lab: Vec3): Vec3 {
  return linearRgbToSrgb(oklabToLinearSrgb(lab));
}

// ---- polar forms ----

/** LCh (or OKLCh) → Lab (or Oklab): the hue in degrees. */
export function lchToLab(lch: Vec3): Vec3 {
  const h = (lch[2] * Math.PI) / 180;
  return [lch[0], lch[1] * Math.cos(h), lch[1] * Math.sin(h)];
}

/** Lab (or Oklab) → LCh (or OKLCh): the hue in degrees, in [0, 360). */
export function labToLch(lab: Vec3): Vec3 {
  const h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  return [lab[0], Math.hypot(lab[1], lab[2]), h < 0 ? h + 360 : h];
}

// ---- CIE XYZ, Lab ----

/** Linear sRGB → XYZ (D65), CSS Color 4. */
export const LINEAR_SRGB_TO_XYZ_D65: Mat3 = [
  [0.4123907992659595, 0.35758433938387796, 0.1804807884018343],
  [0.21263900587151036, 0.7151686787677559, 0.07219231536073371],
  [0.01933081871559185, 0.11919477979462599, 0.9505321522496606],
];
/** XYZ (D65) → linear sRGB: the inverse of `LINEAR_SRGB_TO_XYZ_D65`. */
export const XYZ_D65_TO_LINEAR_SRGB: Mat3 = [
  [3.240969941904521, -1.537383177570093, -0.4986107602930031],
  [-0.9692436362808795, 1.8759675015077204, 0.04155505740717561],
  [0.05563007969699361, -0.20397695888897655, 1.0569715142428784],
];
/** Linear Display P3 → XYZ (D65), CSS Color 4. */
export const LINEAR_P3_TO_XYZ_D65: Mat3 = [
  [0.48657094864821626, 0.26566769316909294, 0.1982172852343625],
  [0.22897456406974884, 0.6917385218365062, 0.079286914093745],
  [0, 0.045113381858902575, 1.0439443689009757],
];
/** Bradford chromatic adaptation, D65 → D50, CSS Color 4. */
export const D65_TO_D50: Mat3 = [
  [1.0479297925449969, 0.022946870601609708, -0.05019226628920527],
  [0.029627808770055993, 0.99043442675388, -0.017073799063418826],
  [-0.009243040646204514, 0.015055191490298145, 0.7518742814281372],
];
/** Bradford chromatic adaptation, D50 → D65: the inverse of `D65_TO_D50`. */
export const D50_TO_D65: Mat3 = [
  [0.955473421488075, -0.023098454948764696, 0.06325924320057073],
  [-0.028369709333863888, 1.0099953980813041, 0.021041441191917327],
  [0.01231401486448199, -0.020507649298898957, 1.330365926242124],
];
/** The D50 white in XYZ, Y = 1 (CSS Color 4: x 0.3457, y 0.3585). */
export const D50_WHITE: Vec3 = [0.9642956764295677, 1, 0.8251046025104602];

/** CIE Lab's ε and κ, as exact rationals (CSS Color 4). */
const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

/** CIE Lab (D50, L in 0–100) → XYZ (D50). */
export function labToXyzD50(lab: Vec3): Vec3 {
  const fy = (lab[0] + 16) / 116;
  const fx = fy + lab[1] / 500;
  const fz = fy - lab[2] / 200;
  const x = fx ** 3 > LAB_EPSILON ? fx ** 3 : (116 * fx - 16) / LAB_KAPPA;
  const y = lab[0] > LAB_KAPPA * LAB_EPSILON ? fy ** 3 : lab[0] / LAB_KAPPA;
  const z = fz ** 3 > LAB_EPSILON ? fz ** 3 : (116 * fz - 16) / LAB_KAPPA;
  return [x * D50_WHITE[0], y * D50_WHITE[1], z * D50_WHITE[2]];
}

/** XYZ (D50) → CIE Lab (D50, L in 0–100). */
export function xyzD50ToLab(xyz: Vec3): Vec3 {
  const f = (t: number) => (t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116);
  const fx = f(xyz[0] / D50_WHITE[0]);
  const fy = f(xyz[1] / D50_WHITE[1]);
  const fz = f(xyz[2] / D50_WHITE[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE Lab (D50) → linear sRGB. */
export function labToLinearSrgb(lab: Vec3): Vec3 {
  return multiply(XYZ_D65_TO_LINEAR_SRGB, multiply(D50_TO_D65, labToXyzD50(lab)));
}

/** Linear sRGB → CIE Lab (D50). */
export function linearSrgbToLab(c: Vec3): Vec3 {
  return xyzD50ToLab(multiply(D65_TO_D50, multiply(LINEAR_SRGB_TO_XYZ_D65, c)));
}

/** Linear Display P3 → linear sRGB. */
export function linearP3ToLinearSrgb(c: Vec3): Vec3 {
  return multiply(XYZ_D65_TO_LINEAR_SRGB, multiply(LINEAR_P3_TO_XYZ_D65, c));
}

// ---- HSL, HWB ----

/**
 * HSL → encoded sRGB: the hue in degrees (any real; it wraps),
 * saturation and lightness in 0–1.
 */
export function hslToSrgb(hsl: Vec3): Vec3 {
  const h = (((hsl[0] % 360) + 360) % 360) / 30;
  const [, s, l] = hsl;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

/**
 * HWB → encoded sRGB: the hue in degrees, whiteness and blackness in
 * 0–1. When whiteness + blackness is 1 or more, both are scaled to sum
 * to 1 and the result is a gray.
 */
export function hwbToSrgb(hwb: Vec3): Vec3 {
  const [h, w, b] = hwb;
  if (w + b >= 1) {
    const gray = w / (w + b);
    return [gray, gray, gray];
  }
  const pure = hslToSrgb([h, 1, 0.5]);
  return [pure[0] * (1 - w - b) + w, pure[1] * (1 - w - b) + w, pure[2] * (1 - w - b) + w];
}
