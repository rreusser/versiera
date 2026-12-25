/**
 * Ticket 2782 (D68 L1): what `line` draws, whatever way its points are
 * written: which lines there are, and where they break.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from './evaluator.js';

type Line = [number, number][];

const ctx = { registry: composeRegistry([]) };

/** Each drawing's lines, split at their `NaN` pairs, and any problem. */
function lines(source: string, generalPaths: boolean): { drawings: Line[][]; errors: string[] } {
  const cells = [
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 5 } },
    { id: 'n', source: 'n := 3', slider: { min: 0, max: 5 } },
    { id: 'P', source: 'P := [(0, 0), (1, 1), (2, 0)]' },
    { id: 'c', source },
  ];
  const compiled = compileProgram(
    { cells, axes: ['x', 'y'], complex: 'z', options: { generalPaths } },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  if (!compiled.value) return { drawings: [], errors };
  const ev = createEvaluator(compiled.value, ctx);
  const [d] = Object.values(ev.run(ev.all(), { ranges: {} }).drawings);
  if (!d) return { drawings: [], errors };
  const drawings: Line[][] = [];
  for (let k = 0; k < d.count; k++) {
    const split: Line[] = [[]];
    for (let i = d.starts[k]; i < d.starts[k + 1]; i += 2) {
      const [x, y] = [d.values[i], d.values[i + 1]];
      if (Number.isNaN(x)) split.push([]);
      else split[split.length - 1].push([+x.toFixed(6), +y.toFixed(6)]);
    }
    drawings.push(split.filter(l => l.length > 0));
  }
  return { drawings, errors };
}

const BENT: Line = [
  [0, 0],
  [1, 1],
  [2, 0],
];
const up = (k: number, top = 1): Line => [
  [k, 0],
  [k, top],
];
const stair = (k: number): Line => Array.from({ length: k + 2 }, (_, j) => [j, k]);

/** The source, and what it draws: per drawing, its lines. */
const CASES: [string, Line[][]][] = [
  // D68 L1's table.
  ['line((0, 0), (1, 1), (2, 0))', [[BENT]]],
  ['line([(0, 0), (1, 1), (2, 0)])', [[BENT]]],
  ['line([(0, 0), (0, 1)], [(3, 0), (3, 1)])', [[up(0), up(3)]]],
  ['line([ [(k, 0), (k, 1)] : k in 0..3 ])', [[up(0), up(1), up(2), up(3)]]],
  // Positions: complex, named, moved by a slider.
  ['line(0, 1 + i, 2)', [[BENT]]],
  ['line(P)', [[BENT]]],
  ['line([(0, 0), (0, a)], [3, 3 + i])', [[up(0), up(3)]]],
  // Lists over a range, listed or counted when it runs.
  [
    'line([ (k, 0) : k in 0..n ])',
    [
      [
        stair(0)
          .slice(0, 1)
          .concat([
            [1, 0],
            [2, 0],
            [3, 0],
          ]),
      ],
    ],
  ],
  ['line(P, [ (3, k) : k in 0..n - 2 ])', [[BENT, up(3)]]],
  ['line([ [(k, 0), (k, 1)] : k in 0..n ])', [[up(0), up(1), up(2), up(3)]]],
  ['line([ [ (j, k) : j in 0..k + 1 ] : k in 0..n - 1 ])', [[stair(0), stair(1), stair(2)]]],
  ['line([ [ (j, k) : j in 0..k + 1 ] : k in 0..2 ])', [[stair(0), stair(1), stair(2)]]],
  [
    'line(join([(0, 0)], [ (k, 1) : k in 0..n - 2 ]))',
    [
      [
        [
          [0, 0],
          [0, 1],
          [1, 1],
        ],
      ],
    ],
  ],
  // A list of lines is a drawing each.
  ['[ line((k, 0), (k, 1)) : k in 0..2 ]', [[up(0)], [up(1)], [up(2)]]],
  ['[ line((k, 0), (k, 1)) : k in 0..n - 1 ]', [[up(0)], [up(1)], [up(2)]]],
  ['{ line([ (j, k) : j in 0..k + 1 ]) : k in 0..2 }', [[stair(0)], [stair(1)], [stair(2)]]],
  ['{ line([ (j, k) : j in 0..k + 1 ]) : k in 0..n - 1 }', [[stair(0)], [stair(1)], [stair(2)]]],
  [
    '[ line([ (k, j) : j in 0..1 ], [(k + 5, 0), (k + 5, 1)]) : k in 0..1 ]',
    [
      [up(0), up(5)],
      [up(1), up(6)],
    ],
  ],
  ['[line((0, 0), (0, 1)), line(P)]', [[up(0)], [BENT]]],
  ['{ line(Q) : Q in [P, [(3, 0), (3, 1)]] }', [[BENT], [up(3)]]],
  [
    '{ line(join(Q, [(5, 5)])) : Q in [P, [(3, 0), (3, 1)]] }',
    [[[...BENT, [5, 5]]], [[...up(3), [5, 5]]]],
  ],
  // It breaks at a point that is not finite, and only there.
  ['line((0, 0), (0, 1), (log(-a), 0), (3, 0), (3, 1))', [[up(0), up(3)]]],
  [
    'line([ (k, if(k != 2, 0)) : k in 0..4 ])',
    [
      [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [3, 0],
          [4, 0],
        ],
      ],
    ],
  ],
  ['line([ (k, 1 / (k - 2)) : k in 1..3 ])', [[[[1, -1]], [[3, 1]]]]],
  [
    'line([ (k, 0) : k in 0..3, k != 1 ])',
    [
      [
        [
          [0, 0],
          [2, 0],
          [3, 0],
        ],
      ],
    ],
  ],
  // Nothing to join.
  ['line([])', []],
  ['line([(1, 1)])', [[[[1, 1]]]]],
  ['if(a > 5, line((0, 0), (1, 1)))', []],
];

test('2782: the lines each spelling of `line` draws', t => {
  for (const [source, want] of CASES) {
    for (const general of [false, true]) {
      const got = lines(source, general);
      const label = `${source}${general ? ' (general)' : ''}`;
      t.deepEqual(got.errors, [], `${label}: no error`);
      t.deepEqual(got.drawings, want, label);
    }
  }
  t.end();
});
