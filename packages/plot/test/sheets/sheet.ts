/**
 * Test sheets (D23 A4 T1, ticket 2425): what a sheet file is, checked,
 * and where its tiles sit. Pure: the sheet page (`page.ts`) lays a sheet
 * out with it, the runner (`run.ts`) reads the files and compares tile by
 * tile with it, and `sheet.test.ts` checks every sheet without a browser.
 *
 * A sheet is one JSON file in `packages/plot/test/sheets/`, named by its
 * file, its baseline `images/<name>.png` beside it:
 *
 *     {
 *       "title": "Lines",
 *       "about": "What the sheet pins, in a sentence or two.",
 *       "covers": ["packages/plot/src/render/webgpu/data-lines.ts", "packages/core/src/evaluator/"],
 *       "theme": "dark",
 *       "tiles": [
 *         { "caption": "Widths", "definition": { "cells": [ … ] } },
 *         { "caption": "Dash scale, s → 0", "definition": { … }, "moves": { "s": 0 } }
 *       ]
 *     }
 *
 * A tile's `definition` is an ordinary definition, so it can be pasted
 * into the editor as it is.
 */

/** A value a move sets: what `plot.setValue` takes (D60 E5). */
export type MoveValue = number | boolean | MoveValue[];

export type SheetTheme = 'dark' | 'light';

export interface Tile {
  /** Shown above the tile and named in a failure: what the tile shows. */
  caption: string;
  /** What the tile pins, said when it fails: what broke if this tile moved. */
  pins?: string;
  /**
   * A hard-earned regression the tile pins, by the ticket that fixed it
   * (`"2432"`): listed in `guards.json`, and `pins` then says what broke.
   * A guarded tile may be moved or merged, never dropped without the owner.
   */
  guard?: string;
  /** An ordinary definition (`#/definition`). */
  definition: unknown;
  /**
   * Values to set after the first paint, by the name the cell defines,
   * as a drag would (T4). The sheet's picture is the final state.
   */
  moves?: Record<string, MoveValue>;
  /** How many equal steps each move takes, each waiting for idle (default 2). */
  steps?: number;
  /** GPU objects (shader modules plus pipelines) the moves may create (default 0). */
  maxCreates?: number;
  /** Pixels allowed to differ in this tile (default `MAX_DIFF_PIXELS`). */
  maxDiffPixels?: number;
  /**
   * The device pixel ratio the tile is drawn at: 1 (default) or 2. A tile
   * at 2 is drawn in a page of its own, its plot half the tile's size in
   * CSS pixels, so its canvas fills the tile pixel for pixel.
   */
  dpr?: 1 | 2;
  /**
   * The drawing to select after the moves, as a host's `plot.select` does
   * (D59 P3): a cell by its written id, and a member of its collection
   * (default 0). Counted with the moves against `maxCreates`.
   */
  select?: { cell: string; member?: number };
  /** Give the plot a `selectionHalo`, as the editor does; without it only `selected` shows the selection. */
  halo?: boolean;
  /**
   * Where to rest the mouse last, in data units: a drawing there whose
   * `display.readout` holds shows its label (D59 P4). What the label
   * builds the first time is not counted.
   */
  pointer?: [number, number];
}

export interface Sheet {
  /** The file's name without `.json`: the word that runs it, and the baseline's name. */
  name: string;
  title: string;
  /** What the sheet pins, for whoever breaks it. */
  about?: string;
  /**
   * Source files and directories (ending in `/`) the sheet covers, from the
   * repository root (T7): `--changed` runs it when one of them changed.
   */
  covers: string[];
  /** The theme it is drawn in; `both` draws it twice, one baseline each (T5). Default dark. */
  theme: SheetTheme | 'both';
  /** Tiles per row (default 3). */
  columns: number;
  /** A tile's plot, in CSS pixels (default 400 × 300). */
  size: [number, number];
  /** Build the pick variants by picking each tile once (ticket 2312). Default false. */
  pick: boolean;
  tiles: Tile[];
}

/** pixelmatch's per-pixel threshold, as the image cases use (`images/cases.json`). */
export const THRESHOLD = 0.02;
/** Pixels a tile may differ by before it fails. */
export const MAX_DIFF_PIXELS = 20;

/** The guard registry, beside the sheets: ticket → what its tile protects. Not a sheet. */
export const GUARDS_FILE = 'guards.json';

