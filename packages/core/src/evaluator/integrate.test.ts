/**
 * Ticket 1071: trajectories against exact solutions (D46 V2–V6).
 */

import test from 'tape';
import { evaluateInterpolant } from '@versiera/mathlib/numerics';
import { FLOW_MAX_STEPS, integrateTrajectory } from './integrate.js';

const rotation = (_t: number, y: Float64Array, o: Float64Array) => {
  o[0] = -y[1];
  o[1] = y[0];
};

test('integrate: (-y, x) from (1, 0) is the unit circle, both directions', t => {
  const r = integrateTrajectory(rotation, [1, 0], [-Math.PI, 2 * Math.PI]);
  t.deepEqual(
    r.stops.map(s => s.reason),
    ['end', 'end'],
    'both directions reach their ends'
  );
  t.equal(r.ts[0], -Math.PI, 'the first vertex is at the range start');
  t.equal(r.ts[r.ts.length - 1], 2 * Math.PI, 'the last at its end');
  let increasing = true;
  let worst = 0;
  let worstRadius = 0;
  for (let k = 0; k < r.ts.length; k++) {
    if (k > 0 && !(r.ts[k] > r.ts[k - 1])) increasing = false;
    worst = Math.max(worst, Math.hypot(r.xs[k] - Math.cos(r.ts[k]), r.ys[k] - Math.sin(r.ts[k])));
    worstRadius = Math.max(worstRadius, Math.abs(Math.hypot(r.xs[k], r.ys[k]) - 1));
  }
  t.ok(increasing, 'one polyline in increasing t');
  t.ok(worstRadius < 3e-6, `on the circle to ${worstRadius.toExponential(2)}`);
  t.ok(worst < 5e-6, `at the right place to ${worst.toExponential(2)}`);
  // V5: 0.25 px of sagitta at 1000 px across the extent (2).
  let sag = 0;
  for (let k = 1; k < r.ts.length; k++) {
    const dt = r.ts[k] - r.ts[k - 1];
    sag = Math.max(sag, 1 - Math.cos(dt / 2));
  }
  t.ok(sag * 500 < 0.26, `chords within a quarter pixel (${(sag * 500).toFixed(3)} px)`);
  t.ok(r.evals < 400, `${r.evals} evaluations`);
  t.end();
});

test('integrate: (x, -y) is (e^t, e^-t)', t => {
  const r = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[0];
      o[1] = -y[1];
    },
    [1, 1],
    [-2, 3]
  );
  let worst = 0;
  for (let k = 0; k < r.ts.length; k++) {
    const T = r.ts[k];
    worst = Math.max(
      worst,
      Math.abs(r.xs[k] / Math.exp(T) - 1),
      Math.abs(r.ys[k] / Math.exp(-T) - 1)
    );
  }
  t.ok(worst < 1e-5, `relative error ${worst.toExponential(2)}`);
  t.end();
});

test('integrate: (x^2, 1) blows up near t = 1', t => {
  const r = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[0] * y[0];
      o[1] = 1;
    },
    [1, 0],
    [0, 3]
  );
  const stop = r.stops[0];
  t.equal(stop.reason, 'blow-up');
  t.ok(Math.abs(stop.t - 1) < 1e-4, `near t = 1 (${stop.t})`);
  t.ok(r.ts[r.ts.length - 1] <= stop.t, 'drawn to there');
  t.end();
});

test('integrate: a start on an equilibrium draws one point', t => {
  const r = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[1];
      o[1] = -Math.sin(y[0]);
    },
    [0, 0],
    [-5, 60]
  );
  t.deepEqual([r.xs, r.ys], [[0], [0]], 'one point');
  t.deepEqual(
    r.stops.map(s => s.reason),
    ['rest', 'rest']
  );
  t.ok(r.evals <= 2, `${r.evals} evaluations`);
  t.end();
});

test('integrate: a damped spiral stops at rest', t => {
  const r = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[1];
      o[1] = -Math.sin(y[0]) - 0.25 * y[1];
    },
    [1.5, 1.2],
    [0, 1000]
  );
  t.equal(r.stops[0].reason, 'rest');
  // Ticket 1180: rest comes from the sink's linear model as soon as the
  // remaining motion is below 1/16 px (≈ 2e-4 here), not after the state
  // has hovered at the tolerance's level until near the end.
  t.ok(r.stops[0].t < 150, `at rest by t = ${r.stops[0].t.toFixed(1)}`);
  t.ok(Math.hypot(r.stops[0].x, r.stops[0].y) < 2e-4, 'within 1/16 px of the sink');
  t.ok(r.evals < 1000, `${r.evals} evaluations`);
  t.end();
});

