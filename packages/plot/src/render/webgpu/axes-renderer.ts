/**
 * WebGPU AxesRenderer — frame + gridlines + tick marks.
 *
 * Composed of three `LineRenderer` instances, each with its own
 * matrix/color/width. Together they reproduce the canvas-2D axes
 * visual via WebGPU draw calls.
 *
 *   - frame: 4 corners of the plot rect as a closed polyline; pixel
 *     space, drawn last so it sits on top of gridlines.
 *   - gridlines: one segment per tick (vertical for x ticks, horizontal
 *     for y ticks); data space, so they pan/zoom naturally with the
 *     plot's data → clip matrix.
 *   - tick marks: short stubs projecting *outside* the rect at each
 *     tick position; pixel space, but the tick *positions* depend on
 *     the viewport so they're rebuilt on viewport changes.
 *
 * Tick label rendering belongs in a separate module (webgpu-text);
 * this renderer only handles the line geometry.
 */

import { LineRenderer, pixelToClipMatrix } from './data-lines.js';
import type { Viewport, PlotRect } from '../viewport.js';
import { fittedTicks, tickLabel, type TickResult } from '../axes/ticks.js';
import { labelRoom, type AxisBand } from '../axes/layout.js';
import { fadeStart, fadedMinorLines, fadedTicks, groupByOpacity } from '../axes/grid-fade.js';
import { FadedLines, type FadedGroup } from './faded-lines.js';

export interface AxesRendererOptions {
  device: GPUDevice;
  format: GPUTextureFormat;
  /** Frame color (default: dark gray) */
  frameColor?: [number, number, number, number];
  /** Frame line width in CSS pixels (default: 1.0) */
  frameWidth?: number;
  /** Gridline color (default: very light gray) */
  gridColor?: [number, number, number, number];
  /** Gridline width (default: 1.0) */
  gridWidth?: number;
  /** Tick mark color (default: dark gray) */
  tickColor?: [number, number, number, number];
  /** Tick mark width (default: 1.0) */
  tickWidth?: number;
  /** Tick mark length in CSS pixels (default: 6) */
  tickLength?: number;
  /** Approximate target tick count along each axis (default: 8) */
  targetTickCount?: number;
}

export interface AxesTickInfo {
  x: TickResult;
  y: TickResult;
}

/** Line style the axes take from the plot style (ticket 0312). */
export interface AxesLineStyle {
  color: [number, number, number, number];
  width: number;
  visible: boolean;
}

/** Everything about the axes' lines that the plot style sets. */
export interface AxesStyle {
  major: AxesLineStyle;
  minor: AxesLineStyle & { subdivisions: number };
  axis: AxesLineStyle;
  frame: AxesLineStyle;
  ticks: AxesLineStyle & { length: number };
  /** A fixed major step per axis, null for the automatic ladder (ticket 1386). */
  step?: { x: number | null; y: number | null };
  /** Lines fade in and out with zoom over one octave of spacing (ticket 1412). */
  fade?: boolean;
}

/** The tick labels, as far as the ticks must make room for them (ticket 2458). */
export interface TickLabelMetrics {
  visible: boolean;
  size: number;
  measure: (text: string) => number;
}

/** Most minor gridlines drawn per axis; past this they would be a wash anyway. */
const MAX_MINOR_LINES = 1000;

export class AxesRenderer {
  private gridLines: LineRenderer;
  private minorGridLines: LineRenderer;
  private axisLines: LineRenderer;
  private tickMarks: LineRenderer;
  private frame: LineRenderer;
  private tickLength: number;
  private subdivisions = 5;
  private visible = { major: true, minor: false, axis: false, frame: true, ticks: true };
  private targetTickCount: number;
  private step: { x: number | null; y: number | null } = { x: null, y: null };
  /** the style's `grid-fade` (ticket 1412), and its part-opaque lines, built when first turned on. */
  private fade = false;
  private faded: { major: FadedLines; minor: FadedLines; ticks: FadedLines } | null = null;
  private labels: TickLabelMetrics | null = null;
  private makeLine: () => LineRenderer;
  private dpr?: number;
  /** Most recent tick results, exposed so a text renderer can label them. */
  lastTicks: AxesTickInfo = {
    x: { ticks: [], step: 1, precision: 0 },
    y: { ticks: [], step: 1, precision: 0 },
  };

