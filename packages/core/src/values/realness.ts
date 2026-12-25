/**
 * The per-sample realness test (ADR D30 §4, P1). `analysis/realness.ts`
 * re-exports it with the rest of realness; it sits here so that the CAS,
 * which may not read the analysis layer, folds a comparison of literals
 * as a drawing compares (ticket 0575).
 */

/**
 * The relative tolerance of the per-sample realness test, per target
 * (D30 P1): 1e-9 in f64 JavaScript, 1e-4 in f32 WGSL.
 */
export const REALNESS_TOLERANCE = { js: 1e-9, wgsl: 1e-4 } as const;

/**
 * The per-sample test (D30 §4): a sample `re + im·i` is real when `re` is
 * finite and `|im| ≤ τ·|re|`. So rounding noise is real (`exp(log(-2))`
 * is `-2 + 2.4e-16i`), a value with `re = 0` and `im ≠ 0` is not, and no
 * tolerance accepts a genuinely non-real value at any scale
 * (`sqrt(-1e-24)`). `NaN` in either part is not real.
 */
export function isRealSample(re: number, im: number, tau: number = REALNESS_TOLERANCE.js): boolean {
  return Number.isFinite(re) && Math.abs(im) <= tau * Math.abs(re);
}

/** A sample's drawn value: its real part where it is real, otherwise `NaN` (not drawn). */
export function realSample(re: number, im: number, tau: number = REALNESS_TOLERANCE.js): number {
  return isRealSample(re, im, tau) ? re : NaN;
}