test('integrate: a weakly damped spiral keeps decaying to rest (ticket 1280)', t => {
  // Near the imaginary axis DP45 amplifies a step past |hλ| ≈ 1; with
  // damping 0.02 the error controller used to grow the step until the
  // amplification was 1, and the state hovered at 1.56e-4 (0.57 of 1/16 px,
  // the bound twice that) from t ≈ 1000 to the end of the range.
  const pendulum = (damping: number) => (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = y[1];
    o[1] = -Math.sin(y[0]) - damping * y[1];
  };
  const r = integrateTrajectory(pendulum(0.02), [1.5, 1.2], [0, 3000]);
  t.equal(r.stops[0].reason, 'rest');
  // The true state is within 1/16 px (2.7e-4 at extent 4.38) of the sink
  // from t ≈ 900, and the bound (about twice the distance) from t ≈ 950.
  t.ok(r.stops[0].t < 1200, `at rest by t = ${r.stops[0].t.toFixed(1)}`);
  t.ok(Math.hypot(r.stops[0].x, r.stops[0].y) < 1.4e-4, 'within half of 1/16 px of the sink');
  t.ok(r.evals < 10000, `${r.evals} evaluations (15 403 when it hovered)`);
  // Past the old hover (1.56e-4) it keeps decaying, at no less than half
  // the true rate e^{−t/100}: over 70 time units, by e^{−0.35} ≈ 0.70.
  const at = integrateTrajectory(pendulum(0.02), [1.5, 1.2], [0, 3000], { times: [1000, 1070] });
  const [a0, a1] = [0, 1].map(i => Math.hypot(at.at!.xs[i], at.at!.ys[i]));
  t.ok(
    a0 < 2e-4 && a1 / a0 < 0.75,
    `|state| ${a0.toExponential(2)} -> ${a1.toExponential(2)} from t = 1000 to 1070`
  );
  // Weaker still: it took the whole range, and now rests.
  const weak = integrateTrajectory(pendulum(0.01), [1.5, 1.2], [0, 5000]);
  t.equal(weak.stops[0].reason, 'rest', `damping 0.01 rests at t = ${weak.stops[0].t.toFixed(0)}`);
  t.end();
});

test('integrate: a spiral far from the origin comes to rest within a pixel of its sink (ticket 2561)', t => {
  // The tolerance used to be relative to |state| ≈ 14 rather than to the
  // drawing's extent 0.02, so this spiral hovered 4.0e-4 (20 px) from its
  // sink, where the true distance at t = 1000 is 4.5e-7.
  const far = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = -(y[1] - 10) - 0.01 * (y[0] - 10);
    o[1] = y[0] - 10 - 0.01 * (y[1] - 10);
  };
  const r = integrateTrajectory(far, [10.01, 10], [0, 5000]);
  const s = r.stops[0];
  const extent = Math.max(
    Math.max(...r.xs) - Math.min(...r.xs),
    Math.max(...r.ys) - Math.min(...r.ys)
  );
  const px = (Math.hypot(s.x - 10, s.y - 10) / extent) * 1000;
  t.equal(s.reason, 'rest', `at rest at t = ${s.t.toFixed(0)}`);
  t.ok(px < 1, `${px.toFixed(3)} px from the sink at 1000 px across its extent`);
  const at = integrateTrajectory(far, [10.01, 10], [0, 0], { times: [1000] }).at!;
  const d = Math.hypot(at.xs[0] - 10, at.ys[0] - 10);
  t.ok((d / extent) * 1000 < 1, `|y(1000) − y*| = ${d.toExponential(2)} (true 4.5e-7)`);
  t.end();
});

