/**
 * A missing last value lifted into its stage's omit (D45 B8, ticket 1067):
 * where a drawing's root has no value, the sample is left out, so the
 * drawing ends at the condition's edge.
 */

import type { Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import { LONG_CHAIN, children, definitionBody, walkNodes, type Node, type NodeId } from './ir.js';
import { axesOf } from './rate.js';
import type { SymbolId } from './symbols.js';

/**
 * Where a drawing's root has a value (D45 B8, ticket 1067): the root
 * reached through conditionals and definitions only. `value` is a value
 * (`node`, computed as it is), `missing` a missing last value, and a
 * `pick` chooses by its condition.
 */
export type Presence =
  | { kind: 'value'; node: Node<Capable> }
  | { kind: 'missing' }
  | {
      kind: 'pick';
      pick: Node<Capable>;
      condition: Node<Capable>;
      whenTrue: Presence;
      whenFalse: Presence;
    };

/**
 * A root's missing last values lifted into the stage's omit (D45 B8,
 * ticket 1067). The stage computes the root with each pick of `picks`
 * replaced by the member it maps to, and leaves a sample out where
 * `presence` is false.
 */
export interface Lift {
  presence: Presence;
  /** A pick with a missing member, by hash → the member computed in its place. */
  picks: ReadonlyMap<Node<Capable>['hash'], Node<Capable>>;
}

/**
 * The lift of `root`, or undefined when no missing last value is reached
 * from it through conditionals and definitions only. A pick is lifted only
 * where its condition varies over the drawing (a uniform one has no edge
 * to find, and its CPU kernel keeps computing only the taken branch, D45
 * B5) and its value has the pick's own type. The caller checks what the
 * conditions read (`liftable`).
 */
export function liftOf(root: Node<Capable>, program: DrawnProgram): Lift | undefined {
  const picks = new Map<Node<Capable>['hash'], Node<Capable>>();
  const bodyOf = (node: Node<Capable>): Node<Capable> | undefined => {
    const s = node.op === 'ref' ? program.symbols.get(node.symbol) : undefined;
    return s?.kind === 'definition' && !s.drawn ? definitionBody(node, program) : undefined;
  };
  const walk = (node: Node<Capable>, depth: number): Presence => {
    // A long chain of conditionals is computed as it is written (ticket 2604).
    if (depth > LONG_CHAIN) return { kind: 'value', node };
    let named: Node<Capable> | undefined;
    for (let body = bodyOf(node); body; body = bodyOf(body)) named = body;
    if (named) {
      const inner = walk(named, depth + 1);
      return inner.kind === 'value' ? { kind: 'value', node } : inner;
    }
    if (
      node.op !== 'pick' ||
      node.terms.length !== 3 ||
      node.terms[0].ann.type !== 'boolean' ||
      node.ann.rate.kind !== 'sample'
    ) {
      return { kind: 'value', node };
    }
    const [condition, m0, m1] = node.terms;
    const missing = m0.origin.missing ? m0 : m1.origin.missing ? m1 : undefined;
    const other = missing === m0 ? m1 : m0;
    if (
      missing &&
      (condition.ann.rate.kind !== 'sample' ||
        other.origin.missing ||
        other.ann.type !== node.ann.type)
    ) {
      return { kind: 'value', node };
    }
    const whenFalse: Presence = m0.origin.missing ? { kind: 'missing' } : walk(m0, depth + 1);
    const whenTrue: Presence = m1.origin.missing ? { kind: 'missing' } : walk(m1, depth + 1);
    if (whenFalse.kind === 'value' && whenTrue.kind === 'value') return { kind: 'value', node };
    if (missing) picks.set(node.hash, other);
    return { kind: 'pick', pick: node, condition, whenTrue, whenFalse };
  };
  const presence = walk(root, 0);
  return picks.size > 0 ? { presence, picks } : undefined;
}

/** The conditions of a presence, in tree order (each once). */
export function presenceConditions(p: Presence, out: Node<Capable>[] = []): Node<Capable>[] {
  if (p.kind !== 'pick') return out;
  if (!out.includes(p.condition)) out.push(p.condition);
  presenceConditions(p.whenTrue, out);
  presenceConditions(p.whenFalse, out);
  return out;
}

/**
 * Whether a lift may be planned (ticket 1067): every condition reads,
 * of what varies over the drawing, only `allowed` (what the stage's omit
 * kernel reads as the cell's own variable: an explicit curve's sample,
 * not the drawn `y`, D45 B8); and no pick on the lifted path occurs
 * anywhere else among `roots` (the stage's code shares equal subtrees by
 * hash, so a lifted pick elsewhere would be computed lifted there too).
 */
function liftable(
  lift: Lift,
  allowed: ReadonlySet<SymbolId>,
  roots: readonly Node<Capable>[],
  program: DrawnProgram
): boolean {
  const conditions = presenceConditions(lift.presence);
  if (conditions.some(c => axesOf(c.ann.rate).some(a => !allowed.has(a)))) return false;
  const path = new Set<Node<Capable>['hash']>();
  const leaves: Node<Capable>[] = [...conditions];
  const collect = (p: Presence) => {
    if (p.kind === 'value') leaves.push(p.node);
    if (p.kind !== 'pick') return;
    path.add(p.pick.hash);
    collect(p.whenTrue);
    collect(p.whenFalse);
  };
  collect(lift.presence);
  let shared = false;
  walkNodes([...leaves, ...roots], node => {
    shared ||= path.has(node.hash);
    if (shared) return undefined;
    const body = definitionBody(node, program);
    return body ? [body] : children(node);
  });
  return !shared;
}

/**
 * The roots of a CPU stage whose missing last values are lifted into its
 * omit (D45 B8, ticket 1067), from `candidates`, the drawing's roots; no
 * other of them may share a lifted pick.
 */
export function liftedRoots(
  candidates: readonly NodeId[],
  allowed: ReadonlySet<SymbolId>,
  program: DrawnProgram
): NodeId[] {
  const out: NodeId[] = [];
  for (const id of candidates) {
    const root = program.node(id);
    const lift = liftOf(root, program);
    if (!lift) continue;
    const rest = candidates.filter(o => o !== id).map(o => program.node(o));
    if (liftable(lift, allowed, rest, program)) out.push(id);
  }
  return out;
}
