/**
 * What an expression elaborates to (docs/compiler.md): a number, a tuple, a
 * collection, a drawing, a string or a color, with what reads and names one.
 */

import { drawnWords } from '../drawings.js';
import type { SymbolId } from '../symbols.js';
import type { DrawingCall, HoleFormat, Node, PairedLengths, SetBinding } from '../ir.js';
import type { ColorTree } from '../color.js';

/**
 * How a tuple that holds a tuple nests (D52 §3, ticket 1912): `null` for
 * each component that is a number, its shape for each that is a tuple.
 */
export type TupleShape = readonly (TupleShape | null)[];

/**
 * What an expression elaborates to (ticket 1341, epic 1330's strategy):
 * a scalar node, or a tuple of scalar nodes (D52 §3). Every phase after
 * `elaborate` sees only the scalar nodes.
 */
export type Value =
  | { kind: 'scalar'; node: Node<object> }
  /**
   * `param`: a function's parameter bound to a tuple. Read where a number
   * is needed, a 2-tuple is the complex number `x + y i` (D52 §3).
   *
   * `numbers` is every number it holds, in the order written, however it
   * nests, and `shape` says how, absent when each component is a number:
   * `((1, 2), 3)` is the numbers 1, 2, 3. Arithmetic works on the
   * numbers; an index, a pattern and a message read `componentsOf`.
   */
  | { kind: 'tuple'; numbers: readonly Node<object>[]; shape?: TupleShape; param?: true }
  | Collection
  /** A drawing (D52 §7, ticket 1343): a constructor's call, its arguments in their slots. */
  | DrawingValue
  /**
   * A color (D40 C1, ticket 1311): a tree of color functions whose
   * leaves are scalar nodes. Building one has no side effect, so the
   * passes that elaborate one text twice are harmless.
   */
  /** `missing`: the "no value" of a color, given where `if` has no last value. */
  | { kind: 'color'; tree: ColorTree<Node<object>>; missing?: Node<object> }
  /**
   * A string (D52 §6, ticket 1343): literal `parts` around the `holes`
   * of its `${…}` placeholders, and the text as written. `oneOf` (ticket
   * 1930): it is the one of these strings at the index `at`, known only
   * when it runs; the holes say the same for a label.
   */
  | {
      kind: 'string';
      parts: readonly string[];
      holes: readonly Hole[];
      written: string;
      oneOf?: { at: Node<object>; strings: readonly StringValue[] };
    };

export type ScalarValue = Extract<Value, { kind: 'scalar' }>;

export type TupleValue = Extract<Value, { kind: 'tuple' }>;

export type StringValue = Extract<Value, { kind: 'string' }>;

export type ColorValue = Extract<Value, { kind: 'color' }>;

/**
 * What fills a place in a string: a number, shown as its text, or one of
 * the texts `of`, the one at the index `at`, known only when it runs
 * (ticket 2539): `names[k]` with a slider `k`. A `null` among them is the
 * number in the next hole, which is shown there or nowhere (`HoleTexts`).
 * Or an editable string's text (ticket 2391), `at` its index in the
 * program's table of texts, where no list says what it may be.
 */
export type Hole = Node<object> | TextHole | LiveHole | FormatHole;

export interface TextHole {
  at: Node<object>;
  of: readonly (string | null)[];
}

export interface LiveHole {
  at: Node<object>;
  of: 'live';
}

/** A number written by `format(v, spec)` (ticket 2862). */
export interface FormatHole extends HoleFormat {
  at: Node<object>;
}

/**
 * A drawing. `others`: one of several of different kinds, chosen when it
 * runs (tickets 1930, 2056). Every one is drawn, and each has no value
 * except where it is the one chosen.
 */
export interface DrawingValue {
  kind: 'drawing';
  call: DrawingCall<object>;
  others?: readonly DrawingCall<object>[];
}

interface CollectionBase {
  kind: 'collection';
  ordered: boolean;
  /**
   * Which collection this is, for lifting (D53 §7, ticket 1345): a named
   * one is its definition's symbol, so it is one factor however it is
   * reached. Absent for one written in place; its AST stands for it.
   */
  key?: unknown;
  /** What a member is, for messages: `number`, `2-tuple`, `list`. */
  member: string;
}

/**
 * A finite list or set (D53 §1, ticket 1342): a count and its members.
 * A set is a list with `ordered: false`; nothing is ever de-duplicated.
 */
