/**
 * When a plot draws a frame: once for any number of requests, at the next
 * animation frame, and not while the GPU is still working on the last one.
 * It knows nothing of what is drawn; a `FrameSource` draws.
 */

/** What draws the frames. */
export interface FrameSource {
  /** Draw a frame now, and call `FramePacer.submitted` when its commands are on the queue. */
  draw(): void;
  /** A frame that was asked for has been drawn, and what a pick finds may have changed. */
  sceneDrawn(): void;
  /** The GPU has finished a frame. */
  finished(): void;
  /** Settles when the GPU has done all it was given. */
  gpuDone(): Promise<unknown>;
}

/** What `whenIdle` waits for, besides frames. */
export interface IdleConditions {
  /** Whether frame follows frame: idle is then a frame drawn, not none asked for. */
  animating(): boolean;
  /** Whether nothing else is in flight. */
  settled(): boolean;
}

/**
 * How long after a frame is submitted the main thread may first count as
 * free to be told that the GPU has finished it (`FramePacer.submitted`,
 * ticket 2723), in ms. Sooner, and a thread that is free for a moment
 * right after the frame, before the GPU can have drawn it, would count:
 * measured, that held every second frame of a busy drag. It is under a
 * 120 Hz refresh, so with an idle thread the wait is over before the
 * next animation frame, and a frame the GPU has not finished by then
 * holds the next one as before.
 */
const HEAR_MS = 4;

export class FramePacer {
  /** `stopped`: there is no device for now. `ended`: nothing is drawn again. */
  private state: 'running' | 'stopped' | 'ended' = 'running';
  /** The animation frame the next frame is drawn in. */
  private handle: number | null = null;
  /** Whether a frame was asked for, other than by the animation loop, and is not drawn yet. */
  private asked = false;
  /** Whether one was asked for that may change what a pick finds. */
  private sceneAsked = false;
  /** Frames drawn so far, and those that could change what a pick finds. */
  private drawn = 0;
  private scenes = 0;
  /** Frames submitted so far, and the last of them the GPU is known to have finished. */
  private sent = 0;
  private done = 0;
  /**
   * The last frame submitted that the main thread has been free after,
   * `HEAR_MS` or more later: it could have been told that the frame is
   * finished (`submitted`).
   */
  private heard = 0;
  /** Whether a frame was held back for the GPU (`held`), and is still owed. */
  private deferred = false;
  /** Changes with the device: news of a frame on an earlier one is stale. */
  private device = 0;
  private waiters: (() => void)[] = [];
  /** When `keepWarm` stops, and its next animation frame. */
  private warmUntil = 0;
  private warmHandle: number | null = null;

  constructor(private readonly source: FrameSource) {}

  /**
   * Draw a frame soon. `fromLoop`: the animation loop asks. `scene`
   * false: what the pick pass draws has not changed (a readout has), or
   * was asked for already, so a pick image stays good (ticket 2315).
   */
  request(fromLoop = false, scene = true): void {
    if (scene) this.sceneAsked = true;
    // Asked for by something other than the animation loop (`whenIdle`).
    if (!fromLoop) this.asked = true;
    // A layer that finishes loading after the end asks for a frame; the
    // context is unconfigured by then, so it gets none.
    if (this.state !== 'running' || this.handle !== null) return;
    this.handle = requestAnimationFrame(() => {
      this.handle = null;
      // While the GPU works on the last frame, this one waits for it
      // (`submitted`) instead of queueing behind it. Asked here, not
      // when the frame was asked for: the animation loop asks in the task
      // that submitted the last frame, when nothing is known yet.
      if (this.held()) {
        this.deferred = true;
        return;
      }
      this.asked = false;
      const scene = this.sceneAsked;
      this.sceneAsked = false;
      if (scene) this.scenes++;
      this.drawNow();
      if (scene) this.source.sceneDrawn();
    });
  }

  /** Draw a frame in this task. */
  drawNow(): void {
    this.drawn++;
    this.source.draw();
  }

  /** The frame whose scene is drawn now, to know a pick image by. */
  get scene(): number {
    return this.scenes;
  }

  /** Whether what frame `scene` drew is what is drawn now, with no change asked for. */
  shows(scene: number): boolean {
    return scene === this.scenes && !this.sceneAsked;
  }

  /** Resolves with the next frame drawn, if one is asked for and not drawn yet; else at once. */
  async nextFrame(): Promise<void> {
    if (this.state !== 'running' || (!this.asked && this.handle === null)) return;
    await new Promise<void>(resolve => this.waiters.push(resolve));
  }

  /**
   * Draw the frame again and again for `ms` more, though nothing changes
   * (ticket 2713). A GPU left idle for a tenth of a second slows down, and
   * the next frame takes it about twice as long: a drag that starts, or
   * goes on after a rest, would drop its first frames. Only the plot's own
   * frame keeps it awake; an empty one does not.
   *
   * These frames are not `request`'s: nothing asked for them, so
   * `whenIdle` and a pick do not wait for them.
   */
  keepWarm(ms: number): void {
    this.warmUntil = Math.max(this.warmUntil, performance.now() + ms);
    if (this.warmHandle !== null) return;
    const next = () => {
      this.warmHandle = null;
      if (this.state !== 'running' || performance.now() >= this.warmUntil) return;
      this.warmHandle = requestAnimationFrame(next);
      if (this.handle === null && this.sent === this.done) this.drawNow();
    };
    this.warmHandle = requestAnimationFrame(next);
  }

