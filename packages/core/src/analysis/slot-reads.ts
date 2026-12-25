/** What a plan's slots hold and read: for the code generator and the interpreter. */

import type { DrawnProgram } from './drawable.js';
import { children, walkNodes, type NodeId } from './ir.js';
import type { Plan, SlotId, UniformSlot } from './plan.js';
import type { SymbolId } from './symbols.js';

/** A plan's slots by id, and the one that holds each slider, host value or other symbol. */
export interface SlotIndex {
  byId: ReadonlyMap<SlotId, UniformSlot>;
  ofSymbol: ReadonlyMap<SymbolId, SlotId>;
}
const slotIndexes = new WeakMap<Plan['slots'], SlotIndex>();

/** Made once per plan: a long list's plan has thousands of slots, each looked up (ticket 2601). */
export function slotIndex(plan: Plan): SlotIndex {
  let index = slotIndexes.get(plan.slots);
  if (index === undefined) {
    const ofSymbol = new Map<SymbolId, SlotId>();
    for (const s of plan.slots) {
      if (s.source.kind !== 'derived') ofSymbol.set(s.source.symbol, s.id);
    }
    index = { byId: new Map(plan.slots.map(s => [s.id, s])), ofSymbol };
    slotIndexes.set(plan.slots, index);
  }
  return index;
}

/**
 * Ticket 2512: for each slot of `computes`, the indices of the others it
 * reads (a hoisted subtree that is one of them, ticket 2168), so the slots
 * a trial needs can be closed over what they read. One slot's, by its
 * index, is found when first asked (ticket 2735).
 */
export function uniformDepsOf(
  computes: readonly { slot: SlotId; expr: NodeId }[],
  plan: Plan,
  program: DrawnProgram
): (j: number) => number[] {
  const index = new Map(computes.map((c, j) => [c.slot, j]));
  const known = new Map<number, number[]>();
  return j => {
    const kept = known.get(j);
    if (kept) return kept;
    const c = computes[j];
    const found = new Set<number>();
    const root = program.node(c.expr);
    walkNodes(root, n => {
      const slot = n === root ? undefined : plan.hoisted[n.id];
      const j = slot !== undefined ? index.get(slot) : undefined;
      if (j !== undefined) {
        found.add(j);
        return undefined;
      }
      if (slot !== undefined) return undefined;
      if (n.op !== 'ref') return children(n);
      const s = program.symbols.get(n.symbol);
      const body =
        s.kind === 'definition' && !s.slider ? program.definitions.get(n.symbol) : undefined;
      return body && [body];
    });
    const out = [...found];
    known.set(j, out);
    return out;
  };
}

/** Whether a derived slot is computed from the host value `@time`. */
export function readsTime(slot: SlotId, plan: Plan): boolean {
  const { byId, ofSymbol } = slotIndex(plan);
  const s = byId.get(slot);
  if (!s || s.source.kind !== 'derived') return false;
  return s.source.reads.some(r => {
    const read = byId.get(ofSymbol.get(r)!);
    return read?.source.kind === 'host' && read.source.name === 'time';
  });
}
