/**
 * Ticket 2783 (D68 L3): the rings of a `polygon`, whatever way its points
 * are written: which there are, that each closes itself, and what is said
 * of a vertex with no place.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from './evaluator.js';

const ctx = { registry: composeRegistry([]) };

/** Per drawing, its rings as text: `0,0 4,0 0,4 | 1,1 …`. */
function polygons(source: string, generalPaths: boolean) {
  const cells = [
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 5 } },
    { id: 'n', source: 'n := 4', slider: { min: 0, max: 8 } },
    { id: 'c', source },
  ];
  const compiled = compileProgram(
    { cells, axes: ['x', 'y'], complex: 'z', options: { generalPaths } },
    ctx
  );
  const error = compiled.diagnostics.find(d => d.severity === 'error')?.message;
  if (!compiled.value || error) return { drawn: [], error };
  const ev = createEvaluator(compiled.value, ctx);
  const [out] = Object.values(ev.run(ev.all(), { ranges: {} }).drawings);
  const drawn = Array.from({ length: out?.count ?? 0 }, (_, k) => {
    const words: string[] = [];
    for (let i = out.starts[k]; i < out.starts[k + 1]; i += 2) {
      const at = [out.values[i], out.values[i + 1]];
      words.push(at.some(Number.isNaN) ? '|' : at.map(v => +v.toFixed(4) + 0).join());
    }
    return words.join(' ');
  }).filter(text => text !== '');
  return { drawn, error, broken: out?.broken };
}

const OUTER = '[(0, 0), (4, 0), (4, 4), (0, 4)]';
const INNER = '[(1, 1), (3, 1), (3, 3), (1, 3)]';
const TRIANGLE = '0,0 4,0 0,4';
const HOLED = '0,0 4,0 4,4 0,4 | 1,1 3,1 3,3 1,3';

const CASES: readonly [source: string, drawn: string[]][] = [
  // D68 L3's table.
  ['polygon((0, 0), (4, 0), (0, 4))', [TRIANGLE]],
  ['polygon([(0, 0), (4, 0), (0, 4)])', [TRIANGLE]],
  [`polygon(${OUTER}, ${INNER})`, [HOLED]],
  [`polygon([${OUTER}, ${INNER}])`, [HOLED]],
  // Complex vertices, alone and beside pairs.
  ['polygon(0, 4, 4i)', [TRIANGLE]],
  [`polygon(${OUTER}, [1 + i, 3 + i, 3 + 3i, 1 + 3i])`, [HOLED]],
  // A ring closes itself, written or computed.
  ['polygon((0, 0), (4, 0), (0, 4), (0, 0))', [TRIANGLE]],
  [`polygon([(0, 0), (4, 0), (4, 4), (0, 4), (0, 0)], ${INNER})`, [HOLED]],
  [`polygon(${OUTER}, [(1, 1), (3, 1), (3, 3), (1, 3), (1, 1)])`, [HOLED]],
  ['polygon([ (if(k % 3 == 1, 4, 0), if(k % 3 == 2, 4, 0)) : k in 0..3 ])', [TRIANGLE]],
  // Rings over a range, moved by a slider, and of a length one gives.
  [`polygon(${OUTER}, [(a, a), (3, a), (3, 3), (a, 3)])`, [HOLED]],
  [
    'polygon([ (3*cos(k*pi/2), 3*sin(k*pi/2)) : k in 0..3 ], [ (cos(k*pi/2), sin(k*pi/2)) : k in 0..3 ])',
    ['3,0 0,3 -3,0 0,-3 | 1,0 0,1 -1,0 0,-1'],
  ],
  [
    'polygon([ (3*cos(2*k*pi/n), 3*sin(2*k*pi/n)) : k in 1..n ], [ (cos(2*k*pi/n), sin(2*k*pi/n)) : k in 1..n ])',
    ['0,3 -3,0 0,-3 3,0 | 0,1 -1,0 0,-1 1,0'],
  ],
  [
    'polygon([ [ (r*cos(k*pi/2), r*sin(k*pi/2)) : k in 0..n - 1 ] : r in 1..n - 1 ])',
    ['1,0 0,1 -1,0 0,-1 | 2,0 0,2 -2,0 0,-2 | 3,0 0,3 -3,0 0,-3'],
  ],
  ['polygon([ [ (k, j*j) : j in 0..k + 1 ] : k in 1..n - 2 ])', ['1,0 1,1 1,4 | 2,0 2,1 2,4 2,9']],
  // Several shapes, each its own.
  [`[polygon(${OUTER}), polygon(${INNER})]`, ['0,0 4,0 4,4 0,4', '1,1 3,1 3,3 1,3']],
  [`[polygon(${OUTER}, ${INNER}), polygon((0, 0), (4, 0), (0, 4))]`, [HOLED, TRIANGLE]],
  [`[polygon(${OUTER}, ${INNER}), polygon((0, 0), (4, 0), (0, 4))][a]`, [TRIANGLE]],
  [`[polygon(${OUTER}, ${INNER}), polygon((0, 0), (4, 0), (0, 4))][a - 1]`, [HOLED]],
  [`if(a > 3, polygon(${OUTER}, ${INNER}))`, []],
  [
    '[ polygon([(k, 0), (k + 4, 0), (k, 4)], [(k + 1, 1), (k + 2, 1), (k + 1, 2)]) : k in [0, 9] ]',
    ['0,0 4,0 0,4 | 1,1 2,1 1,2', '9,0 13,0 9,4 | 10,1 11,1 10,2'],
  ],
  [
    '[ polygon([ (R*cos(k*pi/2), R*sin(k*pi/2)) : k in 0..3 ], [ (cos(k*pi/2), sin(k*pi/2)) : k in 0..3 ]) : R in [2, 3] ]',
    ['2,0 0,2 -2,0 0,-2 | 1,0 0,1 -1,0 0,-1', '3,0 0,3 -3,0 0,-3 | 1,0 0,1 -1,0 0,-1'],
  ],
  // Rings of lengths that differ from one shape to the next.
  [
    '{ polygon(P, [(5, 5), (6, 5), (5, 6)]) : P in [[(0, 0), (4, 0), (0, 4)], [(0, 0), (4, 0), (4, 4), (0, 4)]] }',
    ['0,0 4,0 0,4 | 5,5 6,5 5,6', '0,0 4,0 4,4 0,4 | 5,5 6,5 5,6'],
  ],
];

