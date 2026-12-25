/**
 * Refinement of an implicit curve (`contour.ts`, step 6): which cells of
 * the grid may hide a pair of crossings (`Curvature`), the finer lattice
 * those are marched on (`FineLattice`), and the search that spreads from
 * them (`Refinement`).
 */

import { eachRun, type Grid } from './contour-grid.js';
import type { Pool } from './contour-pool.js';
import { CellQueue } from './contour-queue.js';
import type { Lattice, Segments } from './contour-segments.js';

/** A refined cell is split into this many fine cells per axis (a power of two). */
export const SUBDIVIDE = 4;
/** Bisection steps on a fine edge: 2^-8 of a fine cell, before interpolation. */
export const FINE_STEPS = 4;
/** Slack on the curvature test: refine when `HIDE_SAFETY ×` curvature could reach a zero. */
export const HIDE_SAFETY = 2;
/**
 * Slack on the curvature test for a refined cell's neighbor (ticket
 * 0390): an edge it shares with another unrefined cell is sampled on the
 * fine lattice when `FRONTIER_SAFETY ×` curvature could reach a zero.
 */
export const FRONTIER_SAFETY = 4;
/** A fine lattice of more nodes than this (18 bytes each) is allocated per call, not kept. */
export const FINE_POOL_NODES = 1_500_000;
/** Past this many writes to the fine lattice it is cleared whole, not write by write. */
const FINE_TRACK = 1 << 16;

const finite4 = (a: number, b: number, c: number, d: number): boolean =>
  Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d);

/** 1 when the curve crosses between two corners of these values, else 0. */
const crosses = (a: number, b: number): number => (a >= 0 !== b >= 0 ? 1 : 0);

/** The grid's second differences, and what they say an edge may hide. */
export class Curvature {
  private readonly bendX: Float64Array;
  private readonly bendY: Float64Array;

  constructor(
    private readonly grid: Grid,
    private readonly pool: Pool
  ) {
    const { v, nx, ny, stride, corners } = grid;
    if (pool.dirtyBend > 0) {
      pool.bendX.fill(0, 0, pool.dirtyBend);
      pool.bendY.fill(0, 0, pool.dirtyBend);
      pool.dirtyBend = 0;
    }
    // Along x and y at each corner; 0 where undefined.
    const bendX = (this.bendX = pool.bendX.subarray(0, v.length));
    const bendY = (this.bendY = pool.bendY.subarray(0, v.length));
    for (let j = 0; j <= ny; j++) {
      // One run, the whole row, when nothing is pruned.
      const r1 = corners ? corners.rows[j + 1] : 2;
      for (let r = corners ? corners.rows[j] : 0; r < r1; r += 2) {
        const b = corners ? corners.runs[r + 1] : stride;
        for (let i = corners ? corners.runs[r] : 0; i < b; i++) {
          const k = j * stride + i;
          if (i > 0 && i < nx) {
            const d = v[k - 1] - 2 * v[k] + v[k + 1];
            if (Number.isFinite(d)) bendX[k] = d;
          }
          if (j > 0 && j < ny) {
            const d = v[k - stride] - 2 * v[k] + v[k + stride];
            if (Number.isFinite(d)) bendY[k] = d;
          }
        }
      }
    }
  }

  /** May the edge (i, j)→(i+1, j) hide two crossings? */
  acrossHides(i: number, j: number, safety: number): boolean {
    const { v, stride, ny } = this.grid;
    const k = j * stride + i;
    return edgeMayHide(v[k], v[k + 1], this.bendX, k, 1, stride, j > 0, j < ny, safety);
  }

  /** May the edge (i, j)→(i, j+1) hide two crossings? */
  upHides(i: number, j: number, safety: number): boolean {
    const { v, stride, nx } = this.grid;
    const k = j * stride + i;
    return edgeMayHide(v[k], v[k + stride], this.bendY, k, stride, 1, i > 0, i < nx, safety);
  }

  /** May an edge of cell (i, j) hide two crossings? */
  cellHides(i: number, j: number): boolean {
    const { v, stride } = this.grid;
    const k = j * stride + i;
    if (!finite4(v[k], v[k + 1], v[k + stride], v[k + stride + 1])) return false;
    return (
      this.acrossHides(i, j, HIDE_SAFETY) ||
      this.acrossHides(i, j + 1, HIDE_SAFETY) ||
      this.upHides(i, j, HIDE_SAFETY) ||
      this.upHides(i + 1, j, HIDE_SAFETY)
    );
  }

