/**
 * Ticket 2375 (D60 E1): a cell marked editable whose value is a literal
 * stays live. Its numbers are uniform-rate wherever they are read (a
 * curve, a point, a complex field), the plan describes it
 * (`Plan.editables`), and `Evaluator.setEditable` changes what its
 * dependents compute with no new plan or shader.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput, Diagnostic, ProgramInput } from '../analysis/input.js';
import { stagesTriggeredBy, type Plan, type Stage } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import { createEvaluator } from './evaluator.js';
import { drawingTexts } from './format.js';
import { editableValueProblem, type EditableValue } from './editable-value.js';
import { limitMessage } from '../analysis/limits.js';

const registry = composeRegistry([]);
const ctx = { registry };

const program = (cells: CellInput[]): ProgramInput => ({ cells, axes: ['x', 'y'], complex: 'z' });

function compile(cells: CellInput[]) {
  return compileProgram(program(cells), ctx);
}

/** Errors and warnings: what "no diagnostic" means for a plan (infos describe cells). */
const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

const stageOf = (plan: Plan, cellId: string): Stage => {
  const id = plan.cells[cellId].stages.at(-1)!;
  return plan.stages.find(s => s.id === id)!;
};

/** Each type D60 E1 names, its literal, and a curve, a point and a complex field that read it. */
const CASES: {
  type: string;
  value: string;
  curve: string;
  point: string;
  field: string;
  next: EditableValue;
}[] = [
  {
    type: 'a real',
    value: 'a := -1.5',
    curve: 'y = a * x',
    point: '(a, 1)',
    field: 'z - a',
    next: 2,
  },
  {
    type: 'a boolean',
    value: 'a := true',
    curve: 'y = if(a, x, -x)',
    point: '(if(a, 1, 0), 1)',
    field: 'if(a, z, -z)',
    next: false,
  },
  {
    type: 'a complex number',
    value: 'a := 2 + 3i',
    curve: 'y = re(a) * x',
    point: 'a',
    field: 'z - a',
    next: [-1, 0.5],
  },
  {
    type: 'a tuple of reals',
    value: 'a := (1, 2)',
    curve: 'y = a[0] * x + a[1]',
    point: 'a',
    field: 'z - (a[0] + a[1] * i)',
    next: [3, -4],
  },
  {
    type: 'a list of reals',
    value: 'a := [1, 2, 3]',
    curve: 'y = sum(a) * x',
    point: '(a[1], 0)',
    field: 'z - a[2]',
    next: [4, 5, 6],
  },
  {
    type: 'a list of booleans',
    value: 'a := [true, false]',
    curve: 'y = if(a[1], x, -x)',
    point: '(if(a[0], 1, 0), 1)',
    field: 'if(a[0], z, -z)',
    next: [false, true],
  },
  {
    type: 'a list of complex numbers',
    value: 'a := [1 + i, -2i]',
    curve: 'y = im(a[1]) * x',
    point: 'a[0]',
    field: 'z - a[1]',
    next: [
      [0, 0],
      [1, 1],
    ],
  },
  {
    type: 'a list of points',
    value: 'a := [(0, 0), (1, -2)]',
    curve: 'y = a[1][1] * x',
    point: 'a',
    field: 'z - a[1][0]',
    next: [
      [5, 6],
      [7, 8],
    ],
  },
  // Ticket 2391: what reads a string compares its text.
  {
    type: 'a string',
    value: "a := 'peak'",
    curve: "y = if(a == 'peak', x, -x)",
    point: "(if('${a}!' == 'peak!', 1, 0), 1)",
    field: "if(a != 'peak', z, -z)",
    next: 'trough',
  },
  {
    type: 'a list of strings',
    value: "a := ['p', 'q']",
    curve: "y = if(a[1] == 'q', x, -x)",
    point: '(if(a[0] == a[1], 1, 0), 1)',
    field: "if(a[0] == 'p', z, -z)",
    next: ['r', 'r'],
  },
  // Ticket 2390: the owner's decision, 2026-12-17.
  {
    type: 'a tuple with a complex part',
    value: 'a := (1, 2i)',
    curve: 'y = a[0] * x + im(a[1])',
    point: 'a[1]',
    field: 'z - a[1] * a[0]',
    next: [3, [1, -1]],
  },
  // Ticket 1912.
  {
    type: 'a list of points with a number each',
    value: 'a := [((1, 2), 3), ((4, 5), 6)]',
    curve: 'y = a[0][1] * x + a[1][0][0]',
    point: 'a[1][0]',
    field: 'z - a[0][0][1]',
    next: [
      [[5, 6], 7],
      [[8, 9], 1],
    ],
  },
  {
    type: 'a list of lists',
    value: 'a := [[1, 2], [3]]',
    curve: 'y = sum(a[0]) * x + a[1][0]',
    point: '(a[0][1], a[1][0])',
    field: 'z - a[0][0]',
    next: [[4, 5], [6]],
  },
  {
    type: 'a set of reals',
    value: 'a := {1, 2, 3}',
    curve: 'y = sum(a) * x',
    point: '(max(a), 0)',
    field: 'z - sum(a)',
    next: [4, 5, 6],
  },
  {
    type: 'a set of points',
    value: 'a := {(0, 0), (1, -2)}',
    curve: 'y = sum(a)[1] * x',
    point: 'a',
    field: 'z - sum(a)[0]',
    next: [
      [5, 6],
      [7, 8],
    ],
  },
  {
    type: 'a list of sets',
    value: 'a := [{1, 2}, {3}]',
    curve: 'y = sum(a[0]) * x',
    point: '(sum(a[1]), 1)',
    field: 'z - sum(a[0])',
    next: [[4, 5], [6]],
  },
];

