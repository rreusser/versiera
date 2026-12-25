/**
 * Draws the readout (D59 P4, ticket 2315): a box with the label's lines
 * beside the pointer, over everything, a dot on a curve's point, and a
 * crosshair through the point read when its cell is the one selected
 * (ticket 2729).
 * Positions are CSS pixels. A plot that shows no readout builds none of
 * its renderers; one that may builds them ahead of the first (`prepare`).
 */

import { CircleRenderer, PolygonRenderer, SegmentRenderer } from '../render/webgpu/shapes.js';
import type { GPUText, TextSpan } from '../render/webgpu/text-renderer.js';
import { pixelToClipMatrix } from '../render/viewport.js';
import { askAhead } from '../render/webgpu/ask-pipeline.js';
import type { View } from '../render/view.js';
import type { FrameContext, Layer, PlotServices } from './layer.js';
import { ZOrder } from './layer.js';
import { placeLabel } from './readout.js';
import type { ResolvedStyle } from './theme.js';

/**
 * What to show, canvas CSS px: the label's lines by `at`, a dot at
 * `dot`, and a crosshair through `cross.at` across the plot area
 * `cross.area` (`[left, top, right, bottom]`).
 */
export interface Readout {
  lines: readonly string[];
  at: readonly [number, number];
  dot?: readonly [number, number];
  cross?: { at: readonly [number, number]; area: readonly [number, number, number, number] };
}

/** Lines apart, and the box's padding, as fractions of the text's size. */
const LINE_HEIGHT = 1.3;
const PADDING = 0.45;
/** The dot's radius and its ring, CSS px. */
const DOT_RADIUS = 4;
const DOT_RING = 1.5;
/** The crosshair's width and dashes, CSS px, and its opacity against the label's color. */
const CROSS_WIDTH = 1;
const CROSS_DASH = [4, 3];
const CROSS_OPACITY = 0.5;

export class ReadoutLayer implements Layer {
  readonly clipToPlotRect = false;
  readonly zOrder = ZOrder.Labels + 100;

  private shown: Readout | null = null;
  private text: GPUText | null = null;
  private spans: TextSpan[] = [];
  private box: PolygonRenderer | null = null;
  private dot: CircleRenderer | null = null;
  private cross: SegmentRenderer | null = null;
  private view: View | null = null;

  constructor(
    private readonly services: PlotServices,
    private style: ResolvedStyle['readout']
  ) {}

  /**
   * Build the renderers now, so that the first readout, often the first move
   * of a drag, does not wait for their pipelines (ticket 2713).
   */
  prepare(): void {
    askAhead(() => {
      this.makeDot();
      this.makeBox();
      this.makeCross();
      if (this.services.text) this.text ??= this.services.text.createDataText();
    });
  }

  private makeDot(): CircleRenderer {
    const { device, format } = this.services;
    return (this.dot ??= new CircleRenderer({
      device,
      format,
      lineWidth: DOT_RING,
      fillOpacity: 1,
    }));
  }

  private makeCross(): SegmentRenderer {
    const { device, format } = this.services;
    if (this.cross) return this.cross;
    this.cross = new SegmentRenderer({ device, format, lineWidth: CROSS_WIDTH });
    this.cross.setDash(CROSS_DASH);
    return this.cross;
  }

  private makeBox(): PolygonRenderer {
    const { device, format } = this.services;
    return (this.box ??= new PolygonRenderer({ device, format, lineWidth: 1, fillOpacity: 1 }));
  }

  /** Show `readout`, or nothing. Whether that changed what is drawn. */
  show(readout: Readout | null): boolean {
    if (JSON.stringify(readout) === JSON.stringify(this.shown)) return false;
    this.shown = readout;
    this.rebuild();
    return true;
  }

  setView(view: View): void {
    this.view = view;
  }

  setStyle(style: ResolvedStyle): void {
    this.style = style.readout;
    this.rebuild();
  }

  update(): void {}

  private rebuild(): void {
    for (const s of this.spans) s.destroy();
    this.spans = [];
    const { shown, view } = this;
    if (!shown || !view) return;
    const { color, background, size } = this.style;
    if (shown.cross) {
      const cross = this.makeCross();
      const [cx, cy] = shown.cross.at;
      const [left, top, right, bottom] = shown.cross.area;
      cross.setColor(color[0], color[1], color[2], color[3] * CROSS_OPACITY);
      cross.setData([left, cx], [cy, top], [right, cx], [cy, bottom]);
    }
    if (shown.dot) {
      const dot = this.makeDot();
      dot.setColor(...background);
      dot.setFill(color);
      dot.setData([shown.dot[0]], [shown.dot[1]], [DOT_RADIUS]);
    }
    const font = this.services.text;
    if (!font || shown.lines.length === 0) return;
    const pad = PADDING * size;
    const step = LINE_HEIGHT * size;
    const width = Math.max(...shown.lines.map(l => font.measureText(l, size).width)) + 2 * pad;
    const height = shown.lines.length * step + 2 * pad;
    const [x, y] = placeLabel(shown.at, [width, height], [view.cssWidth, view.cssHeight]);
    const box = this.makeBox();
    box.setColor(color[0], color[1], color[2], color[3] * 0.4);
    box.setFill(background);
    box.setData([x, x + width, x + width, x], [y, y, y + height, y + height], [0, 4]);
    this.text ??= font.createDataText();
    this.spans = shown.lines.map((text, i) =>
      this.text!.createSpan({
        text,
        position: [x + pad, y + pad + (i + 0.5) * step],
        fontSize: size,
        color,
        align: 'left',
        baseline: 'middle',
      })
    );
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    if (!this.shown) return;
    const viewport = {
      xRange: [0, frame.cssWidth] as [number, number],
      yRange: [frame.cssHeight, 0] as [number, number],
    };
    const rect = { x: 0, y: 0, width: frame.cssWidth, height: frame.cssHeight };
    const shape = (r: CircleRenderer | PolygonRenderer | SegmentRenderer | null) => {
      if (!r) return;
      r.setPixelRatio(frame.dpr);
      r.setViewport(viewport, rect, frame.cssWidth, frame.cssHeight);
      r.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    };
    if (this.shown.cross) shape(this.cross);
    if (this.shown.dot) shape(this.dot);
    if (this.spans.length === 0) return;
    shape(this.box);
    this.text?.draw(pass, {
      resolution: [frame.cssWidth, frame.cssHeight],
      canvasSize: [frame.canvasPxWidth, frame.canvasPxHeight],
      viewMatrix: pixelToClipMatrix(frame.cssWidth, frame.cssHeight),
    });
  }

  destroy(): void {
    for (const s of this.spans) s.destroy();
    this.spans = [];
    this.text?.destroy();
    this.box?.destroy();
    this.dot?.destroy();
    this.cross?.destroy();
  }
}
