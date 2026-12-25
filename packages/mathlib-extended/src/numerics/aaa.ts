/*!
 * The AAA algorithm, ported from blahpack's `examples/aaa-pure.js`
 * (https://github.com/rreusser/blahpack), MIT License,
 * Copyright 2025-2026 Ricky Reusser.
 * SPDX-License-Identifier: MIT
 */

/**
 * AAA rational approximation (Nakatsukasa, Sète and Trefethen, "The AAA
 * algorithm for rational approximation", SIAM J. Sci. Comput. 40(3),
 * A1494–A1522, 2018), and the zeros and poles of the approximant (ticket
 * 2568). Ported from blahpack's `examples/aaa-pure.js`, on blahpack's
 * LAPACK and BLAS kernels; it knows nothing of Versiera.
 *
 * Changes from the source: samples where the function is not finite are
 * left out (as Chebfun's `aaa` does); a residue is computed from the
 * barycentric form exactly, `N(p) / D'(p)`, where the source sampled a
 * circle of fixed radius; and the cleanup of spurious poles (Froissart
 * doublets) compares residues with the samples' largest value, as
 * Chebfun's does, and solves for the weights again once the support
 * points beside them are removed.
 */

import zgeqrf from '@rreusser/blahpack/lapack/zgeqrf';
import zggev from '@rreusser/blahpack/lapack/zggev';
import zladiv from '@rreusser/blahpack/lapack/zladiv';
import zlartg from '@rreusser/blahpack/lapack/zlartg';
import zlacgv from '@rreusser/blahpack/lapack/zlacgv';
import zrot from '@rreusser/blahpack/lapack/zrot';
import zgemv from '@rreusser/blahpack/blas/zgemv';
import zaxpy from '@rreusser/blahpack/blas/zaxpy';
import zcopy from '@rreusser/blahpack/blas/zcopy';
import zdscal from '@rreusser/blahpack/blas/zdscal';
import dznrm2 from '@rreusser/blahpack/blas/dznrm2';
import ztrsv from '@rreusser/blahpack/blas/ztrsv';

/** A complex array as blahpack's kernels take one. */
type CArray = Parameters<typeof zcopy.strided>[1];

/**
 * A complex array as blahpack's kernels read one, without stdlib's
 * `Complex128Array` (57 kB minified): they read only its interleaved
 * `Float64Array`, through `_buffer`, or `buffer`, `byteOffset`, `length`
 * and `BYTES_PER_ELEMENT`, as stdlib's `reinterpret` does.
 */
class ComplexArray {
  readonly _buffer: Float64Array;
  readonly _length: number;
  readonly length: number;
  readonly BYTES_PER_ELEMENT = 16;
  constructor(from: number | ArrayBuffer) {
    this._buffer = typeof from === 'number' ? new Float64Array(2 * from) : new Float64Array(from);
    this.length = this._length = this._buffer.length / 2;
  }
  get buffer(): ArrayBufferLike {
    return this._buffer.buffer;
  }
  get byteOffset(): number {
    return this._buffer.byteOffset;
  }
}
Object.defineProperty(ComplexArray, 'name', { value: 'Complex128Array' });

/** A complex array of `n` zeros, or over the interleaved `buffer`. */
const Complex128Array = function (from: number | ArrayBuffer): CArray {
  return new ComplexArray(from) as unknown as CArray;
} as unknown as new (from: number | ArrayBuffer) => CArray;

/** The interleaved parts of `x`, from complex element `offset`. */
function reinterpret(x: CArray, offset: number): Float64Array {
  const b = (x as unknown as ComplexArray)._buffer;
  return offset === 0 ? b : b.subarray(2 * offset);
}

/** Complex numbers interleaved: `[re0, im0, re1, im1, …]`. */
export type Interleaved = Float64Array;

