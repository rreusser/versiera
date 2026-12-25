/**
 * Symbols and the symbol table (docs/compiler.md §2.2).
 *
 * Every identifier occurrence in a program resolves to exactly one
 * `Symbol`. Symbol ids are stable and readable, because they appear in
 * the plan's JSON:
 *
 *   'lib:sin'  'const:pi'  'host:time'  'fit:c/0/lo'  'axis:x'  'axis:phase/p'  'def:m'  'fn:f'
 *   'param:f/0'  'local:c/s@7'  'bound:circle/t'  'drawing:circle'  'color:rgb'
 *   'unresolved:field/a@14'
 */

import type { Range } from '@versiera/mathlib';
import type { ReduceOperator } from '../parser/ast.js';

/** The functions of a collection's structure (D53 §5, ticket 1342). */
export const COLLECTION_FUNCTIONS = [
  'length',
  'first',
  'last',
  'join',
  'set',
  'sum',
  'prod',
  'argmin',
  'argmax',
] as const;
export type CollectionFunction = (typeof COLLECTION_FUNCTIONS)[number];
export const isCollectionFunction = (name: string): name is CollectionFunction =>
  (COLLECTION_FUNCTIONS as readonly string[]).includes(name);
import type { DrawingKind } from './drawings.js';
import type { ColorFunctionName, FitFunctionName } from '../registry/color-names.js';
import type { MeasureName } from './fit.js';

/**
 * A function the language handles in `elaborate` rather than the
 * registry, since it acts on structure, builds a drawing or builds a
 * color (D52 §7, D53 §5, D40 C1; tickets 1342, 1343, 1311).
 */
export type LanguageFunction =
  | CollectionFunction
  | DrawingKind
  | ColorFunctionName
  | FitFunctionName
  /** A measured value (D65): `@min(v)`, `@max(v)`. */
  | MeasureName
  | 'flow'
  /** Repeating a step (ticket 2160). */
  | 'iterate'
  | 'orbit'
  | 'fold'
  /** The derivative of a function (ticket 2196), and one applied (`APPLY_NAME`). */
  | 'diff'
  | 'grad'
  | 'diff$apply'
  /** The point a fraction across and up the window, `view(u, v)` (D50, ticket 1301). */
  | 'view'
  /** A number as text, `format(v, '.2f')` (ticket 2862). */
  | 'format'
  /** The conditional `if(c, a, b)` (D45 B1, ticket 1061). */
  | 'if';

import type { CellInput, HostName, SourceRange } from './input.js';
import type { EditableType } from './editable.js';

export type SymbolId = string & { readonly __symbol: unique symbol };

/** A library constant's value: ℝ, ℂ or boolean (D21). */
export type Scalar = number | { re: number; im: number } | boolean;

