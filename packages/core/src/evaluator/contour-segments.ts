/**
 * The segments of an implicit curve (`contour.ts`, steps 2 to 5): roots on
 * the edges of cells, the segments that join them inside a cell, and the
 * polylines those make. The coarse grid, the fine lattice of a refined cell
 * and the micro lattice of a cell with a pole are all marched here.
 */

import type { Grid } from './contour-grid.js';

/**
 * Bisection stops early once interpolating in the bracket is within this
 * fraction of the edge of the root, by bisection steps asked for
 * (`refine`): 2^-(10 + steps / 2), which is about 6e-5 px on a coarse
 * edge of `CONTOUR_CELL_PX` and 2e-4 px on a fine one. Looser is faster
 * (2^-(6 + steps / 2) keeps 55–66 % of the evaluations where this keeps
 * 75–78 %), but tests hold a contoured circle to 1e-6 of its radius.
 */
const EXIT_TOL: readonly number[] = /* @__PURE__ */ Array.from(
  { length: 65 },
  (_, steps) => 2 ** -(10 + steps / 2)
);
/** A crossing is a zero when bisection shrinks `|f|` by at least this factor. */
export const POLE_SHRINK = 0.5;
/**
 * A saddle cell's branches are drawn through the root between its saddle
 * point and each cut-off corner when `|f|` there is at most this fraction
 * of the smallest corner `|f|` (ticket 0403).
 */
export const SADDLE_NEAR = 0.25;

/** What the cells of one lattice share. */
export interface Lattice {
  /** Half a cell. */
  hx: number;
  hy: number;
  /** Bisection steps for a saddle's branches (ticket 0403). */
  steps: number;
  /** The point on an edge that has a sign change, or a negative number for none kept. */
  at: (edge: number) => number;
}

export class Segments {
  /** The points. */
  readonly px: number[] = [];
  readonly py: number[] = [];
  /**
   * Each point's neighbors, in two flat slots, -1 when empty (`nbr[2p]`,
   * `nbr[2p + 1]`). Two suffice: a crossing's edge borders two cells, and
   * each uses it once.
   */
  readonly nbr: number[] = [];
  /** Sign changes rejected as poles, jumps or holes (step 3). */
  rejected = 0;
  /** The larger `|f|` of the last `refine`'s final bracket, `Infinity` if it met a non-finite value. */
  lastBound = Infinity;

  constructor(
    private readonly grid: Grid,
    /** Keep a sign change that is not a zero (`ContourOptions.edge`): no step 3. */
    private readonly keepJumps: boolean
  ) {}

  point(x: number, y: number): number {
    this.px.push(x);
    this.py.push(y);
    this.nbr.push(-1, -1);
    return this.px.length - 1;
  }

  /**
   * The point where `f` crosses 0 between (ax, ay) and (bx, by), whose
   * values `fa` and `fb` differ in sign, by `steps` bisections and an
   * interpolation (step 2); -1 when what is there is no zero (step 3).
   */
  refine(
    ax: number,
    ay: number,
    fa: number,
    bx: number,
    by: number,
    fb: number,
    steps: number
  ): number {
    const { grid, keepJumps } = this;
    const scale = Math.max(Math.abs(fa), Math.abs(fb));
    // Bracket [lo, hi] as a parameter along the edge; `flo` keeps fa's sign.
    let lo = 0;
    let hi = 1;
    let flo = fa;
    let fhi = fb;
    const posA = fa >= 0;
    this.lastBound = Infinity;
    // Early exit. `|fm − chord(m)|` over the bracket's `|Δf|`, times its
    // width, bounds the error of interpolating the root in this bracket
    // (exact for a parabola). Once two steps running put it under
    // `tol` of the edge and the bracket passes the pole test below, more
    // bisection moves the root by less than that: stop. A bracket that
    // fails either goes on to `steps`, so what is rejected does not change.
    const tol = EXIT_TOL[steps] ?? 0;
    let linear = false;
    for (let k = 0; k < steps; k++) {
      const m = (lo + hi) / 2;
      const fm = grid.f(ax + (bx - ax) * m, ay + (by - ay) * m);
      if (!Number.isFinite(fm)) {
        this.rejected++;
        return -1;
      }
      const was = linear;
      linear = Math.abs(fm - (flo + fhi) / 2) * (hi - lo) <= tol * Math.abs(fhi - flo);
      if (fm >= 0 === posA) {
        lo = m;
        flo = fm;
      } else {
        hi = m;
        fhi = fm;
      }
      if (
        linear &&
        was &&
        (keepJumps || Math.max(Math.abs(flo), Math.abs(fhi)) <= POLE_SHRINK * scale)
      ) {
        break;
      }
    }
    const bound = Math.max(Math.abs(flo), Math.abs(fhi));
    this.lastBound = bound;
    if (bound > POLE_SHRINK * scale && !keepJumps) {
      this.rejected++;
      return -1;
    }
    const denom = flo - fhi;
    const w = denom !== 0 ? flo / denom : 0.5;
    const t = lo + (hi - lo) * Math.min(1, Math.max(0, w));
    return this.point(ax + (bx - ax) * t, ay + (by - ay) * t);
  }

