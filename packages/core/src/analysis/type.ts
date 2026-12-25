/**
 * Phase 5: type (docs/compiler.md §2.5, ADR D29, D21).
 *
 * Gives every node of the IR a type, `real`, `complex` or `boolean`, an
 * interval constraint where one is known, and, for operators and calls,
 * the registry signature chosen for its children's types. Downstream
 * phases (rate, capability, codegen) read `match`; nobody re-dispatches.
 *
 * - Definitions are typed before their uses (`mapAnnotate` walks
 *   `definitions` in dependency order), so a `ref` takes its definition's
 *   type and constraint. User functions were inlined by `elaborate`, so a
 *   function's body is typed once per call site, with that call's
 *   argument types.
 * - Leaves, and the constraint each supplies (ADR D30 §3, ticket 0210):
 *   an axis and a set's parameter (`bound`) are real and unbounded, never
 *   the view; a host value is real in its declared range (`HOST_RANGES`);
 *   a slider is real in `[min, max]` (its value changes, so its literal
 *   body is not a bound; `setValue` clamps to the range); a library
 *   constant and a literal are their value, a point.
 * - Operators dispatch through the registry like calls: `sum` → `add`,
 *   `product` → `multiply`, `power` → `pow` (subtraction and division are
 *   already `-1 *` and `** -1` in the IR).
 * - `refineTypeViaConstraint` narrows `complex` to `real` when the
 *   constraint proves a zero imaginary part, so `x + 1i - 1i` is real
 *   without the CAS.
 * - `imaginary` is a dispatch tag only (known-issue A1): a complex value
 *   whose constraint proves a zero real part dispatches as `imaginary`.
 *   It is never a node's `type`.
 * - `compare`, `not`, `and`, `or` are boolean.
 *
 * Diagnostics are `type` errors (O8): a call with no matching signature
 * (naming the function and the argument types), a boolean used as a
 * number, a number used as a boolean, and ordering complex values. A cell
 * with an error is excluded, and so is every cell that depends on it (one
 * warning each), as in `elaborate`.
 */

import { dependsOnError } from './name-messages.js';
import { refineTypeViaConstraint } from '../cas/type-inference.js';
import {
  isRealSignature,
  realDomainStatus,
  realPoint,
  acceptsArgCount,
  type Constraint,
  type Range,
  addConstraints,
  complexLiteralConstraint,
  unionConstraints,
  createConstraint,
  imaginaryLiteralConstraint,
  isPurelyImaginary,
  isPurelyReal,
  multiplyConstraints,
  pointRange,
  powerConstraint,
  realConstraint,
  realLiteralConstraint,
  unboundedConstraint,
  unboundedRange,
  type NumericType,
  type OperationRegistry,
  type SignatureMatch,
} from '@versiera/mathlib';
import { formatArities } from '../registry/library-hints.js';
import type {
  CompileContext,
  Diagnostic,
  PhaseResult,
  ProblemCode,
  SourceRange,
  Fix,
} from './input.js';
import { HOST_RANGES, type RealHostName } from './input.js';
import { limitProblem, type LimitId } from './limits.js';
import { FLOW_MESSAGES, scalarFieldProblem } from './flow.js';
import { ITERATE_MESSAGES } from './iterate.js';
import type {
  Coordinate,
  ElaboratedStatement,
  Node,
  NodeId,
  Origin,
  Program,
  SetBinding,
} from './ir.js';
import {
  checkProgramLists,
  children,
  indexNodes,
  iterateParts,
  listMisplaced,
  mapAnnotate,
  pickList,
  pickMembers,
  rebuild,
  statementRoots,
} from './ir.js';
import { firstMissingIn, missingBranches, realnessOf } from './realness.js';
import {
  CONDITIONAL_MESSAGES,
  booleanAsNumberMessage,
  reduceBodyMessage,
  reduceEndMessage,
  booleanHint,
  notZero,
} from './conditional.js';
import type { Scalar, SymbolId, SymbolTable } from './symbols.js';
import { drawnValueId } from './symbols.js';
import { displayOwner } from './display.js';
import { nodeText } from './node-text.js';

/** The value types (D21). */
export type ValueType = 'real' | 'complex' | 'boolean';

export interface Typed {
  type: ValueType;
  /**
   * Interval constraint (a box in ℂ, D6/D11) for numeric nodes. A `real`
   * node's constraint always has a zero imaginary range.
   */
  constraint?: Constraint;
  /**
   * For `call`, `sum`, `product`, `power`: the registry signature chosen
   * for the children's types. For an n-ary node, every child is evaluated
   * under this one signature and `coercions[i]` says what child `i` is
   * converted to (`null`: nothing). Absent for real arithmetic when the
   * registry has no operation of that name (codegen's raw-operator path).
   *
   * When constraint narrowing makes a node `real`, `match` may still be a
   * complex signature: the value is computed in ℂ and is provably real.
   */
  match?: SignatureMatch;
  /**
   * ADR D30 P3 (ticket 0211): the argument positions whose value is
   * complex-typed and `partial` but which this node reads as a real
   * number, because the operation has no complex signature (`asin`,
   * extended functions) or orders its operands (`<`). Such an argument is
   * computed in ℝ (`NaN` where it is not real), so the operation runs in
   * ℝ there. Absent: none.
   */
  project?: readonly number[];
  /**
   * Set by the `select` phase (ticket 0211, D30 §2; D29 amendment 1) on
   * `call`, `sum`, `product` and `power` nodes: the signature that is
   * computed, and how. `match` keeps the ℂ-correct signature; `impl` is
   * the one codegen and capability read. `real-or-nan` (ℝ⊥) runs the
   * real algorithm where `match` is complex; its node is then typed
   * `real`, with `NaN` standing for "not real here".
   */
  impl?: SignatureMatch;
  mode?: AlgorithmMode;
}

/** How a node is computed (D30 §2, §6). */
export type AlgorithmMode = 'real' | 'real-or-nan' | 'complex';

/** The registry operation each arithmetic node dispatches to. */
const OPERATOR: Record<'sum' | 'product' | 'power', string> = {
  sum: 'add',
  product: 'multiply',
  power: 'pow',
};

/** The display symbol of each arithmetic operator, for messages. */
const OPERATOR_SYMBOL: Record<'sum' | 'product' | 'power', string> = {
  sum: '+',
  product: '*',
  power: '^',
};

/** The comparison operators that order their operands (undefined over ℂ). */
const ORDERING = new Set(['<', '>', '<=', '>=']);

const MIXED_MEMBERS =
  "a list's members have one type, and this one mixes true or false with numbers";

/** Whether a list node's members are conditions and numbers both; asked of each list once. */
function mixedMembers(list: Extract<Node<Typed>, { op: 'list' }>): boolean {
  let mixed = mixedLists.get(list);
  if (mixed === undefined) {
    const members = list.members.filter(m => !m.origin.missing);
    const bool = members.filter(m => m.ann.type === 'boolean').length;
    mixedLists.set(list, (mixed = bool > 0 && bool < members.length));
  }
  return mixed;
}
const mixedLists = new WeakMap<object, boolean>();

/** How the type phase dispatches (ticket 0211). */
export interface TypeOptions {
  /**
   * Take the complex signature for every real-argument call that has a
   * declared real domain, even where the arguments are provably inside it
   * (no case A). For the equivalence test only: with `select`'s
   * `allComplex`, it is D30's forced all-ℂ plan.
   */
  allComplex?: boolean;
  /**
   * The cells computed in ℝ (`CellInput.numbers === 'real'`; ADR D30 §5,
   * ticket 0212). `inferTypes` derives from it which nodes are typed in
   * ℝ mode (`realNodes`) and sets `real` per node.
   */
  realCells?: ReadonlySet<string>;
  /**
   * This node is typed in ℝ mode (D30 §5): every operation takes its real
   * signature whatever the constraints say, an operation with none is an
   * error, an imaginary literal, `i` and the view's complex variable are
   * errors, and a complex-typed argument (a reference to a ℂ definition)
   * is read in ℝ (`project`): real where it is real, `NaN` elsewhere. A
   * never-real definition is an error. Set by `inferTypes` per node.
   */
  real?: boolean;
  /**
   * The constraint of each `sum`/`prod` index (D53 §2, §6): its range
   * when written as numbers, whole when its start and step are, the hull
   * when one index has several (`indexConstraints`). Set by `inferTypes`.
   */
  indexRanges?: ReadonlyMap<SymbolId, Constraint>;
  /**
   * The state symbols of `iterate` calls (ticket 2160) that are complex:
   * a component whose start or step is complex. `inferTypes` finds them
   * by typing again until none changes; every other component is real.
   */
  stateTypes?: ReadonlySet<SymbolId>;
  /**
   * The first missing last value under a node (`missingBranches`), with
   * the answers kept across the nodes of one program (`firstMissingIn`,
   * ticket 2735). Set by `inferTypes`.
   */
  firstMissing?: ReturnType<typeof firstMissingIn<Typed>>;
}

