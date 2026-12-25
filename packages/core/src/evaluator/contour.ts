/**
 * Implicit-curve contouring (ticket 0073): the zero set of `f(x, y)` over
 * a rectangle, as polylines. Pure and GPU-free.
 *
 * Steps, each in the module that names it (`contour-grid.ts`,
 * `contour-segments.ts`, `contour-refine.ts`, `contour-poles.ts`):
 *   1. **Grid.** `f` at the `(nx + 1) × (ny + 1)` corners of a uniform
 *      grid. A corner is *positive* when `f ≥ 0`.
 *   2. **Edge crossings.** A grid edge whose two corners are finite and of
 *      opposite sign is bisected `REFINE_STEPS` times, keeping the sign
 *      change, then the root is placed by linear interpolation inside the
 *      final bracket. Error: about `2^-REFINE_STEPS` of an edge for a
 *      root that is not flat, far less for a smooth one.
 *   3. **Pole rejection.** A sign change is not always a zero: `tan(x) − y`
 *      changes sign across each pole of `tan`, and `1/x` across 0. While
 *      bisecting toward a root `|f|` shrinks; toward a pole it grows, and
 *      across a jump it does not shrink. So a crossing is kept only when
 *      the final bracket's larger `|f|` is at most `POLE_SHRINK` times
 *      the edge's larger corner `|f|`. A non-finite value met while
 *      bisecting rejects the crossing too (a hole in the domain).
 *   4. **Marching squares.** Each cell whose four corners are finite
 *      joins the crossings on its edges with one or two segments, by the
 *      usual 16-case table. The two saddle cases are resolved by the sign
 *      of `f` at the point where the chords joining opposite edges'
 *      crossings meet (one more evaluation; ticket 0403). Where `|f|` there
 *      is small beside the corners, two zero lines cross near it, and each
 *      corner cut is bent through the root between that point and its
 *      corner (bisection), so both lines pass through the crossing instead
 *      of up to half a cell from it. A lone negative corner opposite a
 *      corner where `f` is exactly 0 is cut through that node for the same
 *      reason (lines crossing on a node). A segment with a
 *      rejected end is dropped, which is what leaves no line at a pole. A
 *      cell with a non-finite corner draws nothing: the curve stops within
 *      one cell of a domain edge.
 *   5. **Chaining.** Segments meet at shared edge crossings; they are
 *      walked into polylines (open ones from their ends first, then
 *      closed loops, which repeat their first point), so the line
 *      renderer draws joins rather than separate dashes.
 *   6. **Refinement** (ticket 0331), run between steps 1 and 4. Two
 *      branches closer than a cell can pass between its corners with no
 *      sign change, and drawing them only where a corner happens to fall
 *      between them leaves dashes. For f to cross zero twice along an
 *      edge whose ends share a sign, it must bend back toward zero: a
 *      parabola of second difference k dips from a to 0 and back to b
 *      only if k ≥ 2 (√|a| + √|b|)², with k of the right sign. The grid's
 *      own second differences estimate k at no extra evaluation, so a
 *      smooth contour (a circle, a line) refines nothing. A cell that
 *      passes the test is split into `SUBDIVIDE²` fine cells and marched
 *      on its own. Where the grid samples f near its sampling limit the
 *      test sees little, so a refined cell that finds crossings its
 *      corners did not show refines its neighbors too, and a neighbor
 *      whose shared edge disagrees with its corners is refined as well;
 *      refinement spreads through a dense region from wherever it was
 *      first found. Such a neighbor also samples an edge it shares with
 *      another unrefined cell when a looser curvature test
 *      (`FRONTIER_SAFETY`) says it may hide a pair (ticket 0390). Cells
 *      are taken nearest the middle first, only inside `focus` (the evaluator passes the view), until `REFINE_BUDGET` is
 *      spent. Fine crossings are keyed on a global fine lattice, so
 *      refined neighbors share them, and an unrefined neighbor takes its
 *      crossing from the fine sub-edge that has it: polylines join across
 *      the border.
 *      **Dense** (ticket 0432): when the curvature test alone seeds at
 *      least `DENSE_SEEDS` of the cells in `focus`, the search would go
 *      on to refine most of them, and its bookkeeping costs more per cell
 *      than the cell. Every cell in `focus` is refined instead, row by
 *      row, with no budget, and the window outside `focus` is not drawn
 *      (`dense`, `refineClipped`): the caller contours again when the
 *      view leaves it. Zoomed out on `sin(x y)`, where branches 1–3 px
 *      apart fill the view, this is about half the evaluations and a
 *      quarter of the time.
 *   7. **Roots beside poles** (ticket 0370), run after step 6. A fine cell
 *      whose edges hold a kept crossing and a rejected one has a root and
 *      a pole within about a pixel: the table would pair them and drop the
 *      root's segment with the pole's end. The curve leaves such a cell
 *      through an edge that hides two sign changes, the zero and the pole,
 *      so the cell is marched again on a `MICRO²` lattice of its own,
 *      whose crossings are pole-tested like any other. Where the curve
 *      leaves through a fine edge that showed no sign change, the
 *      neighbor across it drew nothing, so it is marched that way too.
 *      Cells are taken nearest the middle first (in `MICRO_BANDS` bands,
 *      row by row within one) until `MICRO_BUDGET` is spent; the rest are
 *      marched by the table as before. A micro edge on a fine edge whose
 *      crossing step 6 rejected is the half that edge's bisection went
 *      down: where that bisection's final bracket fails the pole test on
 *      this half too, it is rejected without bisecting again (ticket
 *      0528).
 *
 *   8. **Left out by a condition** (`omit`, D36 §3, ticket 0489). The
 *      condition is evaluated on the grid's corners first; a corner whose
 *      four cells all have every corner left out is not evaluated (`NaN`),
 *      so those cells draw nothing and cost nothing. The value grid is
 *      otherwise as without `omit`. After chaining, each polyline is
 *      split where the condition switches: a segment with one end left
 *      out is bisected `OMIT_STEPS` times along its chord, and the branch
 *      ends at the last point that is drawn. So the edge of the hole is
 *      exact to the chord, not ragged by a cell; a condition that is false
 *      everywhere draws the same segments as no condition. A hole or an
 *      island narrower than a segment (a fine cell where the curve was
 *      refined, else a grid cell) can be missed, and one narrower than a
 *      grid cell that is wholly left out is.
 *
 *   9. **Touching zeros** (tickets 2178, 2386; D58 P10.6). Steps 2–5 draw
 *      a curve only where `f` changes sign. Where the grid has a node at
 *      which `f` touches 0 without one (`countTouches`), the zero set it
 *      touches is traced as polylines of its own (`touchLines`): minima
 *      of `|f|` along the grid lines that reach 0, placed in f64. They are
 *      appended after the crossing lines, before step 8's split.
 *
 * Limits: outside `focus`, past the budgets, or where no refined cell
 * leads to it, a feature smaller than a grid cell (a loop inside one
 * cell, two branches through one edge) can still be missed or
 * mis-joined, and two branches closer than a fine cell (about a pixel)
 * can be, as can a root and a pole on one fine edge; the caller sizes
 * cells in pixels (`CONTOUR_CELL_PX`), so that is a few pixels on screen.
 */

