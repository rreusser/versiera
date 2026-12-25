/**
 * When a curve's samples are made again for the view (tickets 2575, 2576).
 *
 * While the view moves, samples serve until it outgrows them
 * (`Evaluator.onViewChange`). Once it rests, samples made for another view
 * are made again for this one (`onViewRest`), so that one view has one
 * picture, whatever the way to it: also when the samples were still being
 * made in the worker as the view came to rest.
 */

import { viewRanges, type CellStage } from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { Settle } from '../render/settle.js';

type Ranges = ReturnType<typeof viewRanges>;

export class ViewSamples {
  /** The wait for a moved view to settle. Tests flush it. */
  readonly settle: Settle;
  /** The view last seen: its ranges and the plot's size. */
  private seen: readonly number[] = [];

  /** `wake` asks for a frame. */
  constructor(wake: () => void) {
    this.settle = new Settle(wake);
  }

  /**
   * Whether the view has outgrown the samples. Asked of the client (D42,
   * ticket 0852): a stage whose run is out to the worker is not asked for
   * again on every frame while it is.
   */
  outgrown(source: CellStage, ranges: Ranges): boolean {
    return source.client.onViewChange(ranges).includes(source.stage.id);
  }

  /** Whether the samples, which may serve this view, were made for another. */
  forAnother(source: CellStage, ranges: Ranges): boolean {
    return source.client.onViewRest(ranges).includes(source.stage.id);
  }

  /** After a run for a moving view: wait for its rest if what it made is for another. */
  await(source: CellStage, ranges: Ranges): void {
    if (this.forAnother(source, ranges)) this.settle.poke();
  }

  /**
   * On each frame: why to sample again for its view now, or false. A
   * caller whose picture is the same either way passes `rests` false.
   */
  due(source: CellStage, view: View, ranges: Ranges, rests = true): 'outgrown' | 'rest' | false {
    const { xRange, yRange } = view.viewport;
    const now = [...xRange, ...yRange, view.plotRect.width, view.plotRect.height];
    const moved = now.some((v, k) => v !== this.seen[k]);
    this.seen = now;
    if (this.outgrown(source, ranges)) return 'outgrown';
    // A run out to the worker was asked for an earlier view: the view's
    // rest waits for it to land, then asks again if what it made is for
    // another view (D42 W3). `forAnother` cannot tell until it lands.
    const out = rests && source.client.pending(source.stage.id);
    if (!moved) {
      if (out) return false;
      return this.settle.take() && rests && this.forAnother(source, ranges) ? 'rest' : false;
    }
    if (out || (rests && this.forAnother(source, ranges))) this.settle.poke();
    else this.settle.cancel();
    return false;
  }
}
