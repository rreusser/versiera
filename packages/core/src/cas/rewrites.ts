/**
 * The CAS's rewrite rules and the number systems each holds in (ADR D30
 * §2 "Number-system-aware rewrites", D29 amendment 4, ticket 0220).
 *
 * A rewrite is valid in ℂ, in ℝ, or in both. `sqrt(u)^2 → u` holds for
 * every complex `u`, but in ℝ it removes the `NaN` for `u < 0`, so it
 * holds in ℂ only. `simplify` applies a rule only when `allows` says it
 * holds in the context's number system, and a rule with no declaration
 * is never applied. `rewrites.test.ts` lists every rule with its systems.
 *
 * "Holds" is up to the generic point (ticket 0365): a removable
 * singularity may become a number (`x / x → 1`), as in graphing
 * calculators. It never means "holds on an interval of the inputs only":
 * a rewrite that would turn an interval of `NaN` into numbers (or the
 * reverse) in a system does not hold in it.
 */

import type { CASContext } from './context.js';

/** The number system a computation runs in (D30 §5). */
export type NumberSystem = 'real' | 'complex';

export interface RewriteRule {
  /** The rewrite, as the docs write it. */
  readonly rule: string;
  /** The number systems it holds in. */
  readonly holdsIn: readonly NumberSystem[];
  /** Why it holds there, and why not elsewhere. */
  readonly why: string;
}

const BOTH: readonly NumberSystem[] = ['real', 'complex'];

export const REWRITES = {
  'fold-literal-call': {
    rule: 'f(c₁, …) → its value, for literal arguments',
    holdsIn: BOTH,
    why:
      "Evaluated with the system's own signature: in ℂ the ℂ-correct one " +
      '(`sqrt(-4)` is `2i`), in ℝ the real one (`sqrt(-4)` is `NaN`).',
  },
  'fold-literal-arithmetic': {
    rule: 'c₁ + c₂, c₁ · c₂, c₁ ^ c₂ → their value, for literals',
    holdsIn: BOTH,
    why: 'As `fold-literal-call`: `(-8)^(1/3)` is the principal cube root in ℂ, `NaN` in ℝ.',
  },
  'fold-logic': {
    rule: '!b, b₁ && b₂, b₁ || b₂ → their value, for boolean literals',
    holdsIn: BOTH,
    why: 'Booleans are the same in both systems.',
  },
  'fold-comparison': {
    rule: 'c₁ < c₂, c₁ == c₂, … → their value, for literals',
    holdsIn: BOTH,
    why:
      'Compared as the compiled code compares: an ordering with a side that is not real is ' +
      'false (`NaN` in ℝ, a non-real value in ℂ); `==` and `!=` compare both parts.',
  },
  'combine-like-terms': {
    rule: 'a·u + b·u → (a + b)·u, dropping a term whose coefficient is 0',
    holdsIn: BOTH,
    why:
      'Distributivity; `u − u → 0` assumes the generic point. Not dropped when ' +
      '`u` may have no value: `u − u` keeps the gap. Where `u` may be undefined ' +
      'on an interval, `0 · u` is left, which is undefined there.',
  },
  'zero-product': {
    rule: '0 · u → 0',
    holdsIn: BOTH,
    why:
      'Assumes the generic point: `u` may be undefined at a point. Not where ' +
      '`u` may have no value, or be undefined, on an interval.',
  },
  'merge-integer-exponents': {
    rule: 'u^m · u^n → u^(m + n), for integers m, n',
    holdsIn: BOTH,
    why:
      'Integer powers are repeated products in both systems. A fractional exponent does ' +
      'not merge: in ℝ `x^0.5 · x^0.5` is `NaN` for x < 0 and `x` is not. ' +
      'A sum of 0 (`u / u`) keeps its factors when `u` may have no value, and leaves ' +
      '`1 + 0 · u` when `u` may be undefined on an interval.',
  },
  'power-one': {
    rule: 'u^1 → u',
    holdsIn: BOTH,
    why: 'An identity in both systems.',
  },
  'power-zero': {
    rule: 'u^0 → 1',
    holdsIn: BOTH,
    why:
      '`pow(u, 0)` is 1 for every u in both systems, 0 and NaN included (IEEE-754). Not ' +
      'when `u` may have no value: "no value" to the power 0 has none.',
  },
  'square-of-sqrt': {
    rule: 'sqrt(u)^(2k) → u^k, for an integer k ≠ 0',
    holdsIn: ['complex'],
    why:
      'The principal square root squares back to u for every complex u. In ℝ, sqrt(u) is ' +
      '`NaN` for u < 0 and the rewrite would draw what ℝ leaves out.',
  },
  'sqrt-of-square-nonnegative': {
    rule: 'sqrt(u^2) → u, where u ≥ 0 is known',
    holdsIn: BOTH,
    why: 'For real u ≥ 0 both sides are u, in both systems.',
  },
  'sqrt-of-square-real': {
    rule: 'sqrt(u^2) → abs(u), where u is known to be real',
    holdsIn: BOTH,
    why:
      'u^2 ≥ 0 for real u, so both systems take the real square root, which is |u|. ' +
      'For a non-real u it does not hold: sqrt(i^2) is i, not 1.',
  },
  'conditional-constant': {
    rule: 'if(true, a, …) → a; a pair of `if` whose condition is false is dropped',
    holdsIn: BOTH,
    why:
      'The first condition that holds chooses; a constant condition decides ' +
      'which. All conditions false and no last value is "no value", which stays as written.',
  },
  'conditional-equal-values': {
    rule: 'if(c, a, a) → a, both values present',
    holdsIn: BOTH,
    why: 'A condition always has a value, so either way the value is `a`.',
  },
  'conditional-not': {
    rule: 'if(!c, a, b) → if(c, b, a), both values present',
    holdsIn: BOTH,
    why: 'A condition is true or false, never without a value.',
  },
  'conditional-merge': {
    rule: 'if(c₁, a, c₂, a, …) → if(c₁ || c₂, a, …)',
    holdsIn: BOTH,
    why: 'Adjacent pairs with equal values: the first that holds chooses `a` either way.',
  },
} as const satisfies Record<string, RewriteRule>;

export type RewriteName = keyof typeof REWRITES;

/** The number system a context computes in: ℂ unless it says ℝ (D30). */
export function numbersOf(context: CASContext): NumberSystem {
  return context.numbers ?? 'complex';
}

/**
 * Whether `name` may be applied in the context's number system. A rule
 * not declared in `REWRITES`, or declared without systems, is not.
 */
export function allows(context: CASContext, name: RewriteName): boolean {
  const rule = (REWRITES as Record<string, RewriteRule | undefined>)[name];
  return rule?.holdsIn?.includes(numbersOf(context)) ?? false;
}
