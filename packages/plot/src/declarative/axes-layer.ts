/**
 * Built-in axes layer — gridlines + tick marks + frame + tick labels.
 *
 * Always present in a Plot (configurable on/off via `spec.axes` once
 * that lands; unconditional today). Subscribes to View changes and
 * rebuilds tick labels when the visible tick set changes.
 *
 * This layer absorbs the ~40 lines of `rebuildTickLabels` boilerplate
 * that every hand-written WebGPU demo used to carry.
 */

import { latexName } from '@versiera/core';
import { AxesRenderer } from '../render/webgpu/axes-renderer.js';
import { tickLabel } from '../render/axes/ticks.js';
import type { TextSpan } from '../render/webgpu/text-renderer.js';
import type { View } from '../render/view.js';
import type { Layer, FrameContext, PlotServices } from './layer.js';
import { ZOrder } from './layer.js';
import { PLOT_LABEL_SIZE, type ResolvedStyle } from './theme.js';
import {
  LABEL_GAP,
  arrowAdvance,
  arrowFirst,
  arrowPath,
  axisArrow,
  axisLabelPlaces,
  xLabelMiddle,
  type ArrowDirection,
  texOfLabel,
  type AxisBand,
} from '../render/axes/layout.js';
import { OutlineRenderer, type OutlineItem } from '../render/webgpu/outline-renderer.js';
import { pixelToClipMatrix } from '../render/viewport.js';
import { LineRenderer } from '../render/webgpu/data-lines.js';
import type { TexOutline } from '../render/tex-outline.js';

/**
 * The axis labels the plot asks for (ticket 1387): whether they draw, and
 * each axis's text (the style's `axis-label-x`, `axis-label-y`, else the `view.axes` name).
 */
export interface AxisLabelsState {
  shown: boolean;
  text: { x: string; y: string };
}

/**
 * An axis's default label, its `view.axes` name (ticket 1414): with a
 * typesetter, TeX for the name as the LaTeX target prints it (`latexName`:
 * italic `t`, `\theta`, `x_{1}`, `\mathtt{…}` for any other multi-letter
 * name, ticket 1397); without one, the name as plain upright text (the
 * label font has no italic, and no diagnostic: the definition wrote no TeX).
 */
export function defaultAxisLabel(name: string, typeset: boolean): string {
  return typeset ? `$${latexName(name)}$` : name;
}

/** A label written `$…$` that did not typeset: drawn as plain text, reported (D28). */
export interface AxisLabelProblem {
  axis: AxisBand;
  message: string;
}

/** Tick labels as the style sets them (ticket 0312). */
type LabelStyle = ResolvedStyle['labels'];

/** Before a style is set: the light theme's labels. */
const DEFAULT_LABELS: LabelStyle = {
  color: [0.27, 0.27, 0.27, 1],
  size: PLOT_LABEL_SIZE,
  visible: true,
  halo: { color: [1, 1, 1, 1], width: 0 },
};

/**
 * Splits the AxesRenderer + label spans into two logical layers under
 * the hood: a background layer (gridlines, tick marks) and a foreground
 * layer (frame, labels). The Plot orchestrates both.
 */
export class AxesBackgroundLayer implements Layer {
  readonly clipToPlotRect = false;
  readonly zOrder = ZOrder.AxesBackground;

  private axes: AxesRenderer;
  private services: PlotServices;

  constructor(services: PlotServices) {
    this.services = services;
    this.axes = new AxesRenderer({
      device: services.device,
      format: services.format,
    });
  }

  setView(view: View): void {
    this.axes.setPixelRatio(view.dpr);
    this.axes.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
  }