test('integrate: at rest near a sink, and not elsewhere (ticket 1180)', t => {
  // An overdamped node: the secants still resolve the Jacobian.
  const node = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[1];
      o[1] = -y[0] - 3 * y[1];
    },
    [1.5, 1.2],
    [0, 1000]
  );
  t.equal(node.stops[0].reason, 'rest');
  t.ok(node.stops[0].t < 100, `a node rests at t = ${node.stops[0].t.toFixed(1)}`);
  // Backward in time the sink is a source: it runs to the range's end.
  const back = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[1];
      o[1] = -Math.sin(y[0]) - 0.25 * y[1];
    },
    [1e-3, 0],
    [-20, 0]
  );
  t.equal(back.stops[0].reason, 'end', 'a sink backward is a source');
  // A forced field whose state is small but whose equilibrium moves.
  const forced = integrateTrajectory(
    (time, y, o) => {
      o[0] = y[1];
      o[1] = -y[0] - 0.5 * y[1] + 1e-3 * Math.cos(time);
    },
    [1, 0],
    [0, 1000]
  );
  t.equal(forced.stops[0].reason, 'end', 'a forced oscillation is not at rest');
  // A slow drift beside a fast decay: it moves a visible amount in the end.
  const drift = integrateTrajectory(
    (_t, y, o) => {
      o[0] = 1e-6;
      o[1] = -y[1];
    },
    [0, 1],
    [0, 1000]
  );
  t.ok(
    drift.stops[0].t > 900,
    `a slow drift runs until it can't move a visible amount (t = ${drift.stops[0].t.toFixed(0)})`
  );
  // An unstable focus spirals out to a limit cycle.
  const vdp = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[1];
      o[1] = (1 - y[0] * y[0]) * y[1] - y[0];
    },
    [0.1, 0],
    [0, 100]
  );
  t.equal(vdp.stops[0].reason, 'end', 'a source is not at rest');
  t.end();
});

test('integrate: (1, sqrt(1 - x)) from (0, 0) stops undefined at x = 1', t => {
  const r = integrateTrajectory(
    (_t, y, o) => {
      o[0] = 1;
      o[1] = Math.sqrt(1 - y[0]);
    },
    [0, 0],
    [0, 3]
  );
  t.equal(r.stops[0].reason, 'undefined');
  t.ok(Math.abs(r.stops[0].x - 1) < 1e-6, `at x = ${r.stops[0].x}`);
  t.ok(Math.abs(r.ys[r.ys.length - 1] - 2 / 3) < 1e-5, 'y = 2/3 there');
  t.end();
});

test('integrate: stepped times land on t exactly', t => {
  const times = [-1, 0, 0.5, 1, 2, 3];
  const r = integrateTrajectory(rotation, [1, 0], [0, 0], { times });
  t.ok(r.at, 'points at the times');
  let worst = 0;
  times.forEach((T, k) => {
    worst = Math.max(worst, Math.hypot(r.at!.xs[k] - Math.cos(T), r.at!.ys[k] - Math.sin(T)));
  });
  t.ok(worst < 5e-6, `each point where the exact solution is (${worst.toExponential(2)})`);
  t.equal(r.at!.xs[1], 1, 't = 0 is the start');
  t.end();
});

test('integrate: a forced field reads the running time', t => {
  // ẋ = cos(t), ẏ = 0: x = sin(t).
  const r = integrateTrajectory(
    (time, _y, o) => {
      o[0] = Math.cos(time);
      o[1] = 0;
    },
    [0, 0],
    [-2, 4]
  );
  let worst = 0;
  for (let k = 0; k < r.ts.length; k++)
    worst = Math.max(worst, Math.abs(r.xs[k] - Math.sin(r.ts[k])));
  t.ok(worst < 1e-5, `x = sin(t) (${worst.toExponential(2)})`);
  t.end();
});

test('integrate: a range without 0 is integrated to, not drawn', t => {
  const r = integrateTrajectory(rotation, [1, 0], [5, 6]);
  t.equal(r.ts[0], 5);
  t.equal(r.ts[r.ts.length - 1], 6);
  t.ok(Math.abs(r.xs[0] - Math.cos(5)) < 1e-5);
  t.end();
});

test('integrate: the cap and the budget', t => {
  const r = integrateTrajectory(rotation, [1, 0], [0, 1e6]);
  t.equal(r.stops[0].reason, 'cap');
  t.ok(r.stops[0].steps <= FLOW_MAX_STEPS, 'at most FLOW_MAX_STEPS attempts');
  const budget = integrateTrajectory(rotation, [1, 0], [0, 100], { maxEvals: 60 });
  t.equal(budget.stops[0].reason, 'cap');
  t.ok(budget.evals < 70, `${budget.evals} evaluations`);
  t.end();
});