/** A complex scalar as blahpack's kernels read one: they read `re` and `im`. */
const Complex128 = (re: number, im: number) => ({ re, im });
const ONE = Complex128(1, 0);
const NEG_ONE = Complex128(-1, 0);
const ZERO = Complex128(0, 0);

// ---- Incrementally updated thin QR of the Loewner matrix ----
//
// The Loewner matrix changes by exactly two operations per AAA iteration:
// the row of the new support point is removed and one column is appended.
// Refactoring it from scratch costs O(M m^2) per iteration, so a thin QR
// factorization A = Q R is carried along and updated in O(M m). The weights
// are the right singular vector of the smallest singular value, which A
// shares with its m x m factor R, so only R is needed.
//
// Q is M x n (leading dimension M) and R is n x n upper triangular (leading
// dimension ldr), both column-major. Rows of removed points are zero in Q.

// Classical Gram-Schmidt loses orthogonality when the projection cancels
// most of a vector, and one reorthogonalization pass restores it (Daniel,
// Gragg, Kaufman and Stewart, 1976): it runs when the remainder is at most
// 1/sqrt(2) of the vector's norm, as in ARPACK.
const DGKS_ETA = Math.SQRT1_2;

/** a := a - Q (Q^H a), with the coefficients Q^H a written to x at offsetX. */
function projectOut(Q: CArray, M: number, n: number, a: CArray, x: CArray, offsetX: number) {
  zgemv.strided('conjugate-transpose', M, n, ONE, Q, 1, M, 0, a, 1, 0, ZERO, x, 1, offsetX);
  zgemv.strided('no-transpose', M, n, NEG_ONE, Q, 1, M, 0, x, 1, offsetX, ONE, a, 1, 0);
}

/**
 * Appends column `a` (length M, overwritten) to the factorization. `s` is
 * scratch of length n. False on breakdown (a zero or non-finite remainder).
 */
function qrAppendColumn(
  Q: CArray,
  R: CArray,
  M: number,
  ldr: number,
  n: number,
  a: CArray,
  s: CArray
): boolean {
  const rn = n * ldr;
  let rho = dznrm2.strided(M, a, 1, 0);
  if (n > 0) {
    const before = rho;
    projectOut(Q, M, n, a, R, rn);
    rho = dznrm2.strided(M, a, 1, 0);
    if (!(rho > DGKS_ETA * before)) {
      projectOut(Q, M, n, a, s, 0);
      zaxpy.strided(n, ONE, s, 1, 0, R, 1, rn);
      rho = dznrm2.strided(M, a, 1, 0);
    }
  }
  if (!(rho > 0) || !Number.isFinite(rho)) return false;
  zdscal.strided(M, 1 / rho, a, 1, 0);
  zcopy.strided(M, a, 1, 0, Q, 1, n * M);
  const Rv = reinterpret(R, 0);
  Rv[2 * (rn + n)] = rho;
  Rv[2 * (rn + n) + 1] = 0;
  return true;
}

/**
 * Removes (zeros) row j of the factored matrix. `u` (length M), `p` and
 * `w` (length n) are scratch. False on breakdown, when e_j lies in the
 * column space of Q to working precision.
 */