export type Symbol =
  | {
      kind: 'library-function';
      id: SymbolId;
      name: string;
      arities: readonly number[];
      /** Its complex arguments may be written as points `(x, y)` (ticket 0612). */
      points?: true;
    }
  | { kind: 'library-constant'; id: SymbolId; name: string; value: Scalar }
  /**
   * A function handled in `elaborate`; the registry never sees it. A
   * function of a collection's structure (D53 §5, ticket 1342): `length`,
   * `first`, `last`, `join`, `set`, and `sum`/`prod` of one collection;
   * or a drawing constructor, a function that returns a drawing (D52 §7,
   * ticket 1343): `text`, `circle`, `polygon`, `segment`, `tex`; or a
   * color function (D40 C1, ticket 1311): `color`, `rgb`, the maps, …
   */
  | { kind: 'language-function'; id: SymbolId; name: LanguageFunction }
  /**
   * A host value (ticket 0058). `colorScheme`'s carries its value, a
   * constant of the plan (ticket 2076, D62 T2), and so does each of the
   * theme's (D64 M2): a CSS color or a map's name, absent for a color
   * the plot has none of.
   */
  | { kind: 'host'; id: SymbolId; name: HostName; value?: string }
  /**
   * One fitted number of a fitted call (D40 C11, ticket 1982): the `lo`
   * or `hi` of `normalize(v)`, or the `m` of `centered(v)`, for fit
   * `index` of the drawing `cellId`. `elaborate` makes it when it lowers
   * the call to arithmetic; like a host value it is real, uniform, held
   * in a slot, and written by the viewer (`Evaluator.setFit`). Its id is
   * `fit:<cellId>/<index>/<end>` (`fitSymbolId`).
   *
   * `value`: a written end pinned to a slot (ticket 2060): the number,
   * the `lo` or `hi` of `normalize(v, -2, 2)` or the center `c` of
   * `centered(v, 0.5)`. The viewer never writes it; the slot holds it
   * so that editing the number builds no shader (D40 C6).
   */
  | {
      kind: 'fit';
      id: SymbolId;
      name: string;
      cellId: string;
      index: number;
      end: FitEnd;
      value?: number;
    }
  /**
   * A view axis (`axis:x`, `index` its place in `view.axes`), or a name
   * one cell maps to the screen with `display.axes` (D33 §2): then
   * `cellId` is that cell, the id is `axis:<cellId>/<name>` and `index`
   * is its screen direction in that cell. A cell-scoped axis is visible
   * only in its cell's text.
   */
  | {
      kind: 'axis';
      id: SymbolId;
      name: string;
      index: number;
      cellId?: string;
      /** `CompileOptions.inputs`: set where the axis is an input, not one of a plane. */
      input?: { range?: Range };
    }
  | {
      kind: 'definition';
      id: SymbolId;
      name: string;
      /** The defining cell, or 'view' for the synthesized complex variable (view.complex). */
      origin: { cellId: string } | 'view';
      slider?: CellInput['slider'];
      /**
       * D60 E1 (ticket 2375): the definition is live, and the caller may
       * rewrite it. `numbers` are the hidden sliders that hold its value,
       * in order (a checkbox's for a boolean). Absent for a real: a live
       * real is a `slider`. `Plan.editables` describes both. `owner` is
       * the cell the value belongs to when it is not the defining one: the
       * hidden tuple an editable destructure reads (ticket 2390).
       */
      editable?: { type: EditableType; numbers: readonly SymbolId[]; owner?: string };
      /**
       * Ticket 2391: the number is the index of an editable string's text
       * (`Plan.texts`), so its name reads as that text.
       */
      text?: true;
      /**
       * `value` in a display expression of the cell `origin` (D40 C5,
       * ticket 1313): the number that cell draws at the sample. Its id is
       * `value:<cellId>` (`drawnValueId`) and it is visible only in that
       * cell's display expressions. `elaborate` gives it the cell's value
       * as its body; the type phase reads it as the drawn number, real
       * unless the cell is a complex field; codegen reads it from the
       * drawing's own evaluation. `reduces`: the cell asks for a heatmap
       * or contour, which draws a complex value's part (D33 §1).
       */
      drawn?: { reduces: boolean };
    }
  | {
      kind: 'function-definition';
      id: SymbolId;
      name: string;
      cellId: string;
      params: readonly SymbolId[];
    }
  | { kind: 'parameter'; id: SymbolId; name: string; owner: SymbolId; index: number }
  /**
   * A binding of a comprehension (D53 §3): `t` in `{ … : 0 <= t <= 1 }`.
   * Visible only in that set's element; real and per-sample, like an axis.
   * `continuous` for an interval clause (D53 §3, §4).
   */
  | {
      kind: 'bound';
      id: SymbolId;
      name: string;
      cellId: string;
      continuous: boolean;
      range?: SourceRange;
      /**
       * Set for the index of a `sum` or `prod` (D53 §6, ticket 1010):
       * `k` in `sum(…, k in a..b)`, visible only in that call's body and
       * taking the whole numbers of its range. Absent for a set's parameter.
       */
      reduction?: ReduceOperator | 'min' | 'max';
      /**
       * Set for the moving state of a `flow(F, p, t)` call (D52 §8, ticket
       * 1347): component `flow` of the state, which its field reads. Made
       * by `elaborate`, one per component; never written by a user.
       */
      flow?: number;
      /**
       * Set for the state of an `iterate`, `orbit` or `fold` call (ticket
       * 2160): component `iterate` of the state its step reads, or
       * `'counter'` for a fold's count of the steps taken so far. Made by
       * `elaborate`; never written by a user.
       */
      iterate?: number | 'counter';
    }
  /**
   * A name a comprehension's definition clause defines (D53 §3, ticket
   * 1344): `a` in `{ … : k in 1..5, a := k / 5 }`, visible in its element
   * and clauses. `elaborate` inlines it where it is read, so no IR node
   * refers to it.
   */
  | { kind: 'local'; id: SymbolId; name: string; cellId: string; range?: SourceRange }
  | { kind: 'unresolved'; id: SymbolId; name: string; cellId: string; range?: SourceRange };

