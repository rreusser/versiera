/**
 * Phase: select (ADR D30 §2, D29 amendment 1; ticket 0211).
 *
 * The type phase gives every call its ℂ-correct signature (`match`):
 * `sqrt(x)` is complex `sqrt`, because `x` may be negative. This phase
 * decides, node by node, which algorithm computes it, and records it as
 * `impl` and `mode`, which capability and codegen read:
 *
 * - `real`: `match` is a real signature (case A, or a real-only function).
 * - `complex`: computed over ℂ with `match`.
 * - `real-or-nan` (ℝ⊥, case B): `match` is complex, but the real
 *   algorithm draws the same thing. `NaN` stands for "not real here".
 *
 * **Case B.** A `partial` node `n` is computed in ℝ⊥ when
 *
 * 1. its operation has a real signature, and that signature is ℂ-correct
 *    on `n`'s arguments where they are real: they are inside its real
 *    domain, or the domain declares `nonRealOutside` (off it the ℂ value
 *    is non-real and the real algorithm returns `NaN`);
 * 2. each complex-typed argument is itself ℝ⊥, at a position the complex
 *    signature declares `strict` (a non-real argument forces a non-real
 *    result, and `NaN` gives `NaN`); each branch of a conditional is a
 *    strict position (D45 B4, ticket 1061);
 * 3. every use of `n` is an ℝ⊥ parent (through a strict position, by 2),
 *    the root of a real drawing that drops non-real samples (an explicit
 *    curve, an implicit curve's `left − right`, a scalar field), the root
 *    of a number-valued display expression (D38 §4: undefined where it
 *    is not real, at every rate), or an argument the parent reads in ℝ
 *    anyway (`Typed.project`, D30 P3).
 *
 * Conservative by construction: a node with one other use (a point, a
 * complex field, a non-strict parent such as
 * `^2`, `exp`, `re`) is computed over ℂ for all its uses, because a
 * definition is one node with one algorithm (D30 P6). Condition 3 is
 * checked top-down by demotion until nothing changes.
 *
 * An ℝ⊥ node is re-annotated as `real` (its constraint the real part of
 * its ℂ constraint), so later phases treat it as the real number it is
 * wherever it is drawn. `match` keeps the ℂ-correct signature for
 * `describe`.
 *
 * The choice is part of a node's hash from here on (`algorithmHash`).
 *
 * D30 orders this phase before `capability`. Here `drawable` reads
 * capability annotations for the nodes it synthesizes, so capability runs
 * before `drawable` as it always has, and again after this phase, over
 * `impl`. It runs once more after the optional CAS pass, which retypes.
 */

import {
  addConstraints,
  createConstraint,
  multiplyConstraints,
  pointRange,
  unboundedConstraint,
  unboundedRange,
  type Constraint,
  type Range,
  type OperationRegistry,
  type SignatureMatch,
  isRealSignature,
  isStrictAt,
  realDomainStatus,
} from '@versiera/mathlib';
import { inferCapability } from './capability.js';
import { displayOwner, isConditionProperty } from './display.js';
import type { DrawnProgram } from './drawable.js';
import { redrawn } from './drawable.js';
import type { CompileContext } from './input.js';
import type { Node, NodeId, Program } from './ir.js';
import {
  children,
  longChain,
  mapAnnotate,
  payloadOf,
  statementRoots,
  structuralHash,
  walkNodes,
} from './ir.js';
import type { Rated } from './rate.js';
import type { SymbolId, SymbolTable } from './symbols.js';
import type { AlgorithmMode, Typed } from './type.js';

export interface SelectOptions {
  /**
   * No case B: every complex node stays complex. With the type phase's
   * `allComplex`, D30's forced all-ℂ plan, for the equivalence test.
   */
  allComplex?: boolean;
  /**
   * Definitions whose value is read as a number where it is real and as
   * `NaN` elsewhere (`Plan.value`, ticket 2826), as a curve's height is.
   */
  numbers?: readonly SymbolId[];
}

/** The operation an arithmetic node dispatches to (as in `type`). */
const OPERATOR: Record<'sum' | 'product' | 'power', string> = {
  sum: 'add',
  product: 'multiply',
  power: 'pow',
};

/** One use of a node: a parent's argument, or a drawing's root. */
type Use =
  | { kind: 'parent'; parent: NodeId; position: number }
  /** A `ref` reads a definition's body: the body is ℝ⊥ only if the ref is. */
  | { kind: 'ref'; ref: NodeId }
  | { kind: 'dropping' }
  | { kind: 'project' }
  | { kind: 'other' };

type AnyNode = Node<Typed>;

