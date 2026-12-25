/**
 * `applyFix` (D28, ticket 1452): a definition with one of a
 * diagnostic's fixes made. Pure, so an editor can show the result before
 * it keeps it and a test can apply every fix the library offers.
 */

import { applyEdits } from '@versiera/core';
import { identifyCells } from './cell-ids.js';
import type { Diagnostic } from './diagnostics.js';
import { flattenEntries } from './folders.js';

type Path = readonly (string | number)[];

/** Where the diagnostic's cell is in `definition.cells`, as a path from the list. */
function cellPath(cells: readonly unknown[], { cellId, path }: Diagnostic): Path | undefined {
  const { entries } = flattenEntries(cells);
  const idOf = (cell: unknown) => (cell as { id?: string } | null)?.id;
  const id = cellId ?? (typeof path?.[1] === 'string' ? path[1] : undefined);
  // A written id finds its cell wherever it is now.
  const written = entries.find(e => id !== undefined && idOf(e.cell) === id);
  if (written) return written.path;
  if (path?.[0] === 'cells' && typeof path[1] === 'number') {
    const at = entries.find(e => e.path.every((k, i) => path[i + 1] === k));
    // A cell there with an id of its own is another cell.
    return at && idOf(at.cell) === undefined ? at.path : undefined;
  }
  const named = identifyCells(entries.map(e => e.cell as { id?: string }));
  return entries[named.findIndex(c => c.id === id)]?.path;
}

/** The key of a cell whose text the diagnostic's ranges are in: its statement or shader, unless its path says. */
function textPath(path: Path | undefined, cell: unknown): Path {
  const at = path?.findIndex(k => k === 'display' || k === 'shader' || k === 'editable') ?? -1;
  if (at >= 0) return path!.slice(at);
  return [
    typeof (cell as { shader?: unknown } | undefined)?.shader === 'string' ? 'shader' : 'value',
  ];
}

/** A copy of `value` with what is at `path` replaced by `change` of it. */
function changed(value: unknown, path: Path, change: (old: unknown) => unknown): unknown {
  if (path.length === 0) return change(value);
  if (value === null || typeof value !== 'object') return value;
  const [key, ...rest] = path;
  const old = (value as Record<string | number, unknown>)[key];
  const next = changed(old, rest, change);
  if (next === old) return value;
  if (Array.isArray(value)) return value.map((v, i) => (i === key ? next : v));
  return { ...value, [key]: next };
}

/**
 * `definition` with the diagnostic's fix number `index` applied: its
 * edits made in the text the diagnostic points into, and its cell added
 * directly after the diagnostic's own. The definition itself, unchanged,
 * when there is no such fix or the cell is gone.
 */
export function applyFix<T extends { readonly cells?: readonly unknown[] }>(
  definition: T,
  diagnostic: Diagnostic,
  index = 0
): T {
  const fix = diagnostic.fixes?.[index];
  const cells = definition.cells;
  if (!fix || !cells) return definition;
  const at = cellPath(cells, diagnostic);
  if (!at) return definition;
  const { edits, addCell } = fix;
  let next: unknown = cells;
  if (edits) {
    const cell = at.reduce<unknown>((v, k) => (v as Record<string | number, unknown>)[k], cells);
    next = changed(next, [...at, ...textPath(diagnostic.path, cell)], text =>
      typeof text === 'string' && edits.every(e => e.range[1] <= text.length)
        ? applyEdits(text, edits)
        : text
    );
  }
  if (addCell) {
    const place = at[at.length - 1] as number;
    next = changed(next, at.slice(0, -1), list => [
      ...(list as unknown[]).slice(0, place + 1),
      { ...addCell },
      ...(list as unknown[]).slice(place + 1),
    ]);
  }
  return next === cells ? definition : ({ ...definition, cells: next } as T);
}