  /** Leave the pool's second differences as a fresh one's. */
  release(): void {
    const { grid, pool, bendX, bendY } = this;
    if (!grid.corners) {
      pool.dirtyBend = bendX.length;
      return;
    }
    eachRun(grid.corners, grid.stride, (a, b) => {
      bendX.fill(0, a, b);
      bendY.fill(0, a, b);
    });
  }
}

/**
 * Can f cross zero twice along the edge from node `k` to node `k + step`
 * (values `a`, `b` of one sign)? Only if it bends back toward zero by
 * enough: a parabola of second difference k dips from a to 0 and back
 * to b only if k ≥ 2 (√|a| + √|b|)², with k > 0 for a > 0 and k < 0 for
 * a < 0. k is the extreme of `D` at the edge's ends and at the ends of
 * the two parallel edges beside it (`side` apart): on a grid near its
 * sampling limit one row alone often misses the bend.
 */
function edgeMayHide(
  a: number,
  b: number,
  D: Float64Array,
  k: number,
  step: number,
  side: number,
  hasBefore: boolean,
  hasAfter: boolean,
  safety: number
): boolean {
  if (a >= 0 !== b >= 0) return false;
  const sign = a >= 0 ? 1 : -1;
  // The bend toward zero: the largest of `sign × D` over the stencil.
  let bend = Math.max(sign * D[k], sign * D[k + step]);
  if (hasBefore) bend = Math.max(bend, sign * D[k - side], sign * D[k - side + step]);
  if (hasAfter) bend = Math.max(bend, sign * D[k + side], sign * D[k + side + step]);
  if (bend <= 0) return false;
  const reach = Math.sqrt(Math.abs(a)) + Math.sqrt(Math.abs(b));
  return safety * bend >= 2 * reach * reach;
}

const SHIFT = /* @__PURE__ */ (() => 31 - Math.clz32(SUBDIVIDE))();
const MASK = SUBDIVIDE - 1;

/**
 * The fine lattice: `SUBDIVIDE` nodes to a cell, over the cells that meet
 * the focus, one flat array per quantity: a lookup is arithmetic (ticket
 * 0432; it was blocks allocated per coarse node, ticket 0355, and the
 * lookup cost more than the cell). Step 6 refines only cells in focus, so
 * every fine node any step reads is in it. A node's slot also holds the
 * crossings of the fine edges leaving it to the right (`2 × slot`) and up
 * (`2 × slot + 1`).
 */
export class FineLattice {
  /** Fine cells along each axis of the whole grid. */
  readonly NX: number;
  readonly NY: number;
  readonly nodes: number;
  private readonly dx: number;
  private readonly dy: number;
  private readonly I0: number;
  private readonly J0: number;
  private readonly width: number;
  private value = new Float64Array(0);
  private set = new Uint8Array(0);
  /**
   * The crossing on each edge: 0 unknown, point index + 2 when kept,
   * negative when rejected. A rejected one holds, read as `bound` (the
   * same memory as a float32), minus the larger `|f|` of its final
   * bisection bracket (`-Infinity` when bisection met a non-finite value,
   * `-0` when that is too large or small for a float32): step 7 reuses
   * it (ticket 0528). A float32's sign bit is an int32's, so it reads as
   * negative either way, and it costs no memory.
   */
  private crossing = new Int32Array(0);
  private bound = new Float32Array(0);
  /** Step 7 has queued the fine cell whose lower-left node is this slot. */
  private seen = new Uint8Array(0);
  /** The arrays are the pool's, and the slots written in them (while few). */
  private pooled = false;
  private tracked = true;
  private readonly setSlots: number[] = [];
  private readonly crossSlots: number[] = [];
  private readonly seenSlots: number[] = [];
  private readonly lattice: Lattice;