const cellsOf = (c: (typeof CASES)[number], editable = true): CellInput[] => [
  { id: 'a', source: c.value, ...(editable ? { editable: true } : {}) },
  { id: 'curve', source: c.curve },
  { id: 'point', source: c.point },
  { id: 'field', source: c.field },
];

test('each editable type plans with no diagnostic and is uniform-rate in a curve, a point and a field', t => {
  for (const c of CASES) {
    const { value, diagnostics } = compile(cellsOf(c));
    t.deepEqual(problems(diagnostics), [], `${c.type}: no diagnostic`);
    const { plan } = value;
    const entry = plan.editables?.a;
    t.ok(entry, `${c.type}: the plan describes the cell`);
    if (!entry) continue;
    t.equal(entry.symbol, 'def:a', `${c.type}: its symbol`);
    t.equal(stageOf(plan, 'curve').kind, 'cpu-sample-curve', `${c.type}: a curve`);
    t.equal(stageOf(plan, 'point').kind, 'cpu-points', `${c.type}: a point`);
    t.equal(stageOf(plan, 'field').kind, 'gpu-field', `${c.type}: a field`);
    for (const cell of ['curve', 'point', 'field']) {
      const reruns = new Set(
        entry.numbers.flatMap(n => stagesTriggeredBy(plan, { kind: 'uniform', symbol: n.symbol }))
      );
      t.ok(reruns.has(stageOf(plan, cell).id), `${c.type}: a change re-runs the ${cell}`);
    }
    // A number is a slot, never a folded literal.
    for (const n of entry.numbers) {
      const slot = plan.slots.find(s => s.source.kind === 'slider' && s.source.symbol === n.symbol);
      if (slot) t.equal(slot.source.kind, 'slider', `${c.type}: ${n.symbol} is a slot`);
    }
    t.deepEqual(JSON.parse(JSON.stringify(plan)), plan, `${c.type}: the plan is plain JSON`);
  }
  t.end();
});

test('without editable, the same literals fold as before', t => {
  for (const c of CASES) {
    const { value, diagnostics } = compile(cellsOf(c, false));
    t.deepEqual(problems(diagnostics), [], `${c.type}: no diagnostic`);
    t.equal(value.plan.editables, undefined, `${c.type}: no live cell`);
    t.deepEqual(
      value.plan.slots.filter(s => s.source.kind === 'slider'),
      [],
      `${c.type}: no slider slot`
    );
  }
  t.end();
});

