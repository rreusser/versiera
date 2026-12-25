/**
 * Sweep stages (`cpu-sample-sweep`, tickets 0076, 0465, 1071): a
 * collection's elements, a parametric curve, a region or a flow, over the
 * stage's own parameters. Only how finely a curve is refined depends on
 * the view.
 */

import type { Diagnostic } from '../analysis/input.js';
import type { StageId } from '../analysis/plan.js';
import { FLOW_MAX_EVALS, flowStopDiagnostics, flowSweep, type FlowReport } from './flow-sweep.js';
import { generalSweep } from './general.js';
import type { SweepKernel } from './kernels.js';
import type { SetOutput, StageRecord } from './outputs.js';
import { needsOwnSamples } from './refine-for-view.js';
import { sweepRegion } from './region.js';
import type { KernelOf, RunContext, StageOf, StageResult, StageRunner } from './stage-runner.js';
import { sweepDrawings } from './sweep-drawings.js';
import { sweepPoints } from './sweep-points.js';
import { SWEEP_GRID_SAMPLES, sweep } from './sweep-samples.js';
import { coarsest, outgrown, unrefined, type SweptCurves } from './swept-curves.js';
import { around, planeOf, samePlane, type ViewRanges } from './view-ranges.js';

type SweepStage = StageOf<'cpu-sample-sweep'>;
type Kernel = KernelOf<'sweep'>;

export class SweepRunner implements StageRunner<SweepStage, Kernel> {
  /** Each sweep's curves as last sampled (ticket 2576). */
  private readonly swept = new Map<StageId, SweptCurves>();
  /** Each flow's reported stops from its last run (D46 V4). */
  private readonly flows = new Map<StageId, { cellId: string; stops: readonly FlowReport[] }>();

  constructor(private readonly ctx: RunContext) {}

  run(stage: SweepStage, kernel: Kernel, view: ViewRanges): StageResult | undefined {
    const { values: u, read } = this.ctx.slots;
    const { cellId, output } = stage;
    const attributes = kernel.attributes ?? [];
    // D54 §4 (ticket 1348): the debug option `generalPaths`.
    const general = this.ctx.plan.general
      ? generalSweep(stage, kernel, u, read, view.samples ?? SWEEP_GRID_SAMPLES)
      : undefined;
    if (general) {
      return 'set' in general ? { set: { cellId, ...general.set } } : { drawing: general.drawing };
    }
    if (stage.flow) {
      return (
        kernel.flow && { set: this.flow({ ...stage, flow: stage.flow }, kernel, kernel.flow, view) }
      );
    }
    if (output.kind === 'drawings' || output.kind === 'vertices') {
      return { drawing: sweepDrawings(stage, kernel.run, u, read, attributes) };
    }
    if (output.kind === 'region') {
      const outline = view.noOutline?.includes(stage.id) !== true;
      return {
        set: { cellId, ...sweepRegion(stage, kernel.run, u, read, kernel.omit, { outline }) },
      };
    }
    if (output.kind === 'points') {
      return { set: { cellId, ...sweepPoints(stage, kernel.run, u, read, attributes) } };
    }
    const curves = this.curvesFor(stage, view);
    const set = sweep(
      stage,
      kernel.run,
      u,
      read,
      view.pixels !== undefined,
      view.samples,
      attributes,
      kernel.omit,
      kernel.follow,
      curves
    );
    if (curves) unrefined(curves);
    return { set: { cellId, ...set } };
  }

  outgrown(stage: SweepStage, view: ViewRanges): boolean {
    const last = this.swept.get(stage.id);
    const now = planeOf(view, this.ctx.plan.axes);
    return last !== undefined && now !== undefined && outgrown(last, now);
  }

  /** Whether the curves were refined for another view than this one (`Evaluator.onViewRest`). */
  sampledElsewhere(stage: SweepStage, view: ViewRanges): boolean {
    const last = this.swept.get(stage.id);
    const plane = planeOf(view, this.ctx.plan.axes);
    if (!last || !plane) return false;
    // Samples at the curves' own scale serve every view up to it.
    const own = last.refined !== undefined || needsOwnSamples(plane.scale, last.scale);
    return own && !samePlane(last.refined?.view, plane);
  }

