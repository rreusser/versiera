/**
 * Settle — tell when a stream of view changes has gone quiet (ticket
 * 0433).
 *
 * An auto color range fitted to the visible data changes on every
 * frame of a pan or zoom, so the colors, the contour step and the
 * legend flicker. The layers that fit one hold the range while the view
 * moves. A layer sees the view once per rendered frame (`setView`): it
 * `poke`s on each frame whose view moved, and `take`s on each frame
 * whose view did not.
 *
 * `SETTLE_MS` after the last poke the refit becomes due and `wake` asks
 * for a frame. That frame `take`s it and refits, but only because its
 * view equals the one before: if the view moved again, the frame pokes
 * instead. So a slow frame rate, with frames further apart than
 * `SETTLE_MS`, never refits in the middle of a gesture.
 *
 * A change to the data itself (a slider) `cancel`s, and refits with the
 * next frame drawn (ticket 2726).
 */

/** Quiet time after the last view change before a held range is refitted. */
export const SETTLE_MS = 200;

export class Settle {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = false;

  /** `wake` asks for a frame, in which the layer calls `take`. */
  constructor(
    private readonly wake: () => void,
    private readonly ms: number = SETTLE_MS
  ) {}

  /** Whether a refit is waiting: for the view to settle, or for a frame. */
  get pending(): boolean {
    return this.timer !== null || this.due;
  }

  /** The view moved: (re)start the wait. */
  poke(): void {
    this.due = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.ready(), this.ms);
  }

  /** On a frame whose view did not move: whether the refit is due now. Clears it. */
  take(): boolean {
    const due = this.due;
    this.due = false;
    return due;
  }

  /** Make a waiting refit due now. Tests use it in place of waiting. */
  flush(): void {
    if (this.timer !== null) this.ready();
  }

  /** Drop a waiting refit: one made for another reason covers it. */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.due = false;
  }

  private ready(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.due = true;
    this.wake();
  }
}
