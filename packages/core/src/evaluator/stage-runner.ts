/**
 * What the evaluator asks of the code that runs one kind of stage. A
 * runner owns all that its stages keep from one run to the next (what they
 * were sampled for, say); the evaluator orders the stages, counts their
 * steps and gathers what they return.
 */

import type { Plan, Stage, StageId } from '../analysis/plan.js';
import type { Cut } from './assignments.js';
import type { StageKernel } from './kernels.js';
import type {
  BakeOutput,
  ContourOutput,
  CurveOutput,
  DrawingOutput,
  SetOutput,
  StageRecord,
} from './outputs.js';
import type { SlotValues } from './slot-values.js';
import type { ViewRanges } from './view-ranges.js';

/** What the runners share: the plan they run and the slots' values now. */
export interface RunContext {
  readonly plan: Plan;
  readonly slots: SlotValues;
}

/** One stage's run: its output, of the one kind it has. */
export interface StageResult {
  curve?: CurveOutput;
  contour?: ContourOutput;
  bake?: BakeOutput;
  set?: SetOutput;
  drawing?: DrawingOutput;
  /** When a family has more members than were drawn; a set or a drawing carries its own. */
  cut?: Cut;
  /** Run only to see (`ViewRanges.trial`): it does not count as a run. */
  trial?: true;
}

export type StageOf<K extends Stage['kind']> = Extract<Stage, { kind: K }>;
export type KernelOf<K extends StageKernel['kind']> = Extract<StageKernel, { kind: K }>;

/** The runner of the stages whose samples depend on the view. */
export interface StageRunner<S extends Stage, K extends StageKernel> {
  /** Undefined where there is nothing to run over: the view has no range for an axis. */
  run(stage: S, kernel: K, view: ViewRanges): StageResult | undefined;
  /** Whether the view shows what the last run does not cover (`Evaluator.onViewChange`). */
  outgrown(stage: S, view: ViewRanges): boolean;
  /** Its part of the stage's record (`Evaluator.record`). */
  record(id: StageId): StageRecord;
  adopt(id: StageId, record: StageRecord): void;
}
