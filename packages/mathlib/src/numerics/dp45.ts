/*! SciPy, scipy/integrate/_ivp/rk.py (RK45.P, the dense-output
 * coefficients used by Versiera's dp45): https://github.com/scipy/scipy
 * (license text from LICENSE.txt on main, checked 2026-12-13)
 *
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * Copyright (c) 2001-2002 Enthought, Inc. 2003, SciPy Developers.
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 *
 * 2. Redistributions in binary form must reproduce the above
 *    copyright notice, this list of conditions and the following
 *    disclaimer in the documentation and/or other materials provided
 *    with the distribution.
 *
 * 3. Neither the name of the copyright holder nor the names of its
 *    contributors may be used to endorse or promote products derived
 *    from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
 * OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

/**
 * Dormand–Prince 5(4): an adaptive, non-allocating Runge–Kutta stepper
 * with its fourth-order continuous extension (ADR D46 V2, V5; ticket
 * 1071).
 *
 * A plain module: it imports nothing, and knows nothing of Versiera. The
 * adapter that integrates a plot's trajectories is
 * `evaluator/integrate.ts`.
 *
 * - Seven stages, first-same-as-last (six new evaluations per accepted
 *   step), local extrapolation (the fifth-order solution is kept).
 * - The error of each component is scaled by
 *   `rtol · max(extent, pool, common, weight · max(|y|, |y₁|), floor)`,
 *   where `extent` is that component's width of the box around every
 *   state accepted so far and the trial `y₁`; `pool`, for each of the
 *   first `pooled` components, the largest such width among them (the
 *   components drawn as one picture, on one scale); `common` a scale per
 *   component that the caller may set between steps; and `weight` the
 *   share of the state's own size, per component (1 by default: a
 *   tolerance relative to the state). With `own` (ticket 2593) the
 *   picture's scale, `max(pool, common)`, is lowered for a component
 *   much smaller than it to the component's own extent and size, so one that
 *   grows from 1e-12 is held relative to itself. The box only grows, so the
 *   tolerance never tightens along a curve. The norm is the RMS over the
 *   components; a step is accepted when it is at most 1. The scale is
 *   the caller's (these parameters); another norm would replace the
 *   `err` computed in `step`, and another method would be a module beside
 *   this one with the same `DP45`-shaped interface, which
 *   `evaluator/integrate.ts` is the only caller of.
 * - The controller is the standard `h ← h · clamp(0.9 · err^(−1/5),
 *   0.2, 5)`, with no growth right after a rejection.
 * - A stage whose derivative is not finite rejects the step and halves
 *   it. When the step falls below `minStep(t)` the stepper stops and
 *   says why: `undefined` if the last rejection was a non-finite
 *   derivative, `underflow` (a blow-up, or a step the error never lets
 *   pass) otherwise. `maxAttempts` (accepted and rejected) caps a run.
 * - Between accepted steps, `interpolant` and `evaluateInterpolant` give
 *   the state anywhere inside the last step at no new evaluation: the
 *   vertices of a drawn curve, stepped times, and the place inside a step where an event function
 *   changes sign (`docs/research/events-and-crossings.md`).
 *
 * Sources:
 *
 * - J. R. Dormand and P. J. Prince, "A family of embedded Runge–Kutta
 *   formulae", J. Comput. Appl. Math. 6 (1980) 19–26: the tableau and
 *   the embedded fourth-order weights.
 * - L. F. Shampine, "Some practical Runge–Kutta formulas", Math. Comp.
 *   46 (1986) 135–150: the continuous extension, the one E. Hairer,
 *   S. P. Nørsett and G. Wanner, "Solving Ordinary Differential
 *   Equations I" (2nd ed., Springer 1993), II.6, give for DOPRI5's dense
 *   output (the book only; none of its code). Its coefficients in the
 *   form `P` below are those of SciPy's `scipy/integrate/_ivp/rk.py`
 *   (`RK45.P`), under SciPy's BSD-3-Clause license, whose notice is the
 *   `/*!` block at the top of this file (ticket 1231).
 *
 * - The non-allocating layout (stage buffers made once, a derivative
 *   that writes into its argument) follows the owner's `ode45` in
 *   https://observablehq.com/@rreusser/integration (MIT license,
 *   Copyright Ricky Reusser), which is a Cash–Karp 5(4) stepper; none of
 *   its coefficients are used here, and no code is taken from it.
 */

