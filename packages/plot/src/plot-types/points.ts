/**
 * Points (D54 §1, ticket 0077): a point, a finite point set, or a
 * set-builder with only stepped parameters, drawn as markers by the
 * `PointRenderer`. `display.type: "curve"` on points joins the same
 * points with `SetLinesLayer` instead.
 *
 * The cell's stage is `cpu-points` (coordinates are constants or uniform
 * slots) or `cpu-sample-sweep` with `points` output; either way the layer
 * asks the evaluator for a `SetOutput` and uploads it. A slider re-runs
 * the stage (`rerun`): a buffer write, no shader module or pipeline.
 * Pan and zoom only move the markers; `pointSize` is in CSS pixels, so a
 * marker keeps its size under zoom. Both axes' extents are reported for
 * auto-fit.
 *
 * Display properties (`declarative/properties.ts` `POINT`): the inside
 * `point-color` (`"none"` for a hollow marker), the border
 * `point-line-color` and `point-line-width` (D58 P5, ticket 2269),
 * `point-size`, `point-shape` and `point-opacity`. Each is a uniform of
 * the one pipeline, so changing any builds nothing.
 *
 * Per point (ticket 0540): on a stepped set, the size, both colors, the
 * opacity and the border width may read the set's names
 * (`"point-size": "4 + k/2"`); the sweep computes them beside the points
 * (`SetOutput.attributes`), and the layer hands them to `setPerPoint`,
 * storage buffers read under a uniform flag. An undefined value takes the
 * inherited one (D38, ticket 0520), but for a border width, whose
 * undefined value leaves the point out.
 *
 * A color expression (ticket 2064, D40 C6, C11): one color arrives in
 * the display and is `setColor`'s; a color per point is the evaluator's
 * `sampleColors` over the sweep's attributes (`curveColors`), the
 * undefined ones taking the inherited color. Its fitted calls are measured over the whole set, which
 * does not move with the view, and reported (`LayerReporter.fit`) after
 * each run of the stage that a fit did not cause.
 *
 * A drag handle (tickets 2225, 2228): the plot says which points a
 * pointer can drag (`setHandles`) and gives the display as resolved on
 * such a point (`handleDisplay`), whose defaults of the border and the
 * halo are the handle's white ring and dark edge
 * (`PropertySpec.draggableDefault`). When every point is a handle that
 * display is the uniforms'; when some are, the size, the border's width
 * and color and the halo's width are per point, as is each property that reads
 * `draggable`, a color included (`setDraggableState`, ticket 2437).
 */

import { PointRenderer, MARKERS, type Marker } from '../render/webgpu/points.js';
import type { SetOutput } from '@versiera/core/evaluator';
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
import { parseColor } from '../declarative/display.js';
import { readColor } from './line-paint.js';
import { isSetStage, reportSetExtent, runSet } from './set-lines.js';
import { elementNumbers } from './per-element.js';
import { curveColors, reportFits } from './fit-samples.js';
import { readHalo } from './halo.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locatePoint } from './locate.js';
import {
  POINT_MEMBER_COLORS,
  POINT_MEMBER_PROPERTIES,
  memberColors,
  sameSelection,
  sameState,
  marksOf,
  sameMark,
  type SelectionMark,
  selectionSplit,
  splitAttributes,
  splitColors,
  splitOf,
  type MemberSelection,
  type MemberState,
  type Split,
} from './selection.js';

const DEFAULT_COLOR: [number, number, number, number] = [0.122, 0.467, 0.706, 1];
const DEFAULT_POINT_SIZE = 6;

