/**
 * Contour stages (`cpu-contour`, ticket 0073): an implicit curve's zero
 * set over a window around the view, refined where it is visible.
 */

import type { Plan, StageId } from '../analysis/plan.js';
import type { contourZero as ContourZero } from './contour.js';
import { eachMember } from './family-members.js';
import { joinContours, noContours } from './join-members.js';
import type { ContouredRecord, ContourOutput, StageRecord } from './outputs.js';
import { attributesOnPlane } from './plane-attributes.js';
import type { KernelOf, RunContext, StageOf, StageResult, StageRunner } from './stage-runner.js';
import { sameView, shownOf, type ViewRanges } from './view-ranges.js';

/**
 * The contour code (`contour.ts`, ticket 0517): loaded the first time a
 * consumer needs it, so a page that draws no implicit curve leaves it
 * out. A `cpu-contour` stage runs only once it is given
 * (`provideContour`): `loadContour` (`contour-load.ts`) loads and gives
 * it, and the worker, which needs it at once, imports it and gives it.
 * No `import()` is in this module, so a bundle of the worker is one
 * chunk (ticket 0852).
 */
let contourZero: typeof ContourZero | undefined;

/** Whether `run` can contour: the contour code was given (ticket 0517). */
export function contourLoaded(): boolean {
  return contourZero !== undefined;
}

/** Give the evaluator the contour code (`contour.ts`'s exports). */
export function provideContour(module: { contourZero: typeof ContourZero }): void {
  contourZero = module.contourZero;
}

/**
 * Contour grid cell size in pixels (ticket 0073). 4 px on a 800 × 600
 * plot is a 400 × 300 grid over the window. Cells where two branches may
 * pass between the corners are refined to 1 px (ticket 0331,
 * `contourZero` step 6); other features smaller than a cell can be missed.
 */
export const CONTOUR_CELL_PX = 4;

/** The contoured window is this many visible spans along each axis, centered on the view. */
export const CONTOUR_WINDOW_FACTOR = 2;

/** Re-contour once the visible span shrinks below the contoured one divided by this. */
export const CONTOUR_ZOOM_FACTOR = 2;

/** After a pan leaves the refined rectangle, refinement covers this many visible spans per axis. */
export const CONTOUR_PAN_FOCUS = 1.5;

/** Grid cells per axis at most, whatever the plot size. */
export const CONTOUR_MAX_CELLS = 1024;

type ContourStage = StageOf<'cpu-contour'>;
type PlaneKernel = KernelOf<'plane'>;
type Range = readonly [number, number];
type Rectangle = { x: Range; y: Range };

const inside = (r: Range, w: Range) => r[0] >= w[0] && r[1] <= w[1];
const covers = (w: Rectangle, view: Rectangle) => inside(view.x, w.x) && inside(view.y, w.y);
const width = (r: Range) => r[1] - r[0];

export class ContourRunner implements StageRunner<ContourStage, PlaneKernel> {
  /** What each contour was last computed for. */
  private readonly contoured = new Map<StageId, ContouredRecord>();
  /** The stages whose last run left a dense curve to the caller (`ContourOutput.left`). */
  private readonly leftDense = new Set<StageId>();

  constructor(private readonly ctx: RunContext) {}

