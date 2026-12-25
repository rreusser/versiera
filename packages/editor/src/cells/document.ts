/**
 * The cell list as a document: a cell as written, what its text defines,
 * and a definition read in and written out. No DOM, and nothing of the
 * viewer.
 */

import { flatCells, isFolderEntry, writtenEntries, writtenList } from '../folders.js';
import type { ListEntry } from '../folders.js';
import type { DisplayPropertyLike, DisplayValueLike } from '../style.js';

/** A slider declaration on a cell (D28 §2). */
export interface SliderDecl {
  min?: number;
  max?: number;
  step?: number;
  /**
   * The function the slider's travel is even in (ticket 2857): a
   * function's name, `"log"`, or an expression in the slider's own name,
   * `"k^3"`. With `"log"`, equal travel multiplies the value by equal factors.
   */
  transform?: string;
}

/** A transform as two functions: `to` where a value sits, in any units that go one way, and `from` back. */
export interface SliderScaleLike {
  to(value: number): number;
  from(position: number): number;
}

/** Gives a slider's scale under a written `transform`, or `null` for one that can't be used. */
export type SliderScaleOf = (
  transform: string,
  name: string,
  min: number,
  max: number
) => SliderScaleLike | null;

/**
 * The transforms the editor knows by name and offers in a slider's scale
 * menu, the linear one (no `transform`) first. Any other is the host's
 * to place (`SliderScaleOf`).
 */
export const SLIDER_TRANSFORMS: readonly { name: string; label: string }[] = [
  { name: '', label: 'Linear' },
  { name: 'log', label: 'Log' },
  { name: 'sqrt', label: 'Square root' },
];

/** The logarithm on a range below zero: of the value's size, turned so that it still goes up. */
const LOG_BELOW_ZERO: SliderScaleLike = { to: v => -Math.log(-v), from: t => -Math.exp(-t) };

const NAMED_SCALES: Readonly<Record<string, SliderScaleLike>> = {
  log: { to: Math.log, from: Math.exp },
  sqrt: { to: Math.sqrt, from: t => t * t },
};

/** Whether a transform is the logarithm, whose range cannot hold zero. */
export function isLogTransform(transform: string | undefined): boolean {
  return transform?.trim() === 'log';
}

/**
 * The scale of a slider `name` over `[lo, hi]` under `transform`: one the
 * editor knows by name, else what `scaleOf` gives. Undefined for none,
 * and for a function that does not place both ends apart: the slider is
 * then linear.
 */
export function sliderScaleFor(
  transform: string | undefined,
  name: string,
  lo: number,
  hi: number,
  scaleOf?: SliderScaleOf
): SliderScaleLike | undefined {
  const text = transform?.trim();
  if (text === undefined || text === '' || !(hi > lo)) return undefined;
  const scale = Object.hasOwn(NAMED_SCALES, text)
    ? text === 'log' && hi < 0
      ? LOG_BELOW_ZERO
      : NAMED_SCALES[text]
    : (scaleOf?.(text, name, lo, hi) ?? undefined);
  if (!scale) return undefined;
  const [a, b] = [scale.to(lo), scale.to(hi)];
  return Number.isFinite(a) && Number.isFinite(b) && a !== b ? scale : undefined;
}

/**
 * A cell as the editor sees it. Keys it doesn't know are kept as is.
 * `id` is the row's key: the written id, or one the editor made up for
 * a cell written without one, which it never writes out (ticket 0419).
 */
export interface CellDef {
  id: string;
  value?: string;
  text?: string;
  /** A shader cell's WGSL, which declares `mainImage` (D31). */
  shader?: string;
  slider?: SliderDecl;
  /** Ticket 2261: the cell defines a checkbox (`on := false`). */
  checkbox?: boolean;
  /**
   * D60 (ticket 2378): the literal may be rewritten by the viewer; `false`
   * or a condition that is false now switches its controls off.
   */
  editable?: boolean | string;
  [key: string]: unknown;
}

/** A definition whose `cells` the editor can show. Other keys are kept. */
export interface CellsDocument {
  cells: CellDef[];
  [key: string]: unknown;
}

