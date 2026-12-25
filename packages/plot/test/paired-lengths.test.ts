/**
 * Ticket 1382 (D53 §7): lists paired by position whose lengths follow a
 * slider. While they differ nothing is drawn and the cell reports an
 * error naming both lengths; it clears when they agree, and moving the
 * slider builds no new plan.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

// A list whose length follows a slider, paired with a list of three (the
// plan-time error of two known lengths is `analysis/lifting.test.ts`'s).
const SPEC = {
  view: { 'x-range': [0, 4], 'y-range': [0, 4] },
  cells: [
    { id: 'n', value: 'n := 3', slider: { min: 1, max: 5, step: 1 } },
    { id: 'L', value: 'L := [ k : k in 1..n ]' },
    { id: 'blue', value: '(L, [1, 2, 3])' },
  ],
} as unknown as PlotSpec;

test('1382: a runtime error while paired lists differ, cleared when they agree', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(SPEC);
  const errors = () => plot.diagnostics().filter(d => d.severity === 'error');
  t.deepEqual(errors(), [], 'n = 3: no error');
  const plan = (plot as unknown as { compiled: unknown }).compiled;
  t.ok(plan, 'a plan');
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  let events = 0;
  plot.on('diagnostics', () => events++);
  plot.setValue('n', 2);
  const at2 = errors();
  t.equal(at2.length, 1, 'n = 2: one error');
  t.equal(at2[0]?.cellId, 'blue', 'on the paired cell');
  t.equal(at2[0]?.phase, 'type');
  t.match(at2[0]?.message ?? '', /at n = 2 \(`L` has 2, `\[1, 2, 3\]` has 3\)/, 'both lengths');
  t.deepEqual(at2[0]?.range, [0, 14], 'the cell value');
  t.equal(events, 1, 'the diagnostics event fired');
  plot.setValue('n', 3);
  t.deepEqual(errors(), [], 'n = 3: it clears');
  t.equal((plot as unknown as { compiled: unknown }).compiled, plan, 'no new plan');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module or pipeline'
  );
  t.end();
});
