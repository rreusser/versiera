/**
 * explicit2D — single-dependent / single-independent form. Renders as a
 * 1D line.
 *
 * Inference: the math pipeline's drawable phase (ticket 0053) calls a
 * cell an `explicit-curve` and this module only draws it:
 *
 *   y = sin(x), sin(x)               → sampled over x, plotted along y
 *   x = cos(y)                       → sampled over y, plotted along x
 *
 * Layer flow (Function1DLayer, ticket 0057):
 *   1. Take this cell's `CellStage`: a `cpu-sample-curve` stage of the
 *      compiled plan and the evaluator that runs it. Definitions in other
 *      cells are already compiled into the stage's kernel; sliders are
 *      uniform slots the evaluator holds.
 *   2. Samples come from the evaluation client (`CellStage.client`,
 *      D42): the adaptive sampler over a 3× window around the view
 *      (tickets 0070, 0071, 0301), run inline or in a worker. The layer
 *      never evaluates the expression.
 *   3. Re-sampling fires when the stage's key changes (its code or the
 *      slot values it reads), on `rerun` after a slider moves, and from
 *      `setView` (once per rendered frame) when `evaluator.onViewChange`
 *      says the view outgrew the samples. Pan/zoom inside those bounds
 *      costs no CPU work.
 *   4. The auto-fit stays here (view policy, ticket 0255): a
 *      definition-driven sample runs with `fit` on the dependent axis,
 *      reports the in-view extent away from poles, and re-samples when
 *      the fit moved the dependent span past the window policy's bound.
 *   5. Push xs/ys and the break indices into the LineRenderer.
 *
 * Display properties: `color`, `lineWidth`, `dash` and `omit`, declared
 * in `declarative/display.ts` (ticket 0038).
 *
 * Per-sample display (ticket 0065): a `lineWidth` or `color` that varies
 * along the curve arrives with the samples, as `CurveOutput.attributes`,
 * computed by the same stage run as the points. Every curve draws with
 * one per-vertex `LineRenderer`, built once with the layer: what varies
 * is a uniform flag, so a plain curve costs no other shader, and setting
 * or clearing a per-sample `color` or `lineWidth` builds no shader or
 * pipeline (ticket 0434). A slider step re-runs the stage and re-uploads
 * the buffer.
 *
 * A color expression (ticket 1315, D40 C6, C11): one color reaches the
 * layer as a CSS string in its display, drawn by `setColor`. A color per
 * sample is the evaluator's (`sampleColors`) over the output's
 * attributes, one RGBA per vertex, the undefined samples taking the
 * inherited color. Its fitted calls (`normalize`, `centered` with no
 * range) are measured over the samples in view and reported
 * (`LayerReporter.fit`): at once for new samples or a display edit, and,
 * for a pan or zoom, held while the view moves and measured once it
 * settles, as a scalar field's range is (ticket 0433). The plot writes
 * them and re-runs the stage with the cause `'fit'`, which takes the new
 * colors without measuring again.
 */

