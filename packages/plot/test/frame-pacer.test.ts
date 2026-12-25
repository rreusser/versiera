/**
 * When a frame is drawn (`FramePacer`), with no plot and no GPU: `gpuDone`
 * is a promise the test settles, and animation frames are queued and run by
 * the test.
 *
 * Ticket 1270, widened to every frame: one frame is in flight. After a frame
 * is submitted, one asked for (the animation loop, a slider, a pan) is held
 * at its animation frame until the GPU has finished it, so a frame slower
 * than a display refresh lowers the frame rate instead of queueing
 * frames behind it.
 *
 * Ticket 2723: that holds only once the main thread has been free since
 * the frame was submitted, so that it could have been told. Until then
 * one more frame is drawn, and never a third.
 */

import test, { type Test } from 'tape';
import { FramePacer, type FrameSource } from '../src/declarative/frame-pacer.js';

interface Harness {
  pacer: FramePacer;
  /** Calls of `gpuDone` so far. */
  waits: number;
  /** Finish the GPU work: settle every pending `gpuDone`. */
  finish(fail?: boolean): Promise<void>;
  /** Animation frames requested so far, frames drawn, and those that changed the scene. */
  frames: number;
  drawn: number;
  scenes: number;
  /** Run the animation frames requested. */
  fire(): void;
  /** Let the main thread be free until the GPU has had time to draw a frame. */
  free(): Promise<void>;
}

function setup(t: Test, onDraw: (pacer: FramePacer) => void = () => {}): Harness {
  const g = globalThis as Record<string, unknown>;
  const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
  let pending: { resolve: () => void; reject: (e: unknown) => void }[] = [];
  let queued: { id: number; f: () => void }[] = [];
  const h = { waits: 0, frames: 0, drawn: 0, scenes: 0 } as Harness;
  g.requestAnimationFrame = (f: () => void) => {
    queued.push({ id: ++h.frames, f });
    return h.frames;
  };
  g.cancelAnimationFrame = (id: number) => {
    queued = queued.filter(q => q.id !== id);
  };
  t.teardown(() => {
    g.requestAnimationFrame = saved.raf;
    g.cancelAnimationFrame = saved.caf;
  });
  const source: FrameSource = {
    draw: () => {
      h.drawn++;
      onDraw(h.pacer);
    },
    sceneDrawn: () => h.scenes++,
    finished: () => {},
    gpuDone: () => {
      h.waits++;
      return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
    },
  };
  h.pacer = new FramePacer(source);
  h.fire = () => {
    const now = queued;
    queued = [];
    for (const { f } of now) f();
  };
  // Longer than `HEAR_MS`, then more tasks than the one `heard` waits: on a
  // loaded machine both timers can be due at once, and the first runs first.
  h.free = async () => {
    for (const ms of [20, 5, 5]) await new Promise(resolve => setTimeout(resolve, ms));
  };
  h.finish = async (fail = false) => {
    const now = pending;
    pending = [];
    for (const p of now) {
      if (fail) p.reject(new Error('device lost'));
      else p.resolve();
    }
    await h.free();
  };
  return h;
}

test('frame gate: the next frame waits for the GPU (ticket 1270)', async t => {
  const h = setup(t);
  h.pacer.submitted();
  await h.free();
  h.pacer.request();
  h.fire();
  t.equal(h.waits, 1, 'asks when the submitted work is done');
  t.equal(h.drawn, 0, 'draws no frame while the GPU is busy');
  await h.finish();
  h.fire();
  t.equal(h.drawn, 1, 'draws the next frame once the GPU is done');
});

test('frame gate: a main thread that was never free holds no frame back (ticket 2723)', async t => {
  const h = setup(t);
  h.pacer.submitted();
  // The next frame's input and animation frame follow with no gap.
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 1, 'a frame nothing is known of does not hold the next');
  h.pacer.submitted();
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 1, 'with two in flight the third waits');
  await h.finish();
  h.fire();
  t.equal(h.drawn, 2, 'and is drawn once the GPU is done');
});

test('frame gate: the frame the animation loop asks for at once waits too', async t => {
  const h = setup(t);
  h.pacer.submitted();
  // `render` asks for the next frame in the task that submitted this one.
  h.pacer.request();
  await h.free();
  h.fire();
  t.equal(h.drawn, 0, 'at its animation frame the thread has been free, and the GPU is not done');
  await h.finish();
  h.fire();
  t.equal(h.drawn, 1, 'it follows the GPU');
});

