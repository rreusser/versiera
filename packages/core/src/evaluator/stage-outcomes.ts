/**
 * How each stage's last run went: whether it spent its budget of steps
 * (ticket 2599), asked a function beyond its limit (ticket 2590), or drew
 * only part of a collection (ticket 2605).
 */

import type { Diagnostic } from '../analysis/input.js';
import { notSupported } from '../analysis/limits.js';
import type { Stage, StageId } from '../analysis/plan.js';
import { cutShort, type Cut } from './assignments.js';
import type { ContourOutput, CurveOutput, SetOutput, StageRecord } from './outputs.js';
import type { RunContext, StageResult } from './stage-runner.js';
import { overBudgetDetail, STAGE_STEPS_MAX, type StepCounter } from './steps.js';

/** Give the next run a whole budget. */
export function startCounting(steps: StepCounter): void {
  steps.past = false;
  steps.beyond = undefined;
  steps.left = STAGE_STEPS_MAX;
  steps.longest = undefined;
}

export class StageOutcomes {
  /** The steps of the longest loop that was running when the budget was spent. */
  private readonly spent = new Map<StageId, number>();
  /** Where the function asked beyond its limit is computed. */
  private readonly beyond = new Map<StageId, string>();
  private readonly cuts = new Map<StageId, Cut>();
  private readonly stages: ReadonlyMap<StageId, Stage>;

  constructor(private readonly ctx: RunContext) {
    this.stages = new Map(ctx.plan.stages.map(s => [s.id, s]));
  }

  /**
   * Note a run, and give what is drawn of it: a run that spent its budget
   * is not drawn in part, as if whole.
   */
  settle(
    id: StageId,
    result: StageResult | undefined,
    steps: StepCounter | undefined,
    /** Where it asked a function beyond its limit. */
    where: string | undefined
  ): StageResult | undefined {
    put(this.beyond, id, where);
    put(this.spent, id, steps?.longest);
    if (steps?.longest !== undefined) {
      this.cuts.delete(id);
      return result && undrawn(result);
    }
    const listed = result?.set ?? result?.drawing;
    let cut = listed?.cut ?? result?.cut;
    // Members past an orbit's last step are not there to draw.
    if (steps?.past && listed) {
      const drawn = 'count' in listed ? listed.count : listed.xs.length;
      cut = cutShort(drawn, cut?.of ?? listed.evals).cut;
    }
    put(this.cuts, id, cut);
    return result;
  }

  /** Whether a shared value was not computed: its `NaN` does not say that it is not real. */
  sharedSpent(): boolean {
    return [...this.spent.keys(), ...this.beyond.keys()].some(
      id => this.stages.get(id)!.kind === 'cpu-uniforms'
    );
  }

  /** How many of the cell's members its last run drew, when not all. */
  cut(cellId: string): Cut | undefined {
    return this.cutByCell().get(cellId);
  }

  cutShort(): Diagnostic[] {
    return [...this.cutByCell()].map(([cellId, { drawn, of }]) =>
      notSupported('collection-size', {
        severity: 'warning',
        phase: 'plan',
        cellId,
        detail: `${drawn} of ${of} are drawn`,
      })
    );
  }

  overBudget(): Diagnostic[] {
    return [...this.byCell(this.spent)].map(([cellId, loop]) =>
      notSupported('stage-steps', { phase: 'plan', cellId, detail: overBudgetDetail(loop) })
    );
  }

  /** By cell, where it asked a function beyond its limit. */
  beyondByCell(): Map<string, string> {
    return this.byCell(this.beyond);
  }

  /** What is noted of the stage now; the function it returns puts it back. */
  keep(id: StageId): () => void {
    const before = this.record(id);
    return () => this.adopt(id, before);
  }

  record(id: StageId): StageRecord {
    const spent = this.spent.get(id);
    const beyond = this.beyond.get(id);
    const cut = this.cuts.get(id);
    return {
      ...(spent !== undefined ? { spent } : {}),
      ...(beyond !== undefined ? { beyond } : {}),
      ...(cut ? { cut } : {}),
    };
  }

  adopt(id: StageId, { spent, beyond, cut }: StageRecord): void {
    put(this.spent, id, spent);
    put(this.beyond, id, beyond);
    put(this.cuts, id, cut);
  }

  /** The first of each cell's. */
  private cutByCell(): Map<string, Cut> {
    const cells = new Map<string, Cut>();
    for (const [id, cut] of this.cuts) {
      const stage = this.stages.get(id)!;
      if ('cellId' in stage && !cells.has(stage.cellId)) cells.set(stage.cellId, cut);
    }
    return cells;
  }

  /**
   * What is noted of stages, by the cell it is told to: the stage's own,
   * or for the values the cells share, every cell that reads one that was
   * not computed. The first of each cell's.
   */
  private byCell<V>(noted: ReadonlyMap<StageId, V>): Map<string, V> {
    const cells = new Map<string, V>();
    for (const [id, v] of noted) {
      const stage = this.stages.get(id)!;
      for (const cellId of 'cellId' in stage ? [stage.cellId] : this.readersOfNaN()) {
        if (!cells.has(cellId)) cells.set(cellId, v);
      }
    }
    return cells;
  }

  /** The cells that read a shared value that is `NaN`. */
  private readersOfNaN(): string[] {
    const { plan, slots } = this.ctx;
    return plan.stages.flatMap(s =>
      'cellId' in s && 'reads' in s && s.reads.some(slot => Number.isNaN(slots.at(slot)))
        ? [s.cellId]
        : []
    );
  }
}

/** The result with nothing in it to draw. */
function undrawn({ curve, contour, set, drawing, bake, ...rest }: StageResult): StageResult {
  // Read as a table still, of no value.
  bake?.values.fill(NaN);
  return {
    ...rest,
    ...(bake ? { bake } : {}),
    ...(curve ? { curve: withoutPoints(curve) } : {}),
    ...(contour ? { contour: withoutPoints(contour) } : {}),
    ...(set ? { set: withoutPoints(set) } : {}),
    ...(drawing
      ? {
          drawing: {
            cellId: drawing.cellId,
            drawing: drawing.drawing,
            values: new Float64Array(0),
            starts: [0],
            count: 0,
            evals: drawing.evals,
          },
        }
      : {}),
  };
}

/** A curve's, contour's or set's output with nothing in it to draw (ticket 2599). */
function withoutPoints<T extends CurveOutput | ContourOutput | SetOutput>(out: T): T {
  const { attributes: _a, members: _m, ...rest } = out;
  return {
    ...rest,
    xs: new Float64Array(0),
    ys: new Float64Array(0),
    breakBefore: [],
    ...('extent' in out ? { extent: null, mesh: undefined, parameters: undefined } : {}),
    ...('independent' in out ? { grid: undefined, poles: undefined } : {}),
  } as unknown as T;
}

function put<V>(map: Map<StageId, V>, id: StageId, v: V | undefined): void {
  if (v === undefined) map.delete(id);
  else map.set(id, v);
}
