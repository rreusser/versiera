/**
 * How a curve's layer asks for its samples (D42 W3), written once for the
 * three that ask the evaluation client: explicit curves, implicit curves
 * and set lines.
 *
 * What a layer does for one cause (a new definition, a slider's step, a
 * view that outgrew the samples) is a *chain* of requests, each answer
 * deciding whether there is another. On the main thread the chain ends
 * before its first `request` returns; in the worker each answer lands at a
 * later frame's flush, and the layer draws what it has until then. A newer
 * chain does not silence an older one: a slider dragged faster than the
 * worker answers shows each answer as it lands, not nothing until the drag
 * stops. So an older chain's answer is drawn, unless a newer one's is
 * already, and that chain goes no further.
 */

import type { StageOutputs } from '@versiera/core/evaluator';
import type { CellStage, viewRanges } from '../declarative/layer.js';

type Ranges = ReturnType<typeof viewRanges>;

export interface StageRequestsOptions<Out> {
  /** The stage's output among a run's, or undefined when it has none. */
  read: (outputs: StageOutputs, id: string) => Out | undefined;
  /** Upload an answer. */
  draw: (out: Out) => void;
  /**
   * Whether what is drawn is read on the main thread (D42 W1): a selected
   * member's values are made by running the stage again there, at the slot
   * values of the evaluator (`Evaluator.attributesAt`), so its samples
   * must be of the same values.
   */
  pinned: () => boolean;
}

/** What the newest chain does with an answer; an older one's is drawn and no more. */
export interface AnswerSteps<Out> {
  /** Before it is drawn. True when the chain asked again, and this answer is not to be drawn. */
  before?: (out: Out) => boolean;
  /** Once it is drawn. */
  after?: (out: Out) => void;
}

/** One chain of requests, for one cause. */
export interface Chain<Out> {
  /**
   * Run the stage for a view and draw its answer. `quiet`: a frame of an
   * animation, which keeps no one waiting (D42 W5).
   */
  request(ranges: Ranges, quiet: boolean, steps?: AnswerSteps<Out>): void;
  /** Run it to learn something: the answer is never drawn, and comes only to the newest chain. */
  look(ranges: Ranges, quiet: boolean, answer: (out: Out | undefined) => void): void;
}

export class StageRequests<Out> {
  /** The stage last asked, whose evaluator holds the record of what was made for the view. */
  source: CellStage | null = null;
  /** The key of the newest chain: an equal key needs no new one. */
  private askedKey: string | null = null;
  /** The key of what is drawn. */
  private shownKey: string | null = null;
  /** The number of the newest chain, and of the one whose answer is drawn. */
  private newest = 0;
  private shown = 0;

  constructor(private readonly options: StageRequestsOptions<Out>) {}

  /**
   * Whether the layer has, or will have, this stage's samples: its key was
   * asked for, and either they are drawn or their chain is still out on
   * this plan's client (one out on an older plan's never lands).
   */
  has(stage: CellStage): boolean {
    if (this.source === null || stage.key !== this.askedKey) return false;
    return this.shownKey === this.askedKey || stage.client === this.source.client;
  }

  /**
   * Take a stage the layer has (`has`) from a new plan. Its evaluator has
   * run nothing, so it takes the old one's record of the view; without it
   * the next frame would sample an unchanged curve again.
   */
  keep(stage: CellStage): void {
    const was = this.source;
    if (was && was.evaluator !== stage.evaluator) {
      stage.evaluator.adopt(stage.stage.id, was.evaluator.record(was.stage.id));
    }
    this.source = stage;
  }

  /** Start a chain for `source`: from here on, an older one's answers are only drawn. */
  begin(source: CellStage): Chain<Out> {
    const { read, draw, pinned } = this.options;
    const { stage, key, client } = source;
    this.source = source;
    this.askedKey = key;
    const chain = ++this.newest;
    return {
      request: (ranges, quiet, { before, after } = {}) => {
        const answer = (outputs: StageOutputs) => {
          if (chain < this.shown) return;
          const out = read(outputs, stage.id);
          if (out === undefined) return;
          const goesOn = chain === this.newest;
          if (goesOn && before?.(out)) return;
          this.shown = chain;
          this.shownKey = key;
          draw(out);
          if (goesOn) after?.(out);
        };
        client.request(stage.id, ranges, answer, { quiet, pin: pinned() });
      },
      look: (ranges, quiet, answer) => {
        const landed = (outputs: StageOutputs) => {
          if (chain === this.newest) answer(read(outputs, stage.id));
        };
        client.request(stage.id, ranges, landed, { quiet });
      },
    };
  }
}
