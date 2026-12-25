/**
 * Curve stages (`cpu-sample-curve`). Without `view.pixels` a curve is a
 * uniform grid over the view's range with domain-edge bisection
 * (`sampleFunction1D`). With `view.pixels` it is sampled adaptively
 * (tickets 0071, 0255, 0301): a grid over a window
 * `SAMPLE_WINDOW_FACTOR`× the visible independent range, refined where the
 * curve bends on screen, broken at discontinuities, with poles reported.
 * The auto-fit of the dependent axis is the view's, and reads `grid` and
 * `poles` (ticket 0255).
 */

import { viewAxisOf, type StageId, type ValuePlan } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import { sampleFunction1D } from '../sampling/sample-1d.js';
import { eachMember } from './family-members.js';
import { joinCurves } from './join-members.js';
import { clipOmittedCurve, keptWindow } from './omit-edges.js';
import type { CurveOutput, SampledRecord, StageRecord } from './outputs.js';
import { attributesOnPlane } from './plane-attributes.js';
import { refineCurve, sampleGrid, touchingPoles, type Grid } from './sample-curve.js';
import type { KernelOf, RunContext, StageOf, StageResult, StageRunner } from './stage-runner.js';
import {
  FALLBACK_PLOT_PX,
  sameView,
  SAMPLE_WINDOW_FACTOR,
  shownOf,
  ZOOM_RESAMPLE_FACTOR,
  type ViewRanges,
} from './view-ranges.js';

/** Adaptive grid samples over the window (ticket 0070's guarantee: ≥ 800 on screen). */
export const CURVE_GRID_SAMPLES = 4800;

/**
 * Extra evaluations per adaptive sample for refinement and breaks (0071).
 * Bound: `CURVE_GRID_SAMPLES + CURVE_EXTRA_EVALS` evaluations and points.
 */
export const CURVE_EXTRA_EVALS = 8192;

/**
 * A straight curve's segments are at most this many pixels long (ticket
 * 1400). The line renderer places vertices in f32, whose error grows with
 * a vertex's distance from the view.
 */
export const STRAIGHT_SEGMENT_PX = 1024;

/** A straight curve that needs more segments than this, a nearly vertical one, is sampled as any other. */
export const STRAIGHT_MAX_SEGMENTS = 256;

/** Re-sample once the dependent span changes by more than this factor either way. */
export const DEP_RESAMPLE_FACTOR = 4;

type CurveStage = StageOf<'cpu-sample-curve'>;
type SampleKernel = KernelOf<'sample'>;
type Range = readonly [number, number];

export class CurveRunner implements StageRunner<CurveStage, SampleKernel> {
  /** What each curve was last sampled adaptively for. */
  private readonly sampled = new Map<StageId, SampledRecord>();

  constructor(private readonly ctx: RunContext) {}

  run(stage: CurveStage, kernel: SampleKernel, view: ViewRanges): StageResult | undefined {
    const range = view.ranges[this.along(stage).independent];
    if (!range) return undefined;
    const once = () => this.sample(stage, kernel, range, view);
    // A family (ticket 1346): the curve once per member, joined.
    if (!stage.family) return { curve: once() };
    const { members, cut } = eachMember(stage.family, this.ctx.slots, once);
    return { curve: joinCurves(members), cut };
  }

  outgrown(stage: CurveStage, view: ViewRanges): boolean {
    const along = this.along(stage);
    const range = view.ranges[along.independent];
    if (!range) return false;
    const last = this.sampled.get(stage.id);
    if (!last) return true;
    const [lo, hi] = range;
    const dep = view.ranges[along.dependent];
    const ratio = dep ? (dep[1] - dep[0]) / last.depSpan : 1;
    return (
      !(lo >= last.window[0] && hi <= last.window[1]) ||
      hi - lo < last.width / ZOOM_RESAMPLE_FACTOR ||
      !(ratio > 1 / DEP_RESAMPLE_FACTOR && ratio < DEP_RESAMPLE_FACTOR)
    );
  }

  /** Whether the curve was sampled for another view than this one (`Evaluator.onViewRest`). */
  sampledElsewhere(stage: CurveStage, view: ViewRanges): boolean {
    const last = this.sampled.get(stage.id);
    return last !== undefined && !sameView(shownOf(view, this.along(stage)), last.for);
  }

  record(id: StageId): StageRecord {
    const sampled = this.sampled.get(id);
    return sampled ? { sampled } : {};
  }

  adopt(id: StageId, { sampled }: StageRecord): void {
    if (sampled) this.sampled.set(id, sampled);
    else this.sampled.delete(id);
  }

  /** The view axes in the curve's screen directions (D33 §2): ranges, pixels and `fit` are theirs. */
  private along(stage: CurveStage): { independent: SymbolId; dependent: SymbolId } {
    return {
      independent: viewAxisOf(stage, this.ctx.plan, stage.independent),
      dependent: viewAxisOf(stage, this.ctx.plan, stage.dependent),
    };
  }