import { Grid, buriedCorners, evaluateCorners, pruneGrid, type Runs } from './contour-grid.js';
import { PoleCells } from './contour-poles.js';
import { takePool } from './contour-pool.js';
import { Curvature, FineLattice, Refinement, SUBDIVIDE } from './contour-refine.js';
import { Segments, chain, type Lattice, type Polylines } from './contour-segments.js';
import { touchLines } from './touch-lines.js';

export { PRUNE_BLOCK, PRUNE_GAIN, PRUNE_LEAF, PRUNE_MIN, type Runs } from './contour-grid.js';
export { MICRO, MICRO_BANDS, MICRO_STEPS } from './contour-poles.js';
export {
  FINE_POOL_NODES,
  FINE_STEPS,
  FRONTIER_SAFETY,
  HIDE_SAFETY,
  SUBDIVIDE,
} from './contour-refine.js';
export { POLE_SHRINK, SADDLE_NEAR } from './contour-segments.js';

export interface ContourOptions {
  /** Cells across the horizontal range. */
  nx: number;
  /** Cells across the vertical range. */
  ny: number;
  /**
   * Refine (step 6) only cells that meet this rectangle, such as the
   * visible part of a larger window. Default: the whole range.
   */
  focus?: { x: readonly [number, number]; y: readonly [number, number] };
  /**
   * True only when `f` is proven to have no zero on the box
   * `[xa, xb] × [ya, yb]` (interval arithmetic,
   * `compiler/interval-codegen.ts`). Grid corners far from every box
   * that may hold one are not evaluated. Not used with `omit`.
   */
  noZero?: (xa: number, xb: number, ya: number, yb: number) => boolean;
  /** The fraction of the window that must be proven empty for pruning to be used; default `PRUNE_MIN`. */
  pruneMin?: number;
  /** The quadtree stops splitting at boxes of this many cells a side; default `PRUNE_LEAF`. */
  pruneLeaf?: number;
  /**
   * Stop when the curve proves dense (`DENSE_SEEDS`, or `denseCrossings`):
   * return no lines and `dense`, `left`. For a caller that then draws the
   * curve per pixel.
   */
  denseStop?: boolean;
  /**
   * With `denseStop`: the grid's sign changes along its rows, per cell,
   * from which the curve is dense. Default `DENSE_CROSSINGS`.
   */
  denseCrossings?: number;
  /** With `denseStop`: the curve was left last time; half `denseCrossings` leaves it again. */
  denseStay?: boolean;
  /**
   * A condition (`display.omit`, D36; step 8): true where the curve is
   * left out. Default: nothing is.
   */
  omit?: (x: number, y: number) => boolean;
  /**
   * The zero set is a side of a region's boundary (ticket 2787): a sign
   * change with no zero, at a jump or a pole, is kept with the rest (no
   * step 3), a zero touched without crossing is not drawn (no step 9),
   * and `omit` only clips (step 8's second half), so that a part shorter
   * than a cell is kept. `f` is finite everywhere.
   */
  edge?: boolean;
}