  /** No need to `keepWarm` any longer. */
  coolDown(): void {
    this.warmUntil = 0;
  }

  /**
   * A frame's commands are on the queue. Hold the next frame until the GPU
   * has finished this one (ticket 1270 did so for animated plots; now every
   * frame). A frame that takes the GPU longer than a display refresh (a heavy
   * field) then lowers the frame rate instead of queueing frames behind it:
   * queued, each frame shows input from several frames ago. A frame the GPU
   * finishes within a refresh interval is not delayed: its wait is over before
   * the next animation frame.
   *
   * That the GPU has finished is told by a task on the main thread, which
   * waits while the thread is busy. A drag whose frames take the thread
   * longer than a refresh leaves no gap between them, and the plot was
   * told two or three frames late of a frame the GPU drew in 3 ms: the
   * canvas drew every second or third frame (ticket 2723). So each frame
   * also posts a task of its own, due `HEAR_MS` later, when the GPU may
   * have finished. Until it runs, the thread has not been free to be told
   * and nothing is known of the frame: see `held`. The task then yields
   * once more, so that news that waited with it is taken first.
   */
  submitted(): void {
    const serial = ++this.sent;
    const { device } = this;
    const heard = () => {
      if (serial > this.heard) this.heard = serial;
    };
    setTimeout(() => setTimeout(heard, 0), HEAR_MS);
    const done = () => {
      if (this.device !== device || this.state !== 'running') return;
      // Frames finish in the order they were submitted.
      if (serial > this.done) this.done = serial;
      this.source.finished();
      if (!this.deferred || this.held()) return;
      this.deferred = false;
      this.request(true, false);
    };
    this.source.gpuDone().then(done, done);
    this.release();
  }

  /**
   * Whether a frame drawn now would queue behind one the GPU still works
   * on (`submitted`). With one frame in flight it would when the
   * main thread has been free since the GPU had time to draw that frame
   * (`heard`) and still was not told it is finished. When the thread has
   * been busy ever since, the frame is most likely finished, and one more
   * is drawn. With two in flight the next always waits, so a GPU that is in
   * fact slow has at most one frame queued.
   */
  private held(): boolean {
    const flying = this.sent - this.done;
    return flying > 1 || (flying === 1 && this.heard >= this.sent);
  }

  /**
   * Resolves once nothing is in flight: no frame asked for, all that
   * `plot` waits for settled, and the GPU done; for a plot that is animating,
   * once the rest holds and a frame has been drawn since the call. At once
   * when no frame can come again.
   */
  async whenIdle(plot: IdleConditions): Promise<void> {
    const start = this.drawn;
    // The frames drawn when nothing was left but a frame asked for.
    let asked: number | undefined;
    const rest = (): boolean => {
      if (this.state !== 'running' || this.drawn === 0) return false;
      const waits = plot.animating() ? this.drawn === start : this.handle !== null;
      return !waits && plot.settled();
    };
    const quiet = (): boolean => {
      const settled = rest();
      if (!settled || !this.asked) {
        asked = undefined;
        return settled;
      }
      // A frame was asked for (a layer loaded, a value moved) and is not
      // drawn yet: an animated plot's frames in between predate it. The next
      // one draws it; a formula that shows the time asks again at every
      // frame, so the asking need not end (ticket 2649).
      asked ??= this.drawn;
      return plot.animating() && this.drawn > asked;
    };
    while (this.state !== 'ended') {
      if (!quiet()) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        continue;
      }
      await this.source.gpuDone().catch(() => {});
      // A macrotask: promise callbacks queued meanwhile (a module's
      // compile status) run first, and may schedule another frame.
      await new Promise(resolve => setTimeout(resolve, 0));
      if (quiet()) return;
    }
  }

  /** The device is gone: draw nothing until `resume`. Who waits for a frame waits no longer. */
  stop(): void {
    if (this.state === 'running') this.state = 'stopped';
    if (this.handle !== null) cancelAnimationFrame(this.handle);
    this.handle = null;
    this.device++;
    this.done = this.sent;
    this.deferred = false;
    this.release();
  }

  /** There is another device. */
  resume(): void {
    if (this.state === 'stopped') this.state = 'running';
  }

  /** Nothing is drawn again: the plot is destroyed, or no other device can be had. */
  end(): void {
    this.stop();
    this.state = 'ended';
    if (this.warmHandle !== null) cancelAnimationFrame(this.warmHandle);
    this.warmHandle = null;
  }

  /** Let go those who wait for a frame. */
  private release(): void {
    for (const resolve of this.waiters.splice(0)) resolve();
  }
}
