/**
 * Ticket 1382 (D53 §7): lists paired by position whose lengths follow a
 * slider. `CellPlan.pairedLengths` holds each length, and
 * `Evaluator.pairedLengths` reports where they differ at the current
 * slider values, with no new plan.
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
    { id: 'n', source: 'n := 3', slider: { min: 1, max: 5, step: 1 } },
    { id: 'L', source: 'L := [ k : k in 1..n ]' },
    ...extra,
    { id: 'c', source: value },
  ],
  axes: ['x', 'y'],
  complex: 'z',
});

function evaluatorFor(value: string, extra: CellInput[] = []) {
  const compiled = compileProgram(input(value, extra), ctx).value;
  const ev = createEvaluator(compiled, ctx);
  const uniforms = compiled.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  const at = (n: number) => {
    ev.setUniform(symbolId('def:n'), n);
    ev.run(uniforms, { ranges: {} });
    return ev.pairedLengths();
  };
  return { compiled, ev, at };
}

test('pairedLengths: an error naming both lengths while they differ', t => {
  const { compiled, at } = evaluatorFor('(L, [1, 2, 3])');
  t.ok(compiled.plan.cells.c.pairedLengths, 'the plan holds the lengths');
  t.deepEqual(at(3), [], 'n = 3: the lengths agree');
  const two = at(2);
  t.equal(two.length, 1, 'n = 2: one diagnostic');
  t.equal(two[0].severity, 'error');
  t.equal(two[0].phase, 'type');
  t.equal(two[0].cellId, 'c');
  t.equal(two[0].code, 'lengths-differ');
  t.ok(
    two[0].message.includes('at n = 2 (`L` has 2, `[1, 2, 3]` has 3)'),
    'names both lengths and the slider'
  );
  t.deepEqual(at(3), [], 'n = 3 again: it clears');
  t.end();
});

test('pairedLengths: a lifted drawing and a family say so too', t => {
  const circles = evaluatorFor('circle((L, [1, 2, 3]), 0.2)');
  t.deepEqual(circles.at(3), [], 'circles, n = 3');
  t.deepEqual(
    circles.at(4).map(d => d.cellId),
    ['c'],
    'circles, n = 4'
  );
  const lines = evaluatorFor('y = L*x + [ k : k in 1..3 ]');
  t.deepEqual(lines.at(3), [], 'a family of lines, n = 3');
  t.deepEqual(
    lines.at(1).map(d => d.cellId),
    ['c'],
    'a family of lines, n = 1'
  );
  t.end();
});

test('pairedLengths: a family pairing a list written out draws its lines (ticket 1920)', t => {
  const value = 'y = L*x + [1, 2, 3]';
  const { compiled, ev, at } = evaluatorFor(value);
  t.deepEqual(
    compileProgram(input(value), ctx).diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no limit'
  );
  t.deepEqual(at(3), [], 'n = 3: the lengths agree');
  const stage = compiled.plan.stages.find(s => s.kind === 'cpu-sample-curve')!;
  const curve = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: [0, 1] } }).curves[stage.id];
  const ends = [...(curve.breakBefore ?? []), curve.xs.length].map(i => i - 1);
  const starts = [0, ...(curve.breakBefore ?? [])];
  t.deepEqual(
    starts.map((i, k) => [curve.ys[i], curve.ys[ends[k]]]),
    [
      [1, 2],
      [2, 4],
      [3, 6],
    ],
    'three lines, y = k*x + k over x in [0, 1]'
  );
  t.deepEqual(
    at(2).map(d => d.cellId),
    ['c'],
    'n = 2: the lengths differ'
  );
  t.end();
});

test('pairedLengths: none where no length follows a slider', t => {
  const { compiled, ev } = evaluatorFor('([1, 2, 3], 2 * [1, 2, 3])');
  t.equal(compiled.plan.cells.c.pairedLengths, undefined, 'no lengths in the plan');
  t.deepEqual(ev.pairedLengths(), []);
  t.end();
});
