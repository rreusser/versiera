/**
 * Ticket 0497 (ADR D30 §7): `CellPlan.emptiedBy` lists the ℝ⊥ uniform
 * slots whose `NaN` empties a drawing, and `Evaluator.emptyDrawings`
 * turns the current ones into warnings.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator } from './evaluator.js';

const registry = composeRegistry([]);
const ctx = { registry };

const input = (value: string, extra: CellInput[] = []): ProgramInput => ({
  cells: [
    { id: 'a', source: 'a := 1', slider: { min: -1, max: 10 } },
    ...extra,
    { id: 'c', source: value },
  ],
  axes: ['x', 'y'],
  complex: 'z',
});

function evaluatorAt(value: string, a: number, extra: CellInput[] = []) {
  const compiled = compileProgram(input(value, extra), ctx).value;
  const ev = createEvaluator(compiled, ctx);
  ev.setUniform(symbolId('def:a'), a);
  const uniforms = compiled.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  ev.run(uniforms, { ranges: {} });
  return { plan: compiled.plan, ev };
}

test('emptiedBy: the ℝ⊥ slots a drawing reads strictly', t => {
  const curve = evaluatorAt('y = sqrt(a)', 1).plan.cells.c;
  t.deepEqual(
    curve.emptiedBy?.map(e => [e.sources, e.reads]),
    [[['sqrt(a)'], ['def:a']]],
    'y = sqrt(a): its slot'
  );
  t.equal(evaluatorAt('y = sqrt(a) * x', 1).plan.cells.c.emptiedBy, undefined, 'a ℂ slot: none');
  t.equal(evaluatorAt('y = sin(a) + x', 1).plan.cells.c.emptiedBy, undefined, 'a real slot: none');
  t.end();
});

test('emptyDrawings: a warning while the slot is NaN', t => {
  t.deepEqual(evaluatorAt('y = sqrt(a)', 1).ev.emptyDrawings(), [], 'a = 1: none');
  t.deepEqual(
    evaluatorAt('y = sqrt(a)', -0.5).ev.emptyDrawings(),
    [
      {
        severity: 'warning',
        phase: 'plan',
        message: 'draws nothing: `sqrt(a)` is not real at a = −0.5',
        code: 'draws-nothing-now',
        cellId: 'c',
      },
    ],
    'a = −0.5'
  );
  t.deepEqual(
    evaluatorAt('sqrt(log(a)) + x*y', -0.5)
      .ev.emptyDrawings()
      .map(d => d.message),
    ['draws nothing: `log(a)` is not real at a = −0.5'],
    'the innermost source is named'
  );
  t.end();
});

test('displayReads: the values a uniform display value reads (D38 §3, ticket 0520)', t => {
  const b: CellInput = { id: 'b', source: 'b := 2', slider: { min: 0, max: 4 } };
  const cell = (display: Record<string, string>): CellInput => ({
    id: 'd',
    source: 'y = sin(x)',
    display,
  });
  const { ev, plan } = evaluatorAt('y = x', -0.5, [
    b,
    cell({ lineWidth: 'sqrt(a) + b', opacity: '0.5' }),
  ]);
  t.deepEqual(plan.display.d.lineWidth, {
    kind: 'slot',
    slot: plan.display.d.lineWidth.kind === 'slot' ? plan.display.d.lineWidth.slot : '',
    reads: ['def:a', 'def:b'],
  });
  t.equal(ev.displayReads('d', 'lineWidth'), 'a = −0.5, b = 2', 'each slider, with its value');
  t.ok(Number.isNaN(ev.display('d').lineWidth), 'the value is undefined there');
  t.equal(ev.displayReads('d', 'opacity'), '', 'a constant reads none');
  t.equal(ev.displayReads('d', 'nope'), '', 'nor does a property the cell lacks');
  t.end();
});

test('emptyDrawings: a range step a slider sets to 0 (D53 §2, ticket 1370)', t => {
  const set = '{ (k, 0) : k in 1..3..a }';
  const drawn = (a: number) => {
    const { plan, ev } = evaluatorAt(set, a);
    const out = ev.run(ev.all(), { ranges: {} });
    const sweep = plan.cells.c.stages.at(-1)!;
    return { xs: Array.from(out.sets[sweep]?.xs ?? []), diagnostics: ev.emptyDrawings() };
  };
  const zero = drawn(0);
  t.deepEqual(zero.xs, [], 'a = 0 draws nothing');
  t.deepEqual(
    zero.diagnostics,
    [
      {
        severity: 'error',
        phase: 'plan',
        message: "draws nothing: the range's step `a` is 0, so the range never reaches its end",
        code: 'zero-step',
        cellId: 'c',
      },
    ],
    'an error that names the step'
  );
  const one = drawn(1);
  t.deepEqual(one.xs, [1, 2, 3], 'a = 1 draws 1, 2, 3');
  t.deepEqual(one.diagnostics, [], 'and reports nothing');
  t.deepEqual(
    evaluatorAt('{ (k, 0) : k in 1..3..(a - 1) }', 1)
      .ev.emptyDrawings()
      .map(d => d.message),
    ["draws nothing: the range's step `a - 1` is 0 at a = 1, so the range never reaches its end"],
    'a computed step is named with the values it reads'
  );
  // Ticket 2838: the plan had no text for the nodes of drawings and families.
  for (const value of [
    '{ circle((k, 0), 1) : k in 1..3..(a - 1) }',
    '{ y = x + k : k in 1..3..(a - 1) }',
  ]) {
    t.deepEqual(
      evaluatorAt(value, 1)
        .ev.emptyDrawings()
        .map(d => d.message),
      ["draws nothing: the range's step `a - 1` is 0 at a = 1, so the range never reaches its end"],
      `${value}: its step is named too`
    );
  }
  // A range inside a collection: its step is only in its count.
  for (const value of ['y = x + {1..3..(a - 1)}', '{ circle((0, 0), k) : k in {1..3..(a - 1)} }']) {
    const messages = (a: number) =>
      evaluatorAt(value, a)
        .ev.emptyDrawings()
        .map(d => d.message);
    t.deepEqual(
      messages(1),
      [
        'draws nothing: a range never reaches its end, because its step is 0 or its end is infinite',
      ],
      `${value}: an error at a = 1`
    );
    t.deepEqual(messages(2), [], `${value}: none at a = 2`);
  }
  t.deepEqual(
    evaluatorAt('{ (k, 0) : k in 1..3..(a - 1) }', 2).ev.emptyDrawings(),
    [],
    'a = 2: none'
  );
  t.deepEqual(
    evaluatorAt('{ (k, 0) : k in 1..3..h }', 1, [{ id: 'h', source: 'h := 0' }])
      .ev.emptyDrawings()
      .map(d => d.message),
    ["draws nothing: a range's step is 0, so the range never reaches its end"],
    'a named constant 0 is reported too'
  );
  t.end();
});

test('emptyDrawings: a sum step that is 0 only at run time (D53 §2, ticket 1948)', t => {
  const messages = (value: string, a: number, extra: CellInput[] = []) =>
    evaluatorAt(value, a, extra)
      .ev.emptyDrawings()
      .map(d => `${d.severity} ${d.cellId}: ${d.message}`);
  const named =
    "error c: draws nothing: the range's step `a` is 0, so the range never reaches its end";
  for (const value of [
    'y = sum(x * k, k in 0..3..a)',
    'sum(z * k, k in 0..3..a)',
    'y = prod(x + k, k in 1..3..a)',
    '{ (k, sum(j, j in 0..3..a)) : k in 1..3 }',
  ]) {
    t.deepEqual(messages(value, 0), [named], `${value}: an error at a = 0 that names a`);
    t.deepEqual(messages(value, 1), [], `${value}: none at a = 1`);
  }
  for (const value of ['y = sum(k, k in 0..3..(a - 1))', 'y = sum(x * k, k in 0..3..(a - 1))']) {
    t.match(
      messages(value, 1).join('\n'),
      /^error c: draws nothing: the range's step `(a - 1|-1 \+ a)` is 0 at a = 1, so the range never reaches its end$/,
      `${value}: a computed step is named with what it reads`
    );
    t.deepEqual(messages(value, 2), [], `${value}: a = 2, none`);
  }
  t.deepEqual(
    messages('y = sum(x * k, k in 0..3..h)', 1, [{ id: 'h', source: 'h := 0' }]),
    ["error c: draws nothing: a range's step is 0, so the range never reaches its end"],
    'a named constant 0 is reported too'
  );
  const { plan, ev } = evaluatorAt('y = sum(x * k, k in 0..3..a)', 0);
  const out = ev.run(ev.all(), {
    ranges: { [symbolId('axis:x')]: [-1, 1], [symbolId('axis:y')]: [-1, 1] },
    samples: 5,
  } as never);
  const curve = out.curves?.[plan.cells.c.stages.at(-1)!];
  t.ok(
    !curve || Array.from(curve.ys ?? []).every(y => !Number.isFinite(y)),
    'and nothing is drawn at a = 0'
  );
  t.end();
});