export function selectAlgorithms(
  program: DrawnProgram,
  ctx: CompileContext,
  options: SelectOptions = {}
): DrawnProgram {
  const chosen = chooseRealOrNan(program, ctx.registry, options);
  const { registry } = ctx;

  const rewritten = mapAnnotate<Rated, Partial<Typed>>(
    program,
    (node, kids, definition) => {
      if (node.op === 'ref') {
        const s = program.symbols.get(node.symbol);
        // A drawn value (D40 C5) has the drawing's type, not its body's.
        if (s.kind !== 'definition' || s.slider || s.drawn) return {};
        const body = definition(node.symbol);
        if (!body || body.ann.type === node.ann.type) return {};
        return body.ann.constraint
          ? { type: body.ann.type, constraint: body.ann.constraint }
          : { type: body.ann.type };
      }
      // A conditional (D45 B4, ticket 1061): real where its branches are.
      if (node.op === 'pick') {
        return chosen.has(node.id)
          ? { type: 'real', constraint: realPart(node.ann.constraint), mode: 'real-or-nan' }
          : {};
      }
      if (node.op !== 'call' && node.op !== 'sum' && node.op !== 'product' && node.op !== 'power') {
        return {};
      }
      const match = node.ann.match;
      if (!match) return {};
      if (chosen.has(node.id)) {
        const impl = realSignature(registry, nameOf(node, program.symbols), kids.length);
        if (impl) {
          return {
            type: 'real',
            constraint: realPart(node.ann.constraint),
            impl,
            mode: 'real-or-nan',
          };
        }
      }
      const mode: AlgorithmMode = isRealSignature(match.signature) ? 'real' : 'complex';
      return { impl: match, mode };
    },
    algorithmHash
  );

  // Capability reads `impl`: an ℝ⊥ node offers what the real signature does.
  const capable = inferCapability(rewritten as Program<Rated>).value;
  // Synthesized nodes (an implicit curve's `left − right`) follow their sides.
  return redrawn(capable, program.drawings, ctx);
}

/**
 * A node's hash with the algorithms chosen under it (ticket 2459). Later
 * phases share a value by its hash (a uniform slot, a kernel's
 * temporaries), so equal hashes must mean equal values: `sqrt(a)` in ℝ⊥
 * and `sqrt(a)` in ℂ are written alike and are not one value.
 */
function algorithmHash(
  node: Node<Rated & Partial<Typed>>,
  before: Node<unknown>
): Node<unknown>['hash'] {
  const real = node.ann.mode === 'real' || node.ann.mode === 'real-or-nan';
  const kids = children(node);
  const old = children(before);
  if (!real && kids.every((k, i) => k.hash === old[i].hash)) return node.hash;
  return structuralHash(
    node.op,
    `${payloadOf(node)}${real ? ':real' : ''}`,
    kids.map(k => k.hash)
  );
}

/** The name of the registry operation a node dispatches to. */
function nameOf(node: AnyNode, symbols: SymbolTable): string {
  if (node.op === 'call') return symbols.get(node.fn).name;
  return OPERATOR[node.op as 'sum' | 'product' | 'power'];
}

/** `name`'s all-real signature for `arity` arguments, as a match. */
function realSignature(
  registry: OperationRegistry,
  name: string,
  arity: number
): SignatureMatch | null {
  const found = registry.findSignatureMatch(name, Array(arity).fill('real'));
  if (!found || !isRealSignature(found.signature) || found.cost !== 0) return null;
  return found;
}

/** The real part of a constraint, on the real line; NaN bounds widened. */
function realPart(c: Constraint | undefined): Constraint {
  const r: Range = c?.real ?? unboundedRange();
  const sound = Number.isNaN(r.min.value) || Number.isNaN(r.max.value) ? unboundedRange() : r;
  return createConstraint(sound, pointRange(0));
}

/**
 * The nodes computed in ℝ⊥ (case B): the eligible ones (conditions 1 and
 * 2, bottom-up), less every one with a use that is not allowed
 * (condition 3), until nothing changes.
 */
