/**
 * Which algorithm computes each call of a cell (ADR D30 §7, P7; ticket
 * 0211): the debugging view behind `Plot.describe(id, { algorithms: true })`.
 *
 * The optimization is invisible: `describe(id)` never mentions it. This
 * lists, for each call (and each operator that is not plain real
 * arithmetic) in the cell's own text, the algorithm `select` chose and
 * why.
 */

import { realDomainStatus } from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import { displayCellId } from './display.js';
import type { CompileContext, ProgramInput, SourceRange } from './input.js';
import type { Node, NodeId, Program } from './ir.js';
import { children, statementRoots } from './ir.js';
import type { AlgorithmMode, Typed } from './type.js';

export interface NodeAlgorithm {
  /** The subexpression as the cell writes it. */
  text: string;
  /** Half-open offsets into the cell's source. */
  range: SourceRange;
  /** The registry operation: `sqrt`, or `pow` for `**`. */
  function: string;
  /**
   * `real`: the real algorithm, ℂ-correct here. `real-or-nan`: the real
   * algorithm, `NaN` where the value is not real, which no use draws.
   * `complex`: computed over ℂ.
   */
  algorithm: AlgorithmMode;
  reason: string;
}

const OPERATOR: Record<string, string> = { sum: 'add', product: 'multiply', power: 'pow' };

/** Why `n` is computed as it is, in words. */
function reasonOf(n: Node<Typed>, mode: AlgorithmMode): string {
  const match = n.ann.match;
  const kids = children(n);
  switch (mode) {
    case 'real-or-nan':
      return 'its arguments may leave its real domain, but every use drops a value that is not real';
    case 'complex':
      return kids.some(k => k.ann.type === 'complex')
        ? 'an argument is complex'
        : 'its arguments may leave its real domain, and a use could make a non-real value real again';
    case 'real': {
      if (n.ann.project && n.ann.project.length > 0) {
        return 'it has no complex implementation, so it is computed in ℝ';
      }
      const domain = match?.signature.realDomain;
      if (!domain) return 'real arguments';
      const inside =
        realDomainStatus(
          domain,
          kids.map(k => k.ann.constraint).filter(c => c !== undefined)
        ) === 'inside';
      return inside
        ? 'its arguments are inside its real domain'
        : 'it has no complex implementation, so it is computed in ℝ';
    }
  }
}

/** The algorithm of each call in `cellId`'s own text, in source order. */
export function cellAlgorithms(
  program: Program<Typed>,
  cellId: string,
  source: string
): NodeAlgorithm[] {
  const stmt = program.cells.get(cellId);
  if (!stmt) return [];
  const out: NodeAlgorithm[] = [];
  const seen = new Set<NodeId>();
  const visit = (n: Node<Typed>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    const { range, cellId: from, inlinedFrom } = n.origin;
    const mode = n.ann.mode;
    const op = n.op === 'call' ? program.symbols.get(n.fn).name : OPERATOR[n.op];
    const listed =
      n.op === 'call' ||
      (mode !== undefined && mode !== 'real') ||
      n.ann.match?.signature.realDomain !== undefined;
    if (range && from === cellId && !inlinedFrom && mode && op && listed) {
      out.push({
        text: source.slice(range[0], range[1]),
        range: [range[0], range[1]],
        function: op,
        algorithm: mode,
        reason: reasonOf(n, mode),
      });
    }
    for (const c of children(n)) visit(c);
  };
  for (const root of statementRoots(stmt)) visit(root);
  return out.sort((a, b) => a.range[0] - b.range[0] || b.range[1] - a.range[1]);
}

/**
 * `cellAlgorithms` for one cell of `input`, through the whole pipeline
 * to `select`. Undefined for an unknown cell, a shader cell, or a cell
 * the pipeline excluded. With `property`, the cell's display expression
 * of that name instead (D38 §4), with ranges into its text.
 */
export function describeAlgorithms(
  input: ProgramInput,
  ctx: CompileContext,
  cellId: string,
  property?: string
): NodeAlgorithm[] | undefined {
  const cell = input.cells.find(c => c.id === cellId);
  if (!cell || cell.kind === 'shader') return undefined;
  const id = property === undefined ? cellId : displayCellId(cellId, property);
  const source = property === undefined ? cell.source : cell.display?.[property];
  if (source === undefined) return undefined;
  const { program } = analyzeAndPlan(input, ctx).value;
  if (!program.cells.has(id)) return undefined;
  return cellAlgorithms(program, id, source);
}
