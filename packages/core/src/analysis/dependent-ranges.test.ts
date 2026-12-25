/**
 * Ticket 1378: a binding's range that reads another name of its
 * comprehension (D53 §3: every name a comprehension binds or defines is
 * visible in its element and in all of its clauses). An interval stands
 * for `0 <= τ <= 1`, a stepped range for `0..M-1` with its members kept;
 * both are drawn by the same stages as any other comprehension, on the
 * fast and the general path.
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
  ranges: { [X]: [-1, 11] as [number, number], [Y]: [-3, 3] as [number, number] },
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
  diagnostics.filter(d => d.severity === 'error');

/** The set a cell draws, on the fast path or the general one. */
function drawn(cells: Cells, id = 'c', general = false) {
  const r = compileProgram(input(cells, general), ctx);
  const ev = createEvaluator(r.value, ctx);
  const stage = ev.plan.cells[id].stages.at(-1)!;
  const set = ev.run(ev.all(), VIEW).sets[stage] as SetOutput;
  const points = [...set.xs].map((x, i) => [x, set.ys[i]] as [number, number]);
  return { r, set, points, kind: ev.plan.cells[id].drawing.drawable.kind };
}

/** A set's polylines, split at its breaks. */
function lines(set: SetOutput): [number, number][][] {
  const out: [number, number][][] = [];
  const starts = [0, ...set.breakBefore, set.xs.length];
  for (let k = 0; k + 1 < starts.length; k++) {
    const line: [number, number][] = [];
    for (let i = starts[k]; i < starts[k + 1]; i++) line.push([set.xs[i], set.ys[i]]);
    if (line.length > 0) out.push(line);
  }
  return out;
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-12;

test('1378: { (j, k) : j in 1..5, k in j..5 } draws the 15 pairs with j <= k', t => {
  for (const general of [false, true]) {
    const { r, points, kind } = drawn({ c: '{ (j, k) : j in 1..5, k in j..5 }' }, 'c', general);
    t.deepEqual(errors(r.diagnostics), [], 'no error');
    t.equal(kind, 'point-set');
    const want: [number, number][] = [];
    for (let j = 1; j <= 5; j++) for (let k = j; k <= 5; k++) want.push([j, k]);
    t.deepEqual(points, want, `${general ? 'general' : 'fast'} path: 15 points, in order`);
  }
  t.end();
});

test('1378: a family whose interval reads the stepped binding', t => {
  for (const general of [false, true]) {
    const { r, set, kind } = drawn({ c: '{ (t, k) : k in 1..3, 0 <= t <= k }' }, 'c', general);
    t.deepEqual(errors(r.diagnostics), [], 'no error');
    t.equal(kind, 'parametric-curve');
    const ls = lines(set);
    t.equal(ls.length, 3, 'three curves');
    ls.forEach((l, i) => {
      const k = i + 1;
      t.ok(
        l.every(([, y]) => y === k),
        `curve ${k} lies on y = ${k}`
      );
      t.ok(close(l[0][0], 0) && close(l[l.length - 1][0], k), `curve ${k} runs from 0 to ${k}`);
    });
  }
  t.end();
});

test('1378: an interval reads a slider through the binding; an empty one draws nothing', t => {
  const { r, set } = drawn({
    a: { source: 'a := 2', slider: { min: 0, max: 3 } },
    c: '{ (t, k) : k in 0..2, k < t < 1 }',
  });
  t.deepEqual(errors(r.diagnostics), [], 'no error');
  const ls = lines(set);
  t.equal(ls.length, 1, 'k = 1 and k = 2 leave the open interval empty');
  t.ok(
    ls[0].every(([x, y]) => y === 0 && x > 0 && x < 1),
    'k = 0: inside (0, 1)'
  );
  t.end();
});

test('1378: chains, definition clauses, conditions and the order of a list', t => {
  const chain = drawn({ c: '{ (j, k) : i1 in 1..2, j in i1..2, k in j..2 }' });
  t.deepEqual(errors(chain.r.diagnostics), []);
  t.deepEqual(chain.points, [
    [1, 1],
    [1, 2],
    [2, 2],
    [2, 2],
  ]);
  const local = drawn({ c: '{ (j, k) : j in 0..2, h := j / 2, k in 0..1..h + 0.5 }' });
  t.deepEqual(errors(local.r.diagnostics), []);
  t.deepEqual(local.points, [
    [0, 0],
    [0, 0.5],
    [0, 1],
    [1, 0],
    [1, 1],
    [2, 0],
  ]);
  const later = drawn({ c: '{ (j, k) : k in j..3, j in 1..3 }' });
  t.equal(later.points.length, 6, 'a set may read a binding written after it');
  const kept = drawn(
    { c: '{ (j, k) : j in 1..3, k in j..3 }', d: '{ (j, k) : j in 1..3, k in j..3, k != 2 }' },
    'd'
  );
  t.equal(kept.points.length, 4, 'a condition beside it');
  t.end();
});

test('1378: as a value, in a sum, and in a display expression', t => {
  const r = compileProgram(
    input({
      L: 'L := [ (j, k) : j in 1..3, k in j..3 ]',
      n: 'n := length(L)',
      s: 's := sum(k, j in 1..3, k in j..3)',
      p: '(n, s)',
    }),
    ctx
  );
  t.deepEqual(errors(r.diagnostics), []);
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), VIEW);
  const set = out.sets[ev.plan.cells.p.stages.at(-1)!] as SetOutput;
  t.deepEqual([set.xs[0], set.ys[0]], [6, 14], 'length 6, sum 1+2+3+2+3+3');
  const omitted = drawn({
    c: { source: '{ (j, k) : j in 1..3, k in j..3 }', display: { omit: 'k == 2' } },
  });
  t.deepEqual(errors(omitted.r.diagnostics), []);
  t.deepEqual(
    omitted.points,
    [
      [1, 1],
      [1, 3],
      [2, 3],
      [3, 3],
    ],
    'display.omit reads k'
  );
  t.end();
});