  private attach(a: number, b: number): void {
    const { nbr } = this;
    if (nbr[2 * a] < 0) nbr[2 * a] = b;
    else nbr[2 * a + 1] = b;
  }

  private link(a: number, b: number): void {
    if (a < 0 || b < 0 || a === b) return;
    this.attach(a, b);
    this.attach(b, a);
  }

  /** Draw a → b, bent through point `m` when it is one (≥ 0). */
  private bent(a: number, m: number, b: number): void {
    if (m < 0 || a < 0 || b < 0) this.link(a, b);
    else {
      this.link(a, m);
      this.link(m, b);
    }
  }

  /**
   * March one cell of `lattice` (step 4): its corner values, its edges as
   * the lattice's `at` knows them, and its center.
   */
  march(
    lattice: Lattice,
    v00: number,
    v10: number,
    v01: number,
    v11: number,
    bottom: number,
    right: number,
    top: number,
    left: number,
    cx: number,
    cy: number
  ): void {
    if (
      !Number.isFinite(v00) ||
      !Number.isFinite(v10) ||
      !Number.isFinite(v01) ||
      !Number.isFinite(v11)
    ) {
      return;
    }
    const c = (v00 >= 0 ? 1 : 0) | (v10 >= 0 ? 2 : 0) | (v11 >= 0 ? 4 : 0) | (v01 >= 0 ? 8 : 0);
    if (c === 0 || c === 15) return;
    if (c === 5 || c === 10) {
      const b = lattice.at(bottom);
      const r = lattice.at(right);
      const t = lattice.at(top);
      const l = lattice.at(left);
      this.saddle(lattice, v00, v10, v01, v11, b, r, t, l, cx, cy);
      return;
    }
    // One segment from edge `e` to edge `g`. A lone negative corner cut
    // off opposite a corner where f is exactly 0 is a node two zero lines
    // cross at (`x y = 0` on a grid through the origin): the segment goes
    // through that node (`ox`, `oy`) rather than across the cell (ticket
    // 0403).
    let e: number;
    let g: number;
    let opposite = 1;
    let ox = 0;
    let oy = 0;
    switch (c) {
      case 1:
      case 14:
        [e, g] = [left, bottom];
        if (c === 14) [opposite, ox, oy] = [v11, 1, 1];
        break;
      case 2:
      case 13:
        [e, g] = [bottom, right];
        if (c === 13) [opposite, ox, oy] = [v01, -1, 1];
        break;
      case 3:
      case 12:
        [e, g] = [left, right];
        break;
      case 4:
      case 11:
        [e, g] = [right, top];
        if (c === 11) [opposite, ox, oy] = [v00, -1, -1];
        break;
      case 6:
      case 9:
        [e, g] = [bottom, top];
        break;
      default:
        // 7 and 8.
        [e, g] = [left, top];
        if (c === 7) [opposite, ox, oy] = [v10, 1, -1];
    }
    const from = lattice.at(e);
    const through = opposite === 0 ? this.point(cx + ox * lattice.hx, cy + oy * lattice.hy) : -1;
    this.bent(from, through, lattice.at(g));
  }

