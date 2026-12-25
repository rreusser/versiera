/**
 * The analysis IR (docs/compiler.md §2.4, §3; ADR D29 rule 3).
 *
 * A fresh, fully immutable tree built by `elaborate`. Identifiers are
 * resolved symbols and calls to user functions are inlined, so every node
 * has exactly one context and structural hash equality implies semantic
 * equality. Annotation phases add one field to `ann` each, by returning a
 * new tree from `mapAnnotate`; nothing is ever mutated.
 */

import type { ComparisonNode, ReduceOperator } from '../parser/ast.js';
import type { Hash } from '../parser/hash.js';
import { fnv1a } from '../parser/hash.js';
import type { SourceRange } from './input.js';
import type { DependencyGraph } from './order.js';
import type { Scalar, SymbolId, SymbolTable } from './symbols.js';
import type { DrawnKind } from './drawings.js';
import type { ColorTree } from '../color/tree.js';
import { colorLeaves, mapColorTree } from '../color/tree.js';

export type NodeId = number & { readonly __node: unique symbol };

export type ComparisonOperator = ComparisonNode['operator'];

export interface InlinedFrom {
  callee: SymbolId;
  callSite: NodeId;
  call?: { cellId: string; range?: SourceRange };
}

export interface Origin {
  /** The cell whose text this node came from ('view' for the synthesized complex variable). */
  cellId: string;
  /** Into that cell's source; absent for synthesized nodes. */
  range?: SourceRange;
  /**
   * Set when the node came from inlining a user function: the function, and
   * the call site, which is the id of the inlined body's root node. `call`
   * is the outermost call's text, in the cell that wrote it: where an error
   * in the body is marked.
   */
  inlinedFrom?: InlinedFrom;
  /**
   * Set on a `pick` that a call to `if` elaborates to (D45, ticket 1061),
   * one per condition–value pair, and on the member that stands for a
   * missing last value: the call as written, for messages and `describe`.
   * Provenance only: it is not part of the hash, so `if(c, a, b)` and the
   * `pick(c, b, a)` a comprehension's condition builds are one node.
   */
  conditional?: ConditionalOrigin;
  /**
   * The member that stands for the missing last value of `if(c, a)` (D45
   * B2): it has no value (`NaN`). `partiallyDefined` (realness.ts) reads it.
   */
  missing?: true;
  /** Set on the `not` of a comprehension's conditions: what they leave out. */
  clause?: true;
  /**
   * Set on a value the compiler works out for a range that reads another
   * name of its comprehension (ticket 2000): the range's end or step as
   * written, which messages show in place of the formula. Provenance only.
   */
  standsFor?: string;
}

/** A call to `if` as written (D45, ticket 1061), on the nodes it elaborates to. */
export interface ConditionalOrigin {
  /** The whole call as written: `if(x < 0, -x, x^2)`. */
  call: string;
  /** Every condition of the call as written, in order. */
  conditions: readonly string[];
  /**
   * Every value as written, in order: one per condition, then the last
   * value when the call has one (`values.length > conditions.length`).
   */
  values: readonly string[];
  /** Which pair this `pick` is: its condition is `conditions[pair]`, its value `values[pair]`. */
  pair: number;
}

type N<A, Body> = Readonly<Body> & {
  readonly id: NodeId;
  readonly origin: Origin;
  /** Structural hash over (op, symbol ids, literal values, children's hashes). */
  readonly hash: Hash;
  readonly ann: Readonly<A>;
};

export type Node<A> =
  | N<A, { op: 'literal'; value: Scalar; folded?: { from: NodeId } }>
  | N<A, { op: 'ref'; symbol: SymbolId }> // axis, host, library-constant, definition
  | N<A, { op: 'call'; fn: SymbolId; args: readonly Node<A>[] }> // library-function only
  | N<A, { op: 'sum' | 'product'; terms: readonly Node<A>[] }>
  | N<A, { op: 'power'; terms: readonly Node<A>[] }> // right-associative, as in the parser
  | N<A, { op: 'not'; arg: Node<A> }>
  | N<A, { op: 'and' | 'or'; terms: readonly Node<A>[] }>
  | N<A, { op: 'compare'; cmp: ComparisonOperator; left: Node<A>; right: Node<A> }>
  /**
   * `sum(body, k in a..b..h)` or `prod(…)` (D53 §2 and §6, tickets
   * 1010 and 1369): `body` reduced over the members of the binding's
   * domain, with `symbol` (a `bound` symbol, `reduction` set) standing for `k`.
   * `domain` says what `bounds` hold: for `'range'`, `[a, b, h]`, the
   * members `a + i*h` up to `b` (`h` is 1 when none is written). A named
   * set or a set literal (D53 §6) would be another `domain` whose `bounds` are its
   * members, so the node keeps its shape. Children: `bounds`, then `body`.
   */
  | N<
      A,
      {
        op: 'reduce';
        reducer: Reducer;
        symbol: SymbolId;
        domain: 'range';
        bounds: readonly Node<A>[];
        body: Node<A>;
      }
    >
  /**
   * `pick(i, m0, m1, …)` (D53 §5, ticket 1372): member `i` of a list
   * written member by member, chosen when it runs. `terms` are the index,
   * then the members. An index that is not one of `0..n-1` (out of range,
   * not whole, `NaN`) gives `NaN` (D10). A member-by-index lookup: `L[k]`
   * with a slider `k`, and `join`'s parts, read it. The index may be a
   * condition (ticket 1383): member 0 where it is false, 1 where it is
   * true, so `pick(c, 0, v)` is `v` where `c` holds and else the identity
   * of a sum, which is how a reduction skips members a condition leaves out.
   * `if(c, a, b)` is `pick(c, b, a)` (D45, ticket 1061; its `origin`
   * says so), and a missing last value is a member with `origin.missing`.
   */
  | N<A, { op: 'pick'; terms: readonly Node<A>[] }>
  /**
   * A list written member by member, as one node (ticket 2736): the last
   * operand of a `pick`, `pick(i, list(m0, m1, …))`, or of a call to a
   * function of a list, `fft(k, list(x0, x1, …))`, and nowhere else
   * (`checkLists`). It has no value of its own: its reader reads its
   * members (`pickMembers`, `callArguments`), and a phase that meets one
   * anywhere else throws (`listMisplaced`). What a phase annotates a
   * node with, it annotates a list with for its members together: their
   * common type (boolean where one is, which a reader refuses if not all
   * are), the highest of their rates, the targets all of them have.
   *
   * The `n` members of `fft(L)` and `n` picks of one list at `n` indexes
   * read it, where each held the `n` values itself and a program had `n²`
   * operands. The field is `members`, not `terms`, so that code written
   * for the nodes that are numbers does not take it for one of them.
   */
  | N<A, { op: 'list'; members: readonly Node<A>[] }>
  /**
   * Component `index` of `flow(F, p, t)` (D52 §8, ticket 1347): the state
   * the field carries the start to in time `time`. `field` is `F` at the
   * moving state, written in `state` (`bound` symbols, `flow` set, one
   * per component); `start` has as many components. Components of one
   * call share these children, so they hash alike but for `index`.
   * Children: `field`, then `start`, then `time`.
   */
  | N<
      A,
      {
        op: 'flow';
        index: number;
        state: readonly SymbolId[];
        field: readonly Node<A>[];
        start: readonly Node<A>[];
        time: Node<A>;
        /**
         * The field was written as one complex expression `f(z)` in the
         * view's complex plane (D46 V9, ticket 1076): `field` is
         * `(re(f), im(f))`, and `type` checks that `f` is complex.
         */
        complex?: true;
      }
    >
  /**
   * Component `index` of `iterate(f, x, n, done)` or `fold(f, x, L, done)`
   * (ticket 2160): the state after `count` steps from `start`, each step
   * computing `step` from the state, or the first state where `done`
   * holds. `step` and `done` are written in `state` (`bound` symbols,
   * `iterate` set, one per component) and, for a fold, `counter`, the
   * number of steps taken so far (`L[counter]` is the member the step
   * reads). `count` is the number of steps, the count of the range
   * `1..n`; past the cap (`REDUCE_MAX`, `REDUCE_ONCE_MAX` where it runs once) the value is `NaN`. Components of one call
   * share these children, so they hash alike but for `index`. Children:
   * `step`, then `start`, then `count`, then `done` when there is one.
   */
  | N<
      A,
      {
        op: 'iterate';
        index: number;
        state: readonly SymbolId[];
        counter?: SymbolId;
        step: readonly Node<A>[];
        start: readonly Node<A>[];
        count: Node<A>;
        done?: Node<A>;
      }
    >;

