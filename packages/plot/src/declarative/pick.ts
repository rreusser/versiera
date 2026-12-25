/**
 * Reading the pick pass (D59 P1, P2, ticket 2312): what `plot.pick` and
 * `plot.pickAll` return, and how a hit is found in a pick image. Pure:
 * the GPU side is `render/webgpu/pick-pass.ts`.
 */

import type { PickImage, PixelRect } from '../render/webgpu/pick-pass.js';

/** What is drawn under a position (D59 P1): `plot.pick`'s answer. */
export interface PickHit {
  /** The cell that draws it. */
  cellId: string;
  /**
   * Which member of the cell's collection: the index of the point, the
   * curve, the shape or the label among those the cell's value lists,
   * counting the ones left out (`display.omit`). 0 for a single drawing.
   */
  member: number;
  /** What was hit: `'drawing'`, a cell's drawing, for every hit today (D59 P5). */
  kind: string;
  /**
   * Where, in data coordinates. On a curve (a graph, a parametric curve,
   * a trajectory, an implicit curve): the point of the curve nearest the
   * position, among the member's. A point of a set, a text or a TeX
   * label: the member's own point. A field: the position. Otherwise, and
   * where the drawing holds nothing to refine it from (a curve drawn per
   * pixel), the center of the pixel hit nearest the position.
   */
  point: [number, number];
  /**
   * A curve's parameter at `point`: `x` for a graph `y = f(x)` (`y` for
   * `x = g(y)`), `t` for a parametric curve or a trajectory. Absent for
   * an implicit curve and everything that is not a curve.
   */
  parameter?: number;
  /**
   * A field's value at `point`, computed in double precision from the
   * cell's expression: a number for a scalar field, `[re, im]` for a
   * complex one; `NaN` where it is not defined.
   */
  value?: number | [number, number];
  /** A complex field's: the modulus of `value`. */
  modulus?: number;
  /** A complex field's: the argument of `value`, in radians from −π to π. */
  argument?: number;
}

/**
 * What a layer adds to a hit on its drawing (`Layer.locate`, ticket
 * 2313): any of `point`, `parameter`, `value`, `modulus`, `argument`.
 */
export type PickDetail = Partial<
  Pick<PickHit, 'point' | 'parameter' | 'value' | 'modulus' | 'argument'>
>;

/**
 * What a layer is told to locate a hit (`Layer.locate`): the member hit,
 * the position in data coordinates (the pointer, or the center of the
 * pixel hit when that is not the pointer's), and pixels per data unit
 * along each axis, to measure distances on the screen.
 */
export interface PickQuery {
  member: number;
  at: [number, number];
  scale: [number, number];
}

/**
 * The selection (D59 P3, ticket 2314): the cell and the member of its
 * collection selected, by a click or tap or by `plot.select`.
 */
export interface Selection {
  cellId: string;
  member: number;
}

/** `plot.pick`'s and `plot.pickAll`'s options. */
export interface PickOptions {
  /**
   * How far from the position a drawing still counts, in CSS pixels:
   * within it the nearest hit wins, points before lines before fills.
   * Default 0: only what is drawn on the position's own pixel.
   */
  radius?: number;
}

/** How far from a click a drawing is still selected, CSS px (D59 P3, ticket 2314). */
export const SELECT_RADIUS_PX = 4;
/** The same for a tap: a finger covers more. */
export const TOUCH_SELECT_RADIUS_PX = 12;

/** What an entry of the pick pass names (`PickEntries.add`). */
export interface PickRecord {
  cellId: string;
  kind: string;
}

/** A pixel found in a pick image. */
export interface PixelHit {
  entry: number;
  /** `PICK_CLASS`: 0 point, 1 line, 2 fill. */
  cls: number;
  member: number;
  /** The pixel, device px. */
  x: number;
  y: number;
  /** Squared distance from the position to the pixel's center, device px². */
  d2: number;
}

/**
 * The pixels within `radius` (device px) of (qx, qy) (device px), and
 * always the pixel holding it, that `image` holds, as hits. Calls `each`
 * for every drawn pixel.
 */
function scan(
  image: PickImage,
  qx: number,
  qy: number,
  radius: number,
  each: (hit: PixelHit) => void
): void {
  const { rect, rowWords, data } = image;
  const r = Math.max(0, radius);
  const x0 = Math.max(rect.x, Math.floor(qx - r));
  const x1 = Math.min(rect.x + rect.width - 1, Math.floor(qx + r));
  const y0 = Math.max(rect.y, Math.floor(qy - r));
  const y1 = Math.min(rect.y + rect.height - 1, Math.floor(qy + r));
  const ox = Math.floor(qx);
  const oy = Math.floor(qy);
  for (let y = y0; y <= y1; y++) {
    const row = (y - rect.y) * rowWords;
    const dy = y + 0.5 - qy;
    for (let x = x0; x <= x1; x++) {
      const v = data[row + (x - rect.x) * 2];
      if (v === 0) continue;
      const dx = x + 0.5 - qx;
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r && !(x === ox && y === oy)) continue;
      each({ entry: v >>> 2, cls: v & 3, member: data[row + (x - rect.x) * 2 + 1], x, y, d2 });
    }
  }
}

/** Whether `a` ranks before `b` (D59 P2): points before lines before fills, then the nearer. */
function before(a: PixelHit, b: PixelHit): boolean {
  return a.cls !== b.cls ? a.cls < b.cls : a.d2 < b.d2;
}

/** The hit `pick` takes from an image of every layer: the first by `before`. */
export function nearestHit(
  image: PickImage,
  qx: number,
  qy: number,
  radius: number
): PixelHit | null {
  let best: PixelHit | null = null;
  scan(image, qx, qy, radius, hit => {
    if (!best || before(hit, best)) best = hit;
  });
  return best;
}

/**
 * The hits `pickAll` takes from images of one layer each, top first: in
 * each, the nearest pixel of every entry and member, in the order of
 * `before`.
 */
export function allHits(
  images: readonly PickImage[],
  qx: number,
  qy: number,
  radius: number
): PixelHit[] {
  const out: PixelHit[] = [];
  for (const image of images) {
    const nearest = new Map<string, PixelHit>();
    scan(image, qx, qy, radius, hit => {
      const key = `${hit.entry}:${hit.member}`;
      const seen = nearest.get(key);
      if (!seen || hit.d2 < seen.d2) nearest.set(key, hit);
    });
    out.push(...[...nearest.values()].sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0)));
  }
  return out;
}

/**
 * The device pixels a query reads (D59 P2: a window around the pointer
 * while the view moves), inside a canvas of `width` × `height`; null when
 * the position is off the canvas by more than the radius.
 */
export function pickWindow(
  qx: number,
  qy: number,
  radius: number,
  width: number,
  height: number
): PixelRect | null {
  const r = Math.max(0, radius);
  const x0 = Math.max(0, Math.floor(qx - r));
  const y0 = Math.max(0, Math.floor(qy - r));
  const x1 = Math.min(width, Math.floor(qx + r) + 1);
  const y1 = Math.min(height, Math.floor(qy + r) + 1);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}
