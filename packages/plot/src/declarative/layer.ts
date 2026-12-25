/**
 * Layer — the runtime contract for anything that draws into a render
 * pass. Each renderer in the internal drawing table
 * (`plot-types/main.ts`) builds a Layer per drawn cell; built-in
 * chrome (axes, frame, labels) also implements Layer.
 *
 * The Plot owns layer lifecycles and orchestrates draw order. Layers
 * subscribe to the View for re-derivation and own their GPU resources.
 */

import type { LimitId } from '@versiera/core/analysis';
import type { View } from '../render/view.js';
import type { Display, Cell, ShaderCell } from './spec.js';
import type { Identified } from './cell-ids.js';
import type { Drawing } from '../plot-types/main.js';
import type { ResolvedStyle } from './theme.js';
import type { PlotServices, RenderLayer } from '../render/layer.js';
import type { Drawable, FitPlan, Stage } from '@versiera/core/analysis';
import type { Evaluator, FillCode, StageCode, ViewRanges } from '@versiera/core/evaluator';
import type { EvaluationClient } from '@versiera/core/worker';
import type { PickDetail, PickQuery } from './pick.js';
import type { MemberSelection, SelectionMark } from '../plot-types/selection.js';

// The GPU half of the contract lives on the render side (ticket 0079).
export { ZOrder } from '../render/layer.js';
export type { PlotServices, FrameContext, RenderLayer, PickEntries } from '../render/layer.js';

/**
 * What a cell's layer draws from (ticket 0057, docs/compiler.md §4–6):
 * its stage in the compiled plan, that stage's generated code, and the
 * evaluator that runs the plan. A layer never evaluates math itself:
 *
 *   - a curve layer asks `evaluator.run([stage.id], view)` for samples
 *     and `evaluator.onViewChange(view)` whether the view outgrew them;
 *   - a field layer builds its pipeline from `code.module` (WGSL) and
 *     writes `evaluator.packUniforms(stage.id)` to its user uniforms.
 *
 * The reconciler builds a new `CellStage` on every compile; a layer
 * compares `key` to tell whether its picture changed.
 */
export interface CellStage {
  evaluator: Evaluator;
  /**
   * Where the stage runs (D42 W2, ticket 0852): a layer whose stage may be
   * expensive asks it, not `evaluator.run`. A run on the main thread
   * answers before `request` returns; one in the worker from the plot's
   * next frame, before the layers see the view.
   */
  client: EvaluationClient;
  stage: Stage;
  code: StageCode | undefined;
  drawable: Drawable;
  /** The view's axis symbols, in view order: `[horizontal, vertical]`. */
  axes: readonly string[];
  /**
   * The cell's screen symbols, horizontal first (D33 §2): its
   * `display.axes`, or `axes`. The evaluator reads the range of
   * `screen[k]` from `axes[k]`, so `viewRanges` stays keyed by `axes`.
   */
  screen: readonly string[];
  /**
   * The drawing's fitted calls (D40 C11, ticket 1314): the cell's
   * `Plan.fits` entry, `[]` when it has none. A field renderer measures
   * those with a slot and a per-sample argument, in order: fit `j`
   * (`measuredFits` in `@versiera/core/color`).
   */
  fits: readonly FitPlan[];
  /**
   * The drawing's fill computed per pixel (`CompiledPlan.fills`, ticket
   * 2547), its uniforms packed with `evaluator.packUniforms(stage.id,
   * fill.uniformLayout)`. Absent when its fill is the same across it.
   */
  fill?: FillCode;
  /**
   * Identifies the picture: the stage's generated code and the values of
   * the uniform slots it reads. Equal keys draw the same thing.
   */
  key: string;
  /**
   * A list of drawings of several kinds (ticket 1374): one stage per
   * kind, in order of first appearance, each drawn by its own part of
   * the cell's layer (`CompositeLayer`). The fields above are the
   * first's, but `key`, which names them all.
   */
  parts?: readonly CellStage[];
  /**
   * The boundary of a region given by a condition as curves, one
   * `cpu-contour` stage per side of the condition (ticket 2787): there
   * when the cell asks for a dashed boundary. `key` names them too.
   */
  boundary?: readonly CellStage[];
}

