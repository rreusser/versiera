/**
 * The plot rect's margins from the axis text (ticket 0451). Tick labels
 * draw in the gutters between the plot rect and the canvas edge, so the
 * gutters grow with the label size: a larger `text-scale` moves the plot
 * rect in instead of clipping its labels.
 *
 * The left gutter is sized for a label of about five characters
 * ("-0.25", "1000") at the label size, whatever the ticks in view, so the
 * plot rect stays put as the reader pans. Only a wider label, which would
 * be cut, moves it: `leftMarginFor` (ticket 2458).
 */

import type { ViewMargins } from '../view.js';
import type { PlotRect } from '../viewport.js';

export interface AxisTextMetrics {
  /** The tick label size drawn, in CSS pixels (style size × text scale). */
  labelSize: number;
  /** Whether tick labels are drawn. */
  labelsVisible: boolean;
  /** Tick mark length in effect (0 when ticks are hidden), CSS pixels. */
  tickLength: number;
  /** Whether the axis labels are drawn (ticket 1387); they take a row of their own. */
  axisLabels?: boolean;
}

/** Between a tick mark and its label, CSS pixels (as `axes-layer.ts` places them). */
export const LABEL_GAP = 4;
/** No margin is smaller than this, so the frame's corners stay clear of the edge. */
const MIN_MARGIN = 12;
/** A y label's width allowance, in ems. */
const Y_LABEL_EMS = 3.4;
/** An x label's height allowance (the label box with its descender room), in ems. */
const X_LABEL_EMS = 1.2;

export function axisMargins({
  labelSize,
  labelsVisible,
  tickLength,
  axisLabels,
}: AxisTextMetrics): ViewMargins {
  const size = labelsVisible ? labelSize : 0;
  const outside = tickLength + LABEL_GAP;
  if (axisLabels) {
    // Ticket 1387: the margins grow by the axis labels' rows only.
    const rows = axisLabelRows({ labelSize, labelsVisible, tickLength });
    return {
      left: Math.max(MIN_MARGIN, Math.ceil(outside + Y_LABEL_EMS * size)),
      bottom: Math.max(MIN_MARGIN, Math.ceil(rows.xBottom + LABEL_GAP)),
      top: Math.max(MIN_MARGIN, Math.ceil(rows.yTop + LABEL_GAP)),
      right: Math.max(MIN_MARGIN, Math.ceil(size)),
    };
  }
  return {
    left: Math.max(MIN_MARGIN, Math.ceil(outside + Y_LABEL_EMS * size)),
    // The x labels' box, then the same gap again below it.
    bottom: Math.max(MIN_MARGIN, Math.ceil(outside + X_LABEL_EMS * size + LABEL_GAP)),
    // Half a y label rises above the top tick; half an x label passes the right one.
    top: Math.max(MIN_MARGIN, Math.ceil(0.6 * size + LABEL_GAP)),
    right: Math.max(MIN_MARGIN, Math.ceil(size)),
  };
}

/**
 * The left gutter for y labels `widest` CSS px wide (ticket 2458):
 * `base`, the usual one, when they fit it; else one that fits them, in
 * whole ems so that it seldom moves as labels come and go, and at most
 * half the canvas.
 */
export function leftMarginFor(
  base: number,
  widest: number,
  { labelSize, labelsVisible, tickLength }: AxisTextMetrics,
  cssWidth: number
): number {
  const outside = tickLength + LABEL_GAP;
  if (!labelsVisible || outside + widest <= base) return base;
  const wide = Math.ceil(outside + Math.ceil(widest / labelSize) * labelSize);
  return Math.max(base, Math.min(wide, Math.floor(cssWidth / 2)));
}

/** Between two x tick labels, and from one y tick label's middle to the next, in ems. */
const X_LABEL_SPACE_EMS = 0.4;
const Y_LABEL_PITCH_EMS = 1.25;

/**
 * The spacing two ticks need for their labels, `widest` CSS px wide. An x
 * label's includes how far `xLabelMiddle` may move the last one toward its
 * neighbor: what half of it has past the right margin, an em.
 */
export function labelRoom(axis: AxisBand, widest: number, labelSize: number): number {
  if (axis === 'y') return Y_LABEL_PITCH_EMS * labelSize;
  return widest + X_LABEL_SPACE_EMS * labelSize + Math.max(0, widest / 2 - labelSize);
}

/**
 * The middle of an x tick label at `px`: there, or moved in just enough
 * that the canvas's edge does not cut it (ticket 2458).
 */
export function xLabelMiddle(px: number, width: number, cssWidth: number): number {
  return Math.max(width / 2, Math.min(cssWidth - width / 2, px));
}

// ---- axis labels (ticket 1387) ----

