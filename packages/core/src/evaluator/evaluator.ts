/**
 * The evaluator (docs/compiler.md §6, ticket 0056): runs a plan's CPU
 * stages. Headless and GPU-free; no import from `packages/plot` (D15:
 * evaluation lives in math).
 *
 * It holds every uniform slot's current value (sliders at their defaults,
 * host values at 0 until set), answers which stages a change re-runs by
 * asking the plan (`stagesTriggeredBy`), runs exactly those stages, and
 * hands the consumer curve samples and packed field uniforms.
 *
 * The consumer's loop (ticket 0057):
 *
 *   const ev = createEvaluator(compiled, ctx);
 *   let out = ev.run(ev.all(), view);              // first draw
 *   out = ev.run(ev.setUniform('def:a', 2), view); // a slider moved
 *   out = ev.run(ev.onViewChange(view), view);     // panned or zoomed (every frame)
 *   out = ev.run(ev.onFrame(seconds), view);       // an animation frame
 *
 * `run` re-samples the curves in its list and re-packs the uniforms of the
 * GPU stages in its list (a GPU stage in the list means "redraw").
 *
 * Each kind of stage has a runner (`curve-stage.ts`, `contour-stage.ts`,
 * …), which owns what its stages keep between runs and says when a view
 * has outgrown it (`StageRunner`). This module orders the stages, counts
 * their steps and gathers what they return.
 */

import type { CompileContext, Diagnostic } from '../analysis/input.js';
import type { Change, Plan, SlotId, Stage, StageId } from '../analysis/plan.js';
import { stagesTriggeredBy } from '../analysis/plan.js';
import { textIndex } from '../analysis/editable.js';
import { withTexts } from '../analysis/ir.js';
import {
  editableFromNumbers,
  editableNumbers,
  editableValueProblem,
  type EditableValue,
} from './editable-value.js';
import type { Cut } from './assignments.js';
import type { SymbolId } from '../analysis/symbols.js';

import { instantiateKernels, type CodeOptions, type StageKernels } from './kernels.js';
import { SlotValues } from './slot-values.js';
import { eachMember } from './family-members.js';
import { CurveRunner } from './curve-stage.js';
import { ContourRunner } from './contour-stage.js';
import { BakeRunner } from './bake-stage.js';
import { SweepRunner } from './sweep-stage.js';
import { UniformsRunner } from './uniforms-stage.js';
import { DisplayValues } from './display-values.js';
import { emptyDrawings, pairedLengths } from './empty-drawings.js';
import { fitEndsNow, type FitEnds } from './fit-ends.js';
import { packLayout } from './pack-uniforms.js';
import { StageOutcomes, startCounting } from './stage-outcomes.js';
import { readDrawings, readPoints } from './listed-values.js';
import type { RunContext, StageResult } from './stage-runner.js';
import type { ViewRanges } from './view-ranges.js';
import type {
  BakeOutput,
  ContourOutput,
  CurveOutput,
  DrawingOutput,
  FieldOutput,
  SetOutput,
  StageOutputs,
  StageRecord,
} from './outputs.js';
import { STAGE_STEPS_MAX, type StepCounter } from './steps.js';
import { notSupported } from '../analysis/limits.js';
import type { CompiledPlan, UniformLayout } from '../compiler/stage-codegen.js';
import type { Rgba } from '../color/css.js';

/** `beyondLimits` looks at a field on this many points each way, its edges among them. */
const LIMIT_GRID = 5;