export type Op = Node<unknown>['op'];

/** An `iterate` node (ticket 2160). */
export type IterateNode<A> = Extract<Node<A>, { op: 'iterate' }>;

/** An `iterate` node's children split back into its slots (ticket 2160). */
export function iterateParts<A>(
  node: { state: readonly SymbolId[]; done?: unknown },
  kids: readonly Node<A>[]
): { step: Node<A>[]; start: Node<A>[]; count: Node<A>; done?: Node<A> } {
  const n = node.state.length;
  return {
    step: kids.slice(0, n),
    start: kids.slice(n, 2 * n),
    count: kids[2 * n],
    ...(node.done !== undefined ? { done: kids[2 * n + 1] } : {}),
  };
}

/**
 * What a `reduce` node combines its terms with: `sum` and `prod` (D53
 * §6), and `min` and `max` of a collection whose count is known only when
 * it runs (D53 §5, ticket 1372). `min` and `max` of no terms are `NaN`.
 */
export type Reducer = ReduceOperator | 'min' | 'max';

/**
 * One element of a drawn point (D52 §3): `[x, y]` for a tuple, or `[w]`
 * for a complex element read as `(re(w), im(w))`.
 */
export type PointElement<A> = readonly Node<A>[];

/** One binding of a set-builder (D53 §3): `symbol in start..end[..step]`, or an interval. */
export interface SetBinding<A> {
  /** A `bound` symbol. */
  symbol: SymbolId;
  start: Node<A>;
  end: Node<A>;
  /**
   * The step of a list parameter `t in a..b..h`; `t in a..b` has step 1
   * (D53 §2, ticket 1340). Absent exactly when `continuous`.
   */
  step?: Node<A>;
  /** An interval clause `lo <= t <= hi`: a continuous parameter (D53 §3). */
  continuous?: true;
  /**
   * An interval clause's open ends, `lo < t` and `t < hi` (D53 §3,
   * ticket 1338): the element is never evaluated there. Present only
   * when true.
   */
  openStart?: true;
  openEnd?: true;
  /**
   * A written-out collection's members, read in turn (ticket 1346):
   * `{ (r*cos(t), r*sin(t)) : 0 <= t <= 2*pi }` with `r := {1, 2, 3}`.
   * The range is then `0..n-1` by 1, counting them.
   */
  values?: readonly Node<A>[];
  /**
   * Listed values stepped with the parameter before it (ticket 1347), not
   * a dimension of their own: the components of a list of tuples' members.
   */
  paired?: true;
  /**
   * The clause as written, when this binding stands for one whose range
   * reads another name of its comprehension (ticket 1378): `k in j..5`
   * is drawn over `0..M-1`, and `describe` names the clause written.
   */
  written?: string;
  /**
   * The clause as written, when this binding steps the positions of its
   * collection (ticket 2233): `w in [1, i]` is drawn over `0..1`. For
   * `describe`.
   */
  over?: string;
  /**
   * On the first of a paired group, the name that stands for the whole
   * tuple: `p` in `p in [(0, 0), (1, 1)]` (ticket 2231). For `describe`.
   */
  tuple?: string;
  /** Beside `tuple`, how the tuple nests: `((·, ·), ·)` (ticket 1912). For `describe`. */
  shape?: string;
}

/**
 * A family (D53 §7, ticket 1346): the statement drawn once per member of
 * its stepped `bindings`, whose `bound` symbols its nodes read. `y = a*x`
 * with `a := {1, 2, 3}` is three lines; `{ y = k*x : k in 1..3 }` too.
 */
export interface Family<A> {
  /** The last varies fastest. */
  bindings: readonly FamilyBinding<A>[];
  /** Where a member is left out: a comprehension's conditions negated, or paired lengths that differ. */
  omit?: Node<A>;
  /** For `describe`: a list or a set, and what each member is one of. */
  lifted: { ordered: boolean; per: string };
  /** Paired lists whose lengths follow sliders (ticket 1382), for the runtime diagnostic. */
  lengths?: PairedLengths<A>;
}

/**
 * Lists paired by position (D53 §7) whose lengths follow sliders (ticket
 * 1382): where they differ, `omit` leaves every member out, and the
 * evaluator reports the lengths at the current slider values.
 */
export interface PairedLengths<A> {
  /** The cell's value as written: `(L, [1, 2, 3])`. */
  text: string;
  /** Its source range. */
  range?: SourceRange;
  /** Each list, as written, and its length. */
  lists: readonly { name: string; count: Node<A> }[];
}

export function mapPairedLengths<A, B>(
  lengths: PairedLengths<A>,
  f: (node: Node<A>) => Node<B>
): PairedLengths<B> {
  return { ...lengths, lists: lengths.lists.map(l => ({ name: l.name, count: f(l.count) })) };
}

