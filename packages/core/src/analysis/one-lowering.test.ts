/**
 * What a cell draws follows from its value, not from how it is written (D54,
 * ticket 2837): a value written in the cell, named, or returned by a function
 * has one plan, one description and one picture.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { CellInput } from './input.js';

const ctx = { registry: composeRegistry([]) };

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const GIVEN: Cells = {
  a: { source: 'a := 2', slider: { min: 1, max: 5 } },
  W: 'W := [1, 2, 4]',
};

/** What cell `c` draws: its kind, words and stages, what is said of it, and its numbers. */
function drawn(cells: Cells) {
  const input = Object.entries({ ...GIVEN, ...cells }).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  );
  const r = compileProgram({ cells: input, axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(r.value, ctx);
  const { plan } = ev;
  const [x, y] = plan.axes;
  const out = ev.run(ev.all(), {
    ranges: { [x]: [-3, 3], [y]: [-3, 3] },
    pixels: { [x]: 300, [y]: 300 },
  });
  const cell = plan.cells.c;
  const { kind } = cell.drawing.drawable;
  const said = 'reason' in cell.drawing.drawable ? cell.drawing.drawable.reason : undefined;
  return {
    kind,
    // A graph's words quote the cell's own text, which is `L` where it reads one.
    said: said?.replace(`\`${String(cells.c)}\``, 'the cell'),
    stages: cell.stages.map(id => plan.stages.find(s => s.id === id)?.kind),
    problems: r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
    numbers: cell.stages.map(id => {
      const set = out.sets[id];
      return set && [...set.xs].map((v, i) => [v, set.ys[i]]);
    }),
  };
}

const VALUES = [
  // Points: over ranges, conditions, lists, and written out.
  '{ (k, k^2) : k in 0..3 }',
  '[ (k, k^2) : k in 0..3 ]',
  '{ (j, k) : j in 0..2, k in 0..1 }',
  '{ (j, k) : j in 0..3, k in 0..j }',
  '{ (k, a) : k in 0..5, k > a }',
  '{ (k, 0) : k in 1..a }',
  '{ (k, 0) : k in W }',
  '{ (0, 0), (1, 1) }',
  '[(0, 0), (a, 1)]',
  // Curves, a family over a range, over a list and over complex numbers, and a region.
  '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }',
  '{ (r*cos(t), r*sin(t)) : r in 1..2, 0 <= t <= 2*pi }',
  '{ (r*cos(t), r*sin(t)) : r in [1, 2], 0 <= t <= 2*pi }',
  '{ w*exp(i*t) : w in [1, i], 0 <= t <= 2*pi }',
  '{ p + (cos(t), sin(t)) : p in [(0, 0), (1, 1)], 0 <= t <= 2*pi }',
  '{ (s, t) : 0 <= s <= 1, 0 <= t <= 1 }',
  // Drawings.
  '{ circle((k, 0), 0.2) : k in 0..3 }',
  '{ circle(p, 0.2) : p in [(0, 0), (1, 1)] }',
  '{ circle((k, a), 0.2) : k in W }',
  '{ polygon([(c, 0), (c + 1, 0), (c, 1)]) : c in [0, 2] }',
  '{ circle((0, 0), 1), circle((1, 0), 1) }',
  "{ text(s, (0, 0)) : s in ['a', 'b'] }",
  'circle((a, 0), 1)',
  // Graphs, and values with no drawing.
  '{ sin(k*x) : k in 1..3 }',
  '{ (k, k, k) : k in 0..3 }',
  '{}',
];

for (const source of VALUES) {
  test(`one lowering: \`${source}\``, t => {
    const direct = drawn({ c: source });
    t.deepEqual(direct.problems, [], 'no problem');
    t.deepEqual(drawn({ L: `L := ${source}`, c: 'L' }), direct, 'by name');
    t.deepEqual(drawn({ f: `f(q) := ${source}`, c: 'f(1)' }), direct, 'from a function');
    t.end();
  });
}

test('one lowering: what can be drawn as one cell can be drawn by name', t => {
  // It was refused by name: "this list of curves or regions is not supported yet".
  const r = drawn({ F: 'F := { (r*cos(t), r*sin(t)) : r in W, 0 <= t <= 1 }', c: 'F' });
  t.deepEqual(r.problems, []);
  t.equal(r.said, 'a set of 3 curves over 0 <= t <= 1, one per r = 1, 2, 4');
  t.end();
});

test('one lowering: `0..length(L) - 2` and `0..floor(n / 2)` are whole steps: no hint', t => {
  const hints = (source: string) =>
    compileProgram(
      { cells: [{ id: 'W', source: 'W := [1, 2, 4]' }, { id: 'c', source }], axes: ['x', 'y'], complex: 'z' }, // prettier-ignore
      ctx
    ).diagnostics.filter(d => /steps by 1/.test(d.message)).length;
  t.equal(hints('{ (k, 0) : k in 0..length(W) - 2 }'), 0);
  t.equal(hints('{ (k, 0) : k in 0..floor(7 / 2) }'), 0);
  t.equal(hints('{ (k, 0) : k in 0..2*pi }'), 1, 'one that reads like an interval still has it');
  t.end();
});