function qrDeleteRow(
  Q: CArray,
  R: CArray,
  M: number,
  ldr: number,
  n: number,
  j: number,
  u: CArray,
  p: CArray,
  w: CArray
): boolean {
  // e_j = Q p + rho u, with u a unit vector orthogonal to the columns of Q.
  // The first projection's coefficients Q^H e_j are the conjugated row j.
  const uv = reinterpret(u, 0);
  uv.fill(0);
  uv[2 * j] = 1;
  const Qv = reinterpret(Q, 0);
  zcopy.strided(n, Q, M, j, p, 1, 0);
  zlacgv.strided(n, p, 1, 0);
  zgemv.strided('no-transpose', M, n, NEG_ONE, Q, 1, M, 0, p, 1, 0, ONE, u, 1, 0);
  let rho = dznrm2.strided(M, u, 1, 0);
  if (!(rho > DGKS_ETA)) {
    projectOut(Q, M, n, u, w, 0);
    zaxpy.strided(n, ONE, w, 1, 0, p, 1, 0);
    rho = dznrm2.strided(M, u, 1, 0);
  }
  if (!(rho > 1e-8)) return false;
  zdscal.strided(M, 1 / rho, u, 1, 0);

  // Rotate [p; rho] onto the last axis with Givens rotations in the planes
  // (k, n), k = n-1..0. Applied to the columns of [Q u] this turns u into
  // e_j and leaves row j of Q zero; applied to the rows of [R; 0] it keeps
  // R upper triangular. `w` holds the extra row of R, which is discarded.
  const rot = new Complex128Array(3);
  const rotv = reinterpret(rot, 0);
  const rotc = new Float64Array(1);
  reinterpret(w, 0).fill(0, 0, 2 * n);
  rotv[0] = rho;
  rotv[1] = 0;
  for (let k = n - 1; k >= 0; k--) {
    zlartg.strided(rot, 0, p, k, rotc, 0, rot, 1, rot, 2);
    const c = rotc[0];
    const sr = rotv[2];
    const si = rotv[3];
    zrot.strided(n - k, w, 1, k, R, ldr, k + k * ldr, c, Complex128(sr, si));
    zrot.strided(M, u, 1, 0, Q, 1, k * M, c, Complex128(sr, -si));
    Qv[2 * (j + k * M)] = 0;
    Qv[2 * (j + k * M) + 1] = 0;
    rotv[0] = rotv[4];
    rotv[1] = rotv[5];
  }
  return true;
}

// The weights are the right singular vector of R's smallest singular
// value. Inverse iteration, x <- (R^H R)^-1 x, finds it with two triangular
// solves (O(m^2)) per step. Each step multiplies the error by
// (sigma_min / sigma_next)^2. Where the source fell back on zgesvd (an
// exactly singular R, or no convergence), this perturbs a pivot that
// vanishes to working precision, as inverse iteration for eigenvectors
// does, and takes the last iterate when the two smallest singular values
// are too close to separate, where either vector serves: it needs no SVD,
// which was most of the bundle (ticket 2568).
const INVIT_MAX_STEPS = 100;
const INVIT_TOL = 1e-10;

/**
 * The unit right singular vector of the smallest singular value of the
 * m x m upper triangular R (leading dimension ldr), into w (length m).
 */
function smallestRightSingularVector(R: CArray, ldr: number, m: number, w: CArray): void {
  const T = new Complex128Array(m * m);
  const Tv = reinterpret(T, 0);
  const Rv = reinterpret(R, 0);
  let big = 0;
  for (let k = 0; k < m; k++) {
    for (let i = 0; i <= k; i++) {
      Tv[2 * (i + k * m)] = Rv[2 * (i + k * ldr)];
      Tv[2 * (i + k * m) + 1] = Rv[2 * (i + k * ldr) + 1];
    }
    big = Math.max(big, Math.hypot(Tv[2 * (k + k * m)], Tv[2 * (k + k * m) + 1]));
  }
  const floor = Number.EPSILON * (big > 0 ? big : 1);
  for (let k = 0; k < m; k++) {
    const d = 2 * (k + k * m);
    if (!(Math.hypot(Tv[d], Tv[d + 1]) >= floor)) {
      Tv[d] = floor;
      Tv[d + 1] = 0;
    }
  }
  const x = new Complex128Array(m);
  const xv = reinterpret(x, 0);
  for (let k = 0; k < m; k++) xv[2 * k] = 1 / Math.sqrt(m);
  const wv = reinterpret(w, 0);
  wv.set(xv);
  let prev = 0;
  for (let it = 1; it <= INVIT_MAX_STEPS; it++) {
    ztrsv.strided('upper', 'conjugate-transpose', 'non-unit', m, T, 1, m, 0, x, 1, 0);
    ztrsv.strided('upper', 'no-transpose', 'non-unit', m, T, 1, m, 0, x, 1, 0);
    const g = dznrm2.strided(m, x, 1, 0);
    if (!(g > 0) || !Number.isFinite(g)) return;
    zdscal.strided(m, 1 / g, x, 1, 0);
    wv.set(xv);
    // g increases monotonically to 1 / sigma_min^2; stop when it settles.
    if (g - prev <= INVIT_TOL * g) return;
    prev = g;
  }
}