export function chooseRealOrNan(
  program: DrawnProgram,
  registry: OperationRegistry,
  options: SelectOptions = {}
): Set<NodeId> {
  const chosen = new Set<NodeId>();
  if (options.allComplex) return chosen;

  // ── Uses ──
  const uses = new Map<NodeId, Use[]>();
  const nodes = new Map<NodeId, AnyNode>();
  const addUse = (n: AnyNode, use: Use) => {
    const list = uses.get(n.id);
    if (list) list.push(use);
    else uses.set(n.id, [use]);
  };
  const enter = (n: AnyNode): readonly AnyNode[] => {
    nodes.set(n.id, n);
    const project = new Set(n.ann.project ?? []);
    children(n).forEach((c, i) => {
      addUse(
        c,
        project.has(i) ? { kind: 'project' } : { kind: 'parent', parent: n.id, position: i }
      );
    });
    if (n.op === 'ref') {
      const body = program.definitions.get(n.symbol);
      if (body) {
        // A drawing's real `value` (D40 C5) reads the drawn number where it
        // is real (D30 §4), as the drawing does: a dropping consumer, so a
        // color that reads it keeps the field in ℝ⊥ (ticket 2062).
        const s = program.symbols.get(n.symbol);
        const drawnReal =
          s.kind === 'definition' &&
          s.drawn !== undefined &&
          !s.drawn.reduces &&
          n.ann.type === 'real' &&
          body.ann.type === 'complex';
        addUse(body, drawnReal ? { kind: 'dropping' } : { kind: 'ref', ref: n.id });
        return [body];
      }
    }
    return children(n);
  };
  const entered = new Set<NodeId>();
  const visit = (n: AnyNode) => walkNodes(n, enter, entered);

  const dropping = new Set<NodeId>();
  const skip = new Set<NodeId>();
  for (const drawing of program.drawings.values()) {
    const d = drawing.drawable;
    if (d.kind === 'explicit-curve' || d.kind === 'scalar-field') dropping.add(d.expr);
    if (d.kind === 'implicit-curve') {
      dropping.add(d.expr);
      // The sides are read through `left − right` only.
      skip.add(d.left);
      skip.add(d.right);
    }
  }
  // D38 §4 (amending D30 §2): a display expression's root is dropping
  // too: its realness test makes a non-real value and `NaN` the same,
  // undefined, at every rate. Not a condition (`omit`, D36 §5), whose
  // comparisons are not dropping consumers.
  for (const [id, stmt] of program.cells) {
    const owner = displayOwner(id);
    // A color's leaves are display roots too (D40 C7, ticket 1311), and
    // so is each fitted call's argument (D40 C11, ticket 1982), which
    // `statementRoots` lists.
    if (owner !== null && (stmt.form === 'color' || stmt.form === 'numbers')) {
      for (const leaf of statementRoots(stmt)) {
        if (leaf.ann.type !== 'boolean') dropping.add(leaf.id);
      }
      continue;
    }
    if (owner === null || stmt.form !== 'expression' || isConditionProperty(owner.property)) {
      continue;
    }
    if (stmt.body.ann.type !== 'boolean') dropping.add(stmt.body.id);
  }
  for (const symbol of options.numbers ?? []) {
    const body = program.definitions.get(symbol);
    if (body && body.ann.type !== 'boolean') dropping.add(body.id);
  }
  for (const id of dropping) {
    const n = program.node(id);
    addUse(n, { kind: 'dropping' });
    visit(n);
  }
  for (const stmt of program.cells.values()) {
    if (stmt.form === 'definition') {
      visit(stmt.body);
      continue;
    }
    for (const root of statementRoots(stmt)) {
      if (!skip.has(root.id) && !dropping.has(root.id)) addUse(root, { kind: 'other' });
      visit(root);
    }
  }
  for (const body of program.definitions.values()) visit(body);

  // ── Conditions 1 and 2, bottom-up ──
  const memo = new Map<NodeId, boolean>();
  const eligible = (n: AnyNode): boolean => {
    const known = memo.get(n.id);
    if (known !== undefined) return known;
    memo.set(n.id, false);
    const out = eligibleNode(n, eligible, program, registry);
    memo.set(n.id, out);
    return out;
  };
  for (const body of program.definitions.values()) eligible(body); // dependencies first
  for (const n of nodes.values()) if (eligible(n)) chosen.add(n.id);

  // ── Condition 3, top-down, by demotion ──
  const allowed = (use: Use): boolean => {
    switch (use.kind) {
      case 'dropping':
      case 'project':
        return true;
      case 'other':
        return false;
      case 'parent':
        return chosen.has(use.parent);
      case 'ref':
        return chosen.has(use.ref);
    }
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...chosen]) {
      const n = nodes.get(id) as AnyNode;
      const kidsOk = children(n).every(c => c.ann.type !== 'complex' || chosen.has(c.id));
      const bodyOk =
        n.op !== 'ref' ||
        (() => {
          const body = program.definitions.get(n.symbol);
          return body !== undefined && chosen.has(body.id);
        })();
      if (!kidsOk || !bodyOk || !(uses.get(id) ?? []).every(allowed)) {
        chosen.delete(id);
        changed = true;
      }
    }
  }
  return chosen;
}