/**
 * An entry of `cells` as the editor writes it: a cell, with an `id` only
 * where one was written (ticket 0419), or a folder of them (D61), whose
 * keys are `folder`, `cells`, `collapsed` and `visible`.
 */
export type WrittenCell = Omit<CellDef, 'id'> & { id?: string };

/** The definition the editor emits: its cells carry only written ids. */
export interface WrittenDocument {
  cells: WrittenCell[];
  [key: string]: unknown;
}

/** Structural mirror of `@versiera/plot`'s `Diagnostic`. */
export interface DiagnosticLike {
  severity: 'error' | 'warning' | 'info';
  message: string;
  phase?: string;
  cellId?: string;
  path?: readonly (string | number)[];
  range?: readonly [number, number];
  /**
   * Ticket 0417: `display-not-applicable`, `display-not-per-sample` or
   * `display-type-fallback` for a display setting that is kept but does
   * not apply now; the style panel dims its row (ticket 0416).
   * `not-supported` (ticket 1336) marks a limit of the implementation.
   */
  code?: string;
  /** The reference section that explains the rule (ticket 1452). */
  docs?: DocsLike;
  /** Ways out, the likeliest first; each a button of the callout (ticket 1431). */
  fixes?: readonly FixLike[];
}

/** Structural mirror of `@versiera/plot`'s `DocsSection`. */
export interface DocsLike {
  page: 'language' | 'functions' | 'definition';
  id: string;
}

/** Structural mirror of `@versiera/plot`'s `Fix`. */
export interface FixLike {
  title: string;
  edits?: readonly { range: readonly [number, number]; text: string }[];
  addCell?: object;
}

/** Structural mirror of `@versiera/plot`'s `CellDescription`. */
export interface DescriptionLike {
  /** The value's type in the language's words (D54 §2): `a set of 3 points`. To show, never to read. */
  type?: string;
  /** What the value is, or its members are: `graph`, `equation`, `points`, `segment`, … */
  meaning?: string;
  /** Whether it is a list or a set, drawn one member at a time. */
  collection?: 'list' | 'set';
  /** The names a display expression may read to vary over the drawing. */
  variables?: readonly string[];
  /** The drawing chosen, a public name (`line`, `points`), or null when nothing is drawn. */
  drawnAs: string | null;
  reason: string;
  /** The type's `display.type` choices, default first. */
  displayTypes?: readonly string[];
  /** The display properties the drawing reads, declared. */
  properties?: readonly DisplayPropertyLike[];
  /** The cell's own screen variables, when its `display.axes` maps them (D33 §2). */
  axes?: readonly string[];
  /** The display properties whose expressions vary over the drawing now (ticket 0499). */
  perSample?: readonly string[];
  /** The style's defaults the cell is drawn with, by property (ticket 2050). */
  defaults?: Readonly<Record<string, DisplayValueLike>>;
  /** For points: why none can be dragged now (ticket 2860). */
  fixed?: string;
  /**
   * D60 (ticket 2378): the cell's value is live; `enabled` is false while
   * its `editable` is false, so its control is shown inactive.
   */
  editable?: { enabled: boolean };
  /** Ticket 2861: the cell's value is written out, so it is or could be editable. */
  canEdit?: boolean;
  /** What a cell that draws nothing or numbers works out to, when it is known (tickets 1390, 2686). */
  value?: { text: string; truncated: boolean; full?: string };
}

/**
 * How a style edit is sent: `false` at once, `true` after the editor's
 * short pause (text typed in a field), and `'drag'` with the next frame
 * (a slider or a picker being dragged), so the plot follows the pointer
 * and a slow one skips values instead of falling behind (ticket 2678).
 */
export type Typing = boolean | 'drag';

export const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;

const LITERAL_DEFINITION = new RegExp(
  String.raw`^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:=\s*)(${NUMBER})(\s*)$`
);

/**
 * `name` and `value` when `text` defines a name as a plain real number
 * (`m := 7`, `a := -0.5`); otherwise `null`. Only such a definition can
 * be a slider (D28 §2). The viewer has the final say: if it disagrees,
 * its diagnostic appears under the cell.
 */
