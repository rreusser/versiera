/**
 * Folders in the cell editor (D61 F5): the list as written, entries
 * that are a cell or a folder of cells, and where a cell may go in it.
 *
 * The editor's document stays the flat list of cells (`doc.cells`): row
 * keys, cell labels and diagnostics count in it. These entries hold the
 * same cell objects, grouped as written, and only a structural edit (an
 * add, a move, a delete) goes through them. Pure, and, like the rest of
 * the editor, imports nothing from `@versiera/*`.
 */

import type { CellDef } from './cells/document.js';

/** A folder of the list. `props` is the folder as written, its `cells` aside. */
export interface FolderEntry {
  kind: 'folder';
  /** The row's key, the editor's own; never written. */
  key: string;
  /** Every key as written, in order; `cells` holds a place only where it was written. */
  props: Record<string, unknown>;
  cells: CellDef[];
}

export type ListEntry = { kind: 'cell'; cell: CellDef } | FolderEntry;

/** A place for a cell or a folder: an index in a folder's cells, or in the top-level list. */
export interface Place {
  /** The folder's key, or null for the top level. */
  folder: string | null;
  index: number;
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Whether an entry of a written `cells` list is a folder: it has the key `folder`. */
export function isFolderEntry(entry: unknown): entry is Record<string, unknown> {
  return isRecord(entry) && Object.hasOwn(entry, 'folder');
}

export const folderTitle = (f: FolderEntry): string =>
  typeof f.props.folder === 'string' ? f.props.folder : '';

/** What the reader calls it: its title, or `folder` when it has none. */
export const folderName = (f: FolderEntry): string => folderTitle(f).trim() || 'folder';

export const isCollapsed = (f: FolderEntry): boolean => f.props.collapsed === true;

/** Whether the folder hides its cells, whatever their own `visible` says (ticket 2681). */
export const isFolderHidden = (f: FolderEntry): boolean => f.props.visible === false;

/** A folder's keys with one set, or removed where `value` is undefined; `cells` stays last. */
export function withFolderKey(
  f: FolderEntry,
  key: 'collapsed' | 'visible',
  value: boolean | undefined
): Record<string, unknown> {
  const { [key]: _was, cells, ...rest } = f.props;
  return {
    ...rest,
    ...(value !== undefined ? { [key]: value } : {}),
    ...('cells' in f.props ? { cells } : {}),
  };
}

/** `3 cells`, `1 cell`, `Empty`. */
export function folderCount(n: number): string {
  return n === 0 ? 'Empty' : `${n} ${n === 1 ? 'cell' : 'cells'}`;
}

/** The entries' cells in order: the flat list (D61 F2). */
export function flatCells(entries: readonly ListEntry[]): CellDef[] {
  return entries.flatMap(e => (e.kind === 'cell' ? [e.cell] : e.cells));
}

/** The entries as written: each folder with its cells back in their place among its keys. */
export function writtenEntries<T>(
  entries: readonly ListEntry[],
  write: (cell: CellDef) => T
): (T | Record<string, unknown>)[] {
  return entries.map(e => {
    if (e.kind === 'cell') return write(e.cell);
    const out: Record<string, unknown> = { ...e.props };
    if (e.cells.length > 0 || 'cells' in e.props) out.cells = e.cells.map(write);
    return out;
  });
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Where a diagnostic's path points in a written list. */
export type WrittenPlace =
  | { kind: 'cell'; index: number; rest: readonly (string | number)[] }
  | { kind: 'folder'; entry: number; rest: readonly (string | number)[] };

/**
 * The flat list of a written `cells` list, as the viewer makes it, and
 * where a path into the written one (`['cells', 1, 'cells', 0, 'value']`)
 * points in it. A path into no cell and no folder is null.
 */
export function writtenList(written: readonly unknown[]): {
  cells: unknown[];
  place(path: readonly (string | number)[]): WrittenPlace | null;
} {
  const cells: unknown[] = [];
  const at = new Map<string, number>();
  written.forEach((entry, i) => {
    if (!isFolderEntry(entry)) {
      at.set(String(i), cells.length);
      cells.push(entry);
    } else if (Array.isArray(entry.cells)) {
      entry.cells.forEach((cell: unknown, j) => {
        if (isFolderEntry(cell)) return;
        at.set(`${i}/${j}`, cells.length);
        cells.push(cell);
      });
    }
  });
  return {
    cells,
    place(path) {
      if (path[0] !== 'cells' || typeof path[1] !== 'number') return null;
      const entry = path[1];
      const top = at.get(String(entry));
      if (top !== undefined) return { kind: 'cell', index: top, rest: path.slice(2) };
      if (entry < 0 || entry >= written.length) return null;
      const inner = path[2] === 'cells' ? at.get(`${entry}/${path[3]}`) : undefined;
      if (inner !== undefined) return { kind: 'cell', index: inner, rest: path.slice(4) };
      return { kind: 'folder', entry, rest: path.slice(2) };
    },
  };
}

// ---------------------------------------------------------------------------
// Places and moves
// ---------------------------------------------------------------------------

export const folderOf = (entries: readonly ListEntry[], key: string): FolderEntry | undefined =>
  entries.find((e): e is FolderEntry => e.kind === 'folder' && e.key === key);

/** Where the cell or folder with this key is, or null. */
export function placeOf(entries: readonly ListEntry[], key: string): Place | null {
  for (const [i, e] of entries.entries()) {
    if (e.kind === 'cell' ? e.cell.id === key : e.key === key) return { folder: null, index: i };
    if (e.kind === 'cell') continue;
    const j = e.cells.findIndex(c => c.id === key);
    if (j >= 0) return { folder: e.key, index: j };
  }
  return null;
}

/** The place of the flat list's cell `index`, beside it; past the last, the end of the top level. */
export function placeAt(entries: readonly ListEntry[], index: number): Place {
  const cell = flatCells(entries)[Math.max(0, index)];
  return (cell && placeOf(entries, cell.id)) ?? { folder: null, index: entries.length };
}

/** The entries with `entry` at `at`. A folder lands at the top level whatever `at` says. */
export function inserted(entries: readonly ListEntry[], entry: ListEntry, at: Place): ListEntry[] {
  const clamp = (i: number, n: number) => Math.max(0, Math.min(n, Math.round(i)));
  const into = at.folder === null ? undefined : folderOf(entries, at.folder);
  if (into && entry.kind === 'cell') {
    const cells = [...into.cells];
    cells.splice(clamp(at.index, cells.length), 0, entry.cell);
    return entries.map(e => (e === into ? { ...into, cells } : e));
  }
  const out = [...entries];
  out.splice(clamp(at.index, out.length), 0, entry);
  return out;
}

/** The entries without the cell or folder `key` (a folder goes with its cells), and what left. */
export function removed(
  entries: readonly ListEntry[],
  key: string
): { entries: ListEntry[]; entry: ListEntry; place: Place } | null {
  const place = placeOf(entries, key);
  if (!place) return null;
  if (place.folder === null)
    return {
      entries: entries.filter((_, i) => i !== place.index),
      entry: entries[place.index],
      place,
    };
  const from = folderOf(entries, place.folder) as FolderEntry;
  return {
    entries: entries.map(e =>
      e === from ? { ...from, cells: from.cells.filter((_, i) => i !== place.index) } : e
    ),
    entry: { kind: 'cell', cell: from.cells[place.index] },
    place,
  };
}

/**
 * Where one step up (`-1`) or down (`1`) takes a row, as a place in the
 * list without it; null at the list's end. A cell steps into an open
 * folder at the edge it comes from and out at the other, and steps over
 * a closed one; a folder steps over anything.
 */
export function stepPlace(entries: readonly ListEntry[], key: string, delta: -1 | 1): Place | null {
  const at = placeOf(entries, key);
  if (!at) return null;
  if (at.folder !== null) {
    const from = folderOf(entries, at.folder) as FolderEntry;
    const next = at.index + delta;
    if (next >= 0 && next < from.cells.length) return { folder: at.folder, index: next };
    const outer = entries.indexOf(from);
    return { folder: null, index: delta > 0 ? outer + 1 : outer };
  }
  const beside = entries[at.index + delta];
  if (!beside) return null;
  if (entries[at.index].kind === 'cell' && beside.kind === 'folder' && !isCollapsed(beside))
    return { folder: beside.key, index: delta > 0 ? 0 : beside.cells.length };
  return { folder: null, index: at.index + delta };
}

/** The keys of the rows shown, in order: a closed folder's cells are not. */
export function visibleKeys(entries: readonly ListEntry[]): string[] {
  return entries.flatMap(e =>
    e.kind === 'cell' ? [e.cell.id] : [e.key, ...(isCollapsed(e) ? [] : e.cells.map(c => c.id))]
  );
}

// ---------------------------------------------------------------------------
// Dropping
// ---------------------------------------------------------------------------

interface Span {
  top: number;
  bottom: number;
}

/** One thing a dragged row can land before, or in. */
export interface DropItem extends Span {
  /** `closed`: a closed folder's row, which takes a cell; `end`: the line with an open folder's adders. */
  kind: 'row' | 'closed' | 'end';
  /** Where a row dropped before it goes, in the list without the dragged one. */
  place: Place;
  /** For `closed`: the folder, and the place at its end. */
  into?: Place & { folder: string };
}

/**
 * What a drag can land on, top to bottom. `dragged` is left out of the
 * list (null for a copy, which lands among all the rows). A folder only
 * lands between top-level entries, so an open one is one item with its
 * cells. `span` gives a row's extent, and that of a folder's adders.
 */
export function dropItems(
  entries: readonly ListEntry[],
  dragged: string | null,
  draggingFolder: boolean,
  span: (key: string, part: 'row' | 'end') => Span
): DropItem[] {
  const rest = dragged === null ? entries : (removed(entries, dragged)?.entries ?? entries);
  const items: DropItem[] = [];
  rest.forEach((e, index) => {
    const place: Place = { folder: null, index };
    if (e.kind === 'cell') {
      items.push({ kind: 'row', place, ...span(e.cell.id, 'row') });
      return;
    }
    const own = span(e.key, 'row');
    const open = !isCollapsed(e);
    if (draggingFolder) {
      const bottom = open ? span(e.key, 'end').bottom : own.bottom;
      items.push({ kind: 'row', place, top: own.top, bottom });
    } else if (!open) {
      const into = { folder: e.key, index: e.cells.length };
      items.push({ kind: 'closed', place, into, ...own });
    } else {
      items.push({ kind: 'row', place, ...own });
      e.cells.forEach((c, j) =>
        items.push({ kind: 'row', place: { folder: e.key, index: j }, ...span(c.id, 'row') })
      );
      const end = { folder: e.key, index: e.cells.length };
      items.push({ kind: 'end', place: end, ...span(e.key, 'end') });
    }
  });
  return items;
}

/** Where a drop at `y` lands: the place, and the line that marks it, or the closed folder it goes in. */
export interface DropTarget {
  place: Place;
  line?: number;
  into?: string;
}

/**
 * The edge of a closed folder's row, in pixels, that is between rows and
 * not on it: two closed folders in a row can still be dropped between.
 */
const EDGE = 4;

export function dropTarget(items: readonly DropItem[], y: number): DropTarget | null {
  if (items.length === 0) return null;
  let tops = 0;
  for (const item of items) {
    if (item.place.folder === null) tops = item.place.index + 1;
    if (item.into && y >= item.top + EDGE && y <= item.bottom - EDGE)
      return { place: item.into, into: item.into.folder };
    const limit =
      item.kind === 'end'
        ? item.bottom
        : item.kind === 'closed'
          ? item.top + EDGE
          : (item.top + item.bottom) / 2;
    if (y < limit) return { place: item.place, line: item.top };
  }
  return { place: { folder: null, index: tops }, line: items[items.length - 1].bottom };
}
