/**
 * Exact `display.omit` edges on a sampled curve (D36 §3, ticket 0770).
 *
 * The curve is sampled as without `omit`: its condition is a kernel of
 * its own (`StageCode.omit`), as on an implicit curve (ticket 0489,
 * `clipOmitted` in `contour.ts`). Afterwards each polyline is split
 * where the condition switches between two neighboring samples: the
 * interval between them is bisected `OMIT_PARAM_STEPS` times in the
 * curve's parameter (the explicit curve's `x`, the parametric curve's
 * `t`), and the drawn part ends, or starts, at the last point drawn,
 * which lies on the curve. So a curve whose condition is never true is
 * drawn from exactly the samples it has without `omit`, and the hole
 * does not draw from the sampler's refinement budget. A hole or an
 * island narrower than a sample interval can be missed.
 */

/** Bisection steps in the parameter across an edge: 2^-32 of the sample interval. */
export const OMIT_PARAM_STEPS = 32;

/** The curve's point at parameter `t`, written to `out[0]`, `out[1]`. */
export type CurveAt = (t: number, out: Float64Array) => void;

/** True where the point `(x, y)`, drawn at parameter `t`, is left out. */
export type OmitTest = (t: number, x: number, y: number) => boolean;

export interface ClippedCurve {
  ts: number[];
  xs: number[];
  ys: number[];
  /** Indices into the output that start a new polyline. */
  breakBefore: number[];
  /** Which input points were drawn (the condition false), by input index. */
  kept: Uint8Array;
  /** Evaluations of the curve, all spent bisecting. */
  evals: number;
  /** Evaluations of the condition. */
  omitEvals: number;
}

/**
 * The parts of the polylines `(ts, xs, ys)` (broken before each index in
 * `breakBefore`) where `omit` is false, each run cut at the condition's
 * edge in `t`. At most `maxEvals` evaluations of `at` are spent
 * bisecting; an edge past that ends at its last drawn sample, as without
 * bisection.
 */
export function clipOmittedCurve(
  ts: ArrayLike<number>,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  breakBefore: readonly number[],
  at: CurveAt,
  omit: OmitTest,
  maxEvals: number
): ClippedCurve {
  const n = ts.length;
  const kept = new Uint8Array(n);
  let omitEvals = 0;
  for (let i = 0; i < n; i++) {
    omitEvals++;
    kept[i] = omit(ts[i], xs[i], ys[i]) ? 0 : 1;
  }
  const out = {
    ts: [] as number[],
    xs: [] as number[],
    ys: [] as number[],
    breakBefore: [] as number[],
  };
  let evals = 0;
  const p = new Float64Array(2);
  /** The drawn point nearest the edge between `a` (drawn) and `b` (left out), or null. */
  const edge = (a: number, b: number): [number, number, number] | null => {
    let keep = ts[a];
    let drop = ts[b];
    let found: [number, number, number] | null = null;
    for (let k = 0; k < OMIT_PARAM_STEPS && evals < maxEvals; k++) {
      const m = keep + (drop - keep) / 2;
      if (m === keep || m === drop) break;
      p[0] = NaN;
      p[1] = NaN;
      at(m, p);
      evals++;
      const x = p[0];
      const y = p[1];
      // A point the curve does not draw counts as left out.
      omitEvals++;
      if (!(Number.isFinite(x) && Number.isFinite(y)) || omit(m, x, y)) drop = m;
      else {
        keep = m;
        found = [m, x, y];
      }
    }
    return found;
  };
  const push = (t: number, x: number, y: number) => {
    out.ts.push(t);
    out.xs.push(x);
    out.ys.push(y);
  };
  const starts = [0, ...breakBefore.filter(b => b > 0 && b < n), n];
  for (let s = 0; s + 1 < starts.length; s++) {
    const lo = starts[s];
    const hi = starts[s + 1];
    let open = false;
    for (let i = lo; i < hi; i++) {
      if (kept[i]) {
        if (!open) {
          if (out.xs.length > 0) out.breakBefore.push(out.xs.length);
          open = true;
          if (i > lo) {
            const e = edge(i, i - 1);
            if (e) push(e[0], e[1], e[2]);
          }
        }
        push(ts[i], xs[i], ys[i]);
      } else if (open) {
        const e = edge(i - 1, i);
        if (e) push(e[0], e[1], e[2]);
        open = false;
      }
    }
  }
  return { ...out, kept, evals, omitEvals };
}

/**
 * The part of `window` a curve's condition keeps (ticket 2180, the
 * stage's `keep`: `x < 0 || x > pi` keeps `0 <= x <= pi`): past the
 * largest lower bound and the smallest upper one. A bound that is not a
 * finite number bounds nothing (`x < NaN` is never true). `null` when
 * the condition leaves out the whole window.
 */
export function keptWindow(
  window: readonly [number, number],
  lo: readonly number[],
  hi: readonly number[]
): [number, number] | null {
  let a = window[0];
  let b = window[1];
  for (const v of lo) if (Number.isFinite(v) && v > a) a = v;
  for (const v of hi) if (Number.isFinite(v) && v < b) b = v;
  return a <= b ? [a, b] : null;
}
