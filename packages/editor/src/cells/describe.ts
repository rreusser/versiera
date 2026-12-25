/**
 * What a row says of its cell: its kind and icon, what it works out to,
 * its formula, whether it can be hidden.
 */

import { NUMBER, cellKind, isCheckboxCell, isHidden, isRecord } from './document.js';
import type { KindIcon } from '../icons.js';
import type { CellDef, DescriptionLike } from './document.js';

/** Whether `text` is only numbers, texts and booleans, in brackets or not: no name, no arithmetic. */
function isWrittenOut(text: string): boolean {
  const s = text
    .replace(/'[^'$]*'|"[^"$]*"|\b(?:true|false)\b/g, 'n')
    .replace(new RegExp(NUMBER, 'g'), 'n');
  // Two values side by side are a product or a difference.
  return /^[n,()[\]{}\s]*$/.test(s) && !/[n)\]}]\s*[n([{]/.test(s);
}

/** The names `cells` define as values, one a cell (`a := …`). */
export function definedNames(cells: readonly CellDef[]): ReadonlySet<string> {
  return new Set(
    cells.flatMap(c => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:=/.exec(c.value ?? '')?.[1] ?? [])
  );
}

/**
 * The line under a cell that draws nothing or numbers: what it works out to (ticket
 * 1390), and the whole value as its `title` when the line is cut. Null
 * for a cell with an error or a control, and where there is nothing to
 * work out (`a := 3`, `P := (1, 2)`, or `a`, a name `defined` by another cell).
 */
export function valueLine(
  cell: CellDef,
  value: DescriptionLike['value'],
  hasError: boolean,
  defined: ReadonlySet<string> = new Set()
): { text: string; title: string } | null {
  if (!value || hasError || cell.slider !== undefined || isCheckboxCell(cell)) return null;
  const source = cell.value ?? '';
  const defines = source.indexOf(':=');
  const written = defines < 0 ? source : source.slice(defines + 2);
  if (isWrittenOut(written) || written.trim() === value.text) return null;
  // Only a name: its definition shows the value.
  if (defines < 0 && defined.has(source.trim())) return null;
  return { text: `= ${value.text}`, title: value.truncated ? (value.full ?? '') : '' };
}

/**
 * Whether the cell's controls are switched off now (D60 E2, ticket
 * 2378): its description says so, because its `editable` is `false` or
 * its condition is false. The host's `setValue` still sets the value.
 */
export function controlsOff(description: DescriptionLike | undefined): boolean {
  return description?.editable?.enabled === false;
}

/** The title of a control its cell's `editable` switches off. */
export const OFF_TITLE = 'Switched off: the cell is not editable now';

/**
 * The LaTeX a statement row shows (ticket 0352; in place of its source
 * when not being edited, ticket 0393), or `null` when it shows none:
 * notes and shaders, empty text, a statement with an error (its diagnostic
 * says more; one in the cell's style leaves the formula, ticket 2676), and text `latex` cannot read (it throws or returns
 * `null`). Every other statement is typeset, a plain `k := 3` too: its
 * name may typeset as something else (`omega := 2` is `ω := 2`).
 */
export function formulaFor(
  cell: CellDef,
  latex: ((value: string) => string | null) | undefined,
  hasError: boolean
): string | null {
  if (!latex || hasError || cellKind(cell) !== 'value') return null;
  const value = cell.value ?? '';
  if (value.trim() === '') return null;
  try {
    const tex = latex(value);
    return tex ? tex : null;
  } catch {
    return null;
  }
}

/** What a row's kind icon shows and says. */
export interface KindInfo {
  icon: KindIcon;
  /** Short, for the tooltip's heading and the icon's accessible name: `explicit curve`. */
  label: string;
  /** Why, from `describe()`: `` `y = …` with a real right-hand side in x``. Empty when unknown. */
  reason: string;
  /** Whether the cell is drawn as it stands (false for an error). */
  ok: boolean;
}

/** `describe()`'s drawings (D54 §2's public names) to icons; others get `pending`. */
const DRAWING_ICONS: Record<string, KindIcon> = {
  line: 'parametric',
  'scalar-field': 'scalar-field',
  'complex-field': 'complex-field',
  point: 'point',
  points: 'point',
  text: 'text',
  tex: 'tex',
  circle: 'circle',
  polygon: 'polygon',
  region: 'region',
  shader: 'shader',
};

/**
 * A drawn cell's icon, from its drawing and its type (D54 §2): a curve
 * is a graph's, an equation's, or the curve through a collection's points.
 */
function drawingIcon(description: DescriptionLike): KindIcon {
  const { drawnAs, meaning, collection } = description;
  if (drawnAs === 'line') {
    // A list of graphs or of equations is a family of curves.
    if (meaning === 'graph' && !collection) return 'explicit';
    if (meaning === 'equation' && !collection) return 'implicit';
    // D68 L1 (ticket 2782): `line(…)`, or a list or a set of them.
    if (meaning === 'line') return 'polyline';
    // D58 P4 (ticket 2267): a segment, or a set of them, is a line.
    if (meaning === 'segment') return 'segment';
  }
  return DRAWING_ICONS[drawnAs ?? ''] ?? 'pending';
}

/** The icons of rows that draw: their order is their stacking (D39). */
export const DRAWING_ICON_SET: ReadonlySet<KindIcon> = new Set([
  ...Object.values(DRAWING_ICONS),
  'explicit',
  'implicit',
  'polyline',
  'segment',
]);

/**
 * The cell's kind as its row's icon shows it (ticket 0420): the inferred
 * drawing (D22) from `describe()`, or slider, definition, note, shader,
 * and an error icon for a cell that is not drawn. The label is what a
 * screen reader hears and the tooltip's heading; the reason is
 * `describe()`'s.
 */
export function kindInfo(
  cell: CellDef,
  description: DescriptionLike | undefined,
  hasError: boolean
): KindInfo {
  const reason = description?.reason ?? '';
  const kind = cellKind(cell);
  if (kind === 'note')
    return { icon: 'grip', label: 'note', reason: reason || 'a note; it draws nothing', ok: true };
  if (kind === 'shader')
    return hasError
      ? { icon: 'shader', label: 'shader, not drawn', reason, ok: false }
      : { icon: 'shader', label: 'shader', reason, ok: true };
  if (hasError) return { icon: 'error', label: 'not drawn', reason, ok: false };
  // An empty row is waiting for input, not a definition (ticket 1396).
  if ((cell.value ?? '').trim() === '')
    return { icon: 'pending', label: 'empty cell', reason: reason || 'empty cell', ok: true };
  if (isCheckboxCell(cell)) return { icon: 'checkbox', label: 'checkbox', reason, ok: true };
  if (cell.slider !== undefined) return { icon: 'slider', label: 'slider', reason, ok: true };
  if (!description) return { icon: 'pending', label: 'cell', reason: '', ok: true };
  if (description.drawnAs === null)
    return { icon: 'definition', label: 'definition', reason, ok: true };
  const label = description.type ?? description.drawnAs;
  return { icon: drawingIcon(description), label, reason, ok: true };
}

/**
 * Whether a row offers the visibility toggle (tickets 0543, 2102): a cell
 * that draws, or one already switched off (so it can be shown again even
 * while it has an error). A cell whose `visible` is a condition has no
 * toggle: a click would overwrite what was written.
 */
export function canHide(cell: CellDef, info: KindInfo, plotDisplay?: unknown): boolean {
  if (isRecord(cell.display) && typeof cell.display.visible === 'string') return false;
  if (isHidden(cell, plotDisplay)) return true;
  return info.ok && DRAWING_ICON_SET.has(info.icon);
}
