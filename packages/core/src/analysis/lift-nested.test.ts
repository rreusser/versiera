/**
 * Collections of collections (D53 §7, D54 §1, ticket 2030): lifted and drawn
 * where a length follows a slider, and lifted inside the comprehension
 * whose names they read.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [0, 2] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 3,
};

/** What the last of `sources` draws as the slider `n` takes each value, with one compile. */
function follow(sources: string | readonly string[], ns: readonly number[], general = false) {
  const cells = typeof sources === 'string' ? [sources] : sources;
  const r = compileProgram(
    {
      cells: [
        { id: 'n', source: 'n := 2', slider: { min: 0, max: 5, step: 1 } },
        ...cells.map((source, i) => ({ id: i === cells.length - 1 ? 'c' : `d${i}`, source })),
      ],
      axes: ['x', 'y'],
      complex: 'z',
      ...(general ? { options: { generalPaths: true } } : {}),
    },
    ctx
  );
  const ev = createEvaluator(r.value, ctx);
  const cell = r.value.plan.cells.c;
  const stage = cell.stages.at(-1)!;
  let out = ev.run(ev.all(), VIEW);
  return {
    errors: r.diagnostics.filter(d => d.severity === 'error'),
    kind: cell.drawing.drawable.kind,
    reason: cell.drawing.drawable.reason,
    at: ns.map(n => {
      const next = ev.run([...ev.setUniform(symbolId('def:n'), n)], VIEW);
      if (next.sets[stage] || next.curves[stage]) out = next;
      const set = out.sets[stage];
      return set
        ? [...set.xs].map((x, i) => [x, set.ys[i]])
        : [...(out.curves[stage]?.ys ?? [])].map(y => (Number.isNaN(y) ? null : y));
    }),
  };
}

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const NS = [3, 1, 0, 4];

test('2030: a list of lists whose length follows a slider is drawn and lifted', t => {
  const cases: [string | string[], (n: number) => number[][]][] = [
    ['[ [(k, 1), (k, 2)] : k in 1..n ]', n => upTo(n).flatMap(k => [[k, 1], [k, 2]])],
    ['[ [(k, 1), (k, 2)] : k in 1..n ] + (0, 1)', n => upTo(n).flatMap(k => [[k, 2], [k, 3]])],
    ['[ [(k, j) : j in 1..k] : k in 1..n ]', n => upTo(n).flatMap(k => upTo(k).map(j => [k, j]))],
    ['[ [(k, j) : j in 1..n] : k in 1..2 ]', n => upTo(2).flatMap(k => upTo(n).map(j => [k, j]))],
    [
      '[ [ [(k, 10*j + m) : m in 1..j] : j in 1..k ] : k in 1..n ]',
      n => upTo(n).flatMap(k => upTo(k).flatMap(j => upTo(j).map(m => [k, 10 * j + m]))),
    ],
    [
      ['L := [ [k, 1] : k in 1..n ] + 1', '[ (L[k][0], L[k][1]) : k in 0..(n-1) ]'],
      n => upTo(n).map(k => [k + 1, 2]),
    ],
    // Paired with a list written out: nothing where the lengths differ.
    [
      '[ [(k, 1), (k, 2)] : k in 1..n ] + [(0, 1), (0, 2), (0, 3)]',
      n => (n === 3 ? upTo(3).flatMap(k => [[k, 1 + k], [k, 2 + k]]) : []),
    ],
  ]; // prettier-ignore
  for (const [source, want] of cases) {
    for (const general of [false, true]) {
      const r = follow(source, NS, general);
      t.deepEqual(r.errors, [], String(source));
      t.deepEqual(r.at, NS.map(want), `${String(source)}${general ? ', general path' : ''}`);
    }
  }
  t.equal(
    follow('[ [(k, j) : j in 1..k] : k in 1..n ]', []).reason,
    'a list of points, one per member of each list in [ [ (k, j) : j in 1..k ] : k in 1..n ]; it follows n'
  );
  const circles = follow('{ { circle((k, j), 1) : j in 1..n } : k in 1..3 }', []);
  t.deepEqual([circles.kind, circles.errors], ['circle', []], 'a set of sets of circles');
  t.end();
});

test('2030: a list of lists of graphs and of curves', t => {
  const graphs = follow('{ { y = k*x + j : j in 1..k } : k in 1..n }', [2, 1]);
  t.deepEqual(graphs.errors, []);
  t.equal(graphs.kind, 'explicit-curve');
  t.deepEqual(graphs.at, [
    [1, 2, 3, null, null, null, 1, 3, 5, 2, 4, 6],
    [1, 2, 3],
  ]);
  const curves = follow('[ [ { (t, j*k) : 0 <= t <= 1 } : j in 1..2 ] : k in 1..n ]', [1]);
  t.deepEqual(curves.errors, []);
  t.equal(curves.kind, 'parametric-curve');
  t.deepEqual(curves.at[0], [[0, 1], [0.5, 1], [1, 1], [0, 2], [0.5, 2], [1, 2]]); // prettier-ignore
  t.end();
});