  /** Plot style (ticket 0312): uniform writes and visibility, no new pipeline. */
  setStyle(style: ResolvedStyle): void {
    this.axes.setStyle({
      major: style.grid.major,
      minor: style.grid.minor,
      step: style.grid.step,
      fade: style.grid.fade,
      axis: style.axis,
      frame: style.frame,
      ticks: style.ticks,
    });
    const { size, visible } = style.labels;
    const text = this.services.text;
    this.axes.setTickLabels({
      size,
      visible: visible && !!text,
      measure: s => text?.measureText(s, size).width ?? 0,
    });
  }

  /** Built-in chrome doesn't take per-cell updates. */
  update(): void {}

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.axes.drawBackground(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  destroy(): void {
    this.axes.destroy();
  }

  /** Used by the foreground layer to read the tick set without recomputing. */
  get inner(): AxesRenderer {
    return this.axes;
  }
}

export class AxesForegroundLayer implements Layer {
  readonly clipToPlotRect = false;
  readonly zOrder = ZOrder.AxesForeground;

  private background: AxesBackgroundLayer;
  private services: PlotServices;
  private xLabelSpans: TextSpan[] = [];
  private yLabelSpans: TextSpan[] = [];
  private lastView: View | null = null;
  private labels: LabelStyle = DEFAULT_LABELS;
  private axisLabelState: AxisLabelsState = { shown: false, text: { x: '', y: '' } };
  private axisLabelSpans: TextSpan[] = [];
  /** Typeset axis labels by TeX source; null for one that did not typeset. */
  private texOutlines = new Map<string, TexOutline | null>();
  private texErrors = new Map<string, string>();
  private texInFlight = new Set<string>();
  private outlines: OutlineRenderer | null = null;
  /** The labels' arrows, drawn as lines: the label font has no arrow glyphs. */
  private arrows: LineRenderer | null = null;
  /** The arrows' halo (ticket 1414): the same lines, wider, in the halo color, drawn first. */
  private arrowHalos: LineRenderer | null = null;
  private destroyed = false;
  /** What is drawn for each axis label, as plain text or TeX source. Read by tests. */
  drawnAxisLabels: {
    axis: AxisBand;
    text: string;
    tex: boolean;
    arrow: ArrowDirection;
    left: number;
    middle: number;
  }[] = [];
  /** Called when a TeX label lands (draw again) or fails to typeset (report it). */
  onAxisLabels: ((problems: AxisLabelProblem[]) => void) | null = null;

  constructor(services: PlotServices, background: AxesBackgroundLayer) {
    this.services = services;
    this.background = background;
  }

  setView(view: View): void {
    this.lastView = view;
    this.rebuildTickLabels(view);
    this.rebuildAxisLabels(view);
  }

  /** The axis labels to draw (ticket 1387); placed at the next view, or now. */
  setAxisLabels(state: AxisLabelsState): void {
    this.axisLabelState = { shown: state.shown, text: { ...state.text } };
    if (this.lastView) this.rebuildAxisLabels(this.lastView);
  }

  /** While a TeX axis label is being typeset. */
  busy(): boolean {
    return !this.destroyed && this.texInFlight.size > 0;
  }

  /**
   * Tick label style (ticket 0312). Color, size and halo are span
   * vertex data, so no pipeline is built; the spans are rebuilt at the
   * next `setView` with the new placement.
   */
  setStyle(style: ResolvedStyle): void {
    this.labels = style.labels;
    for (const s of [...this.xLabelSpans, ...this.yLabelSpans]) {
      s.setColor(style.labels.color);
      s.setStrokeColor(style.labels.halo.color);
      s.setStrokeWidth(style.labels.halo.width);
      s.setFontSize(style.labels.size);
    }
    for (const s of this.axisLabelSpans) {
      s.setColor(style.labels.color);
      s.setStrokeColor(style.labels.halo.color);
      s.setStrokeWidth(style.labels.halo.width);
      s.setFontSize(style.labels.size);
    }
    if (this.lastView) {
      this.rebuildTickLabels(this.lastView);
      this.rebuildAxisLabels(this.lastView);
    }
  }

  update(): void {}

