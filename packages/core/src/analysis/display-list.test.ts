/**
 * A display property that takes a list of numbers (D58 P9, ticket 2272):
 * `"[1, a]"`, a name bound to a list, or one number. Each member is a
 * constant or a uniform slot, so a slider in it is a uniform write.
 */

import test from 'tape';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const LEVELS = 'levels';
const lists = { [LEVELS]: true } as const;

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

const A: CellInput = { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 2 } };

function field(levels: string): CellInput {
  return { id: 'f', source: 'x * y', display: { [LEVELS]: levels }, lists };
}

function errors(r: ReturnType<typeof compile>) {
  return r.diagnostics.filter(d => d.severity !== 'info');
}

function runUniforms(r: ReturnType<typeof compile>, ev: ReturnType<typeof createEvaluator>) {
  ev.run(
    ev.all().filter(id => r.value.plan.stages.find(s => s.id === id)?.kind === 'cpu-uniforms'),
    { ranges: {} }
  );
}

test('2272: a list of constants folds, member by member', t => {
  const r = compile([field('[1, 2 * 3, -0.5]')]);
  t.deepEqual(errors(r), [], 'no problems');
  t.deepEqual(r.value.plan.display.f?.[LEVELS], {
    kind: 'list',
    items: [
      { kind: 'constant', value: 1 },
      { kind: 'constant', value: 6 },
      { kind: 'constant', value: -0.5 },
    ],
  });
  const ev = createEvaluator(r.value, ctx);
  t.deepEqual(ev.list('f', LEVELS), [1, 6, -0.5]);
  t.deepEqual(ev.display('f'), {}, 'a list is not a number property');
  t.end();
});

test('2272: a slider in a list is a slot that setUniform moves', t => {
  const r = compile([A, field('[1, a]')]);
  t.deepEqual(errors(r), [], 'no problems');
  const plan = r.value.plan.display.f?.[LEVELS];
  t.equal(plan?.kind, 'list');
  const ev = createEvaluator(r.value, ctx);
  runUniforms(r, ev);
  t.deepEqual(ev.list('f', LEVELS), [1, 0.5]);
  ev.run(ev.setUniform(symbolId('def:a'), 1.5), { ranges: {} });
  t.deepEqual(ev.list('f', LEVELS), [1, 1.5], 'the member follows the slider');
  t.end();
});

test('2272: a name bound to a list, a range and one number are lists too', t => {
  const named = compile([{ id: 'L', source: 'L := [0, 0.25]' }, field('L')]);
  t.deepEqual(errors(named), []);
  t.deepEqual(createEvaluator(named.value, ctx).list('f', LEVELS), [0, 0.25], 'a named list');
  const range = compile([field('[ k / 2 : k in 1..3 ]')]);
  t.deepEqual(errors(range), []);
  t.deepEqual(
    createEvaluator(range.value, ctx).list('f', LEVELS),
    [0.5, 1, 1.5],
    'a comprehension'
  );
  const one = compile([A, field('2 * a')]);
  t.deepEqual(errors(one), []);
  const ev = createEvaluator(one.value, ctx);
  runUniforms(one, ev);
  t.deepEqual(ev.list('f', LEVELS), [1], 'one number is a list of one');
  const empty = compile([field('[]')]);
  t.deepEqual(
    empty.diagnostics.filter(d => d.severity === 'error'),
    [],
    'an empty list is no error'
  );
  t.end();
});

test('2372: a list of any length plans, member by member', t => {
  const written = Array.from({ length: 500 }, (_, k) => k / 10);
  const long = compile([field(`[${written.join(', ')}]`)]);
  t.deepEqual(errors(long), [], 'no problems, no limit');
  t.deepEqual(createEvaluator(long.value, ctx).list('f', LEVELS), written, 'every member');
  const range = compile([A, field('[ a * k : k in 1..500 ]')]);
  t.deepEqual(errors(range), [], 'a comprehension of 500');
  const ev = createEvaluator(range.value, ctx);
  runUniforms(range, ev);
  t.equal(ev.list('f', LEVELS)?.length, 500, 'all 500');
  t.end();
});

test('2272: what a list property cannot take', t => {
  const varies = compile([field('[0, x]')]);
  const e = varies.diagnostics.find(d => d.severity === 'error');
  t.equal(e?.code, 'display-reads', e?.message);

  const notList = compile([{ id: 'c', source: 'sin(x)', display: { lineWidth: '[1, 2]' } }]);
  const n = notList.diagnostics.find(d => d.severity === 'error');
  t.equal(n?.code, 'display-value', n?.message);
  t.end();
});