export function literalDefinition(text: string): { name: string; value: number } | null {
  const m = LITERAL_DEFINITION.exec(text);
  if (!m) return null;
  const value = Number(m[4]);
  return Number.isFinite(value) ? { name: m[2], value } : null;
}

const BOOLEAN_DEFINITION = /^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:=\s*)(true|false)(\s*)$/;

/**
 * `name` and `value` when `text` defines a name as `true` or `false`
 * (`on := false`); otherwise `null`. Only such a definition can be a
 * checkbox (ticket 2261).
 */
export function booleanDefinition(text: string): { name: string; value: boolean } | null {
  const m = BOOLEAN_DEFINITION.exec(text);
  return m ? { name: m[2], value: m[4] === 'true' } : null;
}

/**
 * Whether the cell's control is a checkbox (tickets 2261, 2378): it says
 * `checkbox: true`, or it defines `name := true|false` and is editable
 * (`editable` true or a condition, D60 E3). `"editable": false` without
 * `checkbox` is a constant, as with no `editable` (D60 E2).
 */
export function isCheckboxCell(cell: CellDef): boolean {
  if (cell.checkbox === true) return true;
  const on = cell.editable === true || typeof cell.editable === 'string';
  return on && booleanDefinition(cell.value ?? '') !== null;
}

/** `text` with its `true` or `false` replaced by `value`, keeping the name and the spacing. */
export function withBoolean(text: string, value: boolean): string {
  const m = BOOLEAN_DEFINITION.exec(text);
  return m ? `${m[1]}${m[2]}${m[3]}${String(value)}${m[5]}` : text;
}

/**
 * `text` with its literal replaced by `value`, keeping the name and the
 * spacing (`k  :=  3` → `k  :=  2.5`). `text` must be a literal definition.
 */
export function withLiteral(text: string, value: number): string {
  const m = LITERAL_DEFINITION.exec(text);
  if (!m) return text;
  return `${m[1]}${m[2]}${m[3]}${formatNumber(value)}${m[5]}`;
}

/** A number as short as possible without losing what a slider can show. */
export function formatNumber(value: number): string {
  const short = Number(value.toPrecision(12));
  return String(Math.abs(short - value) <= 1e-15 * Math.abs(value) ? short : value);
}

/** A slider's range, as its control reads it. */
export interface SliderSpan {
  lo: number;
  hi: number;
  step?: number;
  /** The scale its travel is even in; none for a linear slider. */
  scale?: SliderScaleLike;
}

const positiveStep = ({ step }: SliderSpan): number | undefined =>
  step !== undefined && step > 0 ? step : undefined;

/** Whether the span's travel is even in a scale, not in the value. */
export function isScaledSpan({ lo, hi, scale }: SliderSpan): boolean {
  return scale !== undefined && hi > lo;
}

/** The value at a share of a scaled span's travel, before any step. */
function alongScale(f: number, { lo, hi, scale }: SliderSpan): number {
  const [a, b] = [scale!.to(lo), scale!.to(hi)];
  return scale!.from(a + f * (b - a));
}

/** The share of a slider's travel, 0 to 1, at `value`. */
export function sliderShare(value: number, span: SliderSpan): number {
  const { lo, hi } = span;
  if (!(hi > lo)) return 0;
  // Clamped first: a value past the range may be on the other side of zero.
  const v = Math.min(hi, Math.max(lo, value));
  if (!isScaledSpan(span)) return (v - lo) / (hi - lo);
  const { to } = span.scale!;
  return (to(v) - to(lo)) / (to(hi) - to(lo));
}

/** The value at a share of a slider's travel, on a step when it has one. */
export function sliderValueAtShare(share: number, span: SliderSpan): number {
  const { lo, hi } = span;
  // The ends exactly: `lo * (hi / lo)` can miss `hi` by a rounding.
  const f = Math.min(1, Math.max(0, share));
  let v =
    f === 0 ? lo : f === 1 ? hi : isScaledSpan(span) ? alongScale(f, span) : lo + f * (hi - lo);
  const step = positiveStep(span);
  if (step !== undefined) {
    const last = Math.floor((hi - lo) / step + 1e-9);
    v = lo + Math.min(last, Math.round((v - lo) / step)) * step;
  }
  return Math.min(hi, Math.max(lo, v));
}