/** The ℝ-mode suffix of a type error (D30 §5). */
const IN_REAL =
  'this cell is computed in real numbers (`"numbers": "real"`); remove that setting to use it';

/**
 * The nodes typed in ℝ mode (ADR D30 §5, ticket 0212): every node of a
 * cell in `realCells` (its statement's trees, user functions inlined into
 * them included, but not the definitions it reads by reference), and
 * every node whose text comes from a cell in `realCells` (a function
 * cell marked `real`, wherever its body is inlined).
 */
export function realNodes<A>(program: Program<A>, realCells: ReadonlySet<string>): Set<NodeId> {
  const out = new Set<NodeId>();
  if (realCells.size === 0) return out;
  // Each node once under each flag (ticket 2736): a list is read by every
  // member of another, and walked from each it is their product.
  const seen = [new Set<NodeId>(), new Set<NodeId>()];
  const visit = (n: Node<A>, real: boolean) => {
    const under = seen[real ? 1 : 0];
    if (under.has(n.id)) return;
    under.add(n.id);
    const here = real || realCells.has(n.origin.cellId);
    if (here) out.add(n.id);
    // A child takes the statement's flag, not this node's: the arguments
    // of a `real` function inlined into a ℂ cell are the caller's.
    for (const c of children(n)) visit(c, real);
  };
  for (const [cellId, stmt] of program.cells) {
    for (const root of statementRoots(stmt)) visit(root, realCells.has(cellId));
  }
  for (const body of program.definitions.values()) visit(body, false);
  return out;
}

/**
 * The constraint of each `sum`/`prod` index (D53 §2 and §6, ticket
 * 1369), the hull over every reduce that binds it (a function inlined
 * twice binds one index twice). The index is a whole number when its
 * range's start and step are written as whole numbers; it lies between
 * its first and last members when the range is written as numbers; else
 * it is any real.
 */
function indexConstraints<A>(program: Program<A>): Map<SymbolId, Constraint> {
  type Hull = { whole: boolean; range: [number, number] | null };
  const hulls = new Map<SymbolId, Hull>();
  const seen = new Set<NodeId>();
  const num = (n: Node<A>) =>
    n.op === 'literal' && typeof n.value === 'number' ? n.value : undefined;
  const visit = (n: Node<A>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.op === 'reduce') {
      const [a, b, h] = n.bounds.map(num);
      const whole = Number.isInteger(a) && Number.isInteger(h);
      const count =
        a !== undefined && b !== undefined && h !== undefined ? reduceCount(a, b, h) : NaN;
      const range: [number, number] | null =
        count >= 1 && count <= REDUCE_ONCE_MAX
          ? [Math.min(a!, a! + (count - 1) * h!), Math.max(a!, a! + (count - 1) * h!)]
          : null;
      const prev = hulls.get(n.symbol);
      hulls.set(
        n.symbol,
        prev
          ? {
              whole: prev.whole && whole,
              range:
                prev.range && range
                  ? [Math.min(prev.range[0], range[0]), Math.max(prev.range[1], range[1])]
                  : null,
            }
          : { whole, range }
      );
    }
    for (const c of children(n)) visit(c);
  };
  for (const body of program.definitions.values()) visit(body);
  for (const stmt of program.cells.values()) for (const r of statementRoots(stmt)) visit(r);
  // A drawn set's own parameters (ticket 2172): an interval written with
  // numbers holds its parameter, `0 <= t <= 1`; a stepped one from a whole
  // start by a whole step is a whole number, `k in 0..n - 2`. The
  // parameter is only ever sampled there.
  for (const stmt of program.cells.values()) {
    const bindings = 'bindings' in stmt && Array.isArray(stmt.bindings) ? stmt.bindings : [];
    for (const b of bindings as readonly Partial<SetBinding<A>>[]) {
      if (!b.symbol || !b.start || !b.end || b.values || hulls.has(b.symbol)) continue;
      const [lo, hi] = [num(b.start), num(b.end)];
      const range: [number, number] | null =
        b.continuous && lo !== undefined && hi !== undefined && lo <= hi ? [lo, hi] : null;
      const whole =
        !b.continuous &&
        b.step !== undefined &&
        Number.isInteger(num(b.start)) &&
        Number.isInteger(num(b.step));
      if (range || whole) hulls.set(b.symbol, { whole, range });
    }
  }
  const out = new Map<SymbolId, Constraint>();
  for (const [symbol, { whole, range }] of hulls) {
    const c = range ? realConstraint(range[0], true, range[1], true) : REAL_LINE;
    out.set(symbol, whole ? { ...c, integer: true } : c);
  }
  return out;
}

/** A node's typing outcome: an annotation, or an error at this node. */
/**
 * `at`: where the error is, when not at the node itself (D45 B9: a
 * conditional's error is at the argument it is about, ticket 1061).
 */
export type Outcome = { ok: Typed } | Refusal;

/** Why a node has no type. `fixes` change the text at `at`, or at the node. */
export type Refusal = { error: string; at?: Origin; fixes?: readonly Fix[] } & ProblemCode;

/** A limit, as a node's refusal. */
function refusedLimit(id: LimitId, detail: string): Refusal {
  const { message, ...problem } = limitProblem(id, detail);
  return { error: message, ...problem };
}