  constructor(
    private readonly grid: Grid,
    private readonly segments: Segments,
    private readonly pool: Pool
  ) {
    this.NX = grid.nx * SUBDIVIDE;
    this.NY = grid.ny * SUBDIVIDE;
    this.dx = grid.dx / SUBDIVIDE;
    this.dy = grid.dy / SUBDIVIDE;
    this.I0 = grid.i0 * SUBDIVIDE;
    this.J0 = grid.j0 * SUBDIVIDE;
    this.width = Math.max(0, grid.i1 - grid.i0) * SUBDIVIDE + 1;
    this.nodes = this.width * (Math.max(0, grid.j1 - grid.j0) * SUBDIVIDE + 1);
    this.lattice = {
      hx: this.dx / 2,
      hy: this.dy / 2,
      steps: FINE_STEPS,
      // The crossings are found before the cell is marched.
      at: index => index,
    };
  }

  /** Before the first cell is refined: a smooth contour needs no fine lattice. */
  allocate(): void {
    const { nodes, pool } = this;
    if (nodes > FINE_POOL_NODES) {
      this.value = new Float64Array(nodes);
      this.set = new Uint8Array(nodes);
      this.crossing = new Int32Array(2 * nodes);
      this.seen = new Uint8Array(nodes);
    } else {
      if (pool.fineSet.length < nodes) {
        pool.fineValue = new Float64Array(nodes);
        pool.fineSet = new Uint8Array(nodes);
        pool.fineCross = new Int32Array(2 * nodes);
        pool.fineSeen = new Uint8Array(nodes);
      }
      this.pooled = true;
      this.value = pool.fineValue;
      this.set = pool.fineSet;
      this.crossing = pool.fineCross;
      this.seen = pool.fineSeen;
    }
    this.bound = new Float32Array(this.crossing.buffer);
  }

  /** Leave the pool's fine lattice as a fresh one's. */
  release(): void {
    if (!this.pooled) return;
    const { set, crossing, seen, nodes } = this;
    if (this.tracked) {
      for (const k of this.setSlots) set[k] = 0;
      for (const k of this.crossSlots) crossing[k] = 0;
      for (const k of this.seenSlots) seen[k] = 0;
    } else {
      set.fill(0, 0, nodes);
      crossing.fill(0, 0, 2 * nodes);
      seen.fill(0, 0, nodes);
    }
  }

  X(I: number): number {
    return I === this.NX ? this.grid.x1 : this.grid.x0 + I * this.dx;
  }

  Y(J: number): number {
    return J === this.NY ? this.grid.y1 : this.grid.y0 + J * this.dy;
  }

  /** The slot of node (I, J), inside the focus's node rectangle. */
  slot(I: number, J: number): number {
    return (J - this.J0) * this.width + (I - this.I0);
  }

  /** The grid cell (`j * nx + i`) that fine cell (I, J) is in. */
  coarseCell(I: number, J: number): number {
    return (J >> SHIFT) * this.grid.nx + (I >> SHIFT);
  }

  /** f at node (I, J), evaluated on first use. */
  f(I: number, J: number): number {
    const { grid } = this;
    if ((I & MASK) === 0 && (J & MASK) === 0) {
      return grid.v[(J >> SHIFT) * grid.stride + (I >> SHIFT)];
    }
    const k = this.slot(I, J);
    if (this.set[k] === 1) return this.value[k];
    this.set[k] = 1;
    if (this.tracked && this.setSlots.push(k) > FINE_TRACK) this.tracked = false;
    return (this.value[k] = grid.f(this.X(I), this.Y(J)));
  }

  /**
   * The crossing on edge (I, J)→(I+1, J), whose ends hold `fa` and `fb`. A
   * fine edge is a pixel or so long, so `FINE_STEPS` bisections place the
   * root well inside one, and still leave a bracket small enough for the
   * pole test.
   */
  across(I: number, J: number, fa: number, fb: number): number {
    const k = 2 * this.slot(I, J);
    const known = this.crossing[k];
    if (known !== 0) return known > 0 ? known - 2 : -1;
    const y = this.Y(J);
    return this.keep(k, this.segments.refine(this.X(I), y, fa, this.X(I + 1), y, fb, FINE_STEPS));
  }

  /** The crossing on edge (I, J)→(I, J+1). */
  up(I: number, J: number, fa: number, fb: number): number {
    const k = 2 * this.slot(I, J) + 1;
    const known = this.crossing[k];
    if (known !== 0) return known > 0 ? known - 2 : -1;
    const x = this.X(I);
    return this.keep(k, this.segments.refine(x, this.Y(J), fa, x, this.Y(J + 1), fb, FINE_STEPS));
  }

