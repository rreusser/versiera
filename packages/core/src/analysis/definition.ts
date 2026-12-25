/**
 * What a cell defines, read from its text (ticket 0057).
 *
 * The viewer needs this before it compiles: a slider's range defaults
 * from its literal (D28 §2), and `setValue` explains why a name is not a
 * slider. It hands the compiler strings only, so the parse happens here,
 * in math, with the same statement-form reading as the parse phase.
 */

import type { AST } from '../parser/ast.js';
import { isProductNode, isValueNode, patternNames } from '../parser/ast.js';
import { serialize } from '../parser/serialize.js';
import { isRealValue } from '../values/main.js';
import type { SourceRange } from './input.js';
import { expandEditable } from './editable.js';
import { booleanLiteral, parseProgram } from './parse.js';

export type DefinitionShape =
  /** The text does not parse (the compile reports why). */
  | { kind: 'unparsed' }
  /** Not a definition: a relation or an expression. */
  | { kind: 'other' }
  /** `f(t) := …` */
  | { kind: 'function'; name: string }
  /**
   * `(a, b) := …` (D52 §3), with the right-hand side's offsets when
   * known (ticket 2376: where `snapshot()` writes an editable value).
   * `pattern` is its left side as printed, and each of `names` is read
   * from the value by the indexes in `paths`: `b` of `((a, b), n)` by
   * `[0, 1]` (ticket 1911).
   */
  | {
      kind: 'destructure';
      pattern: string;
      names: readonly string[];
      paths: readonly (readonly number[])[];
      body?: SourceRange;
      /** Ticket 2861: its value is written out, one an editable cell may hold. */
      canEdit?: true;
    }
  /**
   * `m := …`. `literal` is set when the right-hand side is a real
   * literal (`1.3`, `-2`, `1e-3`), the shape a slider must have, with its
   * `[start, end)` offsets in the source when known.
   */
  | {
      kind: 'value';
      name: string;
      literal?: { value: number; range?: SourceRange };
      /** Ticket 2261: set when the right-hand side is `true` or `false`, a checkbox's shape. */
      boolean?: { value: boolean; range?: SourceRange };
      /**
       * D60 E5 (ticket 2376): the right-hand side's `[start, end)`
       * offsets in the source, when known, where `snapshot()` writes an
       * editable value's literal.
       */
      body?: SourceRange;
      /**
       * Ticket 2861: the right-hand side is written out (`2`, `(1, 2)`,
       * `[(0, 0), (1, 2)]`), a value an editable cell may hold; absent
       * for one that is computed (`a + 1`).
       */
      canEdit?: true;
    };

/** Whether `body` is a literal an editable cell may hold (D60 E1). */
function canEdit(name: string, body: AST): { canEdit?: true } {
  const read = expandEditable(name, body, []);
  return read !== null && !('error' in read) && !('limit' in read) ? { canEdit: true } : {};
}

export function readDefinition(source: string): DefinitionShape {
  const parsed = parseProgram({ cells: [{ id: 'cell', source }], axes: [], complex: null }).value
    .cells[0];
  const form = parsed.form;
  if (form === null) return { kind: 'unparsed' };
  if (form.kind === 'function-definition') return { kind: 'function', name: form.name };
  if (form.kind === 'destructure') {
    const r = form.body.range;
    const names = patternNames(form.pattern);
    return {
      kind: 'destructure',
      pattern: serialize(form.pattern),
      names: names.map(n => n.name.name),
      paths: names.map(n => n.path),
      ...(r ? { body: [r[0], r[1]] as SourceRange } : {}),
      ...canEdit(serialize(form.pattern), form.body),
    };
  }
  if (form.kind !== 'definition') return { kind: 'other' };
  const range = form.body.range;
  const body = {
    ...(range ? { body: [range[0], range[1]] as SourceRange } : {}),
    ...canEdit(form.name, form.body),
  };
  const flag = booleanLiteral(form.body);
  if (flag !== null) {
    return {
      kind: 'value',
      name: form.name,
      ...body,
      boolean: { value: flag, ...(range ? { range: [range[0], range[1]] as SourceRange } : {}) },
    };
  }
  const value = realLiteral(form.body);
  if (value === null) return { kind: 'value', name: form.name, ...body };
  return {
    kind: 'value',
    name: form.name,
    ...body,
    literal: { value, ...(range ? { range: [range[0], range[1]] as SourceRange } : {}) },
  };
}

/** A real literal, or `-1 * <real literal>` (how the parser reads `-2`). */
function realLiteral(node: AST): number | null {
  if (isValueNode(node)) return isRealValue(node.value) ? node.value.value : null;
  if (isProductNode(node) && node.factors.length === 2) {
    const [sign, magnitude] = node.factors.map(realLiteral);
    if (sign === -1 && magnitude !== null && magnitude >= 0) return -magnitude;
  }
  return null;
}
