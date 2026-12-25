/**
 * Lists and sets in the math facade (D53, ticket 2571): `compile`,
 * `evaluate`, `code` and the safe entry give one value, the plot's.
 */

import test from 'tape';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { createMath, type MathValue } from './math.js';
import { createMath as createSafeMath } from './safe.js';

const DEFINITIONS = [
  'L := [1, 2, 3]',
  'S := {4, 5}',
  'P := [(1, 2), (3, 4)]',
  'total(M) := sum(M)',
  'double(v) := 2 * v',
];
const VARS = { x: 3, k: 1 };
const { x: _x, k: _k, ...LIBRARY } = composeRegistry().runtimeBindings();

/** `source` by each road. */
function roads(source: string): [string, () => unknown][] {
  const jit = () => DEFINITIONS.reduce((m, s) => m.define(s), createMath());
  const safe = () => DEFINITIONS.reduce((m, s) => m.define(s), createSafeMath());
  return [
    ['evaluate', () => jit().evaluate<MathValue>(source, VARS)],
    ['compile', () => jit().compile<MathValue>(source)(VARS)],
    ['safe evaluate', () => safe().evaluate<MathValue>(source, VARS)],
    ['safe compile', () => safe().compile<MathValue>(source)(VARS)],
    [
      'code',
      () => {
        // Booleans are 1 and 0, and a complex value its real part, from the others.
        const number = (v: unknown): unknown =>
          Array.isArray(v) ? v.map(number) : Number((v as { re?: number }).re ?? v);
        const names = Object.keys(LIBRARY);
        const run = new Function('x', 'k', ...names, `return ${jit().code(source)};`);
        return number(run(VARS.x, VARS.k, ...Object.values(LIBRARY)));
      },
    ],
  ];
}

const CASES: [string, MathValue][] = [
  // The ticket's four lines.
  ['[1, 2, 3][1]', 2],
  ['sum([1, 2, 3])', 6],
  ['sum(k^2, k in [1, 3])', 10],
  ['[k^2 : k in 1..3]', [1, 4, 9]],
  // Written out, named, nested and ranges.
  ['[]', []],
  ['L', [1, 2, 3]],
  ['{1, 2, 2}', [1, 2, 2]],
  ['[[1, 2], [3]]', [[1, 2], [3]]],
  [
    'P',
    [
      [1, 2],
      [3, 4],
    ],
  ],
  ['1..3', [1, 2, 3]],
  ['1..3..0.5', [1, 1.5, 2, 2.5, 3]],
  ['10..1..-3', [10, 7, 4, 1]],
  ['3..1', []],
  // Comprehensions.
  ['[10 * a + b : a in 1..2, b in 1..a]', [11, 21, 22]],
  ['[a : a in 1..6, a % 2 == 0]', [2, 4, 6]],
  ['[q + 1 : q := a^2, a in L]', [2, 5, 10]],
  ['[a + 10 * b : (a, b) in P]', [21, 43]],
  ['[u - v : p in P, (u, v) := p]', [-1, -1]],
  ['{2 * a : a in S}', [8, 10]],
  ['[x * a : a in L]', [3, 6, 9]],
  // Read by position.
  ['L[k]', 2],
  ['L[k + 5]', NaN],
  ['P[k]', [3, 4]],
  ['P[k][0]', 3],
  ['L[[2, 0]]', [3, 1]],
  ['[[1, 2], [3]][1]', [3]],
  // Functions of a collection.
  ['length(L)', 3],
  ['length([])', 0],
  ['sum(S)', 9],
  ['sum([])', 0],
  ['prod(L)', 6],
  ['prod([])', 1],
  ['sum(P)', [4, 6]],
  ['max(S)', 5],
  ['min([x, 1, 2])', 1],
  ['first(L) + last(L)', 4],
  ['join(L, [x], [])', [1, 2, 3, 3]],
  ['set(L)', [1, 2, 3]],
  ['total(L)', 6],
  ['argmax([1, x, 3])', 1],
  ['argmin([x, 1, 1])', 1],
  ['argmin([sqrt(-x), 2, 1])', 2],
  ['argmin([])', NaN],
  // Sums over any collection, with clauses.
  ['sum(a * b, a in 1..3, b in 1..2)', 18],
  ['sum(a, a in 1..6, a % 2 == 0)', 12],
  ['sum(a, a in 1..6, a > x)', 15],
  ['sum(u * v, (u, v) in P)', 14],
  ['sum(L[j], j in 0..2)', 6],
  ['sum(1..4)', 10],
  ['sum(a^2, a in 1..x)', 14],
  ['sum([a^2 : a in 1..x])', 14],
  // Once per member (D53 §7).
  ['L + L', [2, 4, 6]],
  ['2 * L - 1', [1, 3, 5]],
  ['L * [10, 20, 30]', [10, 40, 90]],
  ['L^2', [1, 4, 9]],
  ['double(L)', [2, 4, 6]],
  ['2 * S', [8, 10]],
  ['max(L, 2)', [2, 2, 3]],
  ['abs(P)[0]^2', 5.000000000000001],
  [
    '(L, x)',
    [
      [1, 3],
      [2, 3],
      [3, 3],
    ],
  ],
  [
    '[1, 2] * (1, 2)',
    [
      [1, 2],
      [2, 4],
    ],
  ],
  [
    '[[1, 2], [3, 4]] + [10, 20]',
    [
      [11, 12],
      [23, 24],
    ],
  ],
  ['L > 1', [0, 1, 1]],
  ['if(L > 1, L, 0)', [0, 2, 3]],
  ['if(x > 0, L, [7, 8, 9])', [1, 2, 3]],
  ['if(1 > 0, L, [7])', [1, 2, 3]],
];

