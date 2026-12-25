/** Which subtrees of a field its shader samples from lookup textures (ticket 0059). */

import { selfTargets, type Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import { children, definitionBody, type Node, type NodeId } from './ir.js';
import { axesOf } from './rate.js';
import { partiallyDefined } from './realness.js';
import type { SymbolId } from './symbols.js';

/**
 * The cut of a field (ticket 0059, §2.10 step 3): the subtrees its shader
 * samples from lookup textures, or the node that stops it running on the
 * GPU. Top-down, so each bake is maximal: the first node on a path that
 * lacks `wgsl`, is sample-rate over exactly one axis, is real and can run
 * on `js`. A uniform subtree is computed on the CPU and passed in, so it
 * only needs `js`. Equal subtrees (same hash) share one bake.
 */
export function bakeCut(
  root: Node<Capable>,
  program: DrawnProgram
): { bakes: Node<Capable>[] } | { blocker: NodeId } {
  const bakes = new Map<string, Node<Capable>>();
  const seen = new Set<NodeId>();
  const visit = (node: Node<Capable>): NodeId | undefined => {
    if (seen.has(node.id)) return undefined;
    seen.add(node.id);
    const cap = node.ann.capability;
    if (cap.targets.includes('wgsl')) return undefined;
    // A list is its members (ticket 2736): never a table itself.
    if (node.op === 'list') {
      for (const c of node.members) {
        const b = visit(c);
        if (b !== undefined) return b;
      }
      return undefined;
    }
    if (node.ann.rate.kind !== 'sample') {
      return cap.targets.includes('js') ? undefined : (cap.blockedBy.js ?? node.id);
    }
    if (
      axesOf(node.ann.rate).length === 1 &&
      !isIndex(axesOf(node.ann.rate)[0], program) &&
      node.ann.type === 'real' &&
      cap.targets.includes('js') &&
      // A lookup table of a value that may have none (D45 B2) is ticket 1062's.
      !partiallyDefined(node, s => program.definitions.get(s))
    ) {
      if (!bakes.has(String(node.hash))) bakes.set(String(node.hash), node);
      return undefined;
    }
    const body = definitionBody(node, program);
    if (body) return visit(body);
    for (const c of children(node)) {
      const b = visit(c);
      if (b !== undefined) return b;
    }
    // Every child runs (or is baked); the node's own operation does not.
    return selfTargets(node).includes('wgsl') ? undefined : node.id;
  };
  const blocker = visit(root);
  return blocker === undefined ? { bakes: [...bakes.values()] } : { blocker };
}

/**
 * A `sum`/`prod` index (D53 §6): sampled over inside its body only, so a
 * subtree that reads it is computed in the loop, never baked over it.
 */
function isIndex(symbol: SymbolId, program: DrawnProgram): boolean {
  const s = program.symbols.get(symbol);
  // An iterated state (ticket 2160) is bound inside its loop the same way.
  return s.kind === 'bound' && (s.reduction !== undefined || s.iterate !== undefined);
}
