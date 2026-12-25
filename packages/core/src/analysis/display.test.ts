/**
 * Display expressions (D26, ticket 0063): a cell's numeric display
 * property written as an expression joins the dependency graph, folds
 * when it is constant, and is a uniform slot when it reads a slider.
 */

import test from 'tape';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { displayCellId, displayOwner } from './display.js';
import type { CellInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

const M: CellInput = { id: 'm', source: 'm := 2', slider: { min: 0, max: 5 } };

test('display - anonymous ids round-trip and never look like a cell id', t => {
  const id = displayCellId('curve 1', 'lineWidth');
  t.deepEqual(displayOwner(id), { cellId: 'curve 1', property: 'lineWidth' });
  t.equal(displayOwner('curve 1'), null);
  t.end();
});

test('display - a constant expression folds to a number', t => {
  const r = compile([
    { id: 'k', source: 'k := 3' },
    { id: 'c', source: 'sin(x)', display: { lineWidth: 'k / 2 + pi * 0' } },
  ]);
  t.deepEqual(r.value.plan.display, { c: { lineWidth: { kind: 'constant', value: 1.5 } } });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.notOk(
    r.value.plan.stages.some(s => s.kind === 'cpu-uniforms'),
    'a constant needs no stage'
  );
  t.end();
});

test('display - a slider expression is a slot that setUniform updates without a new plan', t => {
  const r = compile([
    M,
    { id: 'c', source: 'sin(x)', display: { lineWidth: '2 * m + 1', w: 'm' } },
  ]);
  const d = r.value.plan.display.c;
  t.equal(d.w.kind, 'slot', 'a bare slider is its own slot');
  t.deepEqual(d.w, { kind: 'slot', slot: 'u_m', reads: ['def:m'] });
  t.equal(d.lineWidth.kind, 'slot', 'an expression of a slider is a derived slot');
  t.deepEqual(Object.keys(r.value.plan.cells), ['m', 'c'], 'display cells are not plan cells');

  const ev = createEvaluator(r.value, ctx);
  ev.run(
    ev.all().filter(id => r.value.plan.stages.find(s => s.id === id)?.kind === 'cpu-uniforms'),
    {
      ranges: {},
    }
  );
  t.deepEqual(ev.display('c'), { lineWidth: 5, w: 2 });
  const stages = ev.setUniform(symbolId('def:m'), 4);
  const uniformStage = r.value.plan.stages.find(s => s.kind === 'cpu-uniforms');
  t.ok(uniformStage && stages.includes(uniformStage.id), 'the slider re-runs the uniform stage');
  const curve = r.value.plan.stages.find(s => s.kind === 'cpu-sample-curve');
  t.notOk(curve && stages.includes(curve.id), 'the curve, which does not read m, does not re-run');
  ev.run(stages, { ranges: {} });
  t.deepEqual(ev.display('c'), { lineWidth: 9, w: 4 });
  t.deepEqual(ev.display('m'), {}, 'a cell with none has none');
  t.end();
});

test('display - problems are the owning cell’s, at its display property, with a range', t => {
  const r = compile([
    M,
    {
      id: 'c',
      source: 'sin(x)',
      display: {
        syntax: '2 * * 3',
        undefinedName: 'q + 1',
        perSample: '1 + x',
        complex: '1 + 2i',
        boolean: 'm > 1',
        definition: 'a := 3',
        equation: 'm = 2',
        good: 'm',
      },
    },
  ]);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  const at = (p: string) => errors.find(d => d.path?.[3] === p);
  for (const p of [
    'syntax',
    'undefinedName',
    'perSample',
    'complex',
    'boolean',
    'definition',
    'equation',
  ]) {
    const d = at(p);
    t.ok(d, `${p} is reported`);
    t.equal(d?.cellId, 'c', `${p}: owning cell`);
    t.deepEqual(d?.path, ['cells', 'c', 'display', p], `${p}: path`);
    t.ok(Array.isArray(d?.range), `${p}: range into the property text`);
  }
  t.equal(at('syntax')?.phase, 'parse');
  t.equal(at('undefinedName')?.phase, 'resolve');
  t.deepEqual(at('undefinedName')?.range, [0, 1], 'the range is the undefined name');
  t.equal(at('perSample')?.code, 'display-reads');
  t.equal(at('complex')?.code, 'never-real', 'D38 §1');
  t.notOk(at('good'), 'a good property beside bad ones is fine');
  t.deepEqual(Object.keys(r.value.plan.display.c), ['good'], 'only valid properties are planned');
  t.notOk(
    r.diagnostics.some(d => d.cellId !== undefined && displayOwner(d.cellId) !== null),
    'no anonymous cell id escapes'
  );
  // The cell itself still draws.
  t.equal(r.value.plan.cells.c.drawing.drawable.kind, 'explicit-curve');
  t.end();
});

test('display - a display expression cannot be referred to and does not shift cell order', t => {
  const r = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: '2' } },
    { id: 'd', source: 'cos(x)' },
  ]);
  t.deepEqual(Object.keys(r.value.plan.cells), ['c', 'd']);
  t.end();
});

test('display - a display value that reads time animates the plan', t => {
  const bare = compile([{ id: 'c', source: 'sin(x)', display: { lineWidth: '@time' } }]);
  t.deepEqual(bare.value.plan.display.c.lineWidth, {
    kind: 'slot',
    slot: 'u_time',
    reads: ['host:time'],
  });
  t.ok(bare.value.plan.continuous, '`time` itself, a slot no stage reads');
  const derived = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: '2 + sin(@time)' } },
  ]);
  t.ok(derived.value.plan.continuous, 'and through the uniform stage');
  const still = compile([{ id: 'c', source: 'sin(x)', display: { lineWidth: '2' } }]);
  t.notOk(still.value.plan.continuous, 'a constant does not');
  t.end();
});