test('1378: describe names the clauses as written', t => {
  const r = compileProgram(input({ c: '{ (j, k) : j in 1..5, k in j..5 }' }), ctx);
  const reason = createEvaluator(r.value, ctx).plan.cells.c.drawing.drawable.reason;
  t.match(reason, /one per j in 1\.\.5\.\.1 and k in j\.\.5/);
  t.end();
});

test('1378: errors and limits', t => {
  const message = (source: string, extra: Cells = {}) => {
    const r = compileProgram(input({ ...extra, c: source }), ctx);
    const d = errors(r.diagnostics).find(x => x.cellId === 'c');
    return { message: d?.message ?? '', code: d?.code };
  };
  t.equal(message('{ (j, k) : j in 1..k, k in 1..j }').code, 'clause-cycle');
  t.equal(message('{ k : k in 1..k }').code, 'clause-cycle');
  t.equal(message('y = sum(k, k in 1..k)').code, 'clause-cycle');
  t.equal(
    message('{ (j, k) : j in 1..3, k in 1..3..(j - 2) }').code,
    'zero-step',
    'a step that is 0 for one member is found when it compiles'
  );
  const interval = message('{ (t, k) : 0 <= t <= 1, k in 0..floor(3*t) }');
  t.equal(interval.code, 'not-supported');
  const list = message('[ (j, k) : k in j..3, j in 1..3 ]');
  t.equal(list.code, 'not-supported');
  const triangle = message('{ (t, s) : 0 <= t <= 1, 0 <= s <= t }');
  t.equal(triangle.code, undefined, 'the triangle is a region, drawn (ticket 1356)');
  t.end();
});