test('setEditable changes what dependents compute, with no new plan', t => {
  for (const c of CASES) {
    const compiled = compile(cellsOf(c)).value;
    const ev = createEvaluator(compiled, ctx);
    const view = {
      ranges: { 'axis:x': [-1, 1], 'axis:y': [-1, 1] } as Record<SymbolId, [number, number]>,
    };
    const before = ev.run(ev.all(), view);
    const field = stageOf(compiled.plan, 'field').id;
    const packed = new Float32Array(ev.packUniforms(field)).slice();
    const curve = stageOf(compiled.plan, 'curve').id;
    const point = stageOf(compiled.plan, 'point').id;
    const ys = before.curves[curve].ys.slice();
    const xs = [...before.sets[point].xs, ...before.sets[point].ys];

    t.equal(
      editableValueProblem(compiled.plan.editables!.a, c.next),
      undefined,
      `${c.type}: accepted`
    );
    const rerun = ev.setEditable('a', c.next);
    t.deepEqual(ev.editable('a'), c.next, `${c.type}: reads back`);
    t.ok(rerun.length > 0, `${c.type}: stages to re-run`);
    const after = ev.run(rerun, view);
    t.notDeepEqual([...after.curves[curve].ys], [...ys], `${c.type}: the curve changed`);
    t.notDeepEqual(
      [...after.sets[point].xs, ...after.sets[point].ys],
      xs,
      `${c.type}: the point changed`
    );
    t.notDeepEqual(
      [...new Float32Array(ev.packUniforms(field))],
      [...packed],
      `${c.type}: the field's uniforms changed`
    );
    t.deepEqual(ev.setEditable('a', c.next), [], `${c.type}: the same value re-runs nothing`);
  }
  t.end();
});

test("a field's WGSL does not hold the value: another value builds the same shader", t => {
  for (const c of CASES) {
    const one = compile(cellsOf(c)).value;
    const other = compile([
      {
        id: 'a',
        source: c.value.replace(/\d/g, d => String((Number(d) + 3) % 10)),
        editable: true,
      },
      ...cellsOf(c).slice(1),
    ]).value;
    const field = (p: typeof one) => {
      const code = p.code[stageOf(p.plan, 'field').id];
      return code.kind === 'wgsl' ? code.module : '';
    };
    t.ok(field(one).length > 0, `${c.type}: a module`);
    t.equal(field(other), field(one), `${c.type}: the same WGSL`);
  }
  t.end();
});

test('the value read back, and a value of another shape refused', t => {
  const compiled = compile([
    { id: 'p', source: 'P := (1, 2)', editable: true },
    { id: 'w', source: 'w := 2 - 3i', editable: true },
    { id: 'on', source: 'on := !false', editable: true },
    { id: 'q', source: 'q := 1/4', editable: true },
    { id: 'e', source: 'e := []', editable: true },
    { id: 'r', source: 'r := 1..3', editable: true },
    { id: 's', source: 's := 0..-1..-0.5', editable: true },
  ]).value;
  const { plan } = compiled;
  const ev = createEvaluator(compiled, ctx);
  t.deepEqual(ev.editable('p'), [1, 2], 'a point');
  t.deepEqual(ev.editable('w'), [2, -3], 'a complex number');
  t.equal(ev.editable('on'), true, 'a boolean with no names in it');
  t.equal(ev.editable('q'), 0.25, 'arithmetic on numbers is a literal');
  t.deepEqual(ev.editable('e'), [], 'the empty list');
  t.equal(ev.editable('nope'), undefined, 'not a live cell');
  t.deepEqual(ev.editable('r'), [1, 2, 3], 'a range is the list of its members');
  t.deepEqual(ev.editable('s'), [0, -0.5, -1], 'a range with a step');
  // Nothing reads them, and they still read back what was written.
  ev.setEditable('p', [5, 6]);
  t.deepEqual(ev.editable('p'), [5, 6], 'written with no reader');
  t.deepEqual(plan.editables?.e?.type, { kind: 'list', members: [] }, 'empty list type');
  t.equal(
    editableValueProblem(plan.editables!.p, [1, 2, 3]),
    'P takes a point of 2 numbers as [x0, x1]',
    'a tuple keeps its length'
  );
  t.equal(editableValueProblem(plan.editables!.on, 1), 'on takes `true` or `false`');
  t.throws(() => ev.setEditable('w', 2), /TypeError/, 'a number for a complex number throws');
  t.throws(() => ev.setEditable('nope', 2), /RangeError/, 'a cell that is not live throws');
  t.end();
});