export interface ContourLines {
  /** Polyline points; a new polyline starts at each index in `breakBefore`. */
  xs: Float64Array;
  ys: Float64Array;
  /** Indices into `xs`/`ys` that start a new polyline (0 is implied and omitted). */
  breakBefore: number[];
  /** Evaluations of `f`, grid included. */
  evals: number;
  /** Sign changes rejected as poles, jumps or holes (step 3). */
  rejected: number;
  /** Grid cells subdivided by step 6. */
  refinedCells: number;
  /** Evaluations step 6 spent: at most `REFINE_BUDGET` grids and one more cell. */
  refineEvals: number;
  /**
   * Step 6 stopped short: it ran out of budget, or refined a cell on the
   * edge of a `focus` smaller than the grid, so a dense region may go on
   * unrefined past it.
   */
  refineClipped: boolean;
  /** Refinement stopped at its budget: cells in `focus` far from the middle may be unrefined. */
  refineExhausted: boolean;
  /** Boxes tested with `noZero`; 0 without it. */
  intervalEvals: number;
  /** Fine cells marched on a finer lattice by step 7 (ticket 0370). */
  microCells: number;
  /** Evaluations step 7 spent: at most `MICRO_BUDGET` grids and one more fine cell. */
  microEvals: number;
  /**
   * Step 6 refined every cell in focus and drew nothing outside it
   * (`DENSE_SEEDS`, ticket 0432).
   */
  dense: boolean;
  /** Dense, and nothing was drawn: the caller asked for that (`denseStop`). */
  left?: boolean;
  /** Evaluations of `omit` (step 8), when there is one. */
  omitEvals?: number;
  /**
   * Grid nodes in focus where `f` touches 0 without changing sign
   * (`countTouches`). Marching squares draws no curve through them; step
   * 9's touch lines do.
   */
  touches: number;
}

/**
 * `denseStop`: a curve whose grid has this many sign changes along its
 * rows per cell is left to the caller. Each becomes about two vertices
 * and a bisection, about 1 µs: at 0.05 a 400 × 400 grid's lines cost
 * about 8 ms.
 */
