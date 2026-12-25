/**
 * Folders of cells (D61): an entry of `cells` that holds cells.
 *
 * A folder is a pass-through. The viewer plans the flat list, the
 * definition's cells with each folder replaced by the cells it holds,
 * in order, so a folder is no scope, no cell and no level of the
 * display cascade. A hidden one leaves its cells undrawn (ticket 2681). This module is the one place that knows a folder's
 * shape: everything else in the viewer takes the flat list, and an
 * entry's path as written where it has to name a place.
 */

import { SchemaError, didYouMean, type Path } from './schema.js';
import type { SpecCell } from './spec.js';

/** A folder as written in `cells` (D61 F1). */
export interface Folder {
  /** Unique among the ids of every cell and folder. The viewer assigns none. */
  id?: string;
  /** Its title; may be empty. */
  folder: string;
  /** The cells it holds, of any kind. A folder holds no folder. */
  cells: SpecCell[];
  /** Whether an editor shows it closed. The viewer does not read it. */
  collapsed?: boolean;
  /**
   * `false`: none of its cells is drawn, whatever their own `visible`
   * says; otherwise each is as its own says. Nothing else of them changes.
   */
  visible?: boolean;
}

/** The keys a folder may have (D61 F1). */
export const FOLDER_KEYS: readonly string[] = ['id', 'folder', 'cells', 'collapsed', 'visible'];

/** A cell's own keys, which a folder is told to put on one of its cells. */
const CELL_KEYS = [
  'value',
  'text',
  'shader',
  'display',
  'slider',
  'checkbox',
  'editable',
  'numbers',
];

/** One cell of the flat list, as written, and where it is written. */
export interface FlatEntry {
  cell: unknown;
  /** From the list: `[2]`, or `[1, 'cells', 0]` in a folder. */
  path: (string | number)[];
  /** It is in a folder that is `visible: false`. */
  hidden?: true;
}

/** Whether an entry of `cells` is a folder: it has the key `folder`. */
export function isFolder(entry: unknown): entry is Record<string, unknown> {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    !Array.isArray(entry) &&
    Object.hasOwn(entry, 'folder')
  );
}

/**
 * The flat list of a raw `cells` list, with F1's problems: what is wrong
 * with a folder is reported at its place, and the rest of it applies. A
 * cell is not checked here. `at` is the path of the list, which the
 * problems' paths start with and the entries' do not.
 */
export function flattenEntries(
  cells: readonly unknown[],
  at: Path = ['cells']
): { entries: FlatEntry[]; problems: SchemaError[] } {
  const entries: FlatEntry[] = [];
  const problems: SchemaError[] = [];
  const folders: { id: unknown; path: Path }[] = [];
  cells.forEach((entry, i) => {
    if (!isFolder(entry)) {
      entries.push({ cell: entry, path: [i] });
      return;
    }
    const here = [...at, i];
    const problem = (key: string, message: string): void => {
      problems.push(new SchemaError([...here, key], message));
    };
    for (const key of Object.keys(entry)) {
      if (!FOLDER_KEYS.includes(key)) problem(key, unknownKeyMessage(key));
    }
    if (typeof entry.folder !== 'string') {
      problem('folder', `\`folder\` is the folder's title, a string, not ${shown(entry.folder)}`);
    }
    if (entry.collapsed !== undefined && typeof entry.collapsed !== 'boolean') {
      problem('collapsed', `\`collapsed\` is true or false, not ${shown(entry.collapsed)}`);
    }
    if (entry.visible !== undefined && typeof entry.visible !== 'boolean') {
      problem(
        'visible',
        `a folder's \`visible\` is true or false, not ${shown(entry.visible)}` +
          (typeof entry.visible === 'string' ? '; a condition belongs on one of its cells' : '')
      );
    }
    const hidden = entry.visible === false ? { hidden: true as const } : {};
    if (entry.id !== undefined) folders.push({ id: entry.id, path: [...here, 'id'] });
    if (entry.cells === undefined) return;
    if (!Array.isArray(entry.cells)) {
      problem('cells', `a folder's \`cells\` is a list of cells, not ${shown(entry.cells)}`);
      return;
    }
    entry.cells.forEach((cell: unknown, j) => {
      if (isFolder(cell)) {
        problems.push(
          new SchemaError(
            [...here, 'cells', j],
            'a folder holds cells, not folders; this one and its cells are left out'
          )
        );
      } else entries.push({ cell, path: [i, 'cells', j], ...hidden });
    });
  });
  // A cell keeps a shared id whatever the order, so that folders never
  // change which cells the flat list keeps (F2).
  const used = new Map<string, string>();
  entries.forEach(({ cell }, i) => {
    const id = (cell as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && !used.has(id)) used.set(id, `cell ${i}`);
  });
  for (const { id, path } of folders) {
    if (typeof id !== 'string') {
      problems.push(new SchemaError(path, `\`id\` is a string, not ${shown(id)}`));
      continue;
    }
    const by = used.get(id);
    if (by === undefined) used.set(id, 'another folder');
    else
      problems.push(
        new SchemaError(path, `duplicate id ${JSON.stringify(id)} (also used by ${by})`)
      );
  }
  return { entries, problems };
}

/**
 * The flat list of a `cells` list (D61 F4): each folder replaced by the
 * cells it holds, in order, leaving out a folder inside a folder. For
 * headless code that plans a definition: `identifyCells(flattenCells(cells))`
 * gives the ids the viewer assigns.
 */
export function flattenCells<T>(cells: readonly (T | Folder)[]): T[] {
  return flattenEntries(cells).entries.map(e => e.cell as T);
}

function unknownKeyMessage(key: string): string {
  const keys = FOLDER_KEYS.map(k => `\`${k}\``).join(', ');
  if (CELL_KEYS.includes(key)) {
    return `a folder holds cells and has no \`${key}\`: it belongs on one of the folder's cells. A folder has ${keys}`;
  }
  return `unknown key \`${key}\`${didYouMean(key, FOLDER_KEYS)}. A folder has ${keys}`;
}

function shown(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return 'a list';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}