test('a slider and a checkbox are live cells too; a slider clamps', t => {
  const { plan } = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'h', source: 'h := false', checkbox: true },
    { id: 'c', source: 'y = if(h, a, -a) * x' },
  ]).value;
  t.deepEqual(
    plan.editables?.a,
    {
      name: 'a',
      symbol: 'def:a',
      type: { kind: 'real' },
      numbers: [{ symbol: 'def:a', default: 1, min: 0, max: 2 }],
    },
    'a slider'
  );
  t.deepEqual(plan.editables?.h?.type, { kind: 'boolean' }, 'a checkbox');
  t.deepEqual(
    plan.editables?.h?.numbers.map(n => n.symbol),
    ['def:checkbox_h'],
    "a checkbox's hidden slider"
  );
  const ev = createEvaluator(
    compile([
      { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
      { id: 'c', source: 'y = a * x' },
    ]).value,
    ctx
  );
  ev.setEditable('a', 5);
  t.equal(ev.editable('a'), 2, 'clamped to the slider');
  t.end();
});

test('editable on anything but a named literal of an editable type is an error at the cell', t => {
  const errorOf = (cell: CellInput, extra: CellInput[] = []) =>
    compile([...extra, cell]).diagnostics.filter(
      d => d.severity === 'error' && d.cellId === cell.id
    );
  const b: CellInput = { id: 'b', source: 'b := 2' };
  const expr = errorOf({ id: 'a', source: 'a := 2 * b', editable: true }, [b]);
  t.equal(expr.length, 1, 'an expression: one error');
  t.equal(expr[0]?.phase, 'resolve');
  t.equal(expr[0]?.code, 'editable-value');
  t.deepEqual(expr[0]?.range, [5, 10], 'at the value');
  const { plan } = compile([b, { id: 'a', source: 'a := 2 * b', editable: true }]).value;
  t.equal(plan.editables, undefined, 'and it is not live');
  // Ticket 2390: a tuple holding a list is a list of tuples whose numbers are not the
  // ones written; a tuple holding a boolean has a type error of its own.
  const lifted = errorOf({ id: 's', source: 's := ([1, 2], 3)', editable: true });
  t.ok(
    lifted.some(d => d.code === 'editable-value'),
    'a tuple holding a list: nothing to write back'
  );
  const other = errorOf({ id: 's', source: 's := (true, 1)', editable: true });
  t.ok(
    other.some(d => d.code === 'editable-value'),
    'a tuple holding a boolean'
  );
  t.end();
});

test('2792: an editable list written as a series is its members', t => {
  const cases: [string, EditableValue][] = [
    [
      '[(0.3*k - 1.65, 0.6) : k in 1..3]',
      [
        [-1.35, 0.6],
        [-1.05, 0.6],
        [-0.75, 0.6],
      ],
    ],
    ['{ k^2 : k in 1..3 }', [1, 4, 9]],
    ['[1..3]', [1, 2, 3]],
    [
      '[ (m, j) : m in 0..1, j in 0..m ]',
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    ],
    [
      '[ (a, k) : k in 0..4, a := k^2, mod(k, 2) == 0 ]',
      [
        [0, 0],
        [4, 2],
        [16, 4],
      ],
    ],
    [
      '[ (y, x) : (x, y) in [(1, 2), (3, 4)] ]',
      [
        [2, 1],
        [4, 3],
      ],
    ],
    ['[ p[0] + p[1] : p in [(1, 2), (3, 4)] ]', [3, 7]],
    [
      '[ (2*cos(pi*k/3), max(k, 1)) : k in 0..1 ]',
      [
        [2, 1],
        [1, 1],
      ],
    ],
    ['(cos(0), abs(-2))', [1, 2]],
    ['[ k : k in 1..3, k > 5 ]', []],
    ["[ 'n${k}' : k in 1..2 ]", ['n1', 'n2']],
    [
      '[ k + 2i : k in 1..2 ]',
      [
        [1, 2],
        [2, 2],
      ],
    ],
  ];
  for (const [value, expected] of cases) {
    const c = compile([
      { id: 'a', source: `L := ${value}`, editable: true },
      { id: 'd', source: 'L' },
    ]);
    t.deepEqual(
      c.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
      [],
      value
    );
    t.deepEqual(createEvaluator(c.value, ctx).editable('a'), expected, `${value}: its members`);
  }
  // A drag writes one member; the rest stay.
  const c = compile([
    { id: 'a', source: 'L := [(k, 0) : k in 1..3]', editable: true },
    { id: 'c', source: 'sum(p[0] * x + p[1] * y, p in L)' },
  ]);
  const plan = c.value.plan;
  t.deepEqual(plan.editables?.a?.numbers.map(n => n.symbol).slice(0, 2), [
    'def:L[0][0]',
    'def:L[0][1]',
  ]);
  const ev = createEvaluator(c.value, ctx);
  ev.setEditable('a', [
    [1, 0],
    [5, 7],
    [3, 0],
  ]);
  t.deepEqual(
    ev.editable('a'),
    [
      [1, 0],
      [5, 7],
      [3, 0],
    ],
    'one member moved'
  );
  t.end();
});