export interface FiniteCollection extends CollectionBase {
  curve?: undefined;
  /** How many members, as a node (a literal when it is known). */
  count: Node<object>;
  /** The members, when the count is a constant. */
  items?: readonly Value[];
  /** The most members it can have, when `count` is known only when it runs and this is (ticket 2539). */
  most?: number;
  /** Member `i` (from 0) for an index known only when it runs (a range and what is built from one). */
  at?: (i: Node<object>) => Value;
  /**
   * Lifting's: what each collection read stands for at member `i`, for a
   * display over members written out (ticket 1380).
   */
  readsAt?: { keys: ReadonlySet<unknown>; at: (i: Node<object>) => ReadonlyMap<unknown, Value> };
  /** A range's parts, so a drawing over it lowers to a stepped parameter. */
  range?: { start: Node<object>; end: Node<object>; step: Node<object> };
  /**
   * A comprehension over one range, lowered for drawing to today's
   * set-builder form: the range's parameter and the element over it.
   */
  sweep?: {
    symbol: SymbolId;
    element: Value;
    range: { start: Node<object>; end: Node<object>; step: Node<object> };
    /** Where a member is left out: its conditions, negated (ticket 1344). */
    omit?: Node<object>;
    /** What `describe` says each is drawn for, where `symbol` is an index no one wrote. */
    per?: string;
  };
  /**
   * A comprehension whose conditions are known only when it runs (tickets
   * 1344, 1383): which members it has is known only then. `count` and
   * `at` are its members, kept ones only (`at(i)` finds the `i`-th kept
   * candidate). This is the same collection before its conditions: its
   * `total` candidates, candidate `j`, and whether candidate `j` is kept.
   * `sum`, `prod`, `min` and `max` loop over the candidates; a drawing
   * draws them with the ones left out omitted (`sweep`).
   */
  filtered?: {
    total: Node<object>;
    candidate: (j: Node<object>) => Value;
    keep: (j: Node<object>) => Node<object>;
    /** The drawing's `sweep`, or the error that says why there is none. */
    sweep: () => NonNullable<Collection['sweep']>;
  };
  /**
   * `join` of collections whose counts are known only when they run
   * (ticket 1343): its parts in order. A polygon takes its vertices from
   * each in turn.
   */
  pieces?: readonly FiniteCollection[];
  /** Made by lifting (ticket 1345): what each member is one of, for `describe`. */
  lifted?: string;
  /** Drawn member by member, where paired lists' lengths differ: nothing is drawn. */
  mismatch?: Node<object>;
  /** The paired lists behind `mismatch` or an `omit`, for the runtime diagnostic (ticket 1382). */
  lengths?: PairedLengths<object>;
  /**
   * A lifted value (ticket 1345), drawn over one stepped index per factor
   * (the lists share one): today's set-builder with stepped bindings.
   * `omit` is where lists whose lengths follow sliders differ.
   */
  grid?: {
    bindings: readonly SetBinding<object>[];
    element: Value;
    omit?: Node<object>;
    /** Each collection read → its member over `bindings`, for display (D53 §7). */
    members: ReadonlyMap<unknown, Value>;
  };
  /**
   * A comprehension's members as a formula (ticket 1346): one stepped
   * index per clause, and the element over them. Built when asked, for a
   * family of graphs or relations, which is drawn over the indices.
   */
  family?: () => FamilyParts;
  /** A comprehension over ranges alone: `family` draws it, and its members are listed when read. */
  stepped?: true;
  /** A comprehension's names that a display cannot read, as it is drawn member by member. */
  unread?: ReadonlySet<SymbolId>;
}

/**
 * A comprehension over an interval (D53 §4, ticket 1344): a curve, or with
 * order a path. Its members are not countable, so it has no count and no
 * member `i`: it is drawn from `bindings` and `element`, and `read` gives the
 * element at chosen parameters (`first` and `last` of a path).
 */
export interface ContinuousCollection extends CollectionBase {
  curve: {
    bindings: readonly SetBinding<object>[];
    element: Value;
    /** What each name stands for, where it is no parameter itself. */
    scope?: ReadonlyMap<SymbolId, Value>;
    omit?: Node<object>;
    read: (at: ReadonlyMap<SymbolId, Node<object>>) => Value;
  };
  count?: undefined;
  items?: undefined;
  at?: undefined;
  sweep?: undefined;
  grid?: undefined;
  family?: undefined;
  filtered?: undefined;
  stepped?: undefined;
  range?: undefined;
  pieces?: undefined;
  lifted?: undefined;
  most?: undefined;
  mismatch?: undefined;
  lengths?: undefined;
  readsAt?: undefined;
  unread?: undefined;
}

/** A list or a set: its members counted, or a curve's. */
export type Collection = FiniteCollection | ContinuousCollection;

/** A collection drawn over stepped bindings: lifting's `grid`, a comprehension's `family`. */
export interface FamilyParts {
  bindings: readonly SetBinding<object>[];
  element: Value;
  omit?: Node<object>;
  /** Lifting's: each collection read → its member, for display (D53 §7). */
  members?: ReadonlyMap<unknown, Value>;
  /** A comprehension's: what each name stands for, where it is no parameter itself (ticket 1402). */
  scope?: ReadonlyMap<SymbolId, Value>;
}

export const drawingCalls = (v: DrawingValue): readonly DrawingCall<object>[] =>
  v.others ? [v.call, ...v.others] : [v.call];

/** A tuple of `parts`, each a number or a tuple (D52 §3). */
export function tupleOf(parts: readonly (ScalarValue | TupleValue)[]): TupleValue {
  const numbers = parts.flatMap(p => (p.kind === 'scalar' ? [p.node] : p.numbers));
  if (parts.every(p => p.kind === 'scalar')) return { kind: 'tuple', numbers };
  return {
    kind: 'tuple',
    numbers,
    shape: parts.map(p => (p.kind === 'scalar' ? null : (p.shape ?? p.numbers.map(() => null)))),
  };
}

