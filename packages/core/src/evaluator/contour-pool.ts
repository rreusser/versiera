/**
 * Scratch arrays kept from one `contourZero` to the next (`contour.ts`).
 * Allocating and clearing them whole cost more than a sparse curve's
 * contour: a pruned contour touches a few percent of the grid, and one
 * refined cell used to allocate the whole fine lattice. Each is left as a
 * fresh one would be (`v` NaN where a pruned contour reads it, the rest 0)
 * by undoing what a call wrote, not by clearing: `Grid.release`,
 * `Curvature.release` and `FineLattice.release`.
 */
export interface Pool {
  /** A call is using it. Still set at the next call's start if that one threw: it is then dropped. */
  busy: boolean;
  /** Grid values, and their second differences along x and y. */
  v: Float64Array;
  bendX: Float64Array;
  bendY: Float64Array;
  /** The leading entries of `v` that may not be NaN, and of `bendX`, `bendY` that may not be 0. */
  dirtyV: number;
  dirtyBend: number;
  /** Per cell or corner, cleared at each use. */
  refined: Uint8Array;
  force: Uint8Array;
  live: Uint8Array;
  /** The fine lattice: all 0 between calls but `fineValue`, which `fineSet` guards. */
  fineValue: Float64Array;
  fineSet: Uint8Array;
  fineCross: Int32Array;
  fineSeen: Uint8Array;
}

const emptyPool = (): Pool => ({
  busy: false,
  v: new Float64Array(0),
  bendX: new Float64Array(0),
  bendY: new Float64Array(0),
  dirtyV: 0,
  dirtyBend: 0,
  refined: new Uint8Array(0),
  force: new Uint8Array(0),
  live: new Uint8Array(0),
  fineValue: new Float64Array(0),
  fineSet: new Uint8Array(0),
  fineCross: new Int32Array(0),
  fineSeen: new Uint8Array(0),
});

// Pure: a module that only declares keeps out of a bundle that does not
// call it, so `contour-load.ts`'s dynamic import stays the only way in
// (the size check's `lazyOnly`).
let pool = /* @__PURE__ */ emptyPool();

/** The pool, with room for a grid of so many corners and cells. The caller clears `busy` when done. */
export function takePool(corners: number, cells: number): Pool {
  // A pool left busy belongs to a call that threw.
  if (pool.busy) pool = emptyPool();
  pool.busy = true;
  if (pool.v.length < corners) {
    pool.v = new Float64Array(corners).fill(NaN);
    pool.bendX = new Float64Array(corners);
    pool.bendY = new Float64Array(corners);
    pool.dirtyV = 0;
    pool.dirtyBend = 0;
    pool.live = new Uint8Array(corners);
  }
  if (pool.refined.length < cells) {
    pool.refined = new Uint8Array(cells);
    pool.force = new Uint8Array(cells);
  }
  return pool;
}