export const DENSE_CROSSINGS = 0.05;
/** Bisection steps per edge crossing. */
export const REFINE_STEPS = 12;
/**
 * Refinement (step 6) starts no new cell once it has spent this many times
 * the grid's own evaluations: a contour costs at most about
 * `1 + REFINE_BUDGET` grids plus the coarse crossings' bisection. A smooth
 * contour spends none of it.
 */
export const REFINE_BUDGET = 16;
/**
 * Step 7 starts no new fine cell once it has spent this many times the
 * grid's evaluations, on top of `REFINE_BUDGET`. A contour with no poles
 * spends none of it.
 */
export const MICRO_BUDGET = 8;
/**
 * Refine every cell in focus, and draw only the focus, when `mayHide`
 * seeds at least this fraction of its cells (ticket 0432).
 */
export const DENSE_SEEDS = 0.1;
/** Bisection steps along a segment that crosses `omit`'s edge (step 8): 2^-24 of it. */
export const OMIT_STEPS = 24;

/** The zero set of `f` over `xRange × yRange`, on an `nx × ny` grid. */
export function contourZero(
  f: (x: number, y: number) => number,
  xRange: readonly [number, number],
  yRange: readonly [number, number],
  options: ContourOptions
): ContourLines {
  const nx = Math.max(1, Math.floor(options.nx));
  const ny = Math.max(1, Math.floor(options.ny));
  const { omit, noZero } = options;
  const edge = options.edge ?? false;
  const pool = takePool((nx + 1) * (ny + 1), nx * ny);

  // 1. The grid, less what step 8's first half and pruning leave out.
  const grid = new Grid(f, nx, ny, xRange, yRange, options.focus, pool);
  const buried = omit && !edge ? buriedCorners(grid, omit) : undefined;
  const intervalEvals = noZero && !buried ? pruneGrid(grid, { ...options, noZero }, pool) : 0;
  evaluateCorners(grid, pool, buried);
  const gridEvals = grid.evals;

  // 6. Refinement: every cell in focus where the curve is dense there.
  const segments = new Segments(grid, edge);
  const curvature = new Curvature(grid, pool);
  const fine = new FineLattice(grid, segments, pool);
  const refinement = new Refinement(grid, segments, curvature, fine, pool);
  const release = () => {
    grid.release();
    curvature.release();
    fine.release();
    pool.busy = false;
  };
  const focusCells = (grid.i1 - grid.i0) * (grid.j1 - grid.j0);
  const seeds = refinement.seed();
  const dense = focusCells > 0 && seeds >= DENSE_SEEDS * focusCells;
  if (options.denseStop && (dense || isCrowded(grid, options))) {
    release();
    return leftToCaller(grid.evals, intervalEvals);
  }
  if (dense) refinement.all();
  else refinement.spread(gridEvals + REFINE_BUDGET * gridEvals);
  const refineEvals = grid.evals - gridEvals;

  // 7. Roots beside poles (ticket 0370).
  let microCells = 0;
  if (refinement.rootPoleCells.length > 0) {
    const poles = new PoleCells(grid, segments, fine, refinement);
    poles.run(grid.evals + MICRO_BUDGET * gridEvals);
    microCells = poles.marched;
  }
  const microEvals = grid.evals - gridEvals - refineEvals;

  // 2–5. The cells not refined, and the polylines all the segments make.
  marchCoarse(grid, segments, fine, refinement, dense);
  let lines = chain(segments);

  // 9. Touch lines (ticket 2386).
  const touches = edge ? 0 : touchesIn(grid, true);
  const whole = focusCells === nx * ny;
  if (touches > 0 || (!edge && !whole && touchesIn(grid, false) > 0)) addTouchLines(lines, grid);

  // 8, second half: split each polyline where the condition switches.
  let omitEvals = buried?.length ?? 0;
  if (omit) {
    const clipped = clipOmitted(lines.xs, lines.ys, lines.breakBefore, omit);
    omitEvals += clipped.evals;
    lines = clipped;
  }

  release();
  return {
    xs: new Float64Array(lines.xs),
    ys: new Float64Array(lines.ys),
    breakBefore: lines.breakBefore,
    evals: grid.evals,
    rejected: segments.rejected,
    refinedCells: refinement.cells,
    refineEvals,
    refineClipped: refinement.clipped,
    refineExhausted: refinement.exhausted,
    intervalEvals,
    microCells,
    microEvals,
    dense,
    touches,
    ...(omit && { omitEvals }),
  };
}

