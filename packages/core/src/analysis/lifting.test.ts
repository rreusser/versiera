/**
 * Ticket 1345, D53 §7: an expression that reads a collection where one
 * value is expected is computed once per member. Sets multiply; lists
 * pair by position; a collection is one factor however it is reached;
 * where a collection is required, nothing lifts.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { analyze } from './analyze.js';
import { createInterpreter } from './fold.js';
import type { CellInput, Diagnostic, PerSample, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = { ranges: { [X]: [-1, 11] as [number, number], [Y]: [-3, 3] as [number, number] } };

const PER_SAMPLE: PerSample = {
  'point-set': ['pointSize', 'opacity'],
  circle: ['lineWidth', 'opacity'],
  text: ['fontSize', 'opacity'],
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const BASE: Cells = {
  ca: 'a := {1, 2, 3}',
  cb: 'b := {4, 5}',
  cm: 'm := [1, 2, 3]',
  cc: 'c := [4, 5, 6]',
};

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, perSample: PER_SAMPLE, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

const errorsOn = (diagnostics: readonly Diagnostic[], cellId = 'out') =>
  diagnostics.filter(d => d.cellId === cellId && d.severity === 'error');

/** What cell `out` draws: its points, or its drawings' positions. */
function drawn(cells: Cells) {
  const r = compile(cells);
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), VIEW);
  const stage = r.value.plan.cells.out?.stages.at(-1);
  const set = stage === undefined ? undefined : out.sets[stage];
  const drawing = stage === undefined ? undefined : out.drawings[stage];
  let members: number[][] = [];
  if (set) {
    members = [...set.xs].map((x, i) => [x, set.ys[i]]).filter(([x, y]) => Number.isFinite(x + y));
  } else if (drawing) {
    members = drawing.starts.slice(0, -1).map(s => [drawing.values[s], drawing.values[s + 1]]);
  }
  return { r, set, drawing, members };
}

/** A definition's value, folded as the plan folds it. */
function valueOf(cells: Cells, name: string) {
  const r = analyze(input(cells), ctx);
  const it = createInterpreter(ctx.registry, r.value.symbols);
  for (const [symbol, node] of r.value.definitions) {
    if (r.value.symbols.get(symbol).name === name) {
      return it.raw(node as never, r.value.definitions as never);
    }
  }
  return undefined;
}