  /**
   * Where the stage asks a function beyond its limit, given where its
   * last run did. One that reuses its samples calls nothing again: what
   * they asked still holds.
   */
  beyond(id: StageId, asked: string | undefined): string | undefined {
    const kept = this.swept.get(id);
    const where = asked ?? kept?.beyond;
    if (kept && where !== undefined) kept.beyond = where;
    return where;
  }

  /**
   * Keep none of the last run's samples: it was cut short, and the next
   * one with the same slots would draw that part, with no error.
   */
  forget(id: StageId): void {
    this.swept.delete(id);
  }

  /** What each flow's last run reports of its stops. */
  flowStops(): Diagnostic[] {
    return [...this.flows.values()].flatMap(r => flowStopDiagnostics(r.cellId, r.stops));
  }

  /**
   * What the stage keeps now; the function it returns puts it back, after
   * a run at other slot values (`Evaluator.attributesAt`).
   */
  keep(id: StageId): () => void {
    const swept = this.swept.get(id);
    const flow = this.flows.get(id);
    return () => {
      put(this.swept, id, swept);
      put(this.flows, id, flow);
    };
  }

  record(id: StageId): StageRecord {
    const swept = this.swept.get(id);
    const flow = this.flows.get(id);
    return {
      ...(swept
        ? {
            swept: {
              scale: swept.scale,
              ...(swept.refined ? { refined: swept.refined } : {}),
              ...(swept.beyond !== undefined ? { beyond: swept.beyond } : {}),
            },
          }
        : {}),
      ...(flow ? { flowReports: flow.stops } : {}),
    };
  }

  adopt(id: StageId, { swept, flowReports }: StageRecord): void {
    // Of another length than the slots, so it matches no values: the next run samples afresh.
    const slots = new Float64Array(this.ctx.slots.values.length + 1);
    put(this.swept, id, swept && { slots, base: [], flows: [], ...swept });
    const stage = this.ctx.plan.stages.find(s => s.id === id);
    const cellId = stage && 'cellId' in stage ? stage.cellId : '';
    put(this.flows, id, flowReports && { cellId, stops: flowReports });
  }

  private flow(
    stage: SweepStage & { flow: NonNullable<SweepStage['flow']> },
    kernel: Kernel,
    field: SweepKernel,
    view: ViewRanges
  ): SetOutput {
    const { values: u, read } = this.ctx.slots;
    const curves = this.curvesFor(stage, view);
    const output = flowSweep(
      stage,
      {
        start: kernel.begin ?? kernel.run,
        field,
        ...(kernel.project ? { project: kernel.project } : {}),
        ...(kernel.omit ? { omit: kernel.omit } : {}),
      },
      u,
      read,
      FLOW_MAX_EVALS,
      kernel.attributes ?? [],
      curves && { trajectories: curves.flows, window: curves.refined?.window }
    );
    if (curves) {
      for (const r of curves.flows) if (r) coarsest(curves, r.scale);
      unrefined(curves);
    }
    this.flows.set(stage.id, { cellId: stage.cellId, stops: output.stops });
    return { cellId: stage.cellId, ...output };
  }

  /**
   * The record of a sweep's curves for a run that a screen draws: what was
   * sampled before, while the slots hold the same values, and the view to
   * refine it for, unless that view is about to fit the curves.
   */
  private curvesFor(stage: SweepStage, view: ViewRanges): SweptCurves | undefined {
    if (stage.output.kind !== 'curves' || !view.pixels || view.samples !== undefined) return;
    const { values } = this.ctx.slots;
    const last = this.swept.get(stage.id);
    const same =
      last?.slots.length === values.length && last.slots.every((v, k) => Object.is(v, values[k]))
        ? last
        : undefined;
    const curves: SweptCurves = {
      slots: same?.slots ?? values.slice(),
      base: same?.base ?? [],
      flows: same?.flows ?? [],
      scale: [Infinity, Infinity],
      ...(same?.beyond !== undefined ? { beyond: same.beyond } : {}),
    };
    const plane = planeOf(view, this.ctx.plan.axes);
    if (plane && !view.fit?.length) curves.refined = { view: plane, window: around(plane) };
    this.swept.set(stage.id, curves);
    return curves;
  }
}

function put<V>(map: Map<StageId, V>, id: StageId, v: V | undefined): void {
  if (v === undefined) map.delete(id);
  else map.set(id, v);
}
