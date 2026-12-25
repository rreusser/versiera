/** A sweep's curves, sampled. Its points are `sweep-points.ts`'s, a region and a flow have files of their own. */

import { SWEEP_FALLBACK_SAMPLES, type ValuePlan } from '../analysis/plan.js';
import { assignments, cutShort, memberCount, parameterValues, type Cut } from './assignments.js';
import { followMembers } from './follow.js';
import type { SweepAttributeKernel, SweepKernel, SweepOmitKernel } from './kernels.js';
import { clipOmittedCurve } from './omit-edges.js';
import type { SetOutput } from './outputs.js';
import {
  addedAmong,
  needsOwnSamples,
  refineForView,
  type RefinedSamples,
} from './refine-for-view.js';
import { insetOpenEnds, sampleParametric } from './sample-parametric.js';
import type { StageOf } from './stage-runner.js';
import { coarsest, type SweptCurves } from './swept-curves.js';

/** Grid samples per curve of a sweep before refinement (ticket 0076). */
export const SWEEP_GRID_SAMPLES = 256;

/** Evaluations per curve of a sweep at most, grid included (ticket 0076). */
export const SWEEP_CURVE_EVALS = 16384;

/**
 * Evaluations per sweep stage at most (ticket 0076): a family of many
 * curves samples each one more coarsely, and a set of shapes keeps its
 * first `SWEEP_MAX_EVALS`.
 */
export const SWEEP_MAX_EVALS = 1 << 18;

/**
 * Run a set-builder of curves (D53 §3, §4; ticket 0076): one curve in its
 * continuous parameter per value of the stepped ones, which take their
 * values `a, a+h, …, ≤ b`, the last fastest.
 *
 * A curve is sampled adaptively (`sampleParametric`) when a screen draws
 * it (`adaptive`), at the scale of its own extent, so the view never
 * changes the samples; headless, it is a uniform grid of `samples`
 * (default `SWEEP_FALLBACK_SAMPLES`) broken at non-finite points.
 */