/** An axis label's box height (as an x tick label's), in ems of the label size. */
const AXIS_LABEL_EMS = 1.2;

/**
 * Where the axis labels' rows sit, in CSS pixels from the frame edge they
 * belong to, outward. The x label's row is below the x tick labels' row
 * (`xCenter` its middle, `xBottom` its far edge, both below the frame's
 * bottom); the y label's row is above the half of the top y tick label
 * that rises past the frame (`yCenter`, `yTop`, both above the frame's
 * top). The tick labels' own boxes are the ones `axisMargins` allows for,
 * so the rows never meet them; everything scales with the label size, so
 * neither does any `text-scale`.
 */
export function axisLabelRows({ labelSize, labelsVisible, tickLength }: AxisTextMetrics): {
  xCenter: number;
  xBottom: number;
  yCenter: number;
  yTop: number;
} {
  const label = AXIS_LABEL_EMS * labelSize;
  // Below the frame: tick marks, the gap, the tick labels' box and the gap again.
  const xStart = labelsVisible
    ? tickLength + LABEL_GAP + X_LABEL_EMS * labelSize + LABEL_GAP
    : tickLength + LABEL_GAP;
  // Above the frame: half the top tick label (as `axisMargins` allows), then the gap.
  const yStart = (labelsVisible ? 0.6 * labelSize : 0) + LABEL_GAP;
  return {
    xCenter: xStart + label / 2,
    xBottom: xStart + label,
    yCenter: yStart + label / 2,
    yTop: yStart + label,
  };
}

/** One axis label as drawn: its box's anchor, CSS pixels, vertically centered there. */
export interface AxisLabelPlace {
  /** The left edge of the label's box. */
  left: number;
  /** The middle of its row. */
  middle: number;
}

/**
 * Where each axis label goes (ticket 1387, Observable Plot's convention:
 * no rotated text, no centered title). The x label ends at the frame's
 * right edge, in its row below the x tick labels. The y label is in its
 * row above the frame, flush right with the y tick labels' column when it
 * fits that column, else moved left as far as the column starts, and past
 * that it runs right over the top margin (never off the canvas's left
 * edge). `width` is each label's drawn width, CSS pixels.
 */
export function axisLabelPlaces(
  rect: PlotRect,
  metrics: AxisTextMetrics,
  width: { x: number; y: number }
): { x: AxisLabelPlace; y: AxisLabelPlace } {
  const rows = axisLabelRows(metrics);
  const size = metrics.labelsVisible ? metrics.labelSize : 0;
  const columnRight = rect.x - metrics.tickLength - LABEL_GAP;
  const columnLeft = Math.max(0, columnRight - Y_LABEL_EMS * size);
  return {
    x: { left: rect.x + rect.width - width.x, middle: rect.y + rect.height + rows.xCenter },
    y: {
      left: Math.max(columnLeft, Math.min(columnRight, Math.max(0, columnRight - width.y))),
      middle: rect.y - rows.yCenter,
    },
  };
}

/** Which way an axis label's arrow points: the way values grow on screen. */
export type ArrowDirection = 'right' | 'left' | 'up' | 'down';

/** The arrow for an axis: a reversed range flips it. */
export function axisArrow(axis: AxisBand, range: readonly [number, number]): ArrowDirection {
  const growing = range[1] >= range[0];
  if (axis === 'x') return growing ? 'right' : 'left';
  return growing ? 'up' : 'down';
}

/**
 * Whether the arrow comes before the text: `↑ y` and `↓ y`, `x →` and
 * `← x`, so the arrow is at the end values grow toward.
 */
export function arrowFirst(axis: AxisBand, range: readonly [number, number]): boolean {
  return axis === 'y' || range[1] < range[0];
}

/** An arrow's box width, and the gap between it and the text, in ems of the label size. */
const ARROW_EMS = { horizontal: 0.8, vertical: 0.55, gap: 0.3 };

/** The width an axis label's arrow takes beside its text, gap included, CSS pixels. */
export function arrowAdvance(direction: ArrowDirection, size: number): number {
  const box =
    direction === 'left' || direction === 'right' ? ARROW_EMS.horizontal : ARROW_EMS.vertical;
  return (box + ARROW_EMS.gap) * size;
}

/**
 * An axis label's arrow as lines (the label font has no arrow glyphs):
 * a shaft and a two-stroke head in the box that starts at `left`,
 * centered on `middle`, CSS pixels. `xs`/`ys` are polylines that start at
 * each `breaks` index; `width` is the stroke width.
 */
