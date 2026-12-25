/**
 * Legendre polynomials P_l(x) of integer degree l ≥ 0, real x (ticket
 * 1111). A plain kernel with no Versiera imports: JS (f64) and the same
 * algorithm as WGSL (f32) source (`LEGENDRE_WGSL`). `../legendre.ts`
 * registers it.
 *
 * Written for Versiera from Bonnet's recurrence (DLMF 18.9.1 with the
 * coefficients of 18.9.2, P₀ = 1, P₁ = x):
 *
 *   (k + 1) P_{k+1}(x) = (2k + 1) x P_k(x) − k P_{k−1}(x),
 *
 * run upward. It is stable for every real x: on [−1, 1] the rounding grows
 * at most like l (|P_l| ≤ 1 there), and outside P_l is the dominant
 * solution. A negative or non-integer degree is NaN.
 *
 * Accuracy, against mpmath (`test/numerics/legendre-reference.json`, made
 * by `legendre-reference.py` beside it), measured in
 * `test/numerics/legendre.test.ts` as |P − P_ref| / max(1, |P_ref|):
 * JS (f64) ≤ 3e-14 (l roundings at l = 60 outside [−1, 1]), WGSL (f32)
 * ≤ 4e-6, for l ≤ 60 and |x| ≤ 3 (where f32 does not overflow).
 *
 * Cost: l steps, a runtime loop bound in WGSL, so the degree can be a
 * slider or a sum's index without a rebuild.
 */

/** The largest degree computed: a pixel of a field runs a step for each. */
export const MAX_DEGREE = 10000;

/** P_l(x) for an integer l from 0 to `MAX_DEGREE`; NaN for any other degree. */
export function legendrep(l: number, x: number): number {
  if (!(Number.isInteger(l) && l >= 0 && l <= MAX_DEGREE)) return NaN;
  if (l === 0) return 1;
  let lo = 1;
  let hi = x;
  for (let k = 1; k < l; k++) {
    const next = ((2 * k + 1) * x * hi - k * lo) / (k + 1);
    lo = hi;
    hi = next;
  }
  return hi;
}

/** The WGSL helper: `fn ext_legendrep(l: f32, x: f32) -> f32`. */
export const LEGENDRE_WGSL = {
  name: 'ext_legendrep',
  wgsl: `fn ext_legendrep(l: f32, x: f32) -> f32 {
  if (l < 0.0 || l != floor(l) || l > ${MAX_DEGREE}.0) { let z = x - x; return z / z; }
  if (l == 0.0) { return 1.0; }
  var lo = 1.0;
  var hi = x;
  for (var i = 1; i < ${MAX_DEGREE}; i = i + 1) {
    let k = f32(i);
    if (k >= l) { break; }
    let next = ((2.0 * k + 1.0) * x * hi - k * lo) / (k + 1.0);
    lo = hi;
    hi = next;
  }
  return hi;
}`,
};
