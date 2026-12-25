/**
 * The optional CAS pass (docs/compiler.md §8, ticket 0062).
 *
 * `simplifyProgram` runs after `fold` when `options.simplify !== false`.
 * It is an optimization only: the pipeline is correct without it, and the
 * docs corpus is checked both ways (`packages/docs/test/cas-optional.test.ts`).
 *
 * Each tree (a definition's body, an expression cell's body, each side of
 * a relation, each coordinate and argument of what a cell draws) is lowered to a parser AST in which every `ref` is an
 * identifier named by its symbol id (`def:a`, `axis:x`), so the CAS can
 * never confuse two symbols that share a name. A call keeps its library
 * name, which is what the CAS's constant folding looks up. `simplify`
 * runs on that AST and the result is raised back to IR. A subtree the CAS
 * left as it was (same structural hash as a lowered subtree) is the
 * original IR node, with its id and origin; a new node gets a fresh id and
 * its tree's origin without a range. The root keeps its id, so drawings
 * and anything else that names it by id still find it.
 *
 * `type`, `rate` and `capability` then run again on the whole program
 * (each is a pure function, so re-running is calling it). The contract,
 * per changed tree, against the tree as it was:
 *
 * - its root's type is unchanged, or narrowed from `complex` to `real` on a
 *   `partial` root (D30 §2): a rewrite that holds in ℂ proved the value
 *   real where it was computed over ℂ and drawn where real, so the
 *   drawing is the same (`y = sqrt(x)^2` → `y = x`, ticket 0220);
 * - its root's rate is not raised (`rateAtLeast(old, new)`);
 * - its root keeps every target it had;
 * - re-running the phases reports nothing about its cell;
 * - every tree left as it was still keeps the contract (a rewritten
 *   definition reaches the cells that read it).
 *
 * A tree that breaks the contract is put back as it was and the phases
 * run again, until every rewritten tree keeps it. Drawable inference ran
 * before this pass, so what a cell draws never depends on it: the
 * drawings are carried over (`redrawn` rebuilds an implicit curve's
 * `left − right` over the new sides).
 *
 * Each tree is simplified in its cell's number system (`numbers`, ℂ
 * unless the cell computes in ℝ, ticket 0212), so only rewrites that hold
 * there apply (`cas/rewrites.ts`, ticket 0220). The CAS knows each
 * symbol's constraint as the `type` phase computed it (an axis is real,
 * a slider its range), which the `sqrt(u^2)` rules read. A library
 * function a rewrite introduces (`abs`) is added to the symbol table.
 *
 * A ref or an opaque node that may have no value (a missing branch of
 * `if` below it, through definitions: `partiallyDefined`, D45 B2) is
 * named in the CAS context's `noValue`, so no rule cancels it: with
 * `g := if(x > 0, x)`, `g - g` stays as written (D45 B6, ticket 1063).
 *
 * A `pick` that a call to `if` elaborates to is lowered back to that call
 * (ticket 2086), the pairs of one call together, so B6's rewrites and the
 * ordinary rules reach its conditions and values. A missing last value is
 * left out of the call, which is how the CAS knows there is none. The
 * call's callee carries its `origin` through the CAS. Any other `pick` is
 * opaque here, like `flow`.
 */

import { isOverflow } from './overflow.js';
import { createCASContext } from '../cas/context.js';
import type { NumberSystem } from '../cas/rewrites.js';
import type { Constraint } from '@versiera/mathlib';
import type { Symbol, SymbolTable } from './symbols.js';
import { createSymbolTable, symbolId } from './symbols.js';
import { partiallyDefinedIn, realnessOf } from './realness.js';
import { simplify } from '../cas/simplify.js';
import type { FoldMemo } from '../cas/simplify.js';
import type { CASContext } from '../cas/context.js';
import { leavesGap } from '../cas/undefined.js';
import { CONDITIONAL_NAME } from './conditional.js';
import type { AST } from '../parser/ast.js';
import {
  CallExpressionNode,
  ComparisonNode,
  IdentifierNode,
  LogicalAndNode,
  LogicalNotNode,
  LogicalOrNode,
  PowerNode,
  ProductNode,
  SumNode,
  BindingNode,
  RangeNode,
  ReduceNode,
  isReduceNode,
  isRangeNode,
  createBooleanNode,
  createNumericNode,
  isCallExpressionNode,
  isComparisonNode,
  isIdentifierNode,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isProductNode,
  isSumNode,
  isValueNode,
} from '../parser/ast.js';
import { isBooleanValue, isComplexValue, isRealValue } from '../values/main.js';
import type { Capable } from './capability.js';
import { inferCapability } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import { redrawn } from './drawable.js';
import type { CompileContext, PhaseResult } from './input.js';
import type {
  ConditionalOrigin,
  ElaboratedStatement,
  ListNode,
  Node,
  NodeId,
  Origin,
  Program,
} from './ir.js';
import {
  bindingNodes,
  callList,
  children,
  drawingArgNodes,
  listMisplaced,
  rebuild,
  indexNodes,
  isHoleFormat,
  mapDrawing,
  mapFamily,
  mapFits,
  mapPoints,
  payloadOf,
  statementRoots,
  structuralHash,
} from './ir.js';
import { inferRates, rateAtLeast } from './rate.js';
import type { Scalar, SymbolId } from './symbols.js';
import { inferTypes, realNodes } from './type.js';
import type { TypeOptions } from './type.js';
import { colorLeaves, mapColorTree, type ColorTree } from '../color/tree.js';