  /** Note edge `k`'s crossing, or the bound it was rejected with. */
  private keep(k: number, index: number): number {
    if (index >= 0) this.crossing[k] = index + 2;
    else {
      const b = this.segments.lastBound;
      this.bound[k] = b === Infinity ? -Infinity : b > 1e-30 && b < 1e38 ? -b : -0;
    }
    if (this.tracked && this.crossSlots.push(k) > FINE_TRACK) this.tracked = false;
    return index;
  }

  /** The larger `|f|` of the bracket edge `k`'s crossing was rejected with; 0 when it was not. */
  rejectedBound(k: number): number {
    return this.crossing[k] < 0 ? -this.bound[k] : 0;
  }

  /** Whether step 7 has queued fine cell (I, J), and that it now has. */
  wasSeen(I: number, J: number): boolean {
    return this.seen[this.slot(I, J)] === 1;
  }

  see(I: number, J: number): void {
    const k = this.slot(I, J);
    this.seen[k] = 1;
    if (this.tracked) this.seenSlots.push(k);
  }

  /**
   * March fine cell (I, J), whose corners hold these values. With
   * `leavePoles`, one whose edges hold both a kept crossing and a rejected
   * one is left undrawn, and the answer is true: a root and a pole share
   * it (ticket 0370), and the table would pair them and drop the root's
   * segment with the pole's end.
   */
  march(
    I: number,
    J: number,
    v00: number,
    v10: number,
    v01: number,
    v11: number,
    leavePoles: boolean
  ): boolean {
    if (!finite4(v00, v10, v01, v11)) return false;
    const p00 = v00 >= 0;
    const p10 = v10 >= 0;
    const p01 = v01 >= 0;
    const p11 = v11 >= 0;
    if (p00 === p10 && p00 === p01 && p00 === p11) return false;
    // The crossings on the cell's edges, -2 where an edge has no sign change.
    const bottom = p00 !== p10 ? this.across(I, J, v00, v10) : -2;
    const right = p10 !== p11 ? this.up(I + 1, J, v10, v11) : -2;
    const top = p01 !== p11 ? this.across(I, J + 1, v01, v11) : -2;
    const left = p00 !== p01 ? this.up(I, J, v00, v01) : -2;
    if (
      leavePoles &&
      (bottom >= 0 || right >= 0 || top >= 0 || left >= 0) &&
      (bottom === -1 || right === -1 || top === -1 || left === -1)
    ) {
      return true;
    }
    const cx = this.grid.x0 + (I + 0.5) * this.dx;
    const cy = this.grid.y0 + (J + 0.5) * this.dy;
    this.segments.march(this.lattice, v00, v10, v01, v11, bottom, right, top, left, cx, cy);
    return false;
  }

  /** Crossings among the `SUBDIVIDE` fine edges of the coarse edge from (I, J), or -1 when an end is not finite. */
  crossingsAlong(I: number, J: number, di: number, dj: number): number {
    let count = 0;
    let a = this.f(I, J);
    for (let k = 1; k <= SUBDIVIDE; k++) {
      const b = this.f(I + k * di, J + k * dj);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return -1;
      if (a >= 0 !== b >= 0) count++;
      a = b;
    }
    return count;
  }

  /** The crossing of the coarse edge from (I, J), when exactly one fine edge of it shows one; else -2. */
  onlyCrossing(I: number, J: number, di: number, dj: number): number {
    if (this.crossingsAlong(I, J, di, dj) !== 1) return -2;
    let a = this.f(I, J);
    for (let k = 0; ; k++) {
      const b = this.f(I + (k + 1) * di, J + (k + 1) * dj);
      if (a >= 0 !== b >= 0) return di ? this.across(I + k, J, a, b) : this.up(I, J + k, a, b);
      a = b;
    }
  }
}

