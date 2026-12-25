/**
 * The grid an implicit curve is contoured on (`contour.ts`, step 1): its
 * coordinates, `f` at its corners, and the corners not evaluated because a
 * condition leaves them out (step 8) or an interval bound proves there is
 * no zero near them.
 */

import type { Pool } from './contour-pool.js';

/** Interval pruning tests the window in blocks of this many cells a side first. */
export const PRUNE_BLOCK = 16;
/** Its quadtree stops at boxes of this many cells a side: a box test costs several evaluations. */
export const PRUNE_LEAF = 4;
/** It stops sooner at a level that proves less than this fraction of the boxes it tests. */
export const PRUNE_GAIN = 0.1;
/** The runs are used only when this fraction of the window is proven empty. */
export const PRUNE_MIN = 0.1;

type Range = readonly [number, number];

/** Runs `[a, b)` of columns per row, flat: row `j`'s are `runs[rows[j]] … runs[rows[j + 1]]`, in pairs. */
export interface Runs {
  rows: Int32Array;
  runs: number[];
}

/** The grid and `f` on it. Every phase reads it, and `evals` counts what they all spend. */
export class Grid {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly dx: number;
  readonly dy: number;
  /** Corners in a row. */
  readonly stride: number;
  /** `f` at corner (i, j) is `v[j * stride + i]`, NaN where it is not evaluated. */
  readonly v: Float64Array;
  /**
   * The live corners, and the cells with a live corner. Absent when
   * nothing is pruned: every pass then visits the whole grid.
   */
  corners: Runs | undefined;
  cells: Runs | undefined;
  /** The cells that meet the focus: `[i0, i1) × [j0, j1)`. */
  readonly i0: number;
  readonly i1: number;
  readonly j0: number;
  readonly j1: number;
  /** Evaluations of `f`. */
  evals = 0;

  constructor(
    /** `f` itself. A phase calls `Grid.f`, which counts. */
    readonly fn: (x: number, y: number) => number,
    readonly nx: number,
    readonly ny: number,
    xRange: Range,
    yRange: Range,
    focus: { x: Range; y: Range } | undefined,
    private readonly pool: Pool
  ) {
    [this.x0, this.x1] = xRange;
    [this.y0, this.y1] = yRange;
    this.dx = (this.x1 - this.x0) / nx;
    this.dy = (this.y1 - this.y0) / ny;
    this.stride = nx + 1;
    this.v = pool.v.subarray(0, this.stride * (ny + 1));
    const fx = focus?.x ?? xRange;
    const fy = focus?.y ?? yRange;
    this.i0 = Math.max(0, Math.floor((Math.min(fx[0], fx[1]) - this.x0) / this.dx));
    this.i1 = Math.min(nx, Math.ceil((Math.max(fx[0], fx[1]) - this.x0) / this.dx));
    this.j0 = Math.max(0, Math.floor((Math.min(fy[0], fy[1]) - this.y0) / this.dy));
    this.j1 = Math.min(ny, Math.ceil((Math.max(fy[0], fy[1]) - this.y0) / this.dy));
  }

  f(x: number, y: number): number {
    this.evals++;
    return this.fn(x, y);
  }

  X(i: number): number {
    return i === this.nx ? this.x1 : this.x0 + i * this.dx;
  }

  Y(j: number): number {
    return j === this.ny ? this.y1 : this.y0 + j * this.dy;
  }

  /** How far cell `c` (`j * nx + i`) is from the middle, as a part of the grid: what has a budget starts there. */
  offCenter(c: number): number {
    const { nx, ny } = this;
    const j = Math.floor(c / nx);
    return Math.max(Math.abs(c - j * nx - (nx - 1) / 2) / nx, Math.abs(j - (ny - 1) / 2) / ny);
  }

  /** Leave the pool's values as a fresh one's. */
  release(): void {
    if (!this.corners) {
      this.pool.dirtyV = Math.max(this.pool.dirtyV, this.v.length);
      return;
    }
    eachRun(this.corners, this.stride, (a, b) => this.v.fill(NaN, a, b));
  }
}

/** Each run of corners, as a range of `v`. */
export function eachRun(
  { rows, runs }: Runs,
  stride: number,
  visit: (a: number, b: number) => void
): void {
  for (let j = 0; j + 1 < rows.length; j++) {
    for (let r = rows[j]; r < rows[j + 1]; r += 2) {
      visit(j * stride + runs[r], j * stride + runs[r + 1]);
    }
  }
}

