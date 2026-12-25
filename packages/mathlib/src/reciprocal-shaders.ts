/**
 * The WGSL of `reciprocal.ts` (ticket 2799). Apart from it, and importing
 * nothing, so that the helper tables of `real-shaders.ts` and
 * `complex-functions.ts` can hold these.
 */

/** The real helpers, by name; `real-shaders.ts` adds them to its own. */
export const RECIPROCAL_REAL_WGSL: Readonly<Record<string, string>> = {
  // 2h² / (1 + h⁴), h = exp(−|x|/2): no overflow, and no subnormal
  // intermediate while sech itself is normal (to |x| = 88.03).
  real_sech: `fn real_sech(x: f32) -> f32 {
  let h = real_exp(-0.5 * abs(x));
  let h2 = h * h;
  return (2.0 * h) * h / (1.0 + h2 * h2);
}`,
  real_csch: `fn real_csch(x: f32) -> f32 {
  return 1.0 / real_sinh(x);
}`,
  // √(1 + sinh²x) / sinh x, accurate near 0 where 1 / tanh(x) inherits the
  // built-in's cancellation; ±1 past 9.5, where it is ±1 in f32 (and
  // sinh² would overflow past 44).
  real_coth: `fn real_coth(x: f32) -> f32 {
  if (abs(x) > 9.5) { return sign(x); }
  let s = real_sinh(x);
  return sqrt(1.0 + s * s) / s;
}`,
  real_asech: `fn real_asech(x: f32) -> f32 {
  let s = sqrt((1.0 - x) * (1.0 + x));
  return real_log1p((1.0 - x + s) / x);
}`,
  real_acsch: `fn real_acsch(x: f32) -> f32 {
  return real_asinh(1.0 / x);
}`,
  real_acoth: `fn real_acoth(x: f32) -> f32 {
  return sign(x) * 0.5 * real_log1p(2.0 / (abs(x) - 1.0));
}`,
  // The argument of sin is reduced to [−1, 1) first, exactly, so πx
  // keeps its phase for large x. Under 1e-4, 1 is sinc to f32, and a
  // device may take the sine of a tiny number for 0.
  real_sinc: `fn real_sinc(x: f32) -> f32 {
  if (abs(x) < 1.0e-4) { return 1.0; }
  let r = x - 2.0 * floor(0.5 * x + 0.5);
  return sin(3.141592653589793 * r) / (3.141592653589793 * x);
}`,
};

export const RECIPROCAL_REAL_WGSL_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  real_sech: ['real_exp'],
  real_csch: ['real_sinh'],
  real_coth: ['real_sinh'],
  real_asech: ['real_log1p'],
  real_acsch: ['real_asinh'],
  real_acoth: ['real_log1p'],
};

/**
 * An inverse whose cut is on the real axis: WGSL keeps no sign of zero,
 * so a z on the axis takes the value below f's cut by conjugation, as the
 * JavaScript in `reciprocal.ts` does by 1/z = 1/x − 0i. Im w is
 * also 0 where −y/|z|² underflows; then the side is that of −y.
 */
const onRealCut = (name: string, f: string): string => `fn ${name}(z: vec2<f32>) -> vec2<f32> {
  let w = crecip(z);
  if (w.y == 0.0) {
    let r = ${f}(vec2<f32>(w.x, 0.0));
    return vec2<f32>(r.x, select(-r.y, r.y, z.y < 0.0));
  }
  return ${f}(w);
}`;

