/**
 * Set-builder lines (D54 §1; ticket 0076): a parametric curve or a
 * family of curves, drawn with the same
 * `LineRenderer` explicit curves use (line width in CSS pixels at any
 * zoom).
 *
 * The math pipeline stages the cell as one `cpu-sample-sweep` stage. The
 * layer never evaluates the expression: it asks the evaluator for the
 * polylines (`SetOutput`), or for `line` the drawings (`lineSet`), and uploads them.
 *
 * Re-sampling: a parameter's range does not move with the
 * view, so the samples depend on the definition and the sliders only.
 *   - a new or changed stage (its key: code and slot values) samples at
 *     once;
 *   - `rerun` after a slider moves samples with the same kernel: no
 *     shader module or pipeline is built (ticket 0248);
 *   - `setView` only moves the lines: pan and zoom never re-sample.
 *
 * The layer reports both axes' extents, so an unpinned view fits the set.
 * Display properties: `color` and `lineWidth` (`declarative/display.ts`).
 *
 * Per-sample display on a parametric curve or a family of curves (tickets
 * 0900, 0970): a `lineWidth` or `color` in its parameters arrives per
 * vertex in `SetOutput.attributes`, computed in the same sweep run, so a
 * slider in it re-samples with the same kernels. As on an explicit or
 * implicit curve the renderer is per vertex from the start, so turning
 * either on or off uploads buffers and builds no pipeline.
 *
 * A color expression on a parametric curve or family (ticket 1315, D40
 * C6, C11), as on an explicit curve: one color arrives in the display;
 * a color per vertex is the evaluator's `sampleColors` over the sweep's
 * attributes, the undefined ones taking the inherited color, and its
 * fitted calls are measured over the whole set, which does not move
 * with the view, so the colors hold under pan and zoom; they are
 * reported (`LayerReporter.fit`) when it is sampled. Points joined as a
 * curve (`polyline`) take a color expression the same way, per point of
 * a stepped set (ticket 2064), so their renderer is per vertex too.
 *
 * Heads (D58 P3, ticket 2267): `line-head` puts a head on each piece's
 * ends, in the line's color and opacity there (`line-heads.ts`). The
 * heads are a segment renderer's, made when a cell first asks for one;
 * the line is cut under them, so they are placed again when the zoom
 * changes, never on a pan.
 *
 * Halo (D58 P3, ticket 2268): `line-halo-width` and `-color`, given to
 * the line and to its heads, which have the shaft's halo. The width may
 * vary along the line (ticket 2310), per vertex as `line-width` does;
 * a head takes the width at its end. Both are drawn before the line and its heads.
 *
 * Off the main thread (D42 W1, W3; ticket 2754): the stage runs as one
 * chain of requests (`StageRequests`): the run for the definition or the
 * slider, then, if the view has outgrown what it made, a run for the view.
 */

