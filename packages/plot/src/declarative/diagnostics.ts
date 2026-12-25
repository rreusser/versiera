/**
 * Diagnostics as data (ADR D28, ticket 0042).
 *
 * Every way a cell can fail — schema, parse, an unsupported drawing, a
 * planning or code-generation error — becomes a `Diagnostic` addressed
 * by cell id, with a source range where one exists. `Plot.set` replaces
 * the whole list after every call; nothing is logged to the console.
 */

import type { DocsSection, Fix } from '@versiera/core';
import type {
  CellValue,
  ColorDescription,
  DiagnosticCode,
  DrawnType,
  LimitId,
  NodeAlgorithm,
  NodeConstraint,
} from '@versiera/core/analysis';
import type { DisplayProperty, DisplayValue } from './display.js';

export type { DiagnosticCode, DocsSection, Fix, LimitId };

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export type DiagnosticPhase = 'schema' | 'parse' | 'resolve' | 'type' | 'plan' | 'codegen' | 'gpu';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  phase: DiagnosticPhase;
  message: string;
  /** The cell the diagnostic is about, when there is one. */
  cellId?: string;
  /** Path into the definition, e.g. `['cells', 2, 'display', 'color']`. */
  path?: (string | number)[];
  /** Half-open `[start, end)` character offsets into the cell's `value`. */
  range?: [number, number];
  /**
   * `incomplete-input` (ticket 0545): a `parse` warning on text read with
   * an insertion at its end; `range` is the zero-width point of the
   * insertion and `describe` gives the completed text.
   *
   * Which mistake it is, for a tool that acts on one and for tests:
   * stable, as the wording of `message` is not (ticket 1452).
   * `DIAGNOSTIC_CODES` has a title for each. Ticket 0417: a display setting at `path` that is kept but does not apply to
   * what the cell draws now (`display-not-applicable`,
   * `display-not-per-sample`, `display-type-fallback`). An editor can
   * show that setting as a dimmed row (ticket 0416).
   */
  code?: DiagnosticCode;
  /** With `code: 'not-supported'`: which limit, a key of `LIMITS`. */
  limit?: LimitId;
  /** The reference section that explains the rule: a page and a section, never a URL. */
  docs?: DocsSection;
  /** Ways out `applyFix` can make, most likely first. At most two. */
  fixes?: readonly Fix[];
}

/** The fields of a diagnostic that is a limit of the implementation; none for a mistake. */
export function limitFields(limit: LimitId | undefined): Pick<Diagnostic, 'code' | 'limit'> {
  return limit ? { code: 'not-supported', limit } : {};
}

/** One expression a drawing measures, and its range now (`Plot.measuredRanges`). */
export interface MeasuredRange {
  /** The expression as written: `@value`, `abs(@value)`. */
  text: string;
  /** `@min` of it. */
  min: number;
  /** `@max` of it. */
  max: number;
}