/** Where a tree sits in the program. */
type TreeKey =
  | { kind: 'definition'; symbol: SymbolId; cellId: string | undefined }
  /** `leaf<k>`: leaf `k` of a color property's tree, in `colorLeaves` order (ticket 1311). */
  /** `drawn<k>`: node `k` of `drawnNodes`: a coordinate or a drawing's argument (ticket 2650). */
  | {
      kind: 'cell';
      cellId: string;
      slot: 'body' | 'left' | 'right' | `leaf${number}` | `drawn${number}`;
    };

const keyString = (k: TreeKey) =>
  k.kind === 'definition' ? `def ${k.symbol}` : `cell ${k.cellId} ${k.slot}`;

type Bare = Node<object>;

/** A raised tree could not be expressed in IR: leave the tree as it was. */
class Unraisable extends Error {}

export function simplifyProgram(
  program: DrawnProgram,
  ctx: CompileContext,
  typeOptions: TypeOptions = {},
  numbers: (cellId: string | undefined) => NumberSystem = () => 'complex'
): PhaseResult<DrawnProgram> {
  const trees = collectTrees(program);
  let next = maxNodeId(program) + 1;
  const alloc = () => next++ as NodeId;
  const known = new Set(program.symbols.all().map(s => s.id));
  const added: Symbol[] = [];
  const libraryFunction = (name: string): SymbolId | undefined => {
    const id = symbolId(`lib:${name}`);
    if (known.has(id)) return id;
    if (!ctx.registry.hasOperation(name)) return undefined;
    known.add(id);
    added.push({ kind: 'library-function', id, name, arities: ctx.registry.getArities(name) });
    return id;
  };

  // Rewrite every tree the CAS changes.
  const rewrites = new Map<string, { key: TreeKey; root: Bare }>();
  // A tree computed in ℝ (ADR D30 §5, ticket 0212) is simplified with
  // the rules that hold in ℝ (ticket 0220): `sqrt(u)^2 → u` holds over ℂ
  // only. A tree only partly in ℝ (a `real` function inlined into a ℂ
  // cell) is left as it is: one CAS context has one number system.
  const real = realNodes(program, typeOptions.realCells ?? new Set());
  // Over the DAG: a node shared by several parents is visited once (ticket
  // 0961), and one shared by several trees once for them all (ticket 2736:
  // a list each member of another reads).
  const all = (p: (m: Bare) => boolean): ((root: Bare) => boolean) => {
    const known = new Map<Bare, boolean>();
    const go = (n: Bare): boolean => {
      let holds = known.get(n);
      if (holds === undefined) {
        known.set(n, true);
        holds = p(n) && children(n).every(go);
        known.set(n, holds);
      }
      return holds;
    };
    return go;
  };
  const noneReal = all(n => !real.has(n.id));
  const allReal = all(n => real.has(n.id));
  const systemOf = (root: Bare, cellId: string | undefined): NumberSystem | undefined => {
    if (real.size === 0 || noneReal(root)) return numbers(cellId);
    return allReal(root) ? 'real' : undefined;
  };
  const definition = (s: SymbolId) => program.definitions.get(s);
  const mayHaveNoValue = partiallyDefinedIn(definition);
  // Undefined on an interval (ticket 2591): a call or a power off its domain, read through refs.
  const leaves = (n: Node<Capable>): boolean => {
    if (n.op !== 'call' && n.op !== 'power') return false;
    const args: (Node<Capable> | undefined)[] =
      n.op === 'call' ? [...n.args] : [n.terms[0], n.terms.length === 2 ? n.terms[1] : undefined];
    return leavesGap(
      ctx.registry,
      n.op === 'call' ? libraryName(n.fn) : 'pow',
      args.map(a => ({ constraint: a?.ann.constraint, complex: a?.ann.type === 'complex' })),
      real.has(n.id)
    );
  };
  const mayHaveGap = partiallyDefinedIn(definition, leaves);
  /**
   * What the trees of one number system share (ticket 2742): a node read
   * by several trees is lowered, folded and raised once for them all. n
   * drawings that each read a chain of named points (a construction: each
   * midpoint of two before, each drawn) were n trees as deep as the chain,
   * each worked whole, and the program came out with n² nodes.
   */
  interface Shared {
    lowering: Lowering;
    cas: CASContext;
    folds?: FoldMemo;
    raised?: Map<AST, Bare>;
  }
  const sharedBy = new Map<NumberSystem, Shared>();
  const stateOf = (system: NumberSystem, shared: boolean): Shared => {
    const kept = shared ? sharedBy.get(system) : undefined;
    if (kept) return kept;
    const lowering = newLowering();
    const state: Shared = {
      lowering,
      cas: {
        ...createCASContext(ctx.registry, lowering.constraints, system),
        noValue: lowering.noValue,
        gaps: lowering.gaps,
      },
      ...(shared ? { folds: new WeakMap(), raised: new Map() } : {}),
    };
    if (shared) sharedBy.set(system, state);
    return state;
  };
  /** `root` as the CAS rewrites it in `system`, or undefined where it changes nothing. */
  const rewritten = (root: Node<Capable>, system: NumberSystem, keepId: boolean) => {
    const listOf = (list: ListNode<Capable>) => listIn(list, system);
    let state = stateOf(system, true);
    let lowered: Lowered;
    try {
      lowered = lower(root, mayHaveNoValue, mayHaveGap, listOf, state.lowering, true);
    } catch (e) {
      if (!(e instanceof Unshareable)) throw e;
      // A name this tree reads under another constraint than a tree before
      // it: worked alone, as every tree once was.
      state = stateOf(system, false);
      lowered = lower(root, mayHaveNoValue, mayHaveGap, listOf, state.lowering, false);
    }
    let simplified: AST;
    try {
      simplified = simplify(lowered.ast, state.cas, state.folds);
    } catch (e) {
      // Simplifying is optional, so a fault in it leaves the value as written; too deep is the program's.
      if (isOverflow(e)) throw e;
      return undefined;
    }
    if (simplified.hash === lowered.ast.hash && !lowered.relisted) return undefined;
    try {
      return raise(simplified, root, lowered, alloc, libraryFunction, keepId, state.raised);
    } catch (e) {
      if (e instanceof Unraisable) return undefined;
      throw e;
    }
  };
  /**
   * A list a call takes (ticket 2736), its members rewritten as they were
   * as the call's own arguments: each one alone, in the number system of
   * the tree that reads the call. Once for every tree that reads the list
   * in that system; the list itself where nothing changes.
   */
  const lists = new Map<ListNode<Capable>, Map<NumberSystem, Bare>>();
  const listIn = (list: ListNode<Capable>, system: NumberSystem): Bare => {
    let bySystem = lists.get(list);
    if (!bySystem) lists.set(list, (bySystem = new Map()));
    let out = bySystem.get(system);
    if (!out) {
      const members = list.members.map(m =>
        m.op === 'literal' || m.op === 'ref' ? m : (rewritten(m, system, false) ?? m)
      );
      out = members.every((m, k) => m === list.members[k])
        ? list
        : ({
            op: 'list',
            members,
            id: alloc(),
            origin: list.origin,
            hash: structuralHash(
              'list',
              '',
              members.map(m => m.hash)
            ),
            ann: {},
          } as Bare);
      bySystem.set(system, out);
    }
    return out;
  };
  for (const { key, root } of trees) {
    if (root.op === 'literal' || root.op === 'ref') continue;
    const system = systemOf(root, key.cellId);
    if (system === undefined) continue;
    const after = rewritten(root, system, true);
    if (after) rewrites.set(keyString(key), { key, root: after });
  }
  if (rewrites.size === 0) return { value: program, diagnostics: [] };

  // Re-annotate; put back every tree that breaks the contract, and repeat.
  const symbols: SymbolTable =
    added.length > 0 ? createSymbolTable([...program.symbols.all(), ...added]) : program.symbols;
  const realness = { symbols, definition, known: new Map<NodeId, boolean>() };
  const narrowable = (n: Node<Capable>) => realnessOf(n, realness) === 'partial';
  const originals = new Map(trees.map(t => [keyString(t.key), t.root]));
  for (;;) {
    const candidate = reannotate(program, symbols, rewrites, ctx, typeOptions);
    const broken = new Set<string>();
    for (const [k, { key }] of rewrites) {
      const before = originals.get(k)!;
      const after = rootOf(candidate.value, key);
      // A drawn element keeps its type: a complex one is read as a point.
      const narrow = !(key.kind === 'cell' && key.slot.startsWith('drawn')) && narrowable(before);
      if (!after || !keepsContract(before, after, narrow)) broken.add(k);
    }
    // A tree left as it was can still change through a rewritten
    // definition it reads (a narrower constraint can retype it): then put
    // back the definitions' rewrites (or every rewrite, if none is one).
    const untouchedChanged = trees.some(({ key, root }) => {
      if (rewrites.has(keyString(key))) return false;
      const after = rootOf(candidate.value, key);
      return !after || !keepsContract(root, after, narrowable(root));
    });
    if (untouchedChanged) {
      const defs = [...rewrites].filter(([, { key }]) => key.kind === 'definition');
      for (const [k] of defs.length > 0 ? defs : [...rewrites]) broken.add(k);
    }
    // The original program re-runs with no diagnostics (its failed cells
    // are already gone), so any diagnostic is the rewrites' doing.
    for (const d of candidate.diagnostics) {
      if (d.severity === 'info') continue;
      const hit = [...rewrites].filter(([, { key }]) => key.cellId === d.cellId);
      if (hit.length === 0) for (const k of rewrites.keys()) broken.add(k);
      else for (const [k] of hit) broken.add(k);
    }
    if (broken.size === 0) {
      return { value: redrawn(candidate.value, program.drawings, ctx), diagnostics: [] };
    }
    for (const k of broken) rewrites.delete(k);
    if (rewrites.size === 0) return { value: program, diagnostics: [] };
  }
}

