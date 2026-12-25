/** The members of a stepped range (D53 §2), shared by `stage` and the editable values' reader. */

import type { Node } from './ir.js';
import type { SymbolId } from './symbols.js';

/**
 * The number of values of a stepped range `a, a+h, …, ≤ b` (D53 §2), or
 * with a negative step `a, a+h, …, ≥ b`, walking down (ticket 1015): 0
 * when it is empty or the step does not move toward `b`. A relative
 * tolerance keeps `0..1..0.1` at 11 values despite rounding.
 */
export function steppedCount(
  start: number | { re: number; im: number },
  end: number | { re: number; im: number },
  step: number | { re: number; im: number }
): number {
  if (typeof start !== 'number' || typeof end !== 'number' || typeof step !== 'number') return 0;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step) || step === 0) {
    return 0;
  }
  if (step > 0 ? end < start : end > start) return 0;
  // Inclusive (D53 §2, ticket 1340): ε relative to the count, so that
  // `1..3..0.5` has 5 members and `0..1..0.1` has 11.
  const q = (end - start) / step;
  return Math.floor(q + 1e-9 * Math.max(1, Math.abs(q))) + 1;
}

/** The members of a stepped range, in order: `start + i*step` for each of its `steppedCount`. */
export function steppedValues(start: number, end: number, step: number): number[] {
  return Array.from({ length: steppedCount(start, end, step) }, (_, i) => start + i * step);
}

/**
 * One factor of a collection's product of members: the symbols it binds
 * and, per member, their values (one row; a listed binding binds several).
 */
export interface MemberFactor {
  symbols: readonly SymbolId[];
  rows: readonly (readonly number[])[];
}

/** Products larger than this are not counted member by member. */
const MAX_COUNTED = 10_000;

/**
 * How many members of the product of `factors` a condition keeps (ticket
 * 2003): `omit` is where a member is left out (a comprehension's
 * conditions negated, D53 §3). Undefined when it cannot be decided when
 * it compiles: `omit` reads anything but the factors' symbols and
 * constants (a slider, a function call), or the product is too large.
 */
export function keptCount(
  factors: readonly MemberFactor[],
  omit: Node<unknown>
): number | undefined {
  const total = factors.reduce((n, f) => n * f.rows.length, 1);
  if (total > MAX_COUNTED) return undefined;
  const env = new Map<SymbolId, number>();
  let kept = 0;
  const walk = (k: number): boolean => {
    if (k === factors.length) {
      const out = evaluateConstant(omit, env);
      if (typeof out !== 'boolean') return false;
      if (!out) kept++;
      return true;
    }
    const f = factors[k];
    for (const row of f.rows) {
      f.symbols.forEach((s, i) => env.set(s, row[i]));
      if (!walk(k + 1)) return false;
    }
    return true;
  };
  return walk(0) ? kept : undefined;
}

/** A real or boolean node over `env`'s symbols and literals, else undefined. */
function evaluateConstant(
  n: Node<unknown>,
  env: ReadonlyMap<SymbolId, number>
): number | boolean | undefined {
  const all = (terms: readonly Node<unknown>[]) => {
    const vs = terms.map(t => evaluateConstant(t, env));
    return vs.every(v => typeof v === 'number') ? (vs as number[]) : undefined;
  };
  switch (n.op) {
    case 'literal':
      return typeof n.value === 'number' || typeof n.value === 'boolean' ? n.value : undefined;
    case 'ref':
      return env.get(n.symbol);
    case 'sum':
      return all(n.terms)?.reduce((a, v) => a + v, 0);
    case 'product':
      return all(n.terms)?.reduce((a, v) => a * v, 1);
    case 'power':
      return all(n.terms)?.reduceRight((a, v) => v ** a);
    case 'not': {
      const v = evaluateConstant(n.arg, env);
      return typeof v === 'boolean' ? !v : undefined;
    }
    case 'and':
    case 'or': {
      const vs = n.terms.map(t => evaluateConstant(t, env));
      if (!vs.every(v => typeof v === 'boolean')) return undefined;
      return n.op === 'and' ? vs.every(v => v) : vs.some(v => v);
    }
    case 'compare': {
      const [a, b] = [evaluateConstant(n.left, env), evaluateConstant(n.right, env)];
      if (typeof a !== 'number' || typeof b !== 'number') return undefined;
      switch (n.cmp) {
        case '<':
          return a < b;
        case '<=':
          return a <= b;
        case '>':
          return a > b;
        case '>=':
          return a >= b;
        case '=':
        case '==':
          return a === b;
        case '!=':
          return a !== b;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}
