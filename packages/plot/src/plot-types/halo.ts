/**
 * A drawing's halo as its display gives it (D58 P3, P5, P6, ticket
 * 2268): a width in CSS pixels on each side, 0 for none, and a color.
 * The color is the theme's background by default (`theme.ts`,
 * `themeDisplayDefaults`); its alpha is the halo's strength. A layer
 * hands both to its renderers' `setHalo`. No halo takes a pass over the
 * canvas (owner, 2026-12-19, ticket 2652): a marker's is one more ring of
 * the marker (`points.ts`), a line's or an outline's is its stroke drawn
 * wider under it, and a text's is drawn by its glyphs.
 */

import type { Cell, Display, ShaderCell } from '../declarative/spec.js';
import { parseColor } from '../declarative/display.js';

type RGBA = [number, number, number, number];

/** The light theme's background: the color before the theme's applies. */
const DEFAULT_HALO_COLOR: RGBA = [1, 1, 1, 1];

export interface Halo {
  /** CSS pixels on each side; 0 for none. */
  width: number;
  /** Not premultiplied. */
  color: RGBA;
  /**
   * Whether the cell writes the width as an expression (a slider's, or
   * per member of a set).
   */
  varies: boolean;
  /**
   * Whether the halo's pipeline is built now: it has a width, or a slider
   * may give it one. Not left to the first halo drawn, since a drawing may
   * be empty until a slider fills it, and no slider step builds a
   * pipeline (tickets 0248, 2460).
   */
  prepare: boolean;
  /** Whether its color is see-through, or is an expression that may make it so. */
  translucent: boolean;
}

/**
 * Whether the opacity `key` is below 1, or is an expression a slider may
 * take there: a see-through stroke has pipelines of its own (ticket
 * 2653), asked for with the layer. One that varies along the curve or per
 * member is no number here, and needs none.
 */
export function mayFade(display: Display, key: string, cell?: Cell | ShaderCell): boolean {
  const v = display[key];
  if (typeof v !== 'number') return false;
  return v < 1 || (!!cell && 'display' in cell && typeof cell.display?.[key] === 'string');
}

/**
 * The halo `<stem>-width` and `<stem>-color` give: `line-halo`,
 * `circle-line-halo`, `point-halo`. `cell` is the cell as written.
 */
export function readHalo(display: Display, stem: string, cell?: Cell | ShaderCell): Halo {
  const w = display[`${stem}-width`];
  const c = display[`${stem}-color`];
  const color = typeof c === 'string' ? parseColor(c) : null;
  const written = cell && 'display' in cell ? cell.display?.[`${stem}-width`] : undefined;
  const own = cell && 'display' in cell ? cell.display?.[`${stem}-color`] : undefined;
  const isExpression = typeof own === 'string' && parseColor(own) === null;
  const width = typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 0;
  const varies = typeof written === 'string';
  return {
    width,
    color: color ? [color[0], color[1], color[2], color[3]] : [...DEFAULT_HALO_COLOR],
    varies,
    prepare: width > 0 || varies,
    translucent: color === null ? false : color[3] < 1 || isExpression,
  };
}