/**
 * A slider's value for its readout: rounded to the slider's step, or to
 * about a thousandth of its range, so the text does not flicker through
 * twelve digits while dragging. On a scale it is what a thousandth of
 * the travel changes the value by there: on a log scale a share of the
 * value, so small values keep their digits.
 */
export function formatReadout(value: number, span: SliderSpan): string {
  const { lo, hi } = span;
  const unit =
    positiveStep(span) ?? (isScaledSpan(span) ? travelUnit(value, span) : Math.abs(hi - lo) / 1000);
  if (!(unit > 0) || !Number.isFinite(unit)) return formatNumber(value);
  const places = Math.max(0, Math.ceil(-Math.log10(unit) - 1e-9));
  // Past ten decimals, digits rather than zeros: 3.16e-12, not 0.0000000000.
  if (places > 10 && isScaledSpan(span)) return formatNumber(Number(value.toPrecision(3)));
  const decimals = Math.min(10, places);
  const text = value.toFixed(decimals);
  return text === `-${(0).toFixed(decimals)}` ? text.slice(1) : text;
}

/**
 * A slider's value as its statement writes it (ticket 0375): rounded the
 * way the readout is (to the step, or about a thousandth of the range),
 * without trailing zeros.
 */
export function sliderStatementValue(value: number, span: SliderSpan): number {
  const shown = Number(formatReadout(value, span));
  // A step the readout rounds, such as 1/3: the value is the step's own (ticket 2595).
  const step = positiveStep(span);
  if (step !== undefined) return Math.abs(shown - value) > 1e-9 * step ? value : shown;
  // Rounding never leaves a scaled range, whose near end may be finer than its readout.
  return isScaledSpan(span) ? Math.min(span.hi, Math.max(span.lo, shown)) : shown;
}

/**
 * The range a slider covers, with D28's defaults: 0 to twice the value,
 * -1 to 1 for zero; on a log scale, a tenth to ten times the value.
 */
export function sliderRange(decl: SliderDecl, value: number): [number, number] {
  let lo = 0;
  let hi = 2 * value;
  if (value === 0) [lo, hi] = [-1, 1];
  else if (isLogTransform(decl.transform)) {
    [lo, hi] = [tidy(value / 10), tidy(value * 10)].sort((a, b) => a - b);
  } else if (value < 0) [lo, hi] = [2 * value, 0];
  return [decl.min ?? lo, decl.max ?? hi];
}

/**
 * `sliderRange` with the step and the scale: what a control shows.
 * `name` is the slider's, which a written transform is an expression
 * in, and `scaleOf` the host's reading of one the editor does not know.
 */
export function sliderSpan(
  decl: SliderDecl,
  value: number,
  name = '',
  scaleOf?: SliderScaleOf
): SliderSpan {
  const [lo, hi] = sliderRange(decl, value);
  const scale = sliderScaleFor(decl.transform, name, lo, hi, scaleOf);
  return { lo, hi, step: decl.step, ...(scale ? { scale } : {}) };
}

/** What a thousandth of a scaled span's travel changes the value by at `value`. */
function travelUnit(value: number, span: SliderSpan): number {
  const share = sliderShare(value, span);
  const beside = alongScale(share + (share < 0.5 ? 0.001 : -0.001), span);
  return Math.abs(beside - Math.min(span.hi, Math.max(span.lo, value)));
}

/** Without the last digits a tenth of a decimal picks up (0.7 / 10). */
const tidy = (x: number): number => Number(x.toPrecision(12));

/**
 * `decl` on a log scale, for a slider at `value`. The usual range starts
 * at 0, which a log scale cannot: an end that is zero or on the other
 * side of it moves to a tenth of the value, or ten times it. For a value
 * of zero the side is the one the range has more of, over three decades.
 */
