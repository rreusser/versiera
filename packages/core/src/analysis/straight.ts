/**
 * Whether a curve is a straight line (ticket 1400): its value is
 * `m * t + b` in its independent axis `t`, with `m` and `b` the same for
 * every sample. Two points draw one, so the sampler spends its grid on
 * curves that bend.
 *
 * Read from the expression's shape, so it holds at every slider value. A
 * form it does not know is not straight: the curve is then sampled, which
 * draws the same line.
 */

import type { Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import type { Node, NodeId } from './ir.js';
import { longChain } from './ir.js';
import { axesOf } from './rate.js';
import type { SymbolId } from './symbols.js';

export function isStraight(root: Node<Capable>, axis: SymbolId, program: DrawnProgram): boolean {
  const known = new Map<NodeId, number | undefined>();
  for (const body of longChain(root, s => program.definitions.get(s))) {
    degreeIn(body, axis, program, known);
  }
  const degree = degreeIn(root, axis, program, known);
  return degree !== undefined && degree <= 1;
}

/**
 * The degree of a polynomial in `axis` whose coefficients do not read it,
 * or undefined for another form. Each node is answered once and kept in
 * `known`: an operand written many times is one node, with a number of
 * paths to it that doubles with each call of a function that reads its
 * argument twice (ticket 2815).
 */
function degreeIn(
  node: Node<Capable>,
  axis: SymbolId,
  program: DrawnProgram,
  known: Map<NodeId, number | undefined>
): number | undefined {
  if (known.has(node.id)) return known.get(node.id);
  const degree = degreeOf(node, axis, program, known);
  known.set(node.id, degree);
  return degree;
}

/** `degreeIn` for a node not answered yet. */
function degreeOf(
  node: Node<Capable>,
  axis: SymbolId,
  program: DrawnProgram,
  known: Map<NodeId, number | undefined>
): number | undefined {
  // A complex value is drawn only where it is real, which is not a line's domain.
  if (node.ann.type !== 'real') return undefined;
  // A family's member varies from curve to curve, not along one.
  if (!axesOf(node.ann.rate).includes(axis)) return 0;
  switch (node.op) {
    case 'ref': {
      if (node.symbol === axis) return 1;
      const body = program.definitions.get(node.symbol);
      return body && degreeIn(body, axis, program, known);
    }
    case 'sum':
    case 'product': {
      let degree = 0;
      for (const term of node.terms) {
        const d = degreeIn(term, axis, program, known);
        if (d === undefined) return undefined;
        degree = node.op === 'sum' ? Math.max(degree, d) : degree + d;
      }
      return degree;
    }
    default:
      return undefined;
  }
}