  /**
   * Every halo before every fill (ticket 1414): the arrows' and the TeX
   * labels' halos, then the text (each span's halo under the fills), then
   * the arrows and the TeX labels, so no halo covers a neighbor's ink.
   */
  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.background.inner.drawForeground(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    const labeled = this.drawnAxisLabels.length > 0;
    const outlines = this.outlines && this.drawnAxisLabels.some(l => l.tex) ? this.outlines : null;
    const outlineFrame = {
      matrix: pixelToClipMatrix(frame.cssWidth, frame.cssHeight),
      cssWidth: frame.cssWidth,
      cssHeight: frame.cssHeight,
      dpr: frame.dpr,
    };
    if (this.arrowHalos && labeled && this.haloed()) {
      this.arrowHalos.setPixelRatio(frame.dpr);
      this.arrowHalos.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    }
    outlines?.draw(pass, outlineFrame, 'halo');
    if (this.services.text) {
      this.services.text.draw(
        pass,
        [frame.cssWidth, frame.cssHeight],
        [frame.canvasPxWidth, frame.canvasPxHeight]
      );
    }
    if (this.arrows && labeled) {
      this.arrows.setPixelRatio(frame.dpr);
      this.arrows.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    }
    outlines?.draw(pass, outlineFrame, 'fill');
  }

  /** Whether the labels have a halo: a width and a color that is not transparent. */
  private haloed(): boolean {
    return this.labels.halo.width > 0 && this.labels.halo.color[3] > 0;
  }

  destroy(): void {
    this.destroyed = true;
    for (const s of this.xLabelSpans) s.destroy();
    for (const s of this.yLabelSpans) s.destroy();
    for (const s of this.axisLabelSpans) s.destroy();
    this.xLabelSpans = [];
    this.yLabelSpans = [];
    this.axisLabelSpans = [];
    this.outlines?.destroy();
    this.outlines = null;
    this.arrows?.destroy();
    this.arrows = null;
    this.arrowHalos?.destroy();
    this.arrowHalos = null;
  }

