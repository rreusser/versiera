/**
 * implicit2D — an implicit curve `F(x, y) = G(x, y)` drawn as lines
 * (ticket 0073).
 *
 * The math pipeline calls the cell an `implicit-curve` (ticket 0053) and
 * stages it as one `cpu-contour` stage: the zero set of `F − G`,
 * contoured on the CPU by marching squares with pole rejection
 * (`@versiera/core/evaluator`, `contourZero`). This layer never evaluates
 * the expression; it asks the evaluator for polylines and hands them to
 * the same `LineRenderer` explicit curves use, so line width is in CSS
 * pixels at any zoom.
 *
 * Re-contouring:
 *   - a new or changed stage (its key: code and slot values) contours at
 *     once;
 *   - `rerun` after a slider moves contours with the same kernel: a
 *     slider is an argument of the JS kernel, so no shader module or
 *     pipeline is built (ticket 0248);
 *   - `setView`, once per rendered frame, asks `evaluator.onViewChange`
 *     whether the view left the contoured window (twice the view) or
 *     zoomed in past 2×. Pan and zoom inside it cost nothing.
 *
 * Where it runs (D42, ticket 0852): every run goes through the plot's
 * evaluation client, as one chain of requests (`StageRequests`): the
 * trials of a fitted box, then the view.
 *
 * Display properties: `color`, `lineWidth`, `dash` and `omit`
 * (`declarative/display.ts`).
 *
 * Auto-fit (ticket 2584): where the definition leaves a range to the fit,
 * a bounded curve reports its box. It is looked for in wider and wider
 * windows about 0 (`TRIAL_HALF_WIDTHS`), the first that holds all of it
 * deciding. An unbounded curve, which runs off every window, reports
 * nothing and leaves the default view.
 *
 * Per-sample display (ticket 0400): a `lineWidth` or `color` in the
 * plane's variables arrives per vertex in `ContourOutput.attributes`,
 * computed in the same stage run as the contour, so a slider in it
 * re-contours with the same kernels. As on an explicit curve (ticket
 * 0434) the renderer is per vertex from the start, so turning either on
 * or off uploads buffers and builds no pipeline.
 *
 * A color expression (ticket 1315, D40 C6, C11), as on an explicit
 * curve: one color arrives in the display; a color per vertex is the
 * evaluator's `sampleColors` over the contour's attributes, the undefined
 * ones taking the inherited color, and its fitted calls are measured
 * over the vertices in view and reported when the contour changes and
 * once a pan settles (D40 C11: a curve fits its visible samples).
 *
 * A touching zero (tickets 2178, 2276, 2386; D58 P10.6): marching
 * squares draws a curve where `F − G` changes sign. `g^n = 0` and
 * `abs(g) = 0` are contoured from `g` (the math pipeline's rewrite),
 * which crosses; a zero the rewrite cannot see (`1 - cos(x - y) = 0`)
 * has no crossing, and the contour traces it as lines of its own, in
 * f64 (`contourZero` step 9). So it is lines like the rest of the curve:
 * dashed, haloed, and at its full width.
 *
 * A dense curve is drawn per pixel (`ImplicitFieldRenderer`). Lines cost
 * a bisection per vertex, and a curve that fills the view has a vertex
 * in most cells. Where the stage has a WGSL form (`StageCode.field`) and
 * the line is neither dashed nor haloed (ticket 2268), the layer asks
 * the contour to stop when the curve proves dense
 * (`ViewRanges.perPixel`), and draws the field's zero set instead. While it does, a slider's step writes uniforms only; the
 * contour runs again once the value settles, to see whether lines will
 * do. The field's pipeline is built with the layer, so no slider step
 * builds one (ticket 0248).
 */

