/**
 * Ticket 1347: `flow(F, p, t)` as a value (D52 §8). A flow at one time
 * (a slider) is integrated where it is read; a flow over a comprehension's
 * interval is the trajectory sweep (D46), its element a projection of
 * the state, its vertices where the integrator stepped.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput } from '../analysis/input.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import type { Evaluator } from './evaluator.js';
import { referenceKernels } from './interpret.js';
import { createFlowReader, flowState } from './flow-value.js';

const registry = composeRegistry([]);
const ctx = { registry };

const CELLS: CellInput[] = [
  { id: 'T', source: 'T := 2', slider: { min: 0, max: 10 } },
  { id: 'F', source: 'F(u, v) := (v, -sin(u))' },
];

/** The cell `c`'s outputs, by the compiled kernels and by the interpreter. */
function outputs(source: string, extra: CellInput[] = []) {
  const input = {
    cells: [...CELLS, ...extra, { id: 'c', source }],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const r = compileProgram(input, ctx);
  const { program } = analyzeAndPlan(input, ctx).value;
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  const stages = r.value.plan.stages;
  const run = (ev: Evaluator) => {
    ev.run(
      stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id),
      { ranges: {} }
    );
    return ev.run(
      stages.filter(s => 'cellId' in s && s.cellId === 'c').map(s => s.id),
      { ranges: {} }
    );
  };
  return {
    errors,
    compiled: run(createEvaluator(r.value, ctx)),
    reference: run(
      createEvaluatorFromKernels(r.value.plan, referenceKernels(r.value.plan, program, ctx))
    ),
  };
}

const close = (a: number, b: number, tol = 1e-6) =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('flow value: the state at a slider time is the trajectory’s at that time', t => {
  const curve = outputs('{ flow(F, (1, 0), t) : 0 <= t <= 2 }');
  const point = outputs('circle(flow(F, (1, 0), T), 0.1)');
  const text = outputs("text('${flow(F, (1, 0), T)[1]}', flow(F, (1, 0), T) + (0, 0.2))");
  t.deepEqual([...curve.errors, ...point.errors, ...text.errors], []);
  for (const which of ['compiled', 'reference'] as const) {
    const line = Object.values(curve[which].sets)[0];
    const end = [line.xs[line.xs.length - 1], line.ys[line.ys.length - 1]];
    const circle = Object.values(point[which].drawings)[0];
    t.ok(close(circle.values[0], end[0]), `${which}: s[0] at T = 2 is the trajectory's vertex`);
    t.ok(close(circle.values[1], end[1]), `${which}: s[1] too`);
    t.equal(circle.values[2], 0.1);
    const label = Object.values(text[which].drawings)[0];
    t.ok(close(label.values[1], end[1] + 0.2), `${which}: an expression of the state`);
  }
  t.end();
});

test('flow value: a flow from where another ended', t => {
  const twice = outputs('circle(flow(F, flow(F, (1, 0), 1), 1), 0.1)');
  const once = outputs('circle(flow(F, (1, 0), 2), 0.1)');
  t.deepEqual([...twice.errors, ...once.errors], []);
  const a = Object.values(twice.compiled.drawings)[0].values;
  const b = Object.values(once.compiled.drawings)[0].values;
  t.ok(
    close(a[0], b[0], 1e-5) && close(a[1], b[1], 1e-5),
    'flow(F, flow(F, p, 1), 1) = flow(F, p, 2)'
  );
  t.end();
});

test('flow value: one component, a library function as F', t => {
  // u' = sin(u), u(0) = 1: tan(u/2) = tan(1/2) e^t.
  const r = outputs('(flow(sin, 1, T), 0)');
  t.deepEqual(r.errors, []);
  const s = Object.values(r.compiled.sets)[0];
  t.ok(close(s.xs[0], 2 * Math.atan(Math.tan(0.5) * Math.exp(2))), 'the exact solution at T = 2');
  t.end();
});