export type SymbolKind = Symbol['kind'];

/** The symbol `value` names in the display expressions of `cellId` (D40 C5, ticket 1313). */
export function drawnValueId(cellId: string): SymbolId {
  return symbolId(`value:${cellId}`);
}

/**
 * `@index` in a display expression of the cell `cellId` (D63 S4): the
 * position of the element being drawn. `elaborate` writes it in place.
 */
export function elementIndexId(cellId: string): SymbolId {
  return symbolId(`index:${cellId}`);
}

/** The hidden parameter a written list is drawn over when its display reads `@index`. */
export function elementIndexParameterId(cellId: string): SymbolId {
  return symbolId(`bound:${cellId}/@index`);
}

/** `@cell` in an expression of the cell `cellId` (D63 S4): its position among the cells that draw. */
export function cellOrdinalId(cellId: string): SymbolId {
  return symbolId(`cell:${cellId}`);
}

/** Whether `id` is a `cellOrdinalId`. */
export function isCellOrdinalId(id: SymbolId): boolean {
  return id.startsWith('cell:');
}

/** Whether `id` is a drawing's own value, `drawnValueId` (ticket 2062). */
export function isDrawnValueId(id: SymbolId): boolean {
  return id.startsWith('value:');
}

/**
 * Which number of a fitted call a fit symbol holds (D40 C11, ticket
 * 1982): `lo`, `hi` (fitted or pinned), `m` (fitted), or `c`,
 * `centered`'s center (pinned only, ticket 2060).
 */
export type FitEnd = 'lo' | 'hi' | 'm' | 'c';

/** The fit symbol for end `end` of fit `index` of the drawing `cellId` (ticket 1982). */
export function fitSymbolId(cellId: string, index: number, end: FitEnd): SymbolId {
  return symbolId(`fit:${cellId}/${index}/${end}`);
}

/** The order `SymbolTable.all()` lists kinds in. */
const KIND_ORDER: readonly SymbolKind[] = [
  'axis',
  'host',
  'fit',
  'library-constant',
  'library-function',
  'language-function',
  'definition',
  'function-definition',
  'parameter',
  'bound',
  'local',
  'unresolved',
];

export interface SymbolTable {
  get(id: SymbolId): Symbol;
  /** Every symbol, in a deterministic order (kind, then name, then id). */
  all(): readonly Symbol[];
}

export function symbolId(id: string): SymbolId {
  return id as SymbolId;
}

/** An immutable table over a fixed list of symbols. */
export function createSymbolTable(symbols: Iterable<Symbol>): SymbolTable {
  const byId = new Map<SymbolId, Symbol>();
  for (const s of symbols) {
    if (byId.has(s.id)) throw new Error(`duplicate symbol id ${s.id}`);
    byId.set(s.id, s);
  }
  const sorted = [...byId.values()].sort(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      cmp(a.name, b.name) ||
      cmp(a.id, b.id)
  );
  return {
    get(id) {
      const s = byId.get(id);
      if (!s) throw new Error(`unknown symbol ${id}`);
      return s;
    },
    all: () => sorted,
  };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A cell's screen symbols, horizontal first (D33 §2): its `display.axes`
 * as `resolve` names them, or the view's axes. Assumes `resolve`
 * accepted the mapping; a cell whose mapping it rejected is excluded.
 */
export function screenSymbols(
  cell: { id: string; axes?: readonly string[] },
  viewAxes: readonly string[]
): SymbolId[] {
  const names = cell.axes && cell.axes.length === viewAxes.length ? cell.axes : viewAxes;
  return names.map(n => symbolId(viewAxes.includes(n) ? `axis:${n}` : `axis:${cell.id}/${n}`));
}
