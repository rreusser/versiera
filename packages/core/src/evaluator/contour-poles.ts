/**
 * Roots beside poles on an implicit curve (`contour.ts`, step 7; ticket
 * 0370): a fine cell that holds both is marched on a lattice of its own.
 */

import type { Grid } from './contour-grid.js';
import { CellQueue } from './contour-queue.js';
import { FINE_STEPS, type FineLattice, type Refinement } from './contour-refine.js';
import { POLE_SHRINK, type Lattice, type Segments } from './contour-segments.js';

/** Step 7 splits a fine cell into this many micro cells per axis. */
export const MICRO = 2;
/** Bisection steps on a micro edge: the bracket a fine edge's `FINE_STEPS` leave. */
export const MICRO_STEPS = 3;
/**
 * Step 7 takes fine cells in this many bands of distance from the middle
 * of the grid (the edge of the grid is band `MICRO_BANDS / 2`), row by
 * row within a band: the order matters only once the budget runs out,
 * and rows read memory in order (ticket 0528).
 */
export const MICRO_BANDS = 16;

/**
 * A micro lattice halves each fine edge, and bisecting a half visits
 * the points the fine edge's own bisection did (ticket 0528).
 */
const REUSE = MICRO === 2 && MICRO_STEPS === FINE_STEPS - 1;
/** Above a float32's relative rounding (2^-24), so a reused bound never rejects what the bisection would keep. */
const REJECT_MARGIN = 1 + 1e-6;

/** Nodes in a row of a micro lattice. */
const W = MICRO + 1;
/**
 * Micro edge ids: horizontal (p, q)→(p+1, q) is `q * MICRO + p`; vertical
 * (p, q)→(p, q+1) is `UP + q * W + p`.
 */
const UP = MICRO * W;
const EDGES = UP + W * MICRO;

/** The sides of a fine cell. */
const BOTTOM = 0;
const RIGHT = 1;
const TOP = 2;
const LEFT = 3;

/** A micro edge's point, not looked for yet. */
const UNKNOWN = -2;

/** The micro edges, each decoded once (ticket 0528). */
class MicroEdges {
  /** The start node, and the step to the end node. */
  readonly node = new Int32Array(EDGES);
  readonly step = new Int32Array(EDGES);
  /** The lattice coordinates of the start. */
  readonly p = new Int32Array(EDGES);
  readonly q = new Int32Array(EDGES);
  /** The side of the fine cell it lies on, -1 inside, and its place along it. */
  readonly side = new Int32Array(EDGES).fill(-1);
  readonly place = new Int32Array(EDGES);

  constructor() {
    for (let q = 0; q <= MICRO; q++) {
      for (let p = 0; p <= MICRO; p++) {
        if (p < MICRO) {
          this.add(q * MICRO + p, p, q, 1, p, q === 0 ? BOTTOM : q === MICRO ? TOP : -1);
        }
        if (q < MICRO) {
          this.add(UP + q * W + p, p, q, W, q, p === 0 ? LEFT : p === MICRO ? RIGHT : -1);
        }
      }
    }
  }

  private add(e: number, p: number, q: number, step: number, place: number, side: number): void {
    this.node[e] = q * W + p;
    this.step[e] = step;
    this.p[e] = p;
    this.q[e] = q;
    this.place[e] = place;
    this.side[e] = side;
  }
}

/**
 * Marches fine cells on a `MICRO²` lattice each. A micro edge on the
 * cell's border that holds one of the cell's kept crossings uses that
 * point, so the curve still joins the neighboring fine cell; a micro
 * crossing on a fine edge that shows no sign change is shared with the
 * neighbor across it, which is marched this way too (`reach`).
 */
export class PoleCells {
  /** Fine cells marched so far. */
  marched = 0;
  private readonly queue = new CellQueue();
  private readonly edges = new MicroEdges();
  /**
   * The crossings on fine edges' micro edges, `MICRO` per fine edge: 0
   * unknown, else point index + 2 (1 is rejected). A contour without poles
   * never needs it (ticket 0528).
   */
  private readonly shared: Int32Array;
  // The cell being marched, one at a time (`reach` only queues), so its
  // lattice is allocated once.
  private I = 0;
  private J = 0;
  /** A micro cell's size. */
  private dx = 0;
  private dy = 0;
  /** Its nodes' coordinates, `x[p]` and `y[q]`, and values. */
  private readonly x = new Float64Array(W);
  private readonly y = new Float64Array(W);
  private readonly v = new Float64Array(W * W);
  /** The point on each micro edge, `UNKNOWN` or -1 for none kept. */
  private readonly point = new Int32Array(EDGES);
  /** The fine edge on each side, and those that show no sign change, as bits. */
  private readonly fineEdge = new Int32Array(4);
  private hidden = 0;
  private readonly lattice: Lattice = {
    hx: 0,
    hy: 0,
    steps: MICRO_STEPS,
    at: edge => this.pointOn(edge),
  };

