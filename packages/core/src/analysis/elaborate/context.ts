/** Where an expression is elaborated: what its names stand for, and what its cell collects. */

import { describeValue } from './values.js';
import { serialize } from '../../parser/serialize.js';
import type { SymbolId } from '../symbols.js';
import type { ResolvedCell } from '../resolve.js';
import { IdentifierNode, TupleNode, isExpressionStatementNode } from '../../parser/ast.js';
import type { ElaboratedStatement, FitCall, InlinedFrom, Node, NodeId } from '../ir.js';
import type { Collection, FiniteCollection, TupleValue, Value } from './values.js';
import type { AST } from '../../parser/ast.js';

/** The collections read once per member: each one's key, where it was read, and in what context. */
export type Found = Map<unknown, { c: FiniteCollection; ast: AST; ctx: Context }>;

/**
 * Lifting (D53 §7, ticket 1345): where an expression reads a collection
 * where one value is expected. The first pass finds the collections read
 * (`found`); the next ones read the member each stands at (`fixed`).
 * Inside one member of an outer lift both are set: the outer members are
 * fixed, and collections those members hold are found (ticket 1381).
 */
export interface LiftScope {
  found?: Found;
  fixed?: ReadonlyMap<unknown, Value>;
}

/**
 * A function as a value (D52 §4): what `diff` takes and returns, and what
 * a parameter is bound to when a function is passed (ticket 2696). Every
 * function is defined at the top of the program, so it holds nothing of
 * where it was named but the functions being inlined there.
 */
export interface FunctionValue {
  kind: 'function';
  /** The same for two values exactly when they are one function. */
  key: string;
  text: string;
  params: readonly string[];
  /**
   * A parameter of a function being checked with placeholder arguments,
   * where the body uses it as a function: nothing is known of it.
   */
  unknown?: true;
  /** The function at `args`, called at `at` in `site`. */
  apply: (args: readonly Argument[], at: AST, site: Context) => Value;
}

/** What a user function is called with: a value, or a function. */
export type Argument = Value | FunctionValue;

export interface Context {
  /** Whose bindings the AST's identifiers are looked up in. */
  cell: ResolvedCell;
  /** Parameters in scope → the node that stands for them. */
  subst: ReadonlyMap<SymbolId, Node<object>>;
  /** Parameters bound to a tuple (ticket 1341). */
  tsubst?: ReadonlyMap<SymbolId, TupleValue>;
  /** Parameters bound to a list or set (ticket 1342). */
  csubst?: ReadonlyMap<SymbolId, Value>;
  /**
   * Parameters bound to a function (D52 §4, ticket 2696): `g` in
   * `twice(g, t) := g(g(t))`, called with `twice(sin, x)`.
   */
  fsubst?: ReadonlyMap<SymbolId, FunctionValue>;
  /** A function checked once with placeholder arguments. */
  dry?: true;
  /** Read as the member of a set, over the set's parameters: a drawing's vertices share its loop. */
  inSet?: true;
  /** Set inside an inlined function body. */
  inlinedFrom?: InlinedFrom;
  /** Functions being inlined, outermost first (a guard: cycles are caught by `order`). */
  inlining: readonly SymbolId[];
  /**
   * How many more functions are being inlined than `inlining` lists. A
   * function passed as an argument is not defined in terms of the one it
   * is passed to, so its body starts from the functions around where it
   * was named; it is still as deep as where it is called (ticket 2696).
   */
  depth?: number;
  /**
   * The names a comprehension's definition clauses define (D53 §3, ticket
   * 1344), inlined where they are read.
   */
  locals?: ReadonlyMap<SymbolId, Local>;
  /** Clause definitions being inlined, outermost first: a cycle among them is an error. */
  defining?: readonly SymbolId[];
  /** Where a collection read as one value is read once per member (ticket 1345). */
  lift?: LiftScope;
  /** Inside a fitted call's argument (D40 C11, ticket 1982): another is `fit-nested`. */
  fitArg?: true;
  /** What the cell being elaborated collects: the same one inside every body it inlines. */
  pass: Pass;
  alloc: () => NodeId;
}

