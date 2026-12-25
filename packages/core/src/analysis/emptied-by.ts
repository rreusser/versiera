/** The uniform slots whose `NaN` empties a drawing, for the evaluator to name (ADR D30 §6, §7). */

import type { Capable } from './capability.js';
import type { Drawable, DrawnProgram } from './drawable.js';
import { children, longChain, walkNodes, type Node, type NodeId } from './ir.js';
import { nodeText } from './node-text.js';
import type { EmptiedBy, SlotId } from './plan.js';
import { partiallyDefined } from './realness.js';
import type { SymbolId } from './symbols.js';

/**
 * ADR D30 §6, §7 (ticket 0497): the uniform slots computed in ℝ⊥ that a
 * real drawing reaches from its root through ℝ⊥ nodes only. `select`
 * makes a node ℝ⊥ only when every use is an ℝ⊥ parent at a strict
 * position or a dropping root, so a `NaN` in such a slot is `NaN` at
 * every sample: the drawing is empty. A slot reached any other way
 * (`sqrt(a) * x` with `a` in a range that includes 0 is ℂ) is not here.
 */
export function emptiedByOf(
  drawable: Drawable,
  program: DrawnProgram,
  hoisted: Readonly<Record<NodeId, SlotId>>
): EmptiedBy[] {
  if (
    drawable.kind !== 'explicit-curve' &&
    drawable.kind !== 'implicit-curve' &&
    drawable.kind !== 'scalar-field'
  ) {
    return [];
  }
  const out: EmptiedBy[] = [];
  const bodyOf = (n: Node<Capable>) =>
    n.op === 'ref' && program.symbols.get(n.symbol).kind === 'definition'
      ? program.definitions.get(n.symbol)
      : undefined;
  const modeOf = (node: Node<Capable>): string | undefined => {
    let n = node;
    for (let body = bodyOf(n); body; body = bodyOf(n)) n = body;
    return n.ann.mode;
  };
  walkNodes(program.node(drawable.expr), n => {
    // A list is not computed in a mode (ticket 2736): its members are.
    if (n.op === 'list') return n.members;
    if (modeOf(n) !== 'real-or-nan') return undefined;
    const slot = hoisted[n.id];
    if (slot !== undefined) {
      // A slot that may have no value (D45 B9, ticket 1061) empties the
      // drawing where the author asked: no warning.
      if (partiallyDefined(n, s => program.definitions.get(s))) return undefined;
      if (!out.some(e => e.slot === slot)) out.push({ slot, ...slotFacts(n, program) });
      return undefined;
    }
    const body = bodyOf(n);
    return body ? [body] : children(n);
  });
  return out;
}

/** The ℝ⊥ calls with a real domain under `root`, and the sliders and host values it reads. */
function slotFacts(
  root: Node<Capable>,
  program: DrawnProgram
): { sources: string[]; reads: SymbolId[] } {
  const sources: string[] = [];
  const reads = new Set<SymbolId>();
  // Whether a subtree has a source: only the innermost ones are named,
  // since a source's ℝ⊥ parent is NaN because of it (`log(a)`, not
  // `sqrt(log(a))`).
  const seen = new Map<NodeId, boolean>();
  const visit = (n: Node<Capable>): boolean => {
    const known = seen.get(n.id);
    if (known !== undefined) return known;
    seen.set(n.id, false);
    let found = false;
    if (n.op === 'ref') {
      const s = program.symbols.get(n.symbol);
      if (s.kind === 'host' || (s.kind === 'definition' && s.slider)) reads.add(n.symbol);
      const body = s.kind === 'definition' ? program.definitions.get(n.symbol) : undefined;
      found = body ? visit(body) : false;
    } else {
      found = children(n)
        .map(visit)
        .some(f => f);
      if (!found && n.ann.mode === 'real-or-nan' && n.ann.impl?.signature.realDomain) {
        const text = nodeText(n, program.symbols);
        if (!sources.includes(text)) sources.push(text);
        found = true;
      }
    }
    seen.set(n.id, found);
    return found;
  };
  for (const body of longChain(root, s => program.definitions.get(s))) visit(body);
  visit(root);
  if (sources.length === 0) sources.push(nodeText(root, program.symbols));
  return { sources, reads: [...reads].sort() };
}