  constructor(
    private readonly grid: Grid,
    private readonly segments: Segments,
    private readonly fine: FineLattice,
    private readonly refinement: Refinement
  ) {
    this.shared = new Int32Array(2 * MICRO * fine.nodes);
  }

  /**
   * March the cells step 6 left, and what they lead to, nearest the middle
   * first, until `f` has been evaluated `budget` times. The rest are
   * marched by the table: the root's segment is dropped with the pole.
   */
  run(budget: number): void {
    const { grid, fine, queue } = this;
    for (const c of this.refinement.rootPoleCells) {
      const J = Math.floor(c / fine.NX);
      const I = c - J * fine.NX;
      fine.see(I, J);
      this.push(I, J);
    }
    while (queue.size > 0) {
      const c = queue.pop();
      const J = Math.floor(c / fine.NX);
      const I = c - J * fine.NX;
      if (grid.evals < budget) {
        this.march(I, J);
        this.marched++;
      } else {
        const v00 = fine.f(I, J);
        const v10 = fine.f(I + 1, J);
        fine.march(I, J, v00, v10, fine.f(I, J + 1), fine.f(I + 1, J + 1), false);
      }
    }
  }

  private push(I: number, J: number): void {
    const { grid, fine } = this;
    const band = Math.floor(MICRO_BANDS * grid.offCenter(fine.coarseCell(I, J)));
    const c = J * fine.NX + I;
    this.queue.push(c, band * fine.NX * fine.NY + c);
  }

  /**
   * The curve leaves through a side that showed no sign change into fine
   * cell (I, J), which drew nothing there: queue it, if it is refined and
   * its corners share a sign.
   */
  private reach(I: number, J: number): void {
    const { fine } = this;
    if (I < 0 || J < 0 || I >= fine.NX || J >= fine.NY) return;
    if (!this.refinement.hasCell(fine.coarseCell(I, J)) || fine.wasSeen(I, J)) return;
    const v00 = fine.f(I, J);
    const v10 = fine.f(I + 1, J);
    const v01 = fine.f(I, J + 1);
    const v11 = fine.f(I + 1, J + 1);
    if (![v10, v01, v11].every(w => Number.isFinite(w) && w >= 0 === v00 >= 0)) return;
    fine.see(I, J);
    this.push(I, J);
  }

  /** March fine cell (I, J) on its micro lattice. */
  private march(I: number, J: number): void {
    const { v, x, y, lattice } = this;
    this.I = I;
    this.J = J;
    this.evaluate();
    this.point.fill(UNKNOWN);
    this.hidden = 0;
    for (let side = 0; side < 4; side++) this.placeKept(side);
    lattice.hx = this.dx / 2;
    lattice.hy = this.dy / 2;
    for (let q = 0; q < MICRO; q++) {
      for (let p = 0; p < MICRO; p++) {
        const k = q * W + p;
        this.segments.march(
          lattice,
          v[k],
          v[k + 1],
          v[k + W],
          v[k + W + 1],
          q * MICRO + p,
          UP + k + 1,
          (q + 1) * MICRO + p,
          UP + k,
          x[0] + (p + 0.5) * this.dx,
          y[0] + (q + 0.5) * this.dy
        );
      }
    }
  }