test('integrate: the observer sees each accepted step, and can stop the run', t => {
  let steps = 0;
  let joined = true;
  let last = 0;
  const r = integrateTrajectory(rotation, [1, 0], [0, 10], {
    onStep: (t0, dt, data) => {
      if (t0 !== last) joined = false;
      last = t0 + dt;
      steps++;
      // Stop where y first crosses 0 downward: between t0 and t0 + dt.
      const s = new Float64Array(2);
      evaluateInterpolant(data, 0, 2, 1, s);
      return s[1] < 0 ? { stop: 'section' } : undefined;
    },
  });
  t.ok(joined && steps > 3, `${steps} steps, each starting where the last ended`);
  t.equal(r.stops[0].reason, 'section', 'a reason of its own');
  t.ok(
    r.stops[0].t > Math.PI && r.stops[0].t < Math.PI + 2,
    `stopped after t = π (${r.stops[0].t.toFixed(2)})`
  );
  t.end();
});

test('integrate: the cap and the tolerance are parameters', t => {
  const r = integrateTrajectory(rotation, [1, 0], [0, 100], { maxSteps: 10 });
  t.equal(r.stops[0].reason, 'cap');
  t.ok(r.stops[0].steps <= 10);
  const tight = integrateTrajectory(rotation, [1, 0], [0, 2 * Math.PI], { rtol: 1e-9 });
  const last = tight.xs.length - 1;
  const err = Math.hypot(tight.xs[last] - 1, tight.ys[last]);
  t.ok(err < 1e-8, `1e-9 holds a turn to ${err.toExponential(2)}`);
  t.end();
});

/**
 * The largest distance, in pixels at `px` per unit, from the curve at
 * each chord's middle time to the chord, for chords inside `view`.
 */
function chordError(
  r: { ts: number[]; xs: number[]; ys: number[] },
  at: (ts: number[]) => { xs: number[]; ys: number[] },
  view: { x: [number, number]; y: [number, number]; px: [number, number] }
): number {
  const mids: number[] = [];
  const chords: number[] = [];
  for (let k = 0; k + 1 < r.ts.length; k++) {
    const x = (r.xs[k] + r.xs[k + 1]) / 2;
    const y = (r.ys[k] + r.ys[k + 1]) / 2;
    if (x < view.x[0] || x > view.x[1] || y < view.y[0] || y > view.y[1]) continue;
    mids.push((r.ts[k] + r.ts[k + 1]) / 2);
    chords.push(k);
  }
  const exact = at(mids);
  let worst = 0;
  const [px, py] = view.px;
  chords.forEach((k, i) => {
    const ax = r.xs[k] * px;
    const ay = r.ys[k] * py;
    const bx = r.xs[k + 1] * px - ax;
    const by = r.ys[k + 1] * py - ay;
    const cx = exact.xs[i] * px - ax;
    const cy = exact.ys[i] * py - ay;
    const len = bx * bx + by * by;
    const s = len > 0 ? Math.max(0, Math.min(1, (cx * bx + cy * by) / len)) : 0;
    worst = Math.max(worst, Math.hypot(cx - s * bx, cy - s * by));
  });
  return worst;
}

test('integrate: the visible part of a curve far larger than the view is dense (ticket 1242)', t => {
  // flow-blow-up: x = 1/(2 − t), y = t − 2, extent ~1e11 at the stop; its
  // fixture's view is 12 × 3 units on a 633 × 483 px plot.
  const blow = integrateTrajectory(
    (_t, y, o) => {
      o[0] = y[0] * y[0];
      o[1] = 1;
    },
    [0.5, -2],
    [0, 4]
  );
  t.equal(blow.stops[0].reason, 'blow-up');
  const exact = (ts: number[]) => ({ xs: ts.map(T => 1 / (2 - T)), ys: ts.map(T => T - 2) });
  const fixture = { x: [-1, 11] as [number, number], y: [-2.4, 0.6] as [number, number] };
  const err = chordError(blow, exact, { ...fixture, px: [633 / 12, 483 / 3] });
  t.ok(
    err < 0.25,
    `within a quarter pixel of x = 1/(2 − t) in the fixture's view (${err.toFixed(3)} px)`
  );
  const near = blow.ts.filter(T => T < 1.5).length;
  t.ok(near > 25, `${near} vertices before t = 1.5, not the step endpoints alone`);

  // damped-pendulum at c = 0 from (−5, 2.5): over the top to θ ≈ 183, 25
  // views wide; the example's view is 15.2 × 7.6 on 633 × 483 px.
  const pendulum = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = y[1];
    o[1] = -Math.sin(y[0]);
  };
  const over = integrateTrajectory(pendulum, [-5, 2.5], [0, 80]);
  t.ok(over.xs[over.xs.length - 1] > 150, 'it runs far out of the view');
  const dense = (ts: number[]) => {
    const r = integrateTrajectory(pendulum, [-5, 2.5], [0, 0], { times: ts });
    return r.at!;
  };
  const dips = chordError(over, dense, {
    x: [-7.6, 7.6],
    y: [-3.8, 3.8],
    px: [633 / 15.2, 483 / 7.6],
  });
  t.ok(dips < 0.5, `its dips are smooth in the view (${dips.toFixed(3)} px)`);
  t.end();
});