/** `dydt ← F(t, y)`. It must not keep `y` or `dydt`. */
export type Derivative = (t: number, y: Float64Array, dydt: Float64Array) => void;

/**
 * What one call of `step` did. `accepted` advanced the state; the others
 * leave it where it was and end the run.
 */
export type StepStatus = 'accepted' | 'undefined' | 'underflow' | 'cap';

export interface DP45Options {
  /** Relative tolerance against the scale above. Default 1e-6. */
  rtol?: number;
  /** The smallest scale of a component, so a state at 0 still has a tolerance. Default 1e-12. */
  floor?: number;
  /**
   * How many leading components share one scale, the largest of their
   * extents: the components drawn as one picture. Default 0 (each its own).
   */
  pooled?: number;
  /** Hold a component smaller than the picture to its own size (see above). Default false. */
  own?: boolean;
  /** Attempts (accepted and rejected) before `cap`. Default 8192. */
  maxAttempts?: number;
  /** The smallest step at time `t`. Default `1e-12 · max(1, |t|)`. */
  minStep?: (t: number) => number;
}

export interface DP45 {
  /** The dimension. */
  readonly n: number;
  /** The time and state at the end of the last accepted step (or the start). */
  readonly t: number;
  readonly y: Float64Array;
  /** `F(t, y)`, the first stage of the next step. */
  readonly f: Float64Array;
  /** The next trial step, signed: negative integrates backward. */
  h: number;
  /** Attempts since `reset` before `step` says `cap`; may be changed between steps. */
  maxAttempts: number;
  /** Per component, a scale its error is measured against at least (0 by default); may be changed between steps. */
  readonly common: Float64Array;
  /** Per component, the share of the state's own size `max(|y|, |y₁|)` in its scale (1 by default); may be changed between steps. */
  readonly weight: Float64Array;
  /** A scale every component's error is measured against at least (0 by default); may be changed between steps. */
  least: number;
  /** The last accepted step: it began at `t0` in `y0` and took `dt`. */
  readonly t0: number;
  readonly y0: Float64Array;
  readonly dt: number;
  /** The box around every state accepted so far (the start included), per component. */
  readonly lo: Float64Array;
  readonly hi: Float64Array;
  /** Attempts and evaluations of the derivative since `reset`. */
  readonly attempts: number;
  readonly evals: number;
  /**
   * Start at `y` at time `t`, first trying the step `h` (its sign is the
   * direction). False when the derivative there is not finite: nothing
   * can be integrated.
   */
  reset(t: number, y: ArrayLike<number>, h: number): boolean;
  /**
   * One accepted step, with any rejections before it, never past
   * `tEnd` (it lands on `tEnd` exactly when it reaches it).
   */
  step(tEnd: number): StepStatus;
  /**
   * The last accepted step's interpolant, `5n` numbers: `y0`, then the
   * four coefficient vectors of `s, s², s³, s⁴` (each already times
   * `dt`). `evaluateInterpolant` reads it, from here or from a copy.
   */
  interpolant(out: Float64Array, offset?: number): void;
  /** The state at `t0 + s · dt`, `s` in [0, 1], inside the last accepted step. */
  dense(s: number, out: Float64Array): void;
}

// The Dormand–Prince tableau.
const C2 = 1 / 5;
const C3 = 3 / 10;
const C4 = 4 / 5;
const C5 = 8 / 9;
const A21 = 1 / 5;
const A31 = 3 / 40;
const A32 = 9 / 40;
const A41 = 44 / 45;
const A42 = -56 / 15;
const A43 = 32 / 9;
const A51 = 19372 / 6561;
const A52 = -25360 / 2187;
const A53 = 64448 / 6561;
const A54 = -212 / 729;
const A61 = 9017 / 3168;
const A62 = -355 / 33;
const A63 = 46732 / 5247;
const A64 = 49 / 176;
const A65 = -5103 / 18656;
// Fifth-order weights (= the seventh stage's row, FSAL).
const B1 = 35 / 384;
const B3 = 500 / 1113;
const B4 = 125 / 192;
const B5 = -2187 / 6784;
const B6 = 11 / 84;
// The error: fifth-order minus fourth-order weights.
const E1 = 71 / 57600;
const E3 = -71 / 16695;
const E4 = 71 / 1920;
const E5 = -17253 / 339200;
const E6 = 22 / 525;
const E7 = -1 / 40;