export interface Evaluator {
  readonly plan: Plan;
  /** Current slot values, laid out by `slotLayout(plan)`. Read-only to callers. */
  readonly slots: Float64Array;
  /** Times each CPU stage has run, for tests and `describe`. */
  readonly runs: Readonly<Record<StageId, number>>;
  /** Kernel instantiation problems; a stage without a kernel is skipped by `run`. */
  readonly diagnostics: readonly Diagnostic[];
  /** Every stage, in plan order: what a first draw runs. */
  all(): readonly StageId[];
  /** A slider's or host value's current value; undefined when no stage reads it. */
  value(symbol: SymbolId): number | undefined;
  /**
   * A cell's expression-valued display properties (ticket 0063) at the
   * current slot values: each a constant, or its slot as the latest
   * `setUniform` and `run` of the uniform stage left it. Empty when the
   * cell has none.
   * A property that varies along a curve (ticket 0065) is not here: it
   * is the curve output's `attributes`. Nor is a color (ticket 1311):
   * `color` and `sampleColors` read one (ticket 1974).
   */
  display(cellId: string): Record<string, number>;
  /**
   * A display property that takes a list of numbers (D58 P9, ticket
   * 2272): its members now, each a constant or its slot as the last
   * `run` left it; one that is not real is `NaN`. Undefined when the
   * property is not a planned list.
   */
  list(cellId: string, property: string): number[] | undefined;
  /**
   * A color property that is one color for the whole drawing (the
   * plan's `rate` is `constant` or `uniform`; D40 C6, ticket 1974): the
   * color now, clamped, or `null` where it is undefined (D40 C7).
   * `undefined` when the property is not a planned color, or varies over
   * the drawing. A constant color is computed once and kept; a uniform
   * one from the slots as the last `run` left them.
   */
  color(cellId: string, property: string): Rgba | null | undefined;
  /**
   * A color property that varies over the drawing (`rate` is `sample`;
   * ticket 1974): the color at each of `count` samples, as RGBA in a row
   * (`4 * count` numbers, clamped). A sample where the color is
   * undefined is (0, 0, 0, -1): an alpha of -1 means "undefined".
   * `attributes` is the `attributes` of the stage output the samples
   * came from (a leaf missing there is undefined). `undefined` when the
   * property is not such a color.
   */
  sampleColors(
    cellId: string,
    property: string,
    attributes: Readonly<Record<string, Float64Array>> | undefined,
    count: number,
    at?: ReadonlyMap<SymbolId, number>
  ): Float32Array | undefined;
  /**
   * `color` with these sliders set, on a copy of the slots (`slotsAt`),
   * as `displayAt` reads numbers (tickets 2430, 2437): the color a
   * collection's member takes where its `selected` or `draggable` is
   * true. The evaluator's own slots do not change. `sampleColors` takes
   * the same `at` for a color that varies over the drawing.
   */
  colorAt(
    cellId: string,
    property: string,
    values: ReadonlyMap<SymbolId, number>
  ): Rgba | null | undefined;
  /**
   * The display attributes of stage `stageId` with these sliders set,
   * at the samples of `output`, an output of the same stage as the last
   * `run` gave it (tickets 2430, 2437): what each sample's value per
   * sample (`line-width`, a color's per-sample leaves) would be where
   * a collection's member reads `selected` or `draggable` as true. A
   * curve or a contour computes them at the output's points, member by
   * member; a sweep runs again on a copy of the slots, with the `view`
   * its output was run with (its samples follow the slots alone). The
   * evaluator's slots, runs and caches do not change. `undefined` when
   * the stage computes no attributes, or its samples came out otherwise.
   */
  attributesAt(
    stageId: StageId,
    output: SetOutput | CurveOutput | ContourOutput | DrawingOutput,
    values: ReadonlyMap<SymbolId, number>,
    view?: ViewRanges
  ): Readonly<Record<string, Float64Array>> | undefined;
  /**
   * The sliders and host values a uniform display value reads, with
   * their current values, for a message (D38 §3, ticket 0520): "a = −0.5"
   * or "a = −0.5, b = 2". Empty when it reads none (a constant, or a
   * value that varies per sample). A uniform color (ticket 1974) lists
   * what all its slot leaves read.
   */
  displayReads(cellId: string, property: string): string;
  /**
   * ADR D30 §7 (ticket 0497): a `warning` for each drawing that a uniform
   * slot computed in ℝ⊥ leaves with nothing to draw, at the current slot
   * values (`CellPlan.emptiedBy`): "draws nothing: `sqrt(a)` is not real
   * at a = −0.5". Read after `run` of the uniform stages. It depends only
   * on slot values, never on the view.
   */
  emptyDrawings(): Diagnostic[];
  /**
   * D53 §7 (ticket 1382): an `error` for each cell that pairs lists by
   * position whose lengths, following sliders, differ at the current slot
   * values (`CellPlan.pairedLengths`). Nothing is drawn there. Read after
   * `run` of the uniform stages; like `emptyDrawings`, it depends only on
   * slot values, never on the view.
   */
  pairedLengths(): Diagnostic[];
  /**
   * D46 V4 (ticket 1071): what stopped each flow cell's trajectories
   * early in its stage's last run: an `info` for a field that is not
   * defined or a blow-up, a `warning` for the step cap. A family
   * reports the first of each kind with a count. Never the view's.
   */
  flowStops(): Diagnostic[];
  /**
   * Ticket 2599: an `error` for each cell whose stage's last run spent its
   * budget of steps (`STAGE_STEPS_MAX`) in its loops: nothing is drawn of
   * it. A slider that sets a loop's length can change it, and a zoom that
   * asks for more points.
   */
  overBudget(): Diagnostic[];
  /**
   * Ticket 2605: a `warning` for each cell whose last run drew only part
   * of a collection, because it has more members than one run computes.
   */
  cutShort(): Diagnostic[];
  /**
   * Ticket 2590: a `warning` for each cell that asks a function for values
   * beyond its limit (`OperationSignature.limit`): in its stage's last run,
   * or, for a field, somewhere on a grid of `LIMIT_GRID`² points of `view`.
   */
  beyondLimits(view: ViewRanges): Diagnostic[];
  /** How many of the cell's members its last run drew, when not all. */
  cut(cellId: string): Cut | undefined;
  /**
   * D60 E1 (ticket 2375): the live cell `cellId`'s value now
   * (`Plan.editables`), in the shape `setEditable` takes: a number,
   * `true` or `false`, `[re, im]`, a string, a tuple as an array, or an array of
   * those for a list. `undefined` when the cell is not live.
   */
  editable(cellId: string): EditableValue | undefined;
  /**
   * D60 E1 (ticket 2375): write the live cell `cellId`'s value, given in
   * the shape `editable` returns. Each number is clamped to its slider's
   * range, as `setUniform` does. Returns the stages to re-run, as
   * `setUniform` does: nothing is compiled. Throws a `TypeError` for a
   * value of another shape or length (`editableValueProblem` says why
   * without throwing) and a `RangeError` for a cell that is not live.
   */
  setEditable(cellId: string, value: EditableValue): readonly StageId[];
  /**
   * Set a slider or host value; a slider's value is clamped to its
   * `[min, max]`. Returns the stages to re-run (and the GPU
   * stages to redraw), per the plan's triggers. An unread symbol, or the
   * value it already has, re-runs nothing.
   */
  setUniform(symbol: SymbolId, value: number): readonly StageId[];
  /**
   * Write a fitted range (D40 C11, ticket 1982): the slots fit `index` of
   * the drawing `cellId` has (`Plan.fits`), from `range`'s `lo`, `hi` and
   * `m`. A value for an end the fit does not fit, or `NaN`, is ignored; an
   * `m` that is not above 0 throws a `RangeError`. Returns the stages to
   * re-run, as `setUniform` does for a slider they read; a value equal to
   * the one held changes nothing, so writing the same range again returns
   * no stage. Fits start at `lo` 0, `hi` 1, `m` 1.
   */
  setFit(
    cellId: string,
    index: number,
    range: { lo?: number; hi?: number; m?: number }
  ): readonly StageId[];
  /**
   * The written ends of fit `index` of the drawing `cellId`, now (ticket
   * 1314): a constant's value, or a slot's value as the last `run` left
   * it (with the realness test of a color's slot leaf). A fitted end is
   * `'auto'`, an absent center 0. `undefined` when there is no such fit.
   * What `fitRange` (`@versiera/core/color`) takes as its `fit`.
   */
  fitEnds(cellId: string, index: number): FitEnds | undefined;
  /**
   * Ticket 0720: the slot values with these sliders set (each clamped to
   * its range, as `setUniform` does) and the uniform stage run on a copy,
   * so a computed point coordinate can be read at trial slider values.
   * The evaluator's own `slots`, `runs` and outputs do not change. A
   * symbol no stage reads is ignored. Ticket 2512: given `want`, only
   * those slots and the ones they read are computed (a drag's trial reads
   * its point's coordinates and nothing else); the rest keep their
   * current values.
   */
  slotsAt(values: ReadonlyMap<SymbolId, number>, want?: readonly SlotId[]): Float64Array;
  /**
   * D59 P1 (ticket 2313): the value of the field the cell `cellId` draws
   * (a scalar field or a domain coloring) at the point `(x, y)` of its
   * screen (horizontal, vertical), in f64 at the slot values as the last
   * `run` left them: `[re, im]`, `im` 0 for a real field, `NaN` where it
   * is not defined. It is the cell's expression itself, not its lookup
   * tables or the GPU's 32-bit arithmetic. `undefined` when the cell
   * draws no field, or its expression has no JavaScript form.
   */
  fieldValue(cellId: string, x: number, y: number): [number, number] | undefined;
  /**
   * D59 P3 (ticket 2314): `display(cellId)` with these sliders set, on a
   * copy of the slots (`slotsAt`): what the cell's uniform display values
   * would be. The evaluator's own slots do not change. The viewer reads a
   * collection's display with its `selected` slider at 1 and at 0, to draw
   * the selected member apart.
   */
  displayAt(cellId: string, values: ReadonlyMap<SymbolId, number>): Record<string, number>;
  /** Stages to re-run when the view changes along these axes (the plan's triggers). */
  onView(axes: readonly SymbolId[]): readonly StageId[];
  /**
   * The window policy (tickets 0070, 0071, 0301): the curve stages whose
   * samples this view has outgrown. A curve is stale when its visible
   * independent range leaves the sampled window, when it has zoomed in
   * past `ZOOM_RESAMPLE_FACTOR` (too few samples on screen), or when its
   * dependent span has changed by more than `DEP_RESAMPLE_FACTOR` either
   * way (pixel tolerances are stale), and always when it has not been
   * sampled adaptively. A contour (ticket 0073) is stale when the visible
   * rectangle leaves its window or either span has shrunk past
   * `CONTOUR_ZOOM_FACTOR`, and always when it has not been contoured for
   * a pixel size. Refinement (ticket 0331) covers only the view a contour
   * was computed for; when it was cut short at that view's edge or by its
   * budget, the contour is stale too once the visible rectangle leaves
   * that view. A lookup table (ticket 0059) is stale when the visible
   * range of its axis leaves its window, has shrunk past
   * `BAKE_ZOOM_FACTOR`, or the plot's pixel width asks for a different
   * sample count, and when a slot it reads has changed since it ran (so a
   * field layer's `rerun` can ask here too). A sweep's curves (ticket 2576)
   * are stale when the view is finer than their own scale serves and leaves
   * the window they were refined for, or doubles its scale. Pan and zoom inside those
   * bounds return `[]`, and a pan along the other axis never re-bakes.
   * Call it on every rendered view.
   */
  onViewChange(view: ViewRanges): readonly StageId[];
  /**
   * Ticket 2575: the curve stages whose samples were made for another view
   * than this one, though `onViewChange` still accepts them. A view that
   * came to rest samples them once more, so that what it shows does not
   * depend on the way to it. After a run with `fit`, which refines at the
   * scale of the curve's own values, a curve is among them. So is an
   * implicit curve contoured for another view: its line is the same, and
   * only where it starts differs, which dashes show.
   */
  onViewRest(view: ViewRanges): readonly StageId[];
  /**
   * An animation frame: set `time` (if any stage reads it) and return the
   * stages with a `frame` trigger. Empty when the plan is not `continuous`.
   */
  onFrame(time: number): readonly StageId[];
  /** Run the CPU stages among `stages` in plan order; pack the GPU stages' uniforms. */
  run(stages: readonly StageId[], view: ViewRanges): StageOutputs;
  /**
   * D42 W2 (ticket 2753): a copy of what the stage's runs have left here
   * now. Empty for a stage that has not run, or that is not in the plan.
   */
  record(stage: StageId): StageRecord;
  /**
   * D42 W2 (ticket 2753): replace the stage's record with a copy of
   * `record` (an absent entry deletes it), as if the run that made it had
   * happened here: the window policy, the readouts (`overBudget`,
   * `cutShort`, `cut`, `beyondLimits`, `flowStops`) and the stage's next
   * run read it. A sweep's samples are not in a record: its next run here
   * samples afresh, to the numbers the kept ones are. A stage not in the
   * plan is a `RangeError`.
   */
  adopt(stage: StageId, record: StageRecord): void;
  /**
   * D42 W2 (ticket 2753): copy every slot value in, laid out by
   * `slotLayout(plan)` (another length is a `RangeError`). It runs
   * nothing: it is for an evaluator that never runs `cpu-uniforms` itself.
   */
  load(slots: Float64Array): void;
  /** One GPU stage's user uniforms, packed per its layout (§5). */
  packUniforms(stage: StageId, layout?: UniformLayout): ArrayBuffer;
}

