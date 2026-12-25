/**
 * A line's paint as its display gives it, for every layer that draws with
 * a `LineRenderer`: what is one value for the whole line goes to the
 * renderer's setters (`paintLine`), what varies along it to its vertices
 * (`lineAttributes`).
 *
 * The display is already checked and filled with the declared defaults
 * (`resolveDisplay`, ticket 0038), so the readers only convert; a null is
 * for a layer used outside the Plot.
 */

import type { LineAttributes, LineRenderer } from '../render/webgpu/data-lines.js';
import type { CellStage } from '../declarative/layer.js';
import type { Cell, Display, ShaderCell } from '../declarative/spec.js';
import { dashLengths } from '../declarative/dash.js';
import { parseColor, readOpacity } from '../declarative/display.js';
import { mayFade, readHalo, type Halo } from './halo.js';
import { readStroke } from './line-stroke.js';
import {
  LINE_MEMBER_PROPERTIES,
  marksOf,
  memberColors,
  splitAttributes,
  type SelectionMark,
  type Split,
} from './selection.js';

export type RGBA = [number, number, number, number];

export const DEFAULT_LINE_COLOR: RGBA = [0.122, 0.467, 0.706, 1];
export const DEFAULT_LINE_WIDTH = 2;

/** The color property `key` of a display (D47: `line-color`, `point-color`, …), parsed. */
export function readColor(display: Display, key = 'line-color'): RGBA | null {
  const c = display[key];
  return typeof c === 'string' ? parseColor(c) : null;
}

export function readLineWidth(display: Display): number | null {
  const w = display['line-width'];
  return typeof w === 'number' && Number.isFinite(w) && w >= 0 ? w : null;
}

/** The `LineRenderer` options a display starts a line with. */
export function linePaint(display: Display) {
  return {
    color: readColor(display) ?? DEFAULT_LINE_COLOR,
    lineWidth: readLineWidth(display) ?? DEFAULT_LINE_WIDTH,
    stroke: readStroke(display),
  };
}

/** What `paintLine` set that a layer has more to do with. */
export interface LinePaint {
  /** Null when the display has none: the renderer keeps its own. */
  color: RGBA | null;
  opacity: number;
  halo: Halo;
  /** Whether the line may be see-through (`mayFade`). */
  fades: boolean;
}

/**
 * Give the renderer what a display says of the whole line. It uploads
 * uniforms, and asks for the pipelines of a halo or a fade the display may
 * come to need, so that no slider step builds one (ticket 0248).
 */
export function paintLine(
  renderer: LineRenderer,
  display: Display,
  cell: Cell | ShaderCell
): LinePaint {
  const color = readColor(display);
  if (color) renderer.setColor(color[0], color[1], color[2], color[3]);
  const width = readLineWidth(display);
  if (width !== null) renderer.setLineWidth(width);
  renderer.setDash(dashLengths(display['line-dash'], renderer.lineWidthCss));
  // Ticket 2266: one scale for the line; a scale per sample is uploaded with it.
  const dashScale = display['line-dash-scale'];
  renderer.setDashScale(typeof dashScale === 'number' ? dashScale : 1);
  renderer.setStroke(readStroke(display));
  const opacity = readOpacity(display, 'line-opacity');
  renderer.setOpacity(opacity);
  // Ticket 2268: the halo, the line drawn wider under it.
  const halo = readHalo(display, 'line-halo', cell);
  renderer.setHalo(halo.width, halo.color);
  const fades = mayFade(display, 'line-opacity', cell);
  if (fades) renderer.prepareOnce(false);
  if (halo.prepare) {
    renderer.prepareHalo();
    if (fades || halo.translucent) renderer.prepareOnce(true);
  }
  return { color, opacity, halo, fades };
}

/**
 * What varies along a line, per vertex, from the attributes of the output
 * it was sampled in: a width, an opacity, a dash scale, a halo width
 * (tickets 2266, 2310), a color (ticket 1315), with the selected member
 * drawn apart (`split`, tickets 2314, 2430) and the selection's halo.
 */
export function lineAttributes(
  out: {
    xs: ArrayLike<number>;
    attributes?: Readonly<Record<string, Float64Array>>;
    members?: ArrayLike<number>;
  },
  options: {
    source: CellStage | null;
    cellId: string;
    /** The color an undefined sample of a color per sample takes. */
    inherited: RGBA;
    split: Split | null;
    mark: SelectionMark | null;
  }
): LineAttributes {
  const { source, cellId, inherited, split, mark } = options;
  const count = out.xs.length;
  const own = splitAttributes(out.attributes, count, [split], LINE_MEMBER_PROPERTIES);
  const attributes: LineAttributes = {};
  if (own?.['line-width']) attributes.width = own['line-width'];
  if (own?.['line-opacity']) attributes.opacity = own['line-opacity'];
  if (own?.['line-dash-scale']) attributes.dashScale = own['line-dash-scale'];
  if (own?.['line-halo-width']) attributes.haloWidth = own['line-halo-width'];
  const colors = memberColors(source, cellId, 'line-color', out.attributes, count, inherited, [
    split,
  ]);
  if (colors) attributes.color = colors;
  const marks = marksOf(mark, out.members, count);
  if (marks instanceof Uint8Array) attributes.marked = marks;
  return attributes;
}