/** The cells refined, and the search for more. */
export class Refinement {
  /** Cells refined so far. */
  cells = 0;
  /**
   * It ran out of budget, or refined a cell on the edge of a focus smaller
   * than the grid: a dense region may go on unrefined past it.
   */
  clipped = false;
  /** It ran out of budget: cells far from the middle may be unrefined. */
  exhausted = false;
  /** Fine cells holding a root and a pole, for step 7, as `J × NX + I`. */
  readonly rootPoleCells: number[] = [];
  private readonly refined: Uint8Array;
  /**
   * Cells to refine without a check: those that pass `cellHides`, and the
   * neighbors of a cell that revealed hidden crossings, so that refinement
   * spreads through a region where the grid is too coarse for `cellHides`
   * to see anything.
   */
  private readonly force: Uint8Array;
  /** Cells to look at, nearest the middle of the grid first. */
  private readonly queue = new CellQueue();
  /** A refined cell's fine nodes, row by row. */
  private readonly values = new Float64Array((SUBDIVIDE + 1) * (SUBDIVIDE + 1));

  constructor(
    private readonly grid: Grid,
    private readonly segments: Segments,
    private readonly curvature: Curvature,
    private readonly fine: FineLattice,
    pool: Pool
  ) {
    const cells = grid.nx * grid.ny;
    this.refined = pool.refined.subarray(0, cells).fill(0);
    this.force = pool.force.subarray(0, cells).fill(0);
  }

  /** Queue the cells in focus whose curvature may hide a crossing. Returns how many. */
  seed(): number {
    const { nx, i0, i1, j0, j1, cells } = this.grid;
    for (let j = j0; j < j1; j++) {
      const r1 = cells ? cells.rows[j + 1] : 2;
      for (let r = cells ? cells.rows[j] : 0; r < r1; r += 2) {
        const b = cells ? Math.min(i1, cells.runs[r + 1]) : i1;
        for (let i = cells ? Math.max(i0, cells.runs[r]) : i0; i < b; i++) {
          if (this.curvature.cellHides(i, j)) {
            this.force[j * nx + i] = 1;
            this.push(j * nx + i);
          }
        }
      }
    }
    return this.queue.size;
  }