/**
 * One factor of a family: a `bound` symbol stepped over a range, or
 * symbols that take their values together from listed rows (a written-out
 * collection, or lists paired by position), one row per member.
 */
export type FamilyBinding<A> =
  | { kind: 'stepped'; symbol: SymbolId; start: Node<A>; end: Node<A>; step: Node<A> }
  | { kind: 'listed'; symbols: readonly SymbolId[]; rows: readonly (readonly Node<A>[])[] };

function mapFamilyBinding<A, B>(
  b: FamilyBinding<A>,
  f: (node: Node<A>) => Node<B>
): FamilyBinding<B> {
  return b.kind === 'stepped'
    ? { kind: 'stepped', symbol: b.symbol, start: f(b.start), end: f(b.end), step: f(b.step) }
    : { kind: 'listed', symbols: b.symbols, rows: b.rows.map(r => r.map(f)) };
}

export function familyBindingNodes<A>(b: FamilyBinding<A>): Node<A>[] {
  return b.kind === 'stepped' ? [b.start, b.end, b.step] : b.rows.flat();
}

export function mapFamily<A, B>(fam: Family<A>, f: (node: Node<A>) => Node<B>): Family<B> {
  return {
    bindings: fam.bindings.map(b => mapFamilyBinding(b, f)),
    ...(fam.omit ? { omit: f(fam.omit) } : {}),
    lifted: fam.lifted,
    ...(fam.lengths ? { lengths: mapPairedLengths(fam.lengths, f) } : {}),
  };
}

export function familyNodes<A>(fam: Family<A> | undefined): Node<A>[] {
  if (!fam) return [];
  return [...fam.bindings.flatMap(familyBindingNodes), ...(fam.omit ? [fam.omit] : [])];
}

/**
 * A fitted call of a display statement (D40 C11, ticket 1982):
 * `normalize(v)`, `normalize(v, lo, hi)`, `centered(v, c)`. `elaborate`
 * lowered the call to arithmetic over `argument` and the fit symbols in
 * `symbols` (only the fitted ends have one); this record says what the
 * viewer measures. `index` is the fit's place in its drawing's list,
 * shared by every call with the same kind, argument (by hash) and ends.
 * `argument` and the written ends are roots of the statement.
 */
export interface FitCall<A> {
  index: number;
  kind: 'normalize' | 'centered';
  /** `v`; the same node sits inside the lowered arithmetic. */
  argument: Node<A>;
  lo?: Node<A> | 'auto';
  hi?: Node<A> | 'auto';
  /** `centered`'s center; absent means 0. */
  center?: Node<A>;
  symbols: { lo?: SymbolId; hi?: SymbolId; m?: SymbolId };
  /**
   * D65 F6: the index of the fit that measures this call's `'auto'` ends,
   * and whose symbols they are. Absent on a fit that is itself measured.
   */
  of?: number;
  /** A `normalize` or `centered` scales by this range, rather than only `@min` or `@max` reading it. */
  scales?: true;
  /** `v` as written, for messages and a legend's caption. */
  text: string;
  /** The call as written. */
  call: string;
  /** The call's source range. */
  range?: SourceRange;
}

/** Whether a fitted call has an end the viewer fits (`'auto'`, or any `centered`). */
export function isFitted(fit: FitCall<unknown>): boolean {
  return fit.kind === 'centered' || fit.lo === 'auto' || fit.hi === 'auto';
}

/**
 * Whether a color is worked out with its drawing's samples: a part of it
 * varies from one to the next, or it reads a range measured over them
 * (D65), as `if(@max(@value) > 3, 'red', 'blue')` does, one color that is
 * known only once the drawing has been sampled.
 */
export function variesOver<A extends { rate: { kind: string } }>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'color' }>
): boolean {
  return (
    colorLeaves(stmt.tree).some(l => l.ann.rate.kind === 'sample') ||
    (stmt.fits ?? []).some(f => isFitted(f) && f.argument.ann.rate.kind === 'sample')
  );
}

/** A fitted call's nodes: its argument and the ends and center written as numbers. */
export function fitNodes<A>(fit: FitCall<A>): Node<A>[] {
  const out = [fit.argument];
  for (const end of [fit.lo, fit.hi, fit.center]) {
    if (end !== undefined && end !== 'auto') out.push(end);
  }
  return out;
}

/** A fitted call with every node mapped by `f`. */
export function mapFit<A, B>(fit: FitCall<A>, f: (n: Node<A>) => Node<B>): FitCall<B> {
  const end = (e: Node<A> | 'auto' | undefined) =>
    e === undefined ? undefined : e === 'auto' ? e : f(e);
  const lo = end(fit.lo);
  const hi = end(fit.hi);
  return {
    ...fit,
    argument: f(fit.argument),
    ...(lo !== undefined ? { lo } : {}),
    ...(hi !== undefined ? { hi } : {}),
    ...(fit.center ? { center: f(fit.center) } : {}),
  } as FitCall<B>;
}

/** `{ fits }` mapped by `f`, or nothing when there are none. */
export function mapFits<A, B>(
  fits: readonly FitCall<A>[] | undefined,
  f: (n: Node<A>) => Node<B>
): { fits?: readonly FitCall<B>[] } {
  return fits && fits.length > 0 ? { fits: fits.map(x => mapFit(x, f)) } : {};
}

