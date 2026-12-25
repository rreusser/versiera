/**
 * Real domains and range rules of the extended functions (ADR D30 §1,
 * ticket 0209).
 *
 * `EXTENDED_DOMAINS` says where each real algorithm gives the ℂ-correct
 * value; a function not listed is total on ℝ. `nonRealOutside` is `true`
 * only where the value off the domain is non-real (or non-finite) and
 * stdlib returns `NaN` (or the same non-finite value) there; where the
 * function has a value at some points off the domain (`beta` at some poles
 * of Γ), or where that is unproven, it is `false`.
 * `auditRealDomains` checks every entry against the implementation (the
 * test in `test/domains.test.ts`).
 *
 * `EXTENDED_RANGES` are constraint rules (tickets 0225, 0209): the range
 * of a function's double-precision results over its arguments' ranges.
 */

import type { Constraint, Range, RealDomain } from '@versiera/mathlib';
import {
  createConstraint,
  exceptPointDomain,
  interval,
  intervalDomain,
  isPurelyReal,
  monotoneRange,
  poleDomain,
  pointRange,
  realConstraint,
  realDomainStatus,
  realPoint,
  unboundedConstraint,
  unionDomain,
} from '@versiera/mathlib';
import { EINV_HI, lambertW0 } from './numerics/lambertw.js';
import { erfiReal } from './numerics/faddeeva.js';

/** Each argument of `beta` off the poles of Γ. */
const BETA_DOMAIN: RealDomain = (() => {
  const off = poleDomain(false).test!;
  return {
    nonRealOutside: false,
    description: 'a, b ∉ {0, −1, −2, …}',
    isolated: () => true,
    test: args => {
      const each = [off([args[0]]), off([args[1]])];
      if (each.includes('outside')) return 'outside';
      return each.every(s => s === 'inside') ? 'inside' : 'maybe';
    },
  };
})();

/** Integer arguments, each at least its `least`; another is not computed (NaN). */
function integersFrom(least: readonly number[], description: string): RealDomain {
  return {
    nonRealOutside: false,
    description,
    test: args => {
      const points = least.map((_, j) => realPoint(args[j]));
      if (points.some(p => p === undefined)) return 'maybe';
      return points.every((p, j) => Number.isInteger(p) && p! >= least[j]) ? 'inside' : 'outside';
    },
  };
}

/**
 * `(n, x)` with n an integer and x in the ranges `x` (all of ℝ for null):
 * the integer-order Bessel functions (ticket 1101). An order known to be a
 * whole number (a literal, or a sum's index) is inside. With `nonnegative`
 * (the spherical Bessel functions and the Legendre polynomials) a negative
 * order is outside, and only a known order is inside.
 */
function integerOrderDomain(
  x: Range[] | null,
  description: string,
  nonnegative = false
): RealDomain {
  const argument = x ? intervalDomain(x, false) : null;
  const orderStatus = (n: Constraint): 'inside' | 'outside' | 'maybe' => {
    if (!n || !isPurelyReal(n)) return 'maybe';
    const p = realPoint(n);
    if (p !== undefined)
      return Number.isInteger(p) && (p >= 0 || !nonnegative) ? 'inside' : 'outside';
    return n.integer && !nonnegative ? 'inside' : 'maybe';
  };
  return {
    nonRealOutside: false,
    description,
    // A pole at 0 alone, at an order that is computed.
    isolated: ([n]) => x === NONZERO && orderStatus(n) === 'inside',
    test: ([n, a]) => {
      const order = orderStatus(n);
      if (order === 'outside' || !n || !isPurelyReal(n)) return order;
      const arg = argument
        ? realDomainStatus(argument, [a])
        : a && isPurelyReal(a)
          ? 'inside'
          : 'maybe';
      if (arg === 'outside') return 'outside';
      return order === 'inside' && arg === 'inside' ? 'inside' : 'maybe';
    },
  };
}
const POSITIVE = interval(0, false, Infinity, false);
const NONZERO = [interval(-Infinity, false, 0, false), POSITIVE];

