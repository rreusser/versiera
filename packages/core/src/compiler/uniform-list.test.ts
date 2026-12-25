/**
 * Ticket 2168: a list whose members read only sliders and `@time`, read at
 * an index that varies per sample, is computed once per change of what it
 * reads, in the uniform stage, as a block of slots; a read indexes the
 * block instead of computing the member's formula again.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from './program.js';
import type { CompiledPlan } from './stage-codegen.js';

const ctx = { registry: composeRegistry([]) };
const view = { ranges: { x: [-4, 4] as [number, number], y: [-3, 3] as [number, number] } };

function compile(cells: CellInput[]): CompiledPlan {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  return r.value;
}

function source(compiled: CompiledPlan, cellId: string): string {
  const id = compiled.plan.cells[cellId].stages.at(-1)!;
  const code = compiled.code[id];
  if (code.kind !== 'js') throw new Error(`${cellId} has no JS stage`);
  return code.source;
}

/** The points a set's stage drew, as [x, y] pairs. */
function points(compiled: CompiledPlan, cellId: string, run: (ev: any) => any): number[][] {
  const ev = createEvaluator(compiled, ctx);
  ev.run([...ev.all()], view);
  const out = run(ev);
  const id = compiled.plan.cells[cellId].stages.at(-1)!;
  const { xs, ys } = out.sets[id];
  return Array.from(xs as ArrayLike<number>, (x, k) => [x, ys[k]]);
}

const list: CellInput[] = [
  { id: 'a', source: 'a := 2', slider: { min: 0, max: 4 } },
  { id: 'n', source: 'n := 5', slider: { min: 1, max: 9 } },
  { id: 'C', source: 'C := [sin(a * j) + j : j in 1..6]' },
  { id: 'P', source: '{ (j, C[j - 1]) : j in 1..n }' },
];

test('a slider-only list read at a varying index is a block of slots, computed once', t => {
  const compiled = compile(list);
  const { plan } = compiled;
  const block = plan.slots.filter(s => /^u_l\d+_\d+$/.test(s.id));
  t.equal(block.length, 6, 'one slot per member');
  t.ok(
    block.every(s => s.source.kind === 'derived'),
    'computed by the uniform stage'
  );
  const kernel = source(compiled, 'P');
  t.notOk(/sin/.test(kernel), "the set's kernel does not compute a member");
  t.ok(/u\[_pk\d+\]/.test(kernel), 'it reads member `j - 1` by its offset');
  const uniforms = compiled.code[plan.stages[0].id];
  t.equal(plan.stages[0].kind, 'cpu-uniforms');
  t.equal(
    uniforms.kind === 'js' ? (uniforms.source.match(/\bsin\(/g) ?? []).length : -1,
    6,
    'the uniform stage computes each member once'
  );
  const drawn = points(compiled, 'P', ev => ev.run(ev.setUniform('def:a' as SymbolId, 0.5), view));
  t.deepEqual(
    drawn,
    [1, 2, 3, 4, 5].map(j => [j, Math.sin(0.5 * j) + j]),
    'the members follow the slider'
  );
  t.end();
});

test('an index off the list reads no value', t => {
  const compiled = compile([
    ...list.slice(0, 3),
    { id: 'P', source: '{ (j, C[j - 1]) : j in 1..n }' },
  ]);
  const drawn = points(compiled, 'P', ev => ev.run(ev.setUniform('def:n' as SymbolId, 8), view));
  t.deepEqual(
    drawn.map(p => p[0]),
    [1, 2, 3, 4, 5, 6],
    'past the last member there is no value, and no point'
  );
  t.end();
});

test('a uniform that loops over the list reads the block after it is written', t => {
  const compiled = compile([
    ...list.slice(0, 3),
    { id: 's', source: 's := sum(C[q], q in 0..n - 1)' },
    { id: 'p', source: '(s, 0)' },
  ]);
  const uniforms = compiled.code[compiled.plan.stages[0].id];
  t.ok(uniforms.kind === 'js' && /u\[_pk\d+\]/.test(uniforms.source), 'the sum indexes the block');
  const ev = createEvaluator(compiled, ctx);
  const out = ev.run([...ev.all()], view);
  const id = compiled.plan.cells.p.stages.at(-1)!;
  const want = [1, 2, 3, 4, 5].reduce((s, j) => s + Math.sin(2 * j) + j, 0);
  t.ok(Math.abs(out.sets[id].xs[0] - want) < 1e-12, 'on the first run');
  t.end();
});

test('a frame computes only the slots that read time', t => {
  const compiled = compile([
    ...list.slice(0, 3),
    { id: 'p', source: '({ (cos(@time) * C[j - 1], j) : j in 1..n })' },
    { id: 'q', source: '(cos(@time) * C[n - 1], 0)' },
  ]);
  const uniforms = compiled.code[compiled.plan.stages[0].id];
  if (uniforms.kind !== 'js') throw new Error('no JS uniform stage');
  t.ok(uniforms.frame, 'a kernel for frames');
  t.notOk(/sin/.test(uniforms.frame!), 'which does not compute the list');
  const ev = createEvaluator(compiled, ctx);
  ev.run([...ev.all()], view);
  ev.run(ev.onFrame(0.7), view);
  ev.run(ev.setUniform('def:a' as SymbolId, 1.5), view);
  const out = ev.run(ev.onFrame(1.1), view);
  const id = compiled.plan.cells.q.stages.at(-1)!;
  const want = Math.cos(1.1) * (Math.sin(1.5 * 5) + 5);
  t.ok(Math.abs(out.sets[id].xs[0] - want) < 1e-12, 'a slider move before a frame is seen');
  t.end();
});

test('a list whose members read the sample keeps its formula', t => {
  const compiled = compile([
    { id: 'n', source: 'n := 3', slider: { min: 1, max: 9 } },
    { id: 'L', source: 'L(t) := [t * j : j in 1..4]' },
    { id: 'P', source: '{ (t, L(t)[floor(n)]) : 0 <= t <= 1 }' },
  ]);
  t.notOk(
    compiled.plan.slots.some(s => /^u_l/.test(s.id)),
    'no block'
  );
  t.end();
});

test('a field reads the block by a bounded lookup', t => {
  const compiled = compile([...list.slice(0, 3), { id: 'f', source: 'C[floor(x)] * y' }]);
  const id = compiled.plan.cells.f.stages.at(-1)!;
  const code = compiled.code[id];
  if (code.kind !== 'wgsl') throw new Error('not a field');
  t.ok(/switch/.test(code.module) && /U\.u_l0_0/.test(code.module), 'a switch over the slots');
  t.notOk(/sin\(/.test(code.module), 'no member is computed per pixel');
  t.end();
});
