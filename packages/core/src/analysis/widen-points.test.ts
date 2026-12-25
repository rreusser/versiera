/**
 * Ticket 2105: a collection with a complex member is a collection of
 * complex numbers (D53 §1, one type; the one widening is real to
 * complex), so its real members are points on the real axis (D52 §3).
 * A collection of reals stays numbers with no drawing (D54 §1).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { SetOutput } from '../evaluator/outputs.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 5,
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, general = false): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  ...(general ? { options: { generalPaths: true } } : {}),
});

const errors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity === 'error').map(d => d.message);

/** The points a cell draws, sorted (a set has no order), on either path. */
function drawn(cells: Cells, id = 'c', general = false, values: Record<string, number> = {}) {
  const r = compileProgram(input(cells, general), ctx);
  const ev = createEvaluator(r.value, ctx);
  for (const [name, v] of Object.entries(values)) ev.setUniform(symbolId(`def:${name}`), v);
  const drawing = ev.plan.cells[id].drawing.drawable;
  const stage = ev.plan.cells[id].stages.at(-1);
  const set = stage === undefined ? undefined : (ev.run(ev.all(), VIEW).sets[stage] as SetOutput);
  const points = set ? [...set.xs].map((x, i) => [x, set.ys[i]] as [number, number]) : [];
  return { r, points, drawing };
}

test('2105: {1, i} and [1, i] draw two points, at 1 and at i', t => {
  const cases: [string, Cells][] = [
    ['a set', { c: '{1, i}' }],
    ['a list', { c: '[1, i]' }],
    ['a named set', { P: 'P := {1, i}', c: 'P' }],
    ['a named list', { L: 'L := [1, i]', c: 'L' }],
    ['1 + 0*i is real, and widens', { c: '{1 + 0*i, i}' }],
    ['a real definition', { a: 'a := 1', c: '{a, i}' }],
  ];
  for (const general of [false, true]) {
    for (const [label, cells] of cases) {
      const path = general ? 'general' : 'fast';
      const { r, points, drawing } = drawn(cells, 'c', general);
      t.deepEqual(errors(r.diagnostics), [], `${label} (${path}): no error`);
      t.equal(drawing.kind, 'point-set', `${label} (${path}): a point set`);
      t.deepEqual(
        [...points].sort((p, q) => p[0] - q[0]),
        [
          [0, 1],
          [1, 0],
        ],
        `${label} (${path}): at i and at 1`
      );
    }
  }
  t.end();
});

test('2105: a real member that follows a slider widens too', t => {
  const cells: Cells = {
    a: { source: 'a := 2', slider: { min: 0, max: 3 } },
    c: '{a, 2*i}',
  };
  for (const general of [false, true]) {
    const { r, points } = drawn(cells, 'c', general, { a: 0.5 });
    t.deepEqual(errors(r.diagnostics), [], 'no error');
    t.deepEqual(
      [...points].sort((p, q) => p[0] - q[0]),
      [
        [0, 2],
        [0.5, 0],
      ],
      `${general ? 'general' : 'fast'} path: a at 0.5 is the point (0.5, 0)`
    );
  }
  t.end();
});

