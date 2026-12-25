/**
 * `Plot.snapshot()` (ADR D25, D28 §4, ticket 0044): the live state
 * written back into a definition.
 *
 * The viewer keeps a copy of the definition as the author wrote it —
 * the *document* — and a snapshot is that document with `view`
 * replaced by the live view and each moved slider's literal, and each
 * editable value's (D60 E5, ticket 2376), replaced by its live value.
 * Everything else (cell order, ids, folders, text cells,
 * `display`, `interactions`, spacing inside a cell's `value`) is left
 * exactly as written, so an editor can persist the result and a later
 * `set` reproduces the picture.
 */

import type { ViewDefinition } from '../render/view.js';
import type { PlotSpec } from './spec.js';
import { clamp, type SliderState } from './values.js';
import { flattenEntries } from './folders.js';
import { DEFINITION_VERSION } from './version.js';

/**
 * A definition as `snapshot()` returns it: plain JSON, accepted by
 * `Plot.set`. `cells`, `display` and `interactions` are as the author
 * wrote them; a cell `set` reported as invalid stays in `cells` so its
 * text is not lost.
 */
export interface Definition {
  /** The format it is written in (D66): always the current one, `DEFINITION_VERSION`. */
  version: number;
  view: ViewDefinition;
  cells?: unknown[];
  display?: Record<string, unknown>;
  interactions?: unknown[];
  style?: Record<string, unknown>;
}

/**
 * An editable value to write into its cell (D60 E5, ticket 2376): the
 * literal math wrote for it (`editableLiteral`), and where it goes.
 */
export interface EditableLiteral {
  name: string;
  /** Path of the cell, `['cells', i]`, with `i` its position in the flat list (D61). */
  path: readonly (string | number)[];
  /** The right-hand side's `[start, end)` offsets in the cell's `value`. */
  literalRange?: [number, number];
  text: string;
}

/**
 * The parts of the document `set` keeps; `view` is always the live view
 * and `version` always the current one (`set` migrates an older one).
 */
export type DefinitionDocument = Omit<Definition, 'view' | 'version'>;

/**
 * The document after `set(input)`, given the document before it and
 * what `set` accepted (`spec`). It follows what `set` does to the live
 * plot, part by part, so a snapshot never describes something that is
 * not on screen:
 *
 * - `cells`, `display` and `interactions` are taken from `input` when
 *   `set` accepted them, and kept from before when `input` leaves them
 *   out (or gives one `set` rejected as a whole).
 * - New `cells` without an accepted `display` clear the plot display,
 *   as `set` does.
 * - Unknown keys, `version` and `view` are not kept: unknown keys
 *   change nothing, the snapshot's version is always the current one
 *   (D66), and its view is always the live one.
 */
export function nextDocument(
  previous: DefinitionDocument,
  input: unknown,
  spec: PlotSpec
): DefinitionDocument {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return previous;
  const raw = input as Record<string, unknown>;
  const next: DefinitionDocument = { ...previous };
  if (spec.cells !== undefined) {
    next.cells = cloneJson(raw.cells) as unknown[];
    if (spec.display === undefined) delete next.display;
  }
  if (spec.display !== undefined) next.display = cloneJson(raw.display) as Record<string, unknown>;
  if (spec.interactions !== undefined) next.interactions = cloneJson(raw.interactions) as unknown[];
  if (spec.style !== undefined) next.style = cloneJson(raw.style) as Record<string, unknown>;
  return next;
}

/**
 * The snapshot: `version` (D66) and `view` first, then the document's
 * parts in a fixed order, with each moved slider's literal rewritten. The result shares
 * nothing with the document, so a caller may change it freely.
 */
export function snapshotDefinition(
  document: DefinitionDocument,
  view: ViewDefinition,
  sliders: ReadonlyMap<string, SliderState>,
  editables: readonly EditableLiteral[] = []
): Definition {
  const out: Definition = { version: DEFINITION_VERSION, view };
  if (document.cells !== undefined)
    out.cells = withSnapshotValues(document.cells, sliders, editables);
  if (document.display !== undefined) out.display = document.display;
  if (document.interactions !== undefined) out.interactions = document.interactions;
  if (document.style !== undefined) out.style = document.style;
  return cloneJson(out) as Definition;
}

/**
 * The cells with each slider whose live value is not what its literal
 * gives replaced by that value. Only the number is replaced, using the
 * literal's source range, so `k  :=  3` becomes `k  :=  4.5`.
 *
 * "What its literal gives" is the literal clamped to the slider range,
 * so a default outside the range that was never moved is left as
 * written, and the same `warning` comes back after a round trip.
 */
function withSnapshotValues(
  cells: readonly unknown[],
  sliders: ReadonlyMap<string, SliderState>,
  editables: readonly EditableLiteral[]
): unknown[] {
  const out = [...cells];
  const { entries } = flattenEntries(cells);
  // A live value's path counts in the flat list (D61); these follow it
  // into the folder the cell is written in.
  const cellAt = (path: readonly (string | number)[]): { value: string } | undefined => {
    const [i, , j] = entries[path[1] as number]?.path ?? [];
    const entry = out[i as number];
    const cell = j === undefined ? entry : (entry as { cells: unknown[] }).cells[j as number];
    if (typeof cell !== 'object' || cell === null) return undefined;
    return typeof (cell as { value?: unknown }).value === 'string'
      ? (cell as { value: string })
      : undefined;
  };
  const write = (path: readonly (string | number)[], value: string): void => {
    const cell = { ...cellAt(path), value };
    const [i, , j] = entries[path[1] as number].path;
    if (j === undefined) out[i as number] = cell;
    else {
      const folder = out[i as number] as { cells: unknown[] };
      const inner = [...folder.cells];
      inner[j as number] = cell;
      out[i as number] = { ...folder, cells: inner };
    }
  };
  // D60 E5: `editable` is kept as written; only the literal changes.
  for (const e of editables) {
    const source = cellAt(e.path)?.value;
    if (source === undefined) continue;
    const range = e.literalRange;
    const value =
      range === undefined
        ? `${e.name} := ${e.text}`
        : source.slice(0, range[0]) + e.text + source.slice(range[1]);
    write(e.path, value);
  }
  for (const s of sliders.values()) {
    if (s.value === clamp(s.defaultValue, s.min, s.max)) continue;
    const source = cellAt(s.path)?.value;
    if (source === undefined) continue;
    write(s.path, replaceLiteral(source, s));
  }
  return out;
}

function replaceLiteral(source: string, s: SliderState): string {
  const text = s.checkbox ? String(s.value !== 0) : String(s.value);
  const range = s.literalRange;
  if (range === undefined) return `${s.name} := ${text}`;
  return source.slice(0, range[0]) + text + source.slice(range[1]);
}

/** A deep copy that is plain JSON. */
function cloneJson(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
