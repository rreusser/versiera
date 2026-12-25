/**
 * Text (D34 §5, ticket 0466): `text(s, p)`, a finite set of them or a
 * set-builder of them, drawn as MSDF glyphs by a data-anchored text
 * context (`createDataText`, ticket 0342's renderer).
 *
 * The cell's stage is `cpu-drawings` (each anchor a constant or a
 * uniform slot) or `cpu-sample-sweep` with `drawings` output; either way
 * the layer asks the evaluator for a `DrawingOutput` and keeps one span
 * per label. A slider re-runs the stage (`rerun`): span writes, no
 * shader module or pipeline.
 *
 * Anchors are in data units, less an origin (the first label's anchor),
 * and the view matrix with the origin folded in (in f64, rounded once,
 * as the point renderer does, ticket 0165) moves them in the vertex
 * shader: pan and zoom write one uniform, and a label moves in the same
 * frame as the curves. Glyphs are laid out in CSS pixels after that, so
 * `fontSize` and `offset` are constant under zoom. Only the anchors are
 * reported for auto-fit: a label's size is in pixels (D34 §5).
 *
 * Display properties (`declarative/display.ts`): `color`, `fontSize`,
 * `anchor`, `offset`, `opacity`, `digits`, `haloWidth`, `haloColor`;
 * span data, so changing any builds nothing. The theme's label color,
 * size and halo color are the defaults. A halo (ticket 2031) is the
 * renderer's stroke, drawn for every glyph before every fill.
 *
 * Per element (D54 §3, ticket 0581): on a set of texts, `fontSize`,
 * `opacity`, `color` and the halo's width (ticket 2310) may read the set's names; the sweep computes
 * them (`DrawingOutput.attributes`) and each span takes its own, still
 * span data. An undefined value takes the inherited one (ticket 0520).
 *
 * A color expression (ticket 2064, D40 C6, C11): one color arrives in
 * the display; a color per text is the evaluator's `sampleColors` over
 * the sweep's attributes (`curveColors`), the undefined ones taking the
 * inherited color. Its alpha is
 * multiplied by the text's opacity, the element's where the set gives
 * one. Its fitted calls are measured over the whole set, leaving out the
 * texts whose own `opacity` is 0, and reported (`LayerReporter.fit`)
 * after each run of the stage that a fit did not cause.
 *
 * Interpolation (D34 §4, ticket 0469): a `${…}` placeholder's value is
 * one of the drawing's numbers, computed with its anchor, so a slider
 * reruns the stage and the layer re-formats the text (`drawingTexts`,
 * `digits` significant digits) and calls `setText`: no shader module or
 * pipeline.
 */