/**
 * The weights for support points `z` with values `f` (m of them), from the
 * Loewner matrix over the samples `rows` (not support points): the right
 * singular vector of its smallest singular value, from its QR
 * factorization by zgeqrf.
 */
function weightsByQr(
  Zr: Interleaved,
  Fr: Interleaved,
  rows: readonly number[],
  z: Interleaved,
  f: Interleaved,
  m: number
): Interleaved {
  const n = rows.length;
  if (n === 0) {
    const w = new Float64Array(2 * m);
    for (let k = 0; k < m; k++) w[2 * k] = 1 / Math.sqrt(m);
    return w;
  }
  // At least m rows, so R is m x m: rows past the samples are zero.
  const ld = Math.max(n, m);
  const A = new Complex128Array(ld * m);
  const Av = reinterpret(A, 0);
  for (let k = 0; k < m; k++) {
    for (let ii = 0; ii < n; ii++) {
      const i = rows[ii];
      const dr = Zr[2 * i] - z[2 * k];
      const di = Zr[2 * i + 1] - z[2 * k + 1];
      const d = dr * dr + di * di;
      const cr = dr / d;
      const ci = -di / d;
      const er = Fr[2 * i] - f[2 * k];
      const ei = Fr[2 * i + 1] - f[2 * k + 1];
      Av[2 * (ii + k * ld)] = cr * er - ci * ei;
      Av[2 * (ii + k * ld) + 1] = cr * ei + ci * er;
    }
  }
  zgeqrf.strided(
    ld,
    m,
    A,
    1,
    ld,
    0,
    new Complex128Array(m),
    1,
    0,
    new Complex128Array(64 * m),
    1,
    0
  );
  const w = new Complex128Array(m);
  smallestRightSingularVector(A, ld, m, w);
  return Float64Array.from(reinterpret(w, 0));
}

/** The barycentric form: support points, values and weights, m of each. */
export interface Barycentric {
  z: Interleaved;
  f: Interleaved;
  w: Interleaved;
  m: number;
}

/** The most support points AAA takes. */
export const AAA_MMAX = 100;

/**
 * AAA on samples `F` at points `Z` (interleaved, the same length), to a
 * relative tolerance `tol` of the samples' largest value, with at most
 * `mmax` support points. Samples that are not finite are left out.
 */
