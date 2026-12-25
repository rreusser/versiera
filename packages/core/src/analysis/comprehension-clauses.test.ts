/**
 * Ticket 1344: a comprehension's clauses (D53 §3). A definition clause
 * names a value; a condition keeps the members where it holds. A
 * condition that is decided when the cell is compiled leaves members out
 * of the value; one that varies is drawn as the cell's per-sample omit.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';
import { serialize } from '../parser/serialize.js';
import { analyzeAndPlan } from './analyze.js';
import { createInterpreter } from './fold.js';
import { analyze } from './analyze.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-1, 11] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 61,
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const plan = (cells: Cells) => analyzeAndPlan(input(cells), ctx);
const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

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

/** The finite points a cell draws. */
function drawnPoints(cells: Cells) {
  const r = compile(cells);
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
  return {
    r,
    set,
    points: [...set.xs].map((x, i) => [x, set.ys[i]]).filter(([x, y]) => Number.isFinite(x + y)),
  };
}

test('1344: clauses parse and read back as written', t => {
  for (const source of [
    '{ (a, a ** 2) : k in 1..5, a := k / 5 }',
    '[ (u, v) : 0 <= t <= 1, (u, v) := (cos(t), sin(t)) ]',
    '{ (k, k ** 2) : k in 1..20, mod(k, 3) != 0 }',
    '{ (j, k) : j in 1..5, k in 1..5, j < k }',
    '{ (t, sin(t)) : 0 <= t <= 10, sin(t) > 0 }',
    '{ (k, 0) : k in 1..10, 2 <= k <= 5 }',
    'sum(k, k in 1..10, mod(k, 2) == 0)',
    'sum(j * k, j in 1..3, k in 1..3, j < k)',
  ]) {
    const ast = parse(tokenize(source));
    t.equal(serialize(ast), source, `${source} reads back`);
    t.equal(parse(tokenize(serialize(ast))).hash, ast.hash, `${source}: same tree`);
  }
  t.notEqual(
    parse(tokenize('{ k : k in 1..5, k > 2 }')).hash,
    parse(tokenize('{ k : k in 1..5 }')).hash,
    'a condition is part of the hash'
  );
  t.end();
});

