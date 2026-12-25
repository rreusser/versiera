/**
 * Ticket 1071: `flow(F, p, t)` through the pipeline (D46 V2–V7): the
 * stage's `flow` member, the field kernel (codegen and the reference
 * interpreter agree), the evaluator's trajectories and their stops.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput } from '../analysis/input.js';
import type { Stage } from '../analysis/plan.js';
import { symbolId } from '../analysis/symbols.js';
import { FLOW_MAX_EVALS, FLOW_VIEW_VERTICES } from './flow-sweep.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import type { SetOutput } from './outputs.js';
import { referenceKernels } from './interpret.js';

const registry = composeRegistry([]);
const ctx = { registry };

function build(source: string, extra: CellInput[] = []) {
  const input = { cells: [...extra, { id: 'c', source }], axes: ['x', 'y'], complex: 'z' };
  const r = compileProgram(input, ctx);
  const { program } = analyzeAndPlan(input, ctx).value;
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  const compiled = r.value;
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'cpu-sample-sweep' }> =>
      s.kind === 'cpu-sample-sweep' && s.cellId === 'c'
  );
  const ev = createEvaluator(compiled, ctx);
  const ref = createEvaluatorFromKernels(
    compiled.plan,
    referenceKernels(compiled.plan, program, ctx)
  );
  const run = (which = ev): SetOutput => {
    const ids = compiled.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
    which.run(ids, { ranges: {} });
    return which.run([stage!.id], { ranges: {} }).sets[stage!.id];
  };
  return { compiled, errors, stage, ev, ref, run };
}

const last = (a: Float64Array) => a[a.length - 1];

test('flow stage: a trajectory is a sweep with a flow member and no WGSL', t => {
  const b = build('{ flow((-y, x), (1, 0), t) : -1 <= t <= 2 }');
  t.deepEqual(b.errors, []);
  t.ok(b.stage, 'a cpu-sample-sweep stage');
  t.deepEqual(b.stage!.output, { kind: 'curves', along: b.stage!.parameters[0].symbol });
  t.ok(b.stage!.flow, 'with a flow');
  t.deepEqual(b.stage!.flow!.time, { parameter: b.stage!.parameters[0].symbol });
  t.equal(b.stage!.flow!.field.length, 2, 'a field component per state component');
  t.deepEqual(
    b.stage!.triggers.filter(tr => tr.kind === 'view'),
    [],
    'no view trigger: pan and zoom never re-integrate'
  );
  const code = b.compiled.code[b.stage!.id];
  t.ok(code.kind === 'js' && code.flow, 'a field kernel beside the start kernel');
  t.ok(
    Object.values(b.compiled.code).every(c => c.kind === 'js'),
    'no GPU stage'
  );
  t.end();
});

test('flow stage: (-y, x) from (1, 0) is the unit circle, both directions', t => {
  const b = build('{ flow((-y, x), (1, 0), t) : -1 <= t <= 2 }');
  for (const [label, which] of [
    ['compiled', b.ev],
    ['reference', b.ref],
  ] as const) {
    const s = b.run(which);
    t.equal(s.kind, 'lines', `${label}: lines`);
    t.ok(Math.abs(s.xs[0] - Math.cos(-1)) < 1e-6, `${label}: starts at t = −1`);
    t.ok(Math.abs(s.ys[0] - Math.sin(-1)) < 1e-6);
    t.ok(Math.abs(last(s.xs) - Math.cos(2)) < 1e-6, `${label}: ends at t = 2`);
    t.ok(Math.abs(last(s.ys) - Math.sin(2)) < 1e-6);
    let worst = 0;
    for (let k = 0; k < s.xs.length; k++)
      worst = Math.max(worst, Math.abs(Math.hypot(s.xs[k], s.ys[k]) - 1));
    t.ok(worst < 1e-6, `${label}: on the circle to ${worst.toExponential(1)}`);
    t.deepEqual(s.breakBefore, [], `${label}: one polyline`);
  }
  t.deepEqual(b.ev.flowStops(), [], 'nothing reported');
  t.end();
});

test('flow stage: (x, -y) is (e^t, e^-t)', t => {
  const s = build('{ flow((x, -y), (1, 1), t) : 0 <= t <= 2 }').run();
  t.ok(Math.abs(last(s.xs) / Math.exp(2) - 1) < 1e-5, `x(2) = ${last(s.xs)}`);
  t.ok(Math.abs(last(s.ys) / Math.exp(-2) - 1) < 1e-5, `y(2) = ${last(s.ys)}`);
  t.end();
});

test('flow stage: (x^2, 1) blows up near t = 1, with its info', t => {
  const b = build('{ flow((x^2, 1), (1, 0), t) : 0 <= t <= 3 }');
  const s = b.run();
  t.ok(last(s.ys) < 1.0001 && last(s.ys) > 0.99, `drawn to y = t ≈ 1 (${last(s.ys)})`);
  t.deepEqual(
    b.ev.flowStops().map(d => [d.severity, d.message, d.cellId]),
    [['info', 'the trajectory from (1, 0) blows up near t = 1', 'c']]
  );
  t.end();
});

test('flow stage: a start on an equilibrium draws one point', t => {
  const b = build('{ flow((y, -sin(x)), (0, 0), t) : -5 <= t <= 60 }');
  const s = b.run();
  t.deepEqual([Array.from(s.xs), Array.from(s.ys)], [[0], [0]], 'one point');
  t.deepEqual(b.ev.flowStops(), [], 'at rest is not reported');
  t.end();
});

test('flow stage: (1, sqrt(1 - x)) from (0, 0) stops undefined at x = 1', t => {
  const b = build('{ flow((1, sqrt(1 - x)), (0, 0), t) : 0 <= t <= 3 }');
  const s = b.run();
  t.ok(Math.abs(last(s.xs) - 1) < 1e-6, `drawn to x = 1 (${last(s.xs)})`);
  const d = b.ev.flowStops();
  t.equal(d.length, 1);
  t.equal(d[0].severity, 'info');
  t.match(
    d[0].message,
    /^the trajectory from \(0, 0\) stops at t = 1: the field is not defined at \(1, 0\.6667\)$/,
    d[0].message
  );
  t.end();
});

test('flow stage: stepped times land on t exactly', t => {
  const b = build('{ flow((-y, x), (1, 0), t) : t in -1..3..1 }');
  t.deepEqual(b.stage!.output, { kind: 'points' });
  const s = b.run();
  t.equal(s.kind, 'points');
  t.equal(s.xs.length, 5, 'one point per time');
  let worst = 0;
  for (let k = 0; k < 5; k++) {
    const T = k - 1;
    worst = Math.max(worst, Math.hypot(s.xs[k] - Math.cos(T), s.ys[k] - Math.sin(T)));
  }
  t.ok(worst < 2e-6, `each at its time (${worst.toExponential(1)})`);
  t.equal(s.xs[1], 1, 't = 0 is the start itself');
  t.end();
});

test('flow stage: one point, its time a slider', t => {
  const b = build('flow((-y, x), (1, 0), T)', [
    { id: 'T', source: 'T := 1', slider: { min: 0, max: 10 } },
  ]);
  t.deepEqual(b.errors, []);
  t.ok(b.stage?.flow && 'value' in b.stage.flow.time, 'the time is a value');
  t.ok(
    b.stage!.triggers.some(tr => tr.kind === 'uniform'),
    'the slider triggers the stage'
  );
  let s = b.run();
  t.ok(Math.hypot(s.xs[0] - Math.cos(1), s.ys[0] - Math.sin(1)) < 2e-6, 'at T = 1');
  b.ev.setUniform(symbolId('def:T'), 2);
  s = b.run();
  t.ok(Math.hypot(s.xs[0] - Math.cos(2), s.ys[0] - Math.sin(2)) < 2e-6, 'at T = 2');
  t.end();
});

test('flow stage: a forced field reads the running time', t => {
  const b = build('{ flow((cos(t), 0), (0, 0), t) : -2 <= t <= 4 }');
  t.deepEqual(b.errors, []);
  for (const which of [b.ev, b.ref]) {
    const s = b.run(which);
    // x = sin(t), y = 0.
    t.ok(Math.abs(s.xs[0] - Math.sin(-2)) < 1e-5, `x(−2) = sin(−2) (${s.xs[0]})`);
    t.ok(Math.abs(last(s.xs) - Math.sin(4)) < 1e-5, `x(4) = sin(4) (${last(s.xs)})`);
    t.ok(
      s.ys.every(y => y === 0),
      'y stays 0'
    );
  }
  t.end();
});

test('flow stage: a family, one trajectory per start, the slider in the field', t => {
  const b = build('{ flow((y, -sin(x) - c*y), (m, 0), t) : m in 1..3..1, 0 <= t <= 10 }', [
    { id: 'c1', source: 'c := 0.25', slider: { min: 0, max: 1 } },
  ]);
  t.deepEqual(b.errors, []);
  const s = b.run();
  t.equal(s.breakBefore.length, 2, 'three polylines');
  t.equal(s.xs[0], 1, 'the first from (1, 0)');
  t.equal(s.xs[s.breakBefore[0]], 2, 'the second from (2, 0)');
  const before = last(s.xs);
  b.ev.setUniform(symbolId('def:c'), 0);
  const moved = b.run();
  t.notEqual(last(moved.xs), before, 'the slider re-integrates');
  t.end();
});

test("flow stage: a family's budget truncates, with the warning", t => {
  const b = build('{ flow((-y, x), (m, 0), t) : m in 1..256..1, 0 <= t <= 100000 }');
  const s = b.run();
  t.equal(s.cut, undefined, 'every trajectory is drawn, up to where it stopped');
  t.ok(s.evals <= FLOW_MAX_EVALS, `${s.evals} evaluations, within FLOW_MAX_EVALS`);
  const d = b.ev.flowStops();
  t.equal(d.length, 1, 'one diagnostic for the family');
  t.equal(d[0].severity, 'warning');
  t.match(
    d[0].message,
    /^the trajectory from \(1, 0\) stopped after \d+ steps at t = [\d.]+ of 100000; .*, and 255 more$/,
    d[0].message
  );
  t.end();
});

test('flow stage: a trajectory that ends early leaves its evaluations to the rest', t => {
  // The field is zero outside radius 1.25, so 46 of the 77 starts are
  // at rest from the first step. The 31 that turn each need more than
  // an even share of the budget and less than two, and they run first,
  // before anything has been left over.
  const turn = 'if(x^2 + y^2 < 1.5625, 1, 0)';
  const family = `{ flow((-y * ${turn}, x * ${turn}), (m, 0), t) : m in 0.5..2.4..0.025, 0 <= t <= 1000 }`;
  const one = build(`{ flow((-y, x), (1, 0), t) : 0 <= t <= 1000 }`).run();
  t.ok(
    one.evals > FLOW_MAX_EVALS / 77 && one.evals < (2 * FLOW_MAX_EVALS) / 77,
    `one turning trajectory takes ${one.evals} evaluations`
  );
  const b = build(family);
  t.deepEqual(b.errors, []);
  const s = b.run();
  t.ok(s.evals <= FLOW_MAX_EVALS, `${s.evals} evaluations, within FLOW_MAX_EVALS`);
  t.deepEqual(b.ev.flowStops(), [], 'no warning');
  t.end();
});

test('flow stage: display.omit and a per-vertex property read t', t => {
  const r = compileProgram(
    {
      cells: [
        {
          id: 'c',
          source: '{ flow((-y, x), (1, 0), t) : -3 <= t <= 3 }',
          display: { omit: 't < 0', opacity: 'exp(-t^2)' },
          perSample: { trajectory: ['opacity'] },
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const stage = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  const ev = createEvaluator(r.value, ctx);
  const s = ev.run([stage.id], { ranges: {} }).sets[stage.id];
  t.ok(
    Math.abs(s.xs[0] - 1) < 1e-9 && Math.abs(s.ys[0]) < 1e-9,
    'the past is left out: it starts at t = 0'
  );
  const opacity = s.attributes?.opacity;
  t.ok(opacity && opacity.length === s.xs.length, 'one opacity per vertex');
  t.ok(opacity && Math.abs(opacity[0] - 1) < 1e-9, 'exp(0) at the start');
  t.ok(opacity && last(opacity) < 2e-4, 'exp(−9) at the end');
  t.end();
});

test('flow stage: timing probe, one pendulum trajectory warm', t => {
  const b = build('{ flow((y, -sin(x)), (1, 0), t) : 0 <= t <= 20 }');
  const id = b.stage!.id;
  for (let k = 0; k < 200; k++) b.ev.run([id], { ranges: {} });
  const runs = 500;
  const t0 = performance.now();
  for (let k = 0; k < runs; k++) b.ev.run([id], { ranges: {} });
  const us = ((performance.now() - t0) / runs) * 1000;
  const s = b.ev.run([id], { ranges: {} }).sets[id];
  t.comment(`${us.toFixed(1)} µs a run, ${s.evals} evaluations, ${s.xs.length} vertices`);
  // The ticket's bar is 100 µs; a loaded machine gets slack here.
  t.ok(us < 1000, 'well under a millisecond');
  t.end();
});

test('flow stage: SetOutput.stops, per trajectory and direction', t => {
  const b = build('{ flow((x^2, 1), (m, 0), t) : m in 1..2..1, -1 <= t <= 3 }');
  const s = b.run();
  t.deepEqual(
    s.stops?.map(r => [r.start, r.stop.reason]),
    [
      [[1, 0], 'end'],
      [[1, 0], 'blow-up'],
      [[2, 0], 'end'],
      [[2, 0], 'blow-up'],
    ],
    'backward first, then forward, per start'
  );
  t.equal(b.ev.flowStops().length, 1, 'one report for the family');
  t.match(b.ev.flowStops()[0].message, /blows up near t = 1, and 1 more$/);
  t.end();
});

test("flow stage: display.omit cuts a trajectory at the condition's edge (ticket 1181)", t => {
  const omitting = (source: string, omit?: string) => {
    const input = {
      cells: [{ id: 'c', source, ...(omit ? { display: { omit } } : {}) }],
      axes: ['x', 'y'],
      complex: 'z',
    };
    const r = compileProgram(input, ctx);
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error'),
      [],
      `${source}, omit ${omit}`
    );
    const ev = createEvaluator(r.value, ctx);
    const stage = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
    return ev.run(ev.all(), { ranges: {} }).sets[stage.id];
  };
  /** Each polyline's first and last index. */
  const ends = (s: SetOutput) => {
    const starts = [0, ...s.breakBefore, s.xs.length];
    return starts.slice(0, -1).map((a, i) => [a, starts[i + 1] - 1]);
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

  const circle = '{ flow((-y, x), (1, 0), t) : -3 <= t <= 3 }';
  const whole = omitting(circle);
  const upper = omitting(circle, 'y < 0.5');
  t.equal(upper.breakBefore.length, 0, 'one piece');
  for (const i of ends(upper)[0]) t.ok(near(upper.ys[i], 0.5), `an end at y = ${upper.ys[i]}`);
  t.ok(
    [...upper.ys].every(y => y >= 0.5),
    'nothing left out is drawn'
  );
  t.equal(upper.evals, whole.evals, 'the field is evaluated as without omit');
  t.equal(whole.omitEvals, undefined, 'no condition, no count');
  t.ok(
    upper.omitEvals! > whole.xs.length && upper.omitEvals! <= whole.xs.length + 2 * 32,
    `${upper.omitEvals} evaluations of the condition: a vertex each, and 32 at each edge`
  );

  const past = omitting(circle, 't < 1');
  t.ok(near(past.parameters![0], 1), 'a condition on the time: cut at that time');
  t.ok(Math.abs(past.xs[0] - Math.cos(1)) < 1e-5, 'at the state the trajectory has then');

  // A hole inside each member of a family: two pieces, none joined.
  const family = omitting('{ flow((-y, x), (m, 0), t) : m in 1..2, 0 <= t <= 3 }', 'abs(x) < 0.25');
  const pieces = ends(family);
  t.equal(pieces.length, 4, 'two pieces a member');
  t.ok(
    [0, 2].every(
      k => near(family.xs[pieces[k][1]], 0.25) && near(family.xs[pieces[k + 1][0]], -0.25)
    ),
    'both sides of the hole end on it'
  );
  t.deepEqual(
    pieces.map(([a]) => family.members![a]),
    [0, 0, 1, 1],
    'in member order'
  );

  // A drawn point that is not the state, with an open end.
  const projected = omitting('{ (t, flow((-y, x), (1, 0), t)[0]) : 0 < t <= 3 }', 'y < 0.5');
  const [[, end]] = ends(projected);
  t.ok(near(projected.ys[end], 0.5), `a graph of the state ends at y = ${projected.ys[end]}`);
  t.equal(omitting(circle, 'y < 2').xs.length, 0, 'left out whole: nothing');
  t.end();
});