test('2571: a list or a set is an array of its members, by every road', t => {
  for (const [source, want] of CASES) {
    for (const [road, run] of roads(source)) t.deepEqual(run(), want, `${road}: ${source}`);
  }
  t.end();
});

test('2571: `evaluate` knows a length that `compile` does not', t => {
  for (const m of [createMath(), createSafeMath()]) {
    t.deepEqual(m.evaluate<MathValue>('[a^2 : a in 1..n]', { n: 3 }), [1, 4, 9]);
    t.deepEqual(m.evaluate<MathValue>('[a : a in 1..4, a > n]', { n: 2 }), [3, 4]);
  }
  const m = createMath();
  t.throws(() => m.compile('1..n'), /not supported yet .*the length of `1\.\.n` is known when/);
  t.throws(
    () => m.compile('[a : a in 1..4, a > n]'),
    /not supported yet .*how many members .* is known when it runs/
  );
  t.equal(m.compile('sum(a, a in 1..n)')({ n: 4 }), 10, 'a sum keeps its loop');
  t.equal(m.compile('sum(1..n)')({ n: 4 }), 10);
  t.equal(m.compile('(1..500)[j]')({ j: 499 }), 500, 'an index into as long a list as is allowed');
  t.equal(m.compile('sum([a : a in 1..4, a > n])')({ n: 2 }), 7, 'and skips a term');
  t.end();
});