/**
 * Shampine's continuous extension (SciPy `RK45.P`): row `j` is stage
 * `j`'s weights for `s, s², s³, s⁴`. Each row sums to the stage's
 * fifth-order weight, so `s = 1` is the step's end.
 */
export const DP45_DENSE: readonly (readonly [number, number, number, number])[] = [
  [1, -8048581381 / 2820520608, 8663915743 / 2820520608, -12715105075 / 11282082432],
  [0, 0, 0, 0],
  [0, 131558114200 / 32700410799, -68118460800 / 10900136933, 87487479700 / 32700410799],
  [0, -1754552775 / 470086768, 14199869525 / 1410260304, -10690763975 / 1880347072],
  [0, 127303824393 / 49829197408, -318862633887 / 49829197408, 701980252875 / 199316789632],
  [0, -282668133 / 205662961, 2019193451 / 616988883, -1453857185 / 822651844],
  [0, 40617522 / 29380423, -110615467 / 29380423, 69997945 / 29380423],
];

/** The state at `s` of an interpolant written by `DP45.interpolant` at `offset`. */
export function evaluateInterpolant(
  data: ArrayLike<number>,
  offset: number,
  n: number,
  s: number,
  out: Float64Array
): void {
  for (let i = 0; i < n; i++) {
    const q = offset + n + 4 * i;
    out[i] =
      data[offset + i] + s * (data[q] + s * (data[q + 1] + s * (data[q + 2] + s * data[q + 3])));
  }
}

const SAFETY = 0.9;
const MIN_FACTOR = 0.2;
const MAX_FACTOR = 5;

/** `DP45_DENSE` flat, stage-major: `DENSE[4j + p]`. */
const DENSE = Float64Array.from(DP45_DENSE.flat());

/**
 * With `own`: the share of the picture below which a component's scale
 * falls toward its own size, so one that is merely smaller (a spinning
 * pendulum's speed beside its angle) costs no more steps.
 */
const OWN_BELOW = 0.02;
/** With `own`: the least scale, as a share of the picture's and of the largest component (rounding). */
const OWN_OF_PICTURE = 1e-13;
const OWN_OF_STATE = 1e-9;

const defaultMinStep = (t: number) => 1e-12 * Math.max(1, Math.abs(t));

/**
 * A class rather than a closure over an object literal with getters, so
 * that every stepper shares one hidden class and its property reads stay
 * monomorphic (measured: creating a stepper and running a pendulum to
 * t = 20 took 90 µs with the literal, 55 µs with the class).
 */
class Stepper implements DP45 {
  readonly n: number;
  t = 0;
  readonly y: Float64Array;
  h = 0.1;
  maxAttempts: number;
  readonly common: Float64Array;
  readonly weight: Float64Array;
  least = 0;
  t0 = 0;
  readonly y0: Float64Array;
  dt = 0;
  readonly lo: Float64Array;
  readonly hi: Float64Array;
  attempts = 0;
  evals = 0;
  private readonly derivative: Derivative;
  private readonly rtol: number;
  private readonly floor: number;
  private readonly pooled: number;
  private readonly own: boolean;
  private readonly minStep: (t: number) => number;
  private readonly y1: Float64Array;
  private readonly w: Float64Array;
  // Stages k1…k7; after a step, k1 of the next is k7 of this one (FSAL).
  private readonly k: Float64Array[];
  // The last accepted step's stages, for its interpolant: `kd[j * n + i]`.
  private readonly kd: Float64Array;