/** What elaborating one cell collects beside its statement. */
export interface Pass {
  /**
   * The values of branches a constant condition dropped (D45 B5): they are
   * not planned, and the type phase still types them, so their errors show.
   */
  dropped: Node<object>[];
  /** The flows integrated so far, by call: one read twice in one scope is one. */
  flows: Map<AST, { ctx: Context; value: Value; lifts: boolean }[]>;
  /** In a display cell: the fits it registers (D40 C11). */
  fits?: DisplayFits;
}

/** A pass that has collected nothing. */
export const newPass = (): Pass => ({ dropped: [], flows: new Map() });

/**
 * The fits a display cell registers and the calls it makes, kept apart from
 * its drawing's until its statement is built: it may be read more than once,
 * and only the reading its statement comes from counts (ticket 1982).
 */
export interface DisplayFits {
  owner: string;
  /** The display cell, `<owner>/<property>`: where a call's range is. */
  display: string;
  added: FitEntry[];
  calls: Map<number, FitCall<object>>;
}

/**
 * A drawing's fit, as registered: its key, index, fit symbols, and its
 * pinned ends (ticket 2060): the symbols that hold an end written as a
 * number, which the viewer never writes.
 */
export interface FitEntry {
  key: string;
  index: number;
  fitted: boolean;
  symbols: FitCall<object>['symbols'];
  pinned: { lo?: SymbolId; hi?: SymbolId; c?: SymbolId };
}

/**
 * How a lifted cell's display reads its members (ticket 1345): each
 * collection read → its member over the drawing's indices; `members` is
 * undefined when it is drawn member by member (written out, so no formula
 * for member `i`).
 */
export interface Lifted {
  members?: ReadonlyMap<unknown, Value>;
  /** Members written out: each at an index, once a display asks (ticket 1380). */
  written?: Collection['readsAt'];
}

/** A cell's statement, and how its display reads its members when it is lifted. */
export interface Drawn {
  stmt: ElaboratedStatement<object>;
  lifted?: Lifted;
}

/** A comprehension's definition clause, for one name it defines (ticket 1344). */
export interface Local {
  /** Its right side. */
  right: AST;
  /** For `(u, v) := …`: the pattern, and the indexes that read this name. */
  component?: { pattern: TupleNode; path: readonly number[] };
  /** The clause as written, for messages. */
  written: string;
  /** For `(u, v) in P` (ticket 1910): its definition, at the clause's range. */
  pattern?: AST;
  /** For `v in C` with `C` reading another clause's name (ticket 2001): which member of `right`, or how many it has; `'steps'` is 0 where `right`, a step, is 0, and 1 elsewhere (ticket 2000). */
  at?: IdentifierNode | 'count' | 'steps';
  /** Its value, worked out already: how far a stand-in steps (ticket 2000). */
  given?: Node<object>;
}

/** The body of a definition, as written (without a statement wrapper). */
export const bare = (ast: AST): AST => (isExpressionStatementNode(ast) ? ast.expression : ast);

/** `ast` as its cell writes it, for messages that quote it; serialized when it has no range. */
export const writtenIn = (ast: AST, ctx: Context): string => {
  const r = ast.range;
  const source = ctx.cell.source;
  return r && typeof source === 'string' && r[1] <= source.length
    ? source.slice(r[0], r[1])
    : serialize(bare(ast));
};

/** A call's text as written, inside an inlined body too. */
export const callText = (ast: AST, ctx: Context): string =>
  ctx.inlinedFrom ? serialize(bare(ast)) : writtenIn(ast, ctx);

/** What an argument is, for a message. */
export const describeArgument = (a: Argument): string =>
  a.kind === 'function' ? `the function \`${a.text}\`` : describeValue(a);