function collectTrees(program: DrawnProgram): { key: TreeKey; root: Node<Capable> }[] {
  const ownerCell = new Map<SymbolId, string>();
  for (const [cellId, stmt] of program.cells) {
    if (stmt.form === 'definition') ownerCell.set(stmt.symbol, cellId);
  }
  const out: { key: TreeKey; root: Node<Capable> }[] = [];
  for (const [symbol, body] of program.definitions) {
    const cellId = ownerCell.get(symbol);
    // The view's complex variable is synthesized: nothing to simplify.
    if (cellId === undefined) continue;
    out.push({ key: { kind: 'definition', symbol, cellId }, root: body });
  }
  for (const [cellId, stmt] of program.cells) {
    if (stmt.form === 'expression') {
      out.push({ key: { kind: 'cell', cellId, slot: 'body' }, root: stmt.body });
    } else if (stmt.form === 'relation') {
      out.push({ key: { kind: 'cell', cellId, slot: 'left' }, root: stmt.left });
      out.push({ key: { kind: 'cell', cellId, slot: 'right' }, root: stmt.right });
    } else if (stmt.form === 'color') {
      // Each leaf is simplified as a display expression's body is (ticket 1311).
      leavesOf(stmt.tree).forEach((root, k) => {
        out.push({ key: { kind: 'cell', cellId, slot: `leaf${k}` }, root });
      });
    } else if (stmt.form === 'points' || stmt.form === 'drawing') {
      drawnNodes(stmt).forEach((root, k) => {
        out.push({ key: { kind: 'cell', cellId, slot: `drawn${k}` }, root });
      });
    }
  }
  return out;
}