test('1344: every example of Part 1 plans without a problem', t => {
  const r = plan({
    a: '{ (a, a^2) : k in 1..5, a := k / 5 }',
    b: '[ (u, v) : 0 <= t <= 1, (u, v) := (cos(t), sin(t)) ]',
    c: '{ (k, k^2) : k in 1..20, k % 3 != 0 }',
    d: '{ (j, k) : j in 1..5, k in 1..5, j < k }',
    e: '{ (t, sin(t)) : 0 <= t <= 10, sin(t) > 0 }',
    f: '{ (k, 0) : k in 1..10, 2 <= k <= 5 }',
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const kinds = Object.fromEntries(
    Object.entries(r.value.plan.cells).map(([id, c]) => [id, c.drawing.drawable.kind])
  );
  t.deepEqual(kinds, {
    a: 'point-set',
    b: 'parametric-curve',
    c: 'point-set',
    d: 'point-set',
    e: 'parametric-curve',
    f: 'point-set',
  });
  for (const id of ['c', 'd', 'e', 'f']) {
    t.equal(
      r.value.plan.display[id]?.omit?.kind,
      'sample',
      `${id}: its condition is a per-sample omit`
    );
  }
  t.end();
});

test('1344: a condition decided when compiled leaves members out of the value', t => {
  t.equal(valueOf({ s: 's := sum(k, k in 1..10, k % 2 == 0)' }, 's'), 30, 'sum of the evens');
  t.equal(valueOf({ s: 's := sum(j*k, j in 1..3, k in 1..3, j < k)' }, 's'), 11, 'over two');
  t.equal(valueOf({ s: 's := prod(k, k in 1..5, a := k, a > 2)' }, 's'), 60, 'a definition');
  t.equal(valueOf({ n: 'n := length({ k : k in 1..20, k % 3 != 0 })' }, 'n'), 14, 'length');
  t.equal(valueOf({ m: 'm := max([ k^2 : k in 1..9, a := k - 5, a > 0 ])' }, 'm'), 81, 'max');
  t.equal(
    valueOf({ L: 'L := [ k : k in 1..10, k % 3 == 0 ]', w: 'w := L[1]' }, 'w'),
    6,
    'an index counts the members kept'
  );
  t.equal(
    valueOf({ a: 'a := 4', n: 'n := length({ k : k in 1..10, k < a })' }, 'n'),
    3,
    'a constant definition is decided too'
  );
  t.end();
});

test('1344: a finite set drawn with a condition leaves the members out', t => {
  const { r, points } = drawnPoints({ c: '{ (k, 0) : k in 1..10, 2 <= k <= 5 }' });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(
    points.map(([x]) => x),
    [2, 3, 4, 5],
    'a chain on a bound name is a condition (D53 §3)'
  );
  const both = drawnPoints({
    c: { source: '{ (k, 0) : k in 1..10, 2 <= k <= 5 }', display: { omit: 'k == 3' } },
  });
  t.deepEqual(
    both.points.map(([x]) => x),
    [2, 4, 5],
    'with a display.omit as well, a member is left out where either says so'
  );
  t.end();
});

test('1344: a condition reading a slider is drawn, and its members are read (ticket 1383)', t => {
  const cells: Cells = {
    a: { source: 'a := 4', slider: { min: 0, max: 10 } },
    c: '{ (k, 0) : k in 1..10, k < a }',
  };
  const { r, points } = drawnPoints(cells);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(
    points.map(([x]) => x),
    [1, 2, 3],
    'the members where k < a'
  );
  const named = plan({
    ...cells,
    c: 'S := { (k, 0) : k in 1..10, k < a }',
    d: 'S',
    n: 'n := length(S)',
    s: 's := sum(k, k in 1..10, k < a)',
  });
  t.equal(named.value.plan.display.d?.omit?.kind, 'sample', 'a named one draws with its omit');
  for (const id of ['n', 's']) {
    const e = named.diagnostics.find(d => d.cellId === id && d.severity === 'error');
    t.equal(e, undefined, `${id}: no error (ticket 1383; values in filtered.test.ts)`);
  }
  t.end();
});

test('1344: the cut of a curve by its condition lands on the axis', t => {
  // The bound `display.omit`'s spiral test reaches (display-omit.test.ts).
  const { r, set } = drawnPoints({ c: '{ (t, sin(t)) : 0 <= t <= 10, sin(t) > 0 }' });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const starts = [0, ...set.breakBefore];
  const ends = [...set.breakBefore.map(i => i - 1), set.xs.length - 1];
  t.equal(starts.length, 2, 'two arches, 0..π and 2π..3π');
  for (const i of [...starts, ...ends]) {
    if (set.xs[i] === 0 || set.xs[i] === 10) continue;
    t.ok(Math.abs(set.ys[i]) < 1e-6, `an end at t = ${set.xs[i].toFixed(6)} is on the axis`);
  }
  t.ok(
    [...set.ys].every(y => !Number.isFinite(y) || y >= -1e-9),
    'nothing below the axis is drawn'
  );
  t.end();
});

test('1344: a set of drawings leaves out the members its condition rejects', t => {
  const r = compile({ c: '{ circle((k, 0), 0.2) : k in 1..5, k != 3 }' });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const ev = createEvaluator(r.value, ctx);
  const out = Object.values(ev.run(ev.all(), VIEW).drawings)[0];
  t.equal(out.count, 4, 'k = 3 is left out');
  t.end();
});

test('1344: a clause cycle is one error on the cell', t => {
  for (const source of [
    '{ (k, 0) : k in 1..3, a := b, b := a }',
    '{ (k, a) : k in 1..3, a := a + 1 }',
  ]) {
    const r = plan({ c: source });
    const errors = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
    t.equal(errors.length, 1, `${source}: one error`);
    t.match(errors[0]?.message ?? '', /a clause can't read the name it defines/, source);
  }
  t.deepEqual(
    problems(plan({ c: '{ (a, b) : k in 1..3, b := a + 1, a := k }' }).diagnostics),
    [],
    'clauses are ordered by what they read, not where they are written'
  );
  t.end();
});

test('1344: limits and type errors of conditions', t => {
  const r = plan({
    eq: '{ (t, 0) : 0 <= t <= 40, sin(t) == 0 }',
    axes: '{ (t, sin(t)) : 0 <= t <= 10, y > 0 }',
    num: 'n := length({ k : k in 1..5, k + 1 })',
  });
  const first = (id: string) => r.diagnostics.find(d => d.cellId === id && d.severity === 'error');
  t.equal(first('eq')?.code, 'not-supported', 'an equality on an interval: not-supported');
  t.match(first('eq')?.message ?? '', /ticket 1352|where an equality holds/, 'names what');
  t.equal(first('axes')?.code, 'not-supported', 'a condition reading the axes: not-supported');
  t.match(first('num')?.message ?? '', /a condition is true or false/, 'a number is no condition');
  t.end();
});

test('1344 Part 2: every example plans without a problem and draws what it says', t => {
  const r = plan({
    C: 'C := { (cos(t), sin(t)) : 0 <= t <= 2*pi }',
    drawC: 'C',
    arc: 'arc(r) := { (r*cos(t), r*sin(t)) : 0 <= t <= pi }',
    one: 'arc(1)',
    family: '{ arc(k / 3) : k in 1..3 }',
    path: 'path := [ (t, t^2) : 0 <= t <= 2 ]',
    first: 'first(path)',
    last: 'last(path)',
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const kind = (id: string) => r.value.plan.cells[id].drawing.drawable.kind;
  t.equal(kind('C'), 'none', 'a definition draws nothing');
  t.equal(kind('drawC'), 'parametric-curve', 'C draws the circle');
  t.equal(kind('one'), 'parametric-curve', 'a function returning a curve');
  t.equal(kind('family'), 'parametric-curve', 'a set of three curves is a family');
  t.match(
    r.value.plan.cells.family.drawing.drawable.reason,
    /^a set of 3 curves over 0 <= t <= pi, one per k in 1\.\.3\.\.1$/,
    'flattened: one stepped and one continuous binding'
  );
  t.equal(kind('first'), 'point', 'first(path) is a point');
  t.equal(kind('last'), 'point', 'last(path) is a point');
  const ends = analyze(
    input({
      path: 'path := [ (t, t^2) : 0 <= t <= 2 ]',
      f: 'f := first(path)',
      l: 'l := last(path)',
    }),
    ctx
  );
  t.deepEqual(problems(ends.diagnostics), [], 'ends: no problems');
  t.end();
});

test('1344 Part 2: first and last are the ends of the interval', t => {
  const drawn = (source: string) => {
    const r = compile({ path: 'path := [ (t, t^2) : 0 <= t <= 2 ]', c: source });
    const ev = createEvaluator(r.value, ctx);
    const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
    return [set.xs[0], set.ys[0]];
  };
  t.deepEqual(drawn('first(path)'), [0, 0], 'first(path) is (0, 0)');
  t.deepEqual(drawn('last(path)'), [2, 4], 'last(path) is (2, 4)');
  t.end();
});

test('1344 Part 2: finite-only functions of a curve are type errors (D53 §4)', t => {
  const r = plan({
    C: 'C := { (cos(t), sin(t)) : 0 <= t <= 2*pi }',
    path: 'path := [ (t, t^2) : 0 <= t <= 2 ]',
    len: 'n := length(C)',
    idx: 'p := path[0]',
    sum: 's := sum(path)',
    join: 'join(path, [(0, 0)])',
    in: '{ p : p in C }',
    poly: 'polygon([ (cos(t), sin(t)) : 0 <= t <= pi ])',
    open: 'last([ (t, t) : 0 <= t < 1 ])',
  });
  for (const id of ['len', 'idx', 'sum', 'join', 'in', 'poly', 'open']) {
    const e = r.diagnostics.find(d => d.cellId === id && d.severity === 'error');
    t.equal(e?.phase, 'type', `${id}: a type error (${e?.message})`);
    t.notEqual(e?.code, 'not-supported', `${id}: not a limit`);
  }
  t.end();
});

test('1344 Part 2: what is still a limit', t => {
  const r = plan({
    drawings: '{ circle((t, 0), 0.5) : 0 <= t <= 1 }',
    curves: '{ { (s, t) : 0 <= s <= 1 } : 0 <= t <= 1 }',
    two: 'S := { (t, s) : 0 <= t <= 1, 0 <= s <= 1 }',
  });
  for (const id of ['drawings', 'curves']) {
    const e = r.diagnostics.find(d => d.cellId === id && d.severity === 'error');
    t.equal(e?.code, 'not-supported', `${id}: not-supported`);
  }
  // A region is a value as a curve is (ticket 2785).
  t.notOk(
    r.diagnostics.some(d => d.cellId === 'two' && d.severity === 'error'),
    'two: a region has a name'
  );
  // A family over a listed collection draws (ticket 1376, done in 2230).
  const listed = plan({ list: '{ (r * cos(t), r * sin(t)) : r in [1, 2, 5], 0 <= t <= 1 }' });
  t.notOk(
    listed.diagnostics.some(d => d.cellId === 'list' && d.severity === 'error'),
    'list: draws, ticket 1376'
  );
  // Two intervals are a filled region (ticket 1356).
  const region = plan({ c: '{ (s, t) : 0 <= s <= 1, 0 <= t <= 1 }' });
  t.equal(
    region.value.plan.cells.c.drawing.drawable.kind,
    'parametric-region',
    'two intervals: a region'
  );
  t.notOk(
    region.diagnostics.some(d => d.cellId === 'c' && d.severity === 'error'),
    'two intervals: no error, ticket 1356'
  );
  t.end();
});

test('1914: a condition comparing complex values with == keeps the equal members', t => {
  const { r, points } = drawnPoints({ c: '{ (k, 0) : k in 1..3, k*i == i }' });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(points, [[1, 0]], 'k*i == i only at k = 1');
  const slider = drawnPoints({
    a: { source: 'a := 1', slider: { min: 0, max: 2 } },
    c: '{ (k, 0) : k in 1..3, a + i == 1 + i }',
  });
  t.deepEqual(problems(slider.r.diagnostics), [], 'slider: no problems');
  t.deepEqual(
    slider.points.map(([x]) => x),
    [1, 2, 3],
    'at a = 1, a + i == 1 + i holds for every member'
  );
  t.end();
});

test('1996: a set of drawings over a list written out draws one per member', t => {
  const count = (cells: Cells) => {
    const r = compile(cells);
    t.deepEqual(problems(r.diagnostics), [], `${JSON.stringify(cells)}: no problems`);
    const ev = createEvaluator(r.value, ctx);
    return Object.values(ev.run(ev.all(), VIEW).drawings)[0]?.count;
  };
  t.equal(count({ c: '{ circle((k, 0), 0.2) : k in [1, 3, 5] }' }), 3, 'three circles');
  t.equal(count({ c: '{ circle((k, 0), 0.2) : k in [1, 3, 5], k != 3 }' }), 2, 'a condition');
  t.equal(
    count({
      a: { source: 'a := 4', slider: { min: 0, max: 10 } },
      c: '{ circle((k, 0), 0.2) : k in [1, 3, 5], k < a }',
    }),
    2,
    'a condition reading a slider'
  );
  t.end();
});
