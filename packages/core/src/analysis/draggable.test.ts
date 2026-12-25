/**
 * Ticket 2228: `draggable` in a point cell's display expressions is a
 * hidden boolean slider of that cell, as `selected` is, which the viewer
 * sets once it has found the drag handles.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from './input.js';
import { symbolId } from './symbols.js';
import { draggableSliderName } from './parse.js';
import { createEvaluator } from '../evaluator/evaluator.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

const slider = (cellId: string) => symbolId(`def:${draggableSliderName(cellId)}`);

test('draggable: a uniform of its own cell, read in display expressions', t => {
  const compiled = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'p', source: '(a, 1)', display: { 'point-size': 'if(draggable, 10, 5)' } },
  ]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problem'
  );
  const plan = compiled.value.plan;
  const entry = plan.display.p['point-size'];
  t.equal(entry.kind, 'slot', 'a uniform');
  t.ok(entry.kind === 'slot' && entry.reads?.includes(slider('p')), "it reads p's own slider");
  const ev = createEvaluator(compiled.value, ctx);
  const uniforms = plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  ev.run(uniforms, { ranges: {} });
  t.equal(ev.display('p')['point-size'], 5, 'false until the viewer sets it');
  const rerun = ev.setUniform(slider('p'), 1);
  t.deepEqual(
    rerun.filter(id => !uniforms.includes(id)),
    [],
    'setting it re-runs the uniform stage only'
  );
  ev.run(rerun, { ranges: {} });
  t.equal(ev.display('p')['point-size'], 10, 'true');
  t.end();
});

test('draggable: a cell that defines it replaces it, with an info', t => {
  const compiled = compile([
    { id: 'd', source: 'draggable := 1 > 0' },
    { id: 'p', source: '(1, 1)', display: { 'point-size': 'if(draggable, 10, 5)' } },
  ]);
  t.ok(
    compiled.diagnostics.some(
      d => d.severity === 'info' && d.cellId === 'd' && /drag/.test(d.message)
    ),
    'an info at the definition'
  );
  t.ok(
    !compiled.value.plan.slots.some(
      s => s.source.kind === 'slider' && s.source.symbol === slider('p')
    ),
    'no hidden slider'
  );
  t.end();
});

test('draggable: read nowhere but in a display expression', t => {
  const compiled = compile([{ id: 'p', source: 'if(draggable, 1, 0)' }]);
  t.ok(
    compiled.diagnostics.some(d => d.severity === 'error' && d.cellId === 'p'),
    'a cell value cannot read it'
  );
  t.end();
});
