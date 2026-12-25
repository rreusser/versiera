/**
 * A live cell's value as a caller holds it (D60 E5; tickets 2375, 2390),
 * and its numbers as the plan lays them out (`EditablePlan.numbers`).
 *
 * - a real: a number
 * - a boolean: `true` or `false`
 * - a complex number: `[re, im]`
 * - a string: a string (ticket 2391)
 * - a tuple: an array of its components, each as here: `[1, [0, 2]]`
 *   for `(1, 2i)`
 * - a list: an array of its members, each as here, so a list of lists
 *   is nested arrays
 * - a set: an array of its members in the order written
 *
 * The type says which is which: `[re, im]` and a 2-tuple are both an
 * array of two numbers.
 */

import type { EditableType } from '../analysis/editable.js';
import type { EditablePlan } from '../analysis/plan.js';

export type EditableValue = number | boolean | string | readonly EditableValue[];

/** Whether every member's type is the same, lengths included. */
function uniform(types: readonly EditableType[]): boolean {
  const first = JSON.stringify(types[0]);
  return types.every(t => JSON.stringify(t) === first);
}

/** What a value of `type` is written as, for a message. */
export function describeEditableType(type: EditableType): string {
  switch (type.kind) {
    case 'real':
      return 'a number';
    case 'boolean':
      return '`true` or `false`';
    case 'string':
      return 'a string';
    case 'complex':
      return 'a complex number as [re, im]';
    case 'tuple': {
      const n = type.components.length;
      if (type.components.every(c => c.kind === 'real')) {
        return `a point of ${n} numbers as [${Array.from({ length: n }, (_, k) => `x${k}`).join(', ')}]`;
      }
      return `a tuple of ${n} as [${type.components.map(describeEditableType).join(', ')}]`;
    }
    case 'list':
    case 'set': {
      const { members } = type;
      const what = type.kind === 'list' ? 'list' : 'set, as an array';
      if (members.length === 0) return `an empty ${what}, []`;
      if (uniform(members)) {
        return `a ${what} of ${members.length}, each ${describeEditableType(members[0])}`;
      }
      return `a ${what} of ${members.length}: [${members.map(describeEditableType).join(', ')}]`;
    }
  }
}

/** Whether `value` is not a value of `type`. */
function mismatch(type: EditableType, value: unknown): boolean {
  switch (type.kind) {
    case 'real':
      return typeof value !== 'number';
    case 'boolean':
      return typeof value !== 'boolean';
    case 'string':
      return typeof value !== 'string';
    case 'complex':
      return (
        !Array.isArray(value) || value.length !== 2 || !value.every(v => typeof v === 'number')
      );
    case 'tuple':
    case 'list':
    case 'set': {
      const parts = type.kind === 'tuple' ? type.components : type.members;
      return (
        !Array.isArray(value) ||
        value.length !== parts.length ||
        parts.some((p, k) => mismatch(p, value[k]))
      );
    }
  }
}

/**
 * Why `value` is not a value of the live cell `entry`, or `undefined`
 * when it is one. A value of another shape or length is refused (D60 E5):
 * a list keeps its length, and so does every collection in it.
 */
export function editableValueProblem(entry: EditablePlan, value: unknown): string | undefined {
  return mismatch(entry.type, value)
    ? `${entry.name} takes ${describeEditableType(entry.type)}`
    : undefined;
}

/**
 * The numbers of a value `editableValueProblem` accepts, in the plan's
 * order. `index` gives a string's, its text's index in the evaluator's
 * table (ticket 2391); without it a string has none, `NaN`.
 */
export function editableNumbers(
  type: EditableType,
  value: EditableValue,
  index: (text: string) => number = () => NaN
): number[] {
  switch (type.kind) {
    case 'real':
      return [value as number];
    case 'boolean':
      return [value ? 1 : 0];
    case 'string':
      return [index(value as string)];
    case 'complex':
      return [...(value as readonly number[])];
    case 'tuple':
    case 'list':
    case 'set': {
      const parts = type.kind === 'tuple' ? type.components : type.members;
      const values = value as readonly EditableValue[];
      return parts.flatMap((p, k) => editableNumbers(p, values[k], index));
    }
  }
}

/** The value the numbers hold, in the plan's order; `texts` is the table a string's indexes. */
export function editableFromNumbers(
  type: EditableType,
  numbers: readonly number[],
  texts: readonly string[] = []
): EditableValue {
  let at = 0;
  const read = (type: EditableType): EditableValue => {
    switch (type.kind) {
      case 'real':
        return numbers[at++];
      case 'boolean':
        return numbers[at++] !== 0;
      case 'string':
        return texts[numbers[at++]] ?? '';
      case 'complex':
        at += 2;
        return [numbers[at - 2], numbers[at - 1]];
      case 'tuple':
        return type.components.map(read);
      case 'list':
      case 'set':
        return type.members.map(read);
    }
  };
  return read(type);
}