/** The view as the evaluator reads it: ranges and pixels by axis symbol. */
export function viewRanges(
  view: View,
  axes: readonly string[],
  fit: readonly string[] = []
): ViewRanges {
  const { xRange, yRange } = view.viewport;
  const rect = view.plotRect;
  const ranges: Record<string, readonly [number, number]> = {};
  const pixels: Record<string, number> = {};
  if (axes[0] !== undefined) {
    ranges[axes[0]] = xRange;
    pixels[axes[0]] = rect.width > 0 ? rect.width : FALLBACK_PLOT_PX;
  }
  if (axes[1] !== undefined) {
    ranges[axes[1]] = yRange;
    pixels[axes[1]] = rect.height > 0 ? rect.height : FALLBACK_PLOT_PX;
  }
  return { ranges, pixels, fit } as ViewRanges;
}

/** Plot size (px) assumed before the View has been laid out. */
const FALLBACK_PLOT_PX = 1000;

/**
 * A problem a layer finds after `set` has returned: today, a WGSL module
 * that the device refused (ticket 0314, D28's `gpu` phase). The plot
 * turns it into an `error` diagnostic on the layer's cell.
 */
export interface GpuProblem {
  message: string;
  /**
   * Default `'error'`; a TeX color the outline does not draw is a warning
   * (ticket 0731); a finding about what a drawing shows, an info (ticket 2178).
   */
  severity?: 'error' | 'warning' | 'info';
  /**
   * The diagnostic's phase. Default `'gpu'`; a finding of a CPU stage's
   * run says `'plan'`, as the plan's own "not drawn" infos do (ticket 2178).
   */
  phase?: 'plan' | 'gpu';
  /** The limit of the implementation it is (D55 §2), in the words of `limitMessage`. */
  limit?: LimitId;
  /** Where in the cell it points, after `cells[i]`: `['shader']`. Default: the cell itself. */
  path?: string[];
  /** Half-open offsets into the text at `path`. */
  range?: [number, number];
}

/** How a layer reports to the plot asynchronously. Bound to one cell. */
export interface LayerReporter {
  /** The layer's GPU problems now, replacing any it reported before; `[]` clears them. */
  gpu(problems: readonly GpuProblem[]): void;
  /** Ask for a frame: a module finished compiling, so the layer has something new to draw. */
  invalidate(): void;
  /**
   * A fitted range of the cell's color, measured on the CPU over the
   * samples the drawing shows (D40 C11, ticket 1315): what the slots of
   * fit `index` (`Plan.fits`) take, as `fitRange` gives them. The plot
   * writes it with `evaluator.setFit` once the layers have been updated,
   * before the frame is drawn, and re-runs the stages that returns with
   * the cause `'fit'`; never inside the call that reported. The same
   * numbers again re-run nothing.
   */
  fit(index: number, range: { lo?: number; hi?: number; m?: number }): void;
}

/** A reporter that drops everything, for layers built without a plot (tests). */
export const NO_REPORTER: LayerReporter = { gpu: () => {}, invalidate: () => {}, fit: () => {} };

/**
 * Reporters for several drawings of one cell (a cell that draws several
 * kinds, a region and its boundary): each call makes one. A drawing's
 * problems replace its own and leave the others' alone, and `report`
 * gets them all.
 */
export function splitReporter(report: LayerReporter): () => LayerReporter {
  const parts: (readonly GpuProblem[])[] = [];
  return () => {
    const k = parts.push([]) - 1;
    return {
      ...report,
      gpu: problems => {
        if (problems.length === 0 && parts[k].length === 0) return;
        parts[k] = problems;
        report.gpu(parts.flat());
      },
    };
  };
}

/** Construction context for a per-cell layer. */
export interface LayerCreateContext {
  /** A statement, or a shader cell (D31), with its written or assigned id. */
  cell: Identified<Cell> | Identified<ShaderCell>;
  /** What the cell draws: the inferred meaning and the `display.type` in effect. */
  drawing: Drawing;
  /** Effective display = cell.display ▷ spec.display ▷ renderer defaults. */
  display: Display;
  /**
   * Ticket 2228: the display as resolved on a point a pointer can drag,
   * whose defaults are `draggableDefault`'s (the handle). Only for a
   * drawing that has such defaults.
   */
  handleDisplay?: Display;
  view: View;
  services: PlotServices;
  /** The cell's stage in the compiled program (ticket 0057). */
  stage: CellStage;
  /** Where the layer reports problems found after `set` returns (ticket 0314). */
  report?: LayerReporter;
}

/** A renderable layer within a Plot: a `RenderLayer` that draws a cell or chrome. */
export interface Layer extends RenderLayer {
  /**
   * Push the latest cell/display values into the layer. Called when
   * the cell's drawing stays the same renderer kind across `plot.set()`
   * calls but its expression or display values change. Built-in
   * chrome (axes/labels) implements this as a no-op.
   */
  update(context: LayerUpdateContext): void;