export function arrowPath(
  direction: ArrowDirection,
  left: number,
  middle: number,
  size: number
): { xs: number[]; ys: number[]; breaks: number[]; width: number } {
  const head = 0.25 * size;
  const width = Math.max(1, size / 13);
  if (direction === 'left' || direction === 'right') {
    const a = left;
    const b = left + ARROW_EMS.horizontal * size;
    const [tail, tip, back] = direction === 'right' ? [a, b, b - head] : [b, a, a + head];
    return {
      xs: [tail, tip, back, tip, back],
      ys: [middle, middle, middle - head, middle, middle + head],
      breaks: [0, 2],
      width,
    };
  }
  const x = left + (ARROW_EMS.vertical * size) / 2;
  const half = 0.36 * size;
  const sign = direction === 'up' ? -1 : 1; // screen y grows down
  const tip = middle + sign * half;
  const back = tip - sign * head;
  return {
    xs: [x, x, x - head, x, x + head],
    ys: [middle - sign * half, tip, back, tip, back],
    breaks: [0, 2],
    width,
  };
}

/**
 * A label written `$…$` is TeX (D35): its source without the dollars. A
 * label that mixes text and math, `$t$ (s)`, is TeX too, its text parts
 * as `\text{…}` (ticket 2223). A math span is `$…$` whose first and last
 * characters are not spaces, as in pandoc, so `cost in $ and $` stays
 * plain. Anything else, a lone `$` or `$$` included, is plain text:
 * undefined.
 */
export function texOfLabel(text: string): string | undefined {
  const trimmed = text.trim();
  const whole = /^\$([^$]+)\$$/.exec(trimmed);
  if (whole) return whole[1];
  const span = /\$([^$\s](?:[^$]*[^$\s])?)\$/g;
  const parts: string[] = [];
  let at = 0;
  for (let m = span.exec(trimmed); m; m = span.exec(trimmed)) {
    if (m.index > at) parts.push(texText(trimmed.slice(at, m.index)));
    parts.push(m[1]);
    at = m.index + m[0].length;
  }
  if (parts.length === 0) return undefined;
  if (at < trimmed.length) parts.push(texText(trimmed.slice(at)));
  return parts.join('');
}

/** Plain text inside TeX math: `\text{…}` with TeX's special characters escaped. */
function texText(s: string): string {
  const escaped = s.replace(/[\\{}%#&_^~$]/g, c =>
    c === '\\'
      ? '\\textbackslash{}'
      : c === '~'
        ? '\\textasciitilde{}'
        : c === '^'
          ? '\\textasciicircum{}'
          : `\\${c}`
  );
  return `\\text{${escaped}}`;
}

/**
 * Whether the axis labels are drawn. `visible: false` hides them;
 * otherwise they are drawn when the definition names the axes
 * (`view.axes` written) or gives a style `axis-label-` key, so a definition
 * that does neither looks as it did before axis labels (ticket 1387).
 */
export function axisLabelsShown(options: {
  visible: boolean;
  viewAxesWritten: boolean;
  styleWritten: boolean;
}): boolean {
  return options.visible && (options.viewAxesWritten || options.styleWritten);
}

// ---- axis bands (ticket 0452) ----

/** An axis whose band the pointer is over: drag pans it alone, shift-drag scales it. */
export type AxisBand = 'x' | 'y';

/**
 * How far a band reaches into the plot rect past its frame edge, CSS
 * pixels, so a press just inside the frame still takes the axis.
 */
export const AXIS_BAND_INSET = 6;

/**
 * The axis band under a canvas point, or null. The bands are the
 * gutters the tick labels draw in: below the plot rect for x, left of
 * it for y, each as long as the plot rect's side and reaching
 * `AXIS_BAND_INSET` into it. Their depth is the axis margin, which
 * `axisMargins` sizes from the label size, so they grow with the text.
 * An axis line drawn through the middle of the plot (x = 0 or y = 0)
 * has no band: a drag there pans the plot. Where the bands meet, by the
 * bottom-left corner of the frame, x wins.
 */
export function axisBandAt(
  px: number,
  py: number,
  rect: PlotRect,
  cssWidth: number,
  cssHeight: number
): AxisBand | null {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (px >= rect.x && px <= Math.min(right, cssWidth) && py >= bottom - AXIS_BAND_INSET) {
    return py <= cssHeight ? 'x' : null;
  }
  if (py >= rect.y && py <= bottom && px >= 0 && px <= rect.x + AXIS_BAND_INSET) return 'y';
  return null;
}

/** A band's rectangle as drawn for the hover highlight: the gutter beside the frame. */
export function axisBandRect(
  axis: AxisBand,
  rect: PlotRect,
  cssWidth: number,
  cssHeight: number
): PlotRect {
  const bottom = rect.y + rect.height;
  return axis === 'x'
    ? {
        x: rect.x,
        y: bottom,
        width: Math.min(rect.width, cssWidth - rect.x),
        height: cssHeight - bottom,
      }
    : { x: 0, y: rect.y, width: rect.x, height: rect.height };
}
