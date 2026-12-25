/**
 * Touch lines (ticket 2386, D58 P10.6): the polylines of a zero that `f`
 * touches without changing sign, `1 - cos(x - y) = 0` or `h = 0` with
 * `h := g^2`, which marching squares (`contourZero`) cannot see.
 *
 * Where such a curve meets a grid line, `f` along that line has a local
 * extremum that reaches 0: `s·f`, with `s` the sign of the nearby
 * values, has a minimum of 0. So:
 *
 *   1. **Candidates.** Along each grid row and column, an edge
 *      `(k, k + 1)` whose four samples `k − 1 … k + 2` are finite and of
 *      one sign (the inner two may be within rounding of 0), and descend into it from both sides
 *      (`a[k − 1] > a[k]`, `a[k + 2] > a[k + 1]` for `a = s·f`), holds a
 *      minimum of `a` in `[k − 1, k + 2]`. Its lower inner sample must be
 *      well below the outer ones (`TOUCH_DIP`), which a minimum that
 *      reaches 0 always is and most others are not.
 *   2. **Placement.** The minimum is found by Brent's method in f64
 *      (`TOUCH_STEPS`), on `f` itself: no `f32` rounding, so
 *      `1 - cos(u)`, whose `cos` the GPU computes to 2^-11, is resolved.
 *   3. **Reaching 0.** It is a point of the curve when `|a|` there is at
 *      most `TOUCH_TOL` of the rise to the bracket's lower end: a near
 *      miss of well under a pixel draws, a minimum clear of 0 does not,
 *      and one below 0 (a pole or a pair of crossings hidden between two
 *      samples) does not. It belongs to the edge whose half-open span
 *      holds it; within `TOUCH_SNAP` of a grid node it is that node, so
 *      the edges on either side, and the row and the column, agree.
 *   4. **Joining.** Each grid cell joins the points on its boundary
 *      (edges and corners): two make a segment; more are paired nearest
 *      first. Segments are walked into polylines, as step 5 of
 *      `contourZero` does, so a dash and a halo run along them.
 *
 * Limits: where the curve is nearly tangent to a grid line, two minima
 * along it closer than about two cells are not both found; the grid lines
 * across it still are. An isolated touching point (`x^2 + y^2 = 0`)
 * draws nothing.
 */

/** The lower inner sample of a candidate edge is at most this share of the lower outer one. */
export const TOUCH_DIP = 0.75;
/** A minimum reaches 0 when `|a|` there is at most this share of the rise to the bracket's end. */
export const TOUCH_TOL = 1e-3;
/** A point within this share of a cell of a grid node is that node. */
export const TOUCH_SNAP = 1e-5;
/** At most this many evaluations per minimum (Brent's method). */
export const TOUCH_STEPS = 60;

const GOLDEN = 0.381966011250105;

/**
 * The minimum of `g` on `[a, b]`, from `x` (Brent's method): its
 * abscissa and value. `tol` is the absolute tolerance on the abscissa.
 */
export function minimize(
  g: (t: number) => number,
  a: number,
  b: number,
  x: number,
  gx: number,
  tol: number,
  steps: number = TOUCH_STEPS
): [number, number] {
  let w = x;
  let v = x;
  let fx = gx;
  let fw = gx;
  let fv = gx;
  let d = 0;
  let e = 0;
  for (let k = 0; k < steps; k++) {
    const m = (a + b) / 2;
    const tol2 = 2 * tol;
    if (Math.abs(x - m) <= tol2 - (b - a) / 2) break;
    let parabolic = false;
    if (Math.abs(e) > tol) {
      const r = (x - w) * (fx - fv);
      let q = (x - v) * (fx - fw);
      let p = (x - v) * q - (x - w) * r;
      q = 2 * (q - r);
      if (q > 0) p = -p;
      q = Math.abs(q);
      if (Math.abs(p) < Math.abs(0.5 * q * e) && p > q * (a - x) && p < q * (b - x)) {
        e = d;
        d = p / q;
        const u = x + d;
        if (u - a < tol2 || b - u < tol2) d = x < m ? tol : -tol;
        parabolic = true;
      }
    }
    if (!parabolic) {
      e = (x < m ? b : a) - x;
      d = GOLDEN * e;
    }
    const u = Math.abs(d) >= tol ? x + d : x + (d > 0 ? tol : -tol);
    const fu = g(u);
    // A value that is not finite ends the search: no minimum is claimed.
    if (!Number.isFinite(fu)) return [u, NaN];
    if (fu <= fx) {
      if (u < x) b = x;
      else a = x;
      v = w;
      fv = fw;
      w = x;
      fw = fx;
      x = u;
      fx = fu;
    } else {
      if (u < x) a = u;
      else b = u;
      if (fu <= fw || w === x) {
        v = w;
        fv = fw;
        w = u;
        fw = fu;
      } else if (fu <= fv || v === x || v === w) {
        v = u;
        fv = fu;
      }
    }
  }
  return [x, fx];
}

