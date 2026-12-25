/**
 * A live cell's value written back as a literal (D60 E1, E5; ticket
 * 2376): what `Plot.snapshot()` puts in the cell's `value` after a
 * control or the host moved it, so the definition reads as it now is.
 *
 * - a real: `1.3`, `-2`, `1e-7`
 * - a boolean: `true`, `false`
 * - a complex number: `2 + 3i`, `2 - 3i`
 * - a string: `'peak'`, its quotes and placeholders escaped
 * - a tuple: `(1.3, 2.4)`, `(1,)`, `(1, 0 + 2i)`
 * - a list: `[(0, 0), (1, 2)]`, `[[1, 2], [3]]`
 * - a set: `{1, 2}`, its members in the order the value gives them
 *
 * Each number is written as JavaScript's shortest text for it, which
 * reads back as the same number, so a snapshot set again holds the
 * value it was taken from.
 */

import { stringLiteral, type EditableType } from '../analysis/editable.js';
import type { EditableValue } from './editable-value.js';

function number(v: number): string {
  return String(v);
}

/**
 * The literal of `value`, a value of `type` in the shape
 * `Evaluator.editable` gives (`editableValueProblem` accepts it).
 */
export function editableLiteral(type: EditableType, value: EditableValue): string {
  switch (type.kind) {
    case 'real':
      return number(value as number);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return stringLiteral(value as string);
    case 'complex': {
      const [re, im] = value as readonly number[];
      return im < 0 || Object.is(im, -0)
        ? `${number(re)} - ${number(-im)}i`
        : `${number(re)} + ${number(im)}i`;
    }
    case 'tuple': {
      const items = value as readonly EditableValue[];
      const parts = type.components.map((c, k) => editableLiteral(c, items[k]));
      return parts.length === 1 ? `(${parts[0]},)` : `(${parts.join(', ')})`;
    }
    case 'list':
    case 'set': {
      const items = value as readonly EditableValue[];
      const parts = type.members.map((m, k) => editableLiteral(m, items[k]));
      const [open, close] = type.kind === 'list' ? ['[', ']'] : ['{', '}'];
      return `${open}${parts.join(', ')}${close}`;
    }
  }
}