/** Whether a file in the sheets directory is a sheet. */
export function isSheetFile(file: string): boolean {
  return file.endsWith('.json') && file !== GUARDS_FILE;
}

/** The fewest words a guarded tile's `pins` has: a sentence saying what broke. */
export const GUARD_PINS_WORDS = 8;

/**
 * Problems between the guard registry (`guards.json`: ticket → what it
 * protects) and the tiles: every entry on exactly one tile, every tile's
 * guard in the registry. None when they agree.
 */
export function guardProblems(
  sheets: readonly Pick<Sheet, 'name' | 'tiles'>[],
  registry: Record<string, string>
): string[] {
  const where = new Map<string, string[]>();
  for (const sheet of sheets) {
    sheet.tiles.forEach((tile, i) => {
      if (tile.guard === undefined) return;
      const at = `${sheet.name} tile ${i + 1} "${tile.caption}"`;
      where.set(tile.guard, [...(where.get(tile.guard) ?? []), at]);
    });
  }
  const rule =
    'A guard may be moved to another tile, merged into one, or its pins reworded freely; dropping one means removing it from guards.json, which is the owner’s call.';
  const out: string[] = [];
  for (const [id, what] of Object.entries(registry)) {
    const tiles = where.get(id) ?? [];
    if (tiles.length === 0) out.push(`guard ${id} (${what}) is on no tile. ${rule}`);
    else if (tiles.length > 1)
      out.push(`guard ${id} is on ${tiles.length} tiles (${tiles.join(', ')}): keep it on one.`);
  }
  for (const [id, tiles] of where) {
    if (!(id in registry)) {
      out.push(
        `guard ${id} on ${tiles.join(', ')} is not in guards.json: add it there with one sentence of what it protects.`
      );
    }
  }
  return out;
}

/** Layout, in CSS pixels: the space round and between tiles, and a caption's height. */
export const GAP = 8;
export const CAPTION_HEIGHT = 22;

const SHEET_KEYS = new Set([
  'title',
  'about',
  'covers',
  'theme',
  'columns',
  'size',
  'pick',
  'tiles',
]);
const TILE_KEYS = new Set([
  'caption',
  'pins',
  'guard',
  'definition',
  'moves',
  'steps',
  'maxCreates',
  'maxDiffPixels',
  'dpr',
  'select',
  'halo',
  'pointer',
]);

