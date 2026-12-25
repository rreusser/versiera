/**
 * The steps one stage run may take in its loops (ticket 2599,
 * `steps.ts`): a drawing that takes more is a `not-supported` error on
 * its cell with nothing drawn, and one that takes fewer is as it was.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { STAGE_STEPS_MAX } from '../analysis/limits.js';
import { createEvaluator, type Evaluator } from './evaluator.js';
import type { StageOutputs } from './outputs.js';
import { loadContour } from './contour-load.js';

const ctx = { registry: composeRegistry([]) };

interface Cell {
  source: string;
  slider?: { min: number; max: number };
}

function evaluator(cells: readonly (string | Cell)[]): Evaluator {
  const compiled = compileProgram(
    {
      cells: cells.map((c, i) => ({ id: `c${i}`, ...(typeof c === 'string' ? { source: c } : c) })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message);
  return createEvaluator(compiled.value, ctx);
}

const viewOf = (ev: Evaluator, half = 10) => {
  const [x, y] = ev.plan.axes;
  return {
    ranges: { [x]: [-half, half], [y]: [-half, half] },
    pixels: { [x]: 800, [y]: 800 },
  } as const;
};
const draw = (ev: Evaluator) => ev.run(ev.all(), viewOf(ev));
const vertices = (out: StageOutputs): number[] => [
  ...[out.curves, out.contours, out.sets].flatMap(r => Object.values(r).map(o => o.xs.length)),
  ...Object.values(out.drawings).map(o => o.count),
];

const TOO_LONG: readonly [name: string, cells: readonly string[], loop: number][] = [
  ['a long sum', ['y = sum(sin(k * x), k in 1..65536)'], 65536],
  ['a long product', ['y = prod(cos(x / k), k in 1..65536)'], 65536],
  ['a sum in a sum', ['y = sum(sum(sin(j * x + k), j in 1..200), k in 1..200)'], 200],
  ['a long iterate', ['F(p) := cos(p)', 'y = iterate(F, x, 65536)'], 65536],
  ['an implicit curve', ['sum(sin(k * x) * cos(k * y), k in 1..2000) = 0.5'], 2000],
  ['a parametric curve', ['{ (t, sum(sin(k * t), k in 1..65536)) : 0 <= t <= 6 }'], 65536],
  ['a set of points', ['{ (n, sum(sin(k * n), k in 1..65536)) : n in 1..1000 }'], 65536],
];

test('2599: a drawing whose loops take too long is an error on its cell', async t => {
  await loadContour();
  for (const [name, cells, loop] of TOO_LONG) {
    const ev = evaluator(cells);
    const out = draw(ev);
    const problems = ev.overBudget();
    t.equal(problems.length, 1, `${name}: one problem`);
    const [d] = problems;
    t.equal(d?.cellId, `c${cells.length - 1}`, `${name}: on its cell`);
    t.equal(d?.severity, 'error', `${name}: an error`);
    t.equal(d?.limit, 'stage-steps', `${name}: the limit`);
    t.ok(d?.message.includes(` ${loop},`), `${name}: the longest loop: ${d?.message}`);
    t.ok(d?.message.includes(String(STAGE_STEPS_MAX)), `${name}: the budget`);
    t.ok((d?.message.length ?? 999) <= 200, `${name}: ${d?.message.length} characters`);
    t.deepEqual(vertices(out), [0], `${name}: nothing drawn, rather than a part of it`);
    // The same view again: a sweep must not reuse what the cut run sampled.
    t.deepEqual(vertices(draw(ev)), [0], `${name}: nothing drawn the second time`);
    t.equal(ev.overBudget().length, 1, `${name}: the problem is still reported`);
  }
  t.end();
});

test('2599: one that takes fewer steps has no problem', async t => {
  await loadContour();
  for (const cells of [
    ['y = sum(sin(k * x) / k, k in 1..1000)'],
    ['F(p) := cos(p)', 'y = iterate(F, x, 1000)'],
    ['x^2 + y^2 = 4'],
    ['y = sum(sin(k * x) / k, k in 1..4096)'],
    ['y = sum(sum(sin(j * x + k), j in 1..30), k in 1..30)'],
    ['sum(sin(k * x) * cos(k * y) / k, k in 1..50) = 0.5'],
    ['y = sum(1 / k^2, k in 1..1000000) * x'],
  ]) {
    const ev = evaluator(cells);
    const out = draw(ev);
    t.deepEqual(ev.overBudget(), [], `${cells.at(-1)}: none`);
    t.ok(vertices(out)[0] > 1, `${cells.at(-1)}: drawn`);
  }
  t.end();
});

test('2599: a slider that shortens the loop clears it', t => {
  const ev = evaluator([
    { source: 'n := 60000', slider: { min: 1, max: 60000 } },
    'y = sum(sin(k * x), k in 1..n)',
    'y = cos(x)',
  ]);
  const out = draw(ev);
  t.deepEqual(
    ev.overBudget().map(d => d.cellId),
    ['c1'],
    'the long one'
  );
  t.deepEqual(
    Object.values(out.curves).map(o => [o.cellId, o.xs.length > 0]),
    [
      ['c1', false],
      ['c2', true],
    ],
    'the cell beside it draws'
  );
  const symbol = ev.plan.slots.find(s => s.source.kind === 'slider')!.source as { symbol: string };
  const again = ev.run(ev.setUniform(symbol.symbol as never, 10), viewOf(ev));
  t.deepEqual(ev.overBudget(), [], 'n = 10: none');
  t.ok(Object.values(again.curves)[0].xs.length > 1, 'n = 10: drawn');
  t.end();
});

test('2599: shared values that take too long are reported where they are drawn', t => {
  const ev = evaluator([
    { source: 'a := 1', slider: { min: 0, max: 2 } },
    'S := sum(sum(sin(a * j * k), j in 1..10000), k in 1..10000)',
    '(1, S)',
    'y = x',
  ]);
  const start = performance.now();
  draw(ev);
  t.ok(performance.now() - start < 5000, 'it returns: 100 million steps take longer');
  t.deepEqual(
    ev.overBudget().map(d => d.cellId),
    ['c2'],
    'the point that reads it'
  );
  t.deepEqual(ev.emptyDrawings(), [], 'not "is not real": it was not computed');
  t.end();
});

test('2598: a point off the numbers holds the value the expression has', t => {
  for (const [source, a, want] of [
    ['(0 ** a, 0)', -1, Infinity],
    ['(2 ** (1024 * a), 0)', 1, Infinity],
    ['(0 ** a, 0)', 2, 0],
  ] as const) {
    const ev = evaluator([{ source: 'a := 0.5', slider: { min: -2, max: 2 } }, source]);
    const a0 = ev.plan.slots.find(s => s.source.kind !== 'derived')!.source;
    if (!('symbol' in a0)) throw new Error('the slider has a slot');
    ev.run(ev.setUniform(a0.symbol, a), viewOf(ev));
    const at = ev.plan.slots.findIndex(s => s.source.kind === 'derived');
    t.equal(ev.slots[at], want, `${source} at a = ${a}`);
  }
  t.end();
});
