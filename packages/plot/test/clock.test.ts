/**
 * Ticket 2241 (D28 §10): the plot's clock, which `@time` reads, pauses,
 * resumes, seeks and changes speed without a jump.
 *
 * GPU-free: the frame is the render's host-value step, as in
 * slider-frame.test.ts.
 */

import './renderers.js';
import test from 'tape';
import type { Evaluator } from '@versiera/core/evaluator';
import { Clock, MAX_CLOCK_STEP } from '../src/declarative/clock.js';
import { newLog, stubPlot } from './gpu-stub.js';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('2241: the clock moves by the time between frames, from 0', t => {
  const c = new Clock();
  t.equal(c.tick(5000), 0, 'the first frame is at 0');
  t.ok(near(c.tick(5016), 0.016), 'the next, the time since it');
  t.ok(near(c.tick(65016), 0.016 + MAX_CLOCK_STEP), 'a minute hidden is one capped step');
  t.ok(near(c.tick(65000), 0.016 + MAX_CLOCK_STEP), 'never back, if the host clock goes back');
  c.rest();
  t.ok(near(c.tick(65050), 0.016 + MAX_CLOCK_STEP), 'nothing read it meanwhile: no step');
  t.end();
});

test('2241: a pause holds the time, and play goes on from it', t => {
  const c = new Clock();
  c.tick(0);
  c.tick(50);
  c.paused = true;
  t.notOk(c.running, 'paused');
  t.ok(near(c.tick(80), 0.05), 'a frame drawn while paused shows the held time');
  c.paused = false;
  t.ok(near(c.tick(90), 0.05), 'the first frame after play does too');
  t.ok(near(c.tick(100), 0.06), 'and then it counts on');
  t.end();
});

test('2241: a new rate counts from now on; the time goes below 0 (2775)', t => {
  const c = new Clock();
  c.tick(0);
  c.tick(100);
  c.rate = 2;
  t.ok(near(c.time, 0.1), 'no jump');
  t.ok(near(c.tick(150), 0.2), 'twice as fast');
  c.rate = 0;
  t.notOk(c.running, 'a rate of 0 holds it');
  c.rate = -10;
  c.tick(200);
  t.ok(near(c.tick(250), -0.8), 'backward, it goes below 0: 0.2 - 2 × 0.05 × 10');
  c.time = -3;
  t.equal(c.time, -3, 'and so does a seek');
  for (const bad of [NaN, Infinity, '1' as unknown as number]) {
    t.throws(() => (c.time = bad), TypeError, `currentTime = ${String(bad)}`);
    t.throws(() => (c.rate = bad), TypeError, `playbackRate = ${String(bad)}`);
  }
  t.end();
});

test('2241: a paused plot rests, keeps its frame, and seeks', t => {
  const plot = stubPlot(newLog());
  let asked = 0;
  Object.assign(plot, { scheduleRender: () => void asked++ });
  const inner = plot as unknown as {
    evaluator: Evaluator;
    animating(): boolean;
    runHostValues(ev: Evaluator, time: number): void;
  };
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 10 } },
      { id: 'wave', value: 'y = a * sin(x - @time)' },
    ],
  });
  const stage = plot.currentResolutions.find(r => r.cell.id === 'wave')!.stage!.stage.id;
  const runs = () => inner.evaluator.runs[stage] ?? 0;
  const frame = () => inner.runHostValues(inner.evaluator, plot.currentTime);

  t.ok(inner.animating(), 'a plot that reads @time animates');
  plot.pause();
  t.ok(plot.paused, 'paused');
  t.notOk(inner.animating(), 'and draws no frames of its own');
  frame();
  const held = runs();
  frame();
  t.equal(runs(), held, 'a pan while paused samples nothing for the clock');

  asked = 0;
  plot.currentTime = 2;
  t.equal(asked, 1, 'a seek asks for a frame');
  t.equal(plot.systemValues()['@time'], 2, 'and is what @time reads');
  frame();
  t.equal(runs(), held + 1, 'which samples the curve once');

  plot.setValue('a', 3);
  frame();
  t.equal(runs(), held + 2, 'a slider moved while paused samples it in the next frame');

  plot.set({ cells: [{ id: 'wave', value: 'y = cos(x - @time)' }] });
  t.ok(plot.paused, 'set keeps the pause');
  t.equal(plot.currentTime, 2, 'and the time');
  t.notOk(JSON.stringify(plot.snapshot()).includes('paused'), 'a snapshot does not record it');

  asked = 0;
  plot.play();
  t.ok(inner.animating() && asked === 1, 'play starts the frames again');
  plot.playbackRate = 0;
  t.notOk(inner.animating(), 'a rate of 0 rests too');
  t.end();
});

test('2241: pausing a plot that reads no clock changes nothing', t => {
  const plot = stubPlot(newLog());
  plot.set({ cells: [{ value: 'y = sin(x)' }] });
  plot.pause();
  t.equal(plot.currentTime, 0, 'its clock has not run');
  plot.play();
  t.notOk(plot.paused, 'and play takes it');
  t.end();
});