/** Evaluate `f` at the corners: the live ones, or all but the `buried`. */
export function evaluateCorners(grid: Grid, pool: Pool, buried?: Uint8Array): void {
  const { fn, v, nx, ny, stride, corners, x0, x1, dx } = grid;
  // Counted by the row, and `X(i)` written out: this loop is most of a
  // smooth curve's contour.
  const row = (y: number, start: number, a: number, b: number) => {
    for (let i = a; i < b; i++) v[start + i] = fn(i === nx ? x1 : x0 + i * dx, y);
    grid.evals += b - a;
  };
  if (corners) {
    // NaN outside the runs.
    if (pool.dirtyV > 0) pool.v.fill(NaN, 0, pool.dirtyV);
    pool.dirtyV = 0;
    const { rows, runs } = corners;
    for (let j = 0; j <= ny; j++) {
      for (let r = rows[j]; r < rows[j + 1]; r += 2) {
        row(grid.Y(j), j * stride, runs[r], runs[r + 1]);
      }
    }
    return;
  }
  for (let j = 0; j <= ny; j++) {
    const y = grid.Y(j);
    if (!buried) {
      row(y, j * stride, 0, stride);
      continue;
    }
    for (let i = 0; i <= nx; i++) {
      const k = j * stride + i;
      v[k] = buried[k] ? NaN : grid.f(grid.X(i), y);
    }
  }
}

/**
 * Step 8's first half: the condition on the grid's corners. A corner is
 * buried when it and its eight neighbors are left out, so every cell
 * around it is wholly left out; it is not evaluated.
 */
export function buriedCorners(grid: Grid, omit: (x: number, y: number) => boolean): Uint8Array {
  const { nx, ny, stride } = grid;
  const out = new Uint8Array(stride * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    const y = grid.Y(j);
    for (let i = 0; i <= nx; i++) out[j * stride + i] = omit(grid.X(i), y) ? 1 : 0;
  }
  const buried = new Uint8Array(out.length);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      let all = 1;
      for (let b = Math.max(0, j - 1); all && b <= Math.min(ny, j + 1); b++) {
        for (let a = Math.max(0, i - 1); a <= Math.min(nx, i + 1); a++) {
          if (!out[b * stride + a]) {
            all = 0;
            break;
          }
        }
      }
      buried[j * stride + i] = all;
    }
  }
  return buried;
}

/** What pruning may be told (`ContourOptions`). */
export interface PruneOptions {
  noZero: (xa: number, xb: number, ya: number, yb: number) => boolean;
  pruneMin?: number;
  pruneLeaf?: number;
}

/**
 * Interval pruning. `noZero` proves boxes free of zeros: the window in
 * blocks of `PRUNE_BLOCK` cells, then each block left as a quadtree down
 * to `PRUNE_LEAF` cells. A corner with no cell within one cell of it that
 * may hold a zero is not evaluated, and no later pass visits it: the grid's
 * `corners` and `cells` are those left, when enough is proven to be worth
 * it. Returns how many boxes it tested.
 */
export function pruneGrid(grid: Grid, options: PruneOptions, pool: Pool): number {
  const { nx, ny, stride } = grid;
  const { noZero } = options;
  let tests = 0;
  // A kernel that throws proves nothing: the whole grid is evaluated.
  try {
    const leaf = options.pruneLeaf ?? PRUNE_LEAF;
    // Boxes of cells [ia, ib) × [ja, jb), four numbers each: the ones a
    // level did not prove empty.
    let boxes: number[] = [];
    let kept = 0;
    for (let ja = 0; ja < ny; ja += PRUNE_BLOCK) {
      const jb = Math.min(ny, ja + PRUNE_BLOCK);
      for (let ia = 0; ia < nx; ia += PRUNE_BLOCK) {
        const ib = Math.min(nx, ia + PRUNE_BLOCK);
        tests++;
        if (noZero(grid.X(ia), grid.X(ib), grid.Y(ja), grid.Y(jb))) continue;
        kept += (ib - ia) * (jb - ja);
        boxes.push(ia, ib, ja, jb);
      }
    }
    // Level by level, each box left split in four, until a level proves
    // little of what it tests: the curve is as dense as the boxes there.
    let proving = true;
    for (let size = PRUNE_BLOCK; proving && size > leaf && boxes.length > 0; size >>= 1) {
      const next: number[] = [];
      let tested = 0;
      let proven = 0;
      for (let n = 0; n < boxes.length; n += 4) {
        const ia = boxes[n];
        const ib = boxes[n + 1];
        const ja = boxes[n + 2];
        const jb = boxes[n + 3];
        const im = ib - ia > 1 ? ia + ((ib - ia) >> 1) : ib;
        const jm = jb - ja > 1 ? ja + ((jb - ja) >> 1) : jb;
        for (let q = 0; q < 4; q++) {
          const a0 = q & 1 ? im : ia;
          const a1 = q & 1 ? ib : im;
          const b0 = q & 2 ? jm : ja;
          const b1 = q & 2 ? jb : jm;
          if (a0 >= a1 || b0 >= b1) continue;
          tested++;
          if (noZero(grid.X(a0), grid.X(a1), grid.Y(b0), grid.Y(b1))) {
            proven++;
            kept -= (a1 - a0) * (b1 - b0);
          } else next.push(a0, a1, b0, b1);
        }
      }
      tests += tested;
      boxes = next;
      // (The blocks' own share is not judged: a loose bound on a large
      // box says little about a small one.)
      if (proven < PRUNE_GAIN * tested) proving = false;
    }
    // Worth the runs only if a fair part of the window is proven empty.
    if (kept <= (1 - (options.pruneMin ?? PRUNE_MIN)) * nx * ny) {
      const corners = cornersNear(boxes, nx, ny, pool.live.subarray(0, stride * (ny + 1)));
      grid.corners = corners;
      grid.cells = cellRunsOf(corners, nx, ny);
    }
  } catch {
    grid.corners = undefined;
    grid.cells = undefined;
  }
  return tests;
}