import {
  MARK_FAINT,
  REST_GLOW,
  textRing,
  type Marks,
  type SelectionHalo,
} from '../render/webgpu/mark.js';
import { drawingTexts, DEFAULT_DIGITS, type DrawingOutput } from '@versiera/core/evaluator';
import {
  NO_REPORTER,
  ZOrder,
  viewRanges,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerReporter,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
  type RerunCause,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import type { Display } from '../declarative/spec.js';
import { parseColor, TEXT_ANCHORS } from '../declarative/display.js';
import { dataToClipMatrix64 } from '../render/viewport.js';
import { originNear, uploadUnits, writeUploadMatrix } from '../render/upload-origin.js';
import type { GPUText, TextSpan } from '../render/webgpu/text-renderer.js';
import { reportFits } from './fit-samples.js';
import {
  memberColors,
  sameSelection,
  marksOf,
  sameMark,
  type SelectionMark,
  selectionSplit,
  splitAttributes,
  type MemberSelection,
} from './selection.js';
import { drawnElement } from './shapes.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateAnchor } from './locate.js';

type RGBA = [number, number, number, number];

/** The per-element number properties of a set of texts (ticket 0581): what a selected label takes (ticket 2430). */
const TEXT_MEMBER_PROPERTIES: readonly string[] = ['text-size', 'text-opacity', 'text-halo-width'];
type Anchor = (typeof TEXT_ANCHORS)[number];
type Align = 'left' | 'center' | 'right';
type Baseline = 'top' | 'middle' | 'bottom';

/** The light theme's label color: the declared default, before the theme's applies. */
const DEFAULT_COLOR: RGBA = [0x45 / 255, 0x45 / 255, 0x45 / 255, 1];
/** The light theme's label halo color (ticket 2031), likewise. */
const DEFAULT_HALO_COLOR: RGBA = [1, 1, 1, 1];
const DEFAULT_FONT_SIZE = 13;

/** How a text's anchor reads: the text's point that sits on the position. */
export function anchorAlignment(anchor: Anchor): { align: Align; baseline: Baseline } {
  return {
    align: anchor.includes('left') ? 'left' : anchor.includes('right') ? 'right' : 'center',
    baseline: anchor.startsWith('top') ? 'top' : anchor.startsWith('bottom') ? 'bottom' : 'middle',
  };
}

/** The span style a display asks for. */
export interface TextStyle {
  color: RGBA;
  fontSize: number;
  align: Align;
  baseline: Baseline;
  offset: [number, number];
  /** Significant digits of a `${…}` placeholder (ticket 0469). */
  digits: number;
  /** The display's `opacity`, already folded into `color`. */
  opacity: number;
  /**
   * The outline under the glyphs (ticket 2031), `width` CSS px, 0 for
   * none. Its color is straight RGBA without `opacity`: `haloOf` folds in
   * the text's or an element's.
   */
  halo: { color: RGBA; width: number };
}

/**
 * The halo a text draws at `opacity`: its color as resolved, default or
 * written, faded as its fill is.
 */
export function haloOf(
  style: TextStyle,
  opacity = style.opacity,
  width = style.halo.width
): { color: RGBA; width: number } {
  const c = style.halo.color;
  return { color: [c[0], c[1], c[2], c[3] * opacity], width };
}

/** The style a display asks for; the TeX layer reads it too (ticket 0472). */
export function readStyle(display: Display): TextStyle {
  const c = typeof display['text-color'] === 'string' ? parseColor(display['text-color']) : null;
  const o = display['text-opacity'];
  const opacity = typeof o === 'number' && Number.isFinite(o) ? Math.min(1, Math.max(0, o)) : 1;
  const color: RGBA = c ? [c[0], c[1], c[2], c[3] * opacity] : [...DEFAULT_COLOR];
  if (!c) color[3] = opacity;
  const f = display['text-size'];
  const fontSize = typeof f === 'number' && Number.isFinite(f) && f >= 0 ? f : DEFAULT_FONT_SIZE;
  const a = display['text-anchor'];
  const anchor: Anchor =
    typeof a === 'string' && (TEXT_ANCHORS as readonly string[]).includes(a)
      ? (a as Anchor)
      : 'center';
  const off = display['text-offset'];
  const offset: [number, number] =
    Array.isArray(off) &&
    off.length === 2 &&
    off.every(v => typeof v === 'number' && Number.isFinite(v))
      ? [off[0] as number, off[1] as number]
      : [0, 0];
  const d = display['text-digits'];
  const digits = typeof d === 'number' && Number.isFinite(d) ? d : DEFAULT_DIGITS;
  const hc =
    typeof display['text-halo-color'] === 'string' ? parseColor(display['text-halo-color']) : null;
  const hw = display['text-halo-width'];
  const halo = {
    color: hc ? ([hc[0], hc[1], hc[2], hc[3]] as RGBA) : ([...DEFAULT_HALO_COLOR] as RGBA),
    width: typeof hw === 'number' && Number.isFinite(hw) && hw > 0 ? hw : 0,
  };
  return { color, fontSize, offset, digits, opacity, halo, ...anchorAlignment(anchor) };
}

/** The alpha of the display's CSS color, 1 where it has none. */
function cssAlpha(display: Display): number {
  const c = typeof display['text-color'] === 'string' ? parseColor(display['text-color']) : null;
  return c ? c[3] : 1;
}

/** Whether a cell stage is one a text layer draws. */
function isTextStage(stage: CellStage | undefined): stage is CellStage {
  return stage?.stage.kind === 'cpu-drawings' || stage?.stage.kind === 'cpu-sample-sweep';
}

export class TextLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'text';

  /** Null when the plot has no font (`Plot.create(el, { text: false })`). */
  private text: GPUText | null;
  private spans: TextSpan[] = [];
  private style: TextStyle;
  private display: Display;
  /**
   * Per span (ticket 0581): color (RGBA, opacity folded in), font size,
   * opacity and halo width (ticket 2310), or null.
   */
  private perSpan: {
    colors: Float32Array | null;
    sizes: ArrayLike<number> | null;
    opacities: ArrayLike<number> | null;
    halos: ArrayLike<number> | null;
    haloColors: ArrayLike<number> | null;
  } = { colors: null, sizes: null, opacities: null, halos: null, haloColors: null };
  private view: View;
  private source: CellStage | null = null;
  /** The data point the span anchors are relative to, and their unit (`upload-origin.ts`). */
  private origin: [number, number] = [0, 0];
  private unit: [number, number] = [1, 1];
  private baseMatrix: Float64Array = new Float64Array(16);
  /** The data-to-clip matrix with `origin` folded in, rounded to f32 once. */
  readonly matrix = new Float32Array(16);
  /** Number of runs of the stage so far. Read by tests. */
  sampleCount = 0;
  /** The last drawings read. Read by tests. */
  lastDrawings: DrawingOutput | null = null;
  /** The selected label, drawn apart (ticket 2430). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  /** The labels it is round. */
  private marks: Marks = null;
  /** The ring round each of those, a copy of its span under the others (ticket 2665), by index. */
  private readonly rings = new Map<number, TextSpan>();
  private readonly report: LayerReporter;
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;

  private readonly services: LayerCreateContext['services'];

  constructor(ctx: LayerCreateContext) {
    this.services = ctx.services;
    this.view = ctx.view;
    this.report = ctx.report ?? NO_REPORTER;
    this.cellId = ctx.cell.id;
    this.text = ctx.services.text?.createDataText() ?? null;
    if (this.text === null && ctx.report) {
      // After `set` has built the layer: the reporter drops a report from
      // a layer it does not hold yet.
      const report = ctx.report;
      queueMicrotask(() =>
        report.gpu([
          {
            message:
              'text is not drawn: the plot was created with `text: false`, so it has no font',
          },
        ])
      );
    }
    this.style = readStyle(ctx.display);
    this.display = ctx.display;
    this.update({
      cell: ctx.cell,
      drawing: ctx.drawing,
      display: ctx.display,
      view: ctx.view,
      stage: ctx.stage,
    });
    this.setView(ctx.view);
  }

  setView(view: View): void {
    this.view = view;
    this.baseMatrix = dataToClipMatrix64(
      view.viewport,
      view.plotRect,
      view.cssWidth,
      view.cssHeight
    );
    if (this.setOrigin(this.origin)) this.placeSpans();
    this.writeMatrix();
  }

  update(context: LayerUpdateContext): void {
    const digits = this.style.digits;
    this.style = readStyle(context.display);
    this.display = context.display;
    this.perSpanStyle();
    this.spans.forEach((span, k) => this.applyStyle(span, k));
    // A new `digits` re-formats the placeholders: span text, no pipeline.
    if (this.style.digits !== digits && this.lastDrawings?.templates) {
      const texts = drawingTexts(this.lastDrawings, this.style.digits);
      this.spans.forEach((span, k) => {
        if (span.getText() !== texts[k]) span.setText(texts[k]);
        const ring = this.rings.get(k);
        if (ring && ring.getText() !== texts[k]) ring.setText(texts[k]);
      });
    }
    const stage = context.stage;
    if (!isTextStage(stage)) return;
    if (this.source === null || stage.key !== this.source.key) this.run(stage);
    else this.source = stage;
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (!isTextStage(stage)) return;
    if (this.source !== null && stage.key === this.source.key) return;
    // A fit this layer reported (ticket 2064): new colors, fits kept. A
    // frame of an animation keeps them too, and the extent (ticket 2741).
    this.run(stage, cause !== 'fit' && cause !== 'frame', cause !== 'frame');
  }

  /** The labels as drawn: content and data-space anchor. Read by tests. */
  get labels(): { text: string; at: [number, number] }[] {
    const out = this.lastDrawings;
    if (!out) return [];
    const texts = drawingTexts(out, this.style.digits);
    return Array.from({ length: out.count }, (_, k) => ({
      text: texts[k],
      at: [out.values[out.starts[k]], out.values[out.starts[k] + 1]] as [number, number],
    }));
  }

  private run(source: CellStage, refit = true, extent = true): void {
    this.source = source;
    const id = source.stage.id;
    const out = source.evaluator.run([id], viewRanges(this.view, source.axes)).drawings[id];
    if (!out) return;
    this.sampleCount++;
    this.lastDrawings = out;
    this.perSpanStyle();
    const { values, starts, count } = out;
    // The text with its `${…}` placeholders filled in (ticket 0469).
    const texts = drawingTexts(out, this.style.digits);
    if (count > 0) this.setOrigin([values[starts[0]], values[starts[0] + 1]]);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < count; k++) {
      const x = values[starts[k]];
      const y = values[starts[k] + 1];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      const content = texts[k];
      const position = this.positionOf(out, k);
      const span = this.spans[k];
      if (span) {
        if (span.getText() !== content) span.setText(content);
        span.setPosition(position);
        const own = this.perSpan;
        if (own.colors || own.sizes || own.halos || this.mark) this.applyStyle(span, k);
      } else if (this.text) {
        const created = this.text.createSpan({ text: content, position });
        this.applyStyle(created, k);
        this.spans.push(created);
      }
      // The member a pick of the label names (ticket 2312).
      this.spans[k]?.setPickMember(out.members?.[k] ?? k);
    }
    for (const span of this.spans.splice(count)) span.destroy();
    for (const k of [...this.rings.keys()]) if (k >= count) this.unring(k);
    this.applied.length = Math.min(this.applied.length, this.spans.length);
    this.writeMatrix();
    if (extent)
      this.view.reportExtent(this, count > 0 ? { xRange: [x0, x1], yRange: [y0, y1] } : null);
    // The color expression's fits (ticket 2064), over the texts not hidden (D40 C11).
    if (refit)
      reportFits(source, this.cellId, out.attributes, drawnElement(out, 'text'), this.report);
  }

  /** Each label's own color and size (ticket 0581) from the last drawings and the display. */
  private perSpanStyle(): void {
    const out = this.lastDrawings;
    const count = out?.count ?? 0;
    this.marks = marksOf(this.mark, out?.members, count);
    // The selected label drawn apart (ticket 2430).
    const split = out
      ? selectionSplit(
          this.selection,
          out.members,
          this.source,
          out,
          this.source ? viewRanges(this.view, this.source.axes) : undefined
        )
      : null;
    const a = splitAttributes(out?.attributes, count, [split], TEXT_MEMBER_PROPERTIES) ?? {};
    const base = this.style.color;
    const opaque: [number, number, number, number] = [base[0], base[1], base[2], 1];
    // A color per text (ticket 2064). An undefined one takes the cell's
    // color with its own alpha (D40 C7); the opacity is multiplied in below.
    const own = out
      ? memberColors(
          this.source,
          this.cellId,
          'text-color',
          out.attributes,
          count,
          [base[0], base[1], base[2], cssAlpha(this.display)],
          [split]
        )
      : undefined;
    // The selected label's halo color (ticket 2316).
    const haloColors = out
      ? memberColors(
          this.source,
          this.cellId,
          'text-halo-color',
          out.attributes,
          count,
          this.style.halo.color,
          [split]
        )
      : undefined;
    const opacities = a['text-opacity'];
    const colors =
      own ?? (opacities ? Float32Array.from({ length: 4 * count }, (_, i) => opaque[i % 4]) : null);
    if (colors) {
      // The opacity, the element's where it is defined, times the
      // color's alpha: a color expression's own (`withAlpha`), else 1,
      // and then the style's alpha (the color's times its opacity).
      for (let k = 0; k < count; k++) {
        const o = opacities?.[k];
        const defined = o !== undefined && Number.isFinite(o);
        const opacity = defined ? Math.min(1, Math.max(0, o)) : own ? this.style.opacity : base[3];
        colors[4 * k + 3] *= opacity;
      }
    }
    this.perSpan = {
      colors,
      sizes: a['text-size'] ?? null,
      opacities: opacities ?? null,
      halos: a['text-halo-width'] ?? null,
      haloColors: haloColors ?? null,
    };
  }

  /** The color, font size and halo each span was last given, by index. Read by tests. */
  readonly applied: { color: RGBA; fontSize: number; halo: { color: RGBA; width: number } }[] = [];

  private applyStyle(span: TextSpan, k = -1): void {
    const s = this.style;
    const { colors, sizes, opacities, halos, haloColors } = this.perSpan;
    const color: RGBA =
      colors && k >= 0 && 4 * k + 3 < colors.length
        ? [colors[4 * k], colors[4 * k + 1], colors[4 * k + 2], colors[4 * k + 3]]
        : s.color;
    const size = sizes && k >= 0 ? sizes[k] : NaN;
    const fontSize = Number.isFinite(size) && size >= 0 ? size : s.fontSize;
    // The halo fades with the element's opacity where a set gives one.
    const o = opacities && k >= 0 ? opacities[k] : NaN;
    const fade = Number.isFinite(o) ? Math.min(1, Math.max(0, o)) : s.opacity;
    // A halo width of its own (ticket 2310); an undefined or negative one is the style's.
    const h = halos && k >= 0 ? halos[k] : NaN;
    const hc: RGBA =
      haloColors && k >= 0 && 4 * k + 3 < haloColors.length
        ? [haloColors[4 * k], haloColors[4 * k + 1], haloColors[4 * k + 2], haloColors[4 * k + 3]]
        : s.halo.color;
    const marked = k >= 0 && (this.marks === 'all' || !!this.marks?.[k]);
    const halo = haloOf(
      { ...s, halo: { ...s.halo, color: hc } },
      fade,
      Number.isFinite(h) && h >= 0 ? h : s.halo.width
    );
    span.setColor(color);
    span.setFontSize(fontSize);
    span.setStrokeColor(halo.color);
    span.setStrokeWidth(halo.width);
    if (k >= 0) this.applied[k] = { color, fontSize, halo };
    span.setAlign(s.align);
    span.setBaseline(s.baseline);
    span.setOffset(s.offset);
    if (marked) {
      // The rest of a cell whose member is picked: `REST_GLOW` of the ring.
      const mark = this.mark!;
      const faint = this.marks !== 'all' && this.marks?.[k] === MARK_FAINT;
      const [r, g, b, a] = mark.color;
      this.ring(
        k,
        span,
        fontSize,
        textRing(halo.width, faint ? { ...mark, color: [r, g, b, a * REST_GLOW] } : mark)
      );
    } else this.unring(k);
  }

  /** Draw the selection's ring round label `k`: its text again, under it, as a wider stroke alone. */
  private ring(
    k: number,
    span: TextSpan,
    fontSize: number,
    halo: SelectionHalo & { gap: number }
  ): void {
    const out = this.lastDrawings;
    if (!this.text || !out || k >= out.count) return;
    const position = this.positionOf(out, k);
    let ring = this.rings.get(k);
    if (!ring) {
      ring = this.text.createSpan({ text: span.getText(), position, under: true });
      this.rings.set(k, ring);
    }
    const s = this.style;
    if (ring.getText() !== span.getText()) ring.setText(span.getText());
    ring.setPosition(position);
    ring.setFontSize(fontSize);
    // No fill, and a stroke that fades from the gap out (tickets 2694, 2675).
    ring.setColor([-(halo.width - halo.gap), 0, 0, 0]);
    ring.setStrokeColor([...halo.color]);
    ring.setStrokeWidth(halo.width);
    ring.setAlign(s.align);
    ring.setBaseline(s.baseline);
    ring.setOffset(s.offset);
    ring.setPickMember(out.members?.[k] ?? k);
  }

  private unring(k: number): void {
    this.rings.get(k)?.destroy();
    this.rings.delete(k);
  }

  /**
   * Place the anchors about `origin`, or the canvas center where that is
   * too far for `f32` (ticket 2819), in the view's unit. Whether either
   * changed: the anchors must go up again.
   */
  private setOrigin(origin: [number, number]): boolean {
    const [ox, oy] = originNear(this.baseMatrix, origin);
    const [ux, uy] = uploadUnits(this.baseMatrix);
    const same =
      ox === this.origin[0] && oy === this.origin[1] && ux === this.unit[0] && uy === this.unit[1];
    this.origin = [ox, oy];
    this.unit = [ux, uy];
    return !same;
  }

  /** Label `k`'s anchor as uploaded. */
  private positionOf({ values, starts }: DrawingOutput, k: number): [number, number] {
    return [
      (values[starts[k]] - this.origin[0]) / this.unit[0],
      (values[starts[k] + 1] - this.origin[1]) / this.unit[1],
    ];
  }

  /** Give every label its anchor again, about a new origin. */
  private placeSpans(): void {
    const out = this.lastDrawings;
    if (!out) return;
    this.spans.forEach((span, k) => {
      const position = this.positionOf(out, k);
      span.setPosition(position);
      this.rings.get(k)?.setPosition(position);
    });
  }

  /** What takes the uploaded anchors to clip space. */
  private writeMatrix(): void {
    writeUploadMatrix(this.baseMatrix, this.origin, this.unit, this.matrix);
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    if (!this.text || this.spans.length === 0) return;
    this.text.draw(pass, {
      resolution: [frame.cssWidth, frame.cssHeight],
      canvasSize: [frame.canvasPxWidth, frame.canvasPxHeight],
      viewMatrix: this.matrix,
    });
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    if (!this.text || this.spans.length === 0) return;
    this.text.drawPick(
      pass,
      {
        resolution: [frame.cssWidth, frame.cssHeight],
        canvasSize: [frame.canvasPxWidth, frame.canvasPxHeight],
        viewMatrix: this.matrix,
      },
      entries.add()
    );
  }

  /**
   * D59 P3 (ticket 2430): the selected label of a set drawn apart, in
   * its own span's style. A single label reads its own `selected`.
   */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    const out = this.lastDrawings;
    const next = out?.members && out.count > 1 ? selection : null;
    if (!sameSelection(next, this.selection)) {
      this.selection = next;
      this.perSpanStyle();
      this.spans.forEach((span, k) => this.applyStyle(span, k));
    }
    return next ? [...TEXT_MEMBER_PROPERTIES, 'text-color', 'text-halo-color'] : null;
  }

  /** Ticket 2654: the selection's halo, round its member alone. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    this.perSpanStyle();
    this.spans.forEach((span, k) => this.applyStyle(span, k));
  }

  isCollection(): boolean {
    return (this.lastDrawings?.count ?? 0) > 1;
  }

  /** D59 P1 (ticket 2313): the label's own point, its anchor. */
  locate(query: PickQuery): PickDetail | null {
    return this.lastDrawings ? locateAnchor(this.lastDrawings, query) : null;
  }

  destroy(): void {
    this.view.clearExtent(this);
    for (const span of this.spans) span.destroy();
    this.spans = [];
    this.text?.destroy();
    this.text = null;
  }
}