  /**
   * The axes' names (ticket 1387): `↑ y` above the y tick labels and
   * `x →` below the x ones, in the tick labels' color, size and halo.
   * Where they go is `axisLabelPlaces`; a `$…$` label is typeset by the
   * host's typesetter (D35) and drawn from its outline, beside a plain
   * arrow. The plot reports a `$…$` label without a typesetter.
   */
  private rebuildAxisLabels(view: View): void {
    for (const s of this.axisLabelSpans) s.destroy();
    this.axisLabelSpans = [];
    this.drawnAxisLabels = [];
    const state = this.axisLabelState;
    if (!state.shown) {
      this.outlines?.setItems([]);
      this.arrows?.setData([], [], []);
      this.arrowHalos?.setData([], [], []);
      return;
    }
    const text = this.services.text;
    const labels = this.labels;
    const size = labels.size;
    const measure = (s: string): number =>
      text?.measureText(s, size).width ?? 0.6 * size * [...s].length;
    const typesetter = this.services.tex ?? null;
    const ranges = { x: view.viewport.xRange, y: view.viewport.yRange };

    // Each axis's text: plain, or a typeset outline; null while typesetting.
    type Run = { plain: string } | { tex: string; outline: TexOutline };
    const runs = {} as Record<AxisBand, Run | null>;
    const widths = { x: 0, y: 0 };
    for (const axis of ['x', 'y'] as const) {
      const tex = texOfLabel(state.text[axis]);
      let run: Run | null = { plain: tex ?? state.text[axis] };
      if (tex !== undefined && typesetter) {
        const outline = this.texOutlines.get(tex);
        if (outline === undefined) {
          this.typeset(tex);
          run = null; // drawn when it lands
        } else if (outline !== null) {
          run = { tex, outline };
        }
      }
      // Without a typesetter, or when it failed, a `$…$` label is its source as plain text.
      runs[axis] = run;
      if (run === null) continue;
      const textWidth = 'plain' in run ? measure(run.plain) : run.outline.width * size;
      widths[axis] = textWidth + arrowAdvance(axisArrow(axis, ranges[axis]), size);
    }

    const places = axisLabelPlaces(
      view.plotRect,
      {
        labelSize: size,
        labelsVisible: labels.visible,
        tickLength: this.background.inner.tickLengthPx,
      },
      widths
    );
    const items: OutlineItem[] = [];
    const xs: number[] = [];
    const ys: number[] = [];
    const breaks: number[] = [];
    let strokeWidth = 1;
    for (const axis of ['x', 'y'] as const) {
      const run = runs[axis];
      if (!run) continue;
      const { left, middle } = places[axis];
      const direction = axisArrow(axis, ranges[axis]);
      const advance = arrowAdvance(direction, size);
      const first = arrowFirst(axis, ranges[axis]);
      const textLeft = first ? left + advance : left;
      const arrowLeft = first ? left : left + widths[axis] - advance + 0.3 * size;
      const path = arrowPath(direction, arrowLeft, middle, size);
      for (const b of path.breaks) breaks.push(xs.length + b);
      xs.push(...path.xs);
      ys.push(...path.ys);
      strokeWidth = path.width;
      if ('plain' in run) {
        if (text) {
          this.axisLabelSpans.push(
            text.createSpan({
              text: run.plain,
              position: [textLeft, middle],
              fontSize: size,
              color: labels.color,
              strokeColor: labels.halo.color,
              strokeWidth: labels.halo.width,
              align: 'left',
              baseline: 'middle',
            })
          );
        }
      } else {
        // The outline's box centered on the row, its left edge at `textLeft`.
        items.push({
          outline: run.outline,
          at: [textLeft, middle],
          shift: [0, (run.outline.descent - run.outline.ascent) / 2],
        });
      }
      this.drawnAxisLabels.push({
        axis,
        text: 'plain' in run ? run.plain : run.tex,
        tex: !('plain' in run),
        arrow: direction,
        left,
        middle,
      });
    }
    if (items.length > 0 && !this.outlines) {
      this.outlines = new OutlineRenderer(this.services.device, this.services.format);
    }
    this.outlines?.setStyle({
      color: labels.color,
      fontSize: size,
      offset: [0, 0],
      halo: labels.halo,
    });
    this.outlines?.setItems(items);
    if (xs.length > 0 && !this.arrows) {
      this.arrows = new LineRenderer({
        device: this.services.device,
        format: this.services.format,
        color: labels.color,
        lineWidth: strokeWidth,
        join: 'miter',
        cap: 'butt',
        blend: 'alpha',
      });
    }
    if (this.arrows) {
      this.arrows.setColor(...labels.color);
      this.arrows.setLineWidth(strokeWidth);
      this.arrows.setData(xs, ys, breaks);
      this.arrows.setMatrix(pixelToClipMatrix(view.cssWidth, view.cssHeight));
    }
    // The halo: the same lines, `halo.width` wider on each side, round so it
    // wraps the ends and the head's corners. Built only once a halo is asked for.
    if (xs.length > 0 && this.haloed() && !this.arrowHalos) {
      this.arrowHalos = new LineRenderer({
        device: this.services.device,
        format: this.services.format,
        color: labels.halo.color,
        lineWidth: strokeWidth + 2 * labels.halo.width,
        join: 'round',
        cap: 'round',
        blend: 'alpha',
      });
    }
    if (this.arrowHalos) {
      this.arrowHalos.setColor(...labels.halo.color);
      this.arrowHalos.setLineWidth(strokeWidth + 2 * labels.halo.width);
      this.arrowHalos.setData(xs, ys, breaks);
      this.arrowHalos.setMatrix(pixelToClipMatrix(view.cssWidth, view.cssHeight));
    }
  }

