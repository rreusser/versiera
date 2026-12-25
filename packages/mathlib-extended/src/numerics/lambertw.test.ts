/**
 * The Lambert W kernels in f64 (ticket 1104), against mpmath's values at
 * 40 digits (`lambertw-reference.json`, from
 * `scripts/lambertw-reference.py`), and against the defining equation.
 *
 * Near the branch point W is a square root of z + 1/e, so a relative
 * error of ε in the input moves W by about ε/|1 + W|; the table's worst
 * points are there, at 1e-4 from −1/e, and the bound allows for it.
 */

import test from 'tape';
import { EINV_HI, lambertW0, lambertWComplex, lambertWm1 } from './lambertw.js';
import reference from './lambertw-reference.json' with { type: 'json' };

type Row = number[];

function worstReal(f: (x: number) => number, rows: Row[]): [number, number] {
  let worst = 0;
  let at = NaN;
  for (const [x, w] of rows) {
    const e = Math.abs(f(x) - w) / Math.abs(w || 1e-300);
    if (!(e <= worst)) [worst, at] = [e, x];
  }
  return [worst, at];
}

function worstComplex(k: 0 | -1, rows: Row[]): [number, number[]] {
  let worst = 0;
  let at: number[] = [];
  for (const [x, y, wr, wi] of rows) {
    const [a, b] = lambertWComplex(x, y, k);
    const e = Math.hypot(a - wr, b - wi) / Math.hypot(wr, wi);
    if (!(e <= worst)) [worst, at] = [e, [x, y]];
  }
  return [worst, at];
}

test('Lambert W, real kernels: mpmath', t => {
  const [w0, at0] = worstReal(lambertW0, reference.real.w0);
  t.ok(
    w0 < 4e-15,
    `W₀: ${reference.real.w0.length} points, worst ${w0.toExponential(2)} at ${at0}`
  );
  const [wm1, at1] = worstReal(lambertWm1, reference.real.wm1);
  t.ok(
    wm1 < 4e-15,
    `W₋₁: ${reference.real.wm1.length} points, worst ${wm1.toExponential(2)} at ${at1}`
  );
  t.end();
});

test('Lambert W, real kernels: special values and the domain', t => {
  t.equal(lambertW0(0), 0, 'W₀(0) = 0');
  t.equal(lambertW0(-0), -0, 'W₀(−0) = −0');
  t.equal(lambertW0(-EINV_HI), -1, 'W₀ at the f64 −1/e is −1');
  t.equal(lambertWm1(-EINV_HI), -1, 'W₋₁ at the f64 −1/e is −1');
  t.ok(Math.abs(lambertW0(Math.E) - 1) < 1e-16, 'W₀(e) = 1');
  t.ok(Math.abs(lambertWm1(-2 * Math.exp(-2)) + 2) < 1e-15, 'W₋₁(−2/e²) = −2');
  t.equal(lambertW0(Infinity), Infinity, 'W₀(∞) = ∞');
  t.equal(lambertWm1(0), -Infinity, 'W₋₁(0) = −∞');
  for (const x of [-0.37, -1, -Infinity, NaN]) t.ok(Number.isNaN(lambertW0(x)), `W₀(${x}) is NaN`);
  for (const x of [-0.37, 1e-300, 1, NaN]) t.ok(Number.isNaN(lambertWm1(x)), `W₋₁(${x}) is NaN`);
  let worst = 0;
  for (let i = 0; i <= 4000; i++) {
    const x = -0.3678 + Math.exp(i / 100 - 20);
    const w = lambertW0(x);
    worst = Math.max(worst, Math.abs(w * Math.exp(w) - x) / Math.abs(x));
    if (x < 0) {
      const v = lambertWm1(x);
      worst = Math.max(worst, Math.abs(v * Math.exp(v) - x) / Math.abs(x));
    }
  }
  t.ok(worst < 1e-14, `w e^w = x, worst ${worst.toExponential(2)}`);
  t.end();
});

test('Lambert W, complex kernel: mpmath', t => {
  const [w0, at0] = worstComplex(0, reference.complex.w0);
  t.ok(
    w0 < 4e-15,
    `W₀: ${reference.complex.w0.length} points, worst ${w0.toExponential(2)} at ${at0.join(', ')}`
  );
  const [wm1, at1] = worstComplex(-1, reference.complex.wm1);
  t.ok(
    wm1 < 4e-15,
    `W₋₁: ${reference.complex.wm1.length} points, worst ${wm1.toExponential(2)} at ${at1.join(', ')}`
  );
  t.end();
});

test('Lambert W, complex kernel: the cuts, the real axis, 0', t => {
  t.deepEqual(lambertWComplex(0, 0, 0), [0, 0], 'W₀(0) = 0');
  t.deepEqual(lambertWComplex(0, 0, -1), [-Infinity, 0], 'W₋₁(0) = −∞');
  t.deepEqual(lambertWComplex(-0.5, -0, 0), lambertWComplex(-0.5, 0, 0), 'Im z = −0 counts as +0');
  const above = lambertWComplex(-2, 1e-300, 0);
  const on = lambertWComplex(-2, 0, 0);
  t.ok(Math.hypot(above[0] - on[0], above[1] - on[1]) < 1e-15, 'W₀ on its cut is W₀ from above');
  const below = lambertWComplex(-2, -1e-300, 0);
  t.ok(Math.abs(below[1] + on[1]) < 1e-15 && on[1] > 1, 'and the value below is its conjugate');
  const m1 = lambertWComplex(-0.2, 0, -1);
  t.ok(m1[1] === 0 && Math.abs(m1[0] - lambertWm1(-0.2)) < 1e-15, 'W₋₁ is real on (−1/e, 0)');
  const m1below = lambertWComplex(-0.2, -1e-300, -1);
  t.ok(m1below[1] < -6, 'and jumps below its cut');
  let worst = 0;
  for (let i = 0; i <= 2000; i++) {
    const x = -0.3678 + i * 0.01;
    const [a, b] = lambertWComplex(x, 0, 0);
    worst = Math.max(worst, Math.abs(a - lambertW0(x)) / Math.abs(lambertW0(x) || 1), Math.abs(b));
  }
  t.ok(
    worst < 2e-15,
    `on [−1/e, 20] the complex W₀ is the real one (worst ${worst.toExponential(2)})`
  );
  t.ok(Number.isNaN(lambertWComplex(NaN, 0, 0)[0]), 'NaN in, NaN out');
  t.end();
});
