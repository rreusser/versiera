/**
 * A fill that varies across one drawing (ticket 2547): `polygon-fill-color`
 * or `-opacity` that reads the plane's names, computed per pixel in the
 * fill's shader.
 *
 * The shader runs once per pixel of one drawing of a set, so the set's
 * names are fixed there. `pixelCut` splits the expression along that line,
 * as `bakeCut` splits a field's: each largest subtree that does not read
 * the plane is an *input*, one number per drawing, computed on the CPU in
 * the set's sweep (in f64, with any function the CPU has), and what is
 * left runs on the GPU.
 */

import { selfTargets, type Capable } from './capability.js';
import { children, type Node, type NodeId } from './ir.js';
import { SELECTED } from './parse.js';
import { axesOf, readsOf } from './rate.js';
import type { RealnessContext } from './realness.js';
import type { SymbolId } from './symbols.js';

export interface PixelCut {
  /** The per-drawing inputs, one per distinct hash, real or true/false. */
  inputs: Node<Capable>[];
  /** An operation left for the shader that has no WGSL form. */
  blocker?: Node<Capable>;
}

/** Whether `node` reads one of the plane's names. */
export function readsPlane(node: Node<Capable>, plane: readonly SymbolId[]): boolean {
  return axesOf(node.ann.rate).some(a => plane.includes(a));
}

/**
 * The cut of `root` over the plane's symbols. With `members`, the drawing
 * is a set: a value that reads `selected` is an input too, since each
 * member reads its own (D59 P3).
 */
export function pixelCut(
  root: Node<Capable>,
  plane: readonly SymbolId[],
  { symbols, definition }: RealnessContext,
  members: boolean
): PixelCut {
  const inputs = new Map<Node<Capable>['hash'], Node<Capable>>();
  const seen = new Set<NodeId>();
  let blocker: Node<Capable> | undefined;
  // A `sum`'s index or an iterated state is bound inside its loop only.
  const inLoop = (s: SymbolId) => {
    const symbol = symbols.get(s);
    return (
      symbol.kind === 'bound' && (symbol.reduction !== undefined || symbol.iterate !== undefined)
    );
  };
  const perMember = (node: Node<Capable>) =>
    members && readsOf(node.ann.rate).some(s => symbols.get(s).name.startsWith(`${SELECTED}#`));
  const visit = (node: Node<Capable>): void => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    // A list is its members (ticket 2736): each an input where it is
    // fixed, the list never one number.
    if (node.op === 'list') return node.members.forEach(visit);
    const axes = axesOf(node.ann.rate);
    const fixed = !readsPlane(node, plane) && !axes.some(inLoop);
    if (fixed && axes.length === 0 && !perMember(node)) return;
    if (fixed && node.ann.type !== 'complex' && node.ann.capability.targets.includes('js')) {
      inputs.set(node.hash, node);
      return;
    }
    const s = node.op === 'ref' ? symbols.get(node.symbol) : undefined;
    const body =
      s?.kind === 'definition' && !s.slider && node.op === 'ref'
        ? (definition(node.symbol) as Node<Capable> | undefined)
        : undefined;
    if (body) return visit(body);
    for (const c of children(node)) visit(c);
    if (!selfTargets(node).includes('wgsl')) blocker ??= node;
  };
  visit(root);
  return { inputs: [...inputs.values()], ...(blocker ? { blocker } : {}) };
}