import { LineRenderer, type LineAttributes } from '../render/webgpu/data-lines.js';
import { SegmentRenderer, type LineHead } from '../render/webgpu/shapes.js';
import { placeHeads, readLineHead, type VertexChannel } from './line-heads.js';
import type { DrawingOutput, SetOutput } from '@versiera/core/evaluator';
import { lineSet, perPoint, type LineSet } from './line-set.js';
import {
  ZOrder,
  viewRanges,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import type { Display } from '../declarative/spec.js';
import { readOpacity } from '../declarative/display.js';
import { NO_REPORTER, type LayerReporter, type RerunCause } from '../declarative/layer.js';
import { StageRequests, type Chain } from './stage-requests.js';
import {
  linePaint,
  lineAttributes,
  paintLine,
  readLineWidth,
  DEFAULT_LINE_WIDTH,
  type RGBA,
} from './line-paint.js';
import { ViewSamples } from './view-samples.js';
import { reportFits } from './fit-samples.js';
import { drawTogether, type Stroker } from '../render/webgpu/frame-depth.js';
import { type Halo } from './halo.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateOnLines, severalMembers } from './locate.js';
import {
  LINE_MEMBER_PROPERTIES,
  readsSelected,
  sameSelection,
  marksOf,
  sameMark,
  type SelectionMark,
  selectionSplit,
  type MemberSelection,
} from './selection.js';

const DEFAULT_HEAD_SIZE = 10;

/** The renderer kinds whose lines vary per vertex (tickets 0900, 0970). */
const PER_VERTEX_KINDS: ReadonlySet<string> = new Set(['parametric2D', 'polyline']);

/**
 * Run a cell's set stage (a sweep, or a point stage) at the current slot
 * values. Of the stages a set layer draws, only a parametric curve's
 * depends on the view, and only where it is zoomed in (ticket 2576);
 * with `fit` it is sampled at its own scale, the view being about to fit
 * it.
 */
export function runSet(
  source: CellStage,
  view: View,
  outline = true,
  fit = false
): SetOutput | undefined {
  return source.evaluator.run([source.stage.id], setRanges(source, view, outline, fit)).sets[
    source.stage.id
  ];
}

/** The view a set stage runs for: `runSet`'s, and a request's (ticket 2754). */
function setRanges(source: CellStage, view: View, outline: boolean, fit: boolean) {
  const id = source.stage.id;
  const ranges = viewRanges(view, source.axes, fit ? source.axes : []);
  return outline ? ranges : { ...ranges, noOutline: [id] };
}

/** Report a set's extent to the view, for auto-fit; clear it when the set is empty. */
export function reportSetExtent(layer: object, view: View, out: SetOutput): void {
  const e = out.extent;
  view.reportExtent(layer, e ? { xRange: [e.x[0], e.x[1]], yRange: [e.y[0], e.y[1]] } : null);
}

/** Whether a cell stage is one a set layer draws. */
export function isSetStage(stage: CellStage | undefined): stage is CellStage {
  const kind = stage?.stage.kind;
  return kind === 'cpu-sample-sweep' || kind === 'cpu-points' || kind === 'cpu-drawings';
}

/** An answer: the polylines, and for `line` the drawings they are made of. */
interface SetAnswer {
  set: SetOutput;
  drawn: { out: DrawingOutput; of: LineSet['drawingOf'] } | null;
}

export class SetLinesLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** `parametric2D` or `polyline`: the reconciler reuses a layer of the same kind. */
  readonly kind: string;

  private renderer: LineRenderer;
  private view: View;
  /** What is asked of the evaluation client and which answer is drawn (D42 W3). */
  private readonly requests = new StageRequests<SetAnswer>({
    read: (outputs, id) => {
      const drawings = outputs.drawings[id];
      if (!drawings) return outputs.sets[id] && { set: outputs.sets[id], drawn: null };
      const { set, drawingOf } = lineSet(drawings);
      return { set, drawn: { out: drawings, of: drawingOf } };
    },
    draw: ({ set, drawn }) => {
      this.sampleCount++;
      this.lastSet = set;
      this.drawn = drawn;
      this.upload();
      this.onSampled?.();
    },
    pinned: () => readsSelected(this.selection),
  });
  /** Number of samples taken so far. Read by tests. */
  sampleCount = 0;
  /**
   * Called when an answer has been uploaded, at the frame it lands: a
   * region gives its fill the new triangles there.
   */
  onSampled: (() => void) | null = null;
  /** When a parametric curve is sampled again for the view (ticket 2576). */
  private readonly viewSamples: ViewSamples;
  /** The last set pushed to the renderer. Read by tests. */
  lastSet: SetOutput | null = null;
  /** For `line` (D68 L1): the drawings `lastSet` is made of, whose attributes are one per drawing. */
  private drawn: SetAnswer['drawn'] = null;
  /** The selected member, drawn apart (ticket 2314). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  private readonly report: LayerReporter;
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;
  /** The color an undefined sample of a per-sample color takes (ticket 1315). */
  private inherited: RGBA;
  /** Whether the last upload had a color per vertex. */
  private sampleColors = false;
  private readonly services: LayerCreateContext['services'];
  /** The heads' renderer (ticket 2267), made when a head is first asked for. */
  private headRenderer: SegmentRenderer | null = null;
  /** `line-head` in effect. */
  private ends: LineHead = 'none';
  /** `line-head-size` in effect, CSS pixels. */
  private headSize = DEFAULT_HEAD_SIZE;
  /** The halo in effect (ticket 2268): the line's, and its heads'. */
  private halo: Halo = {
    width: 0,
    color: [1, 1, 1, 1],
    varies: false,
    prepare: false,
    translucent: false,
  };
  /**
   * Whether a region's outline shows: its line has width or a halo. When
   * it does not, the sweep leaves the outline out (`ViewRanges.noOutline`),
   * most of a region's cost; a set that is not a region always has its lines.
   */
  private outline = true;
  /** The last set's per-vertex values, before the heads cut the line. */
  private attributes: LineAttributes = {};
  /** The scale the heads were placed at, CSS pixels per data unit. */
  private placedScale: [number, number] | null = null;
  /** The heads drawn, for tests: from the base to the point, data units. */
  lastHeads: { x0: Float64Array; y0: Float64Array; x1: Float64Array; y1: Float64Array } | null =
    null;

  constructor(ctx: LayerCreateContext) {
    this.kind = ctx.drawing.kind;
    this.view = ctx.view;
    this.report = ctx.report ?? NO_REPORTER;
    this.viewSamples = new ViewSamples(() => this.report.invalidate());
    this.cellId = ctx.cell.id;
    this.services = ctx.services;
    const paint = linePaint(ctx.display);
    this.inherited = paint.color;
    this.renderer = new LineRenderer({
      device: ctx.services.device,
      format: ctx.services.format,
      ...paint,
      // A parametric curve's lines, and since ticket 2064 a polyline's,
      // are per vertex from the start (tickets 0900, 0970): with no
      // attribute the flags are 0 and it draws a plain line.
      perVertex: PER_VERTEX_KINDS.has(this.kind),
    });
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
    const { source } = this.requests;
    // Once per frame. What the view asks for changes no extent, fit or data.
    if (source && this.viewSamples.due(source, view, viewRanges(view, source.axes))) {
      this.sampleForView(source, this.requests.begin(source));
    }
    this.renderer.setPixelRatio(view.dpr);
    this.renderer.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    this.headRenderer?.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    // A head's length is on screen: a zoom cuts the line elsewhere.
    if (this.ends !== 'none' && this.placedScale) {
      const [sx, sy] = this.scale();
      // A pan moves the range's ends, rounding its width in the last bits.
      const moved = (a: number, b: number) => Math.abs(a - b) > 1e-9 * Math.abs(b);
      if (moved(sx, this.placedScale[0]) || moved(sy, this.placedScale[1])) this.place();
    }
  }

  /** The heads in effect (ticket 2267): the renderer, made at the first. */
  private setHeads(display: Display, fades: boolean): boolean {
    const ends = readLineHead(display);
    const size = display['line-head-size'];
    const headSize =
      typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : DEFAULT_HEAD_SIZE;
    const changed = ends !== this.ends || headSize !== this.headSize;
    this.ends = ends;
    this.headSize = headSize;
    if (ends !== 'none' && !this.headRenderer) {
      // Width 0: the heads alone, each an instance with a head at its end.
      this.headRenderer = new SegmentRenderer({
        device: this.services.device,
        format: this.services.format,
        lineWidth: 0,
        heads: 'end',
      });
      const v = this.view;
      this.headRenderer.setViewport(v.viewport, v.plotRect, v.cssWidth, v.cssHeight);
    }
    const h = this.headRenderer;
    if (h) {
      const c = this.inherited;
      h.setColor(c[0], c[1], c[2], c[3]);
      h.setOpacity(readOpacity(display, 'line-opacity'));
      h.setHeadSize(headSize);
      h.setHalo(this.halo.width, this.halo.color);
      if (fades) h.prepareOnce(false);
      if (this.mark) h.prepareHalo();
      if (this.halo.prepare) {
        h.prepareHalo();
        if (fades || this.halo.translucent) h.prepareOnce(true);
      }
    }
    return changed;
  }

  /** CSS pixels per data unit, on each axis. */
  private scale(): [number, number] {
    const { viewport: v, plotRect: r } = this.view;
    return [
      Math.abs(r.width / (v.xRange[1] - v.xRange[0])),
      Math.abs(r.height / (v.yRange[1] - v.yRange[0])),
    ];
  }

  update(context: LayerUpdateContext): void {
    const was = this.inherited;
    const { color, halo, fades } = paintLine(this.renderer, context.display, context.cell);
    if (color) this.inherited = color;
    const inheritedChanged = this.sampleColors && this.inherited.some((c, k) => c !== was[k]);
    // Its heads' too.
    this.halo = halo;
    const headsChanged = this.setHeads(context.display, fades);
    if (this.renderer.perVertex) {
      // The undefined vertices' color is written per vertex: a new one re-uploads.
      if (inheritedChanged) this.upload();
      this.fitColors();
    }
    if (headsChanged && !inheritedChanged) this.place();

    // A region's outline is found only while it shows; shown again, it is sampled.
    const outline =
      (readLineWidth(context.display) ?? DEFAULT_LINE_WIDTH) > 0 ||
      this.halo.width > 0 ||
      this.halo.varies ||
      this.marked;
    const shown = outline && !this.outline;
    this.outline = outline;

    const stage = context.stage;
    if (!isSetStage(stage)) return;
    if (shown || !this.requests.has(stage)) this.sample(stage, true, 'definition');
    else this.requests.keep(stage);
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (!isSetStage(stage)) return;
    if (this.requests.has(stage)) return;
    // A fit this layer reported (ticket 1315): new colors, fits kept. A
    // frame of an animation keeps them too, and the extent (ticket 2741).
    this.sample(stage, cause !== 'fit' && cause !== 'frame', cause);
  }

  /**
   * Sample, upload, fit the colors and report the extent, then sample
   * again for the view if it has outgrown what the run made: one chain of
   * requests (D42 W3), whose answers replace what is drawn.
   */
  private sample(source: CellStage, refit: boolean, cause: RerunCause | 'definition'): void {
    const chain = this.requests.begin(source);
    this.viewSamples.settle.cancel();
    // Where the view is yet to fit the curve, its own scale comes first.
    const fit = cause === 'definition' && (this.view.fits('x') || this.view.fits('y'));
    const quiet = cause === 'frame';
    const after = ({ set }: SetAnswer) => {
      if (refit) this.fitColors();
      if (cause !== 'frame') reportSetExtent(this, this.view, set);
      // The view as it is now: the extent may have moved it.
      const ranges = viewRanges(this.view, source.axes);
      const another = this.viewSamples.forAnother(source, ranges);
      if (this.viewSamples.outgrown(source, ranges) || (cause === 'definition' && another)) {
        this.sampleForView(source, chain, quiet);
      } else if (cause === 'value' && another) this.viewSamples.settle.poke();
    };
    chain.request(setRanges(source, this.view, this.outline, fit), quiet, { after });
  }

  /** The same curve, sampled for the view it is shown in (ticket 2576). */
  private sampleForView(source: CellStage, chain: Chain<SetAnswer>, quiet = false): void {
    this.viewSamples.settle.cancel();
    chain.request(setRanges(source, this.view, this.outline, false), quiet);
  }

  /** Push the last set, and per vertex its attributes, to the renderer. */
  private upload(): void {
    const out = this.lastSet;
    if (!out) return;
    const marks = marksOf(this.mark, out.members, out.xs.length);
    if (!this.renderer.perVertex) {
      this.attributes = {};
      // One halo for all its lines.
      this.renderer.setMark(this.mark, marks !== null);
      this.place();
      return;
    }
    const { source } = this.requests;
    // The selected member drawn apart (tickets 2314, 2430).
    const split = selectionSplit(
      this.selection,
      out.members,
      source,
      this.drawn?.out ?? out,
      source ? viewRanges(this.view, source.axes) : undefined
    );
    if (split?.attributes && this.drawn) {
      split.attributes = perPoint(split.attributes, this.drawn.of);
    }
    this.attributes = lineAttributes(out, {
      source,
      cellId: this.cellId,
      inherited: this.inherited,
      split,
      mark: this.mark,
    });
    this.sampleColors = this.attributes.color !== undefined;
    this.renderer.setMark(this.mark, marks === 'all');
    this.place();
  }

  /**
   * Hand the last set to the renderers: as it is with no heads, or cut
   * under its heads and the heads placed (ticket 2267), at the current
   * scale.
   */
  private place(): void {
    const out = this.lastSet;
    if (!out) return;
    const perVertex = this.renderer.perVertex;
    const h = this.headRenderer;
    if (this.ends === 'none' || !h) {
      this.placedScale = null;
      this.lastHeads = null;
      h?.setData([], [], [], []);
      if (perVertex) this.renderer.setData(out.xs, out.ys, out.breakBefore, this.attributes);
      else this.renderer.setData(out.xs, out.ys, out.breakBefore);
      this.renderer.setMembers(out.members ?? null);
      return;
    }
    const keys = ['width', 'color', 'opacity', 'dashScale', 'haloWidth', 'marked'] as const;
    const present = keys.filter(k => this.attributes[k] !== undefined);
    const channels: VertexChannel[] = present.map(k => ({
      data: this.attributes[k]!,
      stride: k === 'color' ? 4 : 1,
    }));
    const sizes = out.attributes?.['line-head-size'];
    const size = (i: number) => {
      const v = sizes?.[i];
      return v !== undefined && Number.isFinite(v) && v >= 0 ? v : this.headSize;
    };
    const [sx, sy] = this.scale();
    this.placedScale = [sx, sy];
    // The members ride along, for the pick (ticket 2312): a cut stays on its own curve.
    if (out.members) channels.push({ data: out.members, stride: 1 });
    const placed = placeHeads(out.xs, out.ys, out.breakBefore, this.ends, size, sx, sy, channels);
    const cut: LineAttributes = {};
    present.forEach((k, i) => (cut[k] = placed.channels[i]));
    if (perVertex) this.renderer.setData(placed.xs, placed.ys, placed.breakBefore, cut);
    else this.renderer.setData(placed.xs, placed.ys, placed.breakBefore);
    this.renderer.setMembers(out.members ? placed.channels[present.length] : null);
    h.setMembers(out.members ? placed.vertex.map(i => out.members![i]) : null);
    // Each head in the paint of the end it points at.
    const pick = (data: ArrayLike<number> | undefined, stride = 1) => {
      if (!data) return null;
      const v = new Float64Array(placed.vertex.length * stride);
      placed.vertex.forEach((i, k) => {
        for (let m = 0; m < stride; m++) v[k * stride + m] = data[i * stride + m];
      });
      return v;
    };
    const marked = pick(this.attributes.marked);
    h.setMark(
      this.mark,
      marked ? Uint8Array.from(marked) : marksOf(this.mark, out.members, out.xs.length) && 'all'
    );
    const opacity = pick(this.attributes.opacity);
    const width = pick(this.attributes.width);
    h.setPerInstance({
      color: pick(this.attributes.color, 4),
      // An end whose opacity or width is undefined is not drawn: neither is its head.
      lineWidth:
        width || opacity
          ? placed.vertex.map((_, k) =>
              (width && !(width[k] >= 0)) || (opacity && !Number.isFinite(opacity[k])) ? -1 : 0
            )
          : null,
      opacity: opacity ? opacity.map(o => Math.min(1, Math.max(0, o))) : null,
      headSize: pick(sizes),
      // A head has its shaft's halo, here the end's (ticket 2310).
      haloWidth: pick(this.attributes.haloWidth),
    });
    h.setData(placed.x0, placed.y0, placed.x1, placed.y1);
    this.lastHeads = { x0: placed.x0, y0: placed.y0, x1: placed.x1, y1: placed.y1 };
  }

  /** The color expression's fits (ticket 1315), measured over the whole set and reported. */
  private fitColors(): void {
    if (!this.renderer.perVertex) return;
    const out = this.lastSet;
    const { source } = this.requests;
    if (!out || !source) return;
    // A `line`'s colors are one per line.
    const { attributes } = this.drawn?.out ?? out;
    reportFits(source, this.cellId, attributes, () => true, this.report);
  }

  /** The line and its heads, which overlap. */
  private strokers(frame: FrameContext): Stroker[] {
    if (!this.lastSet || this.lastSet.xs.length === 0) return [];
    if (this.ends === 'none' || !this.headRenderer) return [this.renderer];
    this.headRenderer.setPixelRatio(frame.dpr);
    return [this.renderer, this.headRenderer];
  }

  /** The line's halo and its heads', which `draw` draws first. */
  drawHalo(pass: GPURenderPassEncoder, frame: FrameContext): void {
    drawTogether(pass, this.strokers(frame), frame.canvasPxWidth, frame.canvasPxHeight, true);
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.drawHalo(pass, frame);
    drawTogether(pass, this.strokers(frame), frame.canvasPxWidth, frame.canvasPxHeight, false);
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    if (!this.lastSet || this.lastSet.xs.length === 0) return;
    const entry = entries.add();
    this.renderer.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entry);
    if (this.ends !== 'none' && this.headRenderer) {
      this.headRenderer.setPixelRatio(frame.dpr);
      this.headRenderer.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entry);
    }
  }

  /**
   * D59 P3 (tickets 2314, 2430): the selected member drawn apart. A set
   * drawn with one width for all its lines cannot: none of its properties.
   */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    if (!this.lastSet?.members) return null;
    if (!this.renderer.perVertex) return [];
    if (!sameSelection(selection, this.selection)) {
      this.selection = selection;
      this.upload();
    }
    return [...LINE_MEMBER_PROPERTIES, 'line-color'];
  }

  /** Ticket 2654: the selection's halo, round its member alone. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    if (mark) {
      this.renderer.prepareHalo();
      this.headRenderer?.prepareHalo();
    }
    // A region's outline is found only while it shows.
    const { source } = this.requests;
    if (!this.outline && this.marked && source) {
      this.outline = true;
      this.sample(source, false, 'fit');
      return;
    }
    this.upload();
  }

  private get marked(): boolean {
    return this.mark !== null && this.mark.member !== null;
  }

  isCollection(): boolean {
    return severalMembers(this.lastSet?.members);
  }

  /** D59 P1 (ticket 2313): the nearest point of the member's curve, and its parameter. */
  locate(query: PickQuery): PickDetail | null {
    return this.lastSet ? locateOnLines(this.lastSet, query) : null;
  }

  /** Whether a resample for the view is waiting for it to rest (`Plot.whenIdle`). */
  busy(): boolean {
    return this.viewSamples.settle.pending;
  }

  destroy(): void {
    this.viewSamples.settle.cancel();
    this.view.clearExtent(this);
    this.renderer.destroy();
    this.headRenderer?.destroy();
  }
}
