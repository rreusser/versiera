/** One glyph or rule: line segments and their bounding box, in em. */
export interface TexOutlinePart {
  /** x0, y0, x1, y1 per segment, closed contours, nonzero winding. */
  segments: Float32Array;
  /** xmin, ymin, xmax, ymax. */
  bbox: readonly [number, number, number, number];
}

/**
 * Something a formula typeset but is not drawn as written: a color, since
 * an outline is drawn in the label's one color (ticket 0731).
 */
export interface TexOutlineWarning {
  /** The TeX command, e.g. `\colorbox`; the plot points at it in the cell. */
  command: string;
  message: string;
}

/** A typeset formula, in em units, y up, baseline-left at the origin. */
export interface TexOutline {
  parts: readonly TexOutlinePart[];
  /** Advance width, height above and depth below the baseline, in em. */
  width: number;
  ascent: number;
  descent: number;
  /** Reported as warning diagnostics on the cell (D28, ticket 0731). */
  warnings?: readonly TexOutlineWarning[];
}

/** A formula that did not typeset; `error` is the typesetter's message (D28). */
export interface TexTypesetError {
  error: string;
}

/**
 * What the plot needs from a TeX typesetter (D35 X2, X4; ticket 0471).
 *
 * The plot draws TeX from outlines and never typesets: a host passes a
 * typesetter, such as `createTexTypesetter()` from the opt-in package
 * `@versiera/tex`, which lazily loads KaTeX. These types are what the
 * outline renderer (ticket 0472) reads, so plot does not depend on that
 * package; `@versiera/tex`'s tests check its typesetter matches them.
 * (Types only, and no file comment, so the emitted `.js` is empty.)
 */
export interface TexTypesetter {
  typeset(src: string): Promise<TexOutline | TexTypesetError>;
}
