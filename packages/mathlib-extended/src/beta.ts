/**
 * B(a, b) = Γ(a) Γ(b) / Γ(a + b) for real a and b, negative ones too
 * (ticket 2598). stdlib's `beta` computes a, b ≥ 0; Γ(x) Γ(1 − x) =
 * π / sin(πx) turns the rest into that, so nothing over- or underflows
 * where B does not. `BETA` in `shaders.ts` is the same in WGSL.
 */

import betaPositive from '@stdlib/math/base/special/beta';
import sinpi from '@stdlib/math/base/special/sinpi';

export function beta(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (!(lo < 0)) return betaPositive(a, b);
  if (hi === 1) return 1 / lo;
  const s = a + b;
  if (hi <= 0) {
    const sines = sinpi(lo) * sinpi(hi);
    return (Math.PI * sinpi(s)) / (sines * (1 - s) * betaPositive(1 - lo, 1 - hi));
  }
  if (s > 0) return Math.PI / (sinpi(lo) * hi * betaPositive(1 - lo, s));
  // At a whole `hi` the sines' ratio is ±1 at every `lo`, the poles of Γ included.
  const ratio = Number.isInteger(hi) ? (hi % 2 === 0 ? 1 : -1) : sinpi(s) / sinpi(lo);
  return ratio * betaPositive(hi, 1 - s);
}
