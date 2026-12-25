/**
 * What the type phase derived for a cell, as text (ADR D30 §3, ticket
 * 0210): each subexpression of the cell's source, its type, and its
 * constraint. A debug view: `Plot.describe(id, { constraints: true })`
 * shows it, and ticket 0211's algorithm selection reads the same
 * constraints.
 */

import { type Constraint, formatRange } from '@versiera/mathlib';
import { analyze } from './analyze.js';
import type { CompileContext, ProgramInput, SourceRange } from './input.js';
import type { Node, NodeId, Program } from './ir.js';
import { children, statementRoots } from './ir.js';
import type { Typed, ValueType } from './type.js';

/** One subexpression of a cell and what the type phase knows about it. */
export interface NodeConstraint {
  /** The subexpression as the cell writes it. */
  text: string;
  /** Half-open offsets into the cell's source. */
  range: SourceRange;
  type: ValueType;
  /**
   * `[0, 10]`, `ℝ` (any real number), or for a complex value
   * `re ∈ …, im ∈ …`. Absent for a boolean.
   */
  constraint?: string;
}

/** A constraint as text: its real range for a real value, both ranges otherwise. */
export function formatConstraint(type: ValueType, c: Constraint | undefined): string | undefined {
  if (type === 'boolean') return undefined;
  if (!c) return type === 'real' ? 'ℝ' : 'ℂ';
  if (type === 'real') return formatRange(c.real);
  const whole = (r: Constraint['real']) => r.min.value === -Infinity && r.max.value === Infinity;
  if (whole(c.real) && whole(c.imag)) return 'ℂ';
  return `re ∈ ${formatRange(c.real)}, im ∈ ${formatRange(c.imag)}`;
}

/**
 * The typed subexpressions of `cellId` that come from its own text, in
 * source order, outermost first, one per source range. Nodes inlined from
 * a user function, or synthesized, have no text of their own and are
 * left out.
 */
export function cellConstraints(
  program: Program<Typed>,
  cellId: string,
  source: string
): NodeConstraint[] {
  const stmt = program.cells.get(cellId);
  if (!stmt) return [];
  const out: NodeConstraint[] = [];
  const seenNodes = new Set<NodeId>();
  const seenRanges = new Set<string>();
  const visit = (n: Node<Typed>) => {
    if (seenNodes.has(n.id)) return;
    seenNodes.add(n.id);
    const { range, cellId: from, inlinedFrom } = n.origin;
    // A list node (ticket 2736) is not a value with a type of its own.
    if (n.op !== 'list' && range && from === cellId && !inlinedFrom) {
      const key = `${range[0]}:${range[1]}`;
      if (!seenRanges.has(key)) {
        seenRanges.add(key);
        const constraint = formatConstraint(n.ann.type, n.ann.constraint);
        out.push({
          text: source.slice(range[0], range[1]),
          range: [range[0], range[1]],
          type: n.ann.type,
          ...(constraint !== undefined ? { constraint } : {}),
        });
      }
    }
    for (const c of children(n)) visit(c);
  };
  for (const root of statementRoots(stmt)) visit(root);
  return out.sort((a, b) => a.range[0] - b.range[0] || b.range[1] - a.range[1]);
}

/**
 * Run the analysis on `input` and describe what the type phase derived
 * for `cellId`; `undefined` when the cell does not reach the type phase
 * (an unknown id, or a cell an earlier error excluded).
 */
export function describeConstraints(
  input: ProgramInput,
  ctx: CompileContext,
  cellId: string
): NodeConstraint[] | undefined {
  const cell = input.cells.find(c => c.id === cellId);
  if (!cell || cell.kind === 'shader') return undefined;
  const program = analyze(input, ctx).value;
  if (!program.cells.has(cellId)) return undefined;
  return cellConstraints(program, cellId, cell.source);
}