test('2577: a zoom places vertices from the dense output and integrates nothing', t => {
  const view = (width: number, x: number, y: number) => ({
    ranges: {
      [symbolId('axis:x')]: [x - width / 2, x + width / 2],
      [symbolId('axis:y')]: [y - width / 2, y + width / 2],
    } as Record<string, readonly [number, number]>,
    pixels: { [symbolId('axis:x')]: 600, [symbolId('axis:y')]: 600 },
  });
  const q = Math.SQRT1_2;
  const b = build('{ flow((-y, x), (1, 0), t) : 0 <= t <= 2*pi }');
  const id = b.stage!.id;
  b.run();
  const whole = b.ev.run([id], view(4, 0, 0)).sets[id];
  t.ok(whole.evals > 0, `integrated once (${whole.evals} evaluations)`);
  t.deepEqual(b.ev.onViewChange(view(2, 0, 0)), [], 'a small zoom runs nothing');

  const near = view(4e-3, q, q);
  t.deepEqual(b.ev.onViewChange(near), [id], 'a deep one runs the stage');
  const fine = b.ev.run([id], near).sets[id];
  t.equal(fine.evals, 0, 'without evaluating the field');
  t.deepEqual(fine.extent, whole.extent, 'nor changing the extent');
  let worst = 0;
  let seen = 0;
  for (let i = 1; i < fine.xs.length; i++) {
    const [x, y] = [(fine.xs[i] + fine.xs[i - 1]) / 2, (fine.ys[i] + fine.ys[i - 1]) / 2];
    if (Math.abs(x - q) > 2e-3 || Math.abs(y - q) > 2e-3) continue;
    seen++;
    worst = Math.max(worst, Math.abs(Math.hypot(x, y) - 1) * 150000);
  }
  t.ok(seen > 0 && worst < 1, `${seen} chords in view, ${worst.toFixed(2)} px off the circle`);
  const back = b.ev.run([id], view(4, 0, 0)).sets[id];
  t.deepEqual(Array.from(back.xs), Array.from(whole.xs), 'back out, the same vertices');
  t.equal(back.evals, 0, 'still integrated once');

  // Many seeds share one budget of added vertices.
  const many = build(
    '{ flow((y, -sin(x) - 0.2*y), (m, n), t) : m in -5..5..0.5, n in -5..5..0.5, 0 <= t <= 40 }'
  );
  const mid = many.stage!.id;
  many.run();
  const all = many.ev.run([mid], view(20, 0, 0)).sets[mid];
  const zoomed = many.ev.run([mid], view(0.1, 0, 0)).sets[mid];
  t.equal(zoomed.evals, 0, 'a family is integrated once too');
  t.equal(zoomed.stops?.length, all.stops?.length, 'with the same stops');
  const added = zoomed.xs.length - all.xs.length;
  t.ok(added > 0 && added <= FLOW_VIEW_VERTICES, `${added} vertices added for 441 seeds`);
  t.end();
});
