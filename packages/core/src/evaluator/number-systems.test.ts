/**
 * One subexpression written in two cells that compute it in different
 * number systems (ticket 2459): `sqrt(a)` in ℝ⊥ is `NaN` where it is not
 * real, in ℂ it is a pair. Each cell draws what it draws alone, in either
 * order.
 */

import test from 'tape';
import { createEvaluator } from './evaluator.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';

interface Source {
  id: string;
  source: string;
  numbers?: 'real';
}

const SLIDER = { id: 'A', source: 'a := -2', slider: { min: -4, max: 4 } };

/** Each drawing's first y, by cell, at a = −2 and then moved to a = 4; null where nothing is drawn. */
function firstValues(cells: readonly Source[]): Record<string, (number | null)[]> {
  const ctx = { registry: composeRegistry() };
  const compiled = compileProgram(
    { cells: [SLIDER, ...cells], axes: ['x', 'y'], complex: 'z' },
    ctx
  ).value;
  const ev = createEvaluator(compiled, ctx);
  const out: Record<string, (number | null)[]> = {};
  for (const a of [-2, 4]) {
    ev.setUniform('def:a' as never, a);
    const run = ev.run(ev.all(), { ranges: { 'axis:x': [1, 2], 'axis:y': [-5, 5] } } as never);
    for (const o of [...Object.values(run.curves), ...Object.values(run.sets)]) {
      const y = o.ys[0];
      (out[o.cellId] ??= []).push(Number.isFinite(y) ? Number(y.toFixed(6)) : null);
    }
  }
  return out;
}

const PAIRS: [string, Omit<Source, 'id'>, Omit<Source, 'id'>][] = [
  ['a point and a curve', { source: '(0, sqrt(a))' }, { source: 'y = sqrt(a) + x / 4' }],
  ['a modulus and a curve', { source: 'y = abs(sqrt(a) + x)' }, { source: 'y = sqrt(a) + x / 4' }],
  [
    'inside larger slots',
    { source: 'y = abs(2 * sqrt(a) + x)' },
    { source: 'y = 3 * sqrt(a) + x' },
  ],
  [
    'one cell in ℝ, the whole slot real in both',
    { source: 'y = abs(sqrt(a)) + x', numbers: 'real' },
    { source: 'y = abs(sqrt(a)) + x' },
  ],
  [
    'one cell in ℝ, the slot inside',
    { source: 'y = abs(sqrt(a) + x)', numbers: 'real' },
    { source: 'y = abs(sqrt(a) + x)' },
  ],
];

test('a subexpression two cells compute in different number systems (ticket 2459)', t => {
  for (const [name, p, q] of PAIRS) {
    const P = { id: 'P', ...p };
    const Q = { id: 'Q', ...q };
    const alone = { ...firstValues([P]), ...firstValues([Q]) };
    t.ok(alone.P[1] !== null && alone.Q[1] !== null, `${name}: both draw at a = 4`);
    t.deepEqual(firstValues([P, Q]), alone, `${name}: as each draws alone`);
    t.deepEqual(firstValues([Q, P]), alone, `${name}: in the other order`);
  }
  t.end();
});