  /** One curve, at the slots' values now. */
  private sample(
    stage: CurveStage,
    kernel: SampleKernel,
    range: Range,
    view: ViewRanges
  ): CurveOutput {
    const { slots } = this.ctx;
    const u = slots.values;
    const { run, omit } = kernel;
    const f = (x: number) => run(x, u);
    const omitted = omit ? (x: number, v: number) => omit(x, v, u) !== 0 : undefined;
    const head = {
      cellId: stage.cellId,
      independent: stage.independent,
      dependent: stage.dependent,
    };
    const along = this.along(stage);
    const px = view.pixels?.[along.independent];
    let out: CurveOutput;
    if (px === undefined) {
      // Uniform: a left-out sample is `NaN`, and every edge of a
      // `NaN` run is bisected (ticket 0192), so `omit`'s too.
      const drawn = omitted
        ? (x: number) => {
            const v = f(x);
            return omitted(x, v) ? NaN : v;
          }
        : f;
      const { xs, ys } = sampleFunction1D(drawn, [range[0], range[1]], view.samples ?? 200);
      out = { ...head, xs, ys };
    } else {
      // Ticket 2180: the bounds `omit` keeps, at the slots' values now.
      const bound = (v: ValuePlan): number =>
        (v.kind === 'slot' ? slots.isComplex(v.slot) : typeof v.value !== 'number')
          ? NaN
          : slots.read(v);
      const keep = stage.keep && { lo: stage.keep.lo.map(bound), hi: stage.keep.hi.map(bound) };
      const { output, depSpan } =
        (stage.straight && view.samples === undefined
          ? sampleStraight(f, along, range, px, view)
          : undefined) ?? sampleAdaptive(f, along, range, px, view, omitted, keep);
      out = { ...head, ...output };
      this.sampled.set(stage.id, {
        window: output.window!,
        width: range[1] - range[0],
        depSpan,
        for: view.fit?.includes(along.dependent) ? [] : shownOf(view, along),
      });
    }
    const attributes = attributesOnPlane(kernel.attributes, out.xs, out.ys, u);
    return attributes ? { ...out, attributes } : out;
  }
}

/**
 * A straight curve (ticket 1400): as few points over the window as keep
 * its segments short. Its auto-fit grid is the two edges of the view,
 * where a line has its extremes. Undefined when the line is too steep or
 * has no value at an edge: the caller samples it as any other curve.
 */
function sampleStraight(
  f: (x: number) => number,
  stage: { independent: SymbolId; dependent: SymbolId },
  range: readonly [number, number],
  indepPx: number,
  view: ViewRanges
): ReturnType<typeof sampleAdaptive> | undefined {
  const [lo, hi] = range;
  const span = ((hi - lo) / 2) * SAMPLE_WINDOW_FACTOR;
  const center = (lo + hi) / 2;
  const window: [number, number] = [center - span, center + span];
  const grid = sampleGrid(f, [lo, hi], 2);
  const visible = view.ranges[stage.dependent];
  const fitted = !visible || view.fit?.includes(stage.dependent);
  const ends = [Math.min(...grid.ys), Math.max(...grid.ys)] as const;
  const dep = fitted ? (ends[1] > ends[0] ? ends : (visible ?? ends)) : visible;
  const depSpan = dep[1] - dep[0] || 1;
  const depPx = view.pixels?.[stage.dependent] ?? FALLBACK_PLOT_PX;
  const rise = ((ends[1] - ends[0]) * depPx) / depSpan;
  const segments = Math.ceil(
    (SAMPLE_WINDOW_FACTOR * Math.hypot(indepPx, rise)) / STRAIGHT_SEGMENT_PX
  );
  if (!(segments <= STRAIGHT_MAX_SEGMENTS)) return undefined;
  const { xs, ys } = sampleGrid(f, window, segments + 1);
  if (!ys.every(Number.isFinite)) return undefined;
  return {
    output: { xs, ys, breakBefore: [], poles: [], grid, window, evals: xs.length + 2 },
    depSpan,
  };
}

/**
 * One adaptive curve sample, as `Function1DLayer.resample` did it in
 * `packages/plot` (tickets 0070, 0071, 0255): the grid over the window,
 * then refinement at the dependent axis's pixel scale.
 */