test('2001: a clause over a collection that reads another name is the set written out', t => {
  const L = 'L := [[1, 2, 3], [4], []]';
  const P = 'P := [(1, 2), (3, 4)]';
  const pairs: [string, [number, number][]][] = [
    ['{ (j, v) : j in 1..3, v in [j, 2*j] }', [[1, 1], [1, 2], [2, 2], [2, 4], [3, 3], [3, 6]]], // prettier-ignore
    [
      '[ (j, v) : j in 1..2, v in [j, 2*j] ]',
      [
        [1, 1],
        [1, 2],
        [2, 2],
        [2, 4],
      ],
    ],
    [
      '{ (j, v) : j in 1..2, v in {j, 5} }',
      [
        [1, 1],
        [1, 5],
        [2, 2],
        [2, 5],
      ],
    ],
    ['{ (j, v) : j in 1..3, v in [ k : k in 1..j ] }', [[1, 1], [2, 1], [2, 2], [3, 1], [3, 2], [3, 3]]], // prettier-ignore
    [
      '{ (j, v) : j in 1..3, v in [ k : k in 1..3, k > j ] }',
      [
        [1, 2],
        [1, 3],
        [2, 3],
      ],
    ],
    ['{ (j, v) : j in 1..2, v in [ k * j : k in 1..0 ] }', []],
    [
      '[ (v, length(m)) : m in L, v in m ]',
      [
        [1, 3],
        [2, 3],
        [3, 3],
        [4, 1],
      ],
    ],
    [
      '{ (v, p[0]) : p in P, v in p }',
      [
        [1, 1],
        [2, 1],
        [3, 3],
        [4, 3],
      ],
    ],
    [
      '{ q : p in P, q in [p, 2*p] }',
      [
        [1, 2],
        [2, 4],
        [3, 4],
        [6, 8],
      ],
    ],
    [
      '{ (u, w) : j in 1..2, (u, w) in [(j, 1), (2*j, 2)] }',
      [
        [1, 1],
        [2, 2],
        [2, 1],
        [4, 2],
      ],
    ],
    ['{ (v, w) : j in 1..2, v in [j, 3*j], w in [v, -v] }', [[1, 1], [1, -1], [3, 3], [3, -3], [2, 2], [2, -2], [6, 6], [6, -6]]], // prettier-ignore
    [
      '{ (j, v) : j in 1..3, v in [j, a*j], v < 4 }',
      [
        [1, 1],
        [1, 2],
        [2, 2],
        [3, 3],
      ],
    ],
    [
      '{ (j, v) : j in 1..a, v in [j, 2*j] }',
      [
        [1, 1],
        [1, 2],
        [2, 2],
        [2, 4],
      ],
    ],
  ];
  const a = { source: 'a := 2', slider: { min: 1, max: 5 } };
  for (const [source, want] of pairs) {
    for (const general of [false, true]) {
      const { r, points } = drawn({ a, L, P, c: source }, 'c', general);
      t.deepEqual(errors(r.diagnostics), [], source);
      const at = (q: [number, number][]) => q.filter(([x, y]) => !Number.isNaN(x + y));
      t.deepEqual(at(points), want, `${source}${general ? ', general path' : ''}`);
    }
  }
  const { set, r } = drawn({ c: '{ (t, v) : 0 <= t <= 1, v in [t, 2*t] }' });
  t.deepEqual(errors(r.diagnostics), []);
  t.deepEqual(
    lines(set).map(line => line.at(-1)),
    [[1, 1], [1, 2]], // prettier-ignore
    'beside an interval: one line per member'
  );
  t.end();
});

test('2001: what is wrong with such a clause is said of the collection', t => {
  const says = (source: string) => {
    const r = compileProgram(
      input({ n: { source: 'n := 3', slider: { min: 1, max: 5 } }, c: source }),
      ctx
    );
    return errors(r.diagnostics).map(d => d.code);
  };
  t.deepEqual(says('{ (j, v) : j in 1..3, v in j }'), ['wrong-argument']);
  t.deepEqual(says('{ u : j in 1..3, (u, w) in [j, 2*j] }'), ['names-mismatch']);
  t.deepEqual(says('[ v : j in 1..3, v in {j, 2*j} ]'), ['no-order']);
  t.deepEqual(says('{ v : v in [v, 1] }'), ['clause-cycle']);
  t.deepEqual(
    says('{ (j, v) : j in 1..n, v in [ k : k in 1..j ] }'),
    [],
    'drawn since ticket 2000'
  );
  t.end();
});