/** Ticket 1345 "What must work": [cells, count, first, last, the whole list in order]. */
const WORKS: [Cells, number, number[], number[], number[][]?][] = [
  [{ out: '(a, b)' }, 6, [1, 4], [3, 5]],
  [
    { out: '(m, c)' },
    3,
    [1, 4],
    [3, 6],
    [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
  ],
  [{ out: '(a, m)' }, 9, [1, 1], [3, 3]],
  [{ out: '(m, c + a)' }, 9, [1, 5], [3, 9]],
  [{ out: '(a, a^2)' }, 3, [1, 1], [3, 9]],
  [{ d: 'd := 2 * a', out: '(a, d)' }, 3, [1, 2], [3, 6]],
  // A choice reads the member its condition does (ticket 2826).
  [{ out: '(m, if(m > 1, m, 0))' }, 3, [1, 0], [3, 3]],
  [{ d: 'd := if(m > 1, m, 2 * m)', out: '(m, d)' }, 3, [1, 2], [3, 3]],
  [
    { out: '(m, 2 * m)' },
    3,
    [1, 2],
    [3, 6],
    [
      [1, 2],
      [2, 4],
      [3, 6],
    ],
  ],
  [{ out: 'circle((a, 0), 0.2)' }, 3, [1, 0], [3, 0]],
  [
    { out: "text('${m}', (m, c))" },
    3,
    [1, 4],
    [3, 6],
    [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
  ],
  [{ f: 'f(u) := u^2 + a', out: '(a, f(a))' }, 3, [1, 2], [3, 12]],
  [{ out: '{ (p, q) : p in a, q in a }' }, 9, [1, 1], [3, 3]],
  [
    { out: '[ (p, q) : p in m, q in c ]' },
    9,
    [1, 4],
    [3, 6],
    [
      [1, 4],
      [1, 5],
      [1, 6],
      [2, 4],
      [2, 5],
      [2, 6],
      [3, 4],
      [3, 5],
      [3, 6],
    ],
  ],
  [{ out: '(set(m), set(c))' }, 9, [1, 4], [3, 6]],
  [{ P: 'P := [ (k, k^2) : k in 1..4 ]', out: 'circle(P, 0.1)' }, 4, [1, 1], [4, 16]],
  [
    { P: 'P := [ (k, k^2) : k in 1..4 ]', out: 'P + (0, 1)' },
    4,
    [1, 2],
    [4, 17],
    [
      [1, 2],
      [2, 5],
      [3, 10],
      [4, 17],
    ],
  ],
  // A literal written in place lifts as if named; read twice, two lists pair.
  [{ out: '({1, 2} * 3, 0)' }, 2, [3, 0], [6, 0]],
  [{ out: '([1, 2] + [10, 20], 0)' }, 2, [11, 0], [22, 0]],
  // A tuple never lifts: `(1, 2) + P` varies over `P` only.
  [{ P: 'P := [(0, 0), (1, 1)]', out: '(1, 2) + P' }, 2, [1, 2], [2, 3]],
  // A comprehension's element that reads a set: one comprehension per
  // member, each member's points drawn.
  [{ out: '{ (k, a) : k in 1..2 }' }, 6, [1, 1], [2, 3]],
  [{ out: '{ circle((k, a), 0.1) : k in 1..2 }' }, 6, [1, 1], [2, 3]],
  // `min(a, b)` needs numbers: it lifts (D53 §7).
  [{ out: '(m, min(m, 2))' }, 3, [1, 1], [3, 2]],
];

test('1345: every line of "What must work" draws its members, lists in order', t => {
  for (const [extra, count, first, last, all] of WORKS) {
    const label = String(extra.out);
    const { r, members } = drawn({ ...BASE, ...extra });
    t.deepEqual(problems(r.diagnostics), [], `${label}: no problems`);
    t.equal(members.length, count, `${label}: ${count} members`);
    t.deepEqual(members[0], first, `${label}: first ${JSON.stringify(first)}`);
    t.deepEqual(members.at(-1), last, `${label}: last ${JSON.stringify(last)}`);
    if (all) t.deepEqual(members, all, `${label}: in order`);
  }
  t.end();
});

test('1345: a lifted definition is a list with lists only, a set as soon as a set is read', t => {
  t.equal(valueOf({ ...BASE, d2: 'd2 := 2 * m', k: 'k := d2[1]' }, 'k'), 4, 'd2[1] is 4');
  t.equal(valueOf({ ...BASE, d2: 'd2 := 2 * m', k: 'k := length(d2)' }, 'k'), 3, 'three members');
  t.equal(valueOf({ ...BASE, e: 'e := 2 * a', k: 'k := sum(e)' }, 'k'), 12, 'sum of 2a is 12');
  const r = compile({ ...BASE, e: 'e := 2 * a', out: 'e[0]' });
  const [err] = errorsOn(r.diagnostics);
  t.equal(err?.phase, 'type', 'e[0]: a type error');
  t.match(err?.message ?? '', /set/, `e[0]: ${err?.message}`);
  t.end();
});

test('1345: where a collection is required, nothing lifts', t => {
  // Each reads the collection itself; a value computed from it, then
  // read as one value, lifts: `sum(a) * a` is three members, `6 * member`.
  const values: [Cells, number][] = [
    [{ k: 'k := sum(a)' }, 6],
    [{ k: 'k := prod(a)' }, 6],
    [{ k: 'k := length(m)' }, 3],
    [{ k: 'k := m[2]' }, 3],
    [{ k: 'k := first(m)' }, 1],
    [{ k: 'k := last(m)' }, 3],
    [{ k: 'k := length(join(m, c))' }, 6],
    [{ k: 'k := length(set(m))' }, 3],
    [{ k: 'k := min(a)' }, 1],
    [{ k: 'k := max(m)' }, 3],
    [{ k: 'k := sum(q, q in a)' }, 6],
  ];
  for (const [cells, expected] of values) {
    t.equal(valueOf({ ...BASE, ...cells }, 'k'), expected, `${String(cells.k)} is ${expected}`);
  }
  const { r, members } = drawn({ ...BASE, out: '(sum(a) * a, 0)' });
  t.deepEqual(problems(r.diagnostics), [], 'sum(a) * a: no problems');
  t.deepEqual(
    members.map(p => p[0]),
    [6, 12, 18],
    'sum(a) * a is three members, each 6 * member'
  );
  const poly = drawn({ ...BASE, P: 'P := [(0, 0), (1, 0), (0, 1)]', out: 'polygon(P)' });
  t.deepEqual(problems(poly.r.diagnostics), [], 'polygon(P): no problems');
  t.equal(poly.drawing?.count, 1, 'polygon(P) is one polygon, not three');
  t.end();
});

test('1345: lists of different lengths', t => {
  const r = compile({ out: '[1, 2, 3] + [1, 2]' });
  const errs = errorsOn(r.diagnostics);
  t.equal(errs.length, 1, 'one error');
  t.equal(errs[0]?.phase, 'type', 'a type error when both lengths are constant');
  t.match(errs[0]?.message ?? '', /lists of different lengths .*has 3.*has 2/, errs[0]?.message);

  // A length that follows a slider: nothing is drawn while they differ.
  const cells: Cells = {
    n: { source: 'n := 3', slider: { min: 1, max: 5, step: 1 } },
    L: 'L := [ k : k in 1..n ]',
    out: '(L, [10, 20, 30])',
  };
  const ok = drawn(cells);
  t.deepEqual(problems(ok.r.diagnostics), [], 'no plan-time problem');
  t.deepEqual(
    ok.members,
    [
      [1, 10],
      [2, 20],
      [3, 30],
    ],
    'equal lengths: paired'
  );
  const ev = createEvaluator(ok.r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stage = ok.r.value.plan.cells.out.stages.at(-1)!;
  const moved = ev.run(ev.setUniform(symbolId('def:n'), 2), VIEW).sets[stage];
  const finite = [...moved.xs].filter((x, i) => Number.isFinite(x + moved.ys[i]));
  t.equal(finite.length, 0, 'lengths 2 and 3: nothing is drawn');
  t.end();
});

test('1345: a length that follows a slider lifts over the range', t => {
  const cells: Cells = {
    n: { source: 'n := 3', slider: { min: 1, max: 5, step: 1 } },
    r: 'r := 1..n',
    out: '(r, r^2)',
  };
  const { r, members } = drawn(cells);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(
    members,
    [
      [1, 1],
      [2, 4],
      [3, 9],
    ],
    'three members'
  );
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stage = r.value.plan.cells.out.stages.at(-1)!;
  const moved = ev.run(ev.setUniform(symbolId('def:n'), 5), VIEW).sets[stage];
  t.equal(moved.xs.length, 5, 'n = 5: five members');
  t.end();
});

test('1345: a display expression reads the member', t => {
  const cells: Cells = {
    s: 's := { k : k in 1..3 }',
    out: { source: '(s, s^2)', display: { pointSize: '4 + 2*s', opacity: 's / 3' } },
  };
  const { r, set, members } = drawn(cells);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(members, [
    [1, 1],
    [2, 4],
    [3, 9],
  ]);
  t.equal(r.value.plan.display.out.pointSize.kind, 'sample', 'computed per member');
  t.deepEqual([...set!.attributes!.pointSize], [6, 8, 10], 'a size per member');
  const opacity = [...set!.attributes!.opacity].map(v => Math.round(v * 1000) / 1000);
  t.deepEqual(opacity, [0.333, 0.667, 1], 'an opacity per member');

  const drawings = drawn({
    s: 's := { k : k in 1..3 }',
    out: { source: 'circle((s, 0), 0.2)', display: { opacity: 's / 3' } },
  });
  t.deepEqual(problems(drawings.r.diagnostics), [], 'drawings: no problems');
  t.equal(drawings.r.value.plan.display.out.opacity.kind, 'sample', 'drawings: per member');

  // A collection the value does not read: a limit.
  const other = compile({
    s: 's := { k : k in 1..3 }',
    q: 'q := { k : k in 1..2 }',
    out: { source: '(s, s^2)', display: { pointSize: '2 * q' } },
  });
  t.deepEqual(
    errorsOn(other.diagnostics).map(d => d.limit),
    ['lifted-display']
  );

  t.end();
});

test('1346: lifting into a relation or a graph draws a family; a field of points is a limit', t => {
  for (const source of ['y = a * x', 'a * x']) {
    const r = compile({ ...BASE, out: source });
    t.deepEqual(errorsOn(r.diagnostics), [], `${source}: no error`);
  }
  const r = compile({ ...BASE, out: '(x, a)' });
  const errs = errorsOn(r.diagnostics);
  t.equal(errs.length, 1, '(x, a): one error');
  t.equal(errs[0]?.code, 'not-supported', '(x, a): not-supported');
  t.match(errs[0]?.message ?? '', /position reads the axes/, errs[0]?.message);
  t.end();
});

test('1345: a curve does not lift (D53 §4)', t => {
  const r = compile({ C: 'C := { (cos(t), sin(t)) : 0 <= t <= 1 }', out: 'C + (1, 0)' });
  const [err] = errorsOn(r.diagnostics);
  t.equal(err?.code, 'step-needed', err?.message);
  t.end();
});

test('1345: a product past the cap is a limit that states the size', t => {
  const r = compile({
    p: 'p := { k : k in 1..100 }',
    q: 'q := { k : k in 1..100 }',
    s: 's := { k : k in 1..100 }',
    out: '(p, q + s)',
  });
  const [err] = errorsOn(r.diagnostics);
  t.equal(err?.code, 'not-supported', 'not-supported');
  t.match(err?.message ?? '', /1000000 members, more than 65536/, err?.message);
  t.end();
});

test('1381: a member that is a collection is lifted again (D53 §7)', t => {
  const L = { L: 'L := [[1, 2], [3, 4]]' };
  const values: [Cells, string, number][] = [
    [{ v: 'v := [[1, 2], [3, 4]] + 1', k: 'k := v[0][0]' }, 'v[0][0]', 2],
    [{ v: 'v := [[1, 2], [3, 4]] + 1', k: 'k := v[1][1]' }, 'v[1][1]', 5],
    [{ v: 'v := [[1, 2], [3, 4]] + 1', k: 'k := length(v)' }, 'length(v)', 2],
    [{ ...L, k: 'k := sum(L[1] + 1)' }, 'sum(L[1] + 1)', 9],
    // One factor however it is reached, at every depth: `L + L` is `2 * L`.
    [{ ...L, v: 'v := L + L', k: 'k := v[1][0]' }, 'L + L, [1][0]', 6],
    [{ ...L, v: 'v := L + L', k: 'k := length(v[1])' }, 'L + L, length of [1]', 2],
    // Lists pair at the outer level: each row with one number.
    [{ v: 'v := [[1, 2], [3, 4]] + [10, 20]', k: 'k := v[0][1]' }, 'paired, [0][1]', 12],
    [{ v: 'v := [[1, 2], [3, 4]] + [10, 20]', k: 'k := v[1][0]' }, 'paired, [1][0]', 23],
    // Two lists of lists pair row by row, then member by member.
    [{ ...L, v: 'v := L * [[10, 20], [30, 40]]', k: 'k := v[1][1]' }, 'rows paired', 160],
    // Three deep.
    [{ v: 'v := [[[1, 2]], [[3, 4]]] + 1', k: 'k := v[1][0][1]' }, 'three deep', 5],
    // A comprehension whose members are lists.
    [{ v: 'v := [ [k, 1] : k in 1..3 ] * 2', k: 'k := v[2][0]' }, 'comprehension', 6],
    // A set multiplies at the outer level: four lists.
    [{ v: 'v := {[1, 2], [3, 4]} * {1, 10}', k: 'k := length(v)' }, 'sets, length', 4],
    [{ v: 'v := {[1, 2], [3, 4]} * {1, 10}', k: 'k := sum({ sum(r) : r in v })' }, 'sets', 110],
    // An inner list whose length follows a slider.
    [{ n: 'n := 2', v: 'v := [[k : k in 1..n]] + 1', k: 'k := sum(v[0])' }, 'inner slider', 5],
  ];
  for (const [cells, label, want] of values) {
    t.equal(valueOf(cells, 'k'), want, `${label} is ${want}`);
    t.deepEqual(problems(compile(cells).diagnostics), [], `${label}: no problems`);
  }
  // Points: each member's points drawn.
  const { r, members } = drawn({ out: '[[(0, 0), (1, 0)], [(0, 1)]] + (2, 3)' });
  t.deepEqual(problems(r.diagnostics), [], 'points: no problems');
  t.deepEqual(
    members,
    [
      [2, 3],
      [3, 3],
      [2, 4],
    ],
    'points: every point, moved'
  );
  t.end();
});

test('1380: a display reads the member of a collection written out', t => {
  const defs: Cells = {
    a: 'a := {1, 2, 3}',
    w: 'W := [1, 3]',
    s: 'S := {5, 7}',
    p: 'P := [(3, 4), (6, 8)]',
  };
  const cases: [string, string, number[]][] = [
    ['(a, a^2)', '2 * a', [2, 4, 6]],
    // The collection alone is its member.
    ['(a, a^2)', 'a', [1, 2, 3]],
    ['P * 2', 'abs(P)', [5, 10]],
    // Several collections: each is read where the member stands.
    ['(S, W)', '10 * S + W', [51, 71, 53, 73]],
    ['(S, W)', 'S + @index', [5, 8, 7, 10]],
  ];
  for (const [source, pointSize, want] of cases) {
    const { r, set } = drawn({ ...defs, out: { source, display: { pointSize } } });
    t.deepEqual(problems(r.diagnostics), [], `${source}, ${pointSize}: no problems`);
    t.deepEqual([...(set?.attributes?.pointSize ?? [])], want, `${source}, ${pointSize}`);
  }

  const circles = drawn({
    ...defs,
    out: { source: 'circle((W, 0), 1)', display: { lineWidth: 'W' } },
  });
  t.deepEqual(problems(circles.r.diagnostics), [], 'circles: no problems');
  t.equal(circles.r.value.plan.display.out.lineWidth.kind, 'sample', 'circles: per member');

  const perSample: PerSample = { 'explicit-curve': ['lineWidth'] };
  const graph = compile({
    ...defs,
    out: { source: 'y = W * x', perSample, display: { lineWidth: 'W' } },
  });
  t.deepEqual(problems(graph.diagnostics), [], 'a graph: the list alone is its member');

  // A member of a list of lists is still a limit.
  const nested = compile({
    l: 'L := [[1, 2], [3, 4]]',
    out: { source: '(L, 1)', display: { pointSize: 'L' } },
  });
  const limit = nested.diagnostics.find(d => d.code === 'not-supported');
  t.match(limit?.message ?? '', /`L` is a list of 2 lists/, limit?.message);
  t.end();
});

test('1379: a product too large to write out is one element over its collections', t => {
  const list = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
  const A = list(100, i => (i * i) % 97);
  const B = list(100, i => (i * 7) % 101);
  const defs: Cells = {
    a: `A := {${A.join(', ')}}`,
    b: `B := {${B.join(', ')}}`,
    p: `P := {${list(100, i => i)
      .map(i => `(${i}, ${i % 7})`)
      .join(', ')}}`,
    q: { source: 'q := 0', slider: { min: 0, max: 100 } },
  };
  const every = A.flatMap(a => B.map(b => [a, b]));
  const above = every.filter(([a, b]) => a < b);
  for (const [source, want] of [
    ['(A, B)', every],
    ['circle((A, B), 1)', every],
    ['P + (A, 0)', list(100, i => i).flatMap(i => A.map(a => [i + a, i % 7]))],
    ['{ (a, b) : a in A, b in B }', every],
    ['{ (a, b) : a in A, b in B, a < b }', above],
    ['{ (a, b) : a in A, b in B, a < b + q }', above],
  ] as const) {
    const { r, members } = drawn({ ...defs, out: source });
    t.deepEqual(problems(r.diagnostics), [], `${source}: no problems`);
    t.deepEqual(members, want, `${source}: ${want.length} members, in order`);
    const code = Object.values(r.value.code).map(c => JSON.stringify(c));
    t.ok(Math.max(...code.map(c => c.length)) < 20000, `${source}: code does not grow with them`);
  }

  const { set, r } = drawn({ ...defs, out: { source: '(A, B)', display: { pointSize: 'B' } } });
  t.deepEqual(problems(r.diagnostics), [], 'a display: no problems');
  t.deepEqual([...set!.attributes!.pointSize.slice(0, 100)], B, 'a display reads the member');

  // A range too long to write out, beside a set that is.
  const long = drawn({ a: 'A := {1, 2}', k: 'K := { k : k in 1..5000 }', out: '(A, K)' });
  t.deepEqual(problems(long.r.diagnostics), [], 'beside a long range: no problems');
  t.equal(long.members.length, 10000, 'every pair');
  t.deepEqual(
    [long.members[4999], long.members[5000]],
    [
      [1, 5000],
      [2, 1],
    ],
    'in order'
  );

  const past = compile({ a: 'A := {1, 2}', k: 'K := { k : k in 1..40000 }', out: '(A, K)' });
  t.match(
    errorsOn(past.diagnostics)[0]?.message ?? '',
    /it has 80000 members, more than 65536/,
    'past the most a loop takes: the limit says how many'
  );
  t.end();
});

test('1379: min and max of a set a slider filters are one pass over it', t => {
  const at = (source: string) => {
    const { r, members } = drawn({
      a: 'A := {3, 9, 1, 7, 5}',
      q: { source: 'q := 6', slider: { min: 0, max: 10 } },
      s: `s := ${source}`,
      out: 'circle((s, 0), 1)',
    });
    t.deepEqual(problems(r.diagnostics), [], `${source}: no problems`);
    const code = Object.values(r.value.code)
      .map(c => JSON.stringify(c))
      .join('');
    t.ok((code.match(/for \(/g) ?? []).length <= 2, `${source}: no loop inside a loop`);
    return members[0]?.[0];
  };
  t.equal(at('max({ a : a in A, a < q })'), 5);
  t.equal(at('min({ a : a in A, a > q })'), 7);
  t.equal(at('max({ -a : a in A, a > q })'), -7, 'all below the state it starts from');
  t.equal(at('min({ a*b : a in A, b in A, a + b > 2*q })'), 45);
  t.equal(at('max({ a : a in A, a > 2*q })'), undefined, 'none kept: no value');
  t.end();
});

test('2200: a long list over a range is reduced without building its members', t => {
  // Node ids are given in order, so the last one counts the nodes built.
  const built = (source: string) => {
    const r = analyze(input({ out: source }), ctx);
    t.deepEqual(problems(r.diagnostics), [], `${source}: no problems`);
    const ids: number[] = [];
    JSON.stringify([...r.value.cells.values()], (key, v: unknown) => {
      if (key === 'id' && typeof v === 'number') ids.push(v);
      return v;
    });
    return Math.max(...ids);
  };
  for (const f of ['max', 'min', 'sum', 'prod']) {
    const few = built(`s := ${f}([ (k / 50 - 1)^2 + 1 : k in 1..20 ])`);
    const many = built(`s := ${f}([ (k / 50 - 1)^2 + 1 : k in 1..4000 ])`);
    // The range's own numbers, one a member, and no member's expression.
    const each = (many - few) / 3980;
    t.ok(few > 0 && each < 1.5, `${f}: ${each.toFixed(2)} nodes for each member more`);
  }
  t.equal(valueOf({ s: 's := max([ (k - 7)^2 : k in 1..400 ])' }, 's'), 393 ** 2);
  t.equal(valueOf({ s: 's := min([ (k - 7)^2 : k in 1..400 ])' }, 's'), 0);
  t.equal(valueOf({ s: 's := sum([ 2 * k : k in 1..400 ])' }, 's'), 160400);
  t.end();
});