  constructor(options: AxesRendererOptions) {
    const { device, format } = options;
    this.tickLength = options.tickLength ?? 6;
    this.targetTickCount = options.targetTickCount ?? 8;
    this.makeLine = () =>
      new LineRenderer({ device, format, join: 'bevel', cap: 'butt', blend: 'alpha' });

    // Gridlines are alpha-blended overlays — a dark low-alpha color
    // reads as a faint translucent grid that preserves the underlying
    // hue, instead of a near-white opaque bar that washes out colored
    // backgrounds (e.g. domain coloring).
    this.gridLines = new LineRenderer({
      device,
      format,
      color: options.gridColor ?? [0, 0, 0, 0.18],
      lineWidth: options.gridWidth ?? 1.0,
      join: 'bevel',
      cap: 'butt',
      blend: 'alpha',
    });
    // Built now, hidden by default, so a style that shows them creates
    // no pipeline (ticket 0312).
    this.minorGridLines = new LineRenderer({
      device,
      format,
      color: [0, 0, 0, 0.08],
      lineWidth: 1.0,
      join: 'bevel',
      cap: 'butt',
      blend: 'alpha',
    });
    this.axisLines = new LineRenderer({
      device,
      format,
      color: [0, 0, 0, 0.45],
      lineWidth: 1.0,
      join: 'bevel',
      cap: 'butt',
      blend: 'alpha',
    });
    this.tickMarks = new LineRenderer({
      device,
      format,
      color: options.tickColor ?? [0.27, 0.27, 0.27, 1],
      lineWidth: options.tickWidth ?? 1.0,
      join: 'bevel',
      cap: 'butt',
    });
    this.frame = new LineRenderer({
      device,
      format,
      color: options.frameColor ?? [0.27, 0.27, 0.27, 1],
      lineWidth: options.frameWidth ?? 1.0,
      join: 'miter',
      cap: 'butt',
    });
  }

  /**
   * Apply the plot style's line properties (ticket 0312): colors and
   * widths are uniform writes, visibility skips a draw, and tick length
   * and minor subdivisions take effect at the next `setViewport`. No
   * shader module or pipeline is built.
   */
  setStyle(style: AxesStyle): void {
    const apply = (r: LineRenderer, l: AxesLineStyle) => {
      r.setColor(...l.color);
      r.setLineWidth(l.width);
    };
    apply(this.gridLines, style.major);
    apply(this.minorGridLines, style.minor);
    apply(this.axisLines, style.axis);
    apply(this.frame, style.frame);
    apply(this.tickMarks, style.ticks);
    this.tickLength = style.ticks.length;
    this.subdivisions = style.minor.subdivisions;
    this.step = style.step ?? { x: null, y: null };
    this.fade = style.fade ?? false;
    if (this.fade && !this.faded) {
      // Built once, here and not on a view change: one fading family per
      // axis for the major lines and ticks, two for the minor ones.
      this.faded = {
        major: new FadedLines(this.makeLine),
        minor: new FadedLines(this.makeLine),
        ticks: new FadedLines(this.makeLine),
      };
      if (this.dpr !== undefined)
        for (const lines of Object.values(this.faded)) lines.setPixelRatio(this.dpr);
      this.faded.major.reserve(2);
      this.faded.ticks.reserve(2);
    }
    if (this.faded) {
      this.faded.major.setStyle(style.major.color, style.major.width);
      this.faded.minor.setStyle(style.minor.color, style.minor.width);
      this.faded.ticks.setStyle(style.ticks.color, style.ticks.width);
      if (this.fade && style.minor.visible) this.faded.minor.reserve(4);
    }
    this.visible = {
      major: style.major.visible,
      minor: style.minor.visible,
      axis: style.axis.visible,
      frame: style.frame.visible,
      ticks: style.ticks.visible && style.ticks.length > 0,
    };
  }

  /** The labels the ticks make room for; takes effect at the next `setViewport`. */
  setTickLabels(labels: TickLabelMetrics): void {
    this.labels = labels;
  }

  /** The widest of a tick set's labels, CSS px; 0 when none are drawn. */
  private widest(t: TickResult): number {
    const labels = this.labels;
    if (!labels?.visible) return 0;
    return t.ticks.reduce((w, v) => Math.max(w, labels.measure(tickLabel(t, v))), 0);
  }