/** A cell's elaborated statement. */
export type ElaboratedStatement<A> =
  | { form: 'definition'; symbol: SymbolId; body: Node<A> }
  | { form: 'relation'; left: Node<A>; right: Node<A>; family?: Family<A> }
  /** `fits`: a display expression's fitted calls (D40 C11, ticket 1982). */
  | { form: 'expression'; body: Node<A>; family?: Family<A>; fits?: readonly FitCall<A>[] }
  | { form: 'function-definition'; symbol: SymbolId } // body lives only at call sites
  /**
   * A tuple that is not drawn (D52 §3, ticket 1341): a named tuple, whose
   * body is inlined where it is read, or a cell whose value is a tuple
   * other than a point. It has no nodes.
   */
  /**
   * A tuple value (ticket 1341): `p := (1, 2)` names it (`symbol`),
   * `(u, v) := p` names its components (`names`). Inlined where read.
   */
  | { form: 'tuple'; symbol?: SymbolId; names?: readonly SymbolId[]; type: string }
  /**
   * A list or set with no drawing (ticket 1342, D54 §1): `L := [1, 4, 9]`
   * names one (`symbol`), and `describe` reads `text` ("a list of 3
   * numbers: 1, 4, 9"). Inlined where it is read.
   */
  | { form: 'collection'; symbol?: SymbolId; text: string }
  /**
   * A display property whose value is a list of numbers (D58 P9, ticket
   * 2272): `"[1, a]"`, or a name bound to a list. Each member is a root,
   * planned as a number property is: a constant or a uniform slot.
   */
  | {
      form: 'numbers';
      elements: readonly Node<A>[];
      /** The expression as written. */
      range?: SourceRange;
    }
  /**
   * A display property whose value is a color (D40 C1, ticket 1311): a
   * tree of color functions over real leaves. Its roots are its leaves,
   * in `colorLeaves` order; the drawable phase checks it against what
   * the property takes, and `stage` plans each leaf.
   */
  | {
      form: 'color';
      tree: ColorTree<Node<A>>;
      /** The expression as written, for diagnostics about the whole color. */
      range?: SourceRange;
      /** Its fitted calls (D40 C11, ticket 1982), each once. */
      fits?: readonly FitCall<A>[];
    }
  /**
   * A shader cell (D31): one `ref` per distinct `u.<name>`, in order of
   * first use, beside the names as written. Its WGSL is `source`.
   */
  | {
      form: 'shader';
      source: string;
      names: readonly string[];
      refs: readonly Node<A>[];
    }
  /**
   * A point, or a finite or continuous collection of points (D52 §3,
   * D53): the shape the stages consume for a cell that draws one (D54
   * §1). Every node in it is ℝ or ℂ.
   */
  | {
      form: 'points';
      /** As written: `(a, b)`, `{ p1, p2, … }` or `{ p : bindings }`. */
      shape: 'tuple' | 'finite-set' | 'set-builder';
      /** A list `[…]`, not a set (D53): `describe` says "a list of …". */
      ordered?: true;
      /** One element for a tuple or a set-builder; the listed ones for a finite set. */
      elements: readonly PointElement<A>[];
      /** A set-builder's parameters, in the order written; empty otherwise. */
      bindings: readonly SetBinding<A>[];
      /**
       * `flow(F, p, t)` as the cell's whole value (`shape` `'tuple'`) or as
       * the set's element (D52 §8, ticket 1070); `elements` is then empty.
       */
      flow?: FlowForm<A>;
      /**
       * Where a member is left out (ticket 1344): the comprehension's
       * conditions (D53 §3), negated, over its parameters. Drawn like a
       * per-sample `display.omit` (D36), which it is merged into when the
       * cell has one.
       */
      omit?: Node<A>;
      /**
       * A lifted value (D53 §7, ticket 1345), for `describe`: whether it is
       * a list, and what each member is one of, `one per member of a and b`.
       */
      lifted?: { ordered: boolean; per: string };
      /** Paired lists whose lengths follow sliders (ticket 1382). */
      lengths?: PairedLengths<A>;
    }
  /**
   * A drawing, a finite collection of drawings or a comprehension of
   * them (D52 §7, D54 §1): the shape the stages consume, like `points`.
   * Every node in it is ℝ or ℂ.
   */
  | {
      form: 'drawing';
      /** As written: `circle(…)`, `{ d1, d2, … }` or `{ d : bindings }`. */
      shape: 'call' | 'finite-set' | 'set-builder';
      /** A list `[…]`, not a set (D53): `describe` says "a list of …". */
      ordered?: true;
      /** One call, or the listed ones (all the same kind). */
      elements: readonly DrawingCall<A>[];
      /** A set-builder's parameters (all stepped); empty otherwise. */
      bindings: readonly SetBinding<A>[];
      /** Where a member is left out, as on `points` (ticket 1344). */
      omit?: Node<A>;
      /**
       * A lifted value (D53 §7, ticket 1345), for `describe`: whether it is
       * a list, and what each member is one of, `one per member of a and b`.
       */
      lifted?: { ordered: boolean; per: string };
      /** Paired lists whose lengths follow sliders (ticket 1382). */
      lengths?: PairedLengths<A>;
    };

/**
 * `flow(F, p, t)` (D52 §8, ticket 1070): the point the flow of the field
 * carries the start to in time `time`.
 */
export interface FlowForm<A> {
  /** The field, `F` at the state, in the `state` symbols: one component per state component. */
  field: PointElement<A>;
  /** The state's `bound` symbols (`flow` set), one per component. */
  state: readonly SymbolId[];
  /** The start, as long as the state. */
  start: PointElement<A>;
  /** The time: a `ref` to one of the set's parameters, or a constant or uniform value. */
  time: Node<A>;
  /**
   * What is drawn of the state (ticket 1347), when it is not the state
   * itself: a point in `state` and the set's parameters, such as
   * `(t, th)` or `(q1, q2)` of a four-component state.
   */
  project?: readonly Node<A>[];
  /** The field was one complex expression `f(z)`, now `(re(f), im(f))` (ticket 1076). */
  complex?: true;
  /** The call's source range. */
  range?: SourceRange;
  /**
   * The field and the start as written, for reasons: `(y, -sin(x))`,
   * `(a, b)`; and the state's name when it is one complex number, `z`.
   */
  text: { field: string; start: string; state?: string };
}

/** Every node of a `flow` form: the field, the start, then the time. */
export function flowNodes<A>(flow: FlowForm<A>): Node<A>[] {
  return [...flow.field, ...flow.start, flow.time, ...(flow.project ?? [])];
}

function mapFlow<A, B>(flow: FlowForm<A>, f: (node: Node<A>) => Node<B>): FlowForm<B> {
  return {
    field: flow.field.map(f),
    state: flow.state,
    start: flow.start.map(f),
    time: f(flow.time),
    ...(flow.complex ? { complex: flow.complex } : {}),
    ...(flow.project ? { project: flow.project.map(f) } : {}),
    ...(flow.range ? { range: flow.range } : {}),
    text: flow.text,
  };
}

/**
 * Per placeholder: null for a number, or the texts its number is an index
 * into, or how `format` writes the number. A text that is null is the number of the placeholder after it
 * (ticket 1930), which is then shown only where it is chosen. `'live'`
 * (ticket 2391): an index into the program's table of texts, which an
 * editable string's text is added to (`Plan.texts`); the evaluator puts
 * the table in its place (`withTexts`), and before it runs it has no text.
 */
export type HoleTexts = readonly (readonly (string | null)[] | 'live' | HoleFormat | null)[];

/** A number written by `format(v, spec)` (ticket 2862): d3-format's specifier. */
export interface HoleFormat {
  readonly format: string;
}

export const isHoleFormat = (of: HoleTexts[number] | undefined): of is HoleFormat =>
  typeof of === 'object' && of !== null && 'format' in of;

/** `texts` with the table `live` where it reads the program's. */
export function withTexts(texts: HoleTexts, live: readonly string[]): HoleTexts {
  return texts.includes('live') ? texts.map(of => (of === 'live' ? live : of)) : texts;
}

/**
 * A string's text: `parts` around its placeholders, `number(h)` the text
 * of a number, by `format` where it has one, and `index(h)` the number itself. Where that is the index of
 * none of the texts, `none`. Undefined where one it shows has no text.
 */