export interface EvaluatorOptions {
  /** GPU stages' uniform layouts, when they do not come from compiled code. */
  layouts?: Readonly<Record<StageId, UniformLayout>>;
  /** What the kernels' loops count their steps in (ticket 2599); without one there is no budget. */
  steps?: StepCounter;
}

/** The production entry point: instantiate codegen's JS stages, then evaluate. */
export function createEvaluator(
  compiled: CompiledPlan,
  ctx: Pick<CompileContext, 'registry'>,
  options: CodeOptions = {}
): Evaluator {
  const { kernels, diagnostics, steps } = instantiateKernels(compiled, ctx.registry, options);
  const layouts: Record<StageId, UniformLayout> = {};
  for (const [id, code] of Object.entries(compiled.code)) {
    if (code.kind === 'wgsl') layouts[id] = code.uniformLayout;
  }
  return createEvaluatorFromKernels(compiled.plan, kernels, { layouts, steps }, diagnostics);
}

/**
 * An evaluator over kernels from any source (`instantiateKernels`,
 * `referenceKernels`, or hand-built ones in tests).
 */
export function createEvaluatorFromKernels(
  plan: Plan,
  kernels: StageKernels,
  options: EvaluatorOptions = {},
  diagnostics: readonly Diagnostic[] = []
): Evaluator {
  const state = new SlotValues(plan);
  const { values: slots } = state;
  const ctx: RunContext = { plan, slots: state };
  const curveRunner = new CurveRunner(ctx);
  const contourRunner = new ContourRunner(ctx);
  const bakeRunner = new BakeRunner(ctx);
  const sweepRunner = new SweepRunner(ctx);
  const uniformsRunner = new UniformsRunner(ctx);
  const outcomes = new StageOutcomes(ctx);
  /** All that keeps something of a stage's last run which another evaluator can take over. */
  const keepers = [curveRunner, contourRunner, bakeRunner, sweepRunner, outcomes];
  const displays = new DisplayValues(ctx);
  const byId = new Map<StageId, Stage>(plan.stages.map(s => [s.id, s]));
  const order = new Map<StageId, number>(plan.stages.map((s, i) => [s.id, i]));
  const runs: Record<StageId, number> = {};
  const isGpu = (s: Stage) => s.kind === 'gpu-field' || s.kind === 'gpu-shader';
  for (const s of plan.stages) if (!isGpu(s)) runs[s.id] = 0;
  let timeSymbol: SymbolId | undefined;
  for (const s of plan.slots) {
    if (s.source.kind === 'host' && s.source.name === 'time') timeSymbol = s.source.symbol;
  }

  const triggered = (change: Change) => stagesTriggeredBy(plan, change);

  const packUniforms = (stageId: StageId, layout = options.layouts?.[stageId]): ArrayBuffer => {
    if (!layout) throw new Error(`evaluator: no uniform layout for stage ${stageId}`);
    return packLayout(layout, state, id => bakeRunner.window(id));
  };

  const slotSource = new Map(plan.slots.map(s => [s.id, s.source]));
  /**
   * Ticket 2375: each live number's value, kept here too, so that a live
   * cell no stage reads still reads back what was written.
   */
  const held = new Map<SymbolId, number>();
  for (const entry of Object.values(plan.editables ?? {})) {
    for (const n of entry.numbers) held.set(n.symbol, n.default);
  }
  /**
   * The editable strings' texts (ticket 2391): the plan's, then each one
   * `setEditable` brings, which a string's number indexes.
   */
  const texts = [...(plan.texts ?? [])];
  const withLiveTexts = (out: DrawingOutput): DrawingOutput =>
    texts.length > 0 && out.texts
      ? { ...out, texts: out.texts.map(t => t && withTexts(t, texts)) }
      : out;

  /** One CPU stage's run, by its kind's runner; undefined where it did not run. */
  const runStage = (stage: Stage, view: ViewRanges): StageResult | undefined => {
    const kernel = kernels[stage.id];
    // Read from the slots: no kernel, or only their condition's.
    if (stage.kind === 'cpu-drawings') return { drawing: readDrawings(stage, state) };
    if (stage.kind === 'cpu-points') {
      return { set: readPoints(stage, state, kernel?.kind === 'plane' ? kernel.run : undefined) };
    }
    if (stage.kind === 'cpu-uniforms' && kernel?.kind === 'uniforms') {
      uniformsRunner.run(kernel);
      return {};
    }
    if (stage.kind === 'cpu-sample-curve' && kernel?.kind === 'sample') {
      return curveRunner.run(stage, kernel, view);
    }
    if (stage.kind === 'cpu-contour' && kernel?.kind === 'plane') {
      return contourRunner.run(stage, kernel, view);
    }
    if (stage.kind === 'cpu-bake-1d' && kernel?.kind === 'sample') {
      return bakeRunner.run(stage, kernel, view);
    }
    if (stage.kind === 'cpu-sample-sweep' && kernel?.kind === 'sweep') {
      return sweepRunner.run(stage, kernel, view);
    }
    return undefined;
  };
  /** Whether the view shows what the stage's last run does not cover. */
  const outgrown = (stage: Stage, view: ViewRanges): boolean => {
    if (!kernels[stage.id]) return false;
    if (stage.kind === 'cpu-sample-curve') return curveRunner.outgrown(stage, view);
    if (stage.kind === 'cpu-contour') return contourRunner.outgrown(stage, view);
    if (stage.kind === 'cpu-bake-1d') return bakeRunner.outgrown(stage, view);
    if (stage.kind === 'cpu-sample-sweep') return sweepRunner.outgrown(stage, view);
    return false;
  };
  /** Whether the stage was sampled for another view than this one. */
  const sampledElsewhere = (stage: Stage, view: ViewRanges): boolean => {
    if (stage.kind === 'cpu-sample-curve') return curveRunner.sampledElsewhere(stage, view);
    if (stage.kind === 'cpu-contour') return contourRunner.sampledElsewhere(stage, view);
    if (stage.kind === 'cpu-sample-sweep') return sweepRunner.sampledElsewhere(stage, view);
    return false;
  };
  return {
    plan,
    slots,
    runs,
    diagnostics,
    all: () => plan.stages.map(s => s.id),
    value: symbol => state.ofSymbol(symbol),
    emptyDrawings: () => emptyDrawings(ctx, outcomes.sharedSpent()),
    pairedLengths: () => pairedLengths(ctx),
    cut: cellId => outcomes.cut(cellId),
    cutShort: () => outcomes.cutShort(),
    overBudget: () => outcomes.overBudget(),
    beyondLimits(view) {
      const cells = outcomes.beyondByCell();
      const counter = options.steps;
      const [xs, ys] = plan.axes.map(axis => view.ranges[axis]);
      if (counter && xs && ys) {
        const at = ([lo, hi]: readonly [number, number], i: number) =>
          lo + ((hi - lo) * i) / (LIMIT_GRID - 1);
        const out = new Float64Array(2);
        for (const stage of plan.stages) {
          const kernel = kernels[stage.id];
          if (stage.kind !== 'gpu-field' || kernel?.kind !== 'field' || !kernel.limited) continue;
          const before = counter.beyond;
          counter.beyond = undefined;
          for (let k = 0; k < LIMIT_GRID ** 2 && counter.beyond === undefined; k++) {
            kernel.run(at(xs, k % LIMIT_GRID), at(ys, Math.floor(k / LIMIT_GRID)), slots, out);
          }
          if (counter.beyond !== undefined && !cells.has(stage.cellId)) {
            cells.set(stage.cellId, counter.beyond);
          }
          counter.beyond = before;
        }
      }
      return [...cells].map(([cellId, detail]) =>
        notSupported('function-range', { severity: 'warning', phase: 'plan', cellId, detail })
      );
    },
    flowStops: () => sweepRunner.flowStops(),
    displayReads: (cellId, property) => displays.reads(cellId, property),
    color: (cellId, property) => displays.color(cellId, property),
    sampleColors(cellId, property, attributes, count, at) {
      return displays.sampleColors(
        cellId,
        property,
        attributes,
        count,
        at && (() => this.slotsAt(at))
      );
    },
    display: cellId => displays.numbers(cellId),
    displayAt(cellId, values) {
      return displays.numbers(cellId, this.slotsAt(values));
    },
    colorAt(cellId, property, values) {
      return displays.color(cellId, property, () => this.slotsAt(values));
    },
    attributesAt(stageId, output, values, view = { ranges: {} }) {
      const stage = byId.get(stageId);
      const kernel = kernels[stageId];
      if (!stage || !kernel) return undefined;
      const trial = this.slotsAt(values);
      const saved = slots.slice();
      slots.set(trial);
      try {
        // A curve's or a contour's samples follow the view: its
        // attributes are computed at the output's own points, each
        // member's with its own bindings (the order `eachMember` gives).
        if (
          (stage.kind === 'cpu-sample-curve' && kernel.kind === 'sample') ||
          (stage.kind === 'cpu-contour' && kernel.kind === 'plane')
        ) {
          const list = kernel.attributes ?? [];
          if (list.length === 0 || !('xs' in output)) return undefined;
          const { xs, ys, members } = output;
          const n = xs.length;
          const out: Record<string, Float64Array> = {};
          for (const a of list) out[a.property] = new Float64Array(n).fill(NaN);
          const fill = (member: number | undefined) => {
            for (let k = 0; k < n; k++) {
              if (member !== undefined && members?.[k] !== member) continue;
              for (const a of list) out[a.property][k] = a.run(xs[k], ys[k], slots);
            }
          };
          if (stage.family) {
            let m = 0;
            eachMember(stage.family, state, () => fill(m++));
          } else fill(undefined);
          return out;
        }
        if (stage.kind !== 'cpu-sample-sweep') return undefined;
        // A sweep's samples depend on the slots alone: run it again on
        // the trial slots, keeping the evaluator's counts and reports.
        const runsBefore = runs[stageId];
        // The samples kept for the evaluator's own slots, not the trial's (ticket 2753).
        const restore = [sweepRunner.keep(stageId), outcomes.keep(stageId)];
        const ran = this.run([stageId], view);
        runs[stageId] = runsBefore;
        for (const putBack of restore) putBack();
        const again = ran.sets[stageId] ?? ran.drawings[stageId];
        if (!again?.attributes) return undefined;
        const size = (o: typeof output) => ('xs' in o ? o.xs.length : o.count);
        return size(again) === size(output) ? again.attributes : undefined;
      } finally {
        slots.set(saved);
      }
    },
    list: (cellId, property) => displays.list(cellId, property),
    setUniform(symbol, value) {
      value = state.clamp(symbol, value);
      if (held.has(symbol)) held.set(symbol, value);
      return state.set(symbol, value) ? triggered({ kind: 'uniform', symbol }) : [];
    },
    editable(cellId) {
      const entry = plan.editables?.[cellId];
      if (!entry) return undefined;
      const numbers = entry.numbers.map(
        n => state.ofSymbol(n.symbol) ?? held.get(n.symbol) ?? n.default
      );
      return editableFromNumbers(entry.type, numbers, texts);
    },
    setEditable(cellId, value) {
      const entry = plan.editables?.[cellId];
      if (!entry)
        throw new RangeError(`setEditable: the cell ${JSON.stringify(cellId)} is not live`);
      const problem = editableValueProblem(entry, value);
      if (problem !== undefined) throw new TypeError(`setEditable: ${problem}`);
      const numbers = editableNumbers(entry.type, value, text => textIndex(texts, text));
      const stages = new Set<StageId>();
      entry.numbers.forEach((n, k) => {
        const v = state.clamp(n.symbol, numbers[k]);
        held.set(n.symbol, v);
        if (state.set(n.symbol, v)) {
          for (const id of triggered({ kind: 'uniform', symbol: n.symbol })) stages.add(id);
        }
      });
      return plan.stages.filter(s => stages.has(s.id)).map(s => s.id);
    },
    setFit(cellId, index, range) {
      const fit = plan.fits?.[cellId]?.find(f => f.index === index);
      if (!fit) return [];
      if (range.m !== undefined && fit.slots.m !== undefined && !(range.m > 0)) {
        if (!Number.isNaN(range.m)) {
          throw new RangeError(`setFit: centered's m must be above 0, not ${range.m}`);
        }
      }
      const changed: SymbolId[] = [];
      for (const end of ['lo', 'hi', 'm'] as const) {
        const slot = fit.slots[end];
        const v = range[end];
        if (slot === undefined || v === undefined || Number.isNaN(v)) continue;
        const source = slotSource.get(slot);
        if (source?.kind !== 'fit') continue;
        if (state.write(slot, v)) changed.push(source.symbol);
      }
      const stages = new Set(changed.flatMap(symbol => triggered({ kind: 'uniform', symbol })));
      return plan.stages.filter(s => stages.has(s.id)).map(s => s.id);
    },
    fitEnds(cellId, index) {
      const fit = plan.fits?.[cellId]?.find(f => f.index === index);
      return fit ? fitEndsNow(fit, state) : undefined;
    },
    slotsAt(values, want) {
      const trial = slots.slice();
      for (const [symbol, v] of values) {
        state.set(symbol, state.clamp(symbol, v), trial);
      }
      for (const stage of plan.stages) {
        const kernel = kernels[stage.id];
        if (stage.kind !== 'cpu-uniforms' || kernel?.kind !== 'uniforms') continue;
        if (options.steps) options.steps.left = STAGE_STEPS_MAX;
        uniformsRunner.runOn(stage, kernel, trial, want);
      }
      return trial;
    },
    fieldValue(cellId, x, y) {
      const stage = plan.stages.find(s => s.kind === 'gpu-field' && s.cellId === cellId);
      const kernel = stage && kernels[stage.id];
      if (kernel?.kind !== 'field') return undefined;
      const out = new Float64Array([NaN, NaN]);
      kernel.run(x, y, slots, out);
      return [out[0], out[1]];
    },
    onView(axes) {
      return triggered({ kind: 'view', axes });
    },
    onViewChange(view) {
      return plan.stages.filter(s => outgrown(s, view)).map(s => s.id);
    },
    onViewRest(view) {
      return plan.stages.filter(s => sampledElsewhere(s, view)).map(s => s.id);
    },
    onFrame(time) {
      if (timeSymbol !== undefined) state.set(timeSymbol, time);
      return triggered({ kind: 'frame' });
    },
    run(stageIds, view) {
      const wanted = [...new Set(stageIds)]
        .filter(id => byId.has(id))
        .sort((a, b) => order.get(a)! - order.get(b)!);
      const curves: Record<StageId, CurveOutput> = {};
      const contours: Record<StageId, ContourOutput> = {};
      const fields: Record<StageId, FieldOutput> = {};
      const bakes: Record<StageId, BakeOutput> = {};
      const sets: Record<StageId, SetOutput> = {};
      const drawings: Record<StageId, DrawingOutput> = {};
      const ran: StageId[] = [];
      const counter = options.steps;
      for (const id of wanted) {
        const stage = byId.get(id)!;
        if (stage.kind === 'gpu-field' || stage.kind === 'gpu-shader') {
          const layout = options.layouts?.[id];
          fields[id] = {
            cellId: stage.cellId,
            ...(layout && layout.fields.length > 0 ? { uniforms: packUniforms(id, layout) } : {}),
          };
          continue;
        }
        if (counter) startCounting(counter);
        const result = runStage(stage, view);
        if (result && !result.trial) {
          runs[id]++;
          ran.push(id);
        }
        const where = sweepRunner.beyond(id, counter?.beyond);
        if (counter?.longest !== undefined) {
          // Cut short, it keeps nothing for the next run to go on from.
          sweepRunner.forget(id);
          if (stage.kind === 'cpu-uniforms') uniformsRunner.forget();
        }
        const drawn = outcomes.settle(id, result, counter, where);
        if (drawn?.curve) curves[id] = drawn.curve;
        if (drawn?.contour) contours[id] = drawn.contour;
        if (drawn?.bake) bakes[id] = drawn.bake;
        if (drawn?.set) sets[id] = drawn.set;
        if (drawn?.drawing) drawings[id] = withLiveTexts(drawn.drawing);
      }
      return { curves, contours, fields, bakes, sets, drawings, ran };
    },
    record(id) {
      return plainCopy(Object.assign({}, ...keepers.map(k => k.record(id))) as StageRecord);
    },
    adopt(id, record) {
      if (!byId.has(id)) throw new RangeError(`evaluator: no stage ${id}`);
      const own = plainCopy(record);
      for (const k of keepers) k.adopt(id, own);
    },
    load(values) {
      if (values.length !== slots.length) {
        throw new RangeError(
          `evaluator: ${values.length} slot values for a layout of ${slots.length}`
        );
      }
      slots.set(values);
      uniformsRunner.forget();
    },
    packUniforms,
  };
}

/** A deep copy of plain data: arrays and plain objects, numbers kept bit for bit (`NaN`, `-0`, `Infinity`). */
function plainCopy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(plainCopy) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = plainCopy(v);
    return out as T;
  }
  return value;
}
