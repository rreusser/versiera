/**
 * Phase 3: order (docs/compiler.md §2.3).
 *
 * Builds the definition dependency graph from the resolved bindings, a
 * topological order that does not depend on the input order of cells,
 * and one error per cell of each cycle. Also propagates poisoning (§1): every
 * cell that depends, directly or not, on a cell with an error is
 * excluded with one `warning`.
 *
 * Ported from the graph and `sortedIds` in
 * `planner/analysis/semantic.ts`; it does not import them.
 */

import {
  cycle as circularDefinition,
  cycleMember,
  cycleOfOne,
  dependsOnError,
} from './name-messages.js';
import type { IdentifierNode } from '../parser/ast.js';
import {
  isAssignmentExpressionNode,
  isExpressionStatementNode,
  isDestructureNode,
  patternNames,
  isFunctionDefinitionNode,
} from '../parser/ast.js';
import type { Diagnostic, PhaseResult } from './input.js';
import { notSupported } from './limits.js';
import type { ResolvedCell, ResolvedProgram } from './resolve.js';
import type { SymbolId } from './symbols.js';

export interface DependencyGraph {
  /** Definitions and function definitions this cell reads, directly. Sorted by cell id. */
  dependsOn(cellId: string): readonly string[];
  /** Cells that read this cell's symbol, directly. Sorted by cell id. */
  dependents(cellId: string): readonly string[];
  /** Transitive closure of dependents(), including the start cell. Sorted by cell id. */
  affectedBy(cellId: string): readonly string[];
}

export interface Cycle {
  /** Sorted by cell id. */
  cellIds: readonly string[];
  /** The symbols those cells define, sorted. */
  symbols: readonly SymbolId[];
}

export interface OrderedProgram extends ResolvedProgram {
  graph: DependencyGraph;
  /** Every non-cyclic cell, dependencies first; ties broken by cell id, so input order never matters. */
  order: readonly string[];
  cycles: readonly Cycle[];
}

/**
 * The identifiers that name what a cell defines (`m` in `m := 7`, `u`
 * and `v` in `(u, v) := p`), which are not reads.
 */