import { LineRenderer } from '../render/webgpu/data-lines.js';
import { POLE_MARGIN, type CurveOutput } from '@versiera/core/evaluator';
import {
  ZOrder,
  viewRanges,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
  type LayerReporter,
  NO_REPORTER,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { Settle } from '../render/settle.js';
import type { RerunCause } from '../declarative/layer.js';
import { StageRequests } from './stage-requests.js';
import { linePaint, lineAttributes, paintLine, type RGBA } from './line-paint.js';
import { ViewSamples } from './view-samples.js';
import { reportFits } from './fit-samples.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateOnLines, severalMembers } from './locate.js';
import {
  LINE_MEMBER_PROPERTIES,
  readsSelected,
  sameSelection,
  marksOf,
  sameMark,
  selectionSplit,
  type MemberSelection,
  type SelectionMark,
} from './selection.js';

export class Function1DLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** kind tag — Plot's reconciler reads this for position-based reuse. */
  readonly kind = 'explicit2D';

  private renderer: LineRenderer;
  /** Held for reportExtent/clearExtent — same View reference for our lifetime. */
  private view: View;
  private services: LayerCreateContext['services'];
  /** The independent-axis window last seen; null until the colors are first fitted (ticket 0433). */
  private colorWindow: [number, number] | null = null;
  /** The held view refit of the color expression's fits (ticket 0433). */
  private readonly colorSettle: Settle;
  /** When the samples are made again for the view (ticket 2575). */
  private readonly viewSamples: ViewSamples;
  private readonly report: LayerReporter;
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;

  /** What is asked of the evaluation client and which answer is drawn (D42 W3). */
  private readonly requests = new StageRequests<CurveOutput>({
    read: (outputs, id) => outputs.curves[id],
    draw: s => {
      this.lastSamples = s;
      this.upload();
    },
    pinned: () => readsSelected(this.selection),
  });
  /**
   * True for `x = g(y)`: samples run over the view's y range and the
   * values are plotted along x.
   */
  private transposed = false;
  /** The window its extent was last reported over. */
  private reportedOver: [number, number] | null = null;
  /**
   * Whether the extent was reported again for a window another drawing
   * moved (ticket 2584). Once for each definition, value or view: two
   * curves that each moved the other's window would never settle.
   */
  private followed = false;
  /** The view's `applied` when last seen. */
  private applied = -1;
  /** Number of resamples so far. Read by tests. */
  resampleCount = 0;
  /** The last samples pushed to the renderer. Read by tests. */
  lastSamples: CurveOutput | null = null;
  /** The selected member, drawn apart (ticket 2314). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  /** The line's color: an undefined sample of a color per sample takes it. */
  private currentColor: RGBA;
  /** Whether the last upload had a color per sample (ticket 1315). */
  private sampleColors = false;

  constructor(ctx: LayerCreateContext) {
    this.view = ctx.view;
    this.report = ctx.report ?? NO_REPORTER;
    this.cellId = ctx.cell.id;
    // The refit runs in the frame this asks for (`holdColors`).
    this.colorSettle = new Settle(() => this.report.invalidate());
    this.viewSamples = new ViewSamples(() => this.report.invalidate());
    this.services = ctx.services;

    const paint = linePaint(ctx.display);
    this.currentColor = paint.color;

    // One renderer for the layer's lifetime, per vertex whatever the
    // display says: the per-vertex shader draws a plain curve when no
    // attribute is set (its flags are 0), so turning a per-sample `color` or a
    // per-sample `lineWidth` on or off is a buffer upload, never a new
    // pipeline (ticket 0434).
    this.renderer = new LineRenderer({
      device: this.services.device,
      format: this.services.format,
      ...paint,
      perVertex: true,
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
    // Plot calls this once per rendered frame, so a drag resamples at
    // most once per frame, and only when the view outgrows the samples.
    const { source } = this.requests;
    const seen = this.reportedOver;
    const [along, values] = this.transposed ? (['y', 'x'] as const) : (['x', 'y'] as const);
    // A view a definition or a reset applied may have moved the window the
    // values are fitted over, though both its ends are written (ticket 2834).
    const applied = view.applied !== this.applied;
    this.applied = view.applied;
    if (applied) this.followed = false;
    if (
      source &&
      seen &&
      !this.followed &&
      !view.navigated &&
      (view.fits(along) || (applied && view.fits(values))) &&
      this.independentRange(view).some((end, k) => end !== seen[k])
    ) {
      this.resample(source, view, true);
      this.followed = true;
    } else if (source && this.viewSamples.due(source, view, this.ranges(view))) {
      // A view-driven resample does not report its extent: the report
      // shapes the auto-fit (and the reset target, which is fitted to
      // the definition's x range), and must not follow the user's pan.
      this.resample(source, view, false);
    }
    this.renderer.setPixelRatio(view.dpr);
    this.renderer.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    this.holdColors(view);
  }

  /**
   * A view change: keep the color fits while the view moves, and refit
   * it once it settles (ticket 0433). Plot calls `setView` every frame,
   * so only a moved window counts.
   */
  private holdColors(view: View): void {
    const [lo, hi] = this.independentRange(view);
    const w = this.colorWindow;
    if (!w) return this.fitColors(view);
    if (w[0] === lo && w[1] === hi) {
      if (this.colorSettle.take()) this.fitColors(view);
      return;
    }
    this.colorWindow = [lo, hi];
    this.colorSettle.poke();
  }

  update(context: LayerUpdateContext): void {
    // Display first — color/width changes are instant and don't trigger
    // a resample.
    const was = this.currentColor;
    const { color } = paintLine(this.renderer, context.display, context.cell);
    if (color) this.currentColor = color;
    const inheritedChanged = this.sampleColors && this.currentColor.some((c, k) => c !== was[k]);
    // The undefined samples' color is written per vertex: a new one re-uploads.
    if (inheritedChanged) this.upload();
    this.fitColors(context.view);

    const stage = context.stage;
    if (!stage || stage.stage.kind !== 'cpu-sample-curve') return;
    if (this.requests.has(stage)) this.requests.keep(stage);
    else this.resample(stage, context.view, true, 'definition');
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (stage.stage.kind !== 'cpu-sample-curve') return;
    if (this.requests.has(stage)) return;
    // A fit this layer reported (ticket 1315): the same window, new
    // colors; the extent and the fits stay as they are. A frame of an
    // animation holds them too (ticket 2741): the curve moves in the view.
    this.resample(stage, this.view, cause !== 'fit' && cause !== 'frame', cause);
  }

  /** The evaluator's view, with the dependent axis fitted when `fit`. */
  private ranges(view: View, fit = false): ReturnType<typeof viewRanges> {
    const { source } = this.requests;
    const axes = source?.axes ?? [];
    // `fit` names the view axis the curve's values run along (D33 §2).
    const dep =
      source?.stage.kind === 'cpu-sample-curve' ? axes[this.transposed ? 0 : 1] : undefined;
    return viewRanges(view, axes, fit && dep !== undefined ? [dep] : []);
  }

  /**
   * Run the stage → push to renderer. `reportExtent` is true for
   * definition-driven samples (a new or changed stage), false for
   * view-driven ones. A new definition is sampled for the view it is
   * shown in at once; a slider's step once the slider rests, and an
   * animation's frame not: the next one replaces it.
   *
   * The runs are one chain of requests (`StageRequests`): the samples
   * drawn stay until the chain's last answer replaces them.
   */
  private resample(
    source: CellStage,
    view: View,
    reportExtent: boolean,
    cause: RerunCause | 'definition' | 'view' = 'view'
  ): void {
    const stage = source.stage;
    if (stage.kind !== 'cpu-sample-curve') return;
    const chain = this.requests.begin(source);
    // Sampled along the vertical: `x = g(y)`, or `y = f(x)` under
    // `display.axes: ["y", "x"]` (D33 §3 case 4).
    this.transposed = stage.independent === source.screen[1];
    this.resampleCount++;
    this.viewSamples.settle.cancel();
    const quiet = cause === 'frame';
    if (reportExtent) this.followed = false;
    // New samples for the definition or a slider refit the colors; a
    // resample that follows the view keeps it until the view settles.
    const after = () => (reportExtent ? this.fitColors(view) : this.holdColors(view));
    if (!reportExtent) return chain.request(this.ranges(view), quiet, { after });
    // Report this layer's natural extent along the dependent axis so
    // the View can auto-fit when the user didn't pin it. The evaluator
    // refines at the in-view grid's own value range (`fit`) and returns
    // the grid and the poles it found; only in-view samples count
    // (wild tails such as gamma(|x|+1) at x=±60 would crush the fit),
    // and samples within POLE_MARGIN of the visible width of a pole
    // are left out (tan(x) fit to ±782, ticket 0255).
    // With the range pinned there is nothing to fit: the view's own scale.
    const fit = view.fits(this.transposed ? 'x' : 'y');
    const before = (s: CurveOutput) => {
      const [lo, hi] = this.independentRange(view);
      if (s.grid) {
        const raw = finiteRangeInWindow(s.grid.xs, s.grid.ys, [lo, hi], [], 0);
        const poles = s.poles ?? [];
        const fitted = poles.length
          ? finiteRangeInWindow(s.grid.xs, s.grid.ys, [lo, hi], poles, POLE_MARGIN * (hi - lo))
          : raw;
        const range = fitted ?? raw;
        this.reportedOver = [lo, hi];
        if (range !== null) {
          this.view.reportExtent(this, this.transposed ? { xRange: range } : { yRange: range });
        }
      }
      // The tolerances are in pixels of the view as it now stands; when
      // the fit (or a pinned range) is far from the provisional scale,
      // the window policy asks for another sample, and these are not
      // drawn: the old ones stay until it lands.
      const ranges = this.ranges(view);
      const another = this.viewSamples.forAnother(source, ranges);
      if (this.viewSamples.outgrown(source, ranges) || (cause === 'definition' && another)) {
        chain.request(ranges, quiet, { after });
        return true;
      }
      if (cause === 'value' && another) this.viewSamples.settle.poke();
      return false;
    };
    chain.request(this.ranges(view, fit), quiet, { before, after });
  }

  /** Push the last samples, and per vertex their attributes, to the renderer. */
  private upload(): void {
    const s = this.lastSamples;
    if (!s) return;
    const breaks = s.breakBefore ?? [];
    // `s.xs` holds the independent samples and `s.ys` the values.
    const [h, v] = this.transposed ? [s.ys, s.xs] : [s.xs, s.ys];
    // The selected member of a family drawn apart (tickets 2314, 2430).
    const { source } = this.requests;
    const attributes = lineAttributes(s, {
      source,
      cellId: this.cellId,
      inherited: this.currentColor,
      split: selectionSplit(this.selection, s.members, source, s),
      mark: this.mark,
    });
    this.sampleColors = attributes.color !== undefined;
    this.renderer.setMark(this.mark, marksOf(this.mark, s.members, s.xs.length) === 'all');
    this.renderer.setData(h, v, breaks, attributes);
    // Which curve of a family each sample is on, for a pick (ticket 2315).
    this.renderer.setMembers(s.members ?? null);
  }

  /**
   * The color expression's fits (ticket 1315): each fitted call measured
   * over the samples in view and reported.
   */
  private fitColors(view: View): void {
    this.colorSettle.cancel();
    this.colorWindow = [...this.independentRange(view)];
    const s = this.lastSamples;
    const { source } = this.requests;
    if (s && source) {
      const [x0, x1] = this.independentRange(view);
      const xs = s.xs;
      reportFits(source, this.cellId, s.attributes, i => xs[i] >= x0 && xs[i] <= x1, this.report);
    }
  }

  private independentRange(view: View): [number, number] {
    return this.transposed ? view.viewport.yRange : view.viewport.xRange;
  }

  /** Color fits (tickets 0433, 0525) or samples (ticket 2575) held until the view settles. */
  busy(): boolean {
    return this.colorSettle.pending || this.viewSamples.settle.pending;
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.renderer.drawHalo(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    this.renderer.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    this.renderer.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entries.add());
  }

  /** D59 P3 (tickets 2314, 2430): a family's selected member drawn apart. */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    if (!this.lastSamples?.members) return null;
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
    if (mark) this.renderer.prepareHalo();
    this.upload();
  }

  isCollection(): boolean {
    return severalMembers(this.lastSamples?.members);
  }

  /** D59 P1 (ticket 2313): the nearest point of the curve's samples, and its parameter. */
  locate(query: PickQuery): PickDetail | null {
    const s = this.lastSamples;
    if (!s) return null;
    // `s.xs` holds the independent samples, the parameter, and `s.ys` the values.
    const [xs, ys] = this.transposed ? [s.ys, s.xs] : [s.xs, s.ys];
    return locateOnLines(
      {
        xs,
        ys,
        parameters: s.xs,
        ...(s.breakBefore ? { breakBefore: s.breakBefore } : {}),
        ...(s.members ? { members: s.members } : {}),
      },
      query
    );
  }

  destroy(): void {
    this.colorSettle.cancel();
    this.viewSamples.settle.cancel();
    this.view.clearExtent(this);
    this.renderer.destroy();
  }
}

/**
 * Min/max over finite y-values whose corresponding x falls inside the
 * visible x window and lies at least `margin` from every pole. Returns
 * null when no such sample is finite.
 */
function finiteRangeInWindow(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  xWindow: [number, number],
  poles: readonly number[],
  margin: number
): [number, number] | null {
  const [xLo, xHi] = xWindow;
  // Only poles that can reach into the window matter.
  const near = poles.filter(p => p >= xLo - margin && p <= xHi + margin);
  let min = Infinity;
  let max = -Infinity;
  let any = false;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (x < xLo || x > xHi) continue;
    if (near.some(p => Math.abs(x - p) < margin)) continue;
    const v = ys[i];
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
      any = true;
    }
  }
  return any ? [min, max] : null;
}
