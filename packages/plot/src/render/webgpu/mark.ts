/**
 * What is selected, as a renderer draws it (ticket 2654): a halo in place
 * of any the drawing has, round all its elements or some of them.
 */

/** The halo a host asks for round what is selected (`PlotCreateOptions.selectionHalo`). */
export interface SelectionHalo {
  /** CSS pixels on each side, over which it fades to nothing (ticket 2694). */
  width: number;
  /** Not premultiplied. */
  color: readonly [number, number, number, number];
}

/**
 * WGSL: how strong the selection's halo is (ticket 2694), given `left`,
 * the part of its width still outside the pixel: 1 at the drawing's edge
 * and under it, 0 where the halo ends, with the steepest part between.
 */
export const glowWgsl = (left: string): string => `smoothstep(0.0, 1.0, ${left})`;

/**
 * The same along a line or a shape's outline, which shows more of it than
 * a point: it falls off faster, for about 0.8 of the color in all. Not a
 * lower opacity: a tight curve's segments overlap, and a halo that is
 * see-through at the line would add up there.
 */
export const lineGlowWgsl = (left: string): string => `pow(${glowWgsl(left)}, 1.6)`;

/** The gap between selected text and its halo, CSS pixels. */
const TEXT_GAP = 2;

/**
 * How strong the halo is round the rest of a cell while one of its
 * members is picked, and round all of a cell that is selected with no
 * member picked: this much of the halo's alpha.
 */
export const REST_GLOW = 0.25;

/** In a `Marks` array: the element takes the halo whole, or `REST_GLOW` of it. */
export const MARK_STRONG = 1;
export const MARK_FAINT = 2;

/**
 * Which elements of a drawing take the selection's halo: `'all'`, null
 * for none, or per element 0, `MARK_STRONG` or `MARK_FAINT`.
 */
export type Marks = 'all' | Uint8Array | null;

/**
 * The selection's halo round a text or a formula (tickets 2665, 2675),
 * a ring outside the text's own halo, or outside a gap where that is
 * narrower. Nothing of it is drawn within `gap`, so the letters and their
 * halo are as they are when not selected. `width` is the ring's outer
 * side; it fades from the gap to there.
 */
export function textRing(
  ownWidth: number | undefined,
  mark: SelectionHalo
): SelectionHalo & { gap: number } {
  const gap = Math.max(ownWidth ?? 0, TEXT_GAP);
  return { color: mark.color, gap, width: gap + mark.width };
}