  private room(axis: AxisBand, t: TickResult): number {
    return this.labels?.visible ? labelRoom(axis, this.widest(t), this.labels.size) : 0;
  }

  /** The spacing at which an axis's lines start to fade in. */
  private fadeStart(axis: AxisBand, range: readonly [number, number], lengthPx: number): number {
    return fadeStart(range, this.step[axis], lengthPx, t => this.room(axis, t));
  }

  /** One axis's ticks over a range drawn `lengthPx` long, with room for their labels. */
  private ticksFor(axis: AxisBand, range: readonly [number, number], lengthPx: number): TickResult {
    const step = this.step[axis];
    return this.fade
      ? fadedTicks(range, step, lengthPx, this.fadeStart(axis, range, lengthPx))
      : fittedTicks(range, step, lengthPx, this.targetTickCount, t => this.room(axis, t));
  }

  /** The widest y tick label over a range drawn `heightPx` tall, CSS px. */
  widestYLabel(range: readonly [number, number], heightPx: number): number {
    return this.widest(this.ticksFor('y', range, heightPx));
  }

  /** The tick length in effect, for label placement. */
  get tickLengthPx(): number {
    return this.visible.ticks ? this.tickLength : 0;
  }

  /** Device pixels per CSS pixel, of every line here. */
  setPixelRatio(dpr: number): void {
    this.dpr = dpr;
    const own = [this.gridLines, this.minorGridLines, this.axisLines, this.tickMarks, this.frame];
    for (const line of own) line.setPixelRatio(dpr);
    if (this.faded) for (const lines of Object.values(this.faded)) lines.setPixelRatio(dpr);
  }