test('2792: a series that reads another cell is an error, and a very long one a limit', t => {
  const errors = (source: string, extra: CellInput[] = []) =>
    compile([...extra, { id: 'a', source, editable: true }]).diagnostics.filter(
      d => d.severity === 'error' && d.cellId === 'a'
    );
  const n: CellInput = { id: 'n', source: 'n := 5', slider: { min: 1, max: 9, step: 1 } };
  const shadow: CellInput = { id: 'n', source: 'pi := 3' };
  const own: CellInput = { id: 'n', source: 'cos(t) := t' };
  t.equal(errors('L := [k : k in 1..n]', [n])[0]?.code, 'editable-value', "a slider's count");
  t.equal(errors('L := [k * pi : k in 1..2]', [shadow])[0]?.code, 'editable-value', 'its own pi');
  t.equal(errors('L := [cos(k) : k in 1..2]', [own])[0]?.code, 'editable-value', 'its own cos');
  t.equal(errors('L := [t : 0 <= t <= 1]')[0]?.code, 'editable-value', 'a continuous parameter');
  for (const long of ['1..1e9', '[k : k in 1..20000]', '[j + k : j in 1..1000, k in 1..1000]']) {
    t.equal(errors(`L := ${long}`)[0]?.message, limitMessage('editable-long-list'), long);
  }
  t.end();
});

