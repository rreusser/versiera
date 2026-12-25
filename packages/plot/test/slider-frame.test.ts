/**
 * Ticket 2180: a slider change of a curve that also reads `time` samples
 * it once per frame. The next animation frame re-samples it for `time`
 * anyway, so `setValue` writes the slot (the evaluator reads the new
 * value at once, D28) and leaves the layer's sampling to that frame.
 *
 * GPU-free, as in value-channel.test.ts. The frame is the render's
 * host-value step (`runHostValues`), the part of a frame that re-runs
 * stages.
 */

import './renderers.js';
import test from 'tape';
import type { Evaluator } from '@versiera/core/evaluator';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { makePlot } from './make-plot.js';

interface Internals {
  dataLayers: Map<string, { resampleCount: number; lastSamples: { ys: Float64Array } | null }>;
  currentResolutions: CellResolution[];
  evaluator: Evaluator;
  runHostValues(ev: Evaluator, time: number): void;
}

function stubPlot(): Plot & Internals {
  const plot = makePlot<Internals>();
  return plot;
}

/** The curve's stage runs on the evaluator so far. */
const runsOf = (plot: Plot & Internals, id: string): number => {
  const st = plot.currentResolutions.find(r => r.cell.id === id)?.stage;
  return st ? (plot.evaluator.runs[st.stage.id] ?? 0) : NaN;
};

test('a slider change of a time-reading curve samples it once per frame (ticket 2180)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 10 } },
      { id: 'wave', value: 'y = a * sin(x - @time)' },
      { id: 'still', value: 'y = a * x' },
    ],
  });
  const ev = plot.evaluator;
  plot.runHostValues(ev, 1);
  const wave = plot.dataLayers.get('wave')!;
  const before = {
    wave: runsOf(plot, 'wave'),
    still: runsOf(plot, 'still'),
    resamples: wave.resampleCount,
  };

  plot.setValue('a', 3);
  t.equal(plot.getValue('a'), 3, 'getValue reflects it at once');
  t.equal(runsOf(plot, 'wave'), before.wave, 'setValue leaves the time-reading curve to the frame');
  t.equal(
    runsOf(plot, 'still'),
    before.still + 1,
    'a curve that does not read time samples at once'
  );

  plot.runHostValues(ev, 2);
  t.equal(runsOf(plot, 'wave'), before.wave + 1, 'the frame samples it once');
  t.equal(wave.resampleCount, before.resamples + 1, 'and its layer resamples once');
  const ys = wave.lastSamples!.ys;
  const xs = (wave.lastSamples as unknown as { xs: Float64Array }).xs;
  const k = xs.findIndex(x => x >= 0.5);
  t.ok(Math.abs(ys[k] - 3 * Math.sin(xs[k] - 2)) < 1e-9, 'at the new value and the frame time');

  plot.runHostValues(ev, 3);
  t.equal(runsOf(plot, 'wave'), before.wave + 2, 'the next frame samples it once again');
  t.equal(runsOf(plot, 'still'), before.still + 1, 'a frame leaves the other curve alone');
  t.end();
});
