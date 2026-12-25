/** Reading and writing one component of an editable value (D60 E3, tickets 1911, 2377). Pure. */

import type { EditableType } from '@versiera/core/analysis';
import type { EditableValue } from '@versiera/core/evaluator';

/** What each number of an editable value is, in the plan's order (ticket 2377). */
export function numberKinds(type: EditableType): ('real' | 're' | 'im' | 'boolean' | 'string')[] {
  switch (type.kind) {
    case 'real':
    case 'boolean':
    case 'string':
      return [type.kind];
    case 'complex':
      return ['re', 'im'];
    case 'tuple':
      return type.components.flatMap(numberKinds);
    case 'list':
    case 'set':
      return type.members.flatMap(numberKinds);
  }
}

/** The type of the component of `type` that the indexes `path` read. */
export function typeAt(type: EditableType, path: readonly number[]): EditableType {
  return path.reduce((t, k) => (t.kind === 'tuple' ? t.components[k] : t), type);
}

/** The component of a tuple's value that the indexes `path` read. */
export function valueAt(value: EditableValue, path: readonly number[]): EditableValue {
  return path.reduce<EditableValue>((v, k) => (v as EditableValue[])[k], value);
}

/** `value` with the component at `path` replaced; `value` itself is kept. */
export function withValueAt(
  value: EditableValue,
  path: readonly number[],
  to: EditableValue
): EditableValue {
  if (path.length === 0) return to;
  const [k, ...rest] = path;
  return (value as EditableValue[]).map((v, j) => (j === k ? withValueAt(v, rest, to) : v));
}

/**
 * Whether the component of `type` at `path` holds every number in
 * `changed`, by index in the plan's order.
 */
export function holdsNumbers(
  type: EditableType,
  path: readonly number[],
  changed: ReadonlySet<number>
): boolean {
  let from = 0;
  let t = type;
  for (const k of path) {
    if (t.kind !== 'tuple') return false;
    for (const before of t.components.slice(0, k)) from += numberKinds(before).length;
    t = t.components[k];
  }
  const end = from + numberKinds(t).length;
  return [...changed].every(i => i >= from && i < end);
}