/**
 * The numbers a `points` or `drawing` statement draws (ticket 2650), each
 * node once: coordinates, real arguments and the numbers in a label. Not
 * what says how many elements there are (the bindings, an `omit`), nor a
 * hole that picks one of the texts a string may be. None where lists of
 * unequal lengths are paired: an element past the end of one is left out
 * because it is `NaN`, so nothing that makes it a number may happen.
 */
function drawnNodes<A>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'points' | 'drawing' }>
): readonly Node<A>[] {
  // Once a statement: `rootOf` asks for node `k` of each of a drawing's n
  // nodes, and listing them again each time was n² for a polygon of n
  // named points (ticket 2742).
  let nodes = drawnOf.get(stmt) as readonly Node<A>[] | undefined;
  if (!nodes) drawnOf.set(stmt, (nodes = drawnNodesOf(stmt)));
  return nodes;
}
const drawnOf = new WeakMap<object, readonly Node<unknown>[]>();
function drawnNodesOf<A>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'points' | 'drawing' }>
): Node<A>[] {
  if (stmt.lengths) return [];
  const drawn = new Map<NodeId, Node<A>>();
  const counts = new Set(stmt.bindings.flatMap(bindingNodes).map(n => n.id));
  const add = (nodes: readonly Node<A>[]) => nodes.forEach(n => drawn.set(n.id, n));
  if (stmt.form === 'points') stmt.elements.forEach(add);
  else {
    for (const arg of stmt.elements.flatMap(call => call.args)) {
      if (arg.slot === 'points') {
        if (arg.padded) return [];
        arg.elements.forEach(add);
        arg.bindings.flatMap(bindingNodes).forEach(n => counts.add(n.id));
      } else if (arg.slot !== 'string' || (arg.texts ?? []).every(of => !of || isHoleFormat(of))) {
        add(drawingArgNodes(arg));
      }
    }
  }
  return [...drawn.values()].filter(n => !counts.has(n.id));
}

/**
 * A color tree's leaves, listed once a tree (ticket 2745): `rootOf` asks
 * for leaf `k` of each of a tree's n leaves, and listing them again each
 * time was n² for a color mixed from the one before it n times over.
 */
function leavesOf<A>(tree: ColorTree<Node<A>>): readonly Node<A>[] {
  let leaves = leavesOfTree.get(tree) as readonly Node<A>[] | undefined;
  if (!leaves) leavesOfTree.set(tree, (leaves = colorLeaves(tree)));
  return leaves;
}
const leavesOfTree = new WeakMap<object, readonly Node<unknown>[]>();

function rootOf(program: Program<Capable>, key: TreeKey): Node<Capable> | undefined {
  if (key.kind === 'definition') {
    return key.cellId !== undefined && program.cells.has(key.cellId)
      ? program.definitions.get(key.symbol)
      : undefined;
  }
  const stmt = program.cells.get(key.cellId);
  if (!stmt) return undefined;
  if (key.slot === 'body') return stmt.form === 'expression' ? stmt.body : undefined;
  if (key.slot.startsWith('leaf')) {
    return stmt.form === 'color'
      ? leavesOf(stmt.tree)[Number(key.slot.slice('leaf'.length))]
      : undefined;
  }
  if (key.slot.startsWith('drawn')) {
    return stmt.form === 'points' || stmt.form === 'drawing'
      ? drawnNodes(stmt)[Number(key.slot.slice('drawn'.length))]
      : undefined;
  }
  if (stmt.form !== 'relation') return undefined;
  return key.slot === 'left' ? stmt.left : stmt.right;
}

/**
 * §8: the same type (or `complex` narrowed to `real`, when `narrow`: the
 * root was `partial`), a rate no higher, every target kept.
 */