/** Read sheet `name` from its parsed JSON; throws one error listing every problem. */
export function parseSheet(name: string, json: unknown): Sheet {
  const problems: string[] = [];
  const o = (json ?? {}) as Record<string, unknown>;
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new Error(`sheet ${name}: not an object`);
  }
  if (!/^[a-z0-9-]+$/.test(name)) problems.push('a name is lowercase letters, digits and dashes');
  for (const k of Object.keys(o)) if (!SHEET_KEYS.has(k)) problems.push(`unknown key "${k}"`);
  if (typeof o.title !== 'string' || o.title === '') problems.push('title: a string');
  if (o.about !== undefined && typeof o.about !== 'string') problems.push('about: a string');
  const covers = o.covers;
  if (
    !Array.isArray(covers) ||
    covers.length === 0 ||
    !covers.every(c => typeof c === 'string' && c !== '' && !c.startsWith('/'))
  ) {
    problems.push('covers: a list of paths from the repository root');
  }
  const theme = o.theme ?? 'dark';
  if (theme !== 'dark' && theme !== 'light' && theme !== 'both') {
    problems.push('theme: "dark", "light" or "both"');
  }
  const columns = o.columns ?? 3;
  if (!Number.isInteger(columns) || (columns as number) < 1)
    problems.push('columns: a whole number');
  const size = o.size ?? [400, 300];
  if (
    !Array.isArray(size) ||
    size.length !== 2 ||
    !size.every(n => Number.isInteger(n) && n >= 100 && n <= 1200)
  ) {
    problems.push('size: [width, height], whole CSS pixels from 100 to 1200');
  }
  if (o.pick !== undefined && typeof o.pick !== 'boolean') problems.push('pick: true or false');
  const tiles: Tile[] = [];
  if (!Array.isArray(o.tiles) || o.tiles.length === 0) problems.push('tiles: a list of tiles');
  else {
    const captions = new Set<string>();
    o.tiles.forEach((t: unknown, i: number) => {
      const where = `tile ${i + 1}`;
      if (typeof t !== 'object' || t === null) return problems.push(`${where}: not an object`);
      const tile = t as Record<string, unknown>;
      for (const k of Object.keys(tile)) {
        if (!TILE_KEYS.has(k)) problems.push(`${where}: unknown key "${k}"`);
      }
      if (typeof tile.caption !== 'string' || tile.caption === '') {
        problems.push(`${where}: caption, a string`);
      } else if (captions.has(tile.caption)) {
        problems.push(`${where}: caption "${tile.caption}" appears twice`);
      } else captions.add(tile.caption);
      if (tile.pins !== undefined && typeof tile.pins !== 'string')
        problems.push(`${where}: pins, a string`);
      if (tile.guard !== undefined) {
        if (typeof tile.guard !== 'string' || !/^\d+$/.test(tile.guard)) {
          problems.push(`${where}: guard, a ticket number as a string ("2432")`);
        }
        if (
          typeof tile.pins !== 'string' ||
          tile.pins.trim().split(/\s+/).length < GUARD_PINS_WORDS
        ) {
          problems.push(
            `${where}: a guarded tile's pins says what broke, in a sentence (${GUARD_PINS_WORDS} words at least)`
          );
        }
      }
      const d = tile.definition;
      if (typeof d !== 'object' || d === null || !Array.isArray((d as { cells?: unknown }).cells)) {
        problems.push(`${where}: definition, a definition with cells`);
      }
      if (tile.moves !== undefined) {
        const m = tile.moves;
        if (typeof m !== 'object' || m === null || Array.isArray(m) || !Object.keys(m).length) {
          problems.push(`${where}: moves, values by name`);
        }
      }
      for (const k of ['steps', 'maxCreates', 'maxDiffPixels'] as const) {
        const v = tile[k];
        if (v !== undefined && !(Number.isInteger(v) && (v as number) >= (k === 'steps' ? 1 : 0))) {
          problems.push(`${where}: ${k}, a whole number`);
        }
      }
      if (tile.steps !== undefined && !tile.moves) problems.push(`${where}: steps needs moves`);
      if (tile.maxCreates !== undefined && !tile.moves && !tile.select) {
        problems.push(`${where}: maxCreates needs moves or select`);
      }
      if (tile.dpr !== undefined && tile.dpr !== 1 && tile.dpr !== 2) {
        problems.push(`${where}: dpr, 1 or 2`);
      }
      if (tile.halo !== undefined && (typeof tile.halo !== 'boolean' || !tile.select)) {
        problems.push(`${where}: halo, true or false, needs select`);
      }
      if (tile.select !== undefined) {
        const sel = tile.select as { cell?: unknown; member?: unknown };
        if (
          typeof sel !== 'object' ||
          sel === null ||
          typeof sel.cell !== 'string' ||
          (sel.member !== undefined &&
            !(Number.isInteger(sel.member) && (sel.member as number) >= 0))
        ) {
          problems.push(`${where}: select, { "cell": an id, "member": a whole number }`);
        }
      }
      if (tile.pointer !== undefined) {
        const at = tile.pointer;
        if (!Array.isArray(at) || at.length !== 2 || !at.every(v => Number.isFinite(v))) {
          problems.push(`${where}: pointer, [x, y] in data units`);
        }
      }
      tiles.push(tile as unknown as Tile);
    });
  }
  if (problems.length) throw new Error(`sheet ${name}:\n  ${problems.join('\n  ')}`);
  return {
    name,
    title: o.title as string,
    ...(o.about !== undefined ? { about: o.about as string } : {}),
    covers: covers as string[],
    theme: theme as Sheet['theme'],
    columns: columns as number,
    size: size as [number, number],
    pick: (o.pick as boolean | undefined) ?? false,
    tiles,
  };
}

/** The themes a sheet is drawn in. */
export function sheetThemes(sheet: Sheet): SheetTheme[] {
  return sheet.theme === 'both' ? ['dark', 'light'] : [sheet.theme];
}

/** A drawing's baseline name: the sheet's, with `.light` for its light copy when it has both. */
export function baselineName(sheet: Sheet, theme: SheetTheme): string {
  return sheet.theme === 'both' && theme === 'light' ? `${sheet.name}.light` : sheet.name;
}

