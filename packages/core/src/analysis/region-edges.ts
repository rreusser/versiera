/**
 * The boundary of a region given by a condition as curves, one for each
 * side of the condition (ticket 2787), for a dash to run along; and what
 * the per-pixel form (`compiler/region-field.ts`) shares with it: which
 * comparisons are sides, and which may turn over without passing through 0.
 */

import type { Capable } from './capability.js';
import type { Node, NodeId } from './ir.js';
import { children } from './ir.js';
import type { SymbolId, SymbolTable } from './symbols.js';

/** Functions with no jump, no pole and no edge to their real domain. */
const UNBROKEN: ReadonlySet<string> = new Set([
  ...['sin', 'cos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh'],
  ...['exp', 'exp2', 'expm1', 'abs', 'cbrt', 'min', 'max', 'hypot', 're', 'im', 'conj'],
]);

/** Whether a number may jump, have a pole, or stop being one, somewhere. Asks about each node once. */
export function breaker(
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Capable> | undefined
): (n: Node<Capable>) => boolean {
  const seen = new Set<NodeId>();
  const breaks = (n: Node<Capable>): boolean => {
    if (n.ann.rate.kind !== 'sample' || seen.has(n.id)) return false;
    seen.add(n.id);
    switch (n.op) {
      case 'ref': {
        const body = definition(n.symbol);
        return body !== undefined && breaks(body);
      }
      case 'sum':
      case 'product':
        return children(n).some(breaks);
      case 'power': {
        const [base, ...exponents] = n.terms;
        const whole = exponents.every(
          e => e.op === 'literal' && Number.isInteger(e.value) && Number(e.value) >= 0
        );
        return !whole || breaks(base);
      }
      case 'call':
        return !UNBROKEN.has(symbols.get(n.fn).name) || n.args.some(breaks);
      default:
        return true;
    }
  };
  return breaks;
}

/** A comparison of two numbers that has a side: `a < b`. */
export const isSide = (n: Node<Capable>): n is Node<Capable> & { op: 'compare' } =>
  n.op === 'compare' && n.left.ann.type !== 'boolean' && /^[<>]/.test(n.cmp);

/** A condition on the plane, or one that is always the same there. */
export type Kept = boolean | { not: Kept } | { op: 'and' | 'or'; terms: Kept[] } | Node<Capable>;

/**
 * One side's part of a region's boundary, as a curve (ticket 2787): where
 * `[less, more]` cross, `less < more` being the side, or where `holds`, a
 * condition that is no comparison, changes. Only where `kept`: there the
 * whole condition turns over with this side.
 */
export interface RegionEdge {
  sides: readonly [Node<Capable>, Node<Capable>] | { holds: Node<Capable> };
  kept: Kept;
  /** Whether it may change with no side passing through 0 (`RegionTree.jumps`). */
  jumps: boolean;
}

const not = (a: Kept): Kept => (typeof a === 'boolean' ? !a : { not: a });
const both = (op: 'and' | 'or', terms: readonly Kept[]): Kept => {
  // `and` with a false term is false, and a true one says nothing.
  const [decides, idle] = op === 'and' ? [false, true] : [true, false];
  if (terms.includes(decides)) return decides;
  const left = terms.filter(t => t !== idle);
  return left.length === 0 ? idle : left.length === 1 ? left[0] : { op, terms: left };
};

/**
 * The sides of a condition that read the axes, each with where it is the
 * boundary. A condition read more than once is visited once, with the
 * places all its readers give it: following each path to it doubles the
 * work at every level of conditions that read one another (ticket 2815).
 */
export function regionEdges(
  root: Node<Capable>,
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Capable> | undefined
): RegionEdge[] {
  const bodyOf = (n: Node<Capable>): Node<Capable> => {
    let at = n;
    while (at.op === 'ref' && at.ann.rate.kind === 'sample') {
      const body = definition(at.symbol);
      if (!body) return at;
      at = body;
    }
    return at;
  };
  /** The conditions `n` is made of; none for one that is a side. */
  const parts = (n: Node<Capable>): readonly Node<Capable>[] =>
    n.op === 'not' ? [n.arg] : n.op === 'and' || n.op === 'or' ? n.terms : [];

  // The conditions that read the axes, as they are first met, and each after all it is made of.
  const met: Node<Capable>[] = [];
  const partsFirst: Node<Capable>[] = [];
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>): void => {
    if (n.ann.rate.kind !== 'sample' || seen.has(n.id)) return;
    seen.add(n.id);
    met.push(n);
    for (const p of parts(n)) visit(bodyOf(p));
    partsFirst.push(n);
  };
  const top = bodyOf(root);
  visit(top);

  /** Where each condition turning over turns the whole one over: one entry for each reader. */
  const places = new Map<NodeId, Kept[]>([[top.id, [true]]]);
  const keptOf = (n: Node<Capable>): Kept => both('or', places.get(n.id) ?? []);
  const place = (part: Node<Capable>, kept: Kept): void => {
    const { id } = bodyOf(part);
    places.set(id, [...(places.get(id) ?? []), kept]);
  };
  for (const n of partsFirst.reverse()) {
    const kept = keptOf(n);
    if (kept === false) continue;
    if (n.op === 'not') place(n.arg, kept);
    else if (n.op === 'and' || n.op === 'or') {
      // `a && b` turns over with `a` where `b` holds, `a || b` where it does not.
      const { op, terms } = n;
      terms.forEach((t, k) => {
        const others = terms.filter((_, j) => j !== k).map(o => (op === 'and' ? o : not(o)));
        place(t, both('and', [kept, ...others]));
      });
    }
  }

  return met.flatMap((n): RegionEdge[] => {
    const kept = keptOf(n);
    if (kept === false || parts(n).length > 0) return [];
    if (!isSide(n)) return [{ sides: { holds: n }, kept, jumps: true }];
    const breaks = breaker(symbols, definition);
    const jumps = breaks(n.left) || breaks(n.right);
    const sides = n.cmp.startsWith('<')
      ? ([n.left, n.right] as const)
      : ([n.right, n.left] as const);
    return [{ sides, kept, jumps }];
  });
}