export function aaa(Z: Interleaved, F: Interleaved, tol = 1e-13, mmax = AAA_MMAX): Barycentric {
  // The finite samples.
  const keep: number[] = [];
  for (let i = 0; i < Z.length / 2; i++) {
    if (
      Number.isFinite(Z[2 * i]) &&
      Number.isFinite(Z[2 * i + 1]) &&
      Number.isFinite(F[2 * i]) &&
      Number.isFinite(F[2 * i + 1])
    ) {
      keep.push(i);
    }
  }
  const M = keep.length;
  const Zr = new Float64Array(2 * M);
  const Fr = new Float64Array(2 * M);
  keep.forEach((i, k) => {
    Zr[2 * k] = Z[2 * i];
    Zr[2 * k + 1] = Z[2 * i + 1];
    Fr[2 * k] = F[2 * i];
    Fr[2 * k + 1] = F[2 * i + 1];
  });
  if (mmax > M) mmax = M;
  if (M === 0)
    return { z: new Float64Array(0), f: new Float64Array(0), w: new Float64Array(0), m: 0 };

  const zr = new Float64Array(2 * mmax);
  const fr = new Float64Array(2 * mmax);
  const wC = new Complex128Array(mmax);
  const wr = reinterpret(wC, 0);

  const Cr = new Float64Array(2 * M * mmax);
  const Cc = new Complex128Array(Cr.buffer);
  const wfC = new Complex128Array(mmax);
  const wfv = reinterpret(wfC, 0);
  const numC = new Complex128Array(M);
  const numv = reinterpret(numC, 0);
  const denC = new Complex128Array(M);
  const denv = reinterpret(denC, 0);

  // J[0..nJ-1] are the sample points not yet removed from the sample set.
  const J = new Int32Array(M);
  for (let i = 0; i < M; i++) J[i] = i;
  let nJ = M;
  const removed = new Int32Array(M);

  // R: the approximant's values at the samples, the mean to start.
  const Rr = new Float64Array(2 * M);
  let meanR = 0;
  let meanI = 0;
  for (let i = 0; i < M; i++) {
    meanR += Fr[2 * i];
    meanI += Fr[2 * i + 1];
  }
  for (let i = 0; i < M; i++) {
    Rr[2 * i] = meanR / M;
    Rr[2 * i + 1] = meanI / M;
  }

  let Fnorm = 0;
  for (let i = 0; i < M; i++) Fnorm = Math.max(Fnorm, Math.hypot(Fr[2 * i], Fr[2 * i + 1]));

  // Updated QR factorization of the Loewner matrix. If an update breaks
  // down, or the matrix stops being tall, `useQR` goes false and every
  // later iteration solves from the full matrix instead.
  const Qq = new Complex128Array(M * mmax);
  const Rq = new Complex128Array(mmax * mmax);
  const col = new Complex128Array(M);
  const colv = reinterpret(col, 0);
  const row1 = new Complex128Array(mmax);
  const row2 = new Complex128Array(mmax);
  let useQR = true;

  let m = 0;
  for (let iter = 0; iter < mmax; iter++) {
    // The next support point is the remaining sample with the largest
    // error. A point that left the sample set as a duplicate of a support
    // point is never chosen: two support points at one z are singular.
    if (nJ === 0) break;
    let maxVal = -1;
    let j = J[0];
    for (let ii = 0; ii < nJ; ii++) {
      const i = J[ii];
      const dr = Fr[2 * i] - Rr[2 * i];
      const di = Fr[2 * i + 1] - Rr[2 * i + 1];
      const a = dr * dr + di * di;
      if (a > maxVal) {
        maxVal = a;
        j = i;
      }
    }
    zr[2 * m] = Zr[2 * j];
    zr[2 * m + 1] = Zr[2 * j + 1];
    fr[2 * m] = Fr[2 * j];
    fr[2 * m + 1] = Fr[2 * j + 1];
    m++;

    // Remove the support point from the sample set, with every other
    // sample at exactly the same z: the approximant takes F[j] there.
    const zjr = Zr[2 * j];
    const zji = Zr[2 * j + 1];
    let nRemoved = 0;
    let nKept = 0;
    for (let ii = 0; ii < nJ; ii++) {
      const i = J[ii];
      if (Zr[2 * i] === zjr && Zr[2 * i + 1] === zji) {
        Rr[2 * i] = Fr[2 * j];
        Rr[2 * i + 1] = Fr[2 * j + 1];
        removed[nRemoved++] = i;
      } else {
        J[nKept++] = i;
      }
    }
    nJ = nKept;

    // The Cauchy matrix's new column, 1 / (Z - z_j).
    for (let i = 0; i < M; i++) {
      const dr = Zr[2 * i] - zjr;
      const di = Zr[2 * i + 1] - zji;
      const d = dr * dr + di * di;
      const base = 2 * (i + iter * M);
      Cr[base] = d === 0 ? 0 : dr / d;
      Cr[base + 1] = d === 0 ? 0 : -di / d;
    }

    if (useQR) {
      const n = m - 1;
      useQR = nJ >= m;
      for (let k = 0; useQR && n > 0 && k < nRemoved; k++) {
        useQR = qrDeleteRow(Qq, Rq, M, mmax, n, removed[k], col, row1, row2);
      }
      if (useQR) {
        const fkr = fr[2 * n];
        const fki = fr[2 * n + 1];
        colv.fill(0);
        for (let ii = 0; ii < nJ; ii++) {
          const ci = J[ii];
          const cBase = 2 * (ci + n * M);
          const cr = Cr[cBase];
          const cim = Cr[cBase + 1];
          const dr = Fr[2 * ci] - fkr;
          const di = Fr[2 * ci + 1] - fki;
          colv[2 * ci] = cr * dr - cim * di;
          colv[2 * ci + 1] = cr * di + cim * dr;
        }
        useQR = qrAppendColumn(Qq, Rq, M, mmax, n, col, row1);
      }
    }

    // The weights: from R while the QR is current, else from a QR of the
    // whole Loewner matrix.
    if (nJ === 0) {
      // No samples remain to constrain the weights; any nonzero weights
      // interpolate the support points.
      for (let k = 0; k < m; k++) {
        wr[2 * k] = 1 / Math.sqrt(m);
        wr[2 * k + 1] = 0;
      }
    } else if (useQR) {
      smallestRightSingularVector(Rq, mmax, m, wC);
    } else {
      wr.set(weightsByQr(Zr, Fr, Array.from(J.subarray(0, nJ)), zr, fr, m));
    }

    // r = N / D at the remaining samples, with N = C (w .* f), D = C w.
    for (let k = 0; k < m; k++) {
      const wkr = wr[2 * k];
      const wki = wr[2 * k + 1];
      const fkr = fr[2 * k];
      const fki = fr[2 * k + 1];
      wfv[2 * k] = wkr * fkr - wki * fki;
      wfv[2 * k + 1] = wkr * fki + wki * fkr;
    }
    zgemv.strided('no-transpose', M, m, ONE, Cc, 1, M, 0, wfC, 1, 0, ZERO, numC, 1, 0);
    zgemv.strided('no-transpose', M, m, ONE, Cc, 1, M, 0, wC, 1, 0, ZERO, denC, 1, 0);
    for (let ii = 0; ii < nJ; ii++) {
      const ci = J[ii];
      const nr = numv[2 * ci];
      const ni = numv[2 * ci + 1];
      const dr = denv[2 * ci];
      const di = denv[2 * ci + 1];
      const d = dr * dr + di * di;
      Rr[2 * ci] = (nr * dr + ni * di) / d;
      Rr[2 * ci + 1] = (ni * dr - nr * di) / d;
    }

    let err = 0;
    for (let i = 0; i < M; i++) {
      err = Math.max(err, Math.hypot(Fr[2 * i] - Rr[2 * i], Fr[2 * i + 1] - Rr[2 * i + 1]));
    }
    if (err <= tol * Fnorm) break;
  }

  const result: Barycentric = {
    z: zr.slice(0, 2 * m),
    f: fr.slice(0, 2 * m),
    w: wr.slice(0, 2 * m),
    m,
  };
  return cleanup(result, Zr, Fr, Fnorm);
}

