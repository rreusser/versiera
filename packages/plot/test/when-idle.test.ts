/** What a plot does while it starts: it plans once, and comes to rest when animated (ticket 2649). */
import './renderers.js';
import test from 'tape';
import { drawFrames, makePlot } from './make-plot.js';
import { stubPlot } from './set-drawing.test.js';

/** An animated plot, for `onFrame` to change as each frame is drawn: the frames until it is idle. */
function animatedPlot(onFrame: (plot: Record<string, unknown>, frame: number) => void) {
  const plot = makePlot<Record<string, unknown>>();
  let frames = 0;
  const stop = drawFrames(plot, true, () => onFrame(plot, ++frames));
  const idle = plot.whenIdle();
  const late = new Promise<'late'>(r => setTimeout(r, 500, 'late'));
  return Promise.race([idle.then(() => frames), late]).finally(stop);
}

test('2649: what an animated plot waits for is drawn before it is idle', async t => {
  const layer = { busy: () => true };
  const frames = await animatedPlot((plot, frame) => {
    plot.dataLayers = new Map([['a', layer]]);
    if (frame >= 4) layer.busy = () => false;
  });
  t.equal(frames, 4, 'idle after the frame it is ready in');
  t.end();
});

test('2739: a hidden drawing that waits for a frame does not keep the plot from rest', async t => {
  // A field hidden from the start has a color range to fit at its first
  // `setView`, which a hidden layer is never given (ticket 1409).
  const layer = { busy: () => true };
  const frames = await animatedPlot(plot => {
    plot.dataLayers = new Map([['a', layer]]);
    plot.hiddenCells = new Set(['a']);
  });
  t.equal(frames, 1, 'idle after the frame, with the hidden layer still busy');
  const shown = await animatedPlot(plot => {
    plot.dataLayers = new Map([['a', layer]]);
    plot.hiddenCells = new Set();
  });
  t.equal(shown, 'late', 'a shown layer that is busy is waited for');
  t.end();
});

test('2649: a replan of the same program keeps its plan, and takes the live values', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }) as unknown as {
    set(definition: unknown): void;
    setValue(name: string, value: number): void;
    value(name: string): unknown;
    replan(): void;
    compiled: unknown;
    evaluator: { value(symbol: string): number | undefined };
  };
  const cells = [{ value: 'a := 1', slider: { min: 0, max: 5 } }, { value: 'y = a * x' }];
  plot.set({ cells });
  const plan = plot.compiled;
  plot.setValue('a', 3);
  plot.replan();
  t.equal(plot.compiled, plan, 'the same plan');
  t.equal(plot.evaluator.value('def:a'), 3, 'with the slider where it is');
  plot.set({ cells: [cells[0], { value: 'y = a * x + 1' }] });
  t.notEqual(plot.compiled, plan, 'another program is planned');
  t.end();
});
