/**
 * The plot's clock (ticket 2241, D28 §10): the host value `@time`, shaped
 * like a media element's current time. It moves only when a frame of an
 * animated plot is drawn (`tick`), by the time since the frame before
 * times the rate, so a pause, a new rate and a hidden tab never jump.
 */

/**
 * The longest step one frame takes, in seconds. A tab that was hidden, or
 * a machine that slept, goes on from where it was.
 */
export const MAX_CLOCK_STEP = 0.1;

export class Clock {
  paused = false;
  private seconds = 0;
  private speed = 1;
  /** When the frame before was drawn (ms); null: the next one takes no step. */
  private last: number | null = null;
  /**
   * The stretch `[min, max]` a running clock repeats (`view.time-loop`),
   * or null: it runs on. A seek past it stays where it was put until the
   * next frame that moves the time.
   */
  loop: readonly [number, number] | null = null;

  get time(): number {
    return this.seconds;
  }

  /** Seek. The next frame shows exactly this time. */
  set time(t: number) {
    this.seconds = finite('currentTime', t);
    this.last = null;
  }

  get rate(): number {
    return this.speed;
  }

  set rate(r: number) {
    this.speed = finite('playbackRate', r);
  }

  /** Whether the time moves from one frame to the next. */
  get running(): boolean {
    return !this.paused && this.speed !== 0;
  }

  /** A frame is drawn at `now` (ms): the time it shows. */
  tick(now: number): number {
    if (this.running && this.last !== null) {
      const dt = Math.min(Math.max(0, (now - this.last) / 1000), MAX_CLOCK_STEP);
      // Any real number (ticket 2775): run backward, it goes below 0.
      this.seconds += dt * this.speed;
      if (this.loop && dt > 0) {
        const [lo, hi] = this.loop;
        if (this.seconds >= hi) this.seconds = lo + ((this.seconds - lo) % (hi - lo));
        // Run backward, it comes round from the end.
        else if (this.seconds < lo && this.speed < 0) this.seconds = hi;
      }
    }
    this.last = this.running ? now : null;
    return this.seconds;
  }

  /** No animated frame was drawn: the next one takes no step. */
  rest(): void {
    this.last = null;
  }
}

function finite(name: string, value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} takes a finite number, not ${String(value)}`);
  }
  return value;
}