export function templateText(
  parts: readonly string[],
  texts: HoleTexts | null | undefined,
  index: (h: number) => number,
  number: (h: number, format?: string) => string | undefined,
  none?: string
): string | undefined {
  let text = parts[0] ?? '';
  for (let h = 0; h + 1 < parts.length; h++) {
    const of = texts?.[h];
    let shown: string | null | undefined;
    if (!of) shown = number(h);
    else if (isHoleFormat(of)) shown = number(h, of.format);
    else if (of === 'live') return undefined;
    else {
      shown = of[index(h)];
      if (shown === undefined) shown = none;
      // The placeholder after it is this one's.
      if (of.includes(null)) {
        h++;
        const next = texts?.[h];
        if (shown === null) shown = number(h, isHoleFormat(next) ? next.format : undefined);
      }
    }
    if (shown === undefined || shown === null) return undefined;
    text += shown + (parts[h + 1] ?? '');
  }
  return text;
}

/** One argument of a drawing (D34 §2), by the slot it fills. */
export type DrawingArg<A> =
  /**
   * A `text` or `tex` content argument: a string literal (D34 §4). With
   * `${…}` placeholders (ticket 0469), `parts` are the literal text
   * around them (`parts.length === holes.length + 1`), `holes` their
   * expressions, and `value` the text as written with each placeholder.
   * `texts`: for each placeholder, null for a number, or the texts its
   * number is an index into (a string chosen when it runs, ticket 2539).
   */
  | {
      slot: 'string';
      value: string;
      parts?: readonly string[];
      holes?: readonly Node<A>[];
      texts?: HoleTexts;
    }
  /** A tuple `[x, y]`, or `[w]` read as `(re(w), im(w))` (D52 §3). */
  | { slot: 'position'; element: PointElement<A> }
  | { slot: 'real'; node: Node<A> }
  /**
   * `polygon(S)`, `line(…)`: a finite set of positions (`elements` as listed), or a
   * set-builder (one element, every binding stepped) whose points are the
   * vertices in D53 §4's order. A `NaN` vertex between two lists of a
   * `line` is where one line ends and the next begins.
   */
  | {
      slot: 'points';
      shape: 'finite-set' | 'set-builder';
      elements: readonly PointElement<A>[];
      bindings: readonly SetBinding<A>[];
      /** The last elements may be past the end of a shorter list: `NaN`, left out. */
      padded?: true;
    };

/** One call of a drawing constructor (D34 §1). */
export interface DrawingCall<A> {
  /**
   * A constructor's, or `point`, `curve` or `region` for one of those in
   * a collection with a drawing in it (D68 L6, ticket 2785): a point has
   * a `position`, the others `points` over their intervals.
   */
  kind: DrawnKind;
  args: readonly DrawingArg<A>[];
  /** How many members of the collection it draws, when more than one: its curves are one sweep. */
  members?: number;
  /** The call's source range. */
  range?: SourceRange;
}

/** Rebuild a `points` statement with every node mapped by `f`. */
export function mapPoints<A, B>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'points' }>,
  f: (node: Node<A>) => Node<B>
): Extract<ElaboratedStatement<B>, { form: 'points' }> {
  return {
    form: 'points',
    shape: stmt.shape,
    elements: stmt.elements.map(e => e.map(f)),
    bindings: stmt.bindings.map(b => mapBinding(b, f)),
    ...(stmt.flow ? { flow: mapFlow(stmt.flow, f) } : {}),
    ...(stmt.omit ? { omit: f(stmt.omit) } : {}),
    ...(stmt.lifted ? { lifted: stmt.lifted } : {}),
    ...(stmt.lengths ? { lengths: mapPairedLengths(stmt.lengths, f) } : {}),
    ...(stmt.ordered ? { ordered: true as const } : {}),
  };
}

function mapBinding<A, B>(b: SetBinding<A>, f: (node: Node<A>) => Node<B>): SetBinding<B> {
  return {
    symbol: b.symbol,
    start: f(b.start),
    end: f(b.end),
    ...(b.step ? { step: f(b.step) } : {}),
    ...(b.continuous ? { continuous: true as const } : {}),
    ...(b.openStart ? { openStart: true as const } : {}),
    ...(b.openEnd ? { openEnd: true as const } : {}),
    ...(b.values ? { values: b.values.map(f) } : {}),
    ...(b.paired ? { paired: true as const } : {}),
    ...(b.written !== undefined ? { written: b.written } : {}),
    ...(b.over !== undefined ? { over: b.over } : {}),
    ...(b.tuple !== undefined ? { tuple: b.tuple } : {}),
    ...(b.shape !== undefined ? { shape: b.shape } : {}),
  };
}

function mapDrawingArg<A, B>(arg: DrawingArg<A>, f: (node: Node<A>) => Node<B>): DrawingArg<B> {
  switch (arg.slot) {
    case 'string':
      return arg.holes
        ? {
            slot: 'string',
            value: arg.value,
            parts: arg.parts,
            holes: arg.holes.map(f),
            ...(arg.texts ? { texts: arg.texts } : {}),
          }
        : { slot: 'string', value: arg.value };
    case 'position':
      return { slot: 'position', element: arg.element.map(f) };
    case 'real':
      return { slot: 'real', node: f(arg.node) };
    case 'points':
      return {
        slot: 'points',
        shape: arg.shape,
        elements: arg.elements.map(e => e.map(f)),
        bindings: arg.bindings.map(b => mapBinding(b, f)),
        ...(arg.padded ? { padded: true as const } : {}),
      };
  }
}

/** Rebuild a `color` statement with every leaf mapped by `f` (ticket 1311). */
export function mapColorStatement<A, B>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'color' }>,
  f: (n: Node<A>) => Node<B>
): Extract<ElaboratedStatement<B>, { form: 'color' }> {
  return {
    form: 'color',
    tree: mapColorTree(stmt.tree, n => f(n)),
    ...(stmt.range ? { range: stmt.range } : {}),
    ...mapFits(stmt.fits, f),
  };
}

/** Rebuild a `drawing` statement with every node mapped by `f`. */
export function mapDrawing<A, B>(
  stmt: Extract<ElaboratedStatement<A>, { form: 'drawing' }>,
  f: (node: Node<A>) => Node<B>
): Extract<ElaboratedStatement<B>, { form: 'drawing' }> {
  return {
    form: 'drawing',
    shape: stmt.shape,
    elements: stmt.elements.map(call => ({
      kind: call.kind,
      args: call.args.map(a => mapDrawingArg(a, f)),
      ...(call.members !== undefined ? { members: call.members } : {}),
      ...(call.range ? { range: call.range } : {}),
    })),
    bindings: stmt.bindings.map(b => mapBinding(b, f)),
    ...(stmt.omit ? { omit: f(stmt.omit) } : {}),
    ...(stmt.lifted ? { lifted: stmt.lifted } : {}),
    ...(stmt.lengths ? { lengths: mapPairedLengths(stmt.lengths, f) } : {}),
    ...(stmt.ordered ? { ordered: true as const } : {}),
  };
}