// ---- Zeros and poles ----
//
// The finite eigenvalues of the (m+1) x (m+1) pencil
//
//   E = [ 0  w^T    ]      B = [ 0     ]
//       [ 1  diag(z)]          [    I  ]
//
// are the roots of sum_j w_j / (x - z_j).

/** Smallest safe denominator; eigenvalues with |beta| below it are infinite. */
const SAFMIN = Number.MIN_VALUE * (1 / Number.EPSILON);

/** The roots of `sum_j w_j / (x - z_j)`, interleaved. */
export function barycentricRoots(z: Interleaved, w: Interleaved, m: number): Interleaved {
  if (m <= 1) return new Float64Array(0);
  const n = m + 1;
  const E = new Complex128Array(n * n);
  const B = new Complex128Array(n * n);
  const Ev = reinterpret(E, 0);
  const Bv = reinterpret(B, 0);
  for (let j = 0; j < m; j++) {
    const row0 = 2 * (j + 1) * n; // E[0][j+1]
    const diag = 2 * (j + 1) * (n + 1); // [j+1][j+1]
    Ev[row0] = w[2 * j];
    Ev[row0 + 1] = w[2 * j + 1];
    Ev[2 * (j + 1)] = 1; // E[j+1][0]
    Ev[diag] = z[2 * j];
    Ev[diag + 1] = z[2 * j + 1];
    Bv[diag] = 1;
  }
  const ALPHA = new Complex128Array(n);
  const BETA = new Complex128Array(n);
  const V = new Complex128Array(1);
  // n + n*NB + TSIZE (NB = 32, TSIZE = 4160) enables zggev's blocked QR steps.
  const WORK = new Complex128Array(n + 32 * n + 4160);
  const RWORK = new Float64Array(8 * n);
  const info = zggev.strided(
    'no-vectors',
    'no-vectors',
    n,
    E,
    1,
    n,
    0,
    B,
    1,
    n,
    0,
    ALPHA,
    1,
    0,
    BETA,
    1,
    0,
    V,
    1,
    1,
    0,
    V,
    1,
    1,
    0,
    WORK,
    1,
    0,
    RWORK,
    1,
    0
  );
  const bv = reinterpret(BETA, 0);
  const q = new Complex128Array(1);
  const qv = reinterpret(q, 0);
  const roots: number[] = [];
  // On a QZ failure only eigenvalues info..n-1 are valid.
  for (let i = info > 0 && info <= n ? info : 0; i < n; i++) {
    if (Math.hypot(bv[2 * i], bv[2 * i + 1]) > SAFMIN) {
      zladiv.strided(ALPHA, i, BETA, i, q, 0);
      if (Number.isFinite(qv[0]) && Number.isFinite(qv[1])) roots.push(qv[0], qv[1]);
    }
  }
  return Float64Array.from(roots);
}

