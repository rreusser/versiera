/** Which stepped parameters of a curve run over a set whose members move along it (ticket 2564). */

import type { Capable } from './capability.js';
import type { DrawnProgram, SetParameter } from './drawable.js';
import { children, longChain, type Node, type NodeId } from './ir.js';
import type { SweepFollow } from './plan.js';
import type { SymbolId } from './symbols.js';

/** The functions whose value is a set found when the plot runs, its members in no order. */
const UNORDERED = new Set(['roots']);

/**
 * The stepped parameters that run over the members of such a set while
 * `along` moves them (ticket 2564), with the members each reads: a `pick`
 * indexed by the parameter, one of whose members calls one of `UNORDERED`
 * on something that reads `along`. Only a parameter that steps a whole
 * collection (`SetParameter.over`, or `written` where a clause reads
 * another's name): an index written `roots(p)[k]` asks
 * for the k-th, whichever that is.
 */
export function sweepFollows(
  roots: readonly Node<Capable>[],
  parameters: readonly SetParameter[],
  along: SymbolId,
  program: DrawnProgram
): SweepFollow[] {
  const stepped = new Set(
    parameters.filter(p => !p.continuous && (p.over ?? p.written) !== undefined).map(p => p.symbol)
  );
  if (stepped.size === 0) return [];
  const readsOfNode = new Map<NodeId, ReadonlySet<SymbolId>>();
  /** The stage's parameters a node reads. */
  const reads = (n: Node<Capable>): ReadonlySet<SymbolId> => {
    const known = readsOfNode.get(n.id);
    if (known) return known;
    const out = new Set<SymbolId>();
    readsOfNode.set(n.id, out);
    if (n.op === 'ref') {
      const body = program.definitions.get(n.symbol);
      for (const b of longChain(n, s => program.definitions.get(s))) reads(b);
      if (body) for (const s of reads(body)) out.add(s);
      else out.add(n.symbol);
    } else for (const c of children(n)) for (const s of reads(c)) out.add(s);
    return out;
  };
  const unordered = new Map<NodeId, boolean>();
  const callsUnordered = (n: Node<Capable>): boolean => {
    let known = unordered.get(n.id);
    if (known === undefined) {
      unordered.set(n.id, false);
      known =
        (n.op === 'call' && UNORDERED.has(program.symbols.get(n.fn).name) && reads(n).has(along)) ||
        children(n).some(callsUnordered);
      unordered.set(n.id, known);
    }
    return known;
  };
  const by = new Map<SymbolId, Map<string | number, Node<Capable>>>();
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>): void => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.op === 'pick') {
      const [index, ...members] = n.terms;
      if (index.op === 'ref' && stepped.has(index.symbol) && members.some(callsUnordered)) {
        const own = by.get(index.symbol) ?? new Map();
        own.set(n.hash, n);
        by.set(index.symbol, own);
      }
    }
    children(n).forEach(visit);
  };
  roots.forEach(visit);
  // One whose members read another's (`s in roots(z^2 - r)`) comes after it.
  const left = [...by].map(([parameter, nodes]) => ({ parameter, nodes: [...nodes.values()] }));
  const out: SweepFollow[] = [];
  while (left.length > 0) {
    const next = left.findIndex(
      f =>
        !left.some(
          g =>
            g !== f && f.nodes.some(n => reads(n).has(g.parameter) && g.parameter !== f.parameter)
        )
    );
    const [f] = left.splice(Math.max(0, next), 1);
    out.push({ parameter: f.parameter, by: f.nodes.map(n => n.id) });
  }
  return out;
}
