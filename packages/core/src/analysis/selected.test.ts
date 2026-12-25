/**
 * Ticket 2314 (D59 P3): `selected` in a cell's display expressions is a
 * hidden boolean slider of that cell, so selecting is a uniform and
 * builds nothing.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from './input.js';
import { symbolId } from './symbols.js';
import { selectionSliderName } from './parse.js';
import { createEvaluator } from '../evaluator/evaluator.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

const slider = (cellId: string) => symbolId(`def:${selectionSliderName(cellId)}`);

test('selected: a uniform of its own cell, read in display expressions', t => {
  const compiled = compile([
    { id: 'a', source: 'y = sin(x)', display: { 'line-width': 'if(selected, 3, 1.5)' } },
    { id: 'b', source: 'y = cos(x)', display: { 'line-width': 'if(selected, 3, 1.5)' } },
  ]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problem'
  );
  const plan = compiled.value.plan;
  const a = plan.display.a['line-width'];
  t.equal(a.kind, 'slot', 'a uniform');
  t.ok(a.kind === 'slot' && a.reads?.includes(slider('a')), "it reads a's own slider");
  t.ok(a.kind === 'slot' && !a.reads?.includes(slider('b')), "not b's");
  const ev = createEvaluator(compiled.value, ctx);
  const uniforms = plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  ev.run(uniforms, { ranges: {} });
  t.deepEqual([ev.display('a')['line-width'], ev.display('b')['line-width']], [1.5, 1.5], 'none');
  const rerun = ev.setUniform(slider('a'), 1);
  t.deepEqual(
    rerun.filter(id => !uniforms.includes(id)),
    [],
    'selecting re-runs the uniform stage only: no drawing stage'
  );
  ev.run(rerun, { ranges: {} });
  t.deepEqual([ev.display('a')['line-width'], ev.display('b')['line-width']], [3, 1.5], 'a');
  t.deepEqual(
    ev.displayAt('b', new Map([[slider('b'), 1]]))['line-width'],
    3,
    'displayAt reads b as if selected'
  );
  t.equal(ev.display('b')['line-width'], 1.5, 'and changes nothing');
  t.end();
});

test('selected: a cell that defines it replaces it, with an info', t => {
  const compiled = compile([
    { id: 's', source: 'selected := 1 > 0' },
    { id: 'a', source: 'y = x', display: { 'line-width': 'if(selected, 3, 1.5)' } },
  ]);
  t.ok(
    compiled.diagnostics.some(d => d.severity === 'info' && d.cellId === 's'),
    'an info at the definition'
  );
  t.equal(compiled.value.plan.display.a['line-width'].kind, 'constant', "the definition's value");
  t.ok(
    !compiled.value.plan.slots.some(
      s => s.source.kind === 'slider' && s.source.symbol === slider('a')
    ),
    'no hidden slider'
  );
  t.end();
});

test('selected: read nowhere but in a display expression', t => {
  const compiled = compile([{ id: 'a', source: 'y = if(selected, 1, 0)' }]);
  t.ok(
    compiled.diagnostics.some(d => d.severity === 'error' && d.cellId === 'a'),
    'a name the cell does not define'
  );
  const none = compile([{ id: 'a', source: 'y = x', display: { 'line-width': '2' } }]);
  t.ok(
    !none.value.plan.slots.some(s => s.source.kind === 'slider'),
    'a cell that does not read it has no hidden slider'
  );
  t.end();
});

test('2430: colorAt and attributesAt read a collection with `selected` on, changing nothing', t => {
  const compiled = compile([
    {
      id: 'f',
      source: '{ y = k * x : k in 0..2 }',
      perSample: { 'explicit-curve': ['line-width', 'line-color'] },
      colors: ['line-color'],
      display: {
        'line-width': 'if(selected, 3, 1) * (1 + x^2)',
        'line-color': 'interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(selected, 1, 0))',
      },
    },
    {
      id: 'p',
      source: '{ (k, 0) : k in 0..2 }',
      perSample: { 'point-set': ['point-color'] },
      colors: ['point-color'],
      display: {
        'point-color': 'interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(selected, k / 2, 0))',
      },
    },
  ]);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problem'
  );
  const plan = compiled.value.plan;
  const ev = createEvaluator(compiled.value, ctx);
  const view = { ranges: { 'axis:x': [-1, 1], 'axis:y': [-1, 1] } } as never;
  const out = ev.run(ev.all(), view);
  const on = (id: string) => new Map([[slider(id), 1]]);
  t.deepEqual(ev.color('f', 'line-color'), [0, 0, 1, 1], 'the color off: blue');
  t.deepEqual(ev.colorAt('f', 'line-color', on('f')), [1, 0, 0, 1], 'colorAt on: red');
  t.deepEqual(ev.color('f', 'line-color'), [0, 0, 1, 1], 'and the color is still blue');
  const curve = plan.stages.find(s => s.kind === 'cpu-sample-curve')!.id;
  const samples = out.curves[curve];
  const runs = ev.runs[curve];
  const at = ev.attributesAt(curve, samples, on('f'))!;
  let ok = true;
  for (let i = 0; i < samples.xs.length; i++) {
    const x = samples.xs[i];
    if (Math.abs(at['line-width'][i] - 3 * (1 + x * x)) > 1e-9) ok = false;
    if (Math.abs(samples.attributes!['line-width'][i] - (1 + x * x)) > 1e-9) ok = false;
  }
  t.ok(ok, 'every member read on: 3 (1 + x²), at the same samples; the output keeps 1 + x²');
  t.equal(ev.runs[curve], runs, 'no run counted');
  const sweep = plan.stages.find(s => s.kind === 'cpu-sample-sweep')!.id;
  const points = out.sets[sweep];
  const colors = ev.sampleColors('p', 'point-color', points.attributes, 3)!;
  const onColors = ev.sampleColors(
    'p',
    'point-color',
    ev.attributesAt(sweep, points, on('p')),
    3,
    on('p')
  )!;
  const red = (c: Float32Array) => [0, 1, 2].map(k => +c[4 * k].toFixed(3));
  t.deepEqual(red(colors), [0, 0, 0], 'off: every point blue');
  t.deepEqual(red(onColors), [0, 0.5, 1], 'on: each point by its own k');
  t.equal(ev.runs[sweep], 1, 'the sweep run again on a copy is not counted');
  t.end();
});