/** A rectangle in CSS pixels from the sheet's top-left corner. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where everything sits: the whole sheet, and each tile's caption and plot. */
export interface SheetLayout {
  width: number;
  height: number;
  tiles: { caption: Rect; plot: Rect }[];
}

/** The grid: `columns` tiles a row, each a caption over its plot, `GAP` round all. */
export function sheetLayout(sheet: Pick<Sheet, 'columns' | 'size' | 'tiles'>): SheetLayout {
  const [w, h] = sheet.size;
  const columns = Math.min(sheet.columns, sheet.tiles.length);
  const rows = Math.ceil(sheet.tiles.length / columns);
  const cellH = CAPTION_HEIGHT + h;
  return {
    width: GAP + columns * (w + GAP),
    height: GAP + rows * (cellH + GAP),
    tiles: sheet.tiles.map((_, i) => {
      const x = GAP + (i % columns) * (w + GAP);
      const y = GAP + Math.floor(i / columns) * (cellH + GAP);
      return {
        caption: { x, y, width: w, height: CAPTION_HEIGHT },
        plot: { x, y: y + CAPTION_HEIGHT, width: w, height: h },
      };
    }),
  };
}

/** Where sheets live, from the repository root. */
export const SHEETS_PATH = 'packages/plot/test/sheets/';

/**
 * Files every sheet depends on: the harness, the page, and the declared
 * defaults, which every tile draws with. A change to one runs them all.
 */
export const HARNESS_FILES = [
  `${SHEETS_PATH}run.ts`,
  `${SHEETS_PATH}page.ts`,
  `${SHEETS_PATH}sheet.ts`,
  `${SHEETS_PATH}shared-device.ts`,
  'packages/plot/test/browser.ts',
  'packages/plot/src/declarative/theme.ts',
  'packages/plot/src/declarative/properties.ts',
];

/** Whether `file` (from the repository root) is `entry` or lies under it (an entry ending in `/`). */
export function covered(entry: string, file: string): boolean {
  return entry.endsWith('/') ? file.startsWith(entry) : file === entry;
}

/**
 * The sheets the `changed` files can affect (T7), each with why: a file it
 * covers, its own file or baseline, or the harness (every sheet).
 */
export function sheetsForChanges(
  sheets: readonly Sheet[],
  changed: readonly string[]
): { sheet: Sheet; because: string }[] {
  const harness = changed.find(f => HARNESS_FILES.some(e => covered(e, f)));
  const out: { sheet: Sheet; because: string }[] = [];
  for (const sheet of sheets) {
    const own = [
      `${SHEETS_PATH}${sheet.name}.json`,
      ...sheetThemes(sheet).map(t => `${SHEETS_PATH}images/${baselineName(sheet, t)}.png`),
    ];
    const hit =
      changed.find(f => sheet.covers.some(e => covered(e, f))) ??
      changed.find(f => own.includes(f)) ??
      harness;
    if (hit !== undefined) out.push({ sheet, because: hit });
  }
  return out;
}

/**
 * The sheets a run draws: those whose name contains one of `words`, or with
 * `changed`, those covering a changed file (`sheetsForChanges`). With
 * neither, every sheet. `said` explains the choice.
 */
export function selectSheets(
  sheets: readonly Sheet[],
  words: readonly string[],
  changed: readonly string[] | null
): { sheets: Sheet[]; said: string[] } {
  if (changed) {
    const picked = sheetsForChanges(sheets, changed);
    const said = picked.length
      ? picked.map(p => `sheet ${p.sheet.name}: ${p.because} changed`)
      : [`no sheet covers the ${changed.length} files changed against main`];
    return { sheets: picked.map(p => p.sheet), said };
  }
  if (words.length === 0) return { sheets: [...sheets], said: [] };
  return { sheets: sheets.filter(s => words.some(w => s.name.includes(w))), said: [] };
}

/**
 * The tiles of each part: a sheet split into up to `pages` pages, at least
 * two tiles a page, dealt round so neighbors (often alike) spread out.
 * Tiles in one page share compiled shaders, so a sheet is split only when
 * browsers would otherwise sit idle: one sheet alone uses them all, forty
 * sheets one page each.
 */
export function splitTiles(count: number, pages: number): number[][] {
  const parts = Math.max(1, Math.min(pages, Math.ceil(count / 2)));
  const out: number[][] = Array.from({ length: parts }, () => []);
  for (let i = 0; i < count; i++) out[i % parts]!.push(i);
  return out;
}