/** A binding's nodes: start, end and step when it has one. */
export function bindingNodes<A>(b: SetBinding<A>): Node<A>[] {
  return [b.start, b.end, ...(b.step ? [b.step] : []), ...(b.values ?? [])];
}

/** Every node of one drawing argument. */
export function drawingArgNodes<A>(arg: DrawingArg<A>): Node<A>[] {
  switch (arg.slot) {
    case 'string':
      return [...(arg.holes ?? [])];
    case 'position':
      return [...arg.element];
    case 'real':
      return [arg.node];
    case 'points':
      return [...arg.elements.flat(), ...arg.bindings.flatMap(bindingNodes)];
  }
}

export interface Program<A> {
  symbols: SymbolTable;
  graph: DependencyGraph;
  order: readonly string[];
  /** Only cells that survived (not poisoned). */
  cells: ReadonlyMap<string, ElaboratedStatement<A>>;
  /** Definition symbol → its body. Includes the view's complex variable. */
  definitions: ReadonlyMap<SymbolId, Node<A>>;
  /** Look up any node by id. */
  node(id: NodeId): Node<A>;
  /**
   * The coordinates of each point written as a function's argument
   * (ticket 0612), node id → its text: `elaborate` reads `(x, y)` as
   * `x + y i`, and the type phase checks that each coordinate is real
   * (D52 §3). `view(u, v)`'s fractions are checked the same way, with
   * their own messages (ticket 1301). Set by `elaborate` only; later
   * phases drop it.
   */
  coordinates?: ReadonlyMap<NodeId, Coordinate>;
  /**
   * By cell, the numbers of the branches a constant condition dropped
   * (D45 B5, ticket 1061), and the `pick`s that would have chosen between
   * them: not part of the program, but typed, so an error in a dropped
   * branch still shows. Set by `elaborate` only; later phases drop it.
   */
  checked?: ReadonlyMap<string, readonly Node<A>[]>;
  /**
   * The texts an editable string's number indexes (ticket 2391), with
   * those it is compared with and chosen beside. Absent without one.
   */
  texts?: readonly string[];
}

/** The definitions a node reads directly, in tree order; nodes never change, so kept. */
const refsOf = new WeakMap<object, readonly SymbolId[]>();

function refsUnder<A>(root: Node<A>): readonly SymbolId[] {
  const known = refsOf.get(root);
  if (known) return known;
  const list = refsUnderAll([root]);
  refsOf.set(root, list);
  return list;
}

/**
 * `refsUnder` for several roots, each name once, in the order of the
 * lists one after another. One walk: a node two roots share is visited
 * once (ticket 2734), where a list a root visited what the roots have in
 * common once for each, and the slots of a stage have most of it in
 * common.
 */
function refsUnderAll<A>(
  roots: readonly Node<A>[],
  /** A node nothing is read under: neither it nor what is below it is looked at. */
  stop?: (node: Node<A>) => boolean
): SymbolId[] {
  const out = new Set<SymbolId>();
  const seen = new Set<NodeId>();
  for (const root of roots) {
    const stack = [root];
    for (let n = stack.pop(); n; n = stack.pop()) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      if (stop?.(n)) continue;
      if (n.op === 'ref') out.add(n.symbol);
      else stack.push(...[...children(n)].reverse());
    }
  }
  return [...out];
}

/** Fewer definitions than this below a node: a recursion through them is shallow. */
export const LONG_CHAIN = 64;

/**
 * The bodies of the definitions `roots` read, directly or not, each after
 * those it reads itself; empty when there are fewer than `LONG_CHAIN`.
 *
 * For a recursion that follows a `ref` into its definition and keeps what
 * it found per node: run over these first, and it never goes deeper than
 * one definition, however long the chain (ticket 2604). `definition` may
 * leave out one already answered, which ends the chain there. A short chain is
 * left to the recursion, which then visits in tree order as before.
 *
 * `stop` names the nodes the recursion does not go under (a value the
 * plan computes elsewhere): a definition read only under one is not in
 * the chain, as the recursion never reaches it (ticket 2745).
 */
export function longChain<A>(
  roots: Node<A> | readonly Node<A>[],
  definition: (symbol: SymbolId) => Node<A> | undefined,
  stop?: (node: Node<A>) => boolean
): readonly Node<A>[] {
  const under = (n: Node<A>) => (stop ? refsUnderAll([n], stop) : refsUnder(n));
  const first = Array.isArray(roots) ? refsUnderAll(roots, stop) : under(roots as Node<A>);
  if (first.length === 0) return [];
  const out: Node<A>[] = [];
  const seen = new Set<SymbolId>();
  const stack: { refs: readonly SymbolId[]; next: number; body?: Node<A> }[] = [
    { refs: first, next: 0 },
  ];
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (top.next < top.refs.length) {
      const symbol = top.refs[top.next++];
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      const body = definition(symbol);
      if (body) stack.push({ refs: under(body), next: 0, body });
    } else {
      stack.pop();
      if (top.body) out.push(top.body);
    }
  }
  return out.length < LONG_CHAIN ? [] : out;
}

/**
 * Visit the nodes under `root` once each, in tree order, without
 * recursion: `enter` returns the nodes to go on to, or nothing to stop
 * there. A walk that returns a `ref`'s body goes through definitions.
 */
export function walkNodes<A>(
  roots: Node<A> | readonly Node<A>[],
  enter: (node: Node<A>) => readonly Node<A>[] | undefined,
  seen = new Set<NodeId>()
): void {
  const stack = Array.isArray(roots) ? [...roots].reverse() : [roots as Node<A>];
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    const next = enter(n);
    if (next) for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
  }
}

/**
 * Whether `root` reads `symbol`, not through definitions. Each node is
 * visited once (ticket 2733): an operand written many times is one node,
 * and following every path to it takes seconds in a program of a few
 * thousand nodes.
 */
export function readsSymbol<A>(root: Node<A>, symbol: SymbolId): boolean {
  let found = false;
  walkNodes(root, n => {
    if (found) return undefined;
    if (n.op !== 'ref') return children(n);
    if (n.symbol === symbol) found = true;
    return undefined;
  });
  return found;
}

