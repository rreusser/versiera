/**
 * Ticket 2581: a polygon with a written vertex that is undefined, or any
 * that is infinite, is not drawn, and the output says which vertex. What
 * an `if` or `omit` leaves out of a built list, and the places past the
 * end of a shorter list, are only left out.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from './evaluator.js';

const ctx = { registry: composeRegistry([]) };

function polygons(source: string) {
  const cells = [
    { id: 'a', source: 'a := 0', slider: { min: 0, max: 2 } },
    { id: 'p', source },
  ];
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const error = compiled.diagnostics.find(d => d.severity === 'error');
  if (!compiled.value || error) throw new Error(error?.message);
  const ev = createEvaluator(compiled.value, ctx);
  const out = Object.values(ev.run(ev.all(), { ranges: {} }).drawings)[0];
  const sizes = out.starts.slice(1).map((s, k) => (s - out.starts[k]) / 2);
  const b = out.broken;
  return { sizes: sizes.filter(n => n > 0), broken: b && [b.count, b.vertex, b.x, b.y] };
}

const NONE = undefined;
const CASES: readonly [source: string, sizes: number[], broken: number[] | undefined][] = [
  ['polygon([(0, 0), (1, 0), (1, 1), (0, 1)])', [4], NONE],
  ['polygon([(0, 0), (1, 0), (log(a - 1), 1), (0, 1)])', [], [1, 3, NaN, 1]],
  ['polygon([(0, 0), (1, 0), (0, 1/a)])', [], [1, 3, 0, Infinity]],
  // With no value at all, there is nothing to say.
  ['if(a > 5, polygon([(0, 0), (1, 0), (0, 1)]))', [], NONE],
  // A list built over a range: undefined is left out, infinite is not.
  ['polygon([ (k, sqrt(3 - k)) : k in 0..6 ])', [4], NONE],
  ['polygon([ (k, if(k != 2, k^2)) : k in 0..4 ])', [4], NONE],
  ['polygon([ (k, 1/(k - 2)) : k in 0..4 ])', [], [1, 3, 2, Infinity]],
  ['polygon(join([(0, -1), (4, -1)], [ (k, sqrt(3 - k)) : k in 0..6 ]))', [6], NONE],
  ['polygon(join([(0, log(a - 1)), (4, -1)], [ (k, k) : k in 0..6 ]))', [], [1, 1, 0, NaN]],
  // Lists made by one comprehension: each steps its own range.
  [
    'polygon(join([ [ (j, k) : j in 0..k + 1 ] : k in 0..2 ][0], [ [ (j, k) : j in 0..k + 1 ] : k in 0..2 ][2]))',
    [6],
    NONE,
  ],
  ['polygon([ p : L in [ [ (j, k) : j in 0..k + 1 ] : k in 0..2 ], p in L ])', [9], NONE],
  // Sets: the others are drawn.
  ['{ polygon([(k, 0), (k + 1, 0), (k, 1/k)]) : k in 0..2 }', [3, 3], [1, 3, 0, Infinity]],
  [
    '{ polygon([ (j, 1/(k - j)) : j in 0.5..3.5 ]) : k in [1, 1.5, 9] }',
    [4, 4],
    [1, 2, 1.5, Infinity],
  ],
  [
    '{ polygon(P) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1), (4, 4)]] }',
    [3, 4],
    NONE,
  ],
  [
    '{ polygon(join(P, [(5, 5)])) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1), (4, 4)]] }',
    [4, 5],
    NONE,
  ],
];

test('2581: which polygons are drawn, and which vertex breaks one', t => {
  for (const [source, sizes, broken] of CASES) {
    const got = polygons(source);
    t.deepEqual(got.sizes, sizes, `${source}: vertices of each drawn`);
    t.deepEqual(got.broken, broken, `${source}: what is said`);
  }
  t.end();
});