test('2571: the errors are the plot\u2019s', t => {
  const cases: [string, RegExp][] = [
    ['L + [1, 2]', /pairs lists of different lengths \((3 and 2|`L` has 3, `\[1, 2\]` has 2)\)/],
    ['L[3]', /`L?.*` has 3 members, so its indexes are 0 to 2/],
    ['[][0]', /is empty/],
    ['S[0]', /is a set of 2 numbers, and a set has no order; (index|write it as) a list/],
    ['[a : a in S]', /a list is built from lists only/],
    ['[a : a in 3]', /`a in …` takes a list or a set; `3` is a number/],
    ['[a : a in L, a + 1]', /a condition is true or false; `a \+ 1` is a number/],
    ['[a : (a, b) in [1, 2]]', /`\(a, b\) in \[1, 2\]` names 2 components, and each member is/],
    ['[1, [2]]', /has members of different types \(a number and a list\)/],
    ['(1, 2) + L', /adds a 2-tuple and a number; a tuple and a number do not mix/],
    ['sum([[1], [2]])', /sum takes numbers or tuples, and `\[\[1\], \[2\]\]` has lists/],
    ['prod(P)', /multiplies 2-tuples; tuples have no product/],
    ['max(P)', /max takes real numbers, not 2-tuples/],
    ['max([])', /an empty collection has no max/],
    ['first([])', /the list is empty/],
    ['first(S)', /a set has no order; first takes lists/],
    ['length(3)', /length takes a list or a set; `3` is a number/],
    ['sum(L, 2)', /sum takes one list or set/],
    ['1..3..0', /a range's step is 0/],
    ['sum(a, a in L, a in L)', /`a` is named twice in this sum/],
    // Meaningful, and not computed yet (D55 §2).
    ['[a : 0 <= a <= 1]', /is not supported yet .*runs over an interval/],
    ['1..100000', /is not supported yet .*has 100000 members/],
    ['["a", "b"]', /is not supported yet .*is a list of (2 )?strings/],
  ];
  for (const [source, message] of cases) {
    for (const [road, run] of roads(source)) t.throws(run, message, `${road}: ${source}`);
  }
  t.end();
});

test('2826, 2827: what a plot computes, every road does', t => {
  const cases: [string, MathValue][] = [
    // One factor however it is reached (D53 §7), so twice each member.
    ['S + S', [8, 10]],
    ['re(fft(L))', [6, -1.5, -1.5]],
    ['(1..2000)[k]', 2],
    ['orbit(double, 1, 3)', [1, 2, 4, 8]],
  ];
  for (const [source, want] of cases) {
    for (const [road, run] of roads(source)) {
      const got = [run()].flat() as number[];
      const close = [want].flat().every((v, i) => Math.abs((v as number) - got[i]) < 1e-12);
      t.ok(close && got.length === [want].flat().length, `${road}: ${source} is ${got}`);
    }
  }
  t.end();
});

test('2571: the same numbers as a plot', t => {
  // Every case that a plot can write as one text, with its inputs as cells.
  const ctx = { registry: composeRegistry() };
  const flat = (v: MathValue): number[] => (typeof v === 'number' ? [v] : v.flatMap(flat));
  const at = (v: MathValue, path: string): [string, number][] =>
    typeof v === 'number' ? [[path, v]] : v.flatMap((u, k) => at(u, `${path}[${k}]`));
  let compared = 0;
  for (const [source, want] of CASES) {
    // A set has no members to read one by one, and a text no "no value".
    if (/S|set|\{|>/.test(source) || flat(want).some(Number.isNaN)) continue;
    const reads = at(want, `(${source})`);
    if (reads.length === 0) continue;
    const r = analyzeAndPlan(
      {
        cells: [
          ...DEFINITIONS.map((d, k) => ({ id: `d${k}`, source: d })),
          { id: 'x', source: 'x0 := 3' },
          { id: 'k', source: 'k := 1' },
          {
            id: 'c',
            source: `text('${reads.map(([p]) => `\${${p.replace(/\bx\b/g, 'x0')}}`).join('|')}', (0, 0))`,
          },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    const error = r.diagnostics.find(d => d.severity === 'error');
    const holes = JSON.stringify(
      [...(r.value.program.cells.get('c') as unknown as { elements: unknown[] }).elements],
      (key, v) => (key === 'ann' || key === 'origin' ? undefined : v)
    );
    const { holes: found } = JSON.parse(holes)[0].args[0] as { holes: { value: unknown }[] };
    t.deepEqual(
      found.map(h => h.value),
      reads.map(([, v]) => v),
      `${source}${error ? `: ${error.message}` : ''}`
    );
    compared++;
  }
  t.ok(compared > 35, `${compared} compared`);
  t.end();
});

test('2571: code by target', t => {
  const m = createMath();
  t.equal(m.code('[x, 2 * x]'), '[x, (2 * x)]');
  t.equal(m.code('[x, (1, 2)]', { target: 'string' }), '[x, (1, 2)]');
  t.equal(m.code('{x, 1}', { target: 'string' }), '{ x, 1 }');
  t.equal(m.code('sum([x, 2 * x])', { target: 'wgsl' }), '(3.0 * x)', 'a number on a shader');
  t.throws(
    () => m.code('[x, 1]', { target: 'wgsl' }),
    /is not supported yet \(this is a list, and the target is wgsl\)/
  );
  t.end();
});