/**
 * Step 1's test of the samples `p0 … p3` round an edge: their sign when
 * the edge is a candidate, else 0. A value that is not finite fails a
 * comparison here, so none is tested apart.
 */
function dips(p0: number, p1: number, p2: number, p3: number): number {
  // The outer samples set the sign; the inner ones share it, or are
  // within rounding of 0 (`(x + y)^2` written out cancels to ±1e-17
  // near its zero). A real sign change is marching squares' crossing.
  const s = p0 > 0 && p3 > 0 ? 1 : p0 < 0 && p3 < 0 ? -1 : 0;
  if (s === 0) return 0;
  const a0 = s * p0;
  const a1 = s * p1;
  const a2 = s * p2;
  const a3 = s * p3;
  if (!(a0 > a1 && a3 > a2) || a0 === Infinity || a3 === Infinity) return 0;
  const end = Math.min(a0, a3);
  const floor = -TOUCH_TOL * end;
  if (a1 < floor || a2 < floor) return 0;
  return Math.min(a1, a2) > TOUCH_DIP * end ? 0 : s;
}

/**
 * The candidate edges along the rows: `j * stride + k` for edge
 * `(k, k + 1)` of row `j`, row by row. These two loops read `v`
 * themselves and call nothing but `dips`, since nearly no edge is a
 * candidate (ticket 2722): a closure per sample cost ten times the test.
 */
function rowCandidates(v: Float64Array, stride: number, nx: number, ny: number): number[] {
  const found: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const end = j * stride + nx - 2;
    for (let c = j * stride + 1; c <= end; c++) {
      if (dips(v[c - 1], v[c], v[c + 1], v[c + 2]) !== 0) found.push(c);
    }
  }
  return found;
}

/**
 * The candidate edges along the columns: `i * (ny + 1) + k` for edge
 * `(k, k + 1)` of column `i`, column by column. They are tested row by
 * row, the order `v` is stored in.
 */
function columnCandidates(v: Float64Array, stride: number, nx: number, ny: number): number[] {
  const found: number[] = [];
  for (let k = 1; k + 2 <= ny; k++) {
    const end = k * stride + nx;
    for (let at = k * stride; at <= end; at++) {
      if (dips(v[at - stride], v[at], v[at + stride], v[at + 2 * stride]) !== 0) {
        found.push((at - k * stride) * (ny + 1) + k);
      }
    }
  }
  return found.sort((a, b) => a - b);
}

export interface TouchLines {
  xs: number[];
  ys: number[];
  /** Indices into `xs`/`ys` that start a new polyline (0 is implied and omitted). */
  breakBefore: number[];
}

/**
 * The touch lines of `f` on the grid `v` (`(nx + 1) × (ny + 1)` values,
 * row `j` at `j * stride`, `NaN` where not evaluated) whose node `(i, j)`
 * is at `(X(i), Y(j))`. `f` is called only to place minima.
 */