test('flow value: four components, projected (Hénon–Heiles)', t => {
  const G = { id: 'G', source: 'G(q1, q2, p1, p2) := (p1, p2, -q1 - 2*q1*q2, -q2 - q1^2 + q2^2)' };
  const r = outputs('{ (s[0], s[1]) : 0 <= t <= 20, s := flow(G, (0, 0.1, 0.5, 0), t) }', [G]);
  t.deepEqual(r.errors, []);
  for (const which of ['compiled', 'reference'] as const) {
    const line = Object.values(r[which].sets)[0];
    t.equal(line.kind, 'lines', `${which}: a curve`);
    t.ok(line.xs.length > 50, `${which}: drawn from the dense output`);
    t.equal(line.xs[0], 0, 'starts at (q1, q2) = (0, 0.1)');
    t.equal(line.ys[0], 0.1);
    // The energy is conserved along the orbit, so the projection stays
    // inside the region it bounds: |q| < 1.
    let far = 0;
    for (let k = 0; k < line.xs.length; k++)
      far = Math.max(far, Math.hypot(line.xs[k], line.ys[k]));
    t.ok(far < 1, `${which}: bounded`);
  }
  // The same orbit by the value path: the state at t = 20.
  const end = outputs('circle((s[0], s[1]), 0.1)', [
    G,
    { id: 's', source: 's := flow(G, (0, 0.1, 0.5, 0), 20)' },
  ]);
  t.deepEqual(end.errors, []);
  const line = Object.values(r.compiled.sets)[0];
  const circle = Object.values(end.compiled.drawings)[0].values;
  t.ok(close(circle[0], line.xs[line.xs.length - 1], 1e-5), 'the curve ends at the state at 20');
  t.ok(close(circle[1], line.ys[line.ys.length - 1], 1e-5));
  t.end();
});

test('flow value: a projection reading the time keeps the integrator’s vertices', t => {
  // A stiff-ish decay: a fast transient, then nearly at rest.
  const R = { id: 'R', source: 'R(u) := -20 * u' };
  const r = outputs('{ (t, u) : 0 <= t <= 6, u := flow(R, 2, t) }', [R]);
  t.deepEqual(r.errors, []);
  const line = Object.values(r.compiled.sets)[0];
  const ts = Array.from(line.xs);
  const early = ts.filter(x => x < 0.3).length;
  const late = ts.filter(x => x > 3 && x < 3.3).length;
  t.ok(
    early > 2 * Math.max(1, late),
    `more vertices in the transient (${early}) than later (${late})`
  );
  for (let k = 0; k < ts.length; k++) {
    const exact = 2 * Math.exp(-20 * ts[k]);
    t.ok(close(line.ys[k], exact, 1e-4), `vertex ${k} on the solution`);
    if (k > 8) break;
  }
  t.ok(
    close(ts[ts.length - 1], 6),
    'reaches t = 6: the rest stop does not cut a curve that reads t'
  );
  t.end();
});

test('flow value: lifted over a list of starts (D53 §7)', t => {
  const r = outputs('{ flow(F, P, t) : 0 <= t <= 1 }', [
    { id: 'P', source: 'P := [ (1, 0), (2, 0) ]' },
  ]);
  t.deepEqual(r.errors, []);
  const line = Object.values(r.compiled.sets)[0];
  t.equal(line.breakBefore.length, 1, 'two trajectories');
  const second = line.breakBefore[0];
  t.deepEqual([line.xs[0], line.ys[0]], [1, 0], 'the first from (1, 0)');
  t.deepEqual([line.xs[second], line.ys[second]], [2, 0], 'the second from (2, 0)');
  const end = flowState((_t, y, o) => ((o[0] = y[1]), (o[1] = -Math.sin(y[0]))), [2, 0], 1);
  t.ok(close(line.xs[line.xs.length - 1], end[0]), 'ends where flowState says');
  t.end();
});