  constructor(n: number, derivative: Derivative, options: DP45Options) {
    this.n = n;
    this.derivative = derivative;
    this.rtol = options.rtol ?? 1e-6;
    this.floor = options.floor ?? 1e-12;
    this.pooled = Math.min(n, options.pooled ?? 0);
    this.own = options.own ?? false;
    this.common = new Float64Array(n);
    this.weight = new Float64Array(n).fill(1);
    this.minStep = options.minStep ?? defaultMinStep;
    this.maxAttempts = options.maxAttempts ?? 8192;
    this.y = new Float64Array(n);
    this.y0 = new Float64Array(n);
    this.y1 = new Float64Array(n);
    this.w = new Float64Array(n);
    this.lo = new Float64Array(n);
    this.hi = new Float64Array(n);
    this.k = Array.from({ length: 7 }, () => new Float64Array(n));
    this.kd = new Float64Array(7 * n);
  }

  get f(): Float64Array {
    return this.k[0];
  }

  private finite(v: Float64Array): boolean {
    for (let i = 0; i < this.n; i++) if (!Number.isFinite(v[i])) return false;
    return true;
  }

  private evaluate(at: number, state: Float64Array, out: Float64Array): boolean {
    this.evals++;
    this.derivative(at, state, out);
    return this.finite(out);
  }

  reset(start: number, state: ArrayLike<number>, h: number): boolean {
    const n = this.n;
    this.t = start;
    this.t0 = start;
    this.dt = 0;
    this.attempts = 0;
    this.evals = 0;
    this.h = h;
    this.least = 0;
    for (let i = 0; i < n; i++) {
      this.y[i] = state[i];
      this.y0[i] = state[i];
      this.lo[i] = state[i];
      this.hi[i] = state[i];
    }
    this.kd.fill(0);
    return this.finite(this.y) && this.evaluate(start, this.y, this.k[0]);
  }