/** Conditions 1 and 2 for one node, given its children's eligibility. */
function eligibleNode(
  n: AnyNode,
  eligible: (n: AnyNode) => boolean,
  program: DrawnProgram,
  registry: OperationRegistry
): boolean {
  if (n.ann.type !== 'complex') return false;
  if (n.op === 'ref') {
    const s = program.symbols.get(n.symbol);
    if (s.kind !== 'definition' || s.slider) return false;
    const body = program.definitions.get(n.symbol);
    return body !== undefined && eligible(body);
  }
  // D45 B4 (ticket 1061): each branch of a conditional is a strict
  // position (it passes its value through, or is not read), so the
  // conditional is ℝ⊥ when its complex branches are. Its condition is read
  // as comparisons are (`project`).
  if (isConditional(n)) {
    return n.terms.slice(1).every(m => m.ann.type !== 'complex' || eligible(m));
  }
  if (n.op !== 'call' && n.op !== 'sum' && n.op !== 'product' && n.op !== 'power') return false;
  const match = n.ann.match;
  if (!match) return false;
  const kids = children(n);
  if (n.op === 'power' && kids.length !== 2) return false;
  const real = realSignature(registry, nameOf(n, program.symbols), kids.length);
  if (!real) return false;

  // Condition 2: each complex argument is ℝ⊥, at a strict position.
  const constraints = kids.map(k => k.ann.constraint ?? unboundedConstraint());
  for (let i = 0; i < kids.length; i++) {
    if (kids[i].ann.type !== 'complex') continue;
    if (!eligible(kids[i])) return false;
    if (!strictAt(n, match, i, kids, constraints)) return false;
  }

  // Condition 1: the real signature is ℂ-correct where the arguments are real.
  const domain = real.signature.realDomain;
  if (!domain || domain.nonRealOutside) return true;
  const projected = constraints.map(c => realPart(c));
  return realDomainStatus(domain, projected) === 'inside';
}

/**
 * Whether argument `i` of `n` is a strict position of the complex
 * signature (D30 §2's table, registry data). An n-ary sum or product is
 * read as `term ∘ (the rest)`: the rest must be real-typed, and its
 * constraint is the fold of theirs.
 */
function strictAt(
  n: AnyNode,
  match: SignatureMatch,
  i: number,
  kids: readonly AnyNode[],
  constraints: readonly Constraint[]
): boolean {
  if (n.op !== 'sum' && n.op !== 'product') {
    return isStrictAt(match.signature, i, constraints);
  }
  const others = kids.filter((_, j) => j !== i);
  if (others.some(k => k.ann.type !== 'real')) return false;
  const rest = others
    .map(k => k.ann.constraint ?? unboundedConstraint())
    .reduce((a, b) => (n.op === 'sum' ? addConstraints(a, b) : multiplyConstraints(a, b)));
  return isStrictAt(match.signature, 0, [constraints[i], rest]);
}

/**
 * Whether a non-real value of `source` always makes `root` non-real:
 * every path from `root` down to `source` (through definitions) passes
 * only strict positions (D30 §2). Then the points where `source` is not
 * real are not drawn; otherwise (`sqrt(x)^2`) some of them may be. For
 * the drawing's `info` (D30 §7).
 */
export function strictPath(
  root: AnyNode,
  source: AnyNode,
  definition: (symbol: SymbolId) => AnyNode | undefined
): boolean {
  const contains = new Map<NodeId, boolean>();
  const reaches = (n: AnyNode): boolean => {
    if (n.id === source.id) return true;
    const known = contains.get(n.id);
    if (known !== undefined) return known;
    contains.set(n.id, false);
    const body = n.op === 'ref' ? definition(n.symbol) : undefined;
    const out = body ? reaches(body) : children(n).some(reaches);
    contains.set(n.id, out);
    return out;
  };
  const known = new Map<NodeId, boolean>();
  const strict = (n: AnyNode): boolean => {
    let out = known.get(n.id);
    if (out === undefined) known.set(n.id, (out = strictOnce(n)));
    return out;
  };
  const strictOnce = (n: AnyNode): boolean => {
    if (n.id === source.id) return true;
    if (n.op === 'ref') {
      const body = definition(n.symbol);
      return body !== undefined && strict(body);
    }
    const kids = children(n);
    if (isConditional(n)) {
      return n.ann.type === 'complex' && kids.every((k, i) => i === 0 || !reaches(k) || strict(k));
    }
    const match = n.ann.match;
    if (!match || n.ann.type !== 'complex' || (n.op === 'power' && kids.length !== 2)) {
      return false;
    }
    const constraints = kids.map(k => k.ann.constraint ?? unboundedConstraint());
    return kids.every(
      (k, i) => !reaches(k) || (strictAt(n, match, i, kids, constraints) && strict(k))
    );
  };
  for (const body of longChain(root, definition)) {
    reaches(body);
    strict(body);
  }
  return strict(root);
}

/**
 * A conditional (D45, ticket 1061): a `pick` whose index is a condition,
 * whether written `if(c, a, b)` or built by a comprehension's condition.
 */
function isConditional(n: AnyNode): n is Extract<AnyNode, { op: 'pick' }> {
  return n.op === 'pick' && n.terms[0].ann.type === 'boolean';
}