test('integrate: a curve that fits the view keeps its vertex count (ticket 1242)', t => {
  // D46's measured table, before ticket 1242: 321, 249, 164 vertices.
  const damped = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = y[1];
    o[1] = -Math.sin(y[0]) - 0.25 * y[1];
  };
  const cases: [readonly [number, number], readonly [number, number], number][] = [
    [[1.5, 1.2], [0, 60], 321],
    [[-6.5, 2.8], [0, 60], 249],
    [[0.5, 0], [-12, 0], 164],
  ];
  for (const [start, range, before] of cases) {
    const n = integrateTrajectory(damped, start, range).ts.length;
    // Each axis is measured against the curve's own extent along it,
    // which costs these curves 10 to 20 % (352, 300, 185).
    t.ok(n <= before * 1.25, `from (${start}) over [${range}]: ${n} vertices (was ${before})`);
  }
  t.end();
});

test('integrate: a curve far wider than tall is smooth along its short axis', t => {
  // (40 sin t, cos t): 80 wide and 2 tall. Measured against the wider
  // extent alone, the chords missed the curve by pixels in a view that
  // fits it, and its turning points drew as corners.
  const wide = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = 40 * y[1];
    o[1] = -y[0] / 40;
  };
  const r = integrateTrajectory(wide, [0, 1], [0, 2 * Math.PI]);
  let worst = 0;
  for (let k = 1; k < r.ts.length; k++) {
    const tm = (r.ts[k - 1] + r.ts[k]) / 2;
    const dx = ((r.xs[k - 1] + r.xs[k]) / 2 - 40 * Math.sin(tm)) * (1000 / 80);
    const dy = ((r.ys[k - 1] + r.ys[k]) / 2 - Math.cos(tm)) * (1000 / 2);
    worst = Math.max(worst, Math.hypot(dx, dy));
  }
  t.ok(worst < 0.5, `chords stay within half a pixel of the curve (${worst.toFixed(3)} px)`);
  t.end();
});

test('1347: a state of four components integrates; vertices follow the drawn projection', t => {
  // Two independent oscillators: (q1, q2, p1, p2)' = (p1, p2, -q1, -4 q2).
  const field = (_t: number, y: Float64Array, o: Float64Array) => {
    o[0] = y[2];
    o[1] = y[3];
    o[2] = -y[0];
    o[3] = -4 * y[1];
  };
  const r = integrateTrajectory(field, [1, 0.5, 0, 0], [0, 0], { times: [1, 2] });
  const s = r.at!.states!;
  t.ok(Math.abs(s[0][0] - Math.cos(1)) < 1e-5, 'q1(1) = cos 1');
  t.ok(Math.abs(s[1][1] - 0.5 * Math.cos(4)) < 1e-5, 'q2(2) = cos(4) / 2');
  // Drawn: (t, q1), the angle against time. The state rests nowhere, but
  // a projection that reads the time must not stop at rest anyway.
  const drawn = integrateTrajectory(field, [1, 0.5, 0, 0], [0, 10], {
    project: (tau, y, out) => {
      out[0] = tau;
      out[1] = y[0];
    },
    rest: false,
  });
  t.equal(drawn.ts[drawn.ts.length - 1], 10, 'reaches the end');
  t.deepEqual(drawn.xs, drawn.ts, 'x is the time');
  const worst = drawn.ts.reduce(
    (m, tau, k) => Math.max(m, Math.abs(drawn.ys[k] - Math.cos(tau))),
    0
  );
  t.ok(worst < 1e-4, `y is q1 at each vertex (worst ${worst.toExponential(1)})`);
  t.ok(drawn.ts.length > 20, `vertices from the steps' sagitta (${drawn.ts.length})`);
  t.end();
});

