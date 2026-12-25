/**
 * Ticket 2590: a cell that asks a function for values beyond where it is
 * computed has a `not-supported` warning, for the view shown.
 */

import './renderers.js';
import test from 'tape';
import { compileProgram, composeRegistry } from '@versiera/core';
import { createEvaluator } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

const CELLS = [
  { id: 'field', value: 'riemannZeta(z)' },
  { id: 'curve', value: 'y = abs(riemannZeta(0.5 + x * i))' },
  { id: 'other', value: 'y = sin(x)' },
];

test("2590: values beyond a function's limit are a warning while the view shows them", t => {
  // A plot of its own for each view: the stub draws no frame, which is what follows a pan.
  const at = (x: number[], y: number[]) => {
    const plot = stubPlot(newLog(), undefined, { libraries: [createExtendedLibrary()] });
    plot.set({ view: { 'x-range': x, 'y-range': y }, cells: CELLS } as unknown as PlotSpec);
    return plot
      .diagnostics()
      .filter(d => d.limit === 'function-range')
      .map(d => [d.cellId, d.severity]);
  };
  t.deepEqual(at([-10, 10], [-30, 30]), [], 'none at ordinary heights');
  t.deepEqual(at([-10, 10], [990, 1010]), [['field', 'warning']], 'a field past 1000');
  t.deepEqual(at([900, 1100], [-5, 5]), [['curve', 'warning']], 'a curve past 1000');
  t.deepEqual(at([-10, 10], [980, 999]), [], 'and none just below');
  t.end();
});

test('2596: an order past 10000 is a warning, as a constant and at a slider', t => {
  const at = (value: string, a?: number) => {
    const plot = stubPlot(newLog(), undefined, { libraries: [createExtendedLibrary()] });
    const cells = [
      ...(a === undefined ? [] : [{ id: 'a', value: `a := ${a}`, slider: { min: 0, max: 1e8 } }]),
      { id: 'c', value },
    ];
    plot.set({ cells } as unknown as PlotSpec);
    const all = plot.diagnostics();
    t.deepEqual(
      all.filter(d => d.severity === 'error').map(d => d.message),
      [],
      `${value}: no error`
    );
    return all.filter(d => d.limit === 'function-range').map(d => d.message);
  };
  const message = (name: string, what: string) => [
    `computing this function at these values is not supported yet (\`${name}\` is computed for ${what} up to 10000)`,
  ];
  for (const [name, what] of [
    ['besselj', 'orders'],
    ['besselk', 'orders'],
    ['sphericalbesselj', 'orders'],
    ['legendrep', 'degrees'],
  ]) {
    t.deepEqual(at(`y = ${name}(20000, x)`), message(name, what), `${name}: a constant, a curve`);
    t.deepEqual(at(`${name}(a, x) - y`, 2e7), message(name, what), `${name}: a slider, a field`);
    t.deepEqual(at(`${name}(a, x) - y`, 3), [], `${name}: an order of 3`);
  }
  t.deepEqual(at('hankel1(a, z)', 2e7), message('hankel1', 'orders'), 'of a complex number');
  t.deepEqual(at('y = x + besselj(20000, 1)'), message('besselj', 'orders'), 'a constant call');
  t.end();
});

test('2596: a parametric curve keeps its warning when it is drawn again for the same values', t => {
  const ctx = { registry: composeRegistry([createExtendedLibrary()]) };
  const cells = [{ id: 'c', source: '{ (t, besselj(20000, t)) : 0 <= t <= 6 }' }];
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(compiled.value!, ctx);
  const [x, y] = ev.plan.axes;
  const view = { ranges: { [x]: [-10, 10], [y]: [-10, 10] }, pixels: { [x]: 800, [y]: 800 } };
  for (const run of ['the first run', 'the second, which samples nothing again']) {
    ev.run(ev.all(), view);
    const limits = ev.beyondLimits(view).map(d => d.limit);
    t.deepEqual(limits, ['function-range'], run);
  }
  t.end();
});
