/**
 * Ticket 0980: complex arithmetic on the JS stage target is written on two
 * numbers. Every inlined operation must give the boxed helper's value bit
 * for bit (`Object.is`, so signed zeros count), on a sweep of zeros,
 * poles, infinities and `NaN`. The oracle is `referenceKernels`, which
 * calls the registry's `js-runtime` helpers on the folded IR.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { codegenPlan } from './stage-codegen.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import type { StageKernels } from '../evaluator/kernels.js';
import type { Plan } from '../analysis/plan.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

/**
 * Zeros of both signs, an ordinary value of each sign, an underflow, an
 * overflow, an infinity and `NaN`. `grid(4)` is every combination: 4096
 * points (ticket 2450 cut it from 12 values, 20736 points, which took 4 s).
 */
const EDGES = [0, -0, 1, -3, 1e-300, 1e308, -Infinity, NaN];

interface Both {
  plan: Plan;
  code: Record<string, { kind: string; source?: string }>;
  compiled: StageKernels;
  reference: StageKernels;
}

function both(cells: CellInput[]): Both {
  const ctx = context();
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  const cg = codegenPlan(r.value.plan, r.value.program, ctx);
  if (cg.diagnostics.length > 0) throw new Error(cg.diagnostics.map(d => d.message).join('; '));
  const inst = instantiateKernels(cg.value, ctx.registry);
  if (inst.diagnostics.length > 0) throw new Error(inst.diagnostics.map(d => d.message).join('; '));
  return {
    plan: r.value.plan,
    code: cg.value.code as Both['code'],
    compiled: inst.kernels,
    reference: referenceKernels(r.value.plan, r.value.program, ctx),
  };
}

const sliders = (...ids: string[]): CellInput[] =>
  ids.map(id => ({ id, source: `${id} := 0.5`, slider: { min: -1, max: 1 } }));

/** Every combination of `EDGES` for `n` values. */
function* grid(n: number): Generator<number[]> {
  const idx = new Array<number>(n).fill(0);
  for (;;) {
    yield idx.map(i => EDGES[i]);
    let k = 0;
    while (k < n && ++idx[k] === EDGES.length) idx[k++] = 0;
    if (k === n) return;
  }
}

const show = (v: ArrayLike<number>) =>
  `[${Array.from(v, x => (Object.is(x, -0) ? '-0' : String(x))).join(', ')}]`;

/**
 * `W := expr` over the complex `P := a + b i`, `Q := c + d i`, drawn as a
 * complex field `z + W`, so `W` is a derived slot the uniforms kernel
 * computes. Both kernels run on the same slider values; the whole slot
 * vector must agree.
 */
const UNIFORM_CASES = [
  'P + Q',
  'P - Q',
  'P * Q',
  'P / Q',
  'P * a + b',
  'a * Q - P',
  'P ^ 2',
  'P ^ 3',
  'P ^ 7',
  'P ^ -1',
  'P ^ -2',
  'conj(P) * Q',
  'abs(P)',
  'arg(P)',
  're(P * Q)',
  'im(P / Q)',
  'exp(P) * Q',
  'exp(P * Q)',
  'abs(exp(P) - Q)',
  'P * conj(P)',
];

test('ticket 0980: inline complex arithmetic matches the boxed helpers bit for bit', t => {
  for (const expr of UNIFORM_CASES) {
    const b = both([
      ...sliders('a', 'b', 'c', 'd'),
      { id: 'P', source: 'P := a + b*i' },
      { id: 'Q', source: 'Q := c + d*i' },
      { id: 'W', source: `W := ${expr}` },
      { id: 'f', source: 'z + W' },
    ]);
    const stage = b.plan.stages.find(s => s.kind === 'cpu-uniforms');
    if (!stage) {
      t.fail(`${expr}: no uniforms stage`);
      continue;
    }
    const source = b.code[stage.id].source ?? '';
    const { offsets, length } = slotLayout(b.plan);
    // A slider the expression does not read has no slot.
    const ids = ['a', 'b', 'c', 'd'].map(n => offsets[`u_${n}`] as number | undefined);
    const run = (k: StageKernels, values: number[]) => {
      const u = new Float64Array(length);
      values.forEach((v, i) => {
        const k = ids[i];
        if (k !== undefined) u[k] = v;
      });
      const kernel = k[stage.id];
      if (kernel.kind !== 'uniforms') throw new Error('not a uniforms kernel');
      kernel.run(u);
      return u;
    };
    let bad: string | undefined;
    let count = 0;
    for (const values of grid(4)) {
      const got = run(b.compiled, values);
      const want = run(b.reference, values);
      count++;
      if (!got.every((v, i) => Object.is(v, want[i]))) {
        bad = `at ${show(values)}: ${show(got)}, the helpers ${show(want)}`;
        break;
      }
    }
    t.equal(bad, undefined, `${expr}: equal at ${count} points`);
    // Arithmetic is written inline: no helper call and no box for it.
    if (!/exp/.test(expr)) {
      t.notOk(
        /\$complex|re:/.test(source),
        `${expr}: no boxed value (${source.replace(/\s+/g, ' ')})`
      );
    }
  }
  t.end();
});