export function touchLines(
  f: (x: number, y: number) => number,
  v: Float64Array,
  stride: number,
  nx: number,
  ny: number,
  X: (i: number) => number,
  Y: (j: number) => number
): TouchLines {
  // Points: a key per place (a node, or an edge's interior), its index.
  // Node (i, j) is `j * stride + i`; horizontal edge (i, j)→(i+1, j) is
  // `N + j * nx + i`; vertical edge (i, j)→(i, j+1) is `N + H + j * stride + i`.
  const N = stride * (ny + 1);
  const H = nx * (ny + 1);
  const index = new Map<number, number>();
  const px: number[] = [];
  const py: number[] = [];
  const add = (key: number, x: number, y: number) => {
    if (index.has(key)) return;
    index.set(key, px.length);
    px.push(x);
    py.push(y);
  };

  // A candidate edge `(k, k + 1)` of one line of the grid (step 1 found
  // it, `s` its sign): `a0 … a3` are `s·f` at samples `k − 1 … k + 2`,
  // `coord(k)` the coordinate along the line, `g(t)` the value of `f` and
  // `point(t)` the position at coordinate `t`; `node(k)` and `edge(k)`
  // the keys of sample k and of edge (k, k + 1). Steps 2 and 3.
  const place = (
    k: number,
    s: number,
    a0: number,
    a1: number,
    a2: number,
    a3: number,
    coord: (k: number) => number,
    g: (t: number) => number,
    point: (t: number) => [number, number],
    node: (k: number) => number,
    edge: (k: number) => number
  ) => {
    const end = Math.min(a0, a3);
    const inner = Math.min(a1, a2);
    const lo = coord(k - 1);
    const hi = coord(k + 2);
    const t0 = coord(k);
    const t1 = coord(k + 1);
    const cell = Math.abs(t1 - t0);
    const sg = (t: number) => s * g(t);
    const [t, m] = minimize(
      sg,
      Math.min(lo, hi),
      Math.max(lo, hi),
      a1 <= a2 ? t0 : t1,
      inner,
      1e-7 * cell
    );
    if (!Number.isFinite(m) || Math.abs(m) > TOUCH_TOL * (end - m)) return;
    const snap = TOUCH_SNAP * cell;
    if (Math.abs(t - t0) <= snap) add(node(k), ...point(t0));
    else if (Math.abs(t - t1) <= snap) add(node(k + 1), ...point(t1));
    else if ((t - t0) * (t - t1) < 0) add(edge(k), ...point(t));
  };

  for (const c of rowCandidates(v, stride, nx, ny)) {
    const j = Math.floor(c / stride);
    const k = c - j * stride;
    const row = j * stride;
    const s = dips(v[c - 1], v[c], v[c + 1], v[c + 2]);
    const y = Y(j);
    place(
      k,
      s,
      s * v[c - 1],
      s * v[c],
      s * v[c + 1],
      s * v[c + 2],
      X,
      t => f(t, y),
      t => [t, y],
      k => row + k,
      k => N + j * nx + k
    );
  }
  for (const c of columnCandidates(v, stride, nx, ny)) {
    const i = Math.floor(c / (ny + 1));
    const k = c - i * (ny + 1);
    const at = k * stride + i;
    const s = dips(v[at - stride], v[at], v[at + stride], v[at + 2 * stride]);
    const x = X(i);
    place(
      k,
      s,
      s * v[at - stride],
      s * v[at],
      s * v[at + stride],
      s * v[at + 2 * stride],
      Y,
      t => f(x, t),
      t => [x, t],
      k => k * stride + i,
      k => N + H + k * stride + i
    );
  }
  const n = px.length;
  if (n < 2) return { xs: [], ys: [], breakBefore: [] };

  // Each cell's points: edges and corners, from the cells around each point.
  const cells = new Map<number, number[]>();
  const put = (i: number, j: number, p: number) => {
    if (i < 0 || j < 0 || i >= nx || j >= ny) return;
    const c = j * nx + i;
    const list = cells.get(c);
    if (list) {
      if (!list.includes(p)) list.push(p);
    } else cells.set(c, [p]);
  };
  for (const [key, p] of index) {
    if (key < N) {
      const j = Math.floor(key / stride);
      const i = key - j * stride;
      put(i, j, p);
      put(i - 1, j, p);
      put(i, j - 1, p);
      put(i - 1, j - 1, p);
    } else if (key < N + H) {
      const e = key - N;
      const j = Math.floor(e / nx);
      const i = e - j * nx;
      put(i, j, p);
      put(i, j - 1, p);
    } else {
      const e = key - N - H;
      const j = Math.floor(e / stride);
      const i = e - j * stride;
      put(i, j, p);
      put(i - 1, j, p);
    }
  }

  // Segments, once each: two points of a cell, or its points nearest first.
  const adjacent: number[][] = Array.from({ length: n }, () => []);
  const joined = new Set<number>();
  const join = (a: number, b: number) => {
    const key = a < b ? a * n + b : b * n + a;
    if (joined.has(key)) return;
    joined.add(key);
    adjacent[a].push(b);
    adjacent[b].push(a);
  };
  for (const list of cells.values()) {
    if (list.length < 2) continue;
    if (list.length === 2) {
      join(list[0], list[1]);
      continue;
    }
    const pairs: [number, number, number][] = [];
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const p = list[a];
        const q = list[b];
        pairs.push([Math.hypot(px[p] - px[q], py[p] - py[q]), p, q]);
      }
    }
    pairs.sort((u, w) => u[0] - w[0]);
    const used = new Set<number>();
    for (const [, p, q] of pairs) {
      if (used.has(p) || used.has(q)) continue;
      used.add(p);
      used.add(q);
      join(p, q);
    }
  }

  // Polylines: from each point that is not a plain link (an end, or a
  // junction) along each of its unwalked segments, then the closed loops.
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  const walked = new Set<number>();
  const key = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  const walk = (start: number, first: number) => {
    if (xs.length > 0) breakBefore.push(xs.length);
    xs.push(px[start]);
    ys.push(py[start]);
    let prev = start;
    let cur = first;
    walked.add(key(start, first));
    for (;;) {
      xs.push(px[cur]);
      ys.push(py[cur]);
      if (cur === start || adjacent[cur].length !== 2) break;
      const next = adjacent[cur][0] === prev ? adjacent[cur][1] : adjacent[cur][0];
      if (walked.has(key(cur, next))) break;
      walked.add(key(cur, next));
      prev = cur;
      cur = next;
    }
  };
  for (let p = 0; p < n; p++) {
    if (adjacent[p].length === 2) continue;
    for (const q of adjacent[p]) if (!walked.has(key(p, q))) walk(p, q);
  }
  for (let p = 0; p < n; p++) {
    for (const q of adjacent[p]) if (!walked.has(key(p, q))) walk(p, q);
  }
  return { xs, ys, breakBefore };
}