/** The complex helpers, by name; `complex-functions.ts`'s closure reads them. */
export const RECIPROCAL_COMPLEX_WGSL: Readonly<Record<string, string>> = {
  // 1/z, scaled so that no square overflows.
  crecip: `fn crecip(z: vec2<f32>) -> vec2<f32> {
  let m = max(abs(z.x), abs(z.y));
  let a = z.x / m;
  let b = z.y / m;
  let d = (a * a + b * b) * m;
  return vec2<f32>(a / d, -b / d);
}`,
  csech: `fn csech(z: vec2<f32>) -> vec2<f32> {
  if (abs(z.x) < 9.0) { return crecip(ccosh(z)); }
  let e = 2.0 * real_exp(-abs(z.x));
  return vec2<f32>(e * cos(z.y), -sign(z.x) * e * sin(z.y));
}`,
  ccsch: `fn ccsch(z: vec2<f32>) -> vec2<f32> {
  if (abs(z.x) < 9.0) { return crecip(csinh(z)); }
  let e = 2.0 * real_exp(-abs(z.x));
  return vec2<f32>(sign(z.x) * e * cos(z.y), -e * sin(z.y));
}`,
  ccoth: `fn ccoth(z: vec2<f32>) -> vec2<f32> {
  return crecip(ctanh(z));
}`,
  csec: `fn csec(z: vec2<f32>) -> vec2<f32> {
  return csech(vec2<f32>(-z.y, z.x));
}`,
  ccsc: `fn ccsc(z: vec2<f32>) -> vec2<f32> {
  let h = ccsch(vec2<f32>(-z.y, z.x));
  return vec2<f32>(-h.y, h.x);
}`,
  ccot: `fn ccot(z: vec2<f32>) -> vec2<f32> {
  return crecip(ctan(z));
}`,
  casec: onRealCut('casec', 'cacos'),
  cacsc: onRealCut('cacsc', 'casin'),
  cacot: `fn cacot(z: vec2<f32>) -> vec2<f32> {
  if (z.x == 0.0 && z.y == 0.0) { return vec2<f32>(1.5707963267948966, 0.0); }
  return catan(crecip(z));
}`,
  casech: onRealCut('casech', 'cacosh'),
  cacsch: `fn cacsch(z: vec2<f32>) -> vec2<f32> {
  return casinh(crecip(z));
}`,
  // At 0 both parts of 1/z are infinite.
  cacoth: `fn cacoth(z: vec2<f32>) -> vec2<f32> {
  if (z.x == 0.0 && z.y == 0.0) { return vec2<f32>(0.0, 1.5707963267948966); }
  let w = crecip(z);
  if (w.y == 0.0) {
    let r = catanh(vec2<f32>(w.x, 0.0));
    return vec2<f32>(r.x, select(-r.y, r.y, z.y < 0.0));
  }
  return catanh(w);
}`,
  // Reduced to the nearest integer, so that the zeros keep their digits.
  // sin overflows, and with it this, at |Im z| ≈ 28.
  csinc: `fn csinc(z: vec2<f32>) -> vec2<f32> {
  if (max(abs(z.x), abs(z.y)) < 1.0e-4) { return vec2<f32>(1.0, 0.0); }
  let n = floor(z.x + 0.5);
  let odd = n - 2.0 * floor(0.5 * n);
  let s = (1.0 - 2.0 * odd) * csin(vec2<f32>(3.141592653589793 * (z.x - n), 3.141592653589793 * z.y));
  let q = crecip(vec2<f32>(3.141592653589793 * z.x, 3.141592653589793 * z.y));
  return vec2<f32>(s.x * q.x - s.y * q.y, s.x * q.y + s.y * q.x);
}`,
};

export const RECIPROCAL_COMPLEX_WGSL_DEPENDENCIES: Readonly<Record<string, string[]>> = {
  csech: ['crecip', 'ccosh', 'real_exp'],
  ccsch: ['crecip', 'csinh', 'real_exp'],
  ccoth: ['crecip', 'ctanh'],
  csec: ['csech'],
  ccsc: ['ccsch'],
  ccot: ['crecip', 'ctan'],
  casec: ['crecip', 'cacos'],
  cacsc: ['crecip', 'casin'],
  cacot: ['crecip', 'catan'],
  casech: ['crecip', 'cacosh'],
  cacsch: ['crecip', 'casinh'],
  cacoth: ['crecip', 'catanh'],
  csinc: ['crecip', 'csin'],
};
