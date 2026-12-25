/**
 * What every region's look is read with (D54 §1, D58 P7), whichever
 * renderer draws it: `region.ts` (over two intervals) or
 * `condition-region.ts` (a condition).
 */

import type { Cell, Display, ShaderCell } from '../declarative/spec.js';
import { readOpacity } from '../declarative/display.js';

export const DEFAULT_COLOR: [number, number, number, number] = [0.122, 0.467, 0.706, 1];
/** A region's fill opacity when the cell writes none. */
const DEFAULT_FILL_OPACITY = 0.25;

export function readFillOpacity(display: Display): number {
  const v = display['region-fill-opacity'];
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(1, Math.max(0, v))
    : DEFAULT_FILL_OPACITY;
}

export function readRegionLineWidth(display: Display): number {
  const w = display['region-line-width'];
  return typeof w === 'number' && Number.isFinite(w) && w >= 0 ? w : 2;
}

/** The boundary's properties (D58 P7) and the line's names they are read as. */
const LINE_KEYS: readonly [string, string][] = [
  'color',
  'width',
  'opacity',
  'dash',
  'dash-scale',
  'halo-width',
  'halo-color',
].map(a => [`region-line-${a}`, `line-${a}`]);

/** The region's display as the boundary's line reads it: `region-opacity` multiplies its opacity. */
export function lineDisplay(display: Display): Display {
  const out: Record<string, Display[string]> = {};
  for (const [from, to] of LINE_KEYS) if (display[from] !== undefined) out[to] = display[from];
  out['line-opacity'] = readOpacity(display, 'region-line-opacity') * regionOpacity(display);
  out['line-head'] = 'none';
  return out as Display;
}

/** The cell as written, with its boundary's names as a line's (for the halo, `readHalo`). */
export function lineCell<C extends Cell | ShaderCell>(cell: C): C {
  if (!('display' in cell) || !cell.display) return cell;
  const display: Record<string, unknown> = {};
  for (const [from, to] of LINE_KEYS) {
    if (cell.display[from] !== undefined) display[to] = cell.display[from];
  }
  return { ...cell, display } as C;
}

export function regionOpacity(display: Display): number {
  return readOpacity(display, 'region-opacity');
}
