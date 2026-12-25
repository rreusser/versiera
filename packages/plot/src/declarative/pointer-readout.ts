/**
 * The readout (D59 P4, ticket 2315): the label of what is under the pointer,
 * or at the last tap, kept to what is there as the plot changes.
 */

import { canvasToData, dataToCanvas } from '../render/viewport.js';
import type { View } from '../render/view.js';
import type { PointerScene } from './hover.js';
import { SELECT_RADIUS_PX, TOUCH_SELECT_RADIUS_PX, type PickHit } from './pick.js';
import type { Readout, ReadoutLayer } from './readout-layer.js';

/** What the readout reads of the plot. */
export interface ReadoutScene extends PointerScene {
  view(): View;
  /** Whether some drawing has a readout now, or could once it is selected. */
  some(when: 'now' | 'ever'): boolean;
  /** Whether a member of a cell's drawing has one now. */
  on(cellId: string, member: number): boolean;
  /** The label and the dot of a hit, by the canvas position `at`. */
  describe(hit: PickHit, at: [number, number]): Readout;
  makeLayer(): ReadoutLayer;
  /** Draw a frame that changes nothing a pick reads. */
  redraw(): void;
}

/** What the readout follows: the mouse on the canvas, or the place in the plot of a tap. */
type Target = { kind: 'mouse'; canvas: [number, number] } | { kind: 'tap'; data: [number, number] };

export class PointerReadout {
  /** What draws it, made the first time it is wanted. */
  layer: ReadoutLayer | null = null;
  private target: Target | null = null;
  /** Whether a pick is out for it, and something changed meanwhile. */
  private picking = false;
  private again = false;

  constructor(private readonly scene: ReadoutScene) {}

  /** Whether a readout is on its way. */
  get busy(): boolean {
    return this.picking;
  }

  /** The mouse moved. */
  moved(x: number, y: number): void {
    this.target = { kind: 'mouse', canvas: [x, y] };
    this.update();
  }

  /** The mouse left the canvas. */
  left(): void {
    this.target = null;
    this.update();
  }

  /** A tap shows the readout where it was, and one on empty space clears it. */
  tapped(x: number, y: number, hit: PickHit | null): void {
    const { viewport, plotRect } = this.scene.view();
    const [tx, ty] = canvasToData(x, y, viewport, plotRect);
    this.target = hit ? { kind: 'tap', data: [tx, ty] } : null;
    this.update();
  }

  /** A drag ended with the point at `hit`: a tap's readout stays with it. */
  dropped(hit: PickHit | null): void {
    if (hit && this.target?.kind === 'tap') this.target = { kind: 'tap', data: hit.point };
    this.update();
  }

  /**
   * Show the readout of what is there now, or take it away. Picks only when
   * some drawing's `readout` holds. One pick at a time; a change meanwhile
   * asks again.
   */
  update(): void {
    const { scene, target } = this;
    if (scene.destroyed()) return;
    const { viewport, plotRect } = scene.view();
    // A dragged point needs no pick, which would wait for the drag to rest (ticket 2691).
    const held = target && scene.dragged();
    if (held) {
      const [x, y] = dataToCanvas(held.point[0], held.point[1], viewport, plotRect);
      // Past the plot area the point is clipped, and its readout goes with it.
      const { x: left, y: top, width, height } = plotRect;
      const inside = x >= left && x <= left + width && y >= top && y <= top + height;
      this.show(inside ? held : null, [x, y]);
      return;
    }
    if (this.picking) {
      this.again = true;
      return;
    }
    if (!target || !scene.some('now')) {
      this.show(null);
      return;
    }
    this.picking = true;
    const mouse = target.kind === 'mouse';
    const [x, y] = mouse
      ? target.canvas
      : dataToCanvas(target.data[0], target.data[1], viewport, plotRect);
    void scene
      .pick(x, y, { radius: mouse ? SELECT_RADIUS_PX : TOUCH_SELECT_RADIUS_PX })
      .then(hit => {
        if (scene.destroyed() || this.target === null || scene.dragging()) return;
        this.show(hit, [x, y]);
      })
      .finally(() => {
        this.picking = false;
        if (!this.again) return;
        this.again = false;
        this.update();
      });
  }

  /** Build what the first readout needs, if one may show. */
  prepare(): void {
    if (this.scene.destroyed() || this.layer || !this.scene.some('ever')) return;
    this.made().prepare();
  }

  /** The device is gone: the next readout makes its layer on another. */
  reset(): void {
    this.layer?.destroy();
    this.layer = null;
  }

  private made(): ReadoutLayer {
    if (this.layer) return this.layer;
    this.layer = this.scene.makeLayer();
    this.layer.setView(this.scene.view());
    return this.layer;
  }

  /** Draw the readout of a hit that has one, or none. */
  private show(hit: PickHit | null, at: [number, number] = [0, 0]): void {
    const { scene } = this;
    const readout = hit && scene.on(hit.cellId, hit.member) ? scene.describe(hit, at) : null;
    if (!readout && !this.layer) return;
    if (this.made().show(readout)) scene.redraw();
  }
}