function keepsContract(before: Node<Capable>, after: Node<Capable>, narrow = false): boolean {
  const sameType =
    after.ann.type === before.ann.type ||
    (narrow && before.ann.type === 'complex' && after.ann.type === 'real');
  return (
    sameType &&
    rateAtLeast(before.ann.rate, after.ann.rate) &&
    before.ann.capability.targets.every(t => after.ann.capability.targets.includes(t))
  );
}

function maxNodeId(program: DrawnProgram): number {
  let max = 0;
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.id > max) max = n.id;
    for (const c of children(n)) visit(c);
  };
  for (const body of program.definitions.values()) visit(body);
  for (const stmt of program.cells.values()) statementRoots(stmt).forEach(visit);
  return max;
}

// ---------------------------------------------------------------------------
// IR → parser AST

/** A `pick` that a call to `if` elaborates to, and its missing last value. */
interface Conditional {
  origin: ConditionalOrigin;
  missing?: Node<Capable>;
}

interface Lowered {
  ast: AST;
  /** Every lowered subtree's AST hash → the IR node it came from. */
  byHash: ReadonlyMap<string, Node<Capable>>;
  /** Identifier names in the AST → the symbol they stand for. */
  refs: ReadonlyMap<string, SymbolId>;
  /** Library function names → the call's symbol. */
  fns: ReadonlyMap<string, SymbolId>;
  /** Each ref's constraint as the `type` phase computed it, by identifier name. */
  constraints: Map<string, Constraint>;
  /** The callee of each lowered `if` → the `pick` it came from. */
  conditionals: ReadonlyMap<AST, Conditional>;
  /** Identifier names whose node may have no value (D45 B2), for the CAS context. */
  noValue: Set<string>;
  /** Identifier names whose node may be undefined on an interval (ticket 2591). */
  gaps: Set<string>;
  /** A call under the root takes a list whose members the CAS rewrote (ticket 2736). */
  relisted: boolean;
}

/**
 * What lowering builds up: for one tree, or for every tree of one number
 * system (ticket 2742), where a node several trees read is lowered once.
 */
interface Lowering {
  byHash: Map<string, Node<Capable>>;
  refs: Map<string, SymbolId>;
  fns: Map<string, SymbolId>;
  constraints: Map<string, Constraint>;
  noValue: Set<string>;
  gaps: Set<string>;
  conditionals: Map<AST, Conditional>;
  /**
   * A node shared by several parents (an inlined argument) is lowered
   * once, to one AST node, so the AST is as shared as the IR and the CAS
   * folds it once (ticket 0961).
   */
  done: Map<Node<Capable>, AST>;
  /** A subtree over a list with rewritten members (ticket 2736). */
  relisted: Set<AST>;
  /** What each name was first lowered as: its constraint, and whether it may have no value or a gap. */
  named: Map<string, string>;
}

const newLowering = (): Lowering => ({
  byHash: new Map(),
  refs: new Map(),
  fns: new Map(),
  constraints: new Map(),
  noValue: new Set(),
  gaps: new Set(),
  conditionals: new Map(),
  done: new Map(),
  relisted: new Set(),
  named: new Map(),
});

/** A tree that reads a name as another tree of its number system does not: it is lowered alone. */
class Unshareable extends Error {}