test('an editable string is drawn, joined, chosen and passed as its text now (ticket 2391)', t => {
  const at = ', (0, 0))';
  const k: CellInput = { id: 'k', source: 'k := 1', slider: { min: 0, max: 2, step: 1 } };
  const cases: { value: string; text: string; next: EditableValue; was: string[]; is: string[] }[] =
    [
      { value: "'peak'", text: `text(s${at}`, next: 'a', was: ['peak'], is: ['a'] },
      { value: "'peak'", text: `tex(s${at}`, next: '', was: ['peak'], is: [''] },
      { value: "'a' + 'b'", text: `text(s${at}`, next: 'c', was: ['ab'], is: ['c'] },
      { value: "'n = ${1 + 1}'", text: `text(s${at}`, next: 'c', was: ['n = 2'], is: ['c'] },
      { value: "'p'", text: `text('<\${s}> ' + s${at}`, next: 'q', was: ['<p> p'], is: ['<q> q'] },
      { value: "['a', 'b']", text: `text(s[k]${at}`, next: ['c', 'd'], was: ['b'], is: ['d'] },
      {
        value: "['a', 'b']",
        text: "{ text(s[j] + ' ${j}', (j, 0)) : j in 0..1 }",
        next: ['c', 'd'],
        was: ['a 0', 'b 1'],
        is: ['c 0', 'd 1'],
      },
      {
        value: "{'a', 'b'}",
        text: `{ text(n${at} : n in s }`,
        next: ['c', 'd'],
        was: ['a', 'b'],
        is: ['c', 'd'],
      },
      // Beside a number and a constant text, in either branch.
      {
        value: "'p'",
        text: `text(if(k == 1, s, '<\${k}>')${at}`,
        next: 'q',
        was: ['p'],
        is: ['q'],
      },
      {
        value: "'p'",
        text: `text(if(k == 0, s, '<\${k}>')${at}`,
        next: 'q',
        was: ['<1>'],
        is: ['<1>'],
      },
      { value: "'p'", text: `text(if(k == 1, s, 'no')${at}`, next: 'q', was: ['p'], is: ['q'] },
      {
        value: "'p'",
        text: `text([s, if(k == 1, s, 'n \${k}')][k]${at}`,
        next: 'q',
        was: ['p'],
        is: ['q'],
      },
      {
        value: "'p'",
        text: `text([s, if(k == 2, s, 'n \${k}')][k]${at}`,
        next: 'q',
        was: ['n 1'],
        is: ['n 1'],
      },
    ];
  for (const c of cases) {
    const r = compile([
      { id: 's', source: `s := ${c.value}`, editable: true },
      k,
      { id: 't', source: c.text },
    ]);
    const name = `s := ${c.value}, ${c.text}`;
    t.deepEqual(problems(r.diagnostics), [], `${name}: no diagnostic`);
    const ev = createEvaluator(r.value, ctx);
    const view = { ranges: {} as Record<SymbolId, [number, number]> };
    const { id } = stageOf(r.value.plan, 't');
    t.deepEqual(drawingTexts(ev.run(ev.all(), view).drawings[id]), c.was, `${name}: as written`);
    const rerun = ev.setEditable('s', c.next);
    ev.run(rerun, view);
    t.deepEqual(drawingTexts(ev.run([id], view).drawings[id]), c.is, `${name}: as set`);
    t.deepEqual(ev.editable('s'), c.next, `${name}: read back`);
  }
  // Through a function, and against another editable string.
  const r = compile([
    { id: 's', source: "s := 'p'", editable: true },
    { id: 'b', source: "b := 'q'", editable: true },
    { id: 'f', source: "f(a) := if(a == 'q', 1, 2)" },
    { id: 'p', source: '(f(s), if(s == b, 1, 2))' },
  ]);
  t.deepEqual(problems(r.diagnostics), [], 'a function and two strings: no diagnostic');
  const ev = createEvaluator(r.value, ctx);
  const point = (stages = ev.all()) => {
    const set = ev.run(stages, { ranges: {} }).sets[stageOf(r.value.plan, 'p').id];
    return [set.xs[0], set.ys[0]];
  };
  t.deepEqual(point(), [2, 2], 'neither is equal');
  t.deepEqual(point(ev.setEditable('s', 'q')), [1, 1], 'both are');
  t.deepEqual(point(ev.setEditable('b', 'new')), [1, 2], 'a text no cell wrote');
  t.deepEqual(point(ev.setEditable('s', 'new')), [2, 1], 'set on both');
  t.equal(
    editableValueProblem(r.value.plan.editables!.s, 3),
    's takes a string',
    'a number is refused'
  );
  t.end();
});

test('where an editable string is a limit (ticket 2391)', t => {
  const cases: CellInput[] = [
    { id: 'c', source: '(1, 1)', display: { 'point-color': 'color(s)' } },
    { id: 'c', source: 'x * y', display: { 'scalar-field-color': 'colormap(@value, s)' } },
    { id: 'c', source: '(1, 1)', display: { 'point-color': "gradient(s, a, 'red', 'blue')" } },
    { id: 'c', source: "(if('${s} ${a}' == 'peak 1', 1, 2), 0)" },
  ];
  for (const cell of cases) {
    const r = compile([
      { id: 's', source: "s := 'peak'", editable: true },
      { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
      cell,
    ]);
    const d = problems(r.diagnostics);
    const what = Object.values(cell.display ?? {})[0] ?? cell.source;
    t.equal(d.length, 1, `${what}: one problem`);
    t.equal(d[0]?.code, 'not-supported', `${what}: a limit`);
    t.ok(d[0]?.message.includes(limitMessage('editable-string-use')), `${what}: the row`);
  }
  // Without editable, a string is a constant as before.
  const plain = compile([{ id: 's', source: "s := 'text'" }]);
  t.deepEqual(problems(plain.diagnostics), [], 'a string without editable');
  t.equal(plain.value.plan.texts, undefined, 'and the plan has no table of texts');
  t.end();
});

test('editable on a statement that defines nothing is an error', t => {
  const errorOf = (cell: CellInput) =>
    compile([cell]).diagnostics.filter(d => d.severity === 'error' && d.cellId === cell.id);
  for (const source of ['(1, 2)', 'f(t) := t', 'y = 2 * x']) {
    const e = errorOf({ id: 's', source, editable: true });
    t.equal(e[0]?.code, 'editable-value', source);
  }
  t.end();
});

test('editable and slider: the slider stands; editable false is a constant', t => {
  const { plan } = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 }, editable: true },
    { id: 'b', source: 'b := 3', editable: false },
    { id: 'c', source: 'y = a * b * x' },
  ]).value;
  t.deepEqual(plan.editables?.a?.numbers, [{ symbol: 'def:a', default: 1, min: 0, max: 2 }]);
  t.equal(plan.editables?.b, undefined, 'editable false folds');
  t.end();
});