/** Levels of operations from `root` down to its deepest leaf, a `ref` being one; without recursion. */
export function depthOf(root: Node<unknown>, known: Map<NodeId, number>): number {
  const stack = [root];
  while (stack.length > 0) {
    const n = stack[stack.length - 1];
    if (known.has(n.id)) {
      stack.pop();
      continue;
    }
    let deepest = 0;
    let ready = true;
    for (const c of children(n)) {
      const d = known.get(c.id);
      if (d === undefined) {
        stack.push(c);
        ready = false;
      } else if (d > deepest) deepest = d;
    }
    if (!ready) continue;
    known.set(n.id, deepest + 1);
    stack.pop();
  }
  return known.get(root.id)!;
}

/** The body a ref to a definition that is not a slider stands for. */
export function definitionBody<A>(
  node: Node<A>,
  program: Pick<Program<A>, 'symbols' | 'definitions'>
): Node<A> | undefined {
  if (node.op !== 'ref') return undefined;
  const s = program.symbols.get(node.symbol);
  if (s.kind !== 'definition' || s.slider) return undefined;
  return program.definitions.get(node.symbol);
}

/** A node's children, in slot order. */
export function children<A>(node: Node<A>): readonly Node<A>[] {
  switch (node.op) {
    case 'literal':
    case 'ref':
      return [];
    case 'call':
      return node.args;
    case 'not':
      return [node.arg];
    case 'compare':
      return [node.left, node.right];
    case 'reduce':
      return [...node.bounds, node.body];
    case 'flow':
      return [...node.field, ...node.start, node.time];
    case 'iterate':
      return [...node.step, ...node.start, node.count, ...(node.done ? [node.done] : [])];
    case 'list':
      return node.members;
    default:
      return node.terms;
  }
}

/** A `list` node (ticket 2736). */
export type ListNode<A> = Extract<Node<A>, { op: 'list' }>;

/** The list a `pick` reads its members from, when they are one node (ticket 2736). */
export function pickList<A>(node: { terms: readonly Node<A>[] }): ListNode<A> | undefined {
  const last = node.terms[1];
  return node.terms.length === 2 && last.op === 'list' ? last : undefined;
}

/** A `pick`'s members, in order: those of its list, or its terms after the index. */
export function pickMembers<A>(node: { terms: readonly Node<A>[] }): readonly Node<A>[] {
  return pickList(node)?.members ?? node.terms.slice(1);
}

/** How many members a `pick` has. */
export function pickCount<A>(node: { terms: readonly Node<A>[] }): number {
  return pickList(node)?.members.length ?? node.terms.length - 1;
}

/** The list a call takes as its last argument, when it takes one (ticket 2736). */
export function callList<A>(args: readonly Node<A>[]): ListNode<A> | undefined {
  const last = args[args.length - 1];
  return last?.op === 'list' ? last : undefined;
}

/** A call's arguments, in order: those before its list, then the list's members. */
export function callArguments<A>(args: readonly Node<A>[]): readonly Node<A>[] {
  const list = callList(args);
  return list ? [...args.slice(0, -1), ...list.members] : args;
}

/**
 * A list node met where it has no meaning (ticket 2736): as a number, or
 * under a node that is neither a `pick` nor a call. An internal error,
 * never a number computed from it.
 */
export function listMisplaced(node: { id: NodeId }, where: string): never {
  throw new Error(
    `internal error: list node ${node.id} ${where}; a list is only the last operand of a pick or of a call`
  );
}

/**
 * Throws (`listMisplaced`) unless every list of the program is where one
 * may be. Run on what `elaborate` and the CAS pass build (`inferTypes`)
 * and on what is staged (`stage`).
 */
export function checkProgramLists<A>(program: {
  definitions: ReadonlyMap<SymbolId, Node<A>>;
  cells: ReadonlyMap<string, ElaboratedStatement<A>>;
  checked?: ReadonlyMap<string, readonly Node<A>[]>;
}): void {
  const seen = new Set<NodeId>();
  checkLists([...program.definitions.values()], seen);
  for (const stmt of program.cells.values()) checkLists(statementRoots(stmt), seen);
  for (const nodes of program.checked?.values() ?? []) checkLists(nodes, seen);
}

/**
 * Throws (`listMisplaced`) unless every list under `roots` is the second
 * of a `pick`'s two terms or a call's last argument (ticket 2736).
 */
export function checkLists<A>(roots: readonly Node<A>[], seen = new Set<NodeId>()): void {
  for (const root of roots) if (root.op === 'list') listMisplaced(root, 'is a whole value');
  walkNodes(
    roots,
    n => {
      const kids = children(n);
      for (let k = 0; k < kids.length; k++) {
        if (kids[k].op !== 'list') continue;
        const last = k === kids.length - 1;
        const allowed =
          (n.op === 'pick' && last && kids.length === 2) || (n.op === 'call' && last && k > 0);
        if (!allowed) listMisplaced(kids[k], `is operand ${k} of a \`${n.op}\``);
      }
      return kids;
    },
    seen
  );
}

/**
 * The structural hash of a node with the given payload and children:
 * op, symbol id, literal value or comparison operator, then the
 * children's hashes in order. Ids, origins and annotations are not part
 * of it.
 */
export function structuralHash(op: Op, payload: string, childHashes: readonly Hash[]): Hash {
  return fnv1a(`${op}(${payload})[${childHashes.join(',')}]`);
}

export function scalarKey(value: Scalar): string {
  if (typeof value === 'object') return `c:${value.re},${value.im}`;
  return `${typeof value === 'boolean' ? 'b' : 'r'}:${value}`;
}

/** The payload part of a node's hash. */
export function payloadOf(node: Node<unknown>): string {
  switch (node.op) {
    case 'literal':
      return scalarKey(node.value);
    case 'ref':
      return node.symbol;
    case 'call':
      return node.fn;
    case 'compare':
      return node.cmp;
    case 'reduce':
      return `${node.reducer}:${node.symbol}:${node.domain}`;
    case 'flow':
      return `${node.index}:${node.state.join(',')}${node.complex ? ':complex' : ''}`;
    case 'iterate':
      return `${node.index}:${node.state.join(',')}:${node.counter ?? ''}:${node.done ? 'done' : ''}`;
    default:
      return '';
  }
}

