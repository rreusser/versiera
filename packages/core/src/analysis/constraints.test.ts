/**
 * Ticket 0210 (ADR D30 §3): the constraint sources the type phase reads,
 * and the debug view of them (`describeConstraints`).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput, ProgramInput } from './input.js';
import { describeConstraints, type NodeConstraint } from './constraints.js';

const ctx = { registry: composeRegistry() };

function input(cells: CellInput[]): ProgramInput {
  return { cells, axes: ['x', 'y'], complex: 'z' };
}

/** `text → constraint` for each subexpression of `cellId`. */
function table(cells: CellInput[], cellId: string): Record<string, string | undefined> {
  const rows: NodeConstraint[] = describeConstraints(input(cells), ctx, cellId) ?? [];
  return Object.fromEntries(rows.map(r => [r.text, r.constraint]));
}

test('constraint sources: axes, sliders, literals, constants and host values', t => {
  const cells: CellInput[] = [
    { id: 'a', source: 'a := 4', slider: { min: 0, max: 10 } },
    { id: 'c', source: 'c := 3' },
    { id: 'curve', source: 'y = sqrt(a) + c * x' },
    { id: 'host', source: 'y = @time + @width + @height + @pixelRatio' },
  ];
  const curve = table(cells, 'curve');
  t.equal(curve['a'], '[0, 10]', 'a slider is [min, max], not its value');
  t.equal(curve['sqrt(a)'], `[0, ${Math.sqrt(10)}]`, 'sqrt of a slider in [0, 10]');
  t.equal(curve['c'], '[3, 3]', 'a folded constant is a point');
  t.equal(curve['x'], 'ℝ', 'an axis is unbounded and real');
  t.equal(curve['y'], 'ℝ', 'so is the other axis');

  const host = table(cells, 'host');
  t.equal(host['@time'], 'ℝ', 'time is any real number: it may start below 0 (ticket 2775)');
  t.equal(host['@width'], '[0, ∞)', 'width ≥ 0 (0 in a collapsed container)');
  t.equal(host['@height'], '[0, ∞)', 'height ≥ 0');
  t.equal(host['@pixelRatio'], '(0, ∞)', '@pixelRatio > 0');

  const literal = table([{ id: 'p', source: 'y = 2.5' }], 'p');
  t.equal(literal['2.5'], '[2.5, 2.5]', 'a literal is a point');
  const pi = table([{ id: 'p', source: 'y = pi' }], 'p');
  t.equal(pi['pi'], `[${Math.PI}, ${Math.PI}]`, 'a library constant is a point');
  t.end();
});

test('a complex value shows both ranges', t => {
  const rows = table([{ id: 'w', source: 'z + 1i' }], 'w');
  t.equal(rows['z'], 'ℂ', 'the view’s complex variable is unbounded');
  t.equal(rows['1i'], 're ∈ [0, 0], im ∈ [1, 1]', 'an imaginary literal');
  t.end();
});

test('a slider’s range re-types its dependents; its value never does', t => {
  const at = (source: string, min: number, max: number) =>
    describeConstraints(
      input([
        { id: 'a', source, slider: { min, max } },
        { id: 'curve', source: 'y = sqrt(a) * x' },
      ]),
      ctx,
      'curve'
    );
  const base = at('a := 1', 0, 10);
  t.deepEqual(at('a := 7', 0, 10), base, 'another value in the same range: same constraints');
  const wider = at('a := 1', -1, 10);
  t.notDeepEqual(wider, base, 'another range: other constraints');
  const sqrtOf = (rows: NodeConstraint[] | undefined) => rows?.find(r => r.text === 'sqrt(a)');
  t.equal(sqrtOf(base)?.constraint, `[0, ${Math.sqrt(10)}]`, 'sqrt(a) over [0, 10]');
  // a may leave sqrt's real domain, so `sqrt(a)` is complex `sqrt` (ticket 0211).
  t.equal(
    sqrtOf(wider)?.constraint,
    `re ∈ [0, ${Math.sqrt(10)}], im ∈ [0, 1]`,
    'sqrt(a) over [−1, 10] is ℂ-correct: re ∈ [0, √10], im ∈ [0, 1]'
  );
  t.end();
});

test('describeConstraints: an unknown or excluded cell has none', t => {
  t.equal(describeConstraints(input([{ id: 'p', source: 'y = x' }]), ctx, 'q'), undefined);
  t.equal(
    describeConstraints(input([{ id: 'p', source: 'y = nosuch(x)' }]), ctx, 'p'),
    undefined,
    'a cell excluded by a resolve error'
  );
  t.end();
});