export function sweep(
  stage: StageOf<'cpu-sample-sweep'>,
  kernel: SweepKernel,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  adaptive: boolean,
  samples: number | undefined,
  attributes: readonly { property: string; run: SweepAttributeKernel }[] = [],
  /** The curves' `display.omit` (ticket 0770). */
  omit?: SweepOmitKernel,
  /** The members `stage.follow` joins the curves by (ticket 2564), in its order. */
  follow?: readonly SweepKernel[],
  /** The curves sampled before, to keep, and the view to refine them for (ticket 2576). */
  swept?: SweptCurves
): Omit<SetOutput, 'cellId'> {
  const params = stage.parameters;
  const b = new Float64Array(params.length);
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  let evals = 0;
  let omitEvals = 0;
  let cut: { cut?: Cut } = {};
  // Points added for the view: the extent is the same for every view.
  const inner: number[] = [];
  /** The values of a stepped parameter. */
  const steps = (i: number) => parameterValues(params[i], read, SWEEP_MAX_EVALS).values;
  /** Every assignment of the parameters in `which`, the last fastest, into `b`. */
  const product = (which: readonly number[], visit: () => boolean): void =>
    assignments(which, params, steps, b, visit);
  // The curve each point belongs to (ticket 2312), by index.
  const members: number[] = [];
  let member = 0;
  // A curve's parameter at each point (ticket 2313).
  const ts: number[] = [];
  const emit = (x: number, y: number, fresh: boolean, t = NaN): void => {
    if (!(Number.isFinite(x) && Number.isFinite(y))) return;
    if (fresh && xs.length > 0 && breakBefore[breakBefore.length - 1] !== xs.length) {
      breakBefore.push(xs.length);
    }
    xs.push(x);
    ys.push(y);
    members.push(member);
    ts.push(t);
  };

  const output = stage.output;
  // Curves: the continuous parameter `along` sweeps, the others are fixed in `b`.
  interface Curve {
    along: number;
    range: [number, number];
    fix: () => void;
  }
  // An open end (`0 < t`, ticket 1338): the grid's first or last sample moves inside.
  const openOf = (i: number) => ({
    openStart: params[i].openStart === true,
    openEnd: params[i].openEnd === true,
  });
  const curves: Curve[] = [];
  let asked = 0;
  const indexOf = (s: string) => params.findIndex(p => p.symbol === s);
  if (output.kind === 'curves') {
    const along = indexOf(output.along);
    const range: [number, number] = [read(params[along].start), read(params[along].end)];
    const stepped = params.map((_, i) => i).filter(i => i !== along);
    asked = memberCount(stepped, params, read);
    const fixed: number[][] = [];
    product(stepped, () => {
      fixed.push(stepped.map(i => b[i]));
      return fixed.length < SWEEP_MAX_EVALS;
    });
    for (const values of fixed) {
      curves.push({ along, range, fix: () => stepped.forEach((i, k) => (b[i] = values[k])) });
    }
  }
  const perCurve = Math.floor(SWEEP_MAX_EVALS / Math.max(1, curves.length));
  const usable = perCurve < 2 ? curves.slice(0, SWEEP_MAX_EVALS / 2) : curves;
  cut = cutShort(usable.length, asked);
  const budget = Math.max(2, Math.min(SWEEP_CURVE_EVALS, perCurve));
  const grid = adaptive
    ? Math.max(2, Math.min(SWEEP_GRID_SAMPLES, Math.floor(budget / 2)))
    : Math.max(2, Math.min(samples ?? SWEEP_FALLBACK_SAMPLES, perCurve));
  const point = new Float64Array(2);
  // `{ r : 0 <= t <= 1, r in roots(z^2 + t) }` (ticket 2564): each
  // parameter over a set's members, which have no order, is moved at
  // every sample to the member that continues the curve.
  const followed = (stage.follow ?? []).map((f, k) => {
    const at = indexOf(f.parameter);
    return {
      at,
      count: steps(at).length,
      width: 2 * f.by.length,
      run: follow![k],
      orders: new Map<string, (t: number) => Int32Array>(),
    };
  });
  /** Sets `b` to the curve's parameter `t`, the followed parameters on their members there. */
  const place = (curve: Curve): ((t: number) => void) => {
    curve.fix();
    if (followed.length === 0) return t => void (b[curve.along] = t);
    const own = followed.map(f => b[f.at]);
    const orders: ((t: number) => Int32Array)[] = [];
    /** `b` at `t`, with the first `k` of them on their members. */
    const go = (t: number, k = followed.length): void => {
      b[curve.along] = t;
      for (let j = 0; j < k; j++) b[followed[j].at] = orders[j](t)[own[j]];
    };
    const range = insetOpenEnds(curve.range, openOf(curve.along), grid - 1);
    followed.forEach((f, k) => {
      // Curves that differ only in this member, or a later one, share it.
      const later = new Set([curve.along, ...followed.slice(k).map(g => g.at)]);
      const key = params.map((_, i) => (later.has(i) ? '' : b[i])).join();
      let order = f.orders.get(key);
      if (!order) {
        const row = new Float64Array(f.width);
        const members = (t: number, all: Float64Array): void => {
          go(t, k);
          for (let m = 0; m < f.count; m++) {
            b[f.at] = m;
            f.run(b, u, row);
            all.set(row, m * f.width);
          }
          evals++;
        };
        const options = { count: f.count, width: f.width, grid, budget: SWEEP_CURVE_EVALS };
        f.orders.set(key, (order = followMembers(members, range, options)));
        curve.fix();
      }
      orders.push(order);
    });
    return go;
  };
  // Per vertex (ticket 0900): each attribute at the vertex's parameters.
  const curveAttributes = attributes.map(() => [] as number[]);
  for (const [index, curve] of usable.entries()) {
    member = index;
    const go = place(curve);
    const at = (t: number, o: Float64Array) => {
      go(t);
      kernel(b, u, o);
    };
    let s = swept?.base[index];
    if (!s) {
      s = sampleParametric(at, insetOpenEnds(curve.range, openOf(curve.along), grid - 1), {
        gridSamples: grid,
        maxExtraEvals: budget - grid,
        uniform: !adaptive,
      });
      evals += s.evals;
      if (swept) swept.base[index] = s;
    }
    if (swept) coarsest(swept, s.scale);
    let line: {
      ts: ArrayLike<number>;
      xs: ArrayLike<number>;
      ys: ArrayLike<number>;
      breakBefore: readonly number[];
    } = s;
    /** The points only this view needs, which do not count toward the extent. */
    let fine: RefinedSamples | undefined;
    const window = swept?.refined?.window;
    if (window && needsOwnSamples(window.scale, s.scale)) {
      fine = refineForView(at, s, window, budget);
      evals += fine.evals;
      line = fine;
    }
    if (omit) {
      // D36 §3 (ticket 0770): sampled as without `omit`, then clipped at
      // its edge, bisected in the curve's parameter.
      const c = clipOmittedCurve(
        line.ts,
        line.xs,
        line.ys,
        line.breakBefore,
        at,
        (t, x, y) => {
          go(t);
          point[0] = x;
          point[1] = y;
          return omit(b, u, point) !== 0;
        },
        budget
      );
      evals += c.evals;
      omitEvals += c.omitEvals;
      line = c;
    }
    const added = fine && addedAmong(fine, line.ts);
    const breaks = new Set(line.breakBefore);
    for (let i = 0; i < line.xs.length; i++) {
      const before = xs.length;
      emit(line.xs[i], line.ys[i], i === 0 || breaks.has(i), line.ts[i]);
      if (xs.length === before) continue;
      if (added?.[i]) inner.push(before);
      if (attributes.length === 0) continue;
      go(line.ts[i]);
      attributes.forEach((a, k) => curveAttributes[k].push(a.run(b, u)));
    }
  }
  const lines = finish();
  if (attributes.length === 0) return lines;
  return {
    ...lines,
    attributes: Object.fromEntries(
      attributes.map((a, k) => [a.property, new Float64Array(curveAttributes[k])])
    ),
  };

  function finish(): Omit<SetOutput, 'cellId'> {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let skip = 0;
    for (let i = 0; i < xs.length; i++) {
      if (i === inner[skip]) {
        skip++;
        continue;
      }
      if (xs[i] < x0) x0 = xs[i];
      if (xs[i] > x1) x1 = xs[i];
      if (ys[i] < y0) y0 = ys[i];
      if (ys[i] > y1) y1 = ys[i];
    }
    return {
      kind: 'lines',
      xs: new Float64Array(xs),
      ys: new Float64Array(ys),
      breakBefore,
      extent: xs.length > 0 ? { x: [x0, x1], y: [y0, y1] } : null,
      evals,
      ...cut,
      members: new Uint32Array(members),
      parameters: new Float64Array(ts),
      ...(omit ? { omitEvals } : {}),
    };
  }
}