export function withLogScale(decl: SliderDecl, value: number): SliderDecl {
  const { transform: _transform, ...linear } = decl;
  const [lo, hi] = sliderRange(linear, value);
  const next: SliderDecl = { ...decl, transform: 'log' };
  if (lo * hi > 0) return { ...next, min: lo, max: hi };
  const sign = Math.sign(value) || (hi >= -lo ? 1 : -1);
  const far = (sign > 0 ? hi : lo) || 10 * value;
  const near = value === 0 ? far / 1000 : value / 10;
  const [min, max] = [tidy(near), tidy(far)].sort((a, b) => a - b);
  return { ...next, min, max };
}

/** `n` for an id `cell-<n>`, else 0. */
export function serialOf(id: string): number {
  const m = /^cell-([1-9]\d*)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

/**
 * The id for a new cell (ticket 0374): `cell-<n>`, with `n` one more
 * than the largest `cell-<n>` in `existing` and than `floor`. Not the
 * cell count, so a deletion in the middle never frees an id; the editor
 * passes the largest it has handed out as `floor`, so deleting the last
 * one does not either. Hand-written ids (`wave`, `k`) do not count.
 */
export function freshId(existing: Iterable<string>, floor = 0): string {
  let max = floor;
  for (const id of existing) max = Math.max(max, serialOf(id));
  return `cell-${max + 1}`;
}

const DEFINED_NAME = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^()]*\)\s*)?:=/;

/**
 * The name a statement defines (`k` in `k := 3`, `f` in `f(x) := x^2`),
 * or `null`. The editor labels a row with it instead of the cell id
 * (ticket 0374); the viewer has the final say on what the text means.
 */
export function definedName(text: string): string | null {
  return DEFINED_NAME.exec(text)?.[1] ?? null;
}

/**
 * What the reader calls the cell at `index` (tickets 0374, 0418): the
 * name its statement defines (`k`, `f`), or `cell 3` by position when it
 * defines none, or when another cell defines the same name (a duplicate
 * definition must point at one of the two). Never its id.
 */
export function cellLabel(cells: readonly unknown[], index: number): string {
  const nameOf = (cell: unknown) =>
    isRecord(cell) && typeof cell.value === 'string' ? definedName(cell.value) : null;
  const name = nameOf(cells[index]);
  if (name !== null && cells.filter(c => nameOf(c) === name).length === 1) return name;
  return `cell ${index + 1}`;
}

/** The text field a path into a cell names, which the row itself shows. */
export const OWN_FIELDS = new Set(['value', 'text', 'shader']);

/**
 * The definition as a document the cell editor can show, or the reason
 * it can't (the JSON editor still can). A missing `cells` is an empty
 * list. The result is a deep copy. A cell written without an `id` gets
 * a row key (`cell-<n>`, not used by any written id), listed in `keys`
 * so the editor leaves it out of what it writes (ticket 0419).
 */
export function toDocument(
  definition: unknown
): { document: CellsDocument; keys: Set<string>; entries: ListEntry[] } | { reason: string } {
  if (!isRecord(definition)) return { reason: 'the definition is not an object' };
  const list = definition.cells ?? [];
  if (!Array.isArray(list)) return { reason: '`cells` is not a list' };
  const folders = list.filter(isFolderEntry);
  for (const [i, folder] of folders.entries()) {
    if (typeof folder.folder !== 'string')
      return { reason: `folder ${i} has a title that is not a string` };
    if ('id' in folder && typeof folder.id !== 'string')
      return { reason: `folder ${i} has an \`id\` that is not a string` };
    if ('cells' in folder && !Array.isArray(folder.cells))
      return { reason: `the \`cells\` of folder ${i} is not a list` };
    if (((folder.cells ?? []) as unknown[]).some(isFolderEntry))
      return { reason: `folder ${i} holds a folder` };
  }
  const { cells } = writtenList(list);
  for (const [i, cell] of cells.entries()) {
    if (!isRecord(cell)) return { reason: `cell ${i} is not an object` };
    if ('id' in cell && typeof cell.id !== 'string')
      return { reason: `cell ${i} has an \`id\` that is not a string` };
    if ('value' in cell && typeof cell.value !== 'string')
      return { reason: `cell ${i} has a non-string \`value\`` };
    if ('text' in cell && typeof cell.text !== 'string')
      return { reason: `cell ${i} has a non-string \`text\`` };
    if ('shader' in cell && typeof cell.shader !== 'string')
      return { reason: `cell ${i} has a non-string \`shader\`` };
    if ('slider' in cell && !isRecord(cell.slider))
      return { reason: `cell ${i} has a \`slider\` that is not an object` };
  }
  const keys = new Set<string>();
  const written = (cells as Record<string, unknown>[]).flatMap(c =>
    typeof c.id === 'string' ? [c.id] : []
  );
  const keyed = (c: Record<string, unknown>): CellDef => {
    if (typeof c.id === 'string') return structuredClone(c) as CellDef;
    const key = freshId([...written, ...keys]);
    keys.add(key);
    return structuredClone({ id: key, ...c });
  };
  const folderKeys: string[] = [];
  const entries = (list as Record<string, unknown>[]).map((entry): ListEntry => {
    if (!isFolderEntry(entry)) return { kind: 'cell', cell: keyed(entry) };
    const key = freshFolderKey([...written, ...folderKeys]);
    folderKeys.push(key);
    const props = structuredClone({ ...entry, ...('cells' in entry ? { cells: null } : {}) });
    const own = (entry.cells ?? []) as Record<string, unknown>[];
    return { kind: 'folder', key, props, cells: own.map(keyed) };
  });
  // The flat list holds the entries' own cells: an edit of one is an edit of both.
  const document = {
    ...structuredClone({ ...definition, cells: [] }),
    cells: flatCells(entries),
  } as CellsDocument;
  return { document, keys, entries };
}