/** The poles of the approximant, interleaved. */
export function poles(r: Barycentric): Interleaved {
  return barycentricRoots(r.z, r.w, r.m);
}

/** The zeros of the approximant, interleaved. */
export function zeros(r: Barycentric): Interleaved {
  const wf = new Float64Array(2 * r.m);
  for (let i = 0; i < r.m; i++) {
    wf[2 * i] = r.w[2 * i] * r.f[2 * i] - r.w[2 * i + 1] * r.f[2 * i + 1];
    wf[2 * i + 1] = r.w[2 * i] * r.f[2 * i + 1] + r.w[2 * i + 1] * r.f[2 * i];
  }
  return barycentricRoots(r.z, wf, r.m);
}

/**
 * The residue of the approximant at its pole `(pr, pi)`: `N(p) / D'(p)`,
 * with `N = sum w f / (x - z)` and `D' = -sum w / (x - z)^2`.
 */
function residue(r: Barycentric, pr: number, pi: number): [number, number] {
  let nr = 0;
  let ni = 0;
  let dr = 0;
  let di = 0;
  for (let j = 0; j < r.m; j++) {
    // c = 1 / (p - z_j)
    const xr = pr - r.z[2 * j];
    const xi = pi - r.z[2 * j + 1];
    const d = xr * xr + xi * xi;
    const cr = xr / d;
    const ci = -xi / d;
    const wr = r.w[2 * j];
    const wi = r.w[2 * j + 1];
    const wfr = wr * r.f[2 * j] - wi * r.f[2 * j + 1];
    const wfi = wr * r.f[2 * j + 1] + wi * r.f[2 * j];
    nr += wfr * cr - wfi * ci;
    ni += wfr * ci + wfi * cr;
    // c^2
    const c2r = cr * cr - ci * ci;
    const c2i = 2 * cr * ci;
    dr -= wr * c2r - wi * c2i;
    di -= wr * c2i + wi * c2r;
  }
  const dd = dr * dr + di * di;
  return [(nr * dr + ni * di) / dd, (ni * dr - nr * di) / dd];
}