test('integrate: a run that comes within a step of its target ends there (ticket 2222)', t => {
  // A forced Duffing oscillator carrying its time as a third component:
  // these targets used to stop as `rest` a few thousandths short.
  for (const T of [55.514, 67.278, 69.527, 77.658]) {
    const r = integrateTrajectory(
      (_t, y, o) => {
        o[0] = y[1];
        o[1] = -0.3 * y[1] + y[0] - y[0] ** 3 + 0.5 * Math.cos(1.2 * y[2]);
        o[2] = 1;
      },
      [1, 0, 0],
      [0, T]
    );
    t.equal(r.stops[0].reason, 'end', `T = ${T}: end`);
    t.equal(r.stops[0].t, T, `T = ${T}: at T`);
  }
  t.end();
});

/** u' = f(u), with u drawn against t, as `(t, flow(f, u0, t))` is. */
const graph = (f: (u: number) => number, u0: number, end: number) =>
  integrateTrajectory(
    (_t, s, o) => {
      o[0] = f(s[0]);
      o[1] = 0;
    },
    [u0, 0],
    [0, end],
    {
      project: (t, s, o) => {
        o[0] = t;
        o[1] = s[0];
      },
    }
  );

test('2593: a state that starts tiny grows at the right time', t => {
  for (const u0 of [1e-6, 1e-9, 1e-12]) {
    const r = graph(u => u, u0, -Math.log(u0));
    const end = r.ys[r.ys.length - 1];
    t.ok(Math.abs(end - 1) < 1e-4, `u' = u from ${u0} to 1: ${end}`);
    t.ok(r.stops[0].steps < 200, `in ${r.stops[0].steps} steps`);
  }
  const r = graph(u => u * (1 - u), 1e-12, 40);
  let worst = 0;
  r.ts.forEach((s, i) => {
    worst = Math.max(worst, Math.abs(r.ys[i] - 1 / (1 + (1e12 - 1) * Math.exp(-s))));
  });
  t.ok(worst < 1e-4, `the sigmoid from 1e-12, to ${worst.toExponential(1)}`);
  t.end();
});

test('2593: a flow that leaves a saddle is not at rest there', t => {
  const r = integrateTrajectory(
    (_t, s, o) => {
      o[0] = -s[0];
      o[1] = s[1];
    },
    [1, 1e-12],
    [0, 12 * Math.LN10]
  );
  t.equal(r.stops[0].reason, 'end');
  const y = r.ys[r.ys.length - 1];
  t.ok(Math.abs(y - 1) < 1e-3, `y ends at ${y}, true 1`);
  t.end();
});

test('2593: a start on a jump of the field is not a blow-up', t => {
  const r = integrateTrajectory(
    (_t, s, o) => {
      o[0] = s[1];
      o[1] = -s[0] - 0.2 * Math.sign(s[1]);
    },
    [1, 0],
    [0, 20]
  );
  t.equal(r.stops[0].reason, 'rest', 'friction stops it in the end');
  // Dry friction takes 0.4 off the amplitude each half turn: 1, -0.6, 0.2.
  const p = new Float64Array(2);
  r.pointAt!(Math.PI, p);
  t.ok(Math.hypot(p[0] + 0.6, p[1]) < 1e-3, `half a turn on: ${p[0].toFixed(5)}, true -0.6`);
  r.pointAt!(2 * Math.PI - 1e-3, p);
  t.ok(Math.abs(p[0] - 0.2) < 1e-2, `a turn on: ${p[0].toFixed(5)}, true 0.2`);
  t.ok(r.stops[0].steps < FLOW_MAX_STEPS / 4, `${r.stops[0].steps} steps`);
  // A field that does blow up at once still says so.
  const bad = integrateTrajectory(
    (tau, _s, o) => {
      o[0] = tau === 0 ? 1 : 1 / tau;
      o[1] = 0;
    },
    [0, 0],
    [0, 1]
  );
  t.notEqual(bad.stops[0].reason, 'end', `1/t from 0: ${bad.stops[0].reason}`);
  t.end();
});

test('2849: a trajectory read at very many times', t => {
  const times = Array.from({ length: 300000 }, (_, k) => k / 100000 - 1);
  const r = integrateTrajectory(
    (_t, s, o) => {
      o[0] = -s[1];
      o[1] = s[0];
    },
    [1, 0],
    [0, 0],
    { times }
  );
  t.equal(r.at?.xs.length, times.length, 'a point at each');
  t.ok(Math.abs(r.at!.xs[0] - Math.cos(1)) < 1e-4, 'the first, before 0');
  t.ok(Math.abs(r.at!.ys[times.length - 1] - Math.sin(times.at(-1)!)) < 1e-4, 'and the last');
  t.end();
});