  step(tEnd: number): StepStatus {
    const { n, y, y1, w, lo, hi, rtol, floor, pooled, common, weight, own, least } = this;
    const [k1, k2, k3, k4, k5, k6, k7] = this.k;
    let h = this.h;
    let rejectedForNaN = false;
    let grow = true;
    for (;;) {
      if (this.attempts >= this.maxAttempts) return 'cap';
      const t = this.t;
      // Never past the end; land on it exactly.
      const left = tEnd - t;
      const last = Math.abs(h) >= Math.abs(left);
      if (last) h = left;
      if (Math.abs(h) < this.minStep(t)) {
        this.h = h;
        return rejectedForNaN ? 'undefined' : 'underflow';
      }
      this.attempts++;
      let ok = true;
      for (let i = 0; i < n; i++) w[i] = y[i] + h * A21 * k1[i];
      ok = this.evaluate(t + C2 * h, w, k2);
      if (ok) {
        for (let i = 0; i < n; i++) w[i] = y[i] + h * (A31 * k1[i] + A32 * k2[i]);
        ok = this.evaluate(t + C3 * h, w, k3);
      }
      if (ok) {
        for (let i = 0; i < n; i++) w[i] = y[i] + h * (A41 * k1[i] + A42 * k2[i] + A43 * k3[i]);
        ok = this.evaluate(t + C4 * h, w, k4);
      }
      if (ok) {
        for (let i = 0; i < n; i++) {
          w[i] = y[i] + h * (A51 * k1[i] + A52 * k2[i] + A53 * k3[i] + A54 * k4[i]);
        }
        ok = this.evaluate(t + C5 * h, w, k5);
      }
      if (ok) {
        for (let i = 0; i < n; i++) {
          w[i] = y[i] + h * (A61 * k1[i] + A62 * k2[i] + A63 * k3[i] + A64 * k4[i] + A65 * k5[i]);
        }
        ok = this.evaluate(t + h, w, k6);
      }
      const tNext = last ? tEnd : t + h;
      if (ok) {
        for (let i = 0; i < n; i++) {
          y1[i] = y[i] + h * (B1 * k1[i] + B3 * k3[i] + B4 * k4[i] + B5 * k5[i] + B6 * k6[i]);
        }
        ok = this.finite(y1) && this.evaluate(tNext, y1, k7);
      }
      if (!ok) {
        // A stage left the field's domain: try half the step.
        rejectedForNaN = true;
        grow = false;
        h *= 0.5;
        continue;
      }
      // The extents with the trial state in the box, so a first step from
      // a single point already has a scale.
      let pool = 0;
      for (let i = 0; i < pooled; i++) {
        pool = Math.max(pool, Math.max(hi[i], y1[i]) - Math.min(lo[i], y1[i]));
      }
      let largest = 0;
      if (own) for (let i = 0; i < n; i++) largest = Math.max(largest, Math.abs(y[i]));
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const e = h * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
        const extent = Math.max(hi[i], y1[i]) - Math.min(lo[i], y1[i]);
        const self = Math.max(Math.abs(y[i]), Math.abs(y1[i]));
        const picture = Math.max(i < pooled ? pool : 0, common[i]);
        const drawn =
          own && picture > 0
            ? Math.min(
                picture,
                Math.max(
                  self,
                  (self * self) / (OWN_BELOW * OWN_BELOW * picture),
                  OWN_OF_PICTURE * picture,
                  OWN_OF_STATE * largest
                )
              )
            : picture;
        const scale = rtol * Math.max(extent, drawn, weight[i] * self, own ? 1e-300 : floor, least);
        const r = e / scale;
        sum += r * r;
      }
      const err = Math.sqrt(sum / n);
      if (!(err <= 1)) {
        rejectedForNaN = false;
        grow = false;
        h *= Number.isFinite(err) ? Math.max(MIN_FACTOR, SAFETY * err ** -0.2) : MIN_FACTOR;
        continue;
      }
      // Accepted: keep this step's stages for its interpolant.
      // Loops, not `TypedArray.set`: for a few numbers its call costs many
      // times the copy, and this runs every step (ticket 2849).
      const { kd, y0 } = this;
      for (let i = 0; i < n; i++) {
        kd[i] = k1[i];
        kd[n + i] = k2[i];
        kd[2 * n + i] = k3[i];
        kd[3 * n + i] = k4[i];
        kd[4 * n + i] = k5[i];
        kd[5 * n + i] = k6[i];
        kd[6 * n + i] = k7[i];
        y0[i] = y[i];
        y[i] = y1[i];
        k1[i] = k7[i];
      }
      this.t0 = t;
      this.dt = tNext - t;
      this.t = tNext;
      for (let i = 0; i < n; i++) {
        if (y[i] < lo[i]) lo[i] = y[i];
        if (y[i] > hi[i]) hi[i] = y[i];
      }
      const factor = err === 0 ? MAX_FACTOR : SAFETY * err ** -0.2;
      const clamped = Math.min(grow ? MAX_FACTOR : 1, Math.max(MIN_FACTOR, factor));
      this.h = h * clamped;
      return 'accepted';
    }
  }

  interpolant(out: Float64Array, offset = 0): void {
    const { n, kd, dt, y0 } = this;
    for (let i = 0; i < n; i++) {
      out[offset + i] = y0[i];
      const a = kd[i];
      const c = kd[2 * n + i];
      const d = kd[3 * n + i];
      const e = kd[4 * n + i];
      const f = kd[5 * n + i];
      const g = kd[6 * n + i];
      const at = offset + n + 4 * i;
      // The second stage has no weight.
      for (let p = 0; p < 4; p++) {
        out[at + p] =
          dt *
          (a * DENSE[p] +
            c * DENSE[8 + p] +
            d * DENSE[12 + p] +
            e * DENSE[16 + p] +
            f * DENSE[20 + p] +
            g * DENSE[24 + p]);
      }
    }
  }

  dense(s: number, out: Float64Array): void {
    const { n, kd, dt, y0 } = this;
    for (let i = 0; i < n; i++) {
      let acc = 0;
      let sp = 1;
      for (let p = 0; p < 4; p++) {
        sp *= s;
        let q = 0;
        for (let j = 0; j < 7; j++) q += kd[j * n + i] * DENSE[4 * j + p];
        acc += sp * q;
      }
      out[i] = y0[i] + dt * acc;
    }
  }
}

export function createDP45(n: number, derivative: Derivative, options: DP45Options = {}): DP45 {
  return new Stepper(n, derivative, options);
}