  run(stage: ContourStage, kernel: PlaneKernel, view: ViewRanges): StageResult | undefined {
    const { id } = stage;
    const shown = this.shown(view);
    if (!shown) return undefined;
    const trial = view.trial?.includes(id) === true;
    const panned = this.panned(id, shown);
    const focus = panned ? { x: panFocus(shown.x), y: panFocus(shown.y) } : shown;
    let pixelSized = false;
    let exhausted = false;
    const once = (): ContourOutput => {
      const one = this.contour(stage, kernel, view, shown, focus, trial);
      pixelSized = one.pixelSized;
      exhausted ||= one.refineExhausted;
      return one.output;
    };
    // A family (ticket 1346): the curve once per member, joined. One
    // with no members (`x*y = {}`, a range a slider emptied) has no curve.
    const family = stage.family && eachMember(stage.family, this.ctx.slots, once);
    const contour = !family
      ? once()
      : family.members.length > 0
        ? joinContours(family.members)
        : noContours(stage.cellId, stage.axes, shown.x, shown.y);
    if (trial) return { contour, cut: family?.cut, trial };
    if (contour.left) this.leftDense.add(id);
    else this.leftDense.delete(id);
    if (pixelSized) {
      this.contoured.set(id, {
        window: contour.window,
        span: [width(shown.x), width(shown.y)],
        // Out of budget, the margin is not all refined: only the view counts.
        refined: !contour.refineClipped ? null : exhausted ? shown : focus,
        // With a margin for a pan's next frames, it is no view's own.
        for: panned ? [] : this.shownKey(view),
      });
    }
    return { contour, cut: family?.cut };
  }

  outgrown(stage: ContourStage, view: ViewRanges): boolean {
    const shown = this.shown(view);
    if (!shown) return false;
    const last = this.contoured.get(stage.id);
    return (
      !last ||
      !covers(last.window, shown) ||
      (last.refined !== null && !covers(last.refined, shown)) ||
      width(shown.x) < last.span[0] / CONTOUR_ZOOM_FACTOR ||
      width(shown.y) < last.span[1] / CONTOUR_ZOOM_FACTOR
    );
  }

  /** Whether the curve was contoured for another view than this one (`Evaluator.onViewRest`). */
  sampledElsewhere(stage: ContourStage, view: ViewRanges): boolean {
    const last = this.contoured.get(stage.id);
    return last !== undefined && !sameView(this.shownKey(view), last.for);
  }

  record(id: StageId): StageRecord {
    const contoured = this.contoured.get(id);
    return {
      ...(contoured ? { contoured } : {}),
      ...(this.leftDense.has(id) ? { leftDense: true } : {}),
    };
  }

  adopt(id: StageId, { contoured, leftDense }: StageRecord): void {
    if (contoured) this.contoured.set(id, contoured);
    else this.contoured.delete(id);
    if (leftDense) this.leftDense.add(id);
    else this.leftDense.delete(id);
  }

  /**
   * The visible rectangle. The stage's axes are the cell's screen symbols
   * (D33 §2), in screen order: the view's ranges in the same directions.
   */
  private shown(view: ViewRanges): Rectangle | undefined {
    const [x, y] = this.ctx.plan.axes.map(axis => view.ranges[axis]);
    return x && y ? { x: [x[0], x[1]], y: [y[0], y[1]] } : undefined;
  }

  private shownKey(view: ViewRanges): readonly number[] {
    const [independent, dependent] = this.ctx.plan.axes;
    return shownOf(view, { independent, dependent });
  }

  /**
   * Whether the view is the one last refined for, moved out of its refined
   * rectangle: a pan, which will likely go on. A margin around the view is
   * refined then, so the frames that follow stay inside it. A slider's
   * step or a zoom refines the view alone.
   */
  private panned(id: StageId, shown: Rectangle): boolean {
    const last = this.contoured.get(id);
    if (!last?.refined) return false;
    const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
    return (
      same(width(shown.x), last.span[0]) &&
      same(width(shown.y), last.span[1]) &&
      !covers(last.refined, shown)
    );
  }