// Ticket 2164: a flow whose time is typed complex (real where it is
// defined, D30) started the trajectory of a list's members. The compiled
// kernel passed the time on as a ℂ value, so nothing was integrated and
// the set drew 0 vertices with no diagnostic; the interpreter took its
// real part. Both now integrate from (s, 0) to time log|T − s| + 1, T a slider at 2.
test('flow value: a start integrated to a time typed complex', t => {
  const r = outputs('{ flow(G, A, t) : 0 <= t <= 1 }', [
    { id: 'G', source: 'G(u, v) := (v, -u)' },
    { id: 'A', source: 'A := [flow(G, (s, 0), log(abs(T - s)) + 1) : s in [0.5, 1, 1.5]]' },
  ]);
  t.deepEqual(r.errors, [], 'no error');
  for (const [label, out] of [
    ['compiled', r.compiled],
    ['reference', r.reference],
  ] as const) {
    const set = Object.values(out.sets)[0];
    t.ok(set && set.xs.length > 0, `${label}: the trajectories have vertices`);
    const tau = Math.log(1.5) + 1;
    t.ok(
      set &&
        close(set.xs[0], 0.5 * Math.cos(tau), 1e-5) &&
        close(set.ys[0], -0.5 * Math.sin(tau), 1e-5),
      `${label}: the first starts at the rotated point (${set?.xs[0]}, ${set?.ys[0]})`
    );
  }
  t.end();
});

// Ticket 1076 (D46 V9): a complex field `ż = f(z)` in the view's complex
// plane, from a complex start or a point (D52 §3). The state is the point
// (re z, im z).
test('flow value: a complex field, ż = i z, is the unit circle', t => {
  const curve = outputs('{ flow(i * z, 1, t) : 0 <= t <= 2*pi }');
  const point = outputs('circle(flow(i * z, 1, T), 0.1)');
  const beads = outputs('{ flow(i * z, 1, t) : t in 0..6 }');
  const pair = outputs('{ flow((-y, x), (1, 0), t) : 0 <= t <= 2*pi }');
  t.deepEqual([...curve.errors, ...point.errors, ...beads.errors, ...pair.errors], []);
  for (const which of ['compiled', 'reference'] as const) {
    const line = Object.values(curve[which].sets)[0];
    const last = line.xs.length - 1;
    t.ok(line.xs.length > 8, `${which}: a curve`);
    const same = Object.values(pair[which].sets)[0];
    t.deepEqual(
      [Array.from(line.xs), Array.from(line.ys)],
      [Array.from(same.xs), Array.from(same.ys)],
      `${which}: the same vertices as the pair (-y, x)`
    );
    t.deepEqual([line.xs[0], line.ys[0]], [1, 0], `${which}: starts at 1`);
    // The integrator's tolerance is relative 1e-6 a step (D46): one turn
    // ends 2.1e-6 from the start, for this field and the pair alike.
    t.ok(
      Math.abs(line.xs[last] - 1) < 1e-5 && Math.abs(line.ys[last]) < 1e-5,
      `${which}: closes to 1e-5 at t = 2π: (${line.xs[last]}, ${line.ys[last]})`
    );
    let off = 0;
    for (let k = 0; k <= last; k++)
      off = Math.max(off, Math.abs(Math.hypot(line.xs[k], line.ys[k]) - 1));
    t.ok(off < 1e-5, `${which}: every vertex on the unit circle (${off})`);
    const c = Object.values(point[which].drawings)[0].values;
    t.ok(close(c[0], Math.cos(2)) && close(c[1], Math.sin(2)), `${which}: e^{2i} at T = 2`);
    const b = Object.values(beads[which].sets)[0];
    t.equal(b.xs.length, 7, `${which}: one bead per whole time`);
    t.ok(
      [...b.xs].every((x, k) => close(x, Math.cos(k), 1e-5) && close(b.ys[k], Math.sin(k), 1e-5)),
      `${which}: bead k at e^{ik}`
    );
  }
  t.end();
});