  /**
   * Recompute axis geometry for the given viewport / plot rect / canvas
   * size. Generates fresh tick positions, rebuilds gridline + tick mark
   * vertex buffers, and updates the frame matrix.
   */
  setViewport(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): void {
    const xAll = this.ticksFor('x', viewport.xRange, rect.width);
    const yAll = this.ticksFor('y', viewport.yRange, rect.height);
    this.lastTicks = { x: xAll, y: yAll };
    // With fade (ticket 1412) the lines below are the opaque ones, and
    // `setFadedLines` draws the rest and the minor lines.
    const xT = this.fade ? opaqueTicks(xAll) : xAll;
    const yT = this.fade ? opaqueTicks(yAll) : yAll;

    // ----- Gridlines: data space -----
    // For each x-tick: vertical line from (tick, yLo) to (tick, yHi).
    // For each y-tick: horizontal line from (xLo, tick) to (xHi, tick).
    // Each pair starts a new segment (break before index 0, 2, 4, …).
    const gridXs: number[] = [];
    const gridYs: number[] = [];
    const gridBreaks: number[] = [];
    for (let i = 0; i < xT.ticks.length; i++) {
      gridBreaks.push(gridXs.length);
      gridXs.push(xT.ticks[i], xT.ticks[i]);
      gridYs.push(viewport.yRange[0], viewport.yRange[1]);
    }
    for (let i = 0; i < yT.ticks.length; i++) {
      gridBreaks.push(gridXs.length);
      gridXs.push(viewport.xRange[0], viewport.xRange[1]);
      gridYs.push(yT.ticks[i], yT.ticks[i]);
    }
    this.gridLines.setData(gridXs, gridYs, gridBreaks);
    this.gridLines.setViewport(viewport, rect, cssWidth, cssHeight);

    // ----- Minor gridlines: data space, between the major ones -----
    if (this.visible.minor && !this.fade) {
      const mXs: number[] = [];
      const mYs: number[] = [];
      const mBreaks: number[] = [];
      const minor = (range: [number, number], step: number, vertical: boolean) => {
        const sub = step / this.subdivisions;
        const k0 = Math.ceil(range[0] / sub);
        const k1 = Math.floor(range[1] / sub);
        if (!(sub > 0) || k1 - k0 > MAX_MINOR_LINES) return;
        // Counted: past 2^53 `k++` leaves `k` as it is (ticket 2572).
        for (let n = 0; n <= k1 - k0; n++) {
          const k = k0 + n;
          if (k % this.subdivisions === 0) continue; // a major line
          const v = k * sub;
          mBreaks.push(mXs.length);
          if (vertical) {
            mXs.push(v, v);
            mYs.push(viewport.yRange[0], viewport.yRange[1]);
          } else {
            mXs.push(viewport.xRange[0], viewport.xRange[1]);
            mYs.push(v, v);
          }
        }
      };
      minor(viewport.xRange, xT.step, true);
      minor(viewport.yRange, yT.step, false);
      this.minorGridLines.setData(mXs, mYs, mBreaks);
      this.minorGridLines.setViewport(viewport, rect, cssWidth, cssHeight);
    }

    // ----- Axis lines: x = 0 and y = 0, data space -----
    if (this.visible.axis) {
      const aXs: number[] = [];
      const aYs: number[] = [];
      const aBreaks: number[] = [];
      if (viewport.xRange[0] <= 0 && 0 <= viewport.xRange[1]) {
        aBreaks.push(aXs.length);
        aXs.push(0, 0);
        aYs.push(viewport.yRange[0], viewport.yRange[1]);
      }
      if (viewport.yRange[0] <= 0 && 0 <= viewport.yRange[1]) {
        aBreaks.push(aXs.length);
        aXs.push(viewport.xRange[0], viewport.xRange[1]);
        aYs.push(0, 0);
      }
      this.axisLines.setData(aXs, aYs, aBreaks);
      this.axisLines.setViewport(viewport, rect, cssWidth, cssHeight);
    }

    // ----- Tick marks: pixel space -----
    // For each x-tick: short vertical stub at the bottom edge of the rect.
    // For each y-tick: short horizontal stub at the left edge.
    const tickPx: number[] = [];
    const tickPy: number[] = [];
    const tickBreaks: number[] = [];
    const xWidth = viewport.xRange[1] - viewport.xRange[0];
    const yHeight = viewport.yRange[1] - viewport.yRange[0];
    const bottomY = rect.y + rect.height;
    const leftX = rect.x;
    for (let i = 0; i < xT.ticks.length; i++) {
      const dataX = xT.ticks[i];
      const px = rect.x + ((dataX - viewport.xRange[0]) / xWidth) * rect.width;
      tickBreaks.push(tickPx.length);
      tickPx.push(px, px);
      tickPy.push(bottomY, bottomY + this.tickLength);
    }
    for (let i = 0; i < yT.ticks.length; i++) {
      const dataY = yT.ticks[i];
      const py = bottomY - ((dataY - viewport.yRange[0]) / yHeight) * rect.height;
      tickBreaks.push(tickPx.length);
      tickPx.push(leftX - this.tickLength, leftX);
      tickPy.push(py, py);
    }
    const pixelMat = pixelToClipMatrix(cssWidth, cssHeight);
    this.tickMarks.setData(tickPx, tickPy, tickBreaks);
    this.tickMarks.setMatrix(pixelMat);

    // ----- Frame: pixel space, closed loop -----
    const x0 = rect.x;
    const y0 = rect.y;
    const x1 = rect.x + rect.width;
    const y1 = rect.y + rect.height;
    this.frame.setData([x0, x1, x1, x0, x0], [y0, y0, y1, y1, y0]);
    this.frame.setMatrix(pixelMat);

    if (this.fade) this.setFadedLines(viewport, rect, cssWidth, cssHeight, xAll, yAll);
  }