  /** The micro lattice of the cell: its coordinates, its sides and `f` at its nodes. */
  private evaluate(): void {
    const { grid, fine, I, J, x, y, v, fineEdge } = this;
    const M = MICRO;
    x[0] = fine.X(I);
    y[0] = fine.Y(J);
    x[M] = fine.X(I + 1);
    y[M] = fine.Y(J + 1);
    this.dx = (x[M] - x[0]) / M;
    this.dy = (y[M] - y[0]) / M;
    for (let p = 1; p < M; p++) {
      x[p] = x[0] + p * this.dx;
      y[p] = y[0] + p * this.dy;
    }
    fineEdge[BOTTOM] = 2 * fine.slot(I, J);
    fineEdge[RIGHT] = 2 * fine.slot(I + 1, J) + 1;
    fineEdge[TOP] = 2 * fine.slot(I, J + 1);
    fineEdge[LEFT] = 2 * fine.slot(I, J) + 1;
    for (let q = 0; q <= M; q++) {
      for (let p = 0; p <= M; p++) {
        const corner = (p === 0 || p === M) && (q === 0 || q === M);
        v[q * W + p] = corner ? fine.f(I + (p ? 1 : 0), J + (q ? 1 : 0)) : grid.f(x[p], y[q]);
      }
    }
  }

  /**
   * A side with a sign change has its crossing already: place a kept one on
   * the micro edge that holds it. One without is `hidden`.
   */
  private placeKept(side: number): void {
    const { fine, segments, I, J, x, y, v } = this;
    const M = MICRO;
    const horizontal = side === BOTTOM || side === TOP;
    // The fixed coordinate: q for a horizontal side, p for a vertical one.
    const fixed = side === RIGHT || side === TOP ? M : 0;
    const a = horizontal ? v[fixed * W] : v[fixed];
    const b = horizontal ? v[fixed * W + M] : v[M * W + fixed];
    if (a >= 0 === b >= 0) {
      this.hidden |= 1 << side;
      return;
    }
    const r = horizontal
      ? fine.across(I, side === TOP ? J + 1 : J, a, b)
      : fine.up(side === RIGHT ? I + 1 : I, J, a, b);
    if (r < 0) return;
    const t = horizontal ? (segments.px[r] - x[0]) / this.dx : (segments.py[r] - y[0]) / this.dy;
    const k = Math.min(M - 1, Math.max(0, Math.floor(t)));
    const n0 = horizontal ? fixed * W + k : k * W + fixed;
    const n1 = horizontal ? n0 + 1 : n0 + W;
    if (v[n0] >= 0 === v[n1] >= 0) return;
    this.point[horizontal ? fixed * M + k : UP + k * W + fixed] = r;
  }

  /** The point on a micro edge of the cell, found on first use. */
  private pointOn(edge: number): number {
    const known = this.point[edge];
    if (known !== UNKNOWN) return known;
    // A micro edge on the cell's border is keyed by its fine edge, so a
    // neighbor marched the same way finds the same point.
    const side = this.edges.side[edge];
    const key = side >= 0 ? MICRO * this.fineEdge[side] + this.edges.place[edge] : -1;
    const found = key >= 0 ? this.shared[key] : 0;
    const r = found !== 0 ? found - 2 : this.bisect(edge, side);
    if (key >= 0) {
      this.shared[key] = r + 2;
      if (r >= 0 && this.hidden & (1 << side)) {
        const { I, J } = this;
        if (side === BOTTOM) this.reach(I, J - 1);
        else if (side === RIGHT) this.reach(I + 1, J);
        else if (side === TOP) this.reach(I, J + 1);
        else this.reach(I - 1, J);
      }
    }
    this.point[edge] = r;
    return r;
  }

  /** The point on a micro edge on `side` of the cell (-1 inside), by bisection; -1 for none kept. */
  private bisect(edge: number, side: number): number {
    const { edges, x, y, v, segments } = this;
    const node = edges.node[edge];
    const step = edges.step[edge];
    const fa = v[node];
    const fb = v[node + step];
    // A border micro edge on a fine edge that showed a sign change is
    // the half the fine bisection went down, so bisecting it again
    // visits the same points and ends in the same bracket: only the
    // pole test's scale, this half's ends, differs. Rejected there (the
    // pole beside the root, nearly always), it is rejected here without
    // evaluating (ticket 0528). `REJECT_MARGIN` covers the float32's
    // rounding, so a bound on the edge of the test is bisected again.
    if (
      REUSE &&
      side >= 0 &&
      this.fine.rejectedBound(this.fineEdge[side]) >
        REJECT_MARGIN * POLE_SHRINK * Math.max(Math.abs(fa), Math.abs(fb))
    ) {
      segments.rejected++;
      return -1;
    }
    const p = edges.p[edge];
    const q = edges.q[edge];
    const [bx, by] = step === 1 ? [x[p + 1], y[q]] : [x[p], y[q + 1]];
    return segments.refine(x[p], y[q], fa, bx, by, fb, MICRO_STEPS);
  }
}
