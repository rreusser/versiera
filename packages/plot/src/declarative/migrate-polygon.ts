/**
 * Format 2 → 3 (D68 L4, ticket 2784). A polygon started as an outline in
 * its cell's color of the theme's cycle; now it starts filled in that
 * color, with its outline in the theme's `foreground`. A definition that
 * draws a polygon gets the old defaults written in the plot's `display`,
 * under every cell's own, so that a polygon a name or a function gives
 * keeps its look as one written in its cell does.
 */

import type { Migration, MigrationNote } from './version.js';

const OLD_DEFAULTS = {
  'polygon-fill-opacity': 0,
  'polygon-line-color': 'themeColor(@cell)',
} as const;

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether a cell, or one of a folder's, calls `polygon`. */
const callsPolygon = (cell: unknown): boolean => {
  if (record(cell) && Array.isArray(cell.cells)) return cell.cells.some(callsPolygon);
  const value = record(cell) ? cell.value : cell;
  return typeof value === 'string' && /(?<![\p{L}\p{N}_])polygon\s*\(/u.test(value);
};

export const keepPolygonOutlines: Migration = definition => {
  const { cells, display } = definition;
  const notes: MigrationNote[] = [];
  // A `display` that is not an object is the parser's to report.
  if (!Array.isArray(cells) || !cells.some(callsPolygon)) return { definition, notes };
  if (display !== undefined && !record(display)) return { definition, notes };
  const added = Object.entries(OLD_DEFAULTS).filter(([name]) => display?.[name] === undefined);
  for (const [name, value] of added) {
    notes.push({
      path: ['display', name],
      message: `a polygon now starts filled, with its outline in the theme's foreground color, so \`"${name}": ${JSON.stringify(value)}\` is written to keep its look`,
    });
  }
  return {
    definition: { ...definition, display: { ...display, ...Object.fromEntries(added) } },
    notes,
  };
};