  /**
   * The evaluator re-ran (or, for a GPU stage, asked to redraw) this
   * layer's stage after a uniform change (`setValue`, a frame): take the
   * new values. No shader module or pipeline may be built here (ticket
   * 0248). Optional: chrome has no stage.
   *
   * `cause` is `'frame'` when only the clock (`time`) moved the stage,
   * and `'value'` (the default) for anything else, such as a slider or a
   * resize. A layer that fits something to its values (an automatic
   * color range, the extent it reports for the view's fitted axes,
   * `View.reportExtent`) refits on a value change and holds the fit on a
   * frame, so an animation does not refit it every frame (tickets 0830,
   * 2741): the drawing moves in the view and the colors it has. Nor does
   * a frame start a wait (`busy`): the clock does not settle, and the
   * plot would never come to rest (`whenIdle`).
   */
  rerun?(stage: CellStage, cause?: RerunCause): void;

  /**
   * The plot's style changed, or the layer was just built (ticket 0334):
   * for a layer that draws chrome of its own, such as a legend. Optional.
   */
  setStyle?(style: ResolvedStyle): void;

  /**
   * Whether the layer is waiting on something that will change what it
   * draws without a new `set`: a shader module compiling, or a color
   * range held until the view settles (ticket 0433). `plot.whenIdle()`
   * waits while any layer is busy (ticket 0525). Optional: absent is idle.
   */
  busy?(): boolean;

  /**
   * Where on this layer's drawing a pick hit lies (D59 P1, ticket 2313),
   * from what the layer last drew and its evaluator: the nearest point
   * of a curve and its parameter, a point's own point, a field's value.
   * Optional; null leaves the hit as it is. Never evaluates on its own:
   * a field's value is `evaluator.fieldValue`.
   */
  locate?(query: PickQuery): PickDetail | null;

  /**
   * The ranges the layer measured on the GPU (D65 F7), fit `j` of
   * `measuredFits` at `j`, read back when asked: they reach the shader
   * without passing through the evaluator. Absent on a layer that reports
   * its fits (`LayerReporter.fit`).
   */
  measured?(): Promise<readonly (readonly [number, number])[] | null>;

  /**
   * Draw a collection's selected member apart (D59 P3, ticket 2314):
   * each property of `selection.values` takes its selected value on the
   * elements of `selection.member` and the other on the rest, as a
   * property that varies per element is drawn, with no shader or
   * pipeline built. Returns the properties the layer draws per member,
   * or null when its drawing is not a collection: the plot then selects
   * it whole, through the uniform `selected`. Optional: absent is null.
   */
  selectMembers?(selection: MemberSelection | null): readonly string[] | null;

  /**
   * Draw `mark`'s halo round its member, in place of any halo of its own
   * (`PlotCreateOptions.selectionHalo`, ticket 2654); null where the host
   * asks for none. A mark with no member says one may come: what drawing
   * it needs is built then, not at the selection. Optional: a field, which
   * fills the view, has no halo.
   */
  highlight?(mark: SelectionMark | null): void;

  /**
   * Whether the layer last drew several members, so a readout names the
   * one under the pointer by its index (D59 P4, ticket 2315). Optional:
   * absent is false.
   */
  isCollection?(): boolean;
}

export interface LayerUpdateContext {
  cell: Cell | ShaderCell;
  drawing: Drawing;
  display: Display;
  /** As `LayerCreateContext.handleDisplay` (ticket 2228). */
  handleDisplay?: Display;
  view: View;
  /** The cell's stage after a compile; absent on display-only updates. */
  stage?: CellStage;
  /**
   * The cell's display as a drawing of renderer kind `kind` resolves it,
   * for a layer of several kinds (ticket 1374): each part takes its own.
   */
  displayOf?: (kind: string) => { display: Display; handleDisplay?: Display };
}

/**
 * Why a layer's stage re-ran (`DataLayer.rerun`, ticket 0830): `'fit'`
 * when only a fitted range the layer reported moved it (ticket 1315), so
 * the samples are the same and only their colors change: the layer
 * takes them without measuring again. `'view'` when only the window moved
 * it, through `view(u, v)` (D50, ticket 1302): like a frame, it holds an
 * automatic color range, so a pan does not refit one.
 */
export type RerunCause = 'value' | 'frame' | 'fit' | 'view';
