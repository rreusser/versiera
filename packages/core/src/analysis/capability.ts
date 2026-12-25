/**
 * Phase 7: capability (docs/compiler.md §2.7, ADR D29).
 *
 * For every node of the rated IR, which targets can compute it, and for
 * each target that cannot, the node that blocks it.
 *
 * `self(n)` is what the node's own operation offers for its inferred
 * types, read from the signature `select` chose (`n.ann.impl`, ticket
 * 0211), or before it runs the one `type` chose (`n.ann.match`): `js` if it
 * has `js-runtime` or `js-eval`, `wgsl` if it has `wgsl`. Real
 * arithmetic reads its signature like any call: the registry's real
 * signatures declare the raw operator on every target (ticket 0235).
 * Literals, refs, logic, comparisons and arithmetic with no registry
 * operation at all (codegen's raw operator) offer both. A `ref` to a
 * definition takes the capability
 * of that definition's body.
 *
 * - A **sample-rate** node intersects `self(n)` with its sample-rate
 *   children only. A constant or uniform child is computed on the CPU
 *   and passed in, so it does not restrict the node, as long as it can
 *   run on `js`; if it cannot, it blocks every target.
 * - A **constant or uniform** node intersects `self(n)` with all its
 *   children.
 * - `blockedBy[t]` is the deepest node that blocks `t`, so a message can
 *   say "besselj0 has no WGSL implementation" rather than "this cannot
 *   run on the GPU".
 *
 * Diagnostics (`plan`, `error`, O8): a cell some node of which no target
 * can run, naming the operations that block it. The cell is excluded,
 * and so is every cell that depends on it (one warning each), as in
 * `type`. A node with one target is not diagnosed: only staging knows
 * whether that is the target it needs.
 */

import { dependsOnError } from './name-messages.js';
import { nodeText } from './node-text.js';
import type { CompilationTarget, TargetImplementations } from '@versiera/mathlib';
import type { Diagnostic, PhaseResult, SourceRange } from './input.js';
import type { ElaboratedStatement, Node, NodeId, Program } from './ir.js';
import { children, indexNodes, mapAnnotate, statementRoots } from './ir.js';
import type { Rated } from './rate.js';
import type { SymbolId, SymbolTable } from './symbols.js';
import { drawnValueId, isDrawnValueId } from './symbols.js';
import { displayOwner } from './display.js';

/** The targets the compiler stages onto: the CPU (`js`) and the GPU (`wgsl`). */
export type Target = 'js' | 'wgsl';

/** Every target, in a fixed order. */
export const TARGETS: readonly Target[] = ['js', 'wgsl'];

/** The registry implementations that provide each target. */
const PROVIDERS: Readonly<Record<Target, readonly CompilationTarget[]>> = {
  js: ['js-runtime', 'js-eval'],
  wgsl: ['wgsl'],
};

export interface Capability {
  /**
   * For a sample-rate node: the targets that can evaluate this whole node
   * per sample, with its constant and uniform subtrees passed in as
   * values. For a constant or uniform node: the targets that can compute
   * its value (in practice only `js` matters; these run on the CPU).
   */
  targets: readonly Target[];
  /** For each target missing from `targets`: the node that blocks it (itself or a descendant). */
  blockedBy: Partial<Record<Target, NodeId>>;
}

export interface Capable extends Rated {
  capability: Capability;
}

/** The targets a registry signature's implementations provide. */
export function targetsOf(impls: TargetImplementations): readonly Target[] {
  return TARGETS.filter(t => PROVIDERS[t].some(p => impls[p] !== undefined));
}

/** What a node's own operation offers, before its children are considered. */
export function selfTargets(node: Node<Rated>): readonly Target[] {
  switch (node.op) {
    // The algorithm `select` chose (`impl`, ticket 0211), else the
    // ℂ-correct signature `type` chose.
    case 'call': {
      const match = node.ann.impl ?? node.ann.match;
      return match ? targetsOf(match.signature.targets) : [];
    }
    case 'sum':
    case 'product':
    case 'power': {
      const match = node.ann.impl ?? node.ann.match;
      // No registry operation: codegen's raw operator, on every target.
      if (!match) return TARGETS;
      return targetsOf(match.signature.targets);
    }
    // Ticket 1347: integrated on the CPU, never per pixel.
    case 'flow':
      return ['js'];
    default:
      return TARGETS;
  }
}

