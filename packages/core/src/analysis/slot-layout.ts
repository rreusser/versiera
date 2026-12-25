/**
 * Where each uniform slot lives in the runtime's slot array (ticket 0056).
 *
 * The evaluator (§6) holds every slot's current value in one
 * `Float64Array`, and a JS stage kernel (§2.11) reads and writes that
 * same array as `u`. Both sides need one agreed layout, and it depends
 * only on the plan, so it lives here, below `compiler/` and `evaluator/`:
 *
 * - slots in `plan.slots` order (sorted by slot id);
 * - a `real` slot takes one entry, a `complex` slot two (re, then im).
 *
 * So `u_a` (real) at offset 0 and `u_d0` (complex) at offset 1 is read as
 * `u[0]` and `{ re: u[1], im: u[2] }`. The layout depends on which slots
 * exist, never on their values.
 */

import type { Plan, SlotId, UniformSlot } from './plan.js';

export interface SlotLayout {
  /** Offset of each slot's first entry. */
  offsets: Readonly<Record<SlotId, number>>;
  /** Entries in the array (a complex slot counts twice). */
  length: number;
}

export function slotLayout(plan: Pick<Plan, 'slots'>): SlotLayout {
  const offsets: Record<SlotId, number> = {};
  let length = 0;
  for (const slot of plan.slots) {
    offsets[slot.id] = length;
    length += slotWidth(slot);
  }
  return { offsets, length };
}

/** Entries one slot takes: 1 for real, 2 for complex. */
export function slotWidth(slot: Pick<UniformSlot, 'type'>): 1 | 2 {
  return slot.type === 'complex' ? 2 : 1;
}