/**
 * `denseStop`: is the curve too dense for lines? Their cost is their
 * vertices', one bisection each, and the grid's sign changes count them
 * before any is found.
 */
function isCrowded({ v, nx, ny, stride }: Grid, options: ContourOptions): boolean {
  let crossings = 0;
  for (let j = 0; j <= ny; j++) {
    let a = v[j * stride];
    for (let i = 1; i <= nx; i++) {
      const b = v[j * stride + i];
      if (a * b < 0) crossings++;
      a = b;
    }
  }
  const share = (options.denseCrossings ?? DENSE_CROSSINGS) * (options.denseStay ? 0.5 : 1);
  return crossings >= share * nx * ny;
}

/** `denseStop`'s answer: no lines, for a caller that draws the curve per pixel. */
const leftToCaller = (evals: number, intervalEvals: number): ContourLines => ({
  xs: new Float64Array(0),
  ys: new Float64Array(0),
  breakBefore: [],
  evals,
  rejected: 0,
  refinedCells: 0,
  refineEvals: 0,
  refineClipped: false,
  refineExhausted: false,
  intervalEvals,
  microCells: 0,
  microEvals: 0,
  dense: true,
  left: true,
  touches: 0,
});

/**
 * The crossings on the grid's edges, found on first use. Edge ids:
 * horizontal (i, j)→(i+1, j) is `j * nx + i`; vertical (i, j)→(i, j+1) is
 * `up + j * stride + i`.
 */
class CoarseEdges {
  /** The first vertical edge. */
  readonly up: number;
  /** Edge id → point index, or -1 for a rejected crossing. */
  private readonly known = new Map<number, number>();

  constructor(
    private readonly grid: Grid,
    private readonly segments: Segments,
    private readonly fine: FineLattice,
    private readonly refinement: Refinement
  ) {
    this.up = grid.nx * (grid.ny + 1);
  }

  /**
   * The point on `edge`. One sampled on the fine lattice, beside a refined
   * cell, takes it from the single fine edge that has it, so the polylines
   * join.
   */
  at(edge: number): number {
    const { grid, segments, fine, refinement } = this;
    const { v, nx, stride } = grid;
    const across = edge < this.up;
    const e = across ? edge : edge - this.up;
    const j = Math.floor(e / (across ? nx : stride));
    const i = e - j * (across ? nx : stride);
    if (refinement.cells > 0) {
      const sampled = across ? refinement.acrossSampled(i, j) : refinement.upSampled(i, j);
      if (sampled) {
        const point = fine.onlyCrossing(
          i * SUBDIVIDE,
          j * SUBDIVIDE,
          across ? 1 : 0,
          across ? 0 : 1
        );
        if (point !== -2) return point;
      }
    }
    const known = this.known.get(edge);
    if (known !== undefined) return known;
    const k = j * stride + i;
    const x = grid.X(i);
    const y = grid.Y(j);
    const index = across
      ? segments.refine(x, y, v[k], grid.X(i + 1), y, v[k + 1], REFINE_STEPS)
      : segments.refine(x, y, v[k], x, grid.Y(j + 1), v[k + stride], REFINE_STEPS);
    this.known.set(edge, index);
    return index;
  }
}