test("2030: a list that reads a comprehension's name is lifted inside it", t => {
  const rows = [[1, 2], [1, 3], [2, 2], [2, 3], [3, 2], [3, 3]]; // prettier-ignore
  const L = '[ [(k, 1), (k, 2)] : k in 1..3 ]';
  const cases: [string | string[], number[][]][] = [
    [`[ v + (0, 1) : v in ${L} ]`, rows],
    ['[ [(k, 1), (k, 2)] + (0, 1) : k in 1..3 ]', rows],
    ['[ w + (0, 1) : k in 1..3, w := [(k, 1), (k, 2)] ]', rows],
    [['f(p) := [(p, 1), (p, 2)] + (0, 1)', '[ f(k) : k in 1..3 ]'], rows],
    ['[ (k, [k, 10*k]) : k in 1..3 ]', [[1, 1], [1, 10], [2, 2], [2, 20], [3, 3], [3, 30]]],
    // Read twice, one factor: three points, not five.
    ['{ v + v : v in {{(1, 1), (1, 2)}, {(2, 1)}} }', [[2, 2], [2, 4], [4, 2]]],
    // A list it does not read is left to the expression around it, as before.
    ['[ (j, 0) + [(0, 1), (0, 2)] : j in 1..3 ]', [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2]]],
    [['a := {1, 2}', '{ (k*a, a) : k in 1..2 }'], [[1, 1], [2, 1], [2, 2], [4, 2]]],
  ]; // prettier-ignore
  for (const [source, want] of cases) {
    const r = follow(source, [2]);
    t.deepEqual(r.errors, [], String(source));
    t.deepEqual(r.at[0], want, String(source));
  }
  const open = follow('[ (k, [k, 10*k]) : k in 1..n ]', [3, 1]);
  t.deepEqual(open.at, [cases[4][1], [[1, 1], [1, 10]]], 'where the range follows a slider'); // prettier-ignore
  t.end();
});

test('2030: lists in curves that are not drawn say so', t => {
  for (const source of [
    '{ (t, [k, 10*k]) : k in 1..2, 0 <= t <= 1 }',
    '{ (t, [t, 2*t]) : 0 <= t <= 1 }',
  ]) {
    t.equal(follow(source, []).errors[0]?.code, 'not-supported', source);
  }
  t.end();
});

/** The plan and the output of the last cell of `sources`. */
function drawn(sources: readonly string[]) {
  const r = compileProgram(
    {
      cells: sources.map((source, i) => ({ id: i === sources.length - 1 ? 'c' : `d${i}`, source })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const id = r.value.plan.cells.c.stages.at(-1)!;
  const stage = r.value.plan.stages.find(s => s.id === id)!;
  const code = r.value.code[id];
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), { ...VIEW, samples: 24 });
  const lines = out.contours[id] ?? out.curves[id];
  return {
    errors: r.diagnostics.filter(d => d.severity === 'error'),
    family: 'family' in stage ? stage.family : undefined,
    source: code?.kind === 'js' ? code.source : '',
    bounded: code?.kind === 'js' && 'noZero' in code && code.noZero !== undefined,
    points: lines ? [[...lines.xs], [...lines.ys]] : undefined,
  };
}

test('2730: a graph over numbers written out in a collection of collections is drawn over them, listed', async t => {
  const { loadContour } = await import('../evaluator/contour-load.js');
  await loadContour();
  const cases: [nested: string[], flat: string[], bounded: boolean][] = [
    [['x*y = {[1..4]}'], ['x*y = {1, 2, 3, 4}'], true],
    [['x*y = [[1..4]]'], ['x*y = [1, 2, 3, 4]'], true],
    [['x*y = {[1..2], [5..6]}'], ['x*y = {1, 2, 5, 6}'], true],
    [['y = x * [[1, 2], [3]]'], ['y = x * [1, 2, 3]'], false],
    [['a := {[1..4]}', 'x*y = a'], ['x*y = {1, 2, 3, 4}'], true],
  ];
  for (const [nested, flat, bounded] of cases) {
    const name = nested.at(-1)!;
    const a = drawn(nested);
    const b = drawn(flat);
    t.deepEqual(a.errors, [], `${name}: no error`);
    t.deepEqual(
      a.family?.bindings.map(x => x.kind),
      ['listed'],
      `${name}: one listed binding, not an index a level`
    );
    t.notOk(/\[.*\]\[/.test(a.source), `${name}: its kernel picks nothing by index`);
    t.equal(a.bounded, bounded, `${name}: ${bounded ? 'boxes of the grid are pruned' : 'a curve'}`);
    t.deepEqual(a.points, b.points, `${name}: the curves of ${flat.at(-1)}, in order`);
  }
  // The value keeps its levels: only its drawing is flat.
  const kept = follow(['a := [[1, 2], [3]]', '(a[1][0], a[0][1])'], [2]);
  t.deepEqual(kept.at, [[[3, 2]]], 'a member of a member is read as before');
  t.end();
});

test('2732: a list or set of one range holds its members, and is drawn as the range', async t => {
  const { loadContour } = await import('../evaluator/contour-load.js');
  await loadContour();
  const cases: [spread: string[], same: string[], kind: 'stepped'][] = [
    [['x*y = {1..4}'], ['x*y = 1..4'], 'stepped'],
    [['x*y = [1..4]'], ['x*y = 1..4'], 'stepped'],
    [['a := {1..4}', 'x*y = a'], ['x*y = 1..4'], 'stepped'],
    [['x*y = [3..1..-1]'], ['x*y = 3..1..-1'], 'stepped'],
  ];
  for (const [spread, same, kind] of cases) {
    const name = spread.at(-1)!;
    const a = drawn(spread);
    const b = drawn(same);
    t.deepEqual(a.errors, [], `${name}: no error`);
    t.deepEqual(
      a.family?.bindings.map(x => x.kind),
      [kind],
      `${name}: one ${kind} binding`
    );
    t.notOk(/\[.*\]\[/.test(a.source), `${name}: its kernel picks nothing by index`);
    t.ok(a.bounded, `${name}: boxes of the grid are pruned`);
    t.deepEqual(a.points, b.points, `${name}: the curves of ${same.at(-1)}, in order`);
  }
  t.end();
});