function readNumber(display: Display, key: string, max = Infinity): number | null {
  const v = display[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null;
}

function readMarker(display: Display): Marker {
  const m = display['point-shape'];
  return typeof m === 'string' && (MARKERS as readonly string[]).includes(m)
    ? (m as Marker)
    : 'circle';
}

const TRANSPARENT: [number, number, number, number] = [0, 0, 0, 0];

/** The inside (D58 P5): `point-color`, transparent for `"none"`. */
function readFill(display: Display): [number, number, number, number] {
  const f = display['point-color'];
  if (f === 'none') return TRANSPARENT;
  return (typeof f === 'string' && parseColor(f)) || DEFAULT_COLOR;
}

/** The border's color (D58 P5): `point-line-color`. */
function readLineColor(display: Display): [number, number, number, number] {
  return readColor(display, 'point-line-color') ?? DEFAULT_COLOR;
}

export class PointsLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'points';

  private renderer: PointRenderer;
  private view: View;
  private source: CellStage | null = null;
  /** Number of runs of the stage so far. Read by tests. */
  sampleCount = 0;
  /** The last set pushed to the renderer. Read by tests. */
  lastSet: SetOutput | null = null;
  /** The selected point, drawn apart (ticket 2314). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  private display: Display;
  /** Ticket 2228: the display on a point a pointer can drag; null when it is `display`. */
  private handleDisplay: Display | null = null;
  /** Ticket 2228: the indices of the points with a drag handle; null for none. */
  private handleSet: ReadonlySet<number> | null = null;
  /**
   * Tickets 2228, 2437: what `draggable` changes on a handle, when only
   * some points are handles.
   */
  private draggableState: MemberState | null = null;
  private readonly report: LayerReporter;
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;
  /** The cell as written: whether its halo width is an expression. */
  private cell: LayerUpdateContext['cell'];
  /** The per-point values last given to the renderer. Read by tests. */
  perPoint: {
    sizes: Float32Array | null;
    colors: Float32Array | null;
    opacities: Float32Array | null;
    lineColors: Float32Array | null;
    lineWidths: Float32Array | null;
    haloWidths: Float32Array | null;
  } = {
    sizes: null,
    colors: null,
    opacities: null,
    lineColors: null,
    lineWidths: null,
    haloWidths: null,
  };

  private readonly services: LayerCreateContext['services'];

  constructor(ctx: LayerCreateContext) {
    this.view = ctx.view;
    this.display = ctx.display;
    this.report = ctx.report ?? NO_REPORTER;
    this.cellId = ctx.cell.id;
    this.cell = ctx.cell;
    this.services = ctx.services;
    this.renderer = new PointRenderer({
      device: ctx.services.device,
      format: ctx.services.format,
      lineColor: readLineColor(ctx.display),
      pointSize: readNumber(ctx.display, 'point-size') ?? DEFAULT_POINT_SIZE,
      marker: readMarker(ctx.display),
      fill: readFill(ctx.display),
      lineWidth: readNumber(ctx.display, 'point-line-width') ?? 0,
      opacity: readNumber(ctx.display, 'point-opacity', 1) ?? 1,
    });
    this.update({
      cell: ctx.cell,
      drawing: ctx.drawing,
      display: ctx.display,
      ...(ctx.handleDisplay ? { handleDisplay: ctx.handleDisplay } : {}),
      view: ctx.view,
      stage: ctx.stage,
    });
    this.setView(ctx.view);
  }

  setView(view: View): void {
    this.view = view;
    this.renderer.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
  }

  update(context: LayerUpdateContext): void {
    this.display = context.display;
    this.handleDisplay = context.handleDisplay ?? null;
    this.cell = context.cell;
    this.applyUniforms();
    const stage = context.stage;
    if (isSetStage(stage) && (this.source === null || stage.key !== this.source.key)) {
      this.run(stage);
      return;
    }
    if (isSetStage(stage)) this.source = stage;
    this.writePerPoint();
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (!isSetStage(stage)) return;
    if (this.source !== null && stage.key === this.source.key) return;
    // A fit this layer reported (ticket 2064): new colors, fits kept. A
    // frame of an animation keeps them too, and the extent (ticket 2741).
    this.run(stage, cause !== 'fit' && cause !== 'frame', cause !== 'frame');
  }

  private run(source: CellStage, refit = true, extent = true): void {
    this.source = source;
    const out = runSet(source, this.view);
    if (!out) return;
    this.sampleCount++;
    const before = this.handles;
    this.lastSet = out;
    // Ticket 2228: a new count may make the handles all, or some, of the points.
    if (this.handles !== before) this.applyUniforms();
    this.renderer.setData(out.xs, out.ys);
    this.renderer.setMembers(out.members ?? null);
    this.writePerPoint();
    // The color expression's fits (ticket 2064), over the whole set.
    if (refit) reportFits(source, this.cellId, out.attributes, () => true, this.report);
    if (extent) reportSetExtent(this, this.view, out);
  }

  /** Per-point sizes and colors (ticket 0540) from the last set and the display. */
  private writePerPoint(): void {
    const out = this.lastSet;
    const d = this.uniformDisplay;
    const count = out?.xs.length ?? 0;
    this.renderer.setMark(this.mark, marksOf(this.mark, out?.members, count));
    // Ticket 2228: where some points are handles, the handle's defaults
    // per point; then what reads `draggable` on the handles (ticket
    // 2437), and the selected point (tickets 2314, 2430), drawn apart.
    const splits = this.splits();
    const own = splitAttributes(
      this.handleAttributes(out?.attributes, count),
      count,
      splits,
      POINT_MEMBER_PROPERTIES
    );
    const sizes = elementNumbers(
      own?.['point-size'],
      readNumber(d, 'point-size') ?? DEFAULT_POINT_SIZE
    );
    // A color per point (ticket 2064), the inside's and the border's (D58
    // P5); none, every point takes the display's.
    const colors =
      memberColors(
        this.source,
        this.cellId,
        'point-color',
        out?.attributes,
        count,
        readFill(d),
        splits
      ) ?? null;
    const lineColors =
      splitColors(
        (out && this.source
          ? curveColors(
              this.source,
              this.cellId,
              'point-line-color',
              out.attributes,
              count,
              readLineColor(d)
            )
          : undefined) ??
          this.handleLineColors(count) ??
          undefined,
        'point-line-color',
        readLineColor(d),
        count,
        splits,
        this.source,
        this.cellId
      ) ?? null;
    // A border width per point (ticket 2269): an undefined one leaves its
    // point out (`not-drawn`), so the values go as they are, NaN and all.
    const widths = own?.['point-line-width'];
    const lineWidths = widths ? new Float32Array(widths) : null;
    // An opacity per point (ticket 2161), as a segment's: an undefined one
    // takes the inherited `point-opacity`.
    const opacities = elementNumbers(
      own?.['point-opacity'],
      readNumber(d, 'point-opacity', 1) ?? 1
    );
    // A halo width per point (ticket 2268): an undefined one takes the cell's.
    const halos = own?.['point-halo-width'];
    const haloWidths = halos ? new Float32Array(halos) : null;
    const same = (a: Float32Array | null, b: Float32Array | null) =>
      a === b ||
      (a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]));
    const next = { sizes, colors, opacities, lineColors, lineWidths, haloWidths };
    const keys = Object.keys(next) as (keyof typeof next)[];
    if (keys.every(k => same(next[k], this.perPoint[k]))) return;
    this.perPoint = next;
    this.renderer.setPerPoint(sizes, colors, opacities, lineColors, lineWidths, haloWidths);
  }

  /** Ticket 2654: the selection's halo, round its member alone. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    this.writePerPoint();
  }

  /** Ticket 2219: `point-drags`, the only sliders a drag moves; undefined for all. */
  get drags(): readonly string[] | undefined {
    const v = this.display['point-drags'];
    return Array.isArray(v) ? (v as readonly string[]) : undefined;
  }

  /**
   * Ticket 2228: the points of this cell a pointer can drag, by index,
   * as the plot found them (`pointHandles`); null for none.
   */
  setHandles(indices: ReadonlySet<number> | null): void {
    const next = indices && indices.size > 0 ? indices : null;
    const prev = this.handleSet;
    if (
      next === prev ||
      (next && prev && next.size === prev.size && [...next].every(i => prev.has(i)))
    ) {
      return;
    }
    this.handleSet = next;
    this.applyUniforms();
    this.writePerPoint();
  }

  /** Ticket 2228: whether all, some or none of the points have a drag handle. */
  get handles(): 'all' | 'some' | 'none' {
    const set = this.handleSet;
    if (!set) return 'none';
    const n = this.lastSet?.xs.length ?? 0;
    for (let i = 0; i < n; i++) if (!set.has(i)) return 'some';
    return 'all';
  }

  /**
   * Tickets 2228, 2437: where only some points are handles, what
   * `draggable` changes on them (each number's and each color's value
   * off and on a handle), or null. The properties it draws per point.
   */
  setDraggableState(state: MemberState | null): readonly string[] {
    if (!sameState(state, this.draggableState)) {
      this.draggableState = state;
      this.writePerPoint();
    }
    return [...POINT_MEMBER_PROPERTIES, ...POINT_MEMBER_COLORS];
  }

  /** Whether member `member`'s points have drag handles (ticket 2437). */
  isHandleMember(member: number): boolean {
    const set = this.handleSet;
    const out = this.lastSet;
    if (!set || !out) return false;
    for (let i = 0; i < out.xs.length; i++) {
      if ((out.members ? out.members[i] : 0) === member && set.has(i)) return true;
    }
    return false;
  }

  /**
   * The points drawn apart: the handles, by what `draggable` changes
   * (where some points are), then the selected point.
   */
  private splits(): (Split | null)[] {
    const out = this.lastSet;
    const source = this.source;
    const view = source ? viewRanges(this.view, source.axes) : undefined;
    const set = this.handleSet;
    const drag =
      this.handles === 'some' && set && this.draggableState
        ? splitOf(this.draggableState, i => set.has(i), source, out, view)
        : null;
    return [drag, selectionSplit(this.selection, out?.members, source, out, view)];
  }

  /** The display of the uniforms: the handle's when every point is one. */
  private get uniformDisplay(): Display {
    return this.handles === 'all' && this.handleDisplay ? this.handleDisplay : this.display;
  }

  /** Write the uniforms from the display in effect: no buffer is resized. */
  private applyUniforms(): void {
    const d = this.uniformDisplay;
    this.renderer.setFill(...readFill(d));
    this.renderer.setLineColor(...readLineColor(d));
    const size = readNumber(d, 'point-size');
    if (size !== null) this.renderer.setPointSize(size);
    this.renderer.setMarker(readMarker(d));
    this.renderer.setOpacity(readNumber(d, 'point-opacity', 1) ?? 1);
    this.renderer.setLineWidth(readNumber(d, 'point-line-width') ?? 0);
    // Ticket 2268: the halo round each marker, drawn in the plot's halo
    // pass. Where some points are handles, their halo (the handle's edge)
    // is per point; its color is the handles' where the others have none.
    const halo = readHalo(d, 'point-halo', this.cell);
    const handleHalo =
      this.handles === 'some' && this.handleDisplay && halo.width === 0
        ? readHalo(this.handleDisplay, 'point-halo', this.cell)
        : null;
    this.renderer.setHalo(halo.width, handleHalo?.color ?? halo.color);
  }

  /**
   * Ticket 2228: `attributes` with, where some points are handles, the
   * handle's defaults of the size and of the border and halo widths set
   * per point where they differ. A property already computed per point keeps its values.
   */
  private handleAttributes(
    attributes: Readonly<Record<string, Float64Array>> | undefined,
    count: number
  ): Readonly<Record<string, Float64Array>> | undefined {
    const set = this.handleSet;
    const hd = this.handleDisplay;
    if (this.handles !== 'some' || !set) return attributes;
    const pairs: Record<string, readonly [number, number]> = {};
    const unset = {
      'point-size': DEFAULT_POINT_SIZE,
      'point-line-width': 0,
      'point-halo-width': 0,
    };
    for (const [key, fallback] of Object.entries(unset)) {
      if (!hd) continue;
      const off = readNumber(this.display, key) ?? fallback;
      const on = readNumber(hd, key) ?? fallback;
      if (off !== on) pairs[key] = [off, on];
    }
    let out: Record<string, Float64Array> | undefined;
    for (const [key, [off, on]] of Object.entries(pairs)) {
      if (!POINT_MEMBER_PROPERTIES.includes(key) || attributes?.[key]) continue;
      const values = new Float64Array(count);
      for (let i = 0; i < count; i++) values[i] = set.has(i) ? on : off;
      (out ??= { ...attributes })[key] = values;
    }
    return out ?? attributes;
  }

  /**
   * Ticket 2228: where some points are handles and the handle's border
   * color differs, the border's color per point; else null.
   */
  private handleLineColors(count: number): Float32Array | null {
    const set = this.handleSet;
    if (this.handles !== 'some' || !set || !this.handleDisplay) return null;
    const off = readLineColor(this.display);
    const on = readLineColor(this.handleDisplay);
    if (off.every((v, i) => v === on[i])) return null;
    const out = new Float32Array(4 * count);
    for (let i = 0; i < count; i++) out.set(set.has(i) ? on : off, 4 * i);
    return out;
  }

  /**
   * Ticket 0494: the marker's diameter on screen, CSS px, with its border
   * and its halo: what a pointer must land in to grab the point.
   */
  get markerSize(): number {
    const d = this.handles !== 'none' && this.handleDisplay ? this.handleDisplay : this.display;
    const size = readNumber(d, 'point-size') ?? DEFAULT_POINT_SIZE;
    return (
      size + (readNumber(d, 'point-line-width') ?? 0) + 2 * (readNumber(d, 'point-halo-width') ?? 0)
    );
  }

  /** The renderer, for tests: its `state` is the uniforms in effect. */
  get markers(): PointRenderer {
    return this.renderer;
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.renderer.setPixelRatio(frame.dpr);
    this.renderer.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    this.renderer.setPixelRatio(frame.dpr);
    this.renderer.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entries.add());
  }

  /** D59 P3 (ticket 2314): the selected point drawn apart. */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    // A single point (or a list of one) is drawn as one drawing: it reads
    // its own `selected`, which takes any property, a color included.
    if (!this.lastSet?.members || this.lastSet.xs.length <= 1) {
      if (this.selection) {
        this.selection = null;
        this.writePerPoint();
      }
      return null;
    }
    if (!sameSelection(selection, this.selection)) {
      this.selection = selection;
      this.writePerPoint();
    }
    return [...POINT_MEMBER_PROPERTIES, ...POINT_MEMBER_COLORS];
  }

  isCollection(): boolean {
    return (this.lastSet?.xs.length ?? 0) > 1;
  }

  /** D59 P1 (ticket 2313): the member's own point. */
  locate(query: PickQuery): PickDetail | null {
    return this.lastSet ? locatePoint(this.lastSet, query) : null;
  }

  destroy(): void {
    this.view.clearExtent(this);
    this.renderer.destroy();
  }
}