/** What `Plot.describe(cellId)` reports about one cell. */
export interface CellDescription {
  /**
   * The value's type in the language's words (D54 §2): `"a set of 9
   * points"`, `"a curve"`, `"a real field"`, `"an equation"`. Absent for
   * a cell with nothing to draw, whose `reason` says what it is. For
   * people: it is reworded at will, so act on `meaning`, `collection` and
   * `variables`, which say the same as data (ticket 2831).
   */
  type?: string;
  /**
   * What the value is, as far as drawing goes (D54 §1): `graph` (a real
   * number that reads one axis), `real-field`, `complex-field`,
   * `equation`, `shader`, `point`, `points`, `curve`, `region`, or the
   * kind of a drawing, `text`, `line`, `circle`, `polygon`, `segment` or
   * `tex`. For a list or a set, what its members are; `drawing` when they
   * are of several kinds. Absent where `type` is.
   */
  meaning?: DrawnType | 'drawing';
  /** Whether the cell draws a list or a set, one member at a time. Absent for a single drawing. */
  collection?: 'list' | 'set';
  /**
   * The names a display expression may read to vary over the drawing: `x`
   * on `y = sin(x)`, `x` and `y` on a field, `k` on a set over `k`.
   * Absent when nothing varies over it.
   */
  variables?: readonly string[];
  /**
   * The drawing chosen (D54 §2), a public name: `point`, `points`,
   * `line`, `scalar-field`, `complex-field`, `shader`, `text`, `circle`,
   * `polygon`, `region` or `tex`. The cell's own `display.type`, or its type's
   * default. `null` for definitions and cells that do not draw.
   */
  drawnAs: string | null;
  /**
   * `'worker'` when the drawing's last computation ran off the main
   * thread (D42). Absent when it ran on the main thread.
   */
  evaluation?: 'main' | 'worker';
  /** `true` while a computation for the drawing is on its way from the worker. */
  pending?: true;
  /**
   * Why inference chose the drawing, or why there is none. A drawing
   * `display.type` chose says so: "…, drawn as a domain coloring
   * (display.type)" (D33 §4). A field that samples lookup tables names
   * each baked subexpression and its axis.
   */
  reason: string;
  /**
   * The text the cell was read as, when its value was incomplete at its
   * end and the parser completed it (ticket 0545): `y = sin(x) + 0` for
   * `y = sin(x) + `. A `parse` warning with code `incomplete-input` says
   * the same. Absent for complete text.
   */
  completed?: string;
  /**
   * `'real'` for a cell computed in ℝ (`"numbers": "real"`; ADR D30 §5,
   * the D28 amendment, ticket 0212). Its reason then ends with "computed
   * in ℝ: values outside a function's real domain are not drawn". Absent
   * for a cell computed over ℂ, the default.
   */
  numbers?: 'real';
  /**
   * The other `display.type` values this cell's value allows (D33 §1,
   * §4), for an editor's menu. Absent when there are none.
   */
  alternatives?: readonly string[];
  /**
   * Every `display.type` value this cell's type allows, default first
   * (D54 §2), for a drawn cell. An editor offers them as the choice
   * (ticket 0416).
   */
  displayTypes?: string[];
  /**
   * The display properties the drawing reads, as declared (ticket 0038),
   * so an editor can list them (ticket 0416). Absent when nothing is drawn.
   */
  properties?: readonly DisplayProperty[];
  /**
   * The style's defaults for this drawing (ticket 2050): what a property
   * neither the cell nor the plot's `display` sets is drawn with, where
   * it is the style's rather than the declared default. A text's or a
   * formula's `color`, `fontSize` and `haloColor` (the style's label
   * color, size and halo color); a curve's `color` (the palette's,
   * the next one for each curve without a color) and `lineWidth`; a
   * field's `color` when it draws its default color, the formula's text
   * (`colormap(fract(arg(@value) / (2 * pi)), 'wheel')`, D40 C12, ticket 2062). Read
   * from the style in effect when `describe` is called, so it follows
   * `setColorScheme` and `setStyle`. Absent when the style sets none.
   */
  defaults?: Readonly<Record<string, DisplayValue>>;
  /**
   * For a cell that draws points: why a pointer can drag none of them now
   * (ticket 2860). Absent when it can drag one.
   */
  fixed?: string;
  /**
   * The cell's screen variables, horizontal first, when its
   * `display.axes` makes them differ from `view.axes` (D33 §2, §4). The
   * axes' labels stay `view.axes`; these names appear only here and in
   * the editor.
   */
  axes?: readonly string[];
  /**
   * The display properties whose expressions vary over the drawing now
   * (tickets 0065, 0400, 0499): computed at every sample of an explicit
   * curve, every vertex of an implicit curve, every pixel of a field.
   * The pipeline's answer, so a property that reads the drawing's
   * variables only through a definition (`opacity` reading `w := f(z)`)
   * is listed. Absent when none does.
   */
  perSample?: readonly string[];
  /**
   * With `describe(id, { constraints: true })` (ticket 0210): each
   * subexpression of the cell's text, its type and the constraint the
   * type phase derived for it (`[0, 10]` for a slider in that range; an
   * axis is `ℝ`, never the view). A debugging view, for ADR D30's
   * algorithm selection. Absent for a cell that did not reach the type
   * phase.
   */
  constraints?: readonly NodeConstraint[];
  /**
   * With `describe(id, { algorithms: true })` (ADR D30 §7, P7; ticket
   * 0211): each call in the cell's text, the algorithm that computes it
   * (`real`, `real-or-nan`, `complex`) and why. The choice never changes
   * what is drawn; this is for debugging and the docs. Absent for a cell
   * the pipeline excluded.
   */
  algorithms?: readonly NodeAlgorithm[];
  /**
   * With `describe(id, { colors: true })` (ADR D40 C9, ticket 1983):
   * what each color property the cell writes says, by name, for an
   * editor that edits its text: `constant` (a CSS literal or one
   * `color(s)`, with its `rgba` and `range`), `map` (one map call: its
   * `name`, the identifier's `nameRange`, `t`, and `fit` when `t` is one
   * `normalize` or `centered` call, possibly `1 - ` it) or `expression`.
   * Ranges are offsets into the property's text. Absent when the cell
   * writes no color property.
   */
  colors?: Readonly<Record<string, ColorDescription>>;
  /**
   * With `describe(id, { value: true })` (ticket 1388): the value of a
   * cell that draws nothing, or whose value is a number or a collection of
   * them, when it is known without running. `text` is
   * the value in the language (`1.5708`, `[1, 4, 9, …] (100 members)`),
   * `real` the number itself when it is one real number, and `truncated`
   * whether `text` is cut (`full` then has
   * up to 100 members). Absent for any other cell that draws, a function, a
   * live value, a cell with an error, and a value that reads a slider, an
   * axis or a system value.
   */
  value?: CellValue;
  /**
   * The cell's value is live (D60 E1, E2; ticket 2376): a slider, a
   * checkbox, or an editable literal. Absent for a constant, a cell that
   * defines no value, and an `editable` cell whose value is not a
   * literal (its diagnostic says why).
   */
  editable?: EditableDescription;
  /**
   * Ticket 2861: the cell defines a value that is written out (`2`,
   * `(1, 2)`, a list of them), so it is editable or `"editable": true`
   * would make it so. Absent for a computed value, a function, and a
   * cell that defines nothing.
   */
  canEdit?: true;
}

