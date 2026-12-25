/**
 * What a region given by a condition (D43 R7, ticket 1005) needs of its
 * condition besides whether it holds: how far each comparison is from
 * turning over, and how the comparisons combine.
 *
 * A condition is a tree of `&&`, `||` and `!` over *sides*. The side of a
 * comparison `a < b` is the number `a - b`, whose sign is the
 * comparison's truth and whose size over its gradient is the distance to
 * where it changes. Anything else that is true or false (a slider's
 * condition, an `if` between conditions) is a side of constant size.
 * Distances combine as the truths do (D43 R7): `&&` is the greater,
 * `||` the lesser, `!` the negative, so a compound condition has one
 * edge, with none where another comparison has cut it away.
 */

import type { Capable } from '../analysis/capability.js';
import type { Node, NodeId } from '../analysis/ir.js';
import { walkNodes } from '../analysis/ir.js';
import { breaker, isSide } from '../analysis/region-edges.js';
import type { SymbolId, SymbolTable } from '../analysis/symbols.js';

export type RegionSide = { node: Node<Capable>; compares: boolean };

export interface RegionTree {
  sides: readonly RegionSide[];
  /** WGSL statements to run before `combine`: the parts of the condition that are read more than once. */
  temps: readonly string[];
  /** The combination in WGSL, over an array `s` of the sides' signed distances. */
  combine: string;
  /** Whether the condition may turn over with no side passing through 0: at a jump, a pole or where a value ends. */
  jumps: boolean;
}

export function regionTree(
  root: Node<Capable>,
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Capable> | undefined
): RegionTree {
  const sides: RegionSide[] = [];
  const temps: string[] = [];
  let jumps = false;
  const breaks = breaker(symbols, definition);
  /** What a `ref` stands for, through definitions. */
  const bodyOf = (n: Node<Capable>): Node<Capable> => {
    let at = n;
    while (at.op === 'ref' && at.ann.rate.kind === 'sample') {
      const body = definition(at.symbol);
      if (!body) return at;
      at = body;
    }
    return at;
  };
  /** The conditions `n` combines; none for a side. */
  const combined = (n: Node<Capable>): readonly Node<Capable>[] =>
    n.ann.rate.kind !== 'sample'
      ? []
      : n.op === 'not'
        ? [n.arg]
        : n.op === 'and' || n.op === 'or'
          ? n.terms
          : [];

  // How many conditions read each one: a condition of conditions can be read
  // many times over, and writing it out for each reader doubles the text at
  // every level (ticket 2815).
  const readers = new Map<NodeId, number>();
  walkNodes(bodyOf(root), n => {
    const under = combined(n).map(bodyOf);
    for (const c of under) readers.set(c.id, (readers.get(c.id) ?? 0) + 1);
    return under;
  });

  const side = (node: Node<Capable>, compares: boolean): string => {
    sides.push({ node, compares });
    return `s[${sides.length - 1}]`;
  };
  const write = (n: Node<Capable>): string => {
    // One the plot's numbers alone decide: a uniform.
    if (n.ann.rate.kind !== 'sample') return side(n, false);
    if (n.op === 'not') return `(-${visit(n.arg)})`;
    if (n.op === 'and' || n.op === 'or') {
      const f = n.op === 'and' ? 'max' : 'min';
      return n.terms.map(visit).reduceRight((acc, t) => `${f}(${t}, ${acc})`);
    }
    if (isSide(n)) {
      jumps ||= breaks(n.left) || breaks(n.right);
      return side(n, true);
    }
    jumps = true;
    return side(n, false);
  };
  const written = new Map<NodeId, string>();
  /** A condition's distance: written where it is read, or once in a temporary that its readers name. */
  const visit = (condition: Node<Capable>): string => {
    const n = bodyOf(condition);
    const known = written.get(n.id);
    if (known !== undefined) return known;
    let text = write(n);
    if (combined(n).length > 0 && (readers.get(n.id) ?? 0) > 1) {
      temps.push(`let c${temps.length} = ${text};`);
      text = `c${temps.length - 1}`;
    }
    written.set(n.id, text);
    return text;
  };
  const combine = visit(root);
  return { sides, temps, combine, jumps };
}