export function inferCapability(program: Program<Rated>): PhaseResult<Program<Capable>> {
  const { symbols } = program;
  const capable = mapAnnotate<Rated, { capability: Capability }>(
    program,
    (node, kids, definition) => ({ capability: capabilityOf(node, kids, definition) })
  );

  const diagnostics: Diagnostic[] = [];
  const isBlocked = (n: Node<Capable>) => n.ann.capability.targets.length === 0;
  const dropped = new Set<SymbolId>();

  // Definitions no cell owns (the view's complex variable).
  const cellDefined = new Set<SymbolId>();
  for (const stmt of capable.cells.values()) {
    if (stmt.form === 'definition') cellDefined.add(stmt.symbol);
  }
  // A drawn value (D40 C5, ticket 1313) is its cell's: the cell reports it.
  for (const symbol of capable.definitions.keys()) {
    const s = symbols.get(symbol);
    if (s.kind === 'definition' && s.drawn) cellDefined.add(symbol);
  }
  for (const [symbol, body] of capable.definitions) {
    if (cellDefined.has(symbol) || !isBlocked(body)) continue;
    dropped.add(symbol);
    diagnostics.push(blockedDiagnostic([body], capable, symbols));
  }

  const failedCells = new Set<string>();
  const cells = new Map<string, ElaboratedStatement<Capable>>();
  for (const cellId of program.order) {
    const stmt = capable.cells.get(cellId);
    if (!stmt) continue;
    const roots = statementRoots(stmt);
    const badCell = program.graph.dependsOn(cellId).find(d => failedCells.has(d));
    const badView = badCell === undefined ? readsOf(roots).find(s => dropped.has(s)) : undefined;
    if (badCell !== undefined || badView !== undefined) {
      failedCells.add(cellId);
      if (stmt.form === 'definition') dropped.add(stmt.symbol);
      // A display expression reading its own cell's value: the cell's error says it.
      if (badCell !== undefined && displayOwner(cellId)?.cellId === badCell) continue;
      const def = badCell !== undefined ? capable.cells.get(badCell) : undefined;
      const name =
        badView !== undefined
          ? symbols.get(badView).name
          : def && def.form === 'definition'
            ? symbols.get(def.symbol).name
            : badCell!;
      diagnostics.push(dependsOnError(name, cellId, 'plan'));
      continue;
    }
    const blocked = roots.filter(isBlocked);
    if (blocked.length === 0) {
      cells.set(cellId, stmt);
      continue;
    }
    failedCells.add(cellId);
    if (stmt.form === 'definition') dropped.add(stmt.symbol);
    dropped.add(drawnValueId(cellId));
    diagnostics.push(blockedDiagnostic(blocked, capable, symbols, cellId));
  }

  const definitions = new Map<SymbolId, Node<Capable>>();
  for (const [symbol, body] of capable.definitions) {
    if (!dropped.has(symbol)) definitions.set(symbol, body);
  }

  return {
    value: {
      symbols,
      graph: program.graph,
      ...(program.texts ? { texts: program.texts } : {}),
      order: program.order,
      cells,
      definitions,
      node: indexNodes(definitions, cells),
    },
    diagnostics,
  };
}

// ─── Per-node rule ───────────────────────────────────────────────────

/**
 * The capability of one node from its capable children: the per-node
 * rule the phase applies everywhere. Exported so a later phase that
 * synthesizes a node (drawable's `left − right`, ticket 0267) gets its
 * capability by the same rule.
 */
export function capabilityOf(
  node: Node<Rated>,
  kids: readonly Node<Capable>[],
  definition: (symbol: SymbolId) => Node<Capable> | undefined
): Capability {
  if (node.op === 'ref') {
    // A drawing's own `value` (D40 C5) is read from the drawing's
    // evaluation, passed in wherever the drawing computes it, never
    // computed again: a field's value is the shader's even where part of
    // it was baked into a lookup table on the CPU (tickets 1313, 2062).
    if (isDrawnValueId(node.symbol)) return { targets: TARGETS, blockedBy: {} };
    const body = definition(node.symbol);
    // Axes, host values and library constants have no body; a slider's
    // body is a literal. Either way the ref can be read on every target.
    return body ? body.ann.capability : { targets: TARGETS, blockedBy: {} };
  }

  const self = selfTargets(node);
  const sample = node.ann.rate.kind === 'sample';
  const blockedBy: Partial<Record<Target, NodeId>> = {};
  for (const t of TARGETS) {
    // The deepest blocker: a child's blocker first, in slot order, then the node itself.
    for (const k of kids) {
      const cap = k.ann.capability;
      if (sample && k.ann.rate.kind !== 'sample') {
        // Computed on the CPU and passed in: it blocks only if it cannot run on js.
        if (!cap.targets.includes('js')) blockedBy[t] = cap.blockedBy.js ?? k.id;
      } else if (!cap.targets.includes(t)) {
        blockedBy[t] = cap.blockedBy[t] ?? k.id;
      }
      if (blockedBy[t] !== undefined) break;
    }
    if (blockedBy[t] === undefined && !self.includes(t)) blockedBy[t] = node.id;
  }
  return { targets: TARGETS.filter(t => blockedBy[t] === undefined), blockedBy };
}

// ─── Diagnostics ─────────────────────────────────────────────────────

/** One error naming every distinct blocker under the blocked roots. */
function blockedDiagnostic(
  roots: readonly Node<Capable>[],
  program: Program<Capable>,
  symbols: SymbolTable,
  cellId?: string
): Diagnostic {
  const blockers: Node<Capable>[] = [];
  for (const r of roots) {
    for (const t of TARGETS) {
      const id = r.ann.capability.blockedBy[t];
      if (id === undefined) continue;
      const b = program.node(id);
      if (!blockers.includes(b)) blockers.push(b);
    }
  }
  const named = blockers.map(b => describe(b, symbols)).join(', ');
  const first = blockers[0];
  const range =
    cellId !== undefined && first && first.origin.cellId === cellId && !first.origin.inlinedFrom
      ? first.origin.range
      : undefined;
  return {
    severity: 'error',
    phase: 'plan',
    message: `no part of a plot can compute ${named} with these arguments yet`,
    code: 'not-supported',
    limit: 'function-target',
    ...(cellId !== undefined ? { cellId } : { path: ['view', 'complex'] }),
    ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
  };
}

/** The operation a blocking node stands for, for messages. */
function describe(node: Node<Capable>, symbols: SymbolTable): string {
  if (node.op === 'call') return `\`${symbols.get(node.fn).name}\``;
  const text = nodeText(node, symbols);
  return text.length <= 60 ? `\`${text}\`` : 'this';
}

/** Every symbol a `ref` under `roots` reads. */
function readsOf<A>(roots: readonly Node<A>[]): SymbolId[] {
  const out: SymbolId[] = [];
  const seen = new Set<NodeId>();
  const visit = (n: Node<A>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.op === 'ref') out.push(n.symbol);
    for (const c of children(n)) visit(c);
  };
  for (const r of roots) visit(r);
  return out;
}