test('2686: every number that reads no axis is a point, a real one on the real axis', t => {
  const Z = 'Z := [5*exp(2*pi*i*k/100) : k in 0..99]';
  const cases: [string, Cells, [number, number][]][] = [
    ['a set of reals', { c: '{2, 3}' }, [[2, 0], [3, 0]]], // prettier-ignore
    ['a comprehension', { c: '[ k^2 : k in 1..2 ]' }, [[1, 0], [4, 0]]], // prettier-ignore
    ['a real literal', { c: '5' }, [[5, 0]]],
    ['a complex form of it', { c: '5 + 0i' }, [[5, 0]]],
    ['a product that is real', { c: 'i^2' }, [[-1, 0]]],
    ['a member of a list of points', { Z, c: 'Z[0]' }, [[5, 0]]],
    ['the same in a set', { Z, c: '{Z[0]}' }, [[5, 0]]],
  ];
  for (const general of [false, true]) {
    for (const [label, cells, want] of cases) {
      const { r, points } = drawn(cells, 'c', general);
      t.deepEqual(errors(r.diagnostics), [], `${label}: no error`);
      const sorted = [...points].sort((p, q) => p[0] - q[0]);
      t.deepEqual(sorted, want, `${label} (${general ? 'general' : 'fast'} path)`);
    }
  }
  const curve = drawn({ c: '{ t : 0 <= t <= 3 }' }).drawing;
  t.equal(curve.kind, 'parametric-curve', 'an interval of numbers is a line along the axis');
  t.equal(drawn({ c: '{true, false}' }).drawing.kind, 'none', 'true and false have no drawing');
  for (const c of ['5', '{2, 3}']) {
    const r = compileProgram({ ...input({ c }), complex: null }, ctx);
    t.equal(
      createEvaluator(r.value, ctx).plan.cells.c.drawing.drawable.kind,
      'none',
      `${c}: none without a complex plane`
    );
    t.deepEqual(errors(r.diagnostics), [], 'and no error');
  }
  t.end();
});

test("2105: a message about a list's member says list", t => {
  const { r } = drawn({ c: '[ (k, x) : k in 1..3 ]' });
  const [message] = errors(r.diagnostics);
  t.match(message ?? '', /a collection built from every point/, message);
  t.doesNotMatch(message ?? '', /a set's/, 'not a set');
  t.end();
});

test('2097: a real member beside a point is a point on the real axis', t => {
  const cases: [string, Cells][] = [
    ['a set', { c: '{1, (1, 2)}' }],
    ['a list', { c: '[1, (1, 2)]' }],
    ['a named set', { P: 'P := {1, (1, 2)}', c: 'P' }],
    ['a named list', { L: 'L := [1, (1, 2)]', c: 'L' }],
  ];
  for (const general of [false, true]) {
    for (const [label, cells] of cases) {
      const path = general ? 'general' : 'fast';
      const { r, points, drawing } = drawn(cells, 'c', general);
      t.deepEqual(errors(r.diagnostics), [], `${label} (${path}): no error`);
      t.equal(drawing.kind, 'point-set', `${label} (${path}): a point set`);
      t.deepEqual(
        [...points].sort((p, q) => p[1] - q[1]),
        [
          [1, 0],
          [1, 2],
        ],
        `${label} (${path}): at (1, 0) and (1, 2)`
      );
    }
  }
  const three = drawn({ c: '[1, i, (1, 2)]' });
  t.deepEqual(errors(three.r.diagnostics), [], '[1, i, (1, 2)]: no error');
  t.equal(three.points.length, 3, '[1, i, (1, 2)]: three points, as the set draws');
  const cells: Cells = {
    a: { source: 'a := 2', slider: { min: 0, max: 3 } },
    c: '{a, (1, 2)}',
  };
  for (const general of [false, true]) {
    const { r, points } = drawn(cells, 'c', general, { a: 0.5 });
    t.deepEqual(errors(r.diagnostics), [], 'a slider member: no error');
    t.deepEqual(
      [...points].sort((p, q) => p[1] - q[1]),
      [
        [0.5, 0],
        [1, 2],
      ],
      `${general ? 'general' : 'fast'} path: a at 0.5 is the point (0.5, 0)`
    );
  }
  const L = drawn({ L: 'L := [1, (1, 2)]', c: 'L[1]' });
  t.deepEqual(errors(L.r.diagnostics), [], 'a member read back: no error');
  t.deepEqual(L.points, [[1, 2]], 'L[1] is the point (1, 2)');
  t.end();
});

test('2097: with no complex plane, a number beside a point stays an error', t => {
  const r = compileProgram(
    {
      cells: [
        { id: 'c', source: '{1, (1, 2)}' },
        { id: 'd', source: '[1, (1, 2)]' },
      ],
      axes: ['x', 'y'],
      complex: null,
    } as ProgramInput,
    ctx
  );
  for (const id of ['c', 'd']) {
    const e = r.diagnostics.find(d => d.cellId === id && d.severity === 'error');
    t.equal(e?.phase, 'type', `${id}: a type error (${e?.message})`);
  }
  t.end();
});