import { LineRenderer } from '../render/webgpu/data-lines.js';
import { ImplicitFieldRenderer } from '../render/webgpu/implicit-field.js';
import type { ContourOutput } from '@versiera/core/evaluator';
import {
  NO_REPORTER,
  ZOrder,
  viewRanges,
  type LayerReporter,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { Settle } from '../render/settle.js';
import type { RerunCause } from '../declarative/layer.js';
import { reportFits } from './fit-samples.js';
import { StageRequests, type Chain } from './stage-requests.js';
import { linePaint, lineAttributes, paintLine, type RGBA } from './line-paint.js';
import { ViewSamples } from './view-samples.js';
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
import { RendererSlot } from './renderer-slot.js';
import { formatProblem } from '../render/webgpu/shader-check.js';

/** The half widths of the views a bounded curve is looked for in, where the range is fitted. */
const TRIAL_HALF_WIDTHS = [1, 10, 100, 1000];

export class ImplicitCurveLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** kind tag — Plot's reconciler reads this for position-based reuse. */
  readonly kind = 'implicit2D';

  private renderer: LineRenderer;
  private view: View;
  /** What is asked of the evaluation client and which answer is drawn (D42 W3). */
  private readonly requests = new StageRequests<ContourOutput>({
    read: (outputs, id) => outputs.contours[id],
    draw: out => {
      this.contourCount++;
      this.lastContour = out;
      // A zero touched without crossing is in the lines (ticket 2386).
      this.perPixel = out.left === true && this.field !== null;
      if (this.perPixel) this.writeField();
      this.upload();
    },
    pinned: () => readsSelected(this.selection),
  });
  /** Number of contours computed so far. Read by tests. */
  contourCount = 0;
  /** The last contour pushed to the renderer. Read by tests. */
  lastContour: ContourOutput | null = null;
  /** The selected member, drawn apart (ticket 2314). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  /** The view the colors were fitted to, while a pan settles (ticket 0433). */
  private colorWindow: [number, number, number, number] | null = null;
  private readonly colorSettle: Settle;
  private readonly report: LayerReporter;
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;
  /** The color an undefined sample of a per-sample color takes (ticket 1315). */
  private inherited: RGBA;
  /** Whether the last upload had a color per vertex. */
  private sampleColors = false;
  private readonly services: LayerCreateContext['services'];
  /** The stage's expression drawn per pixel, built for `fieldKey`; null when it has no WGSL form. */
  private fieldSlot: RendererSlot<ImplicitFieldRenderer> | null = null;
  private fieldKey: string | null = null;
  /** Whether the line is dashed or has a halo (ticket 2268): lines only. */
  private dashed = false;
  /** The same, but for the selection's halo. */
  private linesOnly = false;
  /** Whether the curve is drawn per pixel now: the last contour left it. */
  private perPixel = false;
  /** While per pixel, a slider's step waits for the value to settle before contouring again. */
  private readonly recheck: Settle;
  /**
   * A dashed curve at rest is contoured for the view it shows (ticket
   * 2575): where a polyline starts depends on the view, and its dashes
   * count from there. A solid one is the same line either way.
   */
  private readonly viewSamples: ViewSamples;
  /** The trial half width its reported box was found in (ticket 2584), or null: it reported none. */
  private boxedIn: number | null = null;
  /** What its box was last looked for with: `boxWindow`, and the view's `applied`. */
  private boxOver = '';
  private applied = -1;

  /**
   * `bounds`: whether the curve's box is what the view is fitted to
   * (ticket 2584). Not for the boundary of a region given by a condition
   * (ticket 2787), which leaves the view as it is, dashed or solid.
   */
  constructor(
    ctx: LayerCreateContext,
    private readonly bounds = true
  ) {
    this.view = ctx.view;
    this.report = ctx.report ?? NO_REPORTER;
    this.cellId = ctx.cell.id;
    const paint = linePaint(ctx.display);
    this.inherited = paint.color;
    this.colorSettle = new Settle(() => this.report.invalidate());
    this.recheck = new Settle(() => this.report.invalidate());
    this.viewSamples = new ViewSamples(() => this.report.invalidate());
    this.services = ctx.services;
    // Per vertex from the start (ticket 0400, as 0434 for curves): with no
    // attribute its flags are 0 and it draws a plain line.
    this.renderer = new LineRenderer({
      device: ctx.services.device,
      format: ctx.services.format,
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
    this.view = view;
    const { source } = this.requests;
    const ranges = source && this.ranges(source, view);
    const dashes = this.renderer.dashed;
    // A view a definition or a reset applied may fit another axis, or
    // write another range on the one that is not fitted (ticket 2834).
    const box = this.boxWindow(view);
    const refit = view.applied !== this.applied && box !== '' && box !== this.boxOver;
    this.applied = view.applied;
    if (source && refit) this.contour(source, view, 'data', true);
    const due = source && ranges ? this.viewSamples.due(source, view, ranges, dashes) : false;
    if (source && ranges && due) {
      this.contour(source, view, due === 'rest' ? 'data' : 'view');
      // A pan's contour has a margin for its next frames.
      if (dashes) this.viewSamples.await(source, ranges);
    } else if (source && this.recheck.take()) {
      this.contour(source, view, 'data');
    }
    this.renderer.setPixelRatio(view.dpr);
    this.renderer.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    for (const f of this.fieldSlot?.all ?? [])
      f.setViewport(view.viewport, view.plotRect, view.dpr);
    this.holdColors(view);
  }

  update(context: LayerUpdateContext): void {
    const was = this.inherited;
    const wasSolid = !this.renderer.dashed;
    const { color, opacity, halo } = paintLine(this.renderer, context.display, context.cell);
    if (color) this.inherited = color;
    const inheritedChanged = this.sampleColors && this.inherited.some((c, k) => c !== was[k]);
    // A dash and a halo are the line renderer's alone: the curve goes back to lines.
    // A halo that varies along the curve is drawn by lines too (ticket 2310).
    const { source } = this.requests;
    const sampled = (context.stage ?? source)?.stage;
    const haloPerVertex =
      sampled?.kind === 'cpu-contour' &&
      !!sampled.attributes?.some(a => a.property === 'line-halo-width');
    this.linesOnly = this.renderer.dashed || halo.width > 0 || haloPerVertex;
    const dashed = this.linesOnly || this.marked;
    // A solid line may be one contoured for another view, its dashes may not.
    const redo = (dashed !== this.dashed || (wasSolid && this.renderer.dashed)) && source !== null;
    this.dashed = dashed;
    this.syncField(context.stage ?? source, context.view);
    if (this.field) {
      const c = this.inherited;
      this.field.setColor(c[0], c[1], c[2], c[3]);
      this.field.setLineWidth(this.renderer.lineWidthCss);
      this.field.setOpacity(opacity);
    }
    // The undefined vertices' color is written per vertex: a new one re-uploads.
    if (inheritedChanged) this.upload();
    this.fitColors(context.view);

    const stage = context.stage;
    if (!stage || stage.stage.kind !== 'cpu-contour') return;
    if (redo || !this.requests.has(stage)) this.contour(stage, context.view, 'data', true);
    else this.requests.keep(stage);
  }

  private get marked(): boolean {
    return this.mark !== null && this.mark.member !== null;
  }

  /** Build the per-pixel renderer for the stage's field, once per module. */
  private syncField(stage: CellStage | null | undefined, view: View): void {
    const code = stage?.code;
    const field = code?.kind === 'js' ? code.field : undefined;
    const key = field ? field.module : null;
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    if (!field) {
      this.fieldSlot?.destroy();
      this.fieldSlot = null;
      this.report.gpu([]);
      return;
    }
    const renderer = new ImplicitFieldRenderer({
      device: this.services.device,
      format: this.services.format,
      module: field.module,
      uniformBytes: field.uniformLayout.fields.length > 0 ? field.uniformLayout.size : 0,
      label: this.cellId,
    });
    renderer.setViewport(view.viewport, view.plotRect, view.dpr);
    if (this.fieldSlot) {
      this.fieldSlot.put(renderer);
      return;
    }
    this.fieldSlot = new RendererSlot<ImplicitFieldRenderer>(renderer, {
      report: this.report,
      problem: p => ({ message: formatProblem(p, "the curve's generated WGSL") }),
      // Refused, there is nothing to draw per pixel with: the curve is
      // contoured into lines, however many (ticket 2820).
      onSettled: accepted => {
        const { source } = this.requests;
        if (!accepted && source) this.contour(source, this.view);
      },
    });
  }

  /** The per-pixel renderer of the stage as it is now; null with no WGSL form, or a refused one. */
  private get field(): ImplicitFieldRenderer | null {
    return this.fieldSlot && !this.fieldSlot.refused ? this.fieldSlot.current : null;
  }

  /** The field's uniforms from the stage's slots, as they are now. */
  private writeField(): void {
    const { source } = this.requests;
    const field = source?.code?.kind === 'js' ? source.code.field : undefined;
    if (!source || !this.field || !field || field.uniformLayout.fields.length === 0) return;
    this.field.setUniforms(source.evaluator.packUniforms(source.stage.id, field.uniformLayout));
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (stage.stage.kind !== 'cpu-contour') return;
    if (this.requests.has(stage)) return;
    // Per pixel, a new value is new uniforms; whether lines would do now
    // is asked once it settles. A frame of an animation asks nothing
    // (ticket 2741): the clock does not settle, and the layer would wait
    // for it for as long as it runs.
    if (this.perPixel && this.field && cause !== 'fit') {
      this.requests.source = stage;
      this.writeField();
      if (cause !== 'frame') this.recheck.poke();
      return;
    }
    // A fit this layer reported (ticket 1315): new colors, fits kept. A
    // frame of an animation keeps them too, and the box (ticket 2741).
    const held = cause === 'fit' || cause === 'frame';
    this.contour(
      stage,
      this.view,
      held ? 'fit' : 'data',
      !held && this.boxedIn !== null,
      cause === 'frame'
    );
  }

  /**
   * Report the box of a bounded curve to the view, where an axis is fitted
   * (ticket 2584), then `next`. A slider's step looks first where the
   * last box was. Each trial is a request whose answer decides the next.
   */
  private reportBox(
    source: CellStage,
    view: View,
    chain: Chain<ContourOutput>,
    quiet: boolean,
    next: () => void
  ): void {
    const fitted = [this.bounds && view.fits('x'), this.bounds && view.fits('y')];
    this.boxOver = this.boxWindow(view);
    this.applied = view.applied;
    if (!fitted[0] && !fitted[1]) return next();
    const own = viewRanges(view, source.axes);
    const [h, v] = source.axes as readonly (keyof typeof own.ranges)[];
    const first = this.boxedIn;
    this.boxedIn = null;
    const order = first
      ? [first, ...TRIAL_HALF_WIDTHS.filter(w => w !== first)]
      : TRIAL_HALF_WIDTHS;
    const none = () => {
      view.clearExtent(this);
      next();
    };
    const look = (k: number): void => {
      const w = order[k];
      if (w === undefined) return none();
      const trial = {
        ...own,
        trial: [source.stage.id],
        ranges: {
          [h]: fitted[0] ? ([-w, w] as const) : own.ranges[h],
          [v]: fitted[1] ? ([-w, w] as const) : own.ranges[v],
        },
      };
      chain.look(trial, quiet, out => {
        if (!out || out.left || out.dense) return none();
        const box = boxInside(out, [
          fitted[0] ? null : own.ranges[h],
          fitted[1] ? null : own.ranges[v],
        ]);
        if (box === 'empty' || box === 'outside') return look(k + 1);
        this.boxedIn = w;
        view.reportExtent(this, {
          ...(fitted[0] ? { xRange: box.x } : {}),
          ...(fitted[1] ? { yRange: box.y } : {}),
        });
        next();
      });
    };
    look(0);
  }

  /** What the box depends on of the view: the axes fitted, and the range of one that is not; empty with none fitted. */
  private boxWindow(view: View): string {
    if (!this.bounds) return '';
    const { xRange, yRange } = view.viewport;
    const [x, y] = [view.fits('x') ? null : xRange, view.fits('y') ? null : yRange];
    return x && y ? '' : JSON.stringify([x, y]);
  }

  private ranges(source: CellStage, view: View): ReturnType<typeof viewRanges> {
    const ranges = viewRanges(view, source.axes);
    // With a per-pixel renderer to hand a dense curve to, the contour may stop at one.
    return this.field && !this.dashed ? { ...ranges, perPixel: [source.stage.id] } : ranges;
  }

  /**
   * Contour, upload, and fit the colors, by why it ran: `'data'` (a new
   * stage or a slider) fits at once; `'view'` (the view left the window)
   * does too when the color has no fitted call, and otherwise holds the
   * fits for `holdColors` to refit once the view settles (ticket 1315);
   * `'fit'` (a reported fit was written, or a frame of an animation ran
   * the stage, ticket 2741) fits nothing. `quiet`: a frame of an
   * animation, which keeps no one waiting (D42 W5).
   *
   * One chain of requests (`StageRequests`): the box's trials, then the
   * view's run, whose answer replaces what is drawn.
   */
  private contour(
    source: CellStage,
    view: View,
    why: 'data' | 'view' | 'fit' = 'data',
    fit = false,
    quiet = false
  ): void {
    const stage = source.stage;
    if (stage.kind !== 'cpu-contour') return;
    const chain = this.requests.begin(source);
    this.recheck.cancel();
    this.viewSamples.settle.cancel();
    const run = () => {
      // The view as it is now: a reported box may have moved it.
      chain.request(this.ranges(source, this.view), quiet, {
        after: () => {
          if (why === 'data' || (why === 'view' && source.fits.length === 0)) {
            this.fitColors(this.view);
          }
        },
      });
    };
    if (fit) this.reportBox(source, view, chain, quiet, run);
    else run();
  }

  /** Push the last contour, and per vertex its attributes, to the renderer. */
  private upload(): void {
    const out = this.lastContour;
    if (!out) return;
    // The selected member of a family drawn apart (tickets 2314, 2430).
    const { source } = this.requests;
    const attributes = lineAttributes(out, {
      source,
      cellId: this.cellId,
      inherited: this.inherited,
      split: selectionSplit(this.selection, out.members, source, out),
      mark: this.mark,
    });
    this.sampleColors = attributes.color !== undefined;
    this.renderer.setMark(this.mark, marksOf(this.mark, out.members, out.xs.length) === 'all');
    // The stage's axes are the view's, in order: xs lie along the horizontal one.
    this.renderer.setData(out.xs, out.ys, out.breakBefore, attributes);
    this.renderer.setMembers(out.members ?? null);
  }

  /** Keep the color fits while the view moves; refit once it settles (ticket 0433). */
  private holdColors(view: View): void {
    const [x0, x1] = view.viewport.xRange;
    const [y0, y1] = view.viewport.yRange;
    const w = this.colorWindow;
    if (!w) return this.fitColors(view);
    if (w[0] === x0 && w[1] === x1 && w[2] === y0 && w[3] === y1) {
      if (this.colorSettle.take()) this.fitColors(view);
      return;
    }
    this.colorWindow = [x0, x1, y0, y1];
    this.colorSettle.poke();
  }

  /**
   * The color expression's fits (ticket 1315): each fitted call measured
   * over the vertices in view and reported, as an explicit curve's.
   */
  private fitColors(view: View): void {
    this.colorSettle.cancel();
    const [x0, x1] = view.viewport.xRange;
    const [y0, y1] = view.viewport.yRange;
    this.colorWindow = [x0, x1, y0, y1];
    const out = this.lastContour;
    const { source } = this.requests;
    if (out && source) {
      const { xs, ys } = out;
      const shown = (k: number) => xs[k] >= x0 && xs[k] <= x1 && ys[k] >= y0 && ys[k] <= y1;
      reportFits(source, this.cellId, out.attributes, shown, this.report);
    }
  }

  /** Color fits held until the view settles (tickets 0433, 0525), or a contour until it or a value does. */
  busy(): boolean {
    return (
      this.colorSettle.pending ||
      this.recheck.pending ||
      this.viewSamples.settle.pending ||
      (this.perPixel && this.fieldSlot?.compiling === true)
    );
  }

  /** Whether the curve is drawn per pixel now. Read by tests. */
  get drawnPerPixel(): boolean {
    return this.perPixel;
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    if (this.perPixel && this.field) {
      this.fieldSlot?.shown?.draw(pass);
      return;
    }
    // A haloed curve is lines.
    this.drawHalo(pass, frame);
    this.drawLine(pass, frame);
  }

  /** The lines' halo alone: several curves drawn as one lay every halo first. */
  drawHalo(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.renderer.drawHalo(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  /** The lines alone. */
  drawLine(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.renderer.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    const entry = entries.add();
    if (this.perPixel && this.field) this.fieldSlot?.shown?.drawPick(pass, entry);
    else this.renderer.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entry);
  }

  /**
   * D59 P3 (tickets 2314, 2430): a family's selected member drawn apart.
   * A family is always lines: it has no form drawn per pixel.
   */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    if (!this.lastContour?.members) return null;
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
    // The halo is the line renderer's: the curve is lines while it has it.
    const dashed = this.linesOnly || this.marked;
    const { source } = this.requests;
    if (dashed !== this.dashed && source) {
      this.dashed = dashed;
      this.contour(source, this.view, 'fit');
      return;
    }
    this.upload();
  }

  isCollection(): boolean {
    return severalMembers(this.lastContour?.members);
  }

  /**
   * D59 P1 (ticket 2313): the nearest point of the contour's lines. A
   * curve drawn per pixel has none: the hit stays the pixel's.
   */
  locate(query: PickQuery): PickDetail | null {
    return this.lastContour ? locateOnLines(this.lastContour, query) : null;
  }

  destroy(): void {
    this.colorSettle.cancel();
    this.viewSamples.settle.cancel();
    this.recheck.cancel();
    this.view.clearExtent(this);
    this.renderer.destroy();
    this.fieldSlot?.destroy();
  }
}

/**
 * The box of a contour that lies inside its window: `'outside'` when it
 * reaches the window's edge, so there may be more of it, and `'empty'`
 * when there is none. Along an axis whose range is written (`pinned`),
 * only what that range shows counts, and an edge bounds nothing.
 */
function boxInside(
  out: ContourOutput,
  pinned: readonly [readonly [number, number] | null, readonly [number, number] | null]
): { x: [number, number]; y: [number, number] } | 'empty' | 'outside' {
  const window = [out.window.x, out.window.y];
  const box: [[number, number], [number, number]] = [
    [Infinity, -Infinity],
    [Infinity, -Infinity],
  ];
  for (let k = 0; k < out.xs.length; k++) {
    const p = [out.xs[k], out.ys[k]];
    if (pinned.some((r, a) => r && (p[a] < r[0] || p[a] > r[1]))) continue;
    for (let a = 0; a < 2; a++) {
      box[a][0] = Math.min(box[a][0], p[a]);
      box[a][1] = Math.max(box[a][1], p[a]);
    }
  }
  if (!(box[0][0] <= box[0][1])) return 'empty';
  for (let a = 0; a < 2; a++) {
    if (pinned[a]) continue;
    const edge = (window[a][1] - window[a][0]) / Math.max(1, out.cells[a]);
    if (box[a][0] < window[a][0] + edge || box[a][1] > window[a][1] - edge) return 'outside';
  }
  return { x: box[0], y: box[1] };
}
