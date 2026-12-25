/**
 * Small complex-arithmetic helpers for the kernels in `numerics/`
 * (ticket 1098). A complex number is an `[re, im]` pair. Nothing here
 * knows about Versiera: the folder can be lifted out on its own.
 *
 * `csqrt` follows C99 Annex G (Kahan): Re ≥ 0, the branch cut on the
 * negative real axis, the sign of a zero imaginary part picking the
 * side. `CX_ABS_WGSL` and `CX_SQRT_WGSL` are its f32 twins; WGSL has no
 * reliable signed zero, so on the cut they take the upper side.
 */

export type Complex = [number, number];

/** `true` for −0 and negative numbers. */
export function signbit(x: number): boolean {
  return x < 0 || Object.is(x, -0);
}

/** |mag| with the sign of `sign` (−0 counts as negative). */
export function copysign(mag: number, sign: number): number {
  return signbit(sign) ? -Math.abs(mag) : Math.abs(mag);
}

/** Above this, |x| + |z| may overflow; scale first. */
const LARGE = 2 ** 1000;

/**
 * Principal square root, Re ≥ 0. t = √((|x| + |z|)/2) is divided into
 * the other part, so neither part cancels.
 */
export function csqrt(x: number, y: number): Complex {
  if (y === Infinity || y === -Infinity) return [Infinity, y];
  if (x === 0 && y === 0) return [0, y];
  const big = Math.max(Math.abs(x), Math.abs(y));
  if (big > LARGE && big < Infinity) {
    const [a, b] = csqrt(x / 4, y / 4);
    return [2 * a, 2 * b];
  }
  const t = Math.sqrt((Math.abs(x) + Math.hypot(x, y)) / 2);
  if (x >= 0) return [t, y / (2 * t)];
  return [Math.abs(y) / (2 * t), copysign(t, y)];
}

/** Overflow-safe |z| in f32 (WGSL `length` squares its components). */
export const CX_ABS_WGSL = `fn cx_abs(z: vec2<f32>) -> f32 {
  let m = max(abs(z.x), abs(z.y));
  if (m == 0.0) { return 0.0; }
  let a = z.x / m;
  let b = z.y / m;
  return m * sqrt(a * a + b * b);
}`;

/** Principal √z in f32; on the negative real axis, the upper side (+i). */
export const CX_SQRT_WGSL = `fn cx_sqrt(z: vec2<f32>) -> vec2<f32> {
  if (z.x == 0.0 && z.y == 0.0) { return vec2<f32>(0.0, 0.0); }
  let t = sqrt(0.5 * abs(z.x) + 0.5 * cx_abs(z));
  if (z.x >= 0.0) { return vec2<f32>(t, z.y / (2.0 * t)); }
  return vec2<f32>(abs(z.y) / (2.0 * t), select(t, -t, z.y < 0.0));
}`;