function lower(
  root: Node<Capable>,
  mayHaveNoValue: (n: Node<Capable>) => boolean,
  mayHaveGap: (n: Node<Capable>) => boolean,
  /** A list a call takes, with its members rewritten. */
  listOf: (list: ListNode<Capable>) => Bare,
  state: Lowering = newLowering(),
  /** `state` is shared with other trees: a name must read as it did for them. */
  shared = false
): Lowered {
  const { byHash, refs, fns, constraints, noValue, gaps, conditionals, done, relisted, named } =
    state;
  /** The name of `n` in the AST, with what the CAS is told about it. */
  const name = (id: string, n: Node<Capable>): string => {
    const constraint = n.ann.constraint;
    const kind = mayHaveNoValue(n) ? 'no-value' : mayHaveGap(n) ? 'gap' : '';
    if (shared) {
      const as = `${kind}|${constraint ? JSON.stringify(constraint) : ''}`;
      const was = named.get(id);
      if (was === undefined) named.set(id, as);
      else if (was !== as) throw new Unshareable();
    }
    if (constraint) constraints.set(id, constraint);
    if (kind === 'no-value') noValue.add(id);
    else if (kind === 'gap') gaps.add(id);
    return id;
  };
  const opaque = (n: Node<Capable>): AST => new IdentifierNode(name(`$${n.op}:${n.hash}`, n));
  // The symbol table is not needed: a call's name is the library name,
  // which is the part of its id after `lib:`.
  // A subtree over a list with rewritten members is not the node it came
  // from: it is raised again, over the new list (ticket 2736).
  let relists = 0;
  const go = (n: Node<Capable>): AST => {
    const hit = done.get(n);
    if (hit) {
      if (relisted.has(hit)) relists++;
      return hit;
    }
    const before = relists;
    let ast: AST;
    switch (n.op) {
      case 'literal':
        // A missing value (D45 B2) is `NaN`, which the CAS would read as a
        // number with a value (`NaN^0` is 1): opaque and listed in
        // `noValue`, as a ref that may have no value is (ticket 2085).
        ast = n.origin.missing ? opaque(n) : literalAst(n.value);
        break;
      case 'ref':
        refs.set(n.symbol, n.symbol);
        ast = new IdentifierNode(name(n.symbol, n));
        break;
      case 'call': {
        const name = libraryName(n.fn);
        fns.set(name, n.fn);
        const list = callList(n.args);
        if (!list) {
          ast = new CallExpressionNode(new IdentifierNode(name), n.args.map(go));
          break;
        }
        // Ticket 2736: the list is one unknown to the CAS, which has no
        // rule that looks into a call that takes one; its members are
        // rewritten apart (`listOf`), once for every call that reads it.
        const now = listOf(list);
        const unknown = new IdentifierNode(`$list:${now.hash}`);
        byHash.set(unknown.hash, now as Node<Capable>);
        if (now !== list) relists++;
        ast = new CallExpressionNode(new IdentifierNode(name), [
          ...n.args.slice(0, -1).map(go),
          unknown,
        ]);
        break;
      }
      case 'list':
        return listMisplaced(n, 'was read as a number by the CAS pass');
      case 'sum':
        ast = new SumNode(n.terms.map(go));
        break;
      case 'product':
        ast = new ProductNode(n.terms.map(go));
        break;
      case 'power':
        ast = new PowerNode(n.terms.map(go));
        break;
      case 'not':
        ast = new LogicalNotNode(go(n.arg));
        break;
      case 'and':
        ast = new LogicalAndNode(n.terms.map(go));
        break;
      case 'or':
        ast = new LogicalOrNode(n.terms.map(go));
        break;
      case 'compare':
        ast = new ComparisonNode(n.cmp, go(n.left), go(n.right));
        break;
      case 'reduce': {
        if (n.reducer === 'min' || n.reducer === 'max') {
          // Ticket 1372: the CAS has no such reduce; opaque, as `flow`.
          ast = opaque(n);
          break;
        }
        // Opaque to the CAS (docs/compiler.md §2.12) but for its body, where the index is
        // a symbol like any other (cas/simplify.ts `Reduce`).
        refs.set(n.symbol, n.symbol);
        const [a, b, h] = n.bounds;
        ast = new ReduceNode(
          n.reducer,
          go(n.body),
          new BindingNode(new IdentifierNode(n.symbol), new RangeNode(go(a), go(b), go(h)))
        );
        break;
      }
      case 'pick':
        ast = n.origin.conditional && n.terms.length === 3 ? conditional(n) : opaque(n);
        break;
      case 'flow':
      case 'iterate':
        // Tickets 1347, 2160: opaque to the CAS, an unknown number; `raise`
        // finds the node again by the identifier's hash.
        ast = opaque(n);
        break;
    }
    if (relists !== before) relisted.add(ast);
    else if (!byHash.has(ast.hash)) byHash.set(ast.hash, n);
    done.set(n, ast);
    return ast;
  };
  /** `pick(c₁, pick(c₂, b, a₂), a₁)` as `if(c₁, a₁, c₂, a₂, b)`. */
  const conditional = (n: Node<Capable> & { op: 'pick' }): AST => {
    const origin = n.origin.conditional!;
    const args: AST[] = [];
    let missing: Node<Capable> | undefined;
    let rest: Node<Capable> = n;
    while (
      rest.op === 'pick' &&
      rest.terms.length === 3 &&
      rest.origin.conditional?.call === origin.call
    ) {
      const [condition, otherwise, value]: readonly Node<Capable>[] = rest.terms;
      args.push(go(condition), go(value));
      rest = otherwise;
    }
    if (rest.origin.missing) missing = rest;
    else args.push(go(rest));
    const callee = new IdentifierNode(CONDITIONAL_NAME);
    conditionals.set(callee, { origin, missing });
    return new CallExpressionNode(callee, args);
  };
  const ast = go(root);
  return {
    ast,
    byHash,
    refs,
    fns,
    constraints,
    conditionals,
    noValue,
    gaps,
    relisted: relisted.has(ast),
  };
}

function libraryName(fn: SymbolId): string {
  return fn.startsWith('lib:') ? fn.slice(4) : fn;
}

function literalAst(value: Scalar): AST {
  if (typeof value === 'boolean') return createBooleanNode(value);
  if (typeof value === 'number') return createNumericNode(value);
  return createNumericNode(value.re, value.im);
}

// ---------------------------------------------------------------------------
// parser AST → IR