  /** One contour, at the slots' values now. */
  private contour(
    stage: ContourStage,
    kernel: PlaneKernel,
    view: ViewRanges,
    shown: Rectangle,
    focus: Rectangle,
    trial: boolean
  ): { output: ContourOutput; pixelSized: boolean; refineExhausted: boolean } {
    const u = this.ctx.slots.values;
    const { run, omit, noZero } = kernel;
    const f = (x: number, y: number) => run(x, y, u);
    if (contourZero === undefined) {
      throw new Error('evaluator: a contour stage ran before loadContour() resolved');
    }
    const { window, nx, ny, pixelSized } = contourGrid(shown, this.ctx.plan.axes, view);
    // Stop, with no lines, when the curve proves dense and the caller
    // draws one per pixel. One that did last time takes half as dense a
    // curve, so one near the threshold does not switch with each step.
    const denseStop = trial || view.perPixel?.includes(stage.id) === true;
    const denseStay = denseStop && !trial && this.leftDense.has(stage.id);
    const { refineExhausted, ...lines } = contourZero(
      stage.edge ? sideOf(f, shown.x, shown.y) : f,
      window.x,
      window.y,
      {
        nx,
        ny,
        // Refinement (ticket 0331) spends its budget on what is visible.
        focus,
        ...(omit ? { omit: (x, y) => omit(x, y, u) !== 0 } : {}),
        ...(noZero ? { noZero: (xa, xb, ya, yb) => noZero(xa, xb, ya, yb, u) } : {}),
        ...(stage.edge ? { edge: true } : {}),
        ...(denseStop ? { denseStop } : {}),
        ...(denseStay ? { denseStay } : {}),
      }
    );
    const attributes = attributesOnPlane(kernel.attributes, lines.xs, lines.ys, u);
    return {
      output: {
        cellId: stage.cellId,
        axes: stage.axes,
        ...lines,
        window,
        cells: [nx, ny],
        ...(attributes ? { attributes } : {}),
      },
      pixelSized,
      refineExhausted,
    };
  }
}

/** The rectangle refined for a view that is being panned: a margin around it, along one axis. */
function panFocus(r: Range): Range {
  const h = (width(r) * (CONTOUR_PAN_FOCUS - 1)) / 2;
  return [r[0] - h, r[1] + h];
}

/**
 * A side of a region's condition (ticket 2787), negative where it holds:
 * one with no value does not. Where it is 0 it is read a hair away, so a
 * side that only touches 0 at a node of the grid does not change sign.
 */
function sideOf(
  f: (x: number, y: number) => number,
  xr: Range,
  yr: Range
): (x: number, y: number) => number {
  const [hx, hy] = [(xr[1] - xr[0]) * 1e-9, (yr[1] - yr[0]) * 0.618e-9];
  return (x, y) => {
    const at = f(x, y);
    const v = at === 0 ? f(x + hx, y + hy) : at;
    return Number.isFinite(v) ? v : v === -Infinity ? -1 : 1;
  };
}

/**
 * Where a contour's grid lies. With pixels for both axes it covers a
 * window `CONTOUR_WINDOW_FACTOR`× the view at `CONTOUR_CELL_PX` per cell,
 * so a pan inside it costs nothing; without, the view itself on a
 * `view.samples` (default 200) grid per axis.
 */
function contourGrid(
  shown: Rectangle,
  axes: Plan['axes'],
  view: ViewRanges
): { window: Rectangle; nx: number; ny: number; pixelSized: boolean } {
  const pxX = view.pixels?.[axes[0]];
  const pxY = view.pixels?.[axes[1]];
  if (pxX === undefined || pxY === undefined) {
    const n = view.samples ?? 200;
    return { window: shown, nx: n, ny: n, pixelSized: false };
  }
  const grow = (r: Range): Range => {
    const c = (r[0] + r[1]) / 2;
    const h = (width(r) / 2) * CONTOUR_WINDOW_FACTOR;
    return [c - h, c + h];
  };
  const cells = (px: number) =>
    Math.min(
      CONTOUR_MAX_CELLS,
      Math.max(8, Math.ceil((px * CONTOUR_WINDOW_FACTOR) / CONTOUR_CELL_PX))
    );
  return {
    window: { x: grow(shown.x), y: grow(shown.y) },
    nx: cells(pxX),
    ny: cells(pxY),
    pixelSized: true,
  };
}
