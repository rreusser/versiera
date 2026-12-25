/**
 * Ticket 2599: loops too long to compute are a `not-supported` error on
 * their cell, published when it is set, when a slider changes it, and
 * when a zoom runs the stage again; the other cells draw.
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

const SPEC = {
  view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
  cells: [
    { id: 'n', value: 'n := 60000', slider: { min: 1, max: 60000 } },
    { id: 'long', value: 'y = sum(sin(k * x) / k, k in 1..n)' },
    { id: 'short', value: 'y = cos(x)' },
  ],
} as unknown as PlotSpec;

const over = (plot: Plot) =>
  plot
    .diagnostics()
    .filter(d => d.limit === 'stage-steps')
    .map(d => d.cellId);
/** What a frame does once its layers have their view. */
const frame = (plot: Plot) => {
  const p = plot as unknown as { evaluator: object; publishBudget(ev: object): void };
  p.publishBudget(p.evaluator);
};

test('2599: a cell whose loops are too long says so, and a slider clears it', t => {
  const plot = stubPlot(newLog());
  plot.set(SPEC);
  t.deepEqual(over(plot), ['long'], 'on the long cell');
  plot.setValue('n', 10);
  t.deepEqual(over(plot), [], 'n = 10: none');
  plot.setValue('n', 60000);
  t.deepEqual(over(plot), ['long'], 'n = 60000: again');
  t.end();
});

test('2599: a frame publishes what its stages found, once', t => {
  const plot = stubPlot(newLog());
  plot.set(SPEC);
  plot.setValue('n', 10);
  let published = 0;
  plot.on('diagnostics', () => published++);
  const ev = (plot as unknown as { evaluator: { overBudget(): unknown[] } }).evaluator;
  const none = ev.overBudget;
  ev.overBudget = () => [
    {
      severity: 'error',
      phase: 'plan',
      message: 'm',
      code: 'not-supported',
      cellId: 'long',
      limit: 'stage-steps',
    },
  ];
  frame(plot);
  frame(plot);
  t.deepEqual(over(plot), ['long'], 'a zoom that asks for too much');
  t.equal(published, 1, 'published once');
  ev.overBudget = none;
  frame(plot);
  t.deepEqual(over(plot), [], 'and cleared');
  t.equal(published, 2, 'published once more');
  t.end();
});