/** March the grid's cells that were not refined: all of them, or with `focusOnly` those in focus. */
function marchCoarse(
  grid: Grid,
  segments: Segments,
  fine: FineLattice,
  refinement: Refinement,
  focusOnly: boolean
): void {
  const { nx, ny, dx, dy, x0, y0, stride, v, cells } = grid;
  const edges = new CoarseEdges(grid, segments, fine, refinement);
  const lattice: Lattice = {
    hx: dx / 2,
    hy: dy / 2,
    steps: REFINE_STEPS,
    at: edge => edges.at(edge),
  };
  const [ia, ib] = focusOnly ? [grid.i0, grid.i1] : [0, nx];
  const [ja, jb] = focusOnly ? [grid.j0, grid.j1] : [0, ny];
  for (let j = ja; j < jb; j++) {
    const r1 = cells ? cells.rows[j + 1] : 2;
    for (let r = cells ? cells.rows[j] : 0; r < r1; r += 2) {
      const b = cells ? Math.min(ib, cells.runs[r + 1]) : ib;
      for (let i = cells ? Math.max(ia, cells.runs[r]) : ia; i < b; i++) {
        if (refinement.hasCell(j * nx + i)) continue;
        const k = j * stride + i;
        const v00 = v[k];
        const v10 = v[k + 1];
        const v01 = v[k + stride];
        const v11 = v[k + stride + 1];
        // Most cells hold no crossing: `march` returns at once on corners
        // of one sign (NaN counts as negative there and draws nothing), so
        // the call is skipped.
        const pos = v00 >= 0;
        if (v10 >= 0 === pos && v01 >= 0 === pos && v11 >= 0 === pos) continue;
        segments.march(
          lattice,
          v00,
          v10,
          v01,
          v11,
          j * nx + i,
          edges.up + k + 1,
          (j + 1) * nx + i,
          edges.up + k,
          x0 + (i + 0.5) * dx,
          y0 + (j + 0.5) * dy
        );
      }
    }
  }
}

/** `countTouches` in the focus, or in the whole window. */
function touchesIn({ v, stride, nx, ny, i0, i1, j0, j1, corners }: Grid, inFocus: boolean): number {
  const [is, js]: [number, number][] = inFocus
    ? [
        [i0, i1],
        [j0, j1],
      ]
    : [
        [0, nx],
        [0, ny],
      ];
  return countTouches(v, stride, nx, ny, is, js, corners);
}

/** Step 9: the zeros `f` touches without crossing, as polylines of their own after the others. */
function addTouchLines({ xs, ys, breakBefore }: Polylines, grid: Grid): void {
  const { v, stride, nx, ny } = grid;
  const touched = touchLines(
    (x, y) => grid.f(x, y),
    v,
    stride,
    nx,
    ny,
    i => grid.X(i),
    j => grid.Y(j)
  );
  for (const b of touched.breakBefore) breakBefore.push(xs.length + b);
  if (xs.length > 0 && touched.xs.length > 0) breakBefore.push(xs.length);
  breakBefore.sort((a, b) => a - b);
  for (let k = 0; k < touched.xs.length; k++) {
    xs.push(touched.xs[k]);
    ys.push(touched.ys[k]);
  }
}

/**
 * A node's four neighbors, in the order `countTouches` visits them. A list
 * of them built at every node cost a third of a family's contour (ticket
 * 2730).
 */
const NEIGHBOR_DI = [1, -1, 0, 0];
const NEIGHBOR_DJ = [0, 0, 1, -1];

/**
 * The grid nodes, in the node rectangle `is × js`, where `f` touches 0
 * without changing sign: a local extremum of `|f|` among its four
 * neighbors, all of one strict sign, whose value a straight line from
 * the steepest neighbor reaches 0 within one cell (`|v| ≤ |n| − |v|`).
 * A minimum of `(x² + y² − 1)²` or of a gap such as `|x|` passes; one
 * that stays clear of 0 (`x² + y² + 1`) does not, and a node beside a
 * sign change never does. Marching squares draws a curve only where the
 * sign changes; where there are such nodes, step 9 traces the touch lines.
 */