/** What `describe` says about a live cell (D60 E2, E5; ticket 2376). */
export interface EditableDescription {
  /** The name the cell defines, which `setValue` and `getValue` address. */
  name: string;
  /** What `setValue` takes for it, in words: `"a point of 2 numbers as [x0, x1]"`. */
  takes: string;
  /**
   * The control that edits it: `slider` (a number with `slider`),
   * `checkbox` (a boolean), `drag` when a drawn point's handle moves it
   * (a point, a list of points, a complex number, or a value a dragged
   * point is computed from), or `null` when only the host's `setValue`
   * does.
   */
  control: 'slider' | 'checkbox' | 'drag' | null;
  /**
   * Whether a control may change the value now: `false` when the cell
   * says `"editable": false`, or its `editable` condition is false now.
   * An editor greys the control then. The host's `setValue` still sets
   * the value. Read when `describe` is called, so it follows the values
   * the condition reads.
   */
  enabled: boolean;
}

/** Options for `Plot.describe`. */
export interface DescribeOptions {
  /** Add `constraints`: what the type phase derived for each subexpression. */
  constraints?: boolean;
  /** Add `algorithms`: how each call is computed (ticket 0211). */
  algorithms?: boolean;
  /** Add `colors`: what each color property's text says, for an editor (ticket 1983). */
  colors?: boolean;
  /** Add `value`: what a cell that draws nothing works out to (ticket 1388). */
  value?: boolean;
  /**
   * With `value`: the ids of all the cells whose values are to be asked
   * for, which one analysis then works out together. Without it, that is
   * every cell. For an editor that shows some of them (ticket 2806).
   */
  among?: readonly string[];
  /**
   * With `value`: work it out as if the cell's `value` were this text,
   * which is not set. For an editor, as the text is typed (ticket 2689).
   */
  source?: string;
}

/**
 * Throw a `TypeError` unless `input` is JSON-shaped: built only from
 * null, booleans, finite-or-not numbers, strings, arrays and plain
 * objects, with no cycles. This is the one way `Plot.set` throws (D28
 * rule 6): such input is a programming error, not a user error.
 * `undefined` object values are allowed, as `JSON.stringify` drops them.
 */
export function assertJsonShaped(input: unknown): void {
  const stack = new Set<object>();
  const visit = (value: unknown, where: string): void => {
    if (value === null || value === undefined) return;
    const t = typeof value;
    if (t === 'string' || t === 'number' || t === 'boolean') return;
    if (t !== 'object') {
      throw new TypeError(`Plot.set: ${where} is a ${t}, which is not JSON data`);
    }
    const obj = value as object;
    if (stack.has(obj)) throw new TypeError(`Plot.set: ${where} is part of a cycle`);
    const proto = Object.getPrototypeOf(obj);
    if (!Array.isArray(obj) && proto !== Object.prototype && proto !== null) {
      throw new TypeError(`Plot.set: ${where} is not a plain object or array`);
    }
    stack.add(obj);
    if (Array.isArray(obj)) obj.forEach((v, i) => visit(v, `${where}[${i}]`));
    else for (const [k, v] of Object.entries(obj)) visit(v, `${where}.${k}`);
    stack.delete(obj);
  };
  visit(input, 'the definition');
}

/** Two lists hold the same diagnostics in the same order. */
export function sameDiagnostics(a: readonly Diagnostic[], b: readonly Diagnostic[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}