  private typeset(src: string): void {
    const typesetter = this.services.tex;
    if (!typesetter || this.texInFlight.has(src)) return;
    this.texInFlight.add(src);
    const land = (outline: TexOutline | null, error?: string): void => {
      this.texInFlight.delete(src);
      if (this.destroyed) return;
      this.texOutlines.set(src, outline);
      if (error === undefined) this.texErrors.delete(src);
      else this.texErrors.set(src, error);
      if (this.lastView) this.rebuildAxisLabels(this.lastView);
      this.onAxisLabels?.(this.axisLabelProblems());
    };
    typesetter.typeset(src).then(
      r => ('error' in r ? land(null, r.error) : land(r)),
      (e: unknown) => land(null, e instanceof Error ? e.message : String(e))
    );
  }

  /** The axis labels written `$…$` that did not typeset, for the plot's diagnostics. */
  axisLabelProblems(): AxisLabelProblem[] {
    const out: AxisLabelProblem[] = [];
    if (!this.axisLabelState.shown) return out;
    for (const axis of ['x', 'y'] as const) {
      const tex = texOfLabel(this.axisLabelState.text[axis]);
      const error = tex === undefined ? undefined : this.texErrors.get(tex);
      if (error !== undefined) out.push({ axis, message: error });
    }
    return out;
  }

  private rebuildTickLabels(view: View): void {
    if (!this.services.text) return;
    const text = this.services.text;
    for (const s of this.xLabelSpans) s.destroy();
    for (const s of this.yLabelSpans) s.destroy();
    this.xLabelSpans = [];
    this.yLabelSpans = [];
    const labels = this.labels;
    if (!labels.visible) return;
    // Labels sit past the tick marks, with a small gap.
    const gap = this.background.inner.tickLengthPx + LABEL_GAP;

    const xT = this.background.inner.lastTicks.x;
    const yT = this.background.inner.lastTicks.y;
    const { viewport, plotRect } = view;
    const xWidth = viewport.xRange[1] - viewport.xRange[0];
    const yHeight = viewport.yRange[1] - viewport.yRange[0];
    const bottomY = plotRect.y + plotRect.height;
    const leftX = plotRect.x;

    for (const [i, x] of xT.ticks.entries()) {
      const px = plotRect.x + ((x - viewport.xRange[0]) / xWidth) * plotRect.width;
      const label = tickLabel(xT, x);
      const width = text.measureText(label, labels.size).width;
      // Cut by the canvas's edge, it would read as another number (ticket 2582).
      if (width > view.cssWidth) continue;
      this.xLabelSpans.push(
        text.createSpan({
          text: label,
          position: [xLabelMiddle(px, width, view.cssWidth), bottomY + gap + labels.size * 0.6],
          fontSize: labels.size,
          color: faded(labels.color, xT.opacity?.[i]),
          strokeColor: faded(labels.halo.color, xT.opacity?.[i]),
          strokeWidth: labels.halo.width,
          align: 'center',
          baseline: 'middle',
        })
      );
    }
    for (const [i, y] of yT.ticks.entries()) {
      const py = bottomY - ((y - viewport.yRange[0]) / yHeight) * plotRect.height;
      const label = tickLabel(yT, y);
      if (text.measureText(label, labels.size).width > leftX - gap) continue;
      this.yLabelSpans.push(
        text.createSpan({
          text: label,
          position: [leftX - gap, py],
          fontSize: labels.size,
          color: faded(labels.color, yT.opacity?.[i]),
          strokeColor: faded(labels.halo.color, yT.opacity?.[i]),
          strokeWidth: labels.halo.width,
          align: 'right',
          baseline: 'middle',
        })
      );
    }
  }
}

/** A label's color at its line's opacity (ticket 1412); no opacity is opaque. */
function faded(
  color: [number, number, number, number],
  opacity: number | undefined
): [number, number, number, number] {
  return opacity === undefined ? color : [color[0], color[1], color[2], color[3] * opacity];
}