export function inferTypes(
  program: Program<object>,
  ctx: CompileContext,
  options: TypeOptions = {}
): PhaseResult<Program<Typed>> {
  const { symbols } = program;
  const { registry } = ctx;
  checkProgramLists(program);
  /** Nodes that failed or have a failed descendant, → the error (undefined when inherited). */
  const failed = new Map<NodeId, Refusal | undefined>();

  const real = realNodes(program, options.realCells ?? new Set());
  const indexRanges = indexConstraints(program);
  /**
   * The complex components of iterated states (ticket 2160): a state is
   * typed by its start and its step, and the step by the state, so the
   * program is typed again until no component widens (each can once).
   */
  const complexStates = new Set<SymbolId>();
  let firstMissing = firstMissingIn<Typed>();
  const annotate = (
    node: Node<object>,
    kids: readonly Node<Typed>[],
    definition: (symbol: SymbolId) => Node<Typed> | undefined
  ): Typed => {
    if (kids.some(k => failed.has(k.id))) {
      failed.set(node.id, undefined);
      return PLACEHOLDER;
    }
    if (node.op === 'ref') {
      const body = definition(node.symbol);
      if (body && failed.has(body.id)) {
        failed.set(node.id, undefined);
        return PLACEHOLDER;
      }
    }
    const outcome = typeNode(node, kids, definition, symbols, registry, {
      ...options,
      real: real.has(node.id),
      ...(indexRanges.size > 0 ? { indexRanges } : {}),
      ...(complexStates.size > 0 ? { stateTypes: complexStates } : {}),
      firstMissing,
    });
    if ('error' in outcome) {
      failed.set(node.id, outcome);
      return PLACEHOLDER;
    }
    const coordinate = program.coordinates?.get(node.id);
    if (coordinate !== undefined) {
      const refused = coordinateRefusal(node, kids, outcome.ok, coordinate, symbols, definition);
      if (refused) {
        failed.set(node.id, refused);
        return PLACEHOLDER;
      }
    }
    return outcome.ok;
  };
  let typed = mapAnnotate<object, Typed>(program, annotate);
  for (let widened = widenStates(typed, failed, complexStates); widened; ) {
    failed.clear();
    firstMissing = firstMissingIn<Typed>();
    typed = mapAnnotate<object, Typed>(program, annotate);
    widened = widenStates(typed, failed, complexStates);
  }

  // The branches a constant condition dropped (D45 B5, ticket 1061):
  // typed as the program is, so their errors show, and not kept.
  const checkedRoots = new Map<string, Node<Typed>[]>();
  if (program.checked) {
    const done = new Map<NodeId, Node<Typed>>();
    const definition = (symbol: SymbolId) => typed.definitions.get(symbol);
    const visit = (node: Node<object>): Node<Typed> => {
      const cached = done.get(node.id);
      if (cached) return cached;
      const kids = children(node).map(visit);
      const out = rebuild<object, Typed>(node, kids, annotate(node, kids, definition));
      done.set(node.id, out);
      return out;
    };
    for (const [cellId, nodes] of program.checked) checkedRoots.set(cellId, nodes.map(visit));
  }

  // Exclude failed cells and their dependents, as `elaborate` does.
  const diagnostics: Diagnostic[] = [];
  const failedCells = new Set<string>();
  const cells = new Map<string, ElaboratedStatement<Typed>>();
  const dropped = new Set<SymbolId>();
  const errorDiagnostic = (n: Node<Typed>, cellId?: string): Diagnostic => {
    const { error, at, fixes, ...problem } = failed.get(n.id)!;
    const origin = at ?? n.origin;
    // The function it happened in, though the text marked may be the caller's.
    const inlined = n.origin.inlinedFrom ?? origin.inlinedFrom;
    const where = inlined ? ` (in ${symbols.get(inlined.callee).name})` : '';
    // In the cell's own text: the part itself, or the call it is in.
    const own = cellId !== undefined && origin.cellId === cellId;
    const call = inlined?.call;
    const range = own ? origin.range : call?.cellId === cellId ? call?.range : undefined;
    return {
      severity: 'error',
      phase: 'type',
      message: `${error}${where}`,
      ...(cellId !== undefined ? { cellId } : { path: ['view', 'complex'] }),
      ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
      ...problem,
      ...(own && range && fixes?.length ? { fixes } : {}),
    };
  };

  // Definitions that belong to no cell (the view's complex variable).
  const cellDefined = new Set<SymbolId>();
  for (const stmt of typed.cells.values()) {
    if (stmt.form === 'definition') cellDefined.add(stmt.symbol);
  }
  // A drawn value (D40 C5) is its cell's: the cell reports its errors.
  for (const symbol of typed.definitions.keys()) {
    const s = symbols.get(symbol);
    if (s.kind === 'definition' && s.drawn) cellDefined.add(symbol);
  }
  for (const [symbol, body] of typed.definitions) {
    if (cellDefined.has(symbol) || !failed.has(body.id)) continue;
    dropped.add(symbol);
    for (const n of errorNodes([body], failed)) diagnostics.push(errorDiagnostic(n));
  }
  for (const cellId of program.order) {
    const stmt = typed.cells.get(cellId);
    if (!stmt) continue;
    const bad = program.graph.dependsOn(cellId).find(d => failedCells.has(d));
    if (bad !== undefined) {
      failedCells.add(cellId);
      if (stmt.form === 'definition') dropped.add(stmt.symbol);
      // A display expression reading its own cell's value (D40 C5): the
      // cell's error says it.
      if (displayOwner(cellId)?.cellId === bad) continue;
      const def = typed.cells.get(bad);
      const name = def && def.form === 'definition' ? symbols.get(def.symbol).name : bad;
      diagnostics.push(dependsOnError(name, cellId, 'type'));
      continue;
    }
    const roots = [...statementRoots(stmt), ...(checkedRoots.get(cellId) ?? [])];
    if (!roots.some(r => failed.has(r.id))) {
      cells.set(cellId, stmt);
      continue;
    }
    failedCells.add(cellId);
    if (stmt.form === 'definition') dropped.add(stmt.symbol);
    dropped.add(drawnValueId(cellId));
    const errors = errorNodes(roots, failed);
    // A dropped branch elaborated twice (lifting reads a value twice) is one error.
    const said = new Set<string>();
    for (const n of errors) {
      const d = errorDiagnostic(n, cellId);
      const key = `${d.message}@${d.range?.join(',') ?? ''}`;
      if (said.has(key)) continue;
      said.add(key);
      diagnostics.push(d);
    }
    if (errors.length === 0) {
      // Tainted only through a ref to a failed definition no cell owns.
      const read = allRefs(roots).find(s => dropped.has(s));
      diagnostics.push(dependsOnError(read ? symbols.get(read).name : '?', cellId, 'type'));
    }
  }

  const definitions = new Map<SymbolId, Node<Typed>>();
  for (const [symbol, body] of typed.definitions) {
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

/**
 * A point written as a function's argument (ticket 0612) has real
 * coordinates (D52 §3): a boolean or a complex one is a `type` error. A
 * `partial` one is read where it is real, as a drawn point's is (D30 §4).
 */
function coordinateRefusal(
  node: Node<object>,
  kids: readonly Node<Typed>[],
  ann: Typed,
  coordinate: Coordinate,
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Typed> | undefined
): Refusal | undefined {
  if (ann.type === 'boolean') {
    return {
      error:
        coordinate.boolean ??
        `a point's coordinates are numbers, and \`${coordinate.text}\` is true or false`,
      code: 'number-needed',
    };
  }
  if (ann.type !== 'complex') return undefined;
  const typed = rebuild<object, Typed>(node, kids, ann);
  if (realnessOf(typed, { symbols, definition }) === 'partial') return undefined;
  return {
    error:
      coordinate.complex ??
      `a point's coordinates are real, and \`${coordinate.text}\` is complex; ` +
        'for a point of the complex plane write the complex number alone',
    code: 'complex-value',
  };
}

/**
 * Ticket 2160: add to `complex` each iterated state component whose
 * start or step typed complex; whether any was added.
 */
function widenStates(
  program: Program<Typed>,
  failed: ReadonlyMap<NodeId, Refusal | undefined>,
  complex: Set<SymbolId>
): boolean {
  let widened = false;
  const seen = new Set<NodeId>();
  const visit = (n: Node<Typed>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.op === 'iterate') {
      n.state.forEach((symbol, k) => {
        if (complex.has(symbol)) return;
        const parts = [n.start[k], n.step[k]];
        if (parts.some(p => !failed.has(p.id) && p.ann.type === 'complex')) {
          complex.add(symbol);
          widened = true;
        }
      });
    }
    for (const c of children(n)) visit(c);
  };
  for (const body of program.definitions.values()) visit(body);
  for (const stmt of program.cells.values()) for (const r of statementRoots(stmt)) visit(r);
  return widened;
}

/** Stands in for a failed node's annotation; its cell is excluded, so nobody reads it. */
const PLACEHOLDER: Typed = { type: 'real' };

/** Every symbol a `ref` under `roots` reads, in tree order. */
function allRefs<A>(roots: readonly Node<A>[]): SymbolId[] {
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

/** The nodes under `roots` where an error originated (not merely inherited), in tree order. */
function errorNodes<A>(
  roots: readonly Node<A>[],
  failed: ReadonlyMap<NodeId, Refusal | undefined>
): Node<A>[] {
  const out: Node<A>[] = [];
  const seen = new Set<NodeId>();
  const visit = (n: Node<A>) => {
    if (seen.has(n.id) || !failed.has(n.id)) return;
    seen.add(n.id);
    if (failed.get(n.id) !== undefined) out.push(n);
    for (const c of children(n)) visit(c);
  };
  for (const r of roots) visit(r);
  return out;
}

// ─── Per-node rules ──────────────────────────────────────────────────

/**
 * Type one node from its typed children: the per-node rule the phase
 * applies everywhere. Exported so a later phase that synthesizes a node
 * (drawable's `left − right`, ticket 0267) types it by the same rule.
 */
export function typeNode(
  node: Node<object>,
  kids: readonly Node<Typed>[],
  definition: (symbol: SymbolId) => Node<Typed> | undefined,
  symbols: SymbolTable,
  registry: OperationRegistry,
  options: TypeOptions = {}
): Outcome {
  const partial = (k: Node<Typed>) => realnessOf(k, { symbols, definition }) === 'partial';
  if (options.real) {
    const refused = realModeRefusal(node, definition, symbols);
    if (refused) return { error: refused, code: 'not-in-real' };
  }
  switch (node.op) {
    case 'literal':
      return { ok: scalarTyped(node.value) };
    case 'ref': {
      const s = symbols.get(node.symbol);
      switch (s.kind) {
        // An axis is real and unbounded, never the view (D30 §3, D25): the
        // view is sample rate, and panning must not change a constraint.
        case 'axis':
        case 'bound': {
          // A set's parameter is real (D53 §3); a sum's index is a member
          // of its range (D53 §2, §6): `indexConstraints`.
          // An iterated state (ticket 2160): real unless its start or step
          // is complex (`stateTypes`); a fold's counter is a whole number.
          if (s.kind === 'bound' && s.iterate !== undefined) {
            if (s.iterate === 'counter') {
              return {
                ok: {
                  type: 'real',
                  constraint: { ...realConstraint(0, true, REDUCE_ONCE_MAX, true), integer: true },
                },
              };
            }
            return options.stateTypes?.has(s.id)
              ? { ok: { type: 'complex', constraint: unboundedConstraint() } }
              : { ok: { type: 'real', constraint: REAL_LINE } };
          }
          if (s.kind === 'bound' && s.reduction) {
            return {
              ok: { type: 'real', constraint: options.indexRanges?.get(s.id) ?? REAL_LINE },
            };
          }
          // A drawn set's parameter has its interval's ends, or is whole
          // (ticket 2172): `indexConstraints`. An axis is unbounded.
          if (s.kind === 'bound') {
            return {
              ok: { type: 'real', constraint: options.indexRanges?.get(s.id) ?? REAL_LINE },
            };
          }
          const range = s.input?.range;
          const constraint = range ? createConstraint(range, pointRange(0)) : REAL_LINE;
          return { ok: { type: 'real', constraint } };
        }
        // A fitted number (D40 C11, ticket 1982): any real for an end,
        // above 0 for `centered`'s half-width (`setFit` refuses 0 and below).
        case 'fit':
          return {
            ok: {
              type: 'real',
              constraint: s.end === 'm' ? realConstraint(0, false, Infinity, false) : REAL_LINE,
            },
          };
        // A host value has its declared range (D30 §3, ticket 0210).
        case 'host':
          // `pointer`, `colorScheme` and the theme's values are expanded by
          // `elaborate` (tickets 1391, 2076; D64 M2).
          if (!(s.name in HOST_RANGES)) {
            throw new Error(`type: ${s.name} is not a number`);
          }
          return {
            ok: {
              type: 'real',
              constraint: createConstraint(HOST_RANGES[s.name as RealHostName], pointRange(0)),
            },
          };
        case 'library-constant':
          return { ok: scalarTyped(s.value) };
        case 'definition': {
          if (s.slider) {
            const { min, max, step } = s.slider;
            // An editable real with no `slider` has no range (D60 E2,
            // ticket 2375): an infinite end is open.
            const c = realConstraint(min, Number.isFinite(min), max, Number.isFinite(max));
            // Whole-number steps from a whole-number end take whole values
            // only (ticket 2172): `n` with `step: 1` is an exponent `(-1)^n`.
            const whole =
              Number.isInteger(min) && step !== undefined && Number.isInteger(step) && step !== 0;
            return { ok: { type: 'real', constraint: whole ? { ...c, integer: true } : c } };
          }
          const body = definition(node.symbol);
          if (!body) return { error: `"${s.name}" has no value`, code: 'internal-error' };
          if (s.drawn) {
            // D40 C5 (ticket 1313): the number the cell draws. A complex
            // field draws w itself; every other drawing draws a real
            // number: a real or partly real value where it is real (D30
            // §4), and a complex one's part on a heatmap (D33 §1).
            const realness = realnessOf(body, { symbols, definition });
            const complex = realness === 'complex' || realness === 'never-real';
            if (!complex || s.drawn.reduces) {
              return {
                ok: {
                  type: 'real',
                  constraint:
                    realness === 'real' && body.ann.constraint ? body.ann.constraint : REAL_LINE,
                },
              };
            }
          }
          const { type, constraint } = body.ann;
          return { ok: constraint ? { type, constraint } : { type } };
        }
        default:
          // `elaborate` never leaves a ref to any other kind.
          return { error: `"${s.name}" has no type of its own here`, code: 'internal-error' };
      }
    }
    case 'call': {
      const name = symbols.get(node.fn).name;
      const first = kids.find(k => k.ann.type === 'boolean');
      // A list is boolean where a member is (ticket 2736): that member.
      const bool = first?.op === 'list' ? first.members.find(m => m.ann.type === 'boolean') : first;
      if (bool) {
        return booleanRefusal(name, bool, [], node, symbols);
      }
      if (options.real) return realDispatch(registry, name, kids);
      return dispatch(registry, name, kids, symbols, options, partial);
    }
    case 'sum':
    case 'product':
    case 'power': {
      const bool = kids.find(k => k.ann.type === 'boolean');
      if (bool) {
        // D45 B1 (f), ticket 2094: a hint towards `if`, naming the condition;
        // `x * c` is `if(c, x, 0)`.
        const others = node.op === 'product' ? kids.filter(k => k !== bool) : [];
        return booleanRefusal(OPERATOR_SYMBOL[node.op], bool, others, node, symbols);
      }
      if (options.real) {
        // ℝ mode: a complex term (a reference to a ℂ definition) is read
        // in ℝ, and the arithmetic is real.
        const project = complexPositions(kids);
        const outcome = arithmetic(registry, node.op, kids.map(projectedKid), options);
        if ('error' in outcome || project.length === 0) return outcome;
        return { ok: { ...outcome.ok, project } };
      }
      return arithmetic(registry, node.op, kids, options);
    }
    case 'not':
    case 'and':
    case 'or': {
      const word = node.op === 'not' ? '!' : node.op === 'and' ? '&&' : '||';
      const number = kids.find(k => k.ann.type !== 'boolean');
      if (number) {
        const text = nodeText(number, symbols);
        // A condition after a comprehension's `:` is kept as what it omits.
        const clause = node.origin.clause;
        const condition = node.op === 'not' && !clause ? `(${text} != 0)` : `${text} != 0`;
        const needs = clause
          ? 'a condition here is true or false'
          : `\`${word}\` takes a condition`;
        return {
          error: `${needs}, and \`${text}\` is a number; write \`${condition}\``,
          code: 'condition-needed',
          at: number.origin,
          fixes: writes(number, condition),
        };
      }
      return { ok: { type: 'boolean' } };
    }
    case 'compare': {
      const [l, r] = kids;
      const lb = l.ann.type === 'boolean';
      const rb = r.ann.type === 'boolean';
      if (lb !== rb) {
        const [c, n] = (lb ? [l, r] : [r, l]).map(k => nodeText(k, symbols));
        return {
          error: `\`${c}\` is true or false, and \`${n}\` is a number, so they do not compare; \`${c}\` is a condition on its own`,
          code: 'number-needed',
        };
      }
      if (ORDERING.has(node.cmp)) {
        if (lb) {
          return {
            error: `\`${node.cmp}\` compares numbers, and \`${nodeText(l, symbols)}\` is true or false; to require both, write \`&&\` between them`,
            code: 'number-needed',
          };
        }
        // A `partial` side is ordered as a real number where it is real
        // (D30 P3, ticket 0211): `sqrt(x) > 1` is false where `sqrt(x)`
        // is not real, as in ℝ.
        const project = kids.flatMap((k, i) =>
          k.ann.type === 'complex' && (partial(k) || options.real) ? [i] : []
        );
        const complex = kids.filter((k, i) => k.ann.type === 'complex' && !project.includes(i));
        if (complex.length > 0) {
          return complexRefusal(
            `\`${node.cmp}\` compares real numbers`,
            complex[0],
            symbols,
            complex.length === 1
          );
        }
        if (project.length > 0) return { ok: { type: 'boolean', project } };
      }
      return { ok: { type: 'boolean' } };
    }
    case 'reduce':
      return reduceTyped(node, kids, definition, symbols, options.firstMissing);
    case 'pick': {
      // Ticket 1372: member `i` of a list. The index is a real number; the
      // members are one type (D53 §1), real promoted to complex. A
      // condition as the index (ticket 1383) chooses member 0 where it is
      // false and member 1 where it is true.
      const [i] = kids;
      // Members that are one node (ticket 2736) were typed there, together.
      const list = pickList({ terms: kids });
      // `if(c, a, b)` (D45 B3, ticket 1061): its condition is boolean, its
      // error at the condition; a missing last value takes the others' type.
      const conditional = node.origin.conditional;
      // A choice by a condition is of members written out: the phases that
      // know it (§2.14) read them by position.
      if (list && (conditional || i.ann.type === 'boolean')) {
        listMisplaced(list, 'is the members of a pick by a condition');
      }
      if (conditional && i.ann.type !== 'boolean') {
        return {
          error: CONDITIONAL_MESSAGES.conditionNumber(conditional.conditions[conditional.pair]),
          code: 'condition-needed',
          at: i.origin,
          fixes: writes(i, notZero(nodeText(i, symbols))),
        };
      }
      if (
        i.ann.type !== 'real' &&
        i.ann.type !== 'boolean' &&
        !(i.ann.type === 'complex' && partial(i))
      ) {
        return {
          error: `an index is a whole number from 0, and \`${nodeText(i, symbols)}\` is complex`,
          code: 'member-index',
          at: i.origin,
        };
      }
      const project = i.ann.type === 'complex' ? [0] : undefined;
      let type = list?.ann.type;
      if (list && type === 'boolean' && mixedMembers(list)) {
        return { error: MIXED_MEMBERS, code: 'mixed-members' };
      }
      if (type === undefined) {
        const members = kids.slice(1).filter(m => !m.origin.missing);
        const bool = members.filter(m => m.ann.type === 'boolean').length;
        if (bool > 0 && bool < members.length) {
          if (conditional) {
            const b = booleanBranch(node, kids);
            return {
              error: CONDITIONAL_MESSAGES.mixed(b.text),
              code: 'choice-values',
              at: b.origin,
            };
          }
          return { error: MIXED_MEMBERS, code: 'mixed-members' };
        }
        type =
          bool > 0 ? 'boolean' : members.some(m => m.ann.type === 'complex') ? 'complex' : 'real';
      }
      // A condition chooses one member: the value is in the hull of the
      // members' constraints (D45 B3); a missing one adds nothing. Only
      // then are a list's members looked at one by one.
      const chosen =
        i.ann.type === 'boolean' ? pickMembers({ terms: kids }).filter(m => !m.origin.missing) : [];
      const hull =
        chosen.length > 0 && chosen.every(m => m.ann.constraint)
          ? chosen.map(m => m.ann.constraint as Constraint).reduce(unionConstraints)
          : undefined;
      const sound =
        hull &&
        ![hull.real.min, hull.real.max, hull.imag.min, hull.imag.max].some(b =>
          Number.isNaN(b.value)
        )
          ? hull
          : undefined;
      const ok: Typed =
        type === 'boolean'
          ? { type }
          : type === 'complex'
            ? { type, constraint: sound ?? unboundedConstraint() }
            : { type, constraint: sound ? { ...sound, imag: pointRange(0) } : REAL_LINE };
      return { ok: project ? { ...ok, project } : ok };
    }
    case 'list': {
      // Ticket 2736: the members together, for the pick or the call that
      // reads them: boolean where one is (the reader says what a mix of
      // conditions and numbers is, `mixedMembers`), else real, promoted to
      // complex where one is. Their hull is not taken: a number index, and
      // a call, read none. Never an error of its own, so that a reader
      // refuses what it refused of its members written out.
      if (kids.some(m => m.ann.type === 'boolean')) return { ok: { type: 'boolean' } };
      return kids.some(m => m.ann.type === 'complex')
        ? { ok: { type: 'complex', constraint: unboundedConstraint() } }
        : { ok: { type: 'real', constraint: REAL_LINE } };
    }
    case 'flow': {
      // D52 §8, ticket 1347: the state is real, so are the field, the
      // start and the time (or real where they are defined).
      const n = node.field.length;
      const scalar = scalarFieldProblem(
        node,
        kids[0],
        'this field',
        node.state.map(s => symbols.get(s).name).join(', ')
      );
      if (scalar) return { error: scalar.message, code: 'flow-field' };
      const slot = (k: number) => (k < n ? 'field' : k < kids.length - 1 ? 'start' : 'time');
      for (let k = 0; k < kids.length; k++) {
        const c = kids[k];
        if (c.ann.type === 'boolean') {
          return {
            error: `the ${slot(k)} of \`flow\` is a number, not true or false`,
            code: 'flow-field',
          };
        }
        if (c.ann.type === 'complex' && !partial(c)) {
          return {
            error:
              slot(k) === 'time'
                ? FLOW_MESSAGES.timeNotReal(nodeText(c, symbols), 'complex')
                : `the ${slot(k)} of \`flow\` is real, and \`${nodeText(c, symbols)}\` is complex`,
            code: 'flow-field',
          };
        }
      }
      return { ok: { type: 'real', constraint: REAL_LINE } };
    }
    case 'iterate':
      return iterateTyped(node, kids, options, definition, symbols);
  }
}

/**
 * `iterate`, `orbit` or `fold` (ticket 2160): component `index` of the
 * state, real unless its start or step is complex. The count is a real
 * number and the stopping condition a boolean. A component that is true
 * or false is a state this implementation does not carry yet.
 */
function iterateTyped(
  node: Extract<Node<object>, { op: 'iterate' }>,
  kids: readonly Node<Typed>[],
  options: TypeOptions,
  definition: (symbol: SymbolId) => Node<Typed> | undefined,
  symbols: SymbolTable
): Outcome {
  const name = node.counter ? 'fold' : 'iterate';
  const { step, start, count, done } = iterateParts(node, kids);
  if (count.ann.type !== 'real') {
    return {
      error: ITERATE_MESSAGES.countType(name, VALUE_WORDS[count.ann.type]),
      code: 'iterate-step',
      at: count.origin,
    };
  }
  if (done && done.ann.type !== 'boolean') {
    return {
      error: ITERATE_MESSAGES.conditionType(name, VALUE_WORDS[done.ann.type]),
      code: 'iterate-step',
      at: done.origin,
    };
  }
  for (const part of [...start, ...step]) {
    if (part.ann.type === 'boolean') {
      return refusedLimit('iterate-state', 'it holds true or false');
    }
  }
  // A constant, through a name too (its range is one point; a slider's is not).
  const n = realPoint(count.ann.constraint);
  if (n !== undefined) {
    const steps = stepCount(n);
    if (Number.isNaN(steps)) {
      return {
        error: ITERATE_MESSAGES.countWhole(name, String(n)),
        code: 'iterate-step',
        at: count.origin,
      };
    }
    if (steps > REDUCE_ONCE_MAX || (steps > REDUCE_MAX && readsSample(node, definition, symbols))) {
      return refusedLimit('long-iterate', `this \`${name}\` takes ${steps} steps`);
    }
  }
  const k = node.index;
  const complex =
    options.stateTypes?.has(node.state[k]) ||
    start[k].ann.type === 'complex' ||
    step[k].ann.type === 'complex';
  return {
    ok: complex
      ? { type: 'complex', constraint: unboundedConstraint() }
      : { type: 'real', constraint: REAL_LINE },
  };
}

/**
 * D45 B1 (f), ticket 2094: "; to choose a value, write `if(c, a, 0)`",
 * with the reader's own condition. `factors` are the other factors of a
 * product: one number there is the value chosen (`x * (x > 0)` is
 * `if(x > 0, x, 0)`); otherwise the value is a generic `a`.
 */
function booleanRefusal(
  what: string,
  condition: Node<Typed>,
  factors: readonly Node<Typed>[],
  node: Node<object>,
  symbols: SymbolTable
): Refusal {
  const [one] = factors;
  const value =
    factors.length === 1 && one.ann.type !== 'boolean' ? nodeText(one, symbols) : undefined;
  const text = nodeText(condition, symbols);
  const hint = booleanHint(text, value);
  const at = value === undefined ? condition : node;
  return {
    error: booleanAsNumberMessage(what, text, hint),
    code: 'number-needed',
    at: at.origin,
    fixes: text.length < 60 && (value?.length ?? 0) < 60 ? writes(at, hint) : [],
  };
}

/** A type in a reader's words, after "it is". */
const VALUE_WORDS = { real: 'a number', complex: 'complex', boolean: 'true or false' } as const;

/** The fix that writes `text` in place of `node`, where the text it came from is known. */
function writes(node: Node<object>, text: string): Fix[] {
  const { range, inlinedFrom } = node.origin;
  if (!range || inlinedFrom) return [];
  return [{ title: `Write \`${text}\``, edits: [{ range: [range[0], range[1]], text }] }];
}

/** A complex `node` where `needs` ("`floor` takes a real number") says a real one goes. */
function complexRefusal(
  needs: string,
  node: Node<object>,
  symbols: SymbolTable,
  alone = true
): Refusal {
  const text = nodeText(node, symbols);
  const ways = [`re(${text})`, `abs(${text})`];
  return {
    error: `${needs}, and \`${text}\` is complex; write \`${ways[0]}\` or \`${ways[1]}\``,
    code: 'complex-value',
    at: node.origin,
    ...(alone ? { fixes: ways.flatMap(way => writes(node, way)) } : {}),
  };
}

/**
 * The most terms a `sum` or `prod` runs (D53 §6) where it is computed at
 * every sample, by a curve's sampler or a shader: past it the value is
 * `NaN`.
 */
export const REDUCE_MAX = 65536;
/**
 * The most it runs where it reads no axis, set's parameter or enclosing
 * index, and so is computed once each time a slider changes (ticket 1365):
 * on the CPU, about 10 ms for a million short terms, and a tenth of a
 * second for the constant interpreter.
 */
export const REDUCE_ONCE_MAX = 1048576;

/** Whether a sum or an iterate is computed at every sample, so that `REDUCE_MAX` is its cap. */
function readsSample(
  node: Node<object>,
  definition: (symbol: SymbolId) => Node<object> | undefined,
  symbols: SymbolTable
): boolean {
  // What binds inside it: its own index, other sums', a state.
  const inside = new Set<SymbolId>();
  const reads = new Set<SymbolId>();
  const seen = new Set<Node<object>>();
  const visit = (n: Node<object>): void => {
    if (seen.has(n)) return;
    seen.add(n);
    if (n.op === 'ref') {
      const s = symbols.get(n.symbol);
      if (s.kind === 'axis' || s.kind === 'bound') reads.add(n.symbol);
      const body = s.kind === 'definition' && !s.slider ? definition(n.symbol) : undefined;
      if (body) visit(body);
    }
    if (n.op === 'reduce') inside.add(n.symbol);
    if (n.op === 'flow' || n.op === 'iterate') for (const s of n.state) inside.add(s);
    if (n.op === 'iterate' && n.counter) inside.add(n.counter);
    children(n).forEach(visit);
  };
  visit(node);
  return [...reads].some(s => !inside.has(s));
}

/**
 * How many terms a `sum` or `prod` over `a..b..h` runs (D53 §2, ticket
 * 1369): `floor((b - a)/h + ε) + 1`, the count `steppedCount` gives a
 * set-builder's range, 0 for a range that cannot reach its end, and
 * `NaN` for one with no count (a `NaN` or infinite end, a step of 0).
 * The loops (`emitReduceLoop`) count the same way; past `REDUCE_MAX` they
 * give `NaN`.
 */
export function reduceCount(a: number, b: number, h: number): number {
  const q = (b - a) / h;
  if (h === 0 || Number.isNaN(q)) return NaN;
  return q < 0 ? 0 : Math.floor(q + 1e-9 * Math.max(1, q)) + 1;
}

/**
 * How many steps `iterate(f, x, n)` takes (ticket 2598): `n`, a whole
 * number to within rounding and at least 0; `NaN` for any other, which
 * has no value. The loop (`emitIterateLoop`) counts the same way.
 */
export function stepCount(n: number): number {
  const k = Math.round(n);
  return k >= 0 && Math.abs(n - k) <= 1e-9 * Math.max(1, k) ? Math.abs(k) : NaN;
}

/**
 * A `sum` or `prod` (D53 §6; ticket 1010): its body's type. The ends
 * are real, and may read anything in scope: an axis or a set's parameter
 * too, since each sample's loop counts its own terms (ticket 1364). A
 * constant range longer than `REDUCE_MAX`, or `REDUCE_ONCE_MAX` where the
 * sum is computed once, is the limit `long-sum`.
 */
function reduceTyped(
  node: Extract<Node<object>, { op: 'reduce' }>,
  kids: readonly Node<Typed>[],
  definition: (symbol: SymbolId) => Node<Typed> | undefined,
  symbols: SymbolTable,
  firstMissing?: TypeOptions['firstMissing']
): Outcome {
  const what = node.reducer === 'prod' ? 'product' : node.reducer;
  const bounds = kids.slice(0, -1);
  const body = kids[kids.length - 1];
  for (const b of bounds) {
    if (b.ann.type !== 'real') {
      const needs = `the ends of a ${what}'s range are real numbers`;
      if (b.ann.type === 'complex') return complexRefusal(needs, b, symbols);
      const text = nodeText(b, symbols);
      return {
        error: reduceEndMessage(what, text, 'boolean'),
        code: 'number-needed',
        at: b.origin,
      };
    }
  }
  const [a, b, h] = bounds;
  if (a.op === 'literal' && b.op === 'literal' && h.op === 'literal') {
    const count = reduceCount(a.value as number, b.value as number, h.value as number);
    if (count > REDUCE_ONCE_MAX || (count > REDUCE_MAX && readsSample(node, definition, symbols))) {
      return refusedLimit('long-sum', `this ${what} runs ${count} terms`);
    }
  }
  // D45 B9 (ticket 1061): a term with no value leaves the whole sum
  // without one. A comprehension's own `pick(c, 0, v)` has a value.
  if (node.reducer === 'sum' || node.reducer === 'prod') {
    const missing = firstMissing
      ? firstMissing(body, definition)
      : missingBranches(body, definition)[0];
    if (missing?.origin.conditional) {
      return {
        error: CONDITIONAL_MESSAGES.sumTerm(missing.origin.conditional, node.reducer),
        code: 'choice-values',
        at: missing.origin,
      };
    }
  }
  if (body.ann.type === 'boolean') {
    const verb =
      node.reducer === 'prod' ? 'multiplies' : node.reducer === 'sum' ? 'adds' : 'compares';
    const text = nodeText(body, symbols);
    const hint = booleanHint(text, undefined);
    return {
      error: reduceBodyMessage(what, verb, text),
      code: 'number-needed',
      at: body.origin,
      fixes: text.length < 60 ? writes(body, hint) : [],
    };
  }
  if ((node.reducer === 'min' || node.reducer === 'max') && body.ann.type === 'complex') {
    // D53 §5: `min` and `max` take real numbers (ticket 1372).
    return complexRefusal(`\`${node.reducer}\` takes real numbers`, body, symbols);
  }
  return {
    ok:
      body.ann.type === 'complex'
        ? { type: 'complex', constraint: unboundedConstraint() }
        : { type: 'real', constraint: REAL_LINE },
  };
}

/** (−∞, ∞) × {0}: any real number. */
const REAL_LINE: Constraint = realConstraint(-Infinity, false, Infinity, false);

function scalarTyped(value: Scalar): Typed {
  if (typeof value === 'boolean') return { type: 'boolean' };
  if (typeof value === 'number') return { type: 'real', constraint: realLiteralConstraint(value) };
  const { re, im } = value;
  if (im === 0) return { type: 'real', constraint: realLiteralConstraint(re) };
  if (re === 0) return { type: 'complex', constraint: imaginaryLiteralConstraint(im) };
  return { type: 'complex', constraint: complexLiteralConstraint(re, im) };
}

/**
 * The registry dispatch tag of a typed numeric node: its type, except a
 * complex node provably on the imaginary axis is `imaginary` (A1).
 */
function dispatchTag(ann: Typed): NumericType {
  if (ann.type === 'complex' && ann.constraint && isPurelyImaginary(ann.constraint)) {
    return 'imaginary';
  }
  return ann.type;
}

/**
 * Choose the signature for `name` applied to `args`: ℂ-correct dispatch
 * (ADR D30 §2, ticket 0211).
 *
 * The registry matches by static type. When that is a real signature
 * whose declared real domain (`realDomain`, ticket 0209) has
 * `nonRealOutside`, the real algorithm is ℂ-correct only inside the
 * domain, so it is kept only when the argument constraints are provably
 * inside it (case A: `sqrt(x^2 + 1)`, `sqrt(a)` with `a` in [0, 10]).
 * Otherwise the call takes the complex signature of the same name, the
 * real arguments promoted (`sqrt(x)` is complex, and `partial`). The
 * `select` phase may still compute it with the real algorithm where that
 * draws the same (case B).
 *
 * A domain without `nonRealOutside` keeps the real signature: off it the
 * value is undefined over ℂ as well (`gamma`'s poles, `x mod 0`), or not
 * known to be non-real. A real signature with no complex counterpart is
 * kept too (D30 P3: computed in ℝ, `NaN` off the domain).
 */
function selectSignature(
  registry: OperationRegistry,
  name: string,
  args: readonly Typed[],
  options: TypeOptions = {}
): SignatureMatch | null {
  const tags = args.map(dispatchTag);
  const match = registry.findSignatureMatch(name, tags);
  if (!match || !promotes(match, name, args, options)) return match;
  return complexCounterpart(registry, name, tags) ?? match;
}

/** The static match is a real signature that is not provably ℂ-correct on `args`. */
function promotes(
  match: SignatureMatch,
  name: string,
  args: readonly Typed[],
  options: TypeOptions
): boolean {
  const sig = match.signature;
  const domain = sig.realDomain;
  if (options.real || !isRealSignature(sig) || !domain?.nonRealOutside) return false;
  // All-ℂ keeps an integer constant power real: over ℂ it is repeated
  // `cmul` (D30 §4), exactly the real product, not a transcendental `cpow`.
  if (options.allComplex)
    return !(name === 'pow' && Number.isInteger(realPoint(args[1]?.constraint)));
  const constraints = args.map(a => a.constraint ?? unboundedConstraint());
  return realDomainStatus(domain, constraints) !== 'inside';
}

/**
 * `name`'s all-complex signature, matched to real arguments: each one is
 * promoted (`coercions[i]` is `complex`). Null when there is none.
 */
function complexCounterpart(
  registry: OperationRegistry,
  name: string,
  tags: readonly NumericType[]
): SignatureMatch | null {
  const found = registry.findSignatureMatch(
    name,
    tags.map(() => 'complex')
  );
  if (!found || !found.signature.argTypes.every(t => t === 'complex')) return null;
  return {
    signature: found.signature,
    coercions: tags.map(t => (t === 'complex' ? null : 'complex')),
    cost: found.cost + tags.length,
  };
}

/** The match is a complex signature taken for real arguments (`complexCounterpart`). */
function isPromoted(match: SignatureMatch, args: readonly Typed[]): boolean {
  return match.signature.argTypes.every(t => t === 'complex') && args.every(a => a.type === 'real');
}

/** Map a signature's return type onto a value type. */
function valueTypeOf(returnType: string): ValueType | null {
  switch (returnType) {
    case 'real':
      return 'real';
    case 'imaginary':
    case 'complex':
      return 'complex';
    case 'boolean':
      return 'boolean';
    default:
      return null;
  }
}

/**
 * The annotation for a node whose value has type `type` (before
 * narrowing) and the given constraint: a real node's constraint is put on
 * the real line, and a complex one is narrowed to real when its
 * constraint proves a zero imaginary part.
 */
function finish(
  type: ValueType,
  constraint: Constraint | undefined,
  match?: SignatureMatch
): Typed {
  if (type === 'boolean') return match ? { type, match } : { type };
  let t: ValueType = type;
  let c = soundOrUnbounded(constraint);
  if (t === 'complex') {
    const refined = refineTypeViaConstraint('complex', c);
    if (refined === 'real') t = 'real';
  }
  if (t === 'real') c = createConstraint(c.real, pointRange(0));
  // A whole number stays one (a sum's index, D53 §6).
  if (t === 'real' && constraint?.integer) c = { ...c, integer: true };
  return { type: t, constraint: c, ...(match ? { match } : {}) };
}

/**
 * The constraint, with any range that interval arithmetic left as NaN
 * (`1 / (−∞, ∞)`, `0 · ∞`) widened to (−∞, ∞): a NaN bound proves nothing.
 */
function soundOrUnbounded(constraint: Constraint | undefined): Constraint {
  if (!constraint) return unboundedConstraint();
  const sound = (r: Range) =>
    Number.isNaN(r.min.value) || Number.isNaN(r.max.value) ? unboundedRange() : r;
  return createConstraint(sound(constraint.real), sound(constraint.imag));
}

function dispatch(
  registry: OperationRegistry,
  name: string,
  kids: readonly Node<Typed>[],
  symbols: SymbolTable,
  options: TypeOptions = {},
  partial: (k: Node<Typed>) => boolean = () => false
): Outcome {
  const args = kids.map(k => k.ann);
  const match = selectSignature(registry, name, args, options);
  if (!match) {
    const projected = projectedDispatch(registry, name, kids, partial);
    if (projected) return projected;
    const signatures = registry.getAllSignatures(name);
    // A count no signature has is worded as a count (ticket 0315): the
    // reader should not have to compare type lists to see it.
    const arities = [...new Set(signatures.map(s => s.argTypes.length))].sort((a, b) => a - b);
    if (arities.length > 0 && !signatures.some(s => acceptsArgCount(s, args.length))) {
      const orMore = registry.getVariadicArity(name);
      return countRefusal(registry, name, arities, orMore, args.length);
    }
    const complex = kids.find(k => k.ann.type === 'complex');
    if (complex && signatures.length > 0) {
      const needs =
        kids.length === 1 ? `\`${name}\` takes a real number` : `\`${name}\` takes real numbers`;
      const alone = kids.filter(k => k.ann.type === 'complex').length === 1;
      return complexRefusal(needs, complex, symbols, alone);
    }
    return { error: `${name} has no signature for these arguments`, code: 'internal-error' };
  }
  const type = valueTypeOf(match.signature.returnType);
  if (!type) {
    return {
      error: `${name} returns ${match.signature.returnType}, not a number`,
      code: 'internal-error',
    };
  }
  const rule = match.signature.targets['js-runtime']?.constraintRule;
  const constraint = rule ? rule(args.map(a => a.constraint ?? unboundedConstraint())) : undefined;
  return { ok: finish(type, constraint, match) };
}

/** A call with a number of arguments `name` does not take, written as the reference writes it. */
function countRefusal(
  registry: OperationRegistry,
  name: string,
  arities: readonly number[],
  orMore: number | undefined,
  given: number
): Refusal {
  const params = registry.getParams(name);
  const [n] = arities;
  const names = params?.length === n ? params : n === 1 ? ['x'] : undefined;
  const usage =
    arities.length === 1 && orMore === undefined && names ? `${name}(${names.join(', ')})` : name;
  return {
    error: `\`${usage}\` takes ${formatArities(arities, orMore)}, not ${given}`,
    code: 'wrong-argument-count',
  };
}

/**
 * D30 P3 (ticket 0211): a function with no signature for a complex
 * argument (`asin`, `besselj0`) applied to a `partial` one
 * (`asin(sqrt(x))`). It cannot be ℂ-correct there, so it is computed in
 * ℝ: the argument is read as a real number where it is real and `NaN`
 * elsewhere (`project`), and the real signature runs. Null when an
 * argument is genuinely complex, or no real signature fits.
 */
function projectedDispatch(
  registry: OperationRegistry,
  name: string,
  kids: readonly Node<Typed>[],
  partial: (k: Node<Typed>) => boolean
): Outcome | null {
  const project = kids.flatMap((k, i) => (k.ann.type === 'complex' ? [i] : []));
  if (project.length === 0 || !project.every(i => partial(kids[i]))) return null;
  const tags = kids.map(k => (k.ann.type === 'complex' ? 'real' : dispatchTag(k.ann)));
  const match = registry.findSignatureMatch(name, tags);
  if (!match || !isRealSignature(match.signature)) return null;
  const real = kids.map(k =>
    k.ann.type === 'complex'
      ? createConstraint(soundOrUnbounded(k.ann.constraint).real, pointRange(0))
      : (k.ann.constraint ?? unboundedConstraint())
  );
  const rule = match.signature.targets['js-runtime']?.constraintRule;
  const typed = finish('real', rule ? rule(real) : undefined, match);
  return { ok: { ...typed, project } };
}

/**
 * Type an n-ary arithmetic node. Its value is the pairwise fold of its
 * terms (left to right for `+` and `*`; right to left for `**`, which is
 * right-associative), each step dispatched through the registry. The
 * node's `match` is the signature of the last step, with one coercion per
 * term onto that signature's operand type.
 */
function arithmetic(
  registry: OperationRegistry,
  op: 'sum' | 'product' | 'power',
  kids: readonly Node<Typed>[],
  options: TypeOptions = {}
): Outcome {
  const name = OPERATOR[op];
  if (kids.length === 1) return { ok: kids[0].ann };
  const terms = op === 'power' ? [...kids].reverse() : kids;
  const registered = registry.hasOperation(name);

  let acc: Typed = terms[0].ann;
  let last: SignatureMatch | undefined;
  for (let k = 1; k < terms.length; k++) {
    const next = terms[k].ann;
    // For `**` the fold runs right to left: the new term is the base.
    const [a, b] = op === 'power' ? [next, acc] : [acc, next];
    // A literal exponent bounds the power; after the first step of a `**`
    // chain the exponent is the folded rest, not a node.
    const exponent = op === 'power' && k === 1 ? terms[0] : undefined;
    let constraint = foldConstraint(op, a, b, exponent);
    if (!registered) {
      // No operation registered: only real arithmetic has a meaning
      // without one (codegen emits the raw operator).
      if (a.type !== 'real' || b.type !== 'real') {
        return { error: `${name}(${a.type}, ${b.type}) has no signature`, code: 'internal-error' };
      }
      acc = finish('real', constraint);
      continue;
    }
    const match = selectSignature(registry, name, [a, b], options);
    if (!match) {
      return { error: `${name}(${a.type}, ${b.type}) has no signature`, code: 'internal-error' };
    }
    // Promoted to ℂ off the real domain (`x ** 0.5`): the real interval
    // arithmetic above does not bound the complex value; the complex
    // signature's own rule does, if it has one.
    if (isPromoted(match, [a, b])) {
      const rule = match.signature.targets['js-runtime']?.constraintRule;
      constraint = rule ? rule([a, b].map(t => t.constraint ?? unboundedConstraint())) : undefined;
    }
    const type = valueTypeOf(match.signature.returnType);
    if (!type || type === 'boolean') {
      return {
        error: `${name}(${a.type}, ${b.type}) returns ${match.signature.returnType}`,
        code: 'internal-error',
      };
    }
    last = match;
    acc = finish(type, constraint);
  }
  if (!last) return { ok: acc };
  return { ok: { ...acc, match: naryMatch(last, kids) } };
}

/** The constraint of one fold step, or undefined where none is computed. */
function foldConstraint(
  op: 'sum' | 'product' | 'power',
  a: Typed,
  b: Typed,
  exponentNode: Node<Typed> | undefined
): Constraint | undefined {
  if (!a.constraint || !b.constraint) return undefined;
  switch (op) {
    case 'sum':
      return addConstraints(a.constraint, b.constraint);
    case 'product':
      return multiplyConstraints(a.constraint, b.constraint);
    case 'power': {
      // A real power of a base that is never negative is real and never
      // negative, whatever the exponent: `abs(x)^p` with a slider `p`
      // (ticket 2171; without it `abs(x)^p + abs(y)^p` was not known to
      // be ≥ 0, and a root of it was guarded and drawn through ℂ).
      if (
        exponentNode?.op !== 'literal' &&
        isPurelyReal(a.constraint) &&
        isPurelyReal(b.constraint) &&
        a.constraint.real.min.value >= 0
      ) {
        // A constant exponent that is not a literal yet (`m^(3/5)`): the
        // range of the base to that power (ticket 2218).
        const e = b.constraint.real;
        if (e.min.value === e.max.value && Number.isFinite(e.min.value)) {
          return powerConstraint(a.constraint, e.min.value);
        }
        return createConstraint(
          { min: { value: 0, inclusive: true }, max: { value: Infinity, inclusive: false } },
          pointRange(0)
        );
      }
      // Otherwise, as in cas/constraint-inference: only a literal real exponent.
      if (exponentNode?.op !== 'literal') return undefined;
      const v = exponentNode.value;
      if (typeof v === 'number') return powerConstraint(a.constraint, v);
      if (typeof v === 'object' && v.im === 0) return powerConstraint(a.constraint, v.re);
      return undefined;
    }
  }
}

/**
 * Extend the last fold step's match to every term of the node. With two
 * terms the step's operands are the node's, in slot order, so it is the
 * match. With more, every term is coerced onto the signature's operand
 * type (the arithmetic signatures are homogeneous: `(real, real)`,
 * `(complex, complex)`), and `cost` stays the last step's.
 */
function naryMatch(last: SignatureMatch, kids: readonly Node<Typed>[]): SignatureMatch {
  if (kids.length === 2) return last;
  const operand = last.signature.argTypes[0] as NumericType;
  const coercions = kids.map(k => (dispatchTag(k.ann) === operand ? null : operand));
  return { signature: last.signature, coercions, cost: last.cost };
}

// ─── ℝ mode (ADR D30 §5, ticket 0212) ────────────────────────────────

/**
 * What ℝ mode refuses at this node, or null: an imaginary literal, a
 * complex library constant (`i`), the view's complex variable, and a
 * reference to a definition that is never real.
 */
function realModeRefusal(
  node: Node<object>,
  definition: (symbol: SymbolId) => Node<Typed> | undefined,
  symbols: SymbolTable
): string | null {
  if (node.op === 'literal') {
    const v = node.value;
    if (typeof v === 'object' && v.im !== 0) {
      return `\`${nodeText(node, symbols)}\` is imaginary, and ${IN_REAL}`;
    }
    return null;
  }
  if (node.op !== 'ref') return null;
  const s = symbols.get(node.symbol);
  if (s.kind === 'library-constant') {
    const v = s.value;
    if (typeof v === 'object' && v.im !== 0) {
      return `\`${s.name}\` is imaginary, and ${IN_REAL}`;
    }
    return null;
  }
  if (s.kind !== 'definition' || s.slider) return null;
  const body = definition(node.symbol);
  if (!body) return null;
  if (body.origin.cellId === 'view') {
    return `\`${s.name}\` is the view's complex variable, and ${IN_REAL}`;
  }
  if (body.ann.type === 'complex') {
    const realness = realnessOf(body, { symbols, definition });
    if (realness === 'never-real') {
      return `\`${s.name}\` is never real, and ${IN_REAL}`;
    }
  }
  return null;
}

/** The positions of the complex-typed nodes among `kids`. */
function complexPositions(kids: readonly Node<Typed>[]): number[] {
  return kids.flatMap((k, i) => (k.ann.type === 'complex' ? [i] : []));
}

/** A complex node as ℝ mode reads it: real, its constraint the real part's (`project`). */
function projectedKid(k: Node<Typed>): Node<Typed> {
  if (k.ann.type !== 'complex') return k;
  const real = createConstraint(soundOrUnbounded(k.ann.constraint).real, pointRange(0));
  return { ...k, ann: { type: 'real', constraint: real } } as Node<Typed>;
}

/**
 * A call in ℝ mode (D30 §5): its real signature, whatever the argument
 * constraints say; a complex-typed argument is read in ℝ (`project`).
 * An operation with no real signature for these arguments is an error.
 */
function realDispatch(
  registry: OperationRegistry,
  name: string,
  kids: readonly Node<Typed>[]
): Outcome {
  const project = complexPositions(kids);
  const args = kids.map(k => projectedKid(k).ann);
  const match = registry.findSignatureMatch(name, args.map(dispatchTag));
  if (!match || !isRealSignature(match.signature)) {
    const real = registry.getAllSignatures(name).filter(isRealSignature);
    const arities = [...new Set(real.map(r => r.argTypes.length))].sort((a, b) => a - b);
    if (real.length > 0 && !real.some(r => acceptsArgCount(r, args.length))) {
      const variadic = real.filter(r => r.variadic).map(r => r.argTypes.length);
      const orMore = variadic.length > 0 ? Math.min(...variadic) : undefined;
      return countRefusal(registry, name, arities, orMore, args.length);
    }
    return {
      error: `\`${name}\` is defined for complex numbers only, and ${IN_REAL}`,
      code: 'not-in-real',
    };
  }
  const rule = match.signature.targets['js-runtime']?.constraintRule;
  const constraint = rule ? rule(args.map(a => a.constraint ?? unboundedConstraint())) : undefined;
  const typed = finish('real', constraint, match);
  return { ok: project.length > 0 ? { ...typed, project } : typed };
}

/**
 * The boolean branch of a conditional whose branches mix booleans and
 * numbers (D45 B3), for the message: its text as written and where it is.
 * A member that is itself a pair of the same call is looked into.
 */
function booleanBranch(
  node: Node<object>,
  kids: readonly Node<Typed>[]
): { text: string; origin: Origin } {
  const c = node.origin.conditional!;
  const [, otherwise, value] = kids;
  if (value?.ann.type === 'boolean') return { text: c.values[c.pair], origin: value.origin };
  const inner = otherwise?.op === 'pick' ? otherwise.origin.conditional : undefined;
  if (inner && inner.call === c.call && otherwise.op === 'pick') {
    return booleanBranch(otherwise, children(otherwise));
  }
  return { text: c.values[c.values.length - 1], origin: otherwise?.origin ?? node.origin };
}
