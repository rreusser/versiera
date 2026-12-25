/**
 * Ticket 2261: a checkbox cell is a live boolean. `on := false` with
 * `checkbox: true` is read by `if(on, …)`, `visible` and `omit`;
 * `setValue` takes a boolean and builds nothing; `getValue`, the `value`
 * event and `snapshot()` carry a boolean.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

const SPEC = {
  cells: [
    { id: 'on', value: 'on  :=  false', checkbox: true },
    { id: 'k', value: 'k := 2', slider: { min: 0, max: 4 } },
    { id: 'curve', value: 'y = if(on, k * x, -x)' },
    { id: 'field', value: 'if(on, abs(z), re(z))' },
    { id: 'dot', value: '(1, 2)', display: { visible: 'on' } },
  ],
} as unknown as PlotSpec;

const problems = (plot: ReturnType<typeof stubPlot>) =>
  plot
    .diagnostics()
    .filter(d => d.severity !== 'info')
    .map(d => `${d.severity} ${d.cellId} ${d.path?.join('/')}: ${d.message}`);

test('2261: a checkbox is a live boolean; a toggle builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(SPEC);
  t.deepEqual(problems(plot), [], 'no problems');
  t.equal(plot.getValue('on'), false, 'getValue is the boolean');
  t.equal(plot.getValue('k'), 2, 'a slider is still a number');
  t.equal(plot.describe('on')?.reason, 'defines a checkbox; it draws nothing', 'describe says so');
  const events: unknown[] = [];
  plot.on('value', e => events.push([e.name, e.value]));
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.setValue('on', true);
  t.deepEqual(events, [['on', true]], 'the value event carries the boolean');
  t.equal(plot.getValue('on'), true, 'it is set');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline is built'
  );
  t.deepEqual(problems(plot), [], 'still no problems');
  const snap = plot.snapshot();
  t.deepEqual(
    snap.cells?.[0],
    { id: 'on', value: 'on  :=  true', checkbox: true },
    'snapshot writes the literal in place and keeps the key'
  );
  plot.set(snap);
  t.equal(plot.getValue('on'), true, 'and it round-trips');
  // D60 E5 (ticket 2376): the wrong shape changes nothing and is a diagnostic.
  plot.setValue('on', 1 as unknown as boolean);
  t.equal(plot.getValue('on'), true, 'a number changes nothing');
  t.deepEqual(
    problems(plot),
    ['error on cells/0: Plot.setValue: on takes `true` or `false`, not 1; the value is unchanged'],
    'and is an error at the cell'
  );
  plot.setValue('k', true as unknown as number);
  t.equal(plot.getValue('k'), 2, 'a slider given a boolean is unchanged');
  t.deepEqual(
    problems(plot),
    ['error k cells/1: Plot.setValue: k takes a finite number, not true; the value is unchanged'],
    'and says so'
  );
  plot.setValue('k', 3);
  t.deepEqual(problems(plot), [], 'the next setValue clears it');
  t.end();
});

test('2261: checkbox on anything but `name := true|false`, or beside slider, is reported', t => {
  const plot = stubPlot(newLog());
  plot.set({
    cells: [
      { id: 'n', value: 'n := 3', checkbox: true },
      { id: 'e', value: 'y = x', checkbox: true },
      { id: 'b', value: 'b := true', checkbox: true, slider: {} },
      { id: 'c', value: 'c := true' },
      { id: 'off', value: 'off := true', checkbox: false },
    ],
  } as unknown as PlotSpec);
  const at = plot
    .diagnostics()
    .filter(d => d.severity === 'error')
    .map(d => `${d.path?.join('/')}: ${d.message}`);
  t.ok(
    at.some(m => /^cells\/0: `n` is a checkbox, so its value is `true` or `false`/.test(m)),
    at[0]
  );
  t.ok(
    at.some(m => /^cells\/1: a checkbox sets a name to true or false/.test(m)),
    at[1]
  );
  t.ok(
    at.some(m => /^cells\/2\/checkbox: a cell is a slider or a checkbox, not both/.test(m)),
    at[2]
  );
  t.equal(plot.getValue('c'), undefined, 'a boolean constant without the key is not live');
  t.equal(plot.getValue('off'), undefined, 'checkbox: false is not a checkbox');
  t.throws(() => plot.setValue('n', true), /declares a checkbox .* ordinary definition/);
  t.end();
});