/** `numbers` in the shape of `v`. */
export const inShapeOf = (v: TupleValue, numbers: readonly Node<object>[]): TupleValue => ({
  kind: 'tuple',
  numbers,
  ...(v.shape ? { shape: v.shape } : {}),
});

export const componentCount = (v: TupleValue): number => v.shape?.length ?? v.numbers.length;

/** A tuple's components, each a number or a tuple: what `t[k]` and a pattern read. */
export function componentsOf(v: TupleValue): (ScalarValue | TupleValue)[] {
  if (!v.shape) return v.numbers.map(node => ({ kind: 'scalar', node }));
  const count = (s: TupleShape | null): number =>
    s === null ? 1 : s.reduce((n, part) => n + count(part), 0);
  let at = 0;
  return v.shape.map(s => {
    if (s === null) return { kind: 'scalar', node: v.numbers[at++] };
    const numbers = v.numbers.slice(at, (at += count(s)));
    return {
      kind: 'tuple',
      numbers,
      ...(s.some(part => part !== null) ? { shape: s } : {}),
      ...(v.param ? { param: true as const } : {}),
    };
  });
}

/** A shape as its tuple is written, `·` for each number: `((·, ·), ·)`. */
export const shapeText = (s: TupleShape): string =>
  `(${s.map(part => (part === null ? '·' : shapeText(part))).join(', ')}${s.length === 1 ? ',' : ''})`;

/** What a tuple is, for messages: `2-tuple`, or `((·, ·), ·) tuple` for one that nests. */
export const tupleType = (v: TupleValue): string =>
  v.shape ? `${shapeText(v.shape)} tuple` : `${v.numbers.length}-tuple`;

/** A tuple of two numbers: the one that is a point. `((1,), (2,))` is not. */
export const isPair = (v: Value): v is TupleValue =>
  v.kind === 'tuple' && !v.shape && v.numbers.length === 2;

/**
 * What one value is, for type messages: `number`, `boolean`, `2-tuple`,
 * `list`. `bool` says whether a scalar is true or false (ticket 2106).
 */
export function memberOf(v: Value, bool?: (n: Node<object>) => boolean): string {
  if (v.kind === 'scalar') return bool?.(v.node) ? 'boolean' : 'number';
  if (v.kind === 'tuple') return tupleType(v);
  if (v.kind === 'drawing' || v.kind === 'string') return v.kind;
  if (v.kind === 'color') return 'color';
  return v.ordered ? 'list' : 'set';
}

/** The component of `v` that the indexes `path` read, `v[k0][k1]…`. */
export const componentAt = (v: TupleValue, path: readonly number[]): ScalarValue | TupleValue =>
  path.reduce<ScalarValue | TupleValue>((c, k) => componentsOf(c as TupleValue)[k], v);

/**
 * `c` as the collection `key` stands for. Its getters are kept as they are:
 * a spread would list the members of one that lists them when read.
 */
export const keyed = <C extends Collection>(c: C, key: unknown): C =>
  c.key !== undefined
    ? c
    : (Object.defineProperties(
        {},
        {
          ...Object.getOwnPropertyDescriptors(c),
          key: { value: key, enumerable: true, configurable: true, writable: true },
        }
      ) as C);

export const plural = (member: string) => `${member}s`;

/** A curve or a path with its interval said once: "a path over an interval". */
export function describeCurve(c: Collection): string {
  const what = describeValue(c);
  return what.endsWith('over an interval') ? what : `${what} over an interval`;
}

export function describeValue(v: Value): string {
  if (v.kind === 'drawing') {
    const same = drawingCalls(v).every(c => c.kind === v.call.kind);
    return same ? drawnWords(v.call.kind).one : 'a drawing';
  }
  if (v.kind === 'string') return 'a string';
  if (v.kind === 'color') return 'a color';
  if (v.kind !== 'collection') return v.kind === 'scalar' ? 'a number' : `a ${tupleType(v)}`;
  const what = v.ordered ? 'list' : 'set';
  if (v.curve) {
    if (v.curve.bindings.filter(b => b.continuous).length > 1) return 'a region';
    if (v.member === '2-tuple') return v.ordered ? 'a path' : 'a curve';
    return `a ${what} of ${plural(v.member)} over an interval`;
  }
  const n = v.items?.length;
  if (n === 0) return `an empty ${what}`;
  const m = n === 1 ? v.member : plural(v.member);
  if (n === undefined) return `a ${what} of ${m}`;
  return n === 1 ? `a ${what} of one ${m}` : `a ${what} of ${n} ${m}`;
}

/** `describeValue` where points are wanted: `a set of 3 points`, not `of 3 2-tuples`. */
export const describePoints = (v: Value): string => describeValue(v).replace(/2-tuple/, 'point');

/** The most members a collection is listed with; past it, it is counted. */
export const LIST_MAX = 4096;

export const scalarValue = (node: Node<object>): Value => ({ kind: 'scalar', node });
