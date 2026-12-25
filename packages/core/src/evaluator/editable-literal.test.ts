/**
 * Ticket 2376 (D60 E5): a live value written back as a literal reads
 * back, as an editable cell, as the same value. And the cell's
 * `editable` condition (D60 E2) is planned as a uniform condition,
 * whether or not the cell draws.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput, Diagnostic } from '../analysis/input.js';
import { createEvaluator } from './evaluator.js';
import { editableLiteral } from './editable-literal.js';
import type { EditableValue } from './editable-value.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

test('2376: editableLiteral writes each type so it reads back the same', t => {
  const cases: { source: string; value: EditableValue; literal: string }[] = [
    { source: 'a := 1', value: -1.25, literal: '-1.25' },
    { source: 'a := 1', value: 1e-7, literal: '1e-7' },
    { source: 'a := 1', value: 1e21, literal: '1e+21' },
    { source: 'on := true', value: false, literal: 'false' },
    { source: 'w := 1 + i', value: [2, 3], literal: '2 + 3i' },
    { source: 'w := 1 + i', value: [-2, -3.5], literal: '-2 - 3.5i' },
    { source: 'w := 1 + i', value: [0, 1e-9], literal: '0 + 1e-9i' },
    { source: 'P := (1, 2)', value: [1.3, -2.4], literal: '(1.3, -2.4)' },
    { source: 'P := (1,)', value: [4], literal: '(4,)' },
    { source: 'P := (1, 2, 3)', value: [4, 5, 6], literal: '(4, 5, 6)' },
    { source: 'L := [1, 2]', value: [3, -4], literal: '[3, -4]' },
    { source: 'L := [true]', value: [false], literal: '[false]' },
    {
      source: 'L := [i, 2]',
      value: [
        [0, 1],
        [2, -1],
      ],
      literal: '[0 + 1i, 2 - 1i]',
    },
    {
      source: 'L := [(0, 0), (1, 2)]',
      value: [
        [0.5, 0],
        [1, -2],
      ],
      literal: '[(0.5, 0), (1, -2)]',
    },
    { source: 'L := []', value: [], literal: '[]' },
    { source: 'T := (1, 2i)', value: [3, [0, -1]], literal: '(3, 0 - 1i)' },
    { source: 'L := [[1, 2], [3]]', value: [[4, 5], [6]], literal: '[[4, 5], [6]]' },
    { source: 'S := {1, 2}', value: [2.5, -1], literal: '{2.5, -1}' },
    // Ticket 2391: a string, what would end it or read as a placeholder escaped.
    { source: "s := 'a'", value: 'peak', literal: "'peak'" },
    { source: "s := 'a'", value: '', literal: "''" },
    { source: "s := 'a'", value: "it's", literal: '"it\'s"' },
    { source: "s := 'a'", value: 'say "hi", it\'s ${a}', literal: "'say \"hi\", it\\'s \\${a}'" },
    { source: "s := ['a', 'b']", value: ['c', 'c'], literal: "['c', 'c']" },
  ];
  for (const { source, value, literal } of cases) {
    const before = compile([{ id: 'c', source, editable: true }]);
    const type = before.value.plan.editables!.c.type;
    const written = editableLiteral(type, value);
    t.equal(written, literal, `${source} with ${JSON.stringify(value)}`);
    const name = source.split(':=')[0].trim();
    const after = compile([{ id: 'c', source: `${name} := ${written}`, editable: true }]);
    t.deepEqual(problems(after.diagnostics), [], `${written} is an editable literal`);
    t.deepEqual(after.value.plan.editables!.c.type, type, `${written} keeps the type`);
    const ev = createEvaluator(after.value, ctx);
    t.deepEqual(ev.editable('c'), value, `${written} reads back as the value`);
  }
  t.end();
});

test('2421: an editable part and a slider of the same value give the same numbers', t => {
  // A chaotic orbit, so one differing bit in the start shows.
  const orbit = (start: CellInput[], change: (ev: ReturnType<typeof createEvaluator>) => void) => {
    const compiled = compile([
      { id: 'F', source: 'F(p, q, s) := (q, -0.3 * q + p - p^3 + 0.5 * cos(1.2 * s))' },
      ...start,
      { id: 'o', source: '{ flow(F(x, y, t), (a, b), t) : t in 150..400..5 }' },
    ]);
    t.deepEqual(problems(compiled.diagnostics), [], 'no problem');
    const ev = createEvaluator(compiled.value, ctx);
    const points = () => {
      const [set] = Object.values(
        ev.run(ev.all(), { ranges: { 'axis:x': [-2, 2], 'axis:y': [-2, 2] } } as never).sets
      );
      return [[...set.xs], [...set.ys]];
    };
    const before = points();
    change(ev);
    return [before, points()];
  };
  const range = { min: -2, max: 2 };
  const sliders = orbit(
    [
      { id: 'A', source: 'a := 0.5', slider: range },
      { id: 'B', source: 'b := 0', slider: range },
    ],
    ev => {
      ev.setUniform('def:a' as never, 0.3);
      ev.setUniform('def:b' as never, 0.1);
    }
  );
  const editable = orbit([{ id: 'P', source: '(a, b) := (0.5, 0)', editable: true }], ev =>
    ev.setEditable('P', [0.3, 0.1])
  );
  t.ok(sliders[0][0].length > 40, 'the orbit draws');
  t.notDeepEqual(sliders[0], sliders[1], 'and follows its start');
  t.deepEqual(editable, sliders, 'bit for bit, before and after a change');
  t.end();
});

test('2376: the editable condition is a uniform condition of live values', t => {
  const cells: CellInput[] = [
    { id: 'on', source: 'on := true', editable: true },
    { id: 'P', source: 'P := (1, 2)', editable: true, display: { editable: 'on' } },
    { id: 'k', source: 'k := 2', slider: { min: 0, max: 4 }, display: { editable: 'P[0] < k' } },
    { id: 'd', source: 'P' },
  ];
  const compiled = compile(cells);
  t.deepEqual(problems(compiled.diagnostics), [], 'no problem, on a definition or a slider');
  const ev = createEvaluator(compiled.value, ctx);
  const uniforms = compiled.value.plan.stages.filter(s => s.kind === 'cpu-uniforms');
  const refresh = () =>
    ev.run(
      uniforms.map(s => s.id),
      { ranges: {} }
    );
  refresh();
  t.equal(ev.display('P').editable, 1, 'on is true');
  t.equal(ev.display('k').editable, 1, '1 < 2');
  ev.setEditable('on', false);
  ev.setEditable('P', [3, 2]);
  refresh();
  t.equal(ev.display('P').editable, 0, 'on is false now');
  t.equal(ev.display('k').editable, 0, '3 < 2 is false');

  const bad = compile([
    { id: 'P', source: 'P := (1, 2)', editable: true, display: { editable: 'x > 0' } },
    { id: 'Q', source: 'Q := (1, 2)', editable: true, display: { editable: '2' } },
  ]);
  t.deepEqual(
    problems(bad.diagnostics).map(d => [d.cellId, d.path, d.code]),
    [
      ['P', ['cells', 'P', 'display', 'editable'], 'display-reads'],
      ['Q', ['cells', 'Q', 'display', 'editable'], 'display-value'],
    ],
    'a condition that reads an axis, or a number, is an error at the condition'
  );
  t.end();
});