/** The corners of every cell within one cell of a box, as runs. `live` is scratch. */
function cornersNear(boxes: readonly number[], nx: number, ny: number, live: Uint8Array): Runs {
  const stride = nx + 1;
  live.fill(0);
  // The first and last live corner of each row.
  const rowLo = new Int32Array(ny + 1).fill(stride);
  const rowHi = new Int32Array(ny + 1).fill(-1);
  for (let n = 0; n < boxes.length; n += 4) {
    const a0 = Math.max(0, boxes[n] - 1);
    const a1 = Math.min(nx, boxes[n + 1] + 1);
    const b1 = Math.min(ny, boxes[n + 3] + 1);
    for (let c = Math.max(0, boxes[n + 2] - 1); c <= b1; c++) {
      live.fill(1, c * stride + a0, c * stride + a1 + 1);
      if (a0 < rowLo[c]) rowLo[c] = a0;
      if (a1 > rowHi[c]) rowHi[c] = a1;
    }
  }
  return runsOf(live, rowLo, rowHi, stride, ny + 1);
}

/**
 * The runs of set entries in each row of `mask` (`stride` wide). Row `j`
 * has none outside columns `lo[j] … hi[j]` (and none at all when
 * `hi[j] < lo[j]`), so only those are read.
 */
function runsOf(
  mask: Uint8Array,
  lo: Int32Array,
  hi: Int32Array,
  stride: number,
  count: number
): Runs {
  const rows = new Int32Array(count + 1);
  const runs: number[] = [];
  for (let j = 0; j < count; j++) {
    rows[j] = runs.length;
    const start = j * stride;
    const end = hi[j];
    let i = lo[j];
    while (i <= end) {
      if (!mask[start + i]) {
        i++;
        continue;
      }
      const a = i;
      while (i <= end && mask[start + i]) i++;
      runs.push(a, i);
    }
  }
  rows[count] = runs.length;
  return { rows, runs };
}

/** The cells with a corner in `corners`: cell `i` of row `j` has corners `i`, `i + 1` of rows `j`, `j + 1`. */
function cellRunsOf(corners: Runs, nx: number, ny: number): Runs {
  const rows = new Int32Array(ny + 1);
  const runs: number[] = [];
  const { rows: cr, runs: c } = corners;
  for (let j = 0; j < ny; j++) {
    rows[j] = runs.length;
    // Merge the two corner rows' runs, each widened one cell to the left.
    let p = cr[j];
    let q = cr[j + 1];
    const pEnd = cr[j + 1];
    const qEnd = cr[j + 2];
    let open = false;
    while (p < pEnd || q < qEnd) {
      const fromP = q >= qEnd || (p < pEnd && c[p] <= c[q]);
      const a = Math.max(0, (fromP ? c[p] : c[q]) - 1);
      const b = Math.min(nx, fromP ? c[p + 1] : c[q + 1]);
      if (fromP) p += 2;
      else q += 2;
      if (open && a <= runs[runs.length - 1]) {
        if (b > runs[runs.length - 1]) runs[runs.length - 1] = b;
      } else if (b > a) {
        runs.push(a, b);
        open = true;
      }
    }
  }
  rows[ny] = runs.length;
  return { rows, runs };
}