/** A key for a folder's row, which no cell's written id has (D61). */
export function freshFolderKey(taken: readonly string[]): string {
  let n = 1;
  while (taken.includes(`folder:${n}`)) n++;
  return `folder:${n}`;
}

/**
 * `document` as the editor writes it: row keys in `keys` left out
 * (ticket 0419), and its cells in their folders where `entries` has any.
 */
export function writtenDocument(
  document: CellsDocument,
  keys: ReadonlySet<string>,
  entries: readonly ListEntry[] = document.cells.map(cell => ({ kind: 'cell', cell }))
): WrittenDocument {
  const write = (cell: CellDef): WrittenCell => {
    if (!keys.has(cell.id)) return cell;
    const { id: _key, ...rest } = cell;
    return rest;
  };
  return structuredClone({ ...document, cells: writtenEntries(entries, write) }) as WrittenDocument;
}

/**
 * What a new shader cell holds: a shader must declare `mainImage`, so an
 * empty one is an error. This one draws a faint pattern to change.
 */
export const NEW_SHADER = [
  'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {',
  '  let a = 0.5 + 0.5 * cos(p.x) * cos(p.y);',
  '  return vec4f(0.1, 0.3, 0.8, 1.0) * (0.3 * a);',
  '}',
].join('\n');

/** What a cell's row edits: a note's `text`, a shader's `shader`, or a statement's `value`. */
export type CellKind = 'note' | 'shader' | 'value';

export function cellKind(cell: CellDef): CellKind {
  if (cell.text !== undefined) return 'note';
  if (cell.shader !== undefined) return 'shader';
  return 'value';
}

/**
 * Whether a cell's drawing is switched off (D47 N7, ticket 2102): its own
 * `display.visible` is `false`, or it has none and the plot-level one is.
 * A condition is not a switch: it is never "hidden" here.
 */
export function isHidden(cell: CellDef, plotDisplay?: unknown): boolean {
  const own = isRecord(cell.display) ? cell.display.visible : undefined;
  if (own !== undefined) return own === false;
  return isRecord(plotDisplay) && plotDisplay.visible === false;
}

/**
 * `display` with `name` set to `value` (removed when undefined): a new
 * object, with the key kept in place when it was there; undefined when
 * the result is empty; null when nothing changes.
 */
export function withProperty(
  display: unknown,
  name: string,
  value: DisplayValueLike | undefined
): Record<string, unknown> | undefined | null {
  const before = isRecord(display) ? display : {};
  if (value === undefined ? !(name in before) : before[name] === value) return null;
  const next: Record<string, unknown> = { ...before };
  if (value === undefined) delete next[name];
  else next[name] = value;
  return Object.keys(next).length > 0 ? next : undefined;
}