test('flow value: a complex field, ż = 1 / conj(z), is a point source', t => {
  // 1/conj(z) = z/|z|²: radial, and d|z|²/dt = 2, so |z(t)| = √(1 + 2t).
  const r = outputs('{ flow(1 / conj(z), exp(k * i), t) : k in 0..6..0.5, 0 <= t <= 3 }');
  t.deepEqual(r.errors, []);
  for (const which of ['compiled', 'reference'] as const) {
    const line = Object.values(r[which].sets)[0];
    const starts = [0, ...line.breakBefore];
    t.equal(starts.length, 13, `${which}: one streamline per k`);
    const ends = [...line.breakBefore.map(b => b - 1), line.xs.length - 1];
    let ok = true;
    starts.forEach((s, j) => {
      const k = j * 0.5;
      const e = ends[j];
      ok &&= close(line.xs[s], Math.cos(k)) && close(line.ys[s], Math.sin(k));
      ok &&=
        close(line.xs[e], Math.sqrt(7) * Math.cos(k), 1e-5) &&
        close(line.ys[e], Math.sqrt(7) * Math.sin(k), 1e-5);
    });
    t.ok(ok, `${which}: each from e^{ik} to √7 e^{ik}`);
  }
  t.end();
});

// D57 F1–F5, ticket 2184: the trajectory a kernel keeps is a cache, so a
// read gives the number a fresh integration gives.
test('flow reader: every read equals a fresh integration', t => {
  const fieldOf = (c: number) => (_t: number, y: Float64Array, out: Float64Array) => {
    out[0] = y[1];
    out[1] = -Math.sin(y[0]) - c * y[1];
  };
  const read = createFlowReader();
  let evals = 0;
  const at = (c: number, start: number[], time: number) => {
    const field = fieldOf(c);
    const counted = (s: number, y: Float64Array, out: Float64Array) => (evals++, field(s, y, out));
    return [...read(counted, start, time, 'pendulum', [c])];
  };
  const same = (c: number, start: number[], time: number, message: string) =>
    t.deepEqual(at(c, start, time), [...flowState(fieldOf(c), start, time)], message);
  for (const time of [0, 0.03, 1, 7.5, 40, 80]) same(0.1, [1, 0], time, `forward to ${time}`);
  evals = 0;
  for (const time of [0.5, 79, 80]) same(0.1, [1, 0], time, `back at ${time}`);
  t.equal(evals, 0, 'a time inside the kept steps evaluates no field');
  for (const time of [-2, -30, -1]) same(0.1, [1, 0], time, `backward to ${time}`);
  same(0.2, [1, 0], 20, 'a slider the field reads');
  same(0.1, [2, 0], 20, 'another start');
  same(0.1, [1, 0], 90, 'the first one again, further');
  for (let k = 0; k < 600; k++) at(0.1, [k / 100, 0], 5);
  same(0.1, [1, 0], 80, 'after more starts than are kept');
  t.end();
});

test('flow reader: where a trajectory ends, and where it rests', t => {
  // y' = y², y(0) = 1 blows up at t = 1.
  const blowUp = (time: number) => flowState((_t, y, o) => (o[0] = y[0] * y[0]), [1], time)[0];
  t.ok(close(blowUp(0.9), 10, 1e-4), 'before the blow-up');
  t.ok(Number.isNaN(blowUp(1.5)), 'past it: NaN');
  // A field undefined at the start.
  t.ok(Number.isNaN(flowState((_t, y, o) => (o[0] = -Math.sqrt(y[0] - 1)), [0.5], 1)[0]));
  // At rest, far past the steps a trajectory may take.
  const rested = flowState((_t, y, o) => ((o[0] = y[1]), (o[1] = -y[0] - y[1])), [1, 0], 1e6);
  t.ok(Math.hypot(rested[0], rested[1]) < 1e-3, 'a damped oscillator at t = 10⁶ is at rest');
  t.end();
});

