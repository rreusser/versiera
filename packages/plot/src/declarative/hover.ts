/** The `hover` event (D59 P3, ticket 2314): what the pointer is over, when that changes. */

import { SELECT_RADIUS_PX, type PickHit, type PickOptions } from './pick.js';

/** What a pointer's followers (`HoverEvents`, `PointerReadout`) ask of the plot. */
export interface PointerScene {
  pick(x: number, y: number, options: PickOptions): Promise<PickHit | null>;
  /** Whether a point is being dragged. */
  dragging(): boolean;
  /** That point, where it is now; null when it is not drawn. */
  dragged(): PickHit | null;
  destroyed(): boolean;
}

export class HoverEvents {
  readonly listeners = new Set<(hit: PickHit | null) => void>();
  /** What was last reported. */
  private last: PickHit | null = null;
  /** Where the pointer went while a pick was out: the next one's place. */
  private next: [number, number] | null = null;
  private busy = false;

  constructor(private readonly scene: PointerScene) {}

  /** The pointer moved: with a listener, pick there, one pick at a time. */
  moved(x: number, y: number): void {
    const { scene } = this;
    if (this.listeners.size === 0 || scene.destroyed()) return;
    const held = scene.dragged();
    if (held) {
      this.next = null;
      this.report(held);
      return;
    }
    this.next = [x, y];
    if (this.busy) return;
    this.busy = true;
    void this.follow();
  }

  /** The pointer left the canvas. */
  left(): void {
    this.next = null;
    this.busy = false;
    this.report(null);
  }

  private async follow(): Promise<void> {
    while (this.next && !this.scene.destroyed()) {
      const [x, y] = this.next;
      this.next = null;
      const hit = await this.scene.pick(x, y, { radius: SELECT_RADIUS_PX });
      // Left the canvas meanwhile: `left` reported null.
      if (this.busy && !this.scene.dragging()) this.report(hit);
    }
    this.busy = false;
  }

  /** Fire when the hit differs from the last one reported. */
  private report(hit: PickHit | null): void {
    // The same thing at the same place with the same numbers.
    if (JSON.stringify(hit) === JSON.stringify(this.last)) return;
    this.last = hit;
    for (const l of [...this.listeners]) l(hit);
  }
}