function sampleAdaptive(
  f: (x: number) => number,
  stage: { independent: SymbolId; dependent: SymbolId },
  range: readonly [number, number],
  indepPx: number,
  view: ViewRanges,
  /** `display.omit` (ticket 0770): true where the sample `x` with value `v` is left out. */
  omitted?: (x: number, v: number) => boolean,
  /** The bounds on `x` that `omit` keeps (the stage's `keep`, ticket 2180), now. */
  keep?: { lo: readonly number[]; hi: readonly number[] }
): { output: Omit<CurveOutput, 'cellId' | 'independent' | 'dependent'>; depSpan: number } {
  const [lo, hi] = range;
  const half = (hi - lo) / 2;
  const center = (lo + hi) / 2;
  const span = half * SAMPLE_WINDOW_FACTOR;
  const window: [number, number] = [center - span, center + span];
  // Ticket 2180: only the part of the window `omit` keeps is sampled, at
  // the window's density, so `x < 0 || x > pi` spends nothing past 0 and
  // pi and the curve ends on them. `window` stays the whole one: the
  // window policy reads it.
  const n = view.samples ?? CURVE_GRID_SAMPLES;
  const kept = keep ? keptWindow(window, keep.lo, keep.hi) : window;
  if (kept === null || (keep && !(kept[0] < kept[1]))) {
    const visible = view.ranges[stage.dependent];
    const none = new Float64Array(0);
    return {
      output: {
        xs: none,
        ys: none,
        breakBefore: [],
        poles: [],
        grid: { xs: none, ys: none },
        window,
        evals: 0,
        omitEvals: 0,
      },
      depSpan: (visible && visible[1] - visible[0]) || 1,
    };
  }
  const whole = kept[0] === window[0] && kept[1] === window[1];
  const grid = sampleGrid(
    f,
    kept,
    whole ? n : Math.ceil((n * (kept[1] - kept[0])) / (window[1] - window[0])) + 1
  );
  // The grid an auto-fit reads: without the samples `omit` leaves out.
  const fitGrid = omitted
    ? {
        xs: grid.xs,
        ys: grid.ys.map((y, i) => (Number.isFinite(y) && omitted(grid.xs[i], y) ? NaN : y)),
      }
    : grid;
  const visible = view.ranges[stage.dependent];
  let dep: readonly [number, number] | null = visible ?? null;
  if (!dep || view.fit?.includes(stage.dependent)) {
    // The provisional scale for an auto-fit: the grid's own values in view.
    const raw = finiteRangeInWindow(fitGrid, [lo, hi]);
    dep = raw && raw[1] > raw[0] ? raw : (visible ?? raw ?? [-1, 1]);
  }
  const depSpan = dep[1] - dep[0] || 1;
  const depPx = view.pixels?.[stage.dependent] ?? FALLBACK_PLOT_PX;
  const s = refineCurve(f, grid, {
    maxExtraEvals: CURVE_EXTRA_EVALS,
    pxPerX: indepPx / (hi - lo),
    pxPerY: depPx / depSpan,
    yCenter: (dep[0] + dep[1]) / 2,
    ySpan: depSpan,
  });
  // Only a fit reads the poles, so only a fit looks for the even ones.
  if (view.fit?.includes(stage.dependent)) {
    const even = touchingPoles(f, fitGrid, [lo, hi], s.poles);
    s.poles.push(...even.poles);
    s.evals += even.evals;
  }
  if (!omitted) {
    return {
      output: {
        xs: s.xs,
        ys: s.ys,
        breakBefore: s.breakBefore,
        poles: s.poles,
        grid,
        window,
        evals: s.evals,
      },
      depSpan,
    };
  }
  // D36 §3 (ticket 0770): sampled as without `omit`, then clipped at its
  // edge, bisected in x.
  const c = clipOmittedCurve(
    s.xs,
    s.xs,
    s.ys,
    s.breakBefore,
    (x, out) => {
      out[0] = x;
      out[1] = f(x);
    },
    (x, _x, y) => omitted(x, y),
    CURVE_EXTRA_EVALS
  );
  return {
    output: {
      xs: new Float64Array(c.xs),
      ys: new Float64Array(c.ys),
      breakBefore: c.breakBefore,
      poles: s.poles.filter(x => drawnNear(s.xs, c.kept, x)),
      grid: fitGrid,
      window,
      evals: s.evals + c.evals,
      omitEvals: c.omitEvals,
    },
    depSpan,
  };
}

/**
 * Whether a sample next to `x` in the sorted `xs` is drawn (`kept`): a
 * pole inside a hole `omit` makes is no pole of the drawing (ticket 0770).
 */
function drawnNear(xs: Float64Array, kept: Uint8Array, x: number): boolean {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return (lo > 0 && kept[lo - 1] === 1) || (lo < xs.length && kept[lo] === 1);
}

/** Min/max of the grid's finite values whose x is inside `window`; null when none. */
function finiteRangeInWindow(
  grid: Grid,
  window: readonly [number, number]
): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < grid.xs.length; i++) {
    const x = grid.xs[i];
    if (x < window[0] || x > window[1]) continue;
    const y = grid.ys[i];
    if (Number.isFinite(y)) {
      if (y < min) min = y;
      if (y > max) max = y;
    }
  }
  return min <= max ? [min, max] : null;
}
