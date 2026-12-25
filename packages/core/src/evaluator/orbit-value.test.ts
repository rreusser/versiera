/**
 * Ticket 2601: an `orbit` is computed in one pass. Its members are those
 * of stepping it by hand, whether they fold, follow a slider or are
 * computed along a sweep, and a move of a slider takes `n` steps, not
 * `n²/2`.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from '../analysis/input.js';
import { STAGE_STEPS_MAX } from '../analysis/limits.js';
import { createEvaluatorFromKernels } from './evaluator.js';
import { instantiateKernels } from './kernels.js';
import { createOrbitReader } from './orbit-value.js';
import { createStepCounter } from './steps.js';

const ctx = { registry: composeRegistry([]) };
const A: CellInput = { id: 'a', source: 'a := 0.1', slider: { min: 0, max: 1 } };

function drawn(sources: readonly string[], a = 0.1) {
  const cells = [A, ...sources.map((source, i) => ({ id: `c${i}`, source }))];
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message);
  const { plan } = compiled.value;
  const { kernels, steps } = instantiateKernels(compiled.value, ctx.registry);
  const ev = createEvaluatorFromKernels(plan, kernels, { steps });
  const view = { ranges: {} };
  const last = `c${sources.length - 1}`;
  const points = (ids: readonly string[]) => {
    let used = 0;
    let xs: number[] = [];
    let ys: number[] = [];
    for (const id of plan.stages.map(s => s.id).filter(id => ids.includes(id))) {
      const set = ev.run([id], view).sets[id];
      used += STAGE_STEPS_MAX - steps.left;
      if (set?.cellId === last) [xs, ys] = [[...set.xs], [...set.ys]];
    }
    return { xs, ys, used };
  };
  const first = points(ev.all());
  const symbol = plan.slots.find(s => s.source.kind === 'slider')?.source as
    | { symbol: never }
    | undefined;
  const moved = symbol && a !== 0.1 ? points(ev.setUniform(symbol.symbol, a)) : undefined;
  return { first, moved, problems: ev.overBudget() };
}

/** The orbit of (1, 0) under (x, y) → (y, −x + a y), stepped by hand. */
function byHand(n: number, a: number): { xs: number[]; ys: number[] } {
  const xs = [1];
  const ys = [0];
  for (let k = 0; k < n; k++) {
    xs.push(ys[k]);
    ys.push(-xs[k] + a * ys[k]);
  }
  return { xs, ys };
}

const close = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length &&
  a.every(
    (v, i) => Object.is(v, b[i]) || Math.abs(v - b[i]) <= 1e-12 * Math.max(1, Math.abs(b[i]))
  );

test('2601: the members of an orbit, folded, of a slider, and along a sweep', t => {
  for (const n of [0, 1, 500, 4096, 5000, 20000]) {
    for (const [name, step, a] of [
      ['constant', 'F(p) := (p[1], -p[0] + 0.1 * p[1])', 0.1],
      ['slider', 'F(p) := (p[1], -p[0] + a * p[1])', 0.02],
    ] as const) {
      const { first, moved, problems } = drawn([step, `orbit(F, (1, 0), ${n})`], a);
      const want = byHand(n, 0.1);
      t.ok(close(first.xs, want.xs) && close(first.ys, want.ys), `${name}, ${n}: the points`);
      t.ok(first.used <= 2 * n, `${name}, ${n}: ${first.used} steps`);
      t.deepEqual(problems, [], `${name}, ${n}: within the budget`);
      if (!moved) continue;
      const then = byHand(n, a);
      t.ok(close(moved.xs, then.xs) && close(moved.ys, then.ys), `${name}, ${n}: moved`);
      t.ok(moved.used <= 2 * n, `${name}, ${n}: moved in ${moved.used} steps`);
    }
  }
  t.end();
});

test('2601: a complex orbit, and one that stops where a condition holds', t => {
  const n = 5000;
  const w = { re: [0], im: [0] };
  for (let k = 0; k < n; k++) {
    const [x, y] = [w.re[k], w.im[k]];
    w.re.push(x * x - y * y);
    w.im.push(2 * x * y + 0.1);
  }
  for (const m of [300, n]) {
    const { first } = drawn(['G(w) := w^2 + a * i', `orbit(G, 0, ${m})`]);
    t.ok(close(first.xs, w.re.slice(0, m + 1)), `${m}: re`);
    t.ok(close(first.ys, w.im.slice(0, m + 1)), `${m}: im`);
  }
  // Doubles until it passes 100, at step 7, and stays there.
  for (const [start, m] of [
    ['1', 20],
    ['10 * a', 20],
    ['10 * a', 5000],
  ] as const) {
    const { first } = drawn([
      'D(s) := 2 * s',
      'big(s) := s > 100',
      `{ (k, iterate(D, ${start}, k, big)) : k in 0..${m} }`,
    ]);
    const want = Array.from({ length: m + 1 }, (_, k) => 2 ** Math.min(k, 7));
    t.deepEqual(first.ys, want, `from ${start}, ${m}: stopped at 128`);
  }
  t.end();
});

test('2601: a start that varies along the drawing is not kept', t => {
  const { first } = drawn(['D(s) := s / 2 + a', '{ (k, iterate(D, k, k)) : k in 0..50 }']);
  const want = Array.from({ length: 51 }, (_, k) => {
    let s = k;
    for (let i = 0; i < k; i++) s = s / 2 + 0.1;
    return s;
  });
  t.ok(close(first.ys, want), 'each from its own start');
  t.end();
});

test('2601: the reader takes only the steps that are missing', t => {
  const steps = createStepCounter();
  const read = createOrbitReader(steps);
  let calls = 0;
  const of = (a: number) =>
    read(
      (s, k, out) => {
        calls++;
        out[0] = (s[0] as number) + a * (k + 1);
        return false;
      },
      [0],
      'f',
      [a],
      [NaN]
    );
  t.deepEqual(of(1)(4, 100), [10], '1 + 2 + 3 + 4');
  t.equal(calls, 4);
  t.deepEqual(of(1)(2, 100), [3], 'an earlier one');
  t.equal(calls, 4, 'no step');
  t.deepEqual(of(1)(5, 100), [15], 'a later one');
  t.equal(calls, 5, 'one step');
  t.deepEqual(of(2)(1, 100), [2], 'what it reads changed');
  t.deepEqual(of(1)(5, 100), [15], 'and back');
  t.equal(calls, 6, 'both are kept');
  t.deepEqual(of(1)(101, 100), [NaN], 'past the most');
  t.deepEqual(of(1)(NaN, 100), [NaN], 'no count');
  t.deepEqual(of(1)(0, 100), [0], 'no step: the start');
  t.deepEqual(of(1)(-3, 100), [NaN], 'below 0 (ticket 2598)');
  t.deepEqual(of(1)(2.5, 100), [NaN], 'not a whole number');
  steps.left = 0;
  t.deepEqual(of(1)(5, 100), [15], 'a kept one is free');
  t.deepEqual(of(1)(6, 100), [NaN], 'a new step needs budget');
  t.end();
});

test('2601: what it says of a long orbit stays short', t => {
  const compiled = compileProgram(
    {
      cells: [
        A,
        { id: 'f', source: 'F(p) := (p[1], -p[0] + a * p[1])' },
        { id: 'o', source: 'orbit(F, (1, 0), 400)' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const said = compiled.diagnostics.find(d => d.cellId === 'o')?.message ?? '';
  t.ok(said.length > 0 && said.length < 200, said);
  t.end();
});
