/**
 * 1D curve sampling: uniform samples over a range, plus a bisected
 * point at every edge of the function's domain (ticket 0192).
 *
 * Out-of-domain values follow IEEE-754 (D10): `sqrt(-1)` is `NaN`,
 * `log(0)` is `-Infinity`. Uniform samples of a curve whose domain ends
 * inside the range therefore stop at the last grid point inside it,
 * short of the edge. Where a finite sample sits next to a non-finite
 * one, bisect between them to the last finite x (to double precision)
 * and insert that point, so the curve reaches its domain edge.
 */

export interface Samples1D {
  /** Strictly increasing x values. */
  xs: Float64Array;
  /** f(x) at each x; non-finite where f is undefined. */
  ys: Float64Array;
}

/** Bisection steps cap; 64 halvings exhaust any f64 interval. */
const MAX_BISECTIONS = 64;

/**
 * Sample `f` at `samples` evenly spaced points over `range` (inclusive),
 * adding one point at each domain edge found between neighbors.
 */
export function sampleFunction1D(
  f: (x: number) => number,
  range: [number, number],
  samples: number
): Samples1D {
  const [lo, hi] = range;
  const n = Math.max(1, Math.floor(samples));
  const gx = new Float64Array(n);
  const gy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    const x = lo + t * (hi - lo);
    gx[i] = x;
    gy[i] = f(x);
  }

  // Edge points to insert after grid index i (between i and i + 1).
  const inserts: Array<{ after: number; x: number; y: number }> = [];
  for (let i = 0; i + 1 < n; i++) {
    const aFinite = Number.isFinite(gy[i]);
    if (aFinite === Number.isFinite(gy[i + 1])) continue;
    const edge = bisectEdge(f, gx[i], gx[i + 1], aFinite);
    if (edge) inserts.push({ after: i, ...edge });
  }
  if (inserts.length === 0) return { xs: gx, ys: gy };

  const xs = new Float64Array(n + inserts.length);
  const ys = new Float64Array(n + inserts.length);
  let o = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    xs[o] = gx[i];
    ys[o] = gy[i];
    o++;
    if (k < inserts.length && inserts[k].after === i) {
      xs[o] = inserts[k].x;
      ys[o] = inserts[k].y;
      o++;
      k++;
    }
  }
  return { xs, ys };
}

/**
 * Bisect between `a` and `b`, one finite and one not, to the finite x
 * nearest the boundary. Returns null if no finite point strictly
 * between them was found (the boundary is at the finite grid point).
 */
function bisectEdge(
  f: (x: number) => number,
  a: number,
  b: number,
  aFinite: boolean
): { x: number; y: number } | null {
  // Keep `fin` on the finite side and `inf` on the other.
  let fin = aFinite ? a : b;
  let inf = aFinite ? b : a;
  let finY = NaN;
  let found = false;
  for (let i = 0; i < MAX_BISECTIONS; i++) {
    const mid = fin + (inf - fin) / 2;
    if (mid === fin || mid === inf) break;
    const y = f(mid);
    if (Number.isFinite(y)) {
      fin = mid;
      finY = y;
      found = true;
    } else {
      inf = mid;
    }
  }
  return found ? { x: fin, y: finY } : null;
}
