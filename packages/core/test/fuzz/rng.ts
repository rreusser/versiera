/**
 * Seedable PRNG wrapper for the fuzzer.
 *
 * Wraps `@stdlib/random/base/mt19937` (Mersenne Twister) into a small
 * surface tailored for generative testing: uniform reals in [0, 1),
 * bounded integers, weighted choices, and Bernoulli decisions.
 *
 * The wrapper is deliberately stateful — once constructed, every
 * subsequent call advances the same internal generator. Re-using a
 * seed gives byte-for-byte identical sequences, which is what makes
 * a counterexample reproducible: print the seed when the fuzzer
 * finds a failing AST, and the same seed regenerates the failing
 * tree exactly.
 */

// Explicit subpath needed: stdlib has no `exports` field in package.json,
// so Node ESM can't resolve `@stdlib/random/base/mt19937` directly under
// tsx. See docs/known-issues.md U1.
import mt19937 from '@stdlib/random/base/mt19937/lib/index.js';

interface Mt19937Factory {
  factory: (opts: { seed: number }) => () => number;
}

/**
 * Seedable PRNG. Construct with an integer seed; every method
 * advances the internal generator deterministically.
 */
export class Rng {
  /** Underlying MT19937 callable returning uint32 in [0, 2^32). */
  readonly #raw: () => number;
  readonly seed: number;

  constructor(seed: number) {
    if (!Number.isInteger(seed) || seed <= 0) {
      // MT19937 in stdlib needs a positive integer seed; 0 is rejected.
      throw new Error(`Rng seed must be a positive integer, got ${seed}`);
    }
    this.seed = seed;
    this.#raw = (mt19937 as unknown as Mt19937Factory).factory({ seed });
  }

  /**
   * Uniform real in [0, 1). Divides a uint32 by 2^32 — gives 32 bits
   * of resolution, which is plenty for branching decisions.
   */
  uniform(): number {
    return this.#raw() / 0x100000000;
  }

  /**
   * Integer in `[0, n)`. Rejects `n <= 0`. Uses `floor(uniform * n)`
   * which has a tiny bias for very large `n`; for the fuzzer's
   * branching factor (usually < 10) the bias is undetectable.
   */
  int(n: number): number {
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`Rng.int(n): n must be a positive integer, got ${n}`);
    }
    return Math.floor(this.uniform() * n);
  }

  /**
   * Coin flip: returns true with the given probability.
   */
  bernoulli(p: number): boolean {
    return this.uniform() < p;
  }

  /**
   * Pick one element uniformly. Throws on empty.
   */
  choice<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('Rng.choice: empty array');
    return items[this.int(items.length)];
  }

  /**
   * Pick one element using non-negative weights. The probability of
   * picking item `i` is `weights[i] / sum(weights)`. Throws if
   * lengths mismatch or every weight is zero.
   *
   * Used by the AST generator to bias node-kind selection (e.g.
   * "prefer leaves over inner nodes at high depth").
   */
  weightedChoice<T>(items: readonly T[], weights: readonly number[]): T {
    if (items.length !== weights.length) {
      throw new Error(
        `Rng.weightedChoice: items (${items.length}) and weights (${weights.length}) length mismatch`
      );
    }
    let total = 0;
    for (const w of weights) {
      if (w < 0) throw new Error(`Rng.weightedChoice: negative weight ${w}`);
      total += w;
    }
    if (total === 0) throw new Error('Rng.weightedChoice: all weights are zero');
    let r = this.uniform() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r < 0) return items[i];
    }
    // Floating-point edge case: fall through to the last item.
    return items[items.length - 1];
  }
}