test('two cells that define one editable name: one error, one set of numbers', t => {
  const r = compile([
    { id: 'p', source: 'P := (1, 2)', editable: true },
    { id: 'q', source: 'P := (3, 4)', editable: true },
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.cellId),
    ['q'],
    'the second cell only'
  );
  t.deepEqual(Object.keys(r.value.plan.editables ?? {}), ['p']);
  t.end();
});

test('an editable destructure makes each name live; its value is the tuple (ticket 2390)', t => {
  const cells: CellInput[] = [
    { id: 'ab', source: '(a, b) := (1, 2i)', editable: true },
    { id: 'curve', source: 'y = a * x' },
    { id: 'point', source: 'b' },
    { id: 'field', source: 'z - b * a' },
  ];
  const r = compile(cells);
  t.deepEqual(problems(r.diagnostics), [], 'no diagnostic');
  const compiled = r.value;
  const { plan } = compiled;
  const entry = plan.editables?.ab;
  t.ok(entry, 'the plan describes the cell');
  t.equal(entry?.name, '(a, b)', 'named by its pattern');
  t.deepEqual(
    entry?.type,
    { kind: 'tuple', components: [{ kind: 'real' }, { kind: 'complex' }] },
    'a tuple of its components'
  );
  t.deepEqual(Object.keys(plan.editables ?? {}), ['ab'], 'one live cell');
  t.equal(stageOf(plan, 'curve').kind, 'cpu-sample-curve', 'a curve');
  t.equal(stageOf(plan, 'point').kind, 'cpu-points', 'a point');
  t.equal(stageOf(plan, 'field').kind, 'gpu-field', 'a field');
  const ev = createEvaluator(compiled, ctx);
  t.deepEqual(ev.editable('ab'), [1, [0, 2]], 'reads back as the tuple');
  const view = {
    ranges: { 'axis:x': [-1, 1], 'axis:y': [-1, 1] } as Record<SymbolId, [number, number]>,
  };
  const before = ev.run(ev.all(), view);
  const curve = stageOf(plan, 'curve').id;
  const point = stageOf(plan, 'point').id;
  const ys = [...before.curves[curve].ys];
  const rerun = ev.setEditable('ab', [3, [1, 1]]);
  const after = ev.run(rerun, view);
  t.notDeepEqual([...after.curves[curve].ys], ys, 'a changed the curve');
  t.deepEqual([after.sets[point].xs[0], after.sets[point].ys[0]], [1, 1], 'b moved the point');
  t.equal(
    editableValueProblem(entry!, [1, 2]),
    '(a, b) takes a tuple of 2 as [a number, a complex number as [re, im]]',
    'a value of another shape'
  );

  // The names read as written; without editable it is a constant as before.
  const plain = compile([
    { id: 'ab', source: '(a, b) := (1, 2)' },
    { id: 'p', source: '(a, b)' },
  ]);
  t.equal(plain.value.plan.editables, undefined, 'without editable: no live cell');
  const real = compile([
    { id: 'ab', source: '(a, b) := (1, 2)', editable: true },
    { id: 'p', source: '(a, b)' },
  ]);
  t.deepEqual(problems(real.diagnostics), [], 'a pair of reals: no diagnostic');
  t.deepEqual(
    real.value.plan.editables?.ab?.numbers.map(n => n.default),
    [1, 2],
    'its numbers'
  );

  // A count that does not match is the destructure's own type error, as without editable.
  const count = compile([{ id: 'ab', source: '(a, b) := (1, 2, 3)', editable: true }]);
  const errors = count.diagnostics.filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'a wrong count: one error');
  t.equal(errors[0]?.phase, 'type', "the destructure's own");
  const expr = compile([{ id: 'ab', source: '(a, b) := (1, x)', editable: true }]);
  t.ok(
    expr.diagnostics.some(d => d.code === 'editable-value'),
    'a value with a name in it'
  );
  t.end();
});