/** What `source` draws, and what is reported, as the slider `n` takes each value after one compile. */
function following(source: string, ns: readonly number[], general = false) {
  const r = compileProgram(
    input({ n: { source: 'n := 2', slider: { min: 0, max: 6, step: 1 } }, c: source }, general),
    ctx
  );
  const ev = createEvaluator(r.value, ctx);
  const cell = r.value.plan.cells.c;
  const stage = cell.stages.at(-1)!;
  let set = ev.run(ev.all(), VIEW).sets[stage];
  return {
    errors: errors(r.diagnostics).map(d => d.message),
    reason: cell.drawing.drawable.reason,
    at: ns.map(n => {
      // Nothing runs, so nothing is returned, where `n` has that value already.
      set = ev.run([...ev.setUniform(symbolId('def:n'), n)], VIEW).sets[stage] ?? set;
      return {
        points: [...set.xs].map((x, i) => [x, set.ys[i]]),
        messages: ev.emptyDrawings().map(d => `${d.severity}: ${d.message}`),
      };
    }),
  };
}

test('2000: a range that reads a name whose range follows a slider', t => {
  const upTo = (a: number, b: number) =>
    Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
  const cases: [string, (n: number) => number[][]][] = [
    [
      '{ (j, k) : j in 1..n, k in j..n }',
      n => upTo(1, n).flatMap(j => upTo(j, n).map(k => [j, k])),
    ],
    [
      '[ (j, k) : j in 1..n, k in n..j..-1 ]',
      n =>
        upTo(1, n).flatMap(j =>
          upTo(j, n)
            .reverse()
            .map(k => [j, k])
        ),
    ],
    [
      '{ (j, k) : j in 1..n, m := 2*j, k in j..m }',
      n => upTo(1, n).flatMap(j => upTo(j, 2 * j).map(k => [j, k])),
    ],
    [
      '{ (j, k) : j in 1..n, k in j..n, k > j }',
      n => upTo(1, n).flatMap(j => upTo(j + 1, n).map(k => [j, k])),
    ],
    [
      '{ (j, 100*k + m) : j in 1..n, k in j..n, m in k..n }',
      n => upTo(1, n).flatMap(j => upTo(j, n).flatMap(k => upTo(k, n).map(m => [j, 100 * k + m]))),
    ],
    [
      '{ (j, v) : j in 1..n, v in [ k*j : k in 1..j ] }',
      n => upTo(1, n).flatMap(j => upTo(1, j).map(k => [j, k * j])),
    ],
  ];
  const ns = [3, 1, 0, 5];
  for (const [source, want] of cases) {
    for (const general of [false, true]) {
      const r = following(source, ns, general);
      t.deepEqual(r.errors, [], source);
      t.deepEqual(
        r.at,
        ns.map(n => ({ points: want(n), messages: [] })),
        `${source}${general ? ', general path' : ''}`
      );
    }
  }
  t.equal(
    following('{ (j, k) : j in 1..n, k in j..n }', []).reason,
    'a set of points, one per j in 1..n..1 and k in j..n; it follows n',
    'describe shows the ranges as written, not how far they are stepped'
  );
  t.end();
});

test('2000: a step that is 0 only when it runs is reported as written', t => {
  const zero = (step: string, n: number) => [
    `error: draws nothing: the range's step \`${step}\` is 0 at n = ${n}, so the range never reaches its end`,
  ];
  const one = following('{ (j, k) : j in 1..2, k in j..3..n }', [0, 1]);
  t.deepEqual(one.at[0], { points: [], messages: zero('n', 0) }, 'the slider itself');
  t.equal(one.at[1].points.length, 5);
  t.deepEqual(one.at[1].messages, []);
  const some = following('{ (j, k) : j in 1..3, k in 1..3..(j - n) }', [2, 0]);
  t.deepEqual(some.at[0], { points: [], messages: zero('j - n', 2) }, 'for one member');
  t.deepEqual(some.at[1].messages, []);
  t.end();
});