export function definitionSites(cell: ResolvedCell): readonly IdentifierNode[] {
  if (!cell.ast) return [];
  const top = isExpressionStatementNode(cell.ast) ? cell.ast.expression : cell.ast;
  if (isAssignmentExpressionNode(top) && top.operator === ':=') return [top.left];
  if (isFunctionDefinitionNode(top)) return [top.name];
  if (isDestructureNode(top)) return patternNames(top.pattern).map(n => n.name);
  return [];
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function order(resolved: ResolvedProgram): PhaseResult<OrderedProgram> {
  const diagnostics: Diagnostic[] = [];
  const ids = resolved.cells.map(c => c.id).sort(byId);
  // The first cell of each id, as `find` gave it: looked up once per cell
  // of a cycle and per warning, which over the cells is n² (ticket 2742).
  const cellById = new Map<string, ResolvedCell>();
  for (const c of resolved.cells) if (!cellById.has(c.id)) cellById.set(c.id, c);

  // Which cell defines each symbol.
  const cellOf = new Map<SymbolId, string>();
  for (const s of resolved.symbols.all()) {
    if (s.kind === 'function-definition') cellOf.set(s.id, s.cellId);
    if (s.kind === 'definition' && s.origin !== 'view') cellOf.set(s.id, s.origin.cellId);
  }

  // Edges: a read of a definition or function-definition symbol.
  const deps = new Map<string, Set<string>>();
  const rdeps = new Map<string, Set<string>>();
  for (const id of ids) {
    deps.set(id, new Set());
    rdeps.set(id, new Set());
  }
  for (const cell of resolved.cells) {
    const sites = definitionSites(cell);
    for (const [node, symbol] of cell.bindings) {
      if (sites.includes(node)) continue;
      const target = cellOf.get(symbol);
      if (target === undefined) continue;
      deps.get(cell.id)?.add(target);
      rdeps.get(target)?.add(cell.id);
    }
  }
  const sorted = (s: Set<string> | undefined) => [...(s ?? [])].sort(byId);
  const dependsOnList = new Map(ids.map(id => [id, sorted(deps.get(id))]));
  const dependentsList = new Map(ids.map(id => [id, sorted(rdeps.get(id))]));
  const affectedCache = new Map<string, readonly string[]>();
  const affectedBy = (start: string): readonly string[] => {
    const cached = affectedCache.get(start);
    if (cached) return cached;
    const seen = new Set<string>([start]);
    const stack = [start];
    while (stack.length) {
      for (const d of dependentsList.get(stack.pop() as string) ?? []) {
        if (!seen.has(d)) {
          seen.add(d);
          stack.push(d);
        }
      }
    }
    const result = [...seen].sort(byId);
    affectedCache.set(start, result);
    return result;
  };
  const graph: DependencyGraph = {
    dependsOn: id => dependsOnList.get(id) ?? [],
    dependents: id => dependentsList.get(id) ?? [],
    affectedBy,
  };

  // Cycles: strongly connected components with more than one cell, or one
  // cell that reads itself (Tarjan, visiting cells and edges by id so the
  // result does not depend on input order).
  const cycles: Cycle[] = [];
  {
    let index = 0;
    const indexOf = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const enter = (v: string) => {
      indexOf.set(v, index);
      low.set(v, index);
      index++;
      stack.push(v);
      onStack.add(v);
      return { v, next: 0 };
    };
    // The recursion's frames, kept here: a chain of definitions may be
    // longer than the call stack (ticket 2604).
    const strongConnect = (start: string) => {
      const frames = [enter(start)];
      while (frames.length > 0) {
        const frame = frames[frames.length - 1];
        const reads = dependsOnList.get(frame.v) ?? [];
        if (frame.next < reads.length) {
          const w = reads[frame.next++];
          if (!indexOf.has(w)) frames.push(enter(w));
          else if (onStack.has(w)) {
            low.set(frame.v, Math.min(low.get(frame.v) as number, indexOf.get(w) as number));
          }
          continue;
        }
        frames.pop();
        leave(frame.v);
        const above = frames[frames.length - 1];
        if (above) {
          low.set(above.v, Math.min(low.get(above.v) as number, low.get(frame.v) as number));
        }
      }
    };
    const leave = (v: string) => {
      if (low.get(v) === indexOf.get(v)) {
        const component: string[] = [];
        let w: string;
        do {
          w = stack.pop() as string;
          onStack.delete(w);
          component.push(w);
        } while (w !== v);
        if (component.length > 1 || deps.get(v)?.has(v)) {
          const cellIds = component.sort(byId);
          const symbols = cellIds
            .flatMap(c => {
              const x = cellById.get(c);
              return x?.defines ? [x.defines] : (x?.destructures ?? []);
            })
            .sort(byId);
          cycles.push({ cellIds, symbols });
        }
      }
    };
    for (const id of ids) if (!indexOf.has(id)) strongConnect(id);
    cycles.sort((a, b) => byId(a.cellIds[0], b.cellIds[0]));
  }

  const poisoned = new Set(resolved.poisoned);
  const cyclic = new Set<string>();
  const nameOf = (cellId: string) => {
    const c = cellById.get(cellId);
    if (c?.destructures) return c.destructures.map(s => resolved.symbols.get(s).name).join(', ');
    return c?.defines ? resolved.symbols.get(c.defines).name : cellId;
  };
  for (const cycle of cycles) {
    for (const c of cycle.cellIds) {
      cyclic.add(c);
      poisoned.add(c);
    }
    const names = cycle.cellIds.map(nameOf);
    // A function that calls itself, or a list whose members read earlier
    // members by index, means something (a recursion with a base case);
    // it is a limit, not an error (D55 §2, ticket 2195). A cycle through
    // anything else, `a := a + 1` or `M := [ g(v) : v in M ]`, has no
    // meaning.
    const own = cycle.cellIds.length === 1 ? cellById.get(cycle.cellIds[0]) : undefined;
    if (own && recursive(own)) {
      diagnostics.push(
        notSupported('recursion', {
          phase: 'resolve',
          cellId: own.id,
          detail: `${names[0]} reads itself`,
        })
      );
      continue;
    }
    const path = circleFrom(cycle.cellIds, id => dependsOnList.get(id) ?? []).map(nameOf);
    // One error per cell of the cycle, so every excluded cell explains
    // itself (D28; ticket 0282): the first says the whole circle, the
    // others that they are part of it (ticket 1425). The text names the definitions,
    // not the cells: an editor shows it at its cell, and the ids stay in
    // `cellId` (ticket 0374).
    cycle.cellIds.forEach((cellId, k) => {
      const problem =
        cycle.cellIds.length === 1
          ? cycleOfOne(names[0])
          : k === 0
            ? circularDefinition(path)
            : cycleMember(names[k], path);
      diagnostics.push({ severity: 'error', phase: 'resolve', ...problem, cellId });
    });
  }

  // Topological order of the non-cyclic cells: Kahn's algorithm, always
  // taking the smallest ready cell id. Edges into a cycle are ignored, so
  // a cell that reads a cyclic definition still gets a place (it is
  // poisoned below).
  const remaining = new Map<string, number>();
  for (const id of ids) {
    if (cyclic.has(id)) continue;
    remaining.set(id, (dependsOnList.get(id) ?? []).filter(d => !cyclic.has(d)).length);
  }
  // The ready cells as a heap, smallest id at the top: sorting them for
  // each cell taken is n² over cells that read nothing (ticket 2742).
  const ready: string[] = [];
  const push = (id: string) => {
    let at = ready.push(id) - 1;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (byId(ready[up], id) <= 0) break;
      ready[at] = ready[up];
      at = up;
    }
    ready[at] = id;
  };
  const pop = (): string => {
    const top = ready[0];
    const last = ready.pop() as string;
    const size = ready.length;
    if (size > 0) {
      let at = 0;
      for (;;) {
        let child = 2 * at + 1;
        if (child >= size) break;
        if (child + 1 < size && byId(ready[child + 1], ready[child]) < 0) child++;
        if (byId(last, ready[child]) <= 0) break;
        ready[at] = ready[child];
        at = child;
      }
      ready[at] = last;
    }
    return top;
  };
  for (const [id, n] of remaining) if (n === 0) push(id);
  const ordered: string[] = [];
  while (ready.length) {
    const next = pop();
    ordered.push(next);
    for (const d of dependentsList.get(next) ?? []) {
      const n = remaining.get(d);
      if (n === undefined) continue;
      remaining.set(d, n - 1);
      if (n - 1 === 0) push(d);
    }
  }

  // Poisoning (§1): dependents of a cell with an error are excluded, one
  // warning each, naming a direct dependency that has an error.
  const rootErrors = new Set(poisoned);
  for (const id of ordered) {
    if (rootErrors.has(id)) continue;
    const bad = (dependsOnList.get(id) ?? []).find(d => poisoned.has(d));
    if (bad === undefined) continue;
    poisoned.add(id);
    diagnostics.push(dependsOnError(nameOf(bad), id));
  }

  return {
    value: { ...resolved, poisoned, graph, order: ordered, cycles },
    diagnostics,
  };
}