function raise(
  ast: AST,
  root: Node<Capable>,
  lowered: Lowered,
  alloc: () => NodeId,
  libraryFunction: (name: string) => SymbolId | undefined,
  /** The root keeps its id; not a list's member, which other readers keep as it was. */
  keepId = true,
  /**
   * The nodes raised for the trees before this one (ticket 2742): a node
   * the CAS made for several trees is one node, with the origin of the
   * first tree that read it.
   */
  raised = new Map<AST, Bare>()
): Bare {
  const origin: Origin = { cellId: root.origin.cellId };
  /** The root's own, but for the call to `if`, which may have gone or come from below. */
  const rootOrigin = (conditional: ConditionalOrigin | undefined): Origin => {
    const { conditional: _was, ...rest } = root.origin;
    return conditional ? { ...rest, conditional } : rest;
  };
  const make = (
    body: Record<string, unknown> & { op: Bare['op'] },
    id?: NodeId,
    from: Origin = origin
  ): Bare => {
    const shaped = body as unknown as Bare;
    const hash = structuralHash(
      shaped.op,
      payloadOf(shaped),
      children(shaped).map(c => c.hash)
    );
    return {
      ...body,
      id: id ?? alloc(),
      origin: id === root.id ? rootOrigin(from.conditional) : from,
      hash,
      ann: {},
    } as unknown as Bare;
  };

  // The CAS shares what it was given shared: raise each AST node once.
  const go = (a: AST, id?: NodeId): Bare => {
    if (id !== undefined) return raiseNode(a, id);
    const hit = raised.get(a);
    if (hit) return hit;
    const out = raiseNode(a);
    raised.set(a, out);
    return out;
  };
  const raiseNode = (a: AST, id?: NodeId): Bare => {
    const same = lowered.byHash.get(a.hash);
    if (same && id === undefined) return same as Bare;
    if (same && same.id === id) return same as Bare;
    if (same) return make(bodyOf(same), id, same.origin);
    if (isValueNode(a)) {
      const v = a.value;
      let value: Scalar;
      if (isRealValue(v)) value = v.value;
      else if (isComplexValue(v)) value = { re: v.re, im: v.im };
      else if (isBooleanValue(v)) value = v.value;
      else throw new Unraisable();
      return make({ op: 'literal', value }, id);
    }
    if (isIdentifierNode(a)) {
      const symbol = lowered.refs.get(a.name);
      if (!symbol) throw new Unraisable();
      return make({ op: 'ref', symbol }, id);
    }
    const written = isCallExpressionNode(a) ? lowered.conditionals.get(a.callee) : undefined;
    if (written && isCallExpressionNode(a)) {
      const pairs = Math.floor(a.args.length / 2);
      let rest = a.args.length % 2 === 1 ? go(a.args[a.args.length - 1]) : written?.missing;
      if (!rest) throw new Unraisable();
      for (let k = pairs - 1; k >= 0; k--) {
        const pair = Math.min(k, written.origin.conditions.length - 1);
        const from = { ...origin, conditional: { ...written.origin, pair } };
        const terms: Bare[] = [go(a.args[2 * k]), rest, go(a.args[2 * k + 1])];
        rest = make({ op: 'pick', terms }, k === 0 ? id : undefined, from);
      }
      return rest;
    }
    if (isCallExpressionNode(a)) {
      // A call the CAS introduced (`abs`) names a library function.
      const fn = lowered.fns.get(a.callee.name) ?? libraryFunction(a.callee.name);
      if (!fn) throw new Unraisable();
      return make({ op: 'call', fn, args: a.args.map(x => go(x)) }, id);
    }
    if (isSumNode(a)) return make({ op: 'sum', terms: a.terms.map(x => go(x)) }, id);
    if (isProductNode(a)) return make({ op: 'product', terms: a.factors.map(x => go(x)) }, id);
    if (isPowerNode(a)) return make({ op: 'power', terms: a.terms.map(x => go(x)) }, id);
    if (isLogicalNotNode(a)) return make({ op: 'not', arg: go(a.arg) }, id);
    if (isLogicalAndNode(a)) return make({ op: 'and', terms: a.terms.map(x => go(x)) }, id);
    if (isLogicalOrNode(a)) return make({ op: 'or', terms: a.terms.map(x => go(x)) }, id);
    if (isComparisonNode(a)) {
      return make({ op: 'compare', cmp: a.operator, left: go(a.left), right: go(a.right) }, id);
    }
    if (isReduceNode(a)) {
      const symbol = lowered.refs.get(a.binding.variable.name);
      const { domain } = a.binding;
      if (!symbol || !isRangeNode(domain)) throw new Unraisable();
      return make(
        {
          op: 'reduce',
          reducer: a.operator,
          symbol,
          domain: 'range',
          bounds: [
            go(domain.start),
            go(domain.end),
            domain.step ? go(domain.step) : make({ op: 'literal', value: 1 }),
          ],
          body: go(a.body),
        },
        id
      );
    }
    throw new Unraisable();
  };
  // The root keeps its id, so a drawing that names it still finds it.
  return keepId ? go(ast, root.id) : go(ast);
}

/** A node's op and payload with its children, for rebuilding it under another id. */
function bodyOf(n: Node<Capable>): Record<string, unknown> & { op: Bare['op'] } {
  switch (n.op) {
    case 'literal':
      return { op: 'literal', value: n.value };
    case 'ref':
      return { op: 'ref', symbol: n.symbol };
    case 'call':
      return { op: 'call', fn: n.fn, args: n.args };
    case 'not':
      return { op: 'not', arg: n.arg };
    case 'compare':
      return { op: 'compare', cmp: n.cmp, left: n.left, right: n.right };
    case 'reduce':
      return {
        op: 'reduce',
        reducer: n.reducer,
        symbol: n.symbol,
        domain: n.domain,
        bounds: n.bounds,
        body: n.body,
      };
    case 'flow':
      return {
        op: 'flow',
        index: n.index,
        state: n.state,
        field: n.field,
        start: n.start,
        time: n.time,
        ...(n.complex ? { complex: true as const } : {}),
      };
    case 'iterate':
      return {
        op: 'iterate',
        index: n.index,
        state: n.state,
        ...(n.counter !== undefined ? { counter: n.counter } : {}),
        step: n.step,
        start: n.start,
        count: n.count,
        ...(n.done ? { done: n.done } : {}),
      };
    case 'list':
      return { op: 'list', members: n.members };
    default:
      return { op: n.op, terms: n.terms };
  }
}