  /**
   * The fade's part-opaque lines (ticket 1412): major gridlines and tick
   * marks below opacity 1, grouped by opacity, and the minor lines (the
   * opaque ones on `minorGridLines`, the rest grouped).
   */
  private setFadedLines(
    viewport: Viewport,
    rect: PlotRect,
    cssWidth: number,
    cssHeight: number,
    xT: TickResult,
    yT: TickResult
  ): void {
    const faded = this.faded;
    if (!faded) return;
    const [xLo, xHi] = viewport.xRange;
    const [yLo, yHi] = viewport.yRange;
    type Line = { v: number; o: number; vertical: boolean };
    const linesOf = (values: readonly number[], opacity: readonly number[], vertical: boolean) =>
      values.map((v, i): Line => ({ v, o: opacity[i], vertical }));
    const dataSegments = (lines: readonly Line[], opacity: number): FadedGroup => {
      const g: FadedGroup = { opacity, xs: [], ys: [], breaks: [] };
      for (const l of lines) {
        g.breaks.push(g.xs.length);
        g.xs.push(...(l.vertical ? [l.v, l.v] : [xLo, xHi]));
        g.ys.push(...(l.vertical ? [yLo, yHi] : [l.v, l.v]));
      }
      return g;
    };
    const inData = (r: LineRenderer) => r.setViewport(viewport, rect, cssWidth, cssHeight);

    const major = groupByOpacity(
      [...linesOf(xT.ticks, xT.opacity ?? [], true), ...linesOf(yT.ticks, yT.opacity ?? [], false)],
      l => l.o
    );
    faded.major.set(
      major.partial.map(p => dataSegments(p.items, p.opacity)),
      inData
    );

    // Tick marks: pixel space, as in `setViewport`.
    const bottomY = rect.y + rect.height;
    const tickSegments = (lines: readonly Line[], opacity: number): FadedGroup => {
      const g: FadedGroup = { opacity, xs: [], ys: [], breaks: [] };
      for (const l of lines) {
        g.breaks.push(g.xs.length);
        if (l.vertical) {
          const px = rect.x + ((l.v - xLo) / (xHi - xLo)) * rect.width;
          g.xs.push(px, px);
          g.ys.push(bottomY, bottomY + this.tickLength);
        } else {
          const py = bottomY - ((l.v - yLo) / (yHi - yLo)) * rect.height;
          g.xs.push(rect.x - this.tickLength, rect.x);
          g.ys.push(py, py);
        }
      }
      return g;
    };
    const pixelMat = pixelToClipMatrix(cssWidth, cssHeight);
    faded.ticks.set(
      major.partial.map(p => tickSegments(p.items, p.opacity)),
      r => r.setMatrix(pixelMat)
    );

    if (!this.visible.minor) {
      faded.minor.clear();
      return;
    }
    const minorLines = (axis: AxisBand, range: [number, number], lengthPx: number) =>
      fadedMinorLines(
        range,
        this.step[axis],
        lengthPx,
        this.subdivisions,
        this.fadeStart(axis, range, lengthPx)
      );
    const mx = minorLines('x', viewport.xRange, rect.width);
    const my = minorLines('y', viewport.yRange, rect.height);
    const minor = groupByOpacity(
      [...linesOf(mx.values, mx.opacity, true), ...linesOf(my.values, my.opacity, false)],
      l => l.o
    );
    const opaque = dataSegments(minor.opaque, 1);
    this.minorGridLines.setData(opaque.xs, opaque.ys, opaque.breaks);
    inData(this.minorGridLines);
    faded.minor.set(
      minor.partial.map(p => dataSegments(p.items, p.opacity)),
      inData
    );
  }

  /**
   * Draw the background layer: gridlines + tick marks.
   * Call this *before* drawing the data so gridlines sit underneath.
   */
  drawBackground(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    const faded = this.fade ? this.faded : null;
    if (this.visible.minor) this.minorGridLines.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.minor) faded?.minor.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.major) this.gridLines.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.major) faded?.major.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.axis) this.axisLines.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.ticks) this.tickMarks.draw(pass, canvasPxWidth, canvasPxHeight);
    if (this.visible.ticks) faded?.ticks.draw(pass, canvasPxWidth, canvasPxHeight);
  }

  /**
   * Draw the foreground layer: the frame.
   * Call this *after* the data line so the frame sits crisply on top.
   */
  drawForeground(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    if (this.visible.frame) this.frame.draw(pass, canvasPxWidth, canvasPxHeight);
  }

  /**
   * Convenience: background + foreground in one call. Use this when
   * there's no data layer to sandwich between them.
   */
  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    this.drawBackground(pass, canvasPxWidth, canvasPxHeight);
    this.drawForeground(pass, canvasPxWidth, canvasPxHeight);
  }

  destroy(): void {
    this.gridLines.destroy();
    this.minorGridLines.destroy();
    this.axisLines.destroy();
    this.tickMarks.destroy();
    this.frame.destroy();
    this.faded?.major.destroy();
    this.faded?.minor.destroy();
    this.faded?.ticks.destroy();
  }
}

/** A faded tick set's opaque ticks only (ticket 1412): what the base renderers draw. */
function opaqueTicks(t: TickResult): TickResult {
  if (!t.opacity) return t;
  return { ...t, ticks: t.ticks.filter((_, i) => t.opacity![i] >= 1) };
}