/** The shortest way round a cycle from its first cell, each reading the next; that cell again at the end. */
function circleFrom(
  cellIds: readonly string[],
  reads: (id: string) => readonly string[]
): readonly string[] {
  const start = cellIds[0];
  const within = new Set(cellIds);
  // Breadth first, each cell with the one it was reached from: a path
  // copied per cell is n² over a circle of n (ticket 2742).
  const queue: string[] = [start];
  const from = new Map<string, string>();
  for (const at of queue) {
    for (const next of reads(at)) {
      if (next === start) {
        const path = [start];
        for (let c: string | undefined = at; c !== undefined; c = from.get(c)) path.push(c);
        return path.reverse();
      }
      if (!within.has(next) || from.has(next)) continue;
      from.set(next, at);
      queue.push(next);
    }
  }
  return [start];
}

/**
 * Whether a cell that reads itself does so only as a recursion: a
 * function whose own name is only called, or a definition whose own name
 * is only indexed, `L[k - 1]`.
 */
function recursive(cell: ResolvedCell): boolean {
  if (!cell.ast || !cell.defines) return false;
  const form = cell.form?.kind;
  if (form !== 'function-definition' && form !== 'definition') return false;
  const self = new Set(definitionSites(cell));
  const allowed = new Set<unknown>();
  const seen: unknown[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    const n = node as { type?: string; callee?: unknown; object?: unknown };
    if (form === 'function-definition' && n.type === 'CallExpression') allowed.add(n.callee);
    if (form === 'definition' && n.type === 'Index') allowed.add(n.object);
    if (n.type === 'Identifier') seen.push(node);
    for (const [k, v] of Object.entries(node))
      if (k !== 'parent' && v && typeof v === 'object') visit(v);
  };
  visit(cell.ast);
  let reads = 0;
  for (const id of seen) {
    if (self.has(id as IdentifierNode)) continue;
    if (cell.bindings.get(id as IdentifierNode) !== cell.defines) continue;
    if (!allowed.has(id)) return false;
    reads++;
  }
  return reads > 0;
}