// ---------------------------------------------------------------------------
// Re-annotation

/**
 * The program with each rewritten tree in place, every annotation dropped,
 * then `type`, `rate` and `capability` run again.
 */
function reannotate(
  program: DrawnProgram,
  symbols: SymbolTable,
  rewrites: ReadonlyMap<string, { key: TreeKey; root: Bare }>,
  ctx: CompileContext,
  typeOptions: TypeOptions = {}
): PhaseResult<Program<Capable>> {
  const stripped = new WeakMap<object, Bare>();
  const strip = (n: Bare): Bare => {
    const hit = stripped.get(n);
    if (hit) return hit;
    // `rebuild` knows every op's shape; a hand-written copy here once
    // missed `flow`, and a flow nested in a rewritten tree lost its field.
    const out = rebuild(n, children(n).map(strip), {}) as Bare;
    stripped.set(n, out);
    return out;
  };

  const byKey = new Map<string, Bare>();
  for (const [k, { root }] of rewrites) byKey.set(k, root);
  const pick = (key: TreeKey, original: Bare) => strip(byKey.get(keyString(key)) ?? original);

  const definitions = new Map<SymbolId, Bare>();
  const ownerCell = new Map<SymbolId, string>();
  for (const [cellId, stmt] of program.cells) {
    if (stmt.form === 'definition') ownerCell.set(stmt.symbol, cellId);
  }
  for (const [symbol, body] of program.definitions) {
    definitions.set(
      symbol,
      pick({ kind: 'definition', symbol, cellId: ownerCell.get(symbol) }, body as Bare)
    );
  }
  const cells = new Map<string, ElaboratedStatement<object>>();
  for (const [cellId, stmt] of program.cells) {
    switch (stmt.form) {
      case 'definition':
        cells.set(cellId, {
          form: 'definition',
          symbol: stmt.symbol,
          body: definitions.get(stmt.symbol)!,
        });
        break;
      case 'expression':
        cells.set(cellId, {
          form: 'expression',
          body: pick({ kind: 'cell', cellId, slot: 'body' }, stmt.body as Bare),
          ...(stmt.family ? { family: mapFamily(stmt.family, n => strip(n as Bare)) } : {}),
          // A fit's argument is measured as written (ticket 1982): folded only.
          ...mapFits(stmt.fits, n => strip(n as Bare)),
        });
        break;
      case 'relation':
        cells.set(cellId, {
          form: 'relation',
          left: pick({ kind: 'cell', cellId, slot: 'left' }, stmt.left as Bare),
          right: pick({ kind: 'cell', cellId, slot: 'right' }, stmt.right as Bare),
          ...(stmt.family ? { family: mapFamily(stmt.family, n => strip(n as Bare)) } : {}),
        });
        break;
      case 'function-definition':
      case 'tuple':
      case 'collection':
        cells.set(cellId, stmt);
        break;
      case 'shader':
        cells.set(cellId, { ...stmt, refs: stmt.refs.map(r => strip(r as Bare)) });
        break;
      case 'color':
        cells.set(cellId, {
          form: 'color',
          tree: mapColorTree(stmt.tree, (n, k) =>
            pick({ kind: 'cell', cellId, slot: `leaf${k}` }, n as Bare)
          ),
          ...(stmt.range ? { range: stmt.range } : {}),
          ...mapFits(stmt.fits, n => strip(n as Bare)),
        });
        break;
      case 'numbers':
        // A display list's members (ticket 2272): folded only.
        cells.set(cellId, { ...stmt, elements: stmt.elements.map(n => strip(n as Bare)) });
        break;
      case 'points':
      case 'drawing': {
        // Its coordinates and arguments; how many there are is folded only.
        const at = new Map(drawnNodes(stmt).map((n, k) => [n.id, k]));
        const f = (n: Node<Capable>): Bare => {
          const k = at.get(n.id);
          return k === undefined
            ? strip(n as Bare)
            : pick({ kind: 'cell', cellId, slot: `drawn${k}` }, n as Bare);
        };
        cells.set(cellId, stmt.form === 'points' ? mapPoints(stmt, f) : mapDrawing(stmt, f));
        break;
      }
    }
  }
  const bare: Program<object> = {
    symbols,
    graph: program.graph,
    ...(program.texts ? { texts: program.texts } : {}),
    order: program.order,
    cells,
    definitions,
    node: indexNodes(definitions, cells),
  };
  const typed = inferTypes(bare, ctx, typeOptions);
  const rated = inferRates(typed.value);
  const capable = inferCapability(rated.value);
  return {
    value: capable.value,
    diagnostics: [...typed.diagnostics, ...rated.diagnostics, ...capable.diagnostics],
  };
}