  /**
   * A saddle cell (ticket 0403): corners 00 and 11 share a sign, 10 and 01
   * the other, and each edge holds one crossing (`b`, `r`, `t`, `l`). The
   * branches pass near the point `P` where the chords b–t and l–r meet:
   * exactly through it when two straight zero lines cross there (`x y = 0`,
   * `x² = y²`), around it when they are the two arms of a hyperbola. The
   * sign of f at `P` says which pair of corners is joined through the
   * cell, and so which two corners the branches cut off. Each cut is drawn
   * through the root between `P` and its corner, found by bisection: at a
   * crossing that root is `P` itself, so both branches pass through the
   * true crossing rather than cutting the corners a cell away; on a
   * hyperbola it is the branch's vertex.
   */
  private saddle(
    { hx, hy, steps }: Lattice,
    v00: number,
    v10: number,
    v01: number,
    v11: number,
    b: number,
    r: number,
    t: number,
    l: number,
    cx: number,
    cy: number
  ): void {
    const { px, py } = this;
    // P: b + s (t − b) = l + u (r − l), else the center.
    let qx = cx;
    let qy = cy;
    if (b >= 0 && r >= 0 && t >= 0 && l >= 0) {
      const ex = px[t] - px[b];
      const ey = py[t] - py[b];
      const gx = px[r] - px[l];
      const gy = py[r] - py[l];
      const det = gx * ey - ex * gy;
      if (det !== 0) {
        const s = (gx * (py[l] - py[b]) - gy * (px[l] - px[b])) / det;
        if (s >= 0 && s <= 1) {
          qx = px[b] + s * ex;
          qy = py[b] + s * ey;
        }
      }
    }
    const fq = this.grid.f(qx, qy);
    const near = SADDLE_NEAR * Math.min(Math.abs(v00), Math.abs(v10), Math.abs(v01), Math.abs(v11));
    const finite = Number.isFinite(fq);
    const bend = finite && Math.abs(fq) <= near;
    const sign = finite ? fq >= 0 : (v00 + v10 + v01 + v11) / 4 >= 0;
    // Cut a corner from crossing e to crossing g through the root between
    // P and the corner, when both are kept.
    const cutAt = (e: number, g: number, ox: number, oy: number, fc: number) =>
      this.bent(
        e,
        bend && e >= 0 && g >= 0
          ? this.refine(qx, qy, fq, cx + ox * hx, cy + oy * hy, fc, steps)
          : -1,
        g
      );
    if (sign === v00 >= 0) {
      // 00 and 11 joined: cut off corners 10 and 01.
      cutAt(b, r, 1, -1, v10);
      cutAt(l, t, -1, 1, v01);
    } else {
      // 10 and 01 joined: cut off corners 00 and 11.
      cutAt(l, b, -1, -1, v00);
      cutAt(r, t, 1, 1, v11);
    }
  }
}

/** Polylines, broken before each index in `breakBefore`. */
export interface Polylines {
  xs: number[];
  ys: number[];
  breakBefore: number[];
}

/** Step 5: the segments walked into polylines, open ones from their ends, then closed loops. */
export function chain({ px, py, nbr }: Segments): Polylines {
  const n = px.length;
  const visited = new Uint8Array(n);
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  const walk = (start: number, closed: boolean) => {
    if (xs.length > 0) breakBefore.push(xs.length);
    let prev = -1;
    let cur = start;
    for (;;) {
      visited[cur] = 1;
      xs.push(px[cur]);
      ys.push(py[cur]);
      const a = nbr[2 * cur];
      const b = nbr[2 * cur + 1];
      const next =
        a >= 0 && a !== prev && !visited[a] ? a : b >= 0 && b !== prev && !visited[b] ? b : -1;
      if (next < 0) break;
      prev = cur;
      cur = next;
    }
    if (closed) {
      xs.push(px[start]);
      ys.push(py[start]);
    }
  };
  // Open polylines from their ends.
  for (let k = 0; k < n; k++) {
    const deg = (nbr[2 * k] >= 0 ? 1 : 0) + (nbr[2 * k + 1] >= 0 ? 1 : 0);
    if (!visited[k] && deg === 1) walk(k, false);
  }
  // What is left is closed loops.
  for (let k = 0; k < n; k++) {
    if (!visited[k] && nbr[2 * k] >= 0) walk(k, true);
  }
  return { xs, ys, breakBefore };
}
