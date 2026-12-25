/** The members of a family of curves (ticket 1346), run one at a time. */

import type { FamilyPlan, SlotId } from '../analysis/plan.js';
import { steppedCount } from '../analysis/stepped.js';
import { cutShort, type Cut } from './assignments.js';
import type { SlotValues } from './slot-values.js';

/** The most members a family draws (ticket 1346); `elaborate` caps a constant count the same. */
export const FAMILY_MAX_MEMBERS = 1024;

/**
 * Run `f` once per member, every member slot written first: the bindings'
 * values in order, the last fastest. At most `FAMILY_MAX_MEMBERS` members,
 * and `cut` says when there are more.
 */
export function eachMember<T>(
  family: FamilyPlan,
  slots: SlotValues,
  f: () => T
): { members: T[]; cut?: Cut } {
  const { read, values, offsets } = slots;
  const factors = family.bindings.map(
    (b): { slots: readonly SlotId[]; rows: number[][]; count: number } => {
      if (b.kind === 'listed') {
        return { slots: b.slots, rows: b.rows.map(r => r.map(read)), count: b.rows.length };
      }
      const start = read(b.start);
      const step = read(b.step);
      const count = steppedCount(start, read(b.end), step);
      const n = Math.min(count, FAMILY_MAX_MEMBERS);
      return {
        slots: [b.slot],
        rows: Array.from({ length: n }, (_, k) => [start + k * step]),
        count,
      };
    }
  );
  const members: T[] = [];
  const visit = (j: number) => {
    if (members.length >= FAMILY_MAX_MEMBERS) return;
    if (j === factors.length) {
      members.push(f());
      return;
    }
    for (const row of factors[j].rows) {
      factors[j].slots.forEach((slot, k) => (values[offsets[slot]] = row[k]));
      visit(j + 1);
    }
  };
  visit(0);
  return {
    members,
    ...cutShort(
      members.length,
      factors.reduce((n, f) => n * f.count, 1)
    ),
  };
}