/** `node` with new children and annotation, its id, origin and hash kept. */
export function rebuild<A, B>(node: Node<A>, kids: readonly Node<B>[], ann: B): Node<B> {
  const base = { id: node.id, origin: node.origin, hash: node.hash, ann };
  switch (node.op) {
    case 'literal':
      return {
        ...base,
        op: 'literal',
        value: node.value,
        ...(node.folded ? { folded: node.folded } : {}),
      };
    case 'ref':
      return { ...base, op: 'ref', symbol: node.symbol };
    case 'call':
      return { ...base, op: 'call', fn: node.fn, args: kids };
    case 'not':
      return { ...base, op: 'not', arg: kids[0] };
    case 'compare':
      return { ...base, op: 'compare', cmp: node.cmp, left: kids[0], right: kids[1] };
    case 'reduce':
      return {
        ...base,
        op: 'reduce',
        reducer: node.reducer,
        symbol: node.symbol,
        domain: node.domain,
        bounds: kids.slice(0, -1),
        body: kids[kids.length - 1],
      };
    case 'flow': {
      const n = node.field.length;
      return {
        ...base,
        op: 'flow',
        index: node.index,
        state: node.state,
        field: kids.slice(0, n),
        start: kids.slice(n, kids.length - 1),
        time: kids[kids.length - 1],
        ...(node.complex ? { complex: true as const } : {}),
      };
    }
    case 'iterate':
      return {
        ...base,
        op: 'iterate',
        index: node.index,
        state: node.state,
        ...(node.counter !== undefined ? { counter: node.counter } : {}),
        ...iterateParts(node, kids),
      };
    case 'list':
      return { ...base, op: 'list', members: kids };
    default:
      return { ...base, op: node.op, terms: kids } as Node<B>;
  }
}

/**
 * Index every node reachable from a program's definitions and cells by id.
 * A node may appear in more than one place (an argument substituted for a
 * parameter used twice); it is one node.
 */
export function indexNodes<A>(
  definitions: ReadonlyMap<SymbolId, Node<A>>,
  cells: ReadonlyMap<string, ElaboratedStatement<A>>
): (id: NodeId) => Node<A> {
  const byId = new Map<NodeId, Node<A>>();
  const visit = (n: Node<A>) => {
    if (byId.has(n.id)) return;
    byId.set(n.id, n);
    for (const c of children(n)) visit(c);
  };
  for (const body of definitions.values()) visit(body);
  for (const stmt of cells.values()) for (const n of statementRoots(stmt)) visit(n);
  return id => {
    const n = byId.get(id);
    if (!n) throw new Error(`unknown node ${id}`);
    return n;
  };
}

export function statementRoots<A>(stmt: ElaboratedStatement<A>): readonly Node<A>[] {
  switch (stmt.form) {
    case 'definition':
      return [stmt.body];
    case 'expression':
      return [
        stmt.body,
        ...familyNodes(stmt.family),
        ...(stmt.fits ?? []).flatMap(f => fitNodes(f)),
      ];
    case 'relation':
      return [stmt.left, stmt.right, ...familyNodes(stmt.family)];
    case 'function-definition':
    case 'tuple':
    case 'collection':
      return [];
    case 'shader':
      return stmt.refs;
    case 'color':
      return [...colorLeaves(stmt.tree), ...(stmt.fits ?? []).flatMap(f => fitNodes(f))];
    case 'numbers':
      return stmt.elements;
    case 'points':
      return [
        ...stmt.elements.flat(),
        ...stmt.bindings.flatMap(bindingNodes),
        ...(stmt.flow ? flowNodes(stmt.flow) : []),
        ...(stmt.omit ? [stmt.omit] : []),
      ];
    case 'drawing':
      return [
        ...stmt.elements.flatMap(call => call.args.flatMap(drawingArgNodes)),
        ...stmt.bindings.flatMap(bindingNodes),
        ...(stmt.omit ? [stmt.omit] : []),
      ];
  }
}

/**
 * Bottom-up annotation (compiler.md §3): returns a new program whose every
 * node carries `ann: A & B`. `annotate` sees the node, its already
 * annotated children, and `definition(symbol)`, the annotated body of a
 * definition. Definitions are annotated in `program.definitions` order,
 * which `elaborate` makes dependency order, so a `ref`'s definition is
 * always annotated before the `ref`. A node shared by two parents is
 * annotated once.
 */
export function mapAnnotate<A, B>(
  program: Program<A>,
  annotate: (
    node: Node<A>,
    children: readonly Node<A & B>[],
    definition: (symbol: SymbolId) => Node<A & B> | undefined
  ) => B,
  rehash?: (node: Node<A & B>, before: Node<A>) => Hash
): Program<A & B> {
  const done = new Map<NodeId, Node<A & B>>();
  const definitions = new Map<SymbolId, Node<A & B>>();
  const definition = (symbol: SymbolId) => definitions.get(symbol);
  const visit = (node: Node<A>): Node<A & B> => {
    const cached = done.get(node.id);
    if (cached) return cached;
    const kids = children(node).map(visit);
    const ann = { ...node.ann, ...annotate(node, kids, definition) } as A & B;
    const built = rebuild<A, A & B>(node, kids, ann);
    const out = rehash ? { ...built, hash: rehash(built, node) } : built;
    done.set(node.id, out);
    return out;
  };
  for (const [symbol, body] of program.definitions) definitions.set(symbol, visit(body));
  const cells = new Map<string, ElaboratedStatement<A & B>>();
  for (const [id, stmt] of program.cells) {
    switch (stmt.form) {
      case 'definition':
        cells.set(id, {
          form: 'definition',
          symbol: stmt.symbol,
          body: definitions.get(stmt.symbol) ?? visit(stmt.body),
        });
        break;
      case 'expression':
        cells.set(id, {
          form: 'expression',
          body: visit(stmt.body),
          ...(stmt.family ? { family: mapFamily(stmt.family, visit) } : {}),
          ...mapFits(stmt.fits, visit),
        });
        break;
      case 'relation':
        cells.set(id, {
          form: 'relation',
          left: visit(stmt.left),
          right: visit(stmt.right),
          ...(stmt.family ? { family: mapFamily(stmt.family, visit) } : {}),
        });
        break;
      case 'function-definition':
      case 'tuple':
      case 'collection':
        cells.set(id, stmt);
        break;
      case 'shader':
        cells.set(id, { ...stmt, refs: stmt.refs.map(visit) });
        break;
      case 'color':
        cells.set(id, mapColorStatement(stmt, visit));
        break;
      case 'numbers':
        cells.set(id, { ...stmt, elements: stmt.elements.map(visit) });
        break;
      case 'points':
        cells.set(id, mapPoints(stmt, visit));
        break;
      case 'drawing':
        cells.set(id, mapDrawing(stmt, visit));
        break;
    }
  }
  return {
    symbols: program.symbols,
    graph: program.graph,
    ...(program.texts ? { texts: program.texts } : {}),
    order: program.order,
    cells,
    definitions,
    node: indexNodes(definitions, cells),
  };
}

/** A number the type phase requires to be real (ticket 0612, 1301). */
export interface Coordinate {
  /** The number as written. */
  text: string;
  /** The refusal when it is complex; a point coordinate's by default. */
  complex?: string;
  /** The refusal when it is a boolean; a point coordinate's by default. */
  boolean?: string;
}