export const EXTENDED_DOMAINS: Readonly<Record<string, RealDomain>> = {
  // Y₀ and Y₁ are −∞ at 0 and non-real for x < 0.
  bessely0: intervalDomain([POSITIVE], true),
  bessely1: intervalDomain([POSITIVE], true),
  // Ci(0) is −∞; Ci(x) for x < 0 is Ci(|x|) + iπ (ticket 0446).
  ci: intervalDomain([POSITIVE], true),
  // K(m) is real for m < 1, +∞ at 1, non-real for m > 1.
  ellipk: intervalDomain([interval(-Infinity, false, 1, false)], true),
  // E(m) is real for m ≤ 1 (E(1) = 1), non-real for m > 1.
  ellipe: intervalDomain([interval(-Infinity, false, 1, true)], true),
  // spence(x) = Li₂(1 − x): real for x ≥ 0, non-real for x < 0.
  spence: intervalDomain([interval(0, true, Infinity, false)], true),
  // Poles at 0, −1, −2, …: gamma is ±∞ or NaN there, so the drop rule's
  // NaN is not guaranteed; digamma and trigamma give NaN at each pole.
  gamma: poleDomain(false),
  digamma: poleDomain(true),
  trigamma: poleDomain(true),
  // stdlib's zeta(1) is NaN (the pole); its complex signature is unproven there.
  riemannZeta: { ...exceptPointDomain(1, false), description: 's ≠ 1' },
  // Γ(a) and Γ(b) have their poles; B is finite at some of them (ticket 2598).
  beta: BETA_DOMAIN,
  // Lambert W (ticket 1104): W₀ is real from the branch point −1/e on, W₋₁
  // on [−1/e, 0) (−∞ at 0); both are non-real elsewhere. The endpoint is
  // the f64 nearest −1/e, just below it, where both kernels give −1.
  lambertW: unionDomain([interval(-EINV_HI, true, Infinity, false)], true, '[−1/e, ∞)'),
  lambertWm1: unionDomain([interval(-EINV_HI, true, 0, false)], true, '[−1/e, 0)'),
  // The integer-order Bessel family (ticket 1101): another order is
  // real for x > 0 but not computed (NaN); Y and K are −∞, +∞ at 0 and
  // non-real for x < 0.
  besselj: integerOrderDomain(null, 'integer n, x ∈ ℝ'),
  besseli: integerOrderDomain(null, 'integer n, x ∈ ℝ'),
  bessely: integerOrderDomain([POSITIVE], 'integer n, x > 0'),
  besselk: integerOrderDomain([POSITIVE], 'integer n, x > 0'),
  // The spherical ones (ticket 1105): orders n ≥ 0; y and k are real on
  // both sides of 0 (no cut) and −∞, +∞ there.
  sphericalbesselj: integerOrderDomain(null, 'integer n ≥ 0, x ∈ ℝ', true),
  sphericalbesseli: integerOrderDomain(null, 'integer n ≥ 0, x ∈ ℝ', true),
  sphericalbessely: integerOrderDomain(NONZERO, 'integer n ≥ 0, x ≠ 0', true),
  sphericalbesselk: integerOrderDomain(NONZERO, 'integer n ≥ 0, x ≠ 0', true),
  // Legendre polynomials (ticket 1111): integer degrees l ≥ 0.
  legendrep: integerOrderDomain(null, 'integer l ≥ 0, x ∈ ℝ', true),
  // Zeros (ticket 1217): computed for integers only.
  besseljzero: integersFrom([0, 1], 'integers n ≥ 0, k ≥ 1'),
  besseljprimezero: integersFrom([0, 1], 'integers n ≥ 0, k ≥ 1'),
  besselyzero: integersFrom([0, 1], 'integers n ≥ 0, k ≥ 1'),
  besselyprimezero: integersFrom([0, 1], 'integers n ≥ 0, k ≥ 1'),
  airyaizero: integersFrom([1], 'integer n ≥ 1'),
  airyaiprimezero: integersFrom([1], 'integer n ≥ 1'),
  airybizero: integersFrom([1], 'integer n ≥ 1'),
  airybiprimezero: integersFrom([1], 'integer n ≥ 1'),
};

type ConstraintRule = (args: Constraint[]) => Constraint;

/** A rule over one real argument, only where it is inside the function's domain. */
function insideRule(name: string, f: (a: Constraint) => Constraint): ConstraintRule {
  return ([a]) =>
    a && isPurelyReal(a) && realDomainStatus(EXTENDED_DOMAINS[name], [a]) === 'inside'
      ? f(a)
      : unboundedConstraint();
}

/**
 * An increasing function over its real domain, with closed finite
 * endpoints: double rounding can reach an open end.
 */
function increasing(name: string, fn: (x: number) => number): ConstraintRule {
  return insideRule(name, a => createConstraint(monotoneRange(a.real, fn), pointRange(0)));
}

/** A real range that holds for every real argument. */
function bounded(min: number, max: number): ConstraintRule {
  return ([a]) =>
    a && isPurelyReal(a) ? realConstraint(min, true, max, true) : unboundedConstraint();
}

export const EXTENDED_RANGES: Readonly<Record<string, ConstraintRule>> = {
  erf: bounded(-1, 1),
  erfc: bounded(0, 2),
  // Ticket 1130: both total on ℝ. erfi increases; |F| ≤ F(0.9241…) = 0.5410442246…
  erfi: increasing('erfi', erfiReal),
  dawson: bounded(-0.54104422463519, 0.54104422463519),
  // |J₀| ≤ 1 and |J₁| ≤ 1 on ℝ.
  besselj0: bounded(-1, 1),
  besselj1: bounded(-1, 1),
  lambertW: increasing('lambertW', lambertW0),
};
