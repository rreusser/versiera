/**
 * Real domains and strict positions as data (ADR D30 §1–§2, ticket 0209).
 *
 * A real signature declares `realDomain`: where its real algorithm gives
 * the ℂ-correct value. A complex signature may declare `strict`: where a
 * non-real argument forces a non-real result. This module reads those
 * declarations (`realDomainStatus`, `describeRealDomain`,
 * `realDomainGuard`, `isStrictAt`), builds the common shapes of domain
 * (`intervalDomain`, `unionDomain`, `POW_DOMAIN`, …), and checks every
 * declaration against the implementation by sampling
 * (`auditRealDomains`).
 *
 * Nothing selects an algorithm from this yet: that is ticket 0211.
 */

import type {
  CompilationTarget,
  DomainStatus,
  OperationSignature,
  RealDomain,
  StrictRule,
} from './operation.js';
import type { OperationRegistry } from './operation-registry.js';
import {
  createRange,
  getPointValue,
  isPointRange,
  isIntegerValued,
  isPurelyReal,
  realLiteralConstraint,
  type Bound,
  type Constraint,
  type Range,
} from './constraints.js';

// ─── Ranges ──────────────────────────────────────────────────────────

/** The bound is a number (an interval arithmetic result can be NaN). */
function sound(r: Range): boolean {
  return !Number.isNaN(r.min.value) && !Number.isNaN(r.max.value);
}

/** `a`'s lower bound is at or above `d`'s. */
function lowerWithin(a: Bound, d: Bound): boolean {
  return a.value > d.value || (a.value === d.value && (d.inclusive || !a.inclusive));
}

/** `a`'s upper bound is at or below `d`'s. */
function upperWithin(a: Bound, d: Bound): boolean {
  return a.value < d.value || (a.value === d.value && (d.inclusive || !a.inclusive));
}

/** Every number in `a` is in `d`. */
export function rangeWithin(a: Range, d: Range): boolean {
  return lowerWithin(a.min, d.min) && upperWithin(a.max, d.max);
}

/** No number is in both `a` and `d`. */
export function rangesDisjoint(a: Range, d: Range): boolean {
  const below = (hi: Bound, lo: Bound) =>
    hi.value < lo.value || (hi.value === lo.value && !(hi.inclusive && lo.inclusive));
  return below(a.max, d.min) || below(d.max, a.min);
}

/** The real range of a purely real, sound constraint; otherwise null. */
function realRangeOf(c: Constraint | undefined): Range | null {
  if (!c || !isPurelyReal(c) || !sound(c.real)) return null;
  return c.real;
}

/** The value of a constraint that is one real point; otherwise undefined. */
export function realPoint(c: Constraint | undefined): number | undefined {
  const r = realRangeOf(c);
  return r && isPointRange(r) ? getPointValue(r) : undefined;
}

// ─── Reading a declaration ───────────────────────────────────────────

/**
 * Where `args` lie against `domain`. An absent domain is all of ℝ, so
 * every real argument is inside it. A non-real or unsound constraint
 * makes the answer `maybe` (unless another argument is wholly outside).
 */
export function realDomainStatus(
  domain: RealDomain | undefined,
  args: readonly Constraint[]
): DomainStatus {
  if (!domain) return args.every(a => realRangeOf(a)) ? 'inside' : 'maybe';
  if (domain.test) return domain.test(args);
  const ranges = domain.args ?? [];
  let inside = true;
  for (let i = 0; i < args.length; i++) {
    const r = realRangeOf(args[i]);
    const d = ranges[i];
    if (!d) {
      if (!r) inside = false;
      continue;
    }
    if (!r) {
      inside = false;
      continue;
    }
    if (rangesDisjoint(r, d)) return 'outside';
    if (!rangeWithin(r, d)) inside = false;
  }
  return inside ? 'inside' : 'maybe';
}

function formatNumber(v: number): string {
  if (v === Infinity) return '∞';
  if (v === -Infinity) return '−∞';
  return v < 0 ? `−${-v}` : String(v);
}

/** `[0, ∞)`, `(−1, 1)`, or `ℝ` for the whole line. */
export function formatRange(r: Range): string {
  if (r.min.value === -Infinity && r.max.value === Infinity) return 'ℝ';
  const open = r.min.inclusive ? '[' : '(';
  const close = r.max.inclusive ? ']' : ')';
  return `${open}${formatNumber(r.min.value)}, ${formatNumber(r.max.value)}${close}`;
}