/** Below this, relative to the samples' largest value, a residue marks a spurious pole. */
const CLEANUP_TOL = 1e-13;

/**
 * Removes Froissart doublets: a pole whose residue is negligible is an
 * artifact, so the support point nearest it is removed and the weights
 * solved for again over the samples that are not support points.
 */
function cleanup(r: Barycentric, Zr: Interleaved, Fr: Interleaved, Fnorm: number): Barycentric {
  const pol = poles(r);
  const remove = new Set<number>();
  for (let k = 0; k < pol.length / 2; k++) {
    const [a, b] = residue(r, pol[2 * k], pol[2 * k + 1]);
    if (!(Math.hypot(a, b) < CLEANUP_TOL * Fnorm)) continue;
    let best = Infinity;
    let nearest = -1;
    for (let j = 0; j < r.m; j++) {
      if (remove.has(j)) continue;
      const d = Math.hypot(r.z[2 * j] - pol[2 * k], r.z[2 * j + 1] - pol[2 * k + 1]);
      if (d < best) {
        best = d;
        nearest = j;
      }
    }
    if (nearest >= 0) remove.add(nearest);
  }
  if (remove.size === 0) return r;
  const kept = Array.from({ length: r.m }, (_, j) => j).filter(j => !remove.has(j));
  const m = kept.length;
  const z = new Float64Array(2 * m);
  const f = new Float64Array(2 * m);
  kept.forEach((j, k) => {
    z[2 * k] = r.z[2 * j];
    z[2 * k + 1] = r.z[2 * j + 1];
    f[2 * k] = r.f[2 * j];
    f[2 * k + 1] = r.f[2 * j + 1];
  });
  // The samples that are not support points.
  const rows: number[] = [];
  for (let i = 0; i < Zr.length / 2; i++) {
    let support = false;
    for (let k = 0; k < m && !support; k++) {
      support = Zr[2 * i] === z[2 * k] && Zr[2 * i + 1] === z[2 * k + 1];
    }
    if (!support) rows.push(i);
  }
  return { z, f, m, w: m === 0 ? new Float64Array(0) : weightsByQr(Zr, Fr, rows, z, f, m) };
}

/** The approximant's value at `(xr, xi)`. */
export function evaluate(r: Barycentric, xr: number, xi: number): [number, number] {
  let nr = 0;
  let ni = 0;
  let dr = 0;
  let di = 0;
  for (let j = 0; j < r.m; j++) {
    const ar = xr - r.z[2 * j];
    const ai = xi - r.z[2 * j + 1];
    if (ar === 0 && ai === 0) return [r.f[2 * j], r.f[2 * j + 1]];
    const d = ar * ar + ai * ai;
    const cr = ar / d;
    const ci = -ai / d;
    const wr = r.w[2 * j];
    const wi = r.w[2 * j + 1];
    const wfr = wr * r.f[2 * j] - wi * r.f[2 * j + 1];
    const wfi = wr * r.f[2 * j + 1] + wi * r.f[2 * j];
    nr += wfr * cr - wfi * ci;
    ni += wfr * ci + wfi * cr;
    dr += wr * cr - wi * ci;
    di += wr * ci + wi * cr;
  }
  const dd = dr * dr + di * di;
  return [(nr * dr + ni * di) / dd, (ni * dr - nr * di) / dd];
}