test('flow value: a set that reads a flow at other times and starts (ticket 1406)', t => {
  // (y, -x) from (r, 0) is r (cos t, -sin t).
  const at = (source: string, point: (k: number, n: number) => [number, number]) => {
    const r = outputs(source);
    t.deepEqual(r.errors, [], source);
    for (const which of ['compiled', 'reference'] as const) {
      const s = Object.values(r[which].sets)[0];
      const n = s.xs.length;
      for (const k of [0, n - 1]) {
        const [x, y] = point(k, n);
        t.ok(close(s.xs[k], x, 1e-5) && close(s.ys[k], y, 1e-5), `${which}: ${source} at ${k}`);
      }
    }
  };
  const end = (a: [number, number], b: [number, number]) => (k: number) => (k === 0 ? a : b);
  at('{ flow((y, -x), (1, 0), 2*t) : 0 <= t <= 1 }', end([1, 0], [Math.cos(2), -Math.sin(2)]));
  at('{ flow((y, -x), (t, 0), t) : 0 <= t <= 1 }', end([0, 0], [Math.cos(1), -Math.sin(1)]));
  at(
    '{ flow((y, -x), (m, 0), T) : 1 <= m <= 2 }',
    end([Math.cos(2), -Math.sin(2)], [2 * Math.cos(2), -2 * Math.sin(2)])
  );
  // Each member's field reads its own k, through a sum whose index is not read outside it.
  at('{ flow((sum(k, j in 1..1), 0), (0, k), 2) : k in 1..3 }', k => [2 * (k + 1), k + 1]);
  t.end();
});

test('flow value: stepped times over a list of starts are one element (ticket 2221)', t => {
  // Written out, each point carried its own integration: 6005 of them took
  // 100 s to compile.
  const S = { id: 'S', source: 'S := [(1, 0, 0), (2, 0, 0)]' };
  const G = { id: 'G', source: 'G(u, v, w) := (v, -u, 1)' };
  const P = { id: 'P', source: 'P := [(1, 0), (2, 0)]' };
  // (u, v) from (r, 0) is r (cos t, -sin t), at t = 0, 1, 2.
  const at = (r: number, time: number) => [r * Math.cos(time), -r * Math.sin(time)];
  const byStart = [1, 2].flatMap(r => [0, 1, 2].map(time => at(r, time)));
  const byTime = [0, 1, 2].flatMap(time => [1, 2].map(r => at(r, time)));
  for (const [source, expected] of [
    ['{ (u, v) : t in 0..2, (u, v, w) := flow(G, S, t) }', byStart],
    ['{ (u, v) : t in 0..2, p in S, (u, v, w) := flow(G, p, t) }', byTime],
    ['{ flow((y, -x), P, t) : t in 0..2 }', byStart],
    ['[ flow((y, -x), p, t) : t in 0..2, p in P ]', byTime],
    ['flow((y, -x), P, 2)', [at(1, 2), at(2, 2)]],
  ] as const) {
    const r = outputs(source, [S, G, P]);
    t.deepEqual(r.errors, [], source);
    for (const which of ['compiled', 'reference'] as const) {
      const set = Object.values(r[which].sets)[0];
      t.equal(set.xs.length, expected.length, `${which}: ${source}: ${expected.length} points`);
      t.ok(
        expected.every(([x, y], i) => close(set.xs[i], x, 1e-5) && close(set.ys[i], y, 1e-5)),
        `${which}: ${source}: at the starts' states, in order`
      );
    }
  }
  const many = '{ (u, v) : t in 0..600..0.5, (u, v, w) := flow(G, S, t) }';
  const plan = compileProgram(
    { cells: [S, G, { id: 'c', source: many }], axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  const code = Object.values(plan.value.code).map(c => JSON.stringify(c));
  t.equal(
    code.join('').split('__flow(').length - 1,
    1,
    'one integration in the code, however many the points'
  );
  t.end();
});