test('frame gate: one frame follows however many were asked for', async t => {
  const h = setup(t);
  h.pacer.submitted();
  await h.free();
  // The animation loop and a slider's input both ask meanwhile.
  h.pacer.request();
  h.pacer.request();
  h.fire();
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 0, 'a second frame is not queued behind the first');
  await h.finish();
  h.fire();
  t.equal(h.drawn, 1, 'one frame follows');
});

test('frame gate: an idle GPU holds nothing back', async t => {
  const h = setup(t);
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 1, 'with no frame in flight, the frame is drawn at once');

  const k = setup(t);
  k.pacer.submitted();
  await k.finish();
  t.equal(k.frames, 0, 'a finished frame nobody followed schedules nothing');
  k.pacer.request();
  k.fire();
  t.equal(k.drawn, 1, 'and the next frame is drawn at once');
});

test('frame gate: none after the end, and a wait that is rejected does not stop the loop (ticket 1270)', async t => {
  const h = setup(t);
  h.pacer.submitted();
  await h.free();
  h.pacer.request();
  h.fire();
  h.pacer.end();
  await h.finish();
  h.fire();
  t.equal(h.drawn, 0, 'nothing is drawn after the end');

  const k = setup(t);
  k.pacer.submitted();
  await k.free();
  k.pacer.request();
  k.fire();
  await k.finish(true);
  k.fire();
  t.equal(k.drawn, 1, 'a rejected wait still draws the frame');
});

test('frames: a device lost and another made (ticket 2607)', async t => {
  const h = setup(t);
  h.pacer.submitted();
  await h.free();
  h.pacer.request();
  const waits = h.pacer.nextFrame().then(() => 'let go');
  h.pacer.stop();
  t.equal(await waits, 'let go', 'who waits for a frame waits no longer');
  h.fire();
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 0, 'nothing is drawn with no device');
  h.pacer.resume();
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 1, 'the frame lost with the old device does not hold one on the new');
  h.pacer.submitted();
  await h.free();
  h.pacer.request();
  h.fire();
  t.equal(h.drawn, 1, 'and the new one paces as before');
});

test('frames: which scene is drawn', async t => {
  const h = setup(t);
  h.pacer.request();
  h.fire();
  const { scene } = h.pacer;
  h.pacer.request(false, false);
  h.fire();
  t.equal(h.drawn, 2);
  t.ok(h.pacer.shows(scene), 'a frame for a readout shows the same scene');
  h.pacer.request();
  t.notOk(h.pacer.shows(scene), 'a change asked for is not in it');
  h.fire();
  t.notOk(h.pacer.shows(scene), 'nor drawn in it');
  t.equal(h.scenes, 2);
});

test('frames: kept warm, a frame is drawn at each animation frame until it cools down (ticket 2713)', async t => {
  const h = setup(t);
  h.pacer.keepWarm(60_000);
  h.fire();
  h.fire();
  t.equal(h.drawn, 2, 'though nothing asked for them');
  t.equal(h.scenes, 0);
  h.pacer.coolDown();
  h.fire();
  t.equal(h.drawn, 2);
});

/** Frames until `whenIdle` resolves, each run as soon as it is asked for. */
async function framesToIdle(
  t: Test,
  plot: { animating: boolean; settled?: () => boolean },
  onDraw?: (pacer: FramePacer) => void
): Promise<number | 'late'> {
  const h = setup(t, onDraw);
  h.pacer.request();
  h.fire();
  const before = h.drawn;
  const timer = setInterval(() => {
    if (plot.animating) h.pacer.request(true);
    h.fire();
    void h.finish();
  }, 1);
  const idle = h.pacer
    .whenIdle({ animating: () => plot.animating, settled: plot.settled ?? (() => true) })
    .then(() => h.drawn - before);
  const late = new Promise<'late'>(r => setTimeout(r, 400, 'late'));
  return Promise.race([idle, late]).finally(() => {
    clearInterval(timer);
    h.pacer.end();
  });
}

test('whenIdle: at rest, and not before the rest is settled', async t => {
  t.equal(await framesToIdle(t, { animating: false }), 0, 'nothing asked for: idle as it is');
  t.equal(await framesToIdle(t, { animating: false, settled: () => false }), 'late');
});

test('whenIdle: an animated plot that asks for a frame at every frame still comes to rest (ticket 2649)', async t => {
  const frames = await framesToIdle(t, { animating: true }, pacer => pacer.request());
  t.ok(
    frames !== 'late' && frames >= 2,
    `${frames}: one drawn, and one more for what it asked for`
  );
});
