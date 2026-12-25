/**
 * The errors of an expression that a stage needs on a target it cannot run
 * on: which operation stops it, and why the stage needs it there.
 */

import { SAME_TEXT } from '@versiera/mathlib';
import type { Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import type { Diagnostic, SourceRange } from './input.js';
import { children, type Node, type NodeId } from './ir.js';
import { LIMITS, limitMessage, type LimitId } from './limits.js';
import { nodeText } from './node-text.js';
import type { SymbolTable } from './symbols.js';

export const TARGET_LABEL = { js: 'CPU', wgsl: 'GPU' } as const;

/** A `plan` error for a stage whose target the expression cannot run on. */
export function blocked(
  cellId: string,
  expr: Node<Capable>,
  target: 'js' | 'wgsl',
  why: string,
  program: DrawnProgram
): Diagnostic {
  const id = expr.ann.capability.blockedBy[target] ?? expr.id;
  return blockedAt(cellId, id, target, why, program);
}

/** The limit an operation that no shader computes has of its own, if any. */
export function limitOfBlocker(blocker: Node<Capable>, symbols: SymbolTable): LimitId | undefined {
  if (blocker.op === 'flow') return 'flow-reads-axes';
  return blocker.op === 'call' && symbols.get(blocker.fn).name === SAME_TEXT
    ? 'string-compare-per-pixel'
    : undefined;
}

/** A `plan` error naming the operation at `id`, which `target` cannot run. */
export function blockedAt(
  cellId: string,
  id: NodeId,
  target: 'js' | 'wgsl',
  why: string,
  program: DrawnProgram
): Diagnostic {
  const { symbols } = program;
  const blocker = program.node(id);
  const range: SourceRange | undefined =
    blocker.origin.cellId === cellId && !blocker.origin.inlinedFrom
      ? blocker.origin.range
      : undefined;
  // A flow is integrated on the CPU (D46), and the texts of numbers are
  // compared there (ticket 1955): one per pixel is a limit.
  const limit = limitOfBlocker(blocker, symbols);
  if (limit) {
    return {
      severity: 'error',
      phase: 'plan',
      message: limitMessage(limit),
      code: 'not-supported',
      limit,
      cellId,
      ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
    };
  }
  return {
    severity: 'error',
    phase: 'plan',
    message:
      `${operationName(blocker, symbols)} can't run on the ${TARGET_LABEL[target]} yet, and ${why}` +
      (realHint(blocker) || (target === 'wgsl' ? `; ${LIMITS['function-target'].instead}` : '')),
    code: 'not-supported',
    limit: 'function-target',
    cellId,
    ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
  };
}

/**
 * ADR D30 §6 (ticket 0212): a call on real arguments that is computed over
 * ℂ (they may leave its real domain) has a real algorithm, which an ℝ
 * cell would use. The hint says how to ask for it; the pipeline never
 * switches on its own, as that would change what is drawn.
 */
function realHint(node: Node<Capable>): string {
  const impl = node.ann.impl ?? node.ann.match;
  if (!impl || !impl.signature.argTypes.includes('complex')) return '';
  if (!children(node).every(k => k.ann.type === 'real')) return '';
  return '; set `"numbers": "real"` on the cell to compute it in real numbers';
}

export function operationName(node: Node<Capable>, symbols: SymbolTable): string {
  if (node.op === 'call') return `\`${symbols.get(node.fn).name}\``;
  const text = nodeText(node, symbols);
  return text.length <= 60 ? `\`${text}\`` : 'part of this';
}