  /** Dense (ticket 0432): refine every cell in focus, row by row, with no search. */
  all(): void {
    const { nx, ny, i0, i1, j0, j1 } = this.grid;
    this.queue.clear();
    this.fine.allocate();
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) this.refine(i, j);
    }
    this.clipped = i0 > 0 || i1 < nx || j0 > 0 || j1 < ny;
  }

  /** Refine what is queued, and what that leads to, until `f` has been evaluated `budget` times. */
  spread(budget: number): void {
    const { grid, queue, refined, force } = this;
    const { nx, i0, i1, j0, j1 } = grid;
    if (queue.size > 0) this.fine.allocate();
    while (queue.size > 0) {
      if (grid.evals >= budget) {
        this.clipped = true;
        this.exhausted = true;
        break;
      }
      const c = queue.pop();
      if (refined[c]) continue;
      const j = Math.floor(c / nx);
      const i = c - j * nx;
      if (!force[c] && !this.inconsistent(i, j)) continue;
      const before = this.segments.px.length;
      this.refine(i, j);
      if (this.onFocusEdge(i, j)) this.clipped = true;
      const revealed = this.revealed(i, j, before);
      for (const [a, b] of [
        [i - 1, j],
        [i + 1, j],
        [i, j - 1],
        [i, j + 1],
      ]) {
        if (a < i0 || a >= i1 || b < j0 || b >= j1 || refined[b * nx + a]) continue;
        if (revealed) force[b * nx + a] = 1;
        this.push(b * nx + a);
      }
    }
  }

  has(i: number, j: number): boolean {
    const { nx, ny } = this.grid;
    return i >= 0 && i < nx && j >= 0 && j < ny && this.refined[j * nx + i] === 1;
  }

  /** Whether cell `c` (`j * nx + i`) is refined. */
  hasCell(c: number): boolean {
    return this.refined[c] === 1;
  }

  /** Is the edge (i, j)→(i+1, j) sampled on the fine lattice: is a cell beside it refined? */
  acrossSampled(i: number, j: number): boolean {
    return this.has(i, j - 1) || this.has(i, j);
  }

  /** Is the edge (i, j)→(i, j+1)? */
  upSampled(i: number, j: number): boolean {
    return this.has(i - 1, j) || this.has(i, j);
  }

  private push(c: number): void {
    this.queue.push(c, this.grid.offCenter(c));
  }

  /** March cell (i, j) as `SUBDIVIDE²` fine cells. */
  private refine(i: number, j: number): void {
    const { fine, values, rootPoleCells } = this;
    this.refined[j * this.grid.nx + i] = 1;
    this.cells++;
    const S = SUBDIVIDE;
    const W = S + 1;
    const I0 = i * S;
    const J0 = j * S;
    for (let b = 0; b <= S; b++) {
      for (let a = 0; a <= S; a++) values[b * W + a] = fine.f(I0 + a, J0 + b);
    }
    for (let b = 0; b < S; b++) {
      for (let a = 0; a < S; a++) {
        const k = b * W + a;
        const left = fine.march(
          I0 + a,
          J0 + b,
          values[k],
          values[k + 1],
          values[k + W],
          values[k + W + 1],
          true
        );
        if (left) rootPoleCells.push((J0 + b) * fine.NX + I0 + a);
      }
    }
  }

  /**
   * Does an unrefined cell beside a refined one disagree with the fine
   * samples on its border?
   */
  private inconsistent(i: number, j: number): boolean {
    const { fine, curvature } = this;
    const { v, stride } = this.grid;
    const k = j * stride + i;
    const v00 = v[k];
    const v10 = v[k + 1];
    const v01 = v[k + stride];
    const v11 = v[k + stride + 1];
    if (!finite4(v00, v10, v01, v11)) return false;
    // An edge shared with a refined cell is sampled already. One shared
    // with another unrefined cell is sampled only if it may hide a pair:
    // two branches 2–3 px apart can cross it between corners of one sign,
    // with a bend `cellHides` (slack `HIDE_SAFETY`) is too strict to see,
    // and no refined cell beside it would look (ticket 0390).
    const S = SUBDIVIDE;
    const FS = FRONTIER_SAFETY;
    return (
      ((this.acrossSampled(i, j) || curvature.acrossHides(i, j, FS)) &&
        fine.crossingsAlong(i * S, j * S, 1, 0) !== crosses(v00, v10)) ||
      ((this.acrossSampled(i, j + 1) || curvature.acrossHides(i, j + 1, FS)) &&
        fine.crossingsAlong(i * S, (j + 1) * S, 1, 0) !== crosses(v01, v11)) ||
      ((this.upSampled(i, j) || curvature.upHides(i, j, FS)) &&
        fine.crossingsAlong(i * S, j * S, 0, 1) !== crosses(v00, v01)) ||
      ((this.upSampled(i + 1, j) || curvature.upHides(i + 1, j, FS)) &&
        fine.crossingsAlong((i + 1) * S, j * S, 0, 1) !== crosses(v10, v11))
    );
  }

  /**
   * Did refining cell (i, j) find crossings its corners did not show? Its
   * fine edges disagree with them, or its corners share a sign and a fine
   * cell inside has a crossing anyway (a loop). `before` is how many points
   * there were before it was refined.
   */
  private revealed(i: number, j: number, before: number): boolean {
    const { fine } = this;
    const { v, stride } = this.grid;
    const k = j * stride + i;
    const v00 = v[k];
    const v10 = v[k + 1];
    const v01 = v[k + stride];
    const v11 = v[k + stride + 1];
    const one = v00 >= 0;
    if (
      this.segments.px.length > before &&
      v10 >= 0 === one &&
      v01 >= 0 === one &&
      v11 >= 0 === one
    ) {
      return true;
    }
    const S = SUBDIVIDE;
    return (
      fine.crossingsAlong(i * S, j * S, 1, 0) > crosses(v00, v10) ||
      fine.crossingsAlong(i * S, (j + 1) * S, 1, 0) > crosses(v01, v11) ||
      fine.crossingsAlong(i * S, j * S, 0, 1) > crosses(v00, v01) ||
      fine.crossingsAlong((i + 1) * S, j * S, 0, 1) > crosses(v10, v11)
    );
  }

  /** Is cell (i, j) on a side of the focus that the grid goes on past? */
  private onFocusEdge(i: number, j: number): boolean {
    const { nx, ny, i0, i1, j0, j1 } = this.grid;
    return (
      (i === i0 && i0 > 0) ||
      (i === i1 - 1 && i1 < nx) ||
      (j === j0 && j0 > 0) ||
      (j === j1 - 1 && j1 < ny)
    );
  }
}