test('2783: the rings of a polygon', t => {
  for (const [source, drawn] of CASES) {
    for (const general of [false, true]) {
      const got = polygons(source, general);
      t.equal(got.error, undefined, `${source}: no error`);
      t.deepEqual(got.drawn, drawn, `${source}${general ? ', the general path' : ''}`);
      t.equal(got.broken, undefined, `${source}: nothing is said`);
    }
  }
  t.end();
});

test('2783: a vertex with no place is named by its ring', t => {
  const cases: [string, object][] = [
    [
      `polygon([(0, 0), (4, 0), (0, 1/(a - 1))], ${INNER})`,
      { count: 1, vertex: 3, x: 0, y: Infinity },
    ],
    [
      `polygon(${OUTER}, [(1, 1), (1/(a - 1), 1), (1, 3)])`,
      { count: 1, vertex: 2, ring: 2, x: Infinity, y: 1 },
    ],
    [
      `polygon(${OUTER}, [ (k, 1/(k - 2)) : k in 1..n ])`,
      { count: 1, vertex: 2, ring: 2, x: 2, y: Infinity },
    ],
  ];
  for (const [source, broken] of cases) {
    const got = polygons(source, false);
    t.deepEqual([got.drawn, got.broken], [[], broken], source);
  }
  t.end();
});

test('2783: what `polygon` does not take', t => {
  const cases: [string, RegExp][] = [
    ['polygon()', /`polygon` goes round its vertices: `polygon\(\(0, 0\), \(1, 0\), \(0, 1\)\)`/],
    ['polygon((0, 0), (1, 1))', /a polygon needs at least 3 vertices, .* has 2$/],
    [`polygon(${OUTER}, [(0, 0), (1, 1)])`, /a ring needs at least 3 vertices, .* has 2$/],
    [
      'polygon((0, 0), (4, 0), [(4, 4), (0, 4)])',
      /not both: write `polygon\(\(0, 0\), \(4, 0\), \(4, 4\), \(0, 4\)\)` for one ring$/,
    ],
    [
      'polygon((0, 0), (4, 0), (0, 4), [(1, 1), (2, 1), (1, 2)])',
      /for one ring, or `polygon\(\[\(0, 0\), \(4, 0\), \(0, 4\)\], \[\(1, 1\), \(2, 1\), \(1, 2\)\]\)` for 2 rings$/,
    ],
    ["polygon((0, 0), (1, 0), 'a')", /`polygon` takes points, or lists of points, and `"a"` is/],
    [`polygon(${OUTER}, {(1, 1), (3, 1), (3, 3)})`, /a set has no order to join its vertices in/],
  ];
  for (const [source, message] of cases)
    t.match(polygons(source, false).error ?? '', message, source);
  t.end();
});