/**
 * How the function reference writes a signature's real domain: its
 * `description`, its intervals (`(0, ∞) × (0, ∞)`), or `ℝ` (`ℝ²`) when
 * it declares none.
 */
export function describeRealDomain(domain: RealDomain | undefined, arity: number): string {
  if (!domain) return arity === 1 ? 'ℝ' : `ℝ${arity === 2 ? '²' : `^${arity}`}`;
  if (domain.description) return domain.description;
  if (domain.args) return domain.args.map(formatRange).join(' × ');
  return '?';
}

/** A number as `target` writes a float literal. */
function literal(v: number, target: CompilationTarget): string {
  if (target !== 'wgsl') return String(v);
  const s = String(v);
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

/**
 * The in-domain test as code over the emitted `args` (D30 §6): the
 * declared `guard`, or one derived from `args` intervals
 * (`((x) >= 0.0)`). `null` when the domain has neither, or is all of ℝ.
 */
export function realDomainGuard(
  domain: RealDomain | undefined,
  target: CompilationTarget,
  args: readonly string[]
): string | null {
  if (!domain) return null;
  const declared = domain.guard?.[target];
  if (declared) return declared(...args);
  if (!domain.args) return null;
  const terms = domain.args.flatMap((r, i) => rangeTests(r, target, args[i]));
  if (terms.length === 0) return null;
  return `(${terms.join(' && ')})`;
}

/** The comparisons that put `arg` in `r`, none for all of ℝ. */
function rangeTests(r: Range, target: CompilationTarget, arg: string): string[] {
  const x = `(${arg})`;
  return [
    ...(Number.isFinite(r.min.value)
      ? [`${x} ${r.min.inclusive ? '>=' : '>'} ${literal(r.min.value, target)}`]
      : []),
    ...(Number.isFinite(r.max.value)
      ? [`${x} ${r.max.inclusive ? '<=' : '<'} ${literal(r.max.value, target)}`]
      : []),
  ];
}

/** Whether argument `position` of `signature` is strict (D30 §2) given `args`. */
export function isStrictAt(
  signature: OperationSignature,
  position: number,
  args: readonly Constraint[]
): boolean {
  return signature.strict?.(position, args) ?? false;
}

// ─── Building a declaration ──────────────────────────────────────────

/** `[min, max]`, with each end open or closed. */
export function interval(
  min: number,
  minInclusive: boolean,
  max: number,
  maxInclusive: boolean
): Range {
  return createRange(min, minInclusive, max, maxInclusive);
}

/** A domain that is a product of intervals, one per argument. */
export function intervalDomain(args: readonly Range[], nonRealOutside: boolean): RealDomain {
  return { args, nonRealOutside };
}

/**
 * A one-argument domain that is a union of disjoint intervals
 * (`|x| ≥ 1`). Inside when the argument lies in one of them, outside
 * when it meets none.
 */
export function unionDomain(
  ranges: readonly Range[],
  nonRealOutside: boolean,
  description = ranges.map(formatRange).join(' ∪ ')
): RealDomain {
  const guard = (target: CompilationTarget) => (x: string) =>
    `(${ranges.map(r => `(${rangeTests(r, target, x).join(' && ')})`).join(' || ')})`;
  return {
    nonRealOutside,
    description,
    guard: {
      'js-eval': guard('js-eval'),
      'js-runtime': guard('js-runtime'),
      wgsl: guard('wgsl'),
    },
    test: ([a]) => {
      const r = realRangeOf(a);
      if (!r) return 'maybe';
      if (ranges.some(d => rangeWithin(r, d))) return 'inside';
      if (ranges.every(d => rangesDisjoint(r, d))) return 'outside';
      return 'maybe';
    },
  };
}

/** The real numbers except one point (`riemannZeta`'s pole at 1). */
export function exceptPointDomain(point: number, nonRealOutside: boolean): RealDomain {
  return {
    nonRealOutside,
    description: `x ≠ ${formatNumber(point)}`,
    isolated: () => true,
    test: ([a]) => {
      const r = realRangeOf(a);
      if (!r) return 'maybe';
      const p = createRange(point, true, point, true);
      if (rangesDisjoint(r, p)) return 'inside';
      return isPointRange(r) ? 'outside' : 'maybe';
    },
  };
}

/**
 * The real numbers except the non-positive integers 0, −1, −2, …: the
 * poles of `gamma`, `digamma` and `trigamma`.
 */
export function poleDomain(nonRealOutside: boolean): RealDomain {
  return {
    nonRealOutside,
    description: 'x ∉ {0, −1, −2, …}',
    isolated: () => true,
    test: ([a]) => {
      const r = realRangeOf(a);
      if (!r) return 'maybe';
      // The first integer the range contains.
      const first = r.min.inclusive ? Math.ceil(r.min.value) : Math.floor(r.min.value) + 1;
      if (first > 0) return 'inside';
      const reaches = first < r.max.value || (first === r.max.value && r.max.inclusive);
      if (!reaches) return 'inside';
      return isPointRange(r) ? 'outside' : 'maybe';
    },
  };
}

/** Every argument an integer (`gcd`, `lcm`). */
export const INTEGER_ARGS_DOMAIN: RealDomain = {
  nonRealOutside: false,
  description: 'integers',
  test: args => {
    const points = args.map(realPoint);
    if (points.some(p => p !== undefined && !Number.isInteger(p))) return 'outside';
    return points.every(p => p !== undefined) ? 'inside' : 'maybe';
  },
};

/**
 * Whether one argument is a whole number (an integer, `≥ 0` when
 * `nonnegative`): a point decides it, as does a range that is
 * integer-valued (a `sum`'s index) or wholly negative; else `maybe`.
 */
function wholeStatus(c: Constraint | undefined, nonnegative: boolean): DomainStatus {
  const r = realRangeOf(c);
  if (!c || !r) return 'maybe';
  const p = realPoint(c);
  if (p !== undefined) {
    return Number.isInteger(p) && (!nonnegative || p >= 0) ? 'inside' : 'outside';
  }
  if (nonnegative && (r.max.value < 0 || (r.max.value === 0 && !r.max.inclusive))) {
    return 'outside';
  }
  return isIntegerValued(c) && (!nonnegative || r.min.value >= 0) ? 'inside' : 'maybe';
}

/** `outside` if any is, `inside` if all are, else `maybe`. */
function allStatus(statuses: readonly DomainStatus[]): DomainStatus {
  if (statuses.includes('outside')) return 'outside';
  return statuses.every(s => s === 'inside') ? 'inside' : 'maybe';
}

const WHOLE_GUARD = (n: string) => `((${n}) >= 0.0 && floor(${n}) == (${n}))`;
const INTEGER_GUARD = (k: string) => `(floor(${k}) == (${k}))`;

/**
 * `factorial(n)` (ticket 2177): n a whole number ≥ 0. Off it the real
 * algorithm gives `NaN`; Γ(n + 1) would be real there (or a pole), so
 * `nonRealOutside` is false.
 */
export const FACTORIAL_DOMAIN: RealDomain = {
  nonRealOutside: false,
  description: 'whole numbers n ≥ 0',
  test: ([n]) => wholeStatus(n, true),
  guard: {
    wgsl: WHOLE_GUARD,
    'js-runtime': n => `((${n}) >= 0 && Number.isInteger(${n}))`,
    'js-eval': n => `((${n}) >= 0 && Number.isInteger(${n}))`,
  },
};

/** `binomial(n, k)` (ticket 2177): n a whole number ≥ 0, k an integer. */
export const BINOMIAL_DOMAIN: RealDomain = {
  nonRealOutside: false,
  description: 'whole numbers n ≥ 0, integers k',
  test: ([n, k]) => allStatus([wholeStatus(n, true), wholeStatus(k, false)]),
  guard: {
    wgsl: (n, k) => `(${WHOLE_GUARD(n)} && ${INTEGER_GUARD(k)})`,
    'js-runtime': (n, k) => `((${n}) >= 0 && Number.isInteger(${n}) && Number.isInteger(${k}))`,
    'js-eval': (n, k) => `((${n}) >= 0 && Number.isInteger(${n}) && Number.isInteger(${k}))`,
  },
};

/**
 * `pow(base, e)` (D30 §1): inside when base ≥ 0 or `e` is an integer
 * constant; outside when base < 0 and `e` is a non-integer constant.
 * `(−b)^e` is non-real exactly when `e` is not an integer, and
 * `Math.pow` returns `NaN` exactly then.
 */
export const POW_DOMAIN: RealDomain = {
  nonRealOutside: true,
  description: 'base ≥ 0, or an integer exponent',
  test: ([base, exponent]) => {
    const b = realRangeOf(base);
    const e = realPoint(exponent);
    if (!b || !realRangeOf(exponent)) return 'maybe';
    if (b.min.value >= 0) return 'inside';
    if (e !== undefined && Number.isInteger(e)) return 'inside';
    // A whole-number exponent: a sum's index (D53 §6), `(-1)^k`.
    if (exponent && isIntegerValued(exponent)) return 'inside';
    const negative = b.max.value < 0 || (b.max.value === 0 && !b.max.inclusive);
    if (negative && e !== undefined) return 'outside';
    return 'maybe';
  },
  guard: {
    wgsl: (x, y) => `((${x}) >= 0.0 || floor(${y}) == (${y}))`,
    'js-runtime': (x, y) => `((${x}) >= 0 || Number.isInteger(${y}))`,
    'js-eval': (x, y) => `((${x}) >= 0 || Number.isInteger(${y}))`,
  },
};

/**
 * A second argument other than 0 (`mod`): `x mod 0` is `NaN`, and is
 * undefined over ℂ too, so the drop rule does not apply.
 */
export const NONZERO_SECOND_DOMAIN: RealDomain = {
  nonRealOutside: false,
  description: 'divisor ≠ 0',
  isolated: () => true,
  test: ([, y]) => {
    const r = realRangeOf(y);
    if (!r) return 'maybe';
    if (rangesDisjoint(r, createRange(0, true, 0, true))) return 'inside';
    return isPointRange(r) ? 'outside' : 'maybe';
  },
};

// ─── Strict positions (D30 §2) ───────────────────────────────────────

/** Strict in every position: `sqrt`, `log`, `−u`, `1/u`. */
export const ALWAYS_STRICT: StrictRule = () => true;

/** The constraint proves a real value. */
const isReal = (c: Constraint | undefined): boolean => realRangeOf(c) !== null;

/** The constraint proves a real value other than 0. */
const isRealNonzero = (c: Constraint | undefined): boolean => {
  const r = realRangeOf(c);
  return r !== null && rangesDisjoint(r, createRange(0, true, 0, true));
};

/** `u + r`, `u − r`, `r − u`: strict when the other operand is real. */
export const SUM_STRICT: StrictRule = (position, args) => isReal(args[1 - position]);

/**
 * `u · r`: strict when the other factor is real and not 0 (over ℂ
 * `i · 0 = 0` is real, but in ℝ `NaN · 0` is `NaN`).
 */
export const PRODUCT_STRICT: StrictRule = (position, args) => isRealNonzero(args[1 - position]);

/** `u / r` when `r` is real; `r / u` when `r` is real and not 0. */
export const QUOTIENT_STRICT: StrictRule = (position, args) =>
  position === 0 ? isReal(args[1]) : isRealNonzero(args[0]);

/**
 * `u ^ c`: strict in the base when `c` is a real constant with
 * 0 < |c| < 1 or c = ±1 (the principal argument scales by `c` and stays
 * inside (−π, π), and non-zero). Never strict in the exponent.
 */
export const POWER_STRICT: StrictRule = (position, args) => {
  if (position !== 0) return false;
  const c = realPoint(args[1]);
  if (c === undefined) return false;
  const m = Math.abs(c);
  return (m > 0 && m < 1) || m === 1;
};

// ─── Checking the declarations ───────────────────────────────────────

/** Points every real one-argument signature is sampled at. */
export const REAL_DOMAIN_SAMPLES: readonly number[] = [
  -1000, -100, -10, -3, -2.5, -2, -1.5, -1, -0.999, -0.5, -0.1, -1e-9, 0, 1e-9, 0.1, 0.5, 0.999, 1,
  1.001, 1.5, 2, 2.5, 3, 10, 100, 1000,
];

/** Points each argument of a real two-argument signature is sampled at. */
export const REAL_DOMAIN_SAMPLES_2D: readonly number[] = [
  -3, -2.5, -1, -0.5, -0.1, 0, 0.1, 0.5, 1, 2, 2.5, 3, 10,
];

/** One disagreement between a declaration and the implementation. */
export interface RealDomainFinding {
  /** `sqrt(real)`. */
  signature: string;
  /** The sample, one number per argument. */
  at: readonly number[];
  problem: string;
}

/** A real signature: every argument and the result real. */
export function isRealSignature(sig: OperationSignature): boolean {
  return sig.returnType === 'real' && sig.argTypes.every(t => t === 'real');
}

interface CValue {
  re: number;
  im: number;
}

function asComplexResult(v: unknown): CValue | null {
  if (typeof v === 'number') return { re: v, im: 0 };
  if (typeof v === 'object' && v !== null && 're' in v && 'im' in v) {
    const c = v as CValue;
    return { re: Number(c.re), im: Number(c.im) };
  }
  return null;
}

const finite = (c: CValue) => Number.isFinite(c.re) && Number.isFinite(c.im);

/** Relative agreement, with an absolute floor near 0. */
function close(a: number, b: number, tol = 1e-7): boolean {
  return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Check every real signature `registry` resolves against its
 * implementation, by sampling (ticket 0209). For each sample point:
 *
 * - The point must be decidable: `realDomainStatus` answers `inside` or
 *   `outside` for point constraints.
 * - Inside the domain (or with no domain declared) the real algorithm
 *   returns a number, not `NaN`, unless the complex signature of the same
 *   name is undefined there too (`0 / 0`). Where that complex signature
 *   exists and is finite, the two agree.
 * - Outside, with `nonRealOutside`, the real algorithm returns `NaN` or a
 *   non-finite value, and the complex one (if any) is non-real or
 *   non-finite there.
 *
 * Returns every disagreement; an empty list means the data holds.
 */
export function auditRealDomains(
  registry: OperationRegistry,
  samples: readonly number[] = REAL_DOMAIN_SAMPLES,
  samples2d: readonly number[] = REAL_DOMAIN_SAMPLES_2D
): RealDomainFinding[] {
  const findings: RealDomainFinding[] = [];
  const seen = new Set<string>();
  for (const lib of registry.getLibraries()) {
    for (const op of lib.operations) {
      for (const declared of op.signatures) {
        if (!isRealSignature(declared)) continue;
        const key = `${op.name}(${declared.argTypes.join(', ')})`;
        if (seen.has(key)) continue;
        seen.add(key);
        // The signature a call resolves to (library priority decides).
        const sig = registry.findSignature(op.name, declared.argTypes) ?? declared;
        const f = sig.targets['js-runtime']?.evaluate;
        if (typeof f !== 'function') {
          findings.push({ signature: key, at: [], problem: 'has no js-runtime implementation' });
          continue;
        }
        const complexTypes = declared.argTypes.map(() => 'complex');
        const cx = registry
          .getAllSignatures(op.name)
          .find(s => s.argTypes.join(',') === complexTypes.join(','));
        const g = cx?.targets['js-runtime']?.evaluate;
        const points = tuples(declared.argTypes.length, samples, samples2d);
        for (const at of points) {
          const problem = checkPoint(sig.realDomain, f, g, at);
          if (problem) findings.push({ signature: key, at, problem });
        }
      }
    }
  }
  return findings;
}

function tuples(
  arity: number,
  samples: readonly number[],
  samples2d: readonly number[]
): number[][] {
  if (arity === 1) return samples.map(x => [x]);
  if (arity === 2) return samples2d.flatMap(x => samples2d.map(y => [x, y]));
  return [];
}

function checkPoint(
  domain: RealDomain | undefined,
  f: (...args: unknown[]) => unknown,
  g: ((...args: unknown[]) => unknown) | undefined,
  at: readonly number[]
): string | null {
  const status = realDomainStatus(
    domain,
    at.map(v => realLiteralConstraint(v))
  );
  if (status === 'maybe') return 'the domain test answers "maybe" for a point';
  let r: number;
  try {
    r = Number(f(...at));
  } catch (e) {
    return `throws: ${e instanceof Error ? e.message : String(e)}`;
  }
  let c: CValue | null = null;
  if (g) {
    try {
      c = asComplexResult(g(...at.map(v => ({ re: v, im: 0 }))));
    } catch {
      c = null;
    }
  }
  if (status === 'inside') {
    if (Number.isNaN(r)) {
      if (c && !finite(c)) return null; // undefined over ℂ as well (0 / 0)
      return domain
        ? 'returns NaN inside its declared real domain'
        : 'returns NaN but declares no real domain';
    }
    if (!c) return null;
    if (!Number.isFinite(r)) return finite(c) ? `is ${r} where the complex value is finite` : null;
    if (!finite(c)) return null;
    if (!close(c.re, r) || Math.abs(c.im) > 1e-7 * Math.max(1, Math.abs(r))) {
      return `real ${r} differs from complex ${c.re} + ${c.im}i`;
    }
    return null;
  }
  // Outside.
  if (!domain?.nonRealOutside) return null;
  if (Number.isFinite(r)) return `returns ${r} outside its domain, which declares nonRealOutside`;
  if (!c) return null;
  if (Number.isNaN(r)) {
    const nonReal = !finite(c) || Math.abs(c.im) > 1e-9 * Math.abs(c.re);
    return nonReal ? null : `the complex value ${c.re} + ${c.im}i is real outside the domain`;
  }
  return finite(c) ? `is ${r} outside its domain where the complex value is finite` : null;
}
