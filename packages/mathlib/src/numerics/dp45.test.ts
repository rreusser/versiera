/**
 * Ticket 1071: the Dormand–Prince 5(4) stepper against exact solutions.
 * Imports only the numerics module.
 */

import test from 'tape';
import { createDP45, DP45_DENSE, evaluateInterpolant } from './dp45.js';

const RIGHT = [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84, 0];

test('dp45: the continuous extension ends on the fifth-order step', t => {
  DP45_DENSE.forEach((row, j) => {
    const sum = row[0] + row[1] + row[2] + row[3];
    t.ok(Math.abs(sum - RIGHT[j]) < 1e-15, `row ${j} sums to b${j + 1}`);
  });
  t.end();
});

/** Runs to `tEnd`, returning the stepper and every accepted step's interpolant. */
function run(
  f: (t: number, y: Float64Array, out: Float64Array) => void,
  y0: number[],
  tEnd: number,
  h = 0.1
) {
  const s = createDP45(y0.length, f);
  t0ok(s.reset(0, y0, Math.sign(tEnd) * h));
  const steps: { t0: number; dt: number; data: Float64Array }[] = [];
  let status = 'accepted';
  while (s.t !== tEnd) {
    status = s.step(tEnd);
    if (status !== 'accepted') break;
    const data = new Float64Array(5 * y0.length);
    s.interpolant(data);
    steps.push({ t0: s.t0, dt: s.dt, data });
  }
  return { s, steps, status };
}
function t0ok(v: boolean) {
  if (!v) throw new Error('reset failed');
}

test('dp45: (-y, x) from (1, 0) is the unit circle, both directions', t => {
  const rot = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = -y[1];
    o[1] = y[0];
  };
  for (const T of [2 * Math.PI, -2 * Math.PI, 20]) {
    const { s, steps } = run(rot, [1, 0], T);
    t.equal(s.t, T, `lands on ${T.toFixed(3)} exactly`);
    let worst = Math.hypot(s.y[0] - Math.cos(T), s.y[1] - Math.sin(T));
    const out = new Float64Array(2);
    for (const st of steps) {
      for (const u of [0.25, 0.5, 0.75]) {
        evaluateInterpolant(st.data, 0, 2, u, out);
        const tt = st.t0 + u * st.dt;
        worst = Math.max(worst, Math.hypot(out[0] - Math.cos(tt), out[1] - Math.sin(tt)));
      }
    }
    // Global error: about 10⁻⁶ of the extent (2) per turn, the tolerance
    // accumulated over a turn's ~26 steps (measured: 2.3e-6 after one
    // turn, 1.0e-5 after 3.2 turns, the dense output as good as the steps).
    const turns = Math.max(1, Math.abs(T) / (2 * Math.PI));
    t.ok(
      worst < 2e-6 * 2 * turns,
      `within 2e-6 of the extent per turn, dense included (${worst.toExponential(2)}) to ${T.toFixed(2)}`
    );
  }
  t.end();
});

test('dp45: (x, -y) is (e^t, e^-t)', t => {
  const { s } = run(
    (_t, y, o) => {
      o[0] = y[0];
      o[1] = -y[1];
    },
    [1, 1],
    5
  );
  t.ok(Math.abs(s.y[0] / Math.exp(5) - 1) < 1e-5, `x(5) = e^5 (${s.y[0]})`);
  t.ok(Math.abs(s.y[1] - Math.exp(-5)) < 1e-6 * Math.exp(5), `y(5) = e^-5 (${s.y[1]})`);
  t.end();
});

test('dp45: x² blows up near t = 1 (underflow)', t => {
  const { s, status } = run(
    (_t, y, o) => {
      o[0] = y[0] * y[0];
    },
    [1],
    3
  );
  t.equal(status, 'underflow');
  t.ok(Math.abs(s.t - 1) < 1e-4, `stops near t = 1 (${s.t})`);
  t.end();
});

test('dp45: a derivative undefined past x = 1 stops there', t => {
  const { s, status } = run(
    (_t, y, o) => {
      o[0] = 1;
      o[1] = Math.sqrt(1 - y[0]);
    },
    [0, 0],
    3
  );
  t.equal(status, 'undefined');
  t.ok(Math.abs(s.y[0] - 1) < 1e-6, `stops at x = 1 (${s.y[0]})`);
  t.end();
});

test('dp45: an equilibrium accepts every step and grows it', t => {
  const s = createDP45(2, (_t, _y, o) => {
    o[0] = 0;
    o[1] = 0;
  });
  s.reset(0, [0, 0], 0.1);
  s.step(1000);
  s.step(1000);
  t.ok(s.h >= 2.5, 'the step grows ×5');
  t.equal(s.y[0], 0);
  t.end();
});

test('dp45: the attempt cap', t => {
  const s = createDP45(
    1,
    (_t, y, o) => {
      o[0] = y[0];
    },
    { maxAttempts: 3 }
  );
  s.reset(0, [1], 0.01);
  let status = 'accepted';
  while (status === 'accepted') status = s.step(100);
  t.equal(status, 'cap');
  t.equal(s.attempts, 3);
  t.end();
});