export function countTouches(
  v: Float64Array,
  stride: number,
  nx: number,
  ny: number,
  is: readonly [number, number],
  js: readonly [number, number],
  /** The nodes that have a value, when most have none: only they are visited. */
  live?: Runs
): number {
  let count = 0;
  const ia = Math.max(0, is[0]);
  const ib = Math.min(nx, is[1]);
  for (let j = Math.max(0, js[0]); j <= Math.min(ny, js[1]); j++) {
    const r1 = live ? live.rows[j + 1] : 2;
    for (let r = live ? live.rows[j] : 0; r < r1; r += 2) {
      const b = live ? Math.min(ib + 1, live.runs[r + 1]) : ib + 1;
      for (let i = live ? Math.max(ia, live.runs[r]) : ia; i < b; i++) {
        const a = v[j * stride + i];
        if (!Number.isFinite(a)) continue;
        let sign = Math.sign(a);
        let steep = 0;
        let neighbors = 0;
        let touching = true;
        for (let d = 0; d < 4; d++) {
          const ii = i + NEIGHBOR_DI[d];
          const jj = j + NEIGHBOR_DJ[d];
          if (ii < 0 || ii > nx || jj < 0 || jj > ny) continue;
          const b = v[jj * stride + ii];
          const s = Math.sign(b);
          if (
            !Number.isFinite(b) ||
            s === 0 ||
            (sign !== 0 && s !== sign) ||
            Math.abs(b) < Math.abs(a)
          ) {
            touching = false;
            break;
          }
          sign = s;
          neighbors++;
          steep = Math.max(steep, Math.abs(b) - Math.abs(a));
        }
        if (touching && neighbors >= 2 && Math.abs(a) <= steep) count++;
      }
    }
  }
  return count;
}

/**
 * Step 8's split (ticket 0489): the parts of the polylines `xs`/`ys`
 * (broken before each index in `breakBefore`) where `omit` is false. A
 * segment with one end left out is bisected `OMIT_STEPS` times along its
 * chord and the part ends, or starts, at the last point drawn. A closed
 * loop (first point repeated last) that is partly left out is started at
 * a left-out vertex, so its drawn parts do not break at its seam.
 */
export function clipOmitted(
  xs: readonly number[],
  ys: readonly number[],
  breakBefore: readonly number[],
  omit: (x: number, y: number) => boolean
): { xs: number[]; ys: number[]; breakBefore: number[]; evals: number } {
  const outX: number[] = [];
  const outY: number[] = [];
  const breaks: number[] = [];
  let evals = 0;
  const left = (x: number, y: number) => {
    evals++;
    return omit(x, y);
  };
  /** The point nearest the left-out end that is drawn: `a` drawn, `b` left out. */
  const edge = (ax: number, ay: number, bx: number, by: number): [number, number] => {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < OMIT_STEPS; k++) {
      const m = (lo + hi) / 2;
      if (left(ax + m * (bx - ax), ay + m * (by - ay))) hi = m;
      else lo = m;
    }
    return [ax + lo * (bx - ax), ay + lo * (by - ay)];
  };
  const starts = [0, ...breakBefore, xs.length];
  for (let p = 0; p + 1 < starts.length; p++) {
    let px = xs.slice(starts[p], starts[p + 1]);
    let py = ys.slice(starts[p], starts[p + 1]);
    if (px.length === 0) continue;
    let out = px.map((x, k) => left(x, py[k]));
    const closed = px.length > 2 && px[0] === px[px.length - 1] && py[0] === py[py.length - 1];
    if (closed && out.some(Boolean) && !out.every(Boolean)) {
      // Start the loop at a left-out vertex (and end it there again).
      const s = out.indexOf(true);
      const m = px.length - 1;
      const rot = <T>(a: T[]) => [...a.slice(s, m), ...a.slice(0, s), a[s]];
      px = rot(px);
      py = rot(py);
      out = rot(out);
    }
    let open = false;
    const begin = () => {
      if (outX.length > 0) breaks.push(outX.length);
      open = true;
    };
    for (let k = 0; k < px.length; k++) {
      if (!out[k]) {
        if (!open) {
          begin();
          if (k > 0) {
            const [x, y] = edge(px[k], py[k], px[k - 1], py[k - 1]);
            outX.push(x);
            outY.push(y);
          }
        }
        outX.push(px[k]);
        outY.push(py[k]);
      } else if (open) {
        const [x, y] = edge(px[k - 1], py[k - 1], px[k], py[k]);
        outX.push(x);
        outY.push(y);
        open = false;
      }
    }
  }
  return { xs: outX, ys: outY, breakBefore: breaks, evals };
}