test('ticket 0980: a curve, a contour and a sweep read complex values as numbers', t => {
  const cells = [
    ...sliders('a', 'b'),
    { id: 'P', source: 'P := a + b*i' },
    // A complex-typed curve drawn where it is real (the realness test on the pair).
    // `sqrt` has no inline form: its result is unboxed, then squared inline.
    { id: 'curve', source: 'y = (sqrt(x - a) + b) ^ 2' },
    { id: 'contour', source: 'abs((z - P) / (z + P)) = 1' },
    { id: 'sweep', source: '{ P * t + t * t * i : 0 <= t <= 1 }' },
  ];
  const b = both(cells);
  const { offsets, length } = slotLayout(b.plan);
  const ia = offsets.u_a;
  const ib = offsets.u_b;
  const stageOf = (cell: string) => b.plan.cells[cell].stages.at(-1)!;
  const curve = stageOf('curve');
  const contour = stageOf('contour');
  const sweep = stageOf('sweep');
  for (const id of [curve, contour, sweep]) {
    const source = b.code[id].source ?? '';
    const boxed = id === curve ? /re:|\$complex\$/ : /\$complex|re:/;
    t.notOk(boxed.test(source), `${id}: no boxed value (${source.replace(/\s+/g, ' ')})`);
  }
  let bad: string | undefined;
  for (const [a, bb, x, y] of grid(4)) {
    const u = new Float64Array(length);
    u[ia] = a;
    u[ib] = bb;
    for (const k of [b.compiled, b.reference]) {
      const uk = k[b.plan.stages.find(s => s.kind === 'cpu-uniforms')?.id ?? ''];
      if (uk?.kind === 'uniforms') uk.run(u);
    }
    const c = b.compiled[curve];
    const rc = b.reference[curve];
    if (c.kind === 'sample' && rc.kind === 'sample' && !Object.is(c.run(x, u), rc.run(x, u))) {
      bad = `curve at ${show([a, bb, x])}: ${c.run(x, u)}, the helpers ${rc.run(x, u)}`;
      break;
    }
    const p = b.compiled[contour];
    const rp = b.reference[contour];
    if (p.kind === 'plane' && rp.kind === 'plane' && !Object.is(p.run(x, y, u), rp.run(x, y, u))) {
      bad = `contour at ${show([a, bb, x, y])}: ${p.run(x, y, u)}, the helpers ${rp.run(x, y, u)}`;
      break;
    }
    const s = b.compiled[sweep];
    const rs = b.reference[sweep];
    if (s.kind === 'sweep' && rs.kind === 'sweep') {
      const got = new Float64Array(2);
      const want = new Float64Array(2);
      s.run(Float64Array.of(x), u, got);
      rs.run(Float64Array.of(x), u, want);
      if (!Object.is(got[0], want[0]) || !Object.is(got[1], want[1])) {
        bad = `sweep at ${show([a, bb, x])}: ${show(got)}, the helpers ${show(want)}`;
        break;
      }
    }
  }
  t.equal(bad, undefined, 'the three kernels equal the helpers on the edge grid');
  t.end();
});

test('ticket 0999: abs is written as modulus inline: Math.sqrt in range, Math.hypot outside', t => {
  const b = both([
    ...sliders('a', 'b'),
    { id: 'W', source: 'W := abs(a + b*i)' },
    { id: 'f', source: 'z + W' },
  ]);
  const stage = b.plan.stages.find(s => s.kind === 'cpu-uniforms')!;
  const source = b.code[stage.id].source ?? '';
  t.ok(
    /Math\.sqrt\(/.test(source) &&
      /Math\.hypot\(/.test(source) &&
      /9\.332636185032189e-302/.test(source),
    `the kernel holds both paths and the bound (${source.replace(/\s+/g, ' ')})`
  );
  const { offsets, length } = slotLayout(b.plan);
  const run = (k: StageKernels, a: number, bb: number) => {
    const u = new Float64Array(length);
    u[offsets.u_a as number] = a;
    u[offsets.u_b as number] = bb;
    const kernel = k[stage.id];
    if (kernel.kind !== 'uniforms') throw new Error('not a uniforms kernel');
    kernel.run(u);
    return u;
  };
  for (const [a, bb, want] of [
    [3, 4, 5],
    [3e200, 4e200, 5e200],
    [3e-200, 4e-200, 5e-200],
  ]) {
    const got = run(b.compiled, a, bb);
    t.ok(
      Array.from(got).some(v => Math.abs(v - want) <= 2 * Number.EPSILON * want),
      `abs(${a} + ${bb}i) is ${want}, neither overflowing nor underflowing`
    );
  }
  t.end();
});