test('2763: `time` listeners hear a frame, a pause, a play and a plot that starts to animate', t => {
  const plot = stubPlot(newLog());
  Object.assign(plot, { scheduleRender: () => {}, timeListeners: new Set(), toldTime: '' });
  const inner = plot as unknown as { publishTime(): void };
  const heard: [number, boolean, boolean][] = [];
  const off = plot.on('time', time => heard.push([time, plot.paused, plot.animated]));
  plot.set({ cells: [{ value: 'y = sin(x)' }] });
  inner.publishTime();
  inner.publishTime();
  t.deepEqual(heard.splice(0), [[0, false, false]], 'an unchanged clock is told once');
  plot.set({ cells: [{ value: 'y = sin(x - @time)' }] });
  inner.publishTime();
  t.deepEqual(heard.splice(0), [[0, false, true]], 'a cell that reads @time');
  plot.pause();
  plot.pause();
  t.deepEqual(heard.splice(0), [[0, true, true]], 'a pause, with no frame drawn');
  plot.currentTime = 2;
  t.equal(heard.length, 0, 'a seek waits for its frame');
  inner.publishTime();
  t.deepEqual(heard.splice(0), [[2, true, true]], 'and is told with it');
  plot.play();
  t.deepEqual(heard.splice(0), [[2, false, true]], 'play');
  off();
  plot.pause();
  t.equal(heard.length, 0, 'nothing after unsubscribing');
  t.end();
});

test('view.time-loop: a running clock repeats its stretch; a seek does not wrap', t => {
  const c = new Clock();
  c.loop = [1, 3];
  c.time = 2.95;
  c.tick(0);
  t.ok(near(c.tick(100), 1.05), 'past the end, it goes on from the start');
  c.time = 7;
  t.equal(c.time, 7, 'a seek past the stretch stays where it was put');
  c.tick(200);
  t.ok(c.tick(250) < 3 && c.time >= 1, 'and the next frame that moves the time brings it in');
  c.loop = null;
  c.time = 2.95;
  c.tick(300);
  t.ok(near(c.tick(400), 3.05), 'without a loop it runs on');
  t.end();
});

test("view.time-range and time-loop are the definition's: set, getView, snapshot", t => {
  const plot = stubPlot(newLog());
  const inner = plot as unknown as { clock: Clock };
  const cells = [{ id: 'wave', value: 'y = sin(x - @time)' }];
  plot.set({ view: { 'x-range': [-1, 1], 'time-range': [0, 4], 'time-loop': true }, cells });
  t.deepEqual(inner.clock.loop, [0, 4], 'the clock loops the range');
  t.deepEqual(plot.getView()['time-range'], [0, 4], 'getView has the range');
  t.equal(plot.snapshot().view?.['time-loop'], true, 'and a snapshot the loop');
  const window = plot.getView()['x-range'];

  plot.set({ view: { 'x-range': [-1, 1], 'time-range': [0, 4] }, cells });
  t.equal(inner.clock.loop, null, 'without time-loop the clock runs on');
  t.notOk('time-loop' in plot.getView(), 'and the view has no such key');
  t.deepEqual(plot.getView()['x-range'], window, 'the window did not move');

  plot.set({ view: { 'time-loop': true }, cells });
  t.deepEqual(inner.clock.loop, [0, 10], 'a loop with no range is [0, 10]');

  plot.set({ view: { 'time-range': [3, 1] }, cells });
  t.ok(
    plot.diagnostics().some(d => d.phase === 'schema' && d.path?.join('.') === 'view.time-range'),
    'a range that is not min < max is a schema problem'
  );
  t.end();
});

test('2775: a time-range may start below 0, and the clock starts at its start', t => {
  const plot = stubPlot(newLog());
  const cells = [{ id: 'wave', value: 'y = sin(x - @time)' }];
  plot.set({ view: { 'time-range': [-2, 3], 'time-loop': true }, cells });
  t.notOk(
    plot.diagnostics().some(d => d.phase === 'schema'),
    'a negative start is no problem'
  );
  t.equal(plot.currentTime, -2, 'the clock starts at -2');
  plot.currentTime = 1;
  plot.set({ view: { 'time-range': [-2, 5], 'time-loop': true }, cells });
  t.equal(plot.currentTime, 1, 'a new end leaves the time where it is');
  plot.set({ view: { 'time-range': [0.5, 5] }, cells });
  t.equal(plot.currentTime, 0.5, 'a new start moves it there');
  plot.set({ view: {}, cells });
  t.equal(plot.currentTime, 0, 'and no range starts it at 0');
  for (const bad of [
    [-Infinity, 1],
    [NaN, 1],
  ]) {
    plot.set({ view: { 'time-range': bad as [number, number] }, cells });
    t.ok(
      plot.diagnostics().some(d => d.phase === 'schema'),
      `${JSON.stringify(bad)} is a schema problem`
    );
  }
  t.end();
});
