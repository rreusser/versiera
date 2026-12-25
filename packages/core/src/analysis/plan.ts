/**
 * The plan (docs/compiler.md §2.10, ADR D29): what `stage` produces and
 * codegen (ticket 0055) consumes. Plain data only — arrays, records,
 * strings, numbers and booleans; no `Map`, `Set`, functions or IR nodes —
 * so `JSON.parse(JSON.stringify(plan))` deep-equals `plan`.
 */

import type { FieldGradient } from './field-gradient.js';
import type { CellDrawing, PointExpr } from './drawable.js';
import type { DrawingKind } from './drawings.js';
import type { ColorTree } from '../color/tree.js';
import type { ColorScheme, HostName, SourceRange, ThemeValues } from './input.js';
import type { HoleTexts, NodeId, Origin } from './ir.js';
import type { Rate } from './rate.js';
import type { Target } from './capability.js';
import type { FitEnd, Scalar, SymbolId } from './symbols.js';
import type { ValueType } from './type.js';
import type { EditableType } from './editable.js';

/** 's0', 's1', … in plan order. */
export type StageId = string;

/** 'u_a', 'u_time', 'u_d0' (derived). */
export type SlotId = string;

/**
 * One uniform-rate value the runtime holds. CPU stages read it as an
 * argument, GPU stages through the uniform struct (§5).
 */
export type UniformSlot =
  | {
      id: SlotId;
      type: 'real' | 'complex';
      /**
       * `min`/`max` are the slider's range: the type phase and codegen
       * assume the value stays inside it, so the evaluator clamps to it
       * (ticket 0302). An end is absent where the range has none: an
       * editable number with no `slider` (D60 E2, ticket 2375).
       */
      source: { kind: 'slider'; symbol: SymbolId; default: number; min?: number; max?: number };
    }
  | { id: SlotId; type: 'real'; source: { kind: 'host'; name: HostName; symbol: SymbolId } }
  /**
   * A fitted number (D40 C11, ticket 1982): end `end` of fit `index` of the
   * drawing `cellId` (`Plan.fits`). The viewer writes it after measuring
   * the range (`Evaluator.setFit`); it starts at `lo` 0, `hi` 1, `m` 1.
   *
   * With `value`, a pinned end (ticket 2060): an end or center written as
   * a number, held in a slot so that editing it builds no shader (D40
   * C6). The slot holds `value`, and the viewer never writes it: it is
   * not in its `FitPlan.slots`.
   */
  | {
      id: SlotId;
      type: 'real';
      source: {
        kind: 'fit';
        cellId: string;
        index: number;
        end: FitEnd;
        symbol: SymbolId;
        value?: number;
      };
    }
  | {
      id: SlotId;
      type: 'real' | 'complex';
      /**
       * `reads`: the sliders and host values the slot is computed from,
       * sorted (ticket 0720: a computed point coordinate drags the
       * sliders it reads).
       */
      source: { kind: 'derived'; stage: StageId; node: NodeId; reads: readonly SymbolId[] };
    }
  /**
   * A family's parameter (ticket 1346): the stage that draws the family
   * writes it once per member, before it runs its kernels for that member.
   */
  | { id: SlotId; type: 'real'; source: { kind: 'member'; symbol: SymbolId } };

/**
 * A family (ticket 1346): a curve or contour stage run once per member,
 * every member's slots written first. The last binding varies fastest.
 */
export interface FamilyPlan {
  bindings: readonly (
    | { kind: 'stepped'; slot: SlotId; start: ValuePlan; end: ValuePlan; step: ValuePlan }
    | { kind: 'listed'; slots: readonly SlotId[]; rows: readonly (readonly ValuePlan[])[] }
  )[];
}

/**
 * What re-runs a stage: the one invalidation taxonomy for the plan and
 * the reconciler (§4). A structural change (an edited definition) is not
 * a trigger: it builds a new plan.
 */
export type Trigger =
  /** `setValue` on a slider, or a host value changed. */
  | { kind: 'uniform'; symbols: readonly SymbolId[] }
  /** The visible range of these axes changed. */
  | { kind: 'view'; axes: readonly SymbolId[] }
  /** Every animation frame (only when `time` is read). */
  | { kind: 'frame' };

export type TriggerKind = Trigger['kind'];

export type Stage =
  | {
      kind: 'cpu-uniforms';
      id: StageId;
      /** Derived slots this stage computes, in dependency order. */
      computes: readonly { slot: SlotId; expr: NodeId }[];
      reads: readonly SlotId[];
      triggers: readonly Trigger[];
    }
  | {
      kind: 'cpu-sample-curve';
      id: StageId;
      cellId: string;
      independent: SymbolId;
      dependent: SymbolId;
      expr: NodeId;
      /**
       * Display properties that vary along the curve (ticket 0065), each
       * a function of `independent` computed at every sample, in the same
       * run as the points (`CurveOutput.attributes`). Absent when none.
       */
      attributes?: readonly { property: string; expr: NodeId }[];
      /**
       * A condition (`display.omit`, D36 §3; ticket 0487) folded into the
       * root after the realness test: where it is true the sample is the
       * not-drawn marker (`NaN`). It reads the drawn point: `independent` at the sample and `dependent` at the drawn value.
       * Absent when the cell has none, or it is constant or uniform.
       */
      omit?: NodeId;
      /**
       * Bounds on `independent` outside which `omit` leaves every sample
       * out (`x < 0 || x > pi`, ticket 2180): the sampler samples only
       * past the largest of `lo` and the smallest of `hi`, and still clips
       * at `omit`'s edge. Absent when `omit` bounds nothing.
       */
      keep?: { lo: readonly ValuePlan[]; hi: readonly ValuePlan[] };
      /**
       * The value is `m * t + b` in `independent`, whatever the sliders
       * (ticket 1400, `straight.ts`), and nothing else varies along the
       * curve: the sampler draws it from a few points. Absent otherwise.
       */
      straight?: true;
      /**
       * D45 B8 (ticket 1067): the value's roots (here `expr`) whose
       * missing last values are lifted into the omit kernel: the stage
       * computes each as though a missing value were its pick's other
       * member (`liftOf` in lift.ts), and leaves a sample out where the
       * root has no value, so the curve ends on the conditions' exact
       * edge, as for `omit`. Another cell that reads the value sees it
       * unchanged. Absent when none.
       */
      lifted?: readonly NodeId[];
      /**
       * The cell's screen symbols, horizontal first, when its
       * `display.axes` makes them differ from `Plan.axes` (D33 §2). The
       * evaluator reads each symbol's range from the view axis in the
       * same screen direction (`stageScreen`). Absent: `Plan.axes`.
       */
      screen?: readonly SymbolId[];
      /** What the curve and its attributes read. */
      reads: readonly SlotId[];
      /** Drawn once per member of a family (ticket 1346). */
      family?: FamilyPlan;
      output: { kind: 'curve-points' };
      triggers: readonly Trigger[];
    }
  | {
      /**
       * An implicit curve (ticket 0073): the zero set of `expr` (the
       * drawable's synthesized `left − right`) over the plane of `axes`,
       * contoured on the CPU by marching squares with pole rejection
       * (`evaluator/contour.ts`). Sliders are arguments, so a slider step
       * re-contours without recompiling.
       */
      kind: 'cpu-contour';
      id: StageId;
      cellId: string;
      /**
       * `[horizontal, vertical]`: the kernel's first and second argument,
       * the cell's screen symbols (D33 §2).
       */
      axes: readonly [SymbolId, SymbolId];
      expr: NodeId;
      /**
       * Display properties that vary over the curve (ticket 0400), each a
       * function of `axes` computed at every contour vertex in the same
       * run (`ContourOutput.attributes`). Absent when none.
       */
      attributes?: readonly { property: string; expr: NodeId }[];
      /**
       * A condition (`display.omit`, D36 §3; ticket 0487) folded into the
       * root after the realness test: where it is true the sample is the
       * not-drawn marker (`NaN`). It reads the drawn point: `axes` at the grid corner.
       * Absent when the cell has none, or it is constant or uniform.
       */
      omit?: NodeId;
      /**
       * D45 B8 (ticket 1067): the value's roots (the sides `left` and `right`) whose
       * missing last values are lifted into the omit kernel: the stage
       * computes each as though a missing value were its pick's other
       * member (`liftOf` in lift.ts), and leaves a sample out where the
       * root has no value, so the curve ends on the conditions' exact
       * edge, as for `omit`. Another cell that reads the value sees it
       * unchanged. Absent when none.
       */
      lifted?: readonly NodeId[];
      reads: readonly SlotId[];
      /** Drawn once per member of a family (ticket 1346). */
      family?: FamilyPlan;
      /**
       * One side of a region's boundary (ticket 2787): a value that is not
       * a number is the side not holding, a zero it touches without
       * crossing is no edge, and with `jumps` it may change with no zero.
       * `expr` may be a condition, which changes there. Drawn only where
       * the region's layer asks.
       */
      edge?: { jumps: boolean };
      output: { kind: 'contour-segments' };
      triggers: readonly Trigger[];
    }
  | {
      /**
       * A lookup table (ticket 0059): a field's per-sample subtree that has
       * no WGSL implementation but depends on one axis, evaluated on the CPU
       * over a window around that axis's visible range and sampled by the
       * field's shader with linear interpolation (§2.10 step 4). Real only.
       */
      kind: 'cpu-bake-1d';
      id: StageId;
      cellId: string;
      axis: SymbolId;
      /**
       * The cell's screen symbols, horizontal first, when its
       * `display.axes` makes them differ from `Plan.axes` (D33 §2). The
       * evaluator reads each symbol's range from the view axis in the
       * same screen direction (`stageScreen`). Absent: `Plan.axes`.
       */
      screen?: readonly SymbolId[];
      /** The baked subtree: maximal, sample-rate over `axis` alone, `js`-capable. */
      expr: NodeId;
      reads: readonly SlotId[];
      /**
       * `binding` names the texture in the field's module (`t_s0`);
       * `resolution` is the sample count when the view gives no pixel size
       * (with one, the evaluator ties it to the plot's width).
       */
      output: { kind: 'texture-1d'; binding: string; resolution: number };
      /** `view` on `axis` and `uniform` on what it reads: a pan across the other axis does not re-bake. */
      triggers: readonly Trigger[];
    }
  | {
      kind: 'gpu-field';
      id: StageId;
      cellId: string;
      /**
       * A scalar field, a domain coloring, or a condition whose region is
       * filled (ticket 1005): `StageCode.region` has what its edge needs.
       */
      valueType: 'real' | 'complex' | 'boolean';
      expr: NodeId;
      /**
       * A scalar field's partial derivatives along the screen's two axes,
       * which the module computes with the value (`StageCode.gradient`), or
       * why it has none (ticket 1002). Absent unless
       * `options.fieldGradients` asks.
       */
      gradient?: FieldGradient;
      /**
       * The uniform struct's fields: exactly the slots this stage reads, in
       * layout order (§5). Slots read only inside a baked subtree are the
       * bake's, not the field's.
       */
      uniforms: readonly SlotId[];
      /** The lookup tables it samples, one per `cpu-bake-1d` stage (ticket 0059). */
      textures: readonly { binding: string; from: StageId; axis: SymbolId }[];
      /**
       * Display properties that vary per pixel (ticket 0400): each a real
       * function of the screen, emitted into the field's module as a
       * second entry (`StageCode.attributes`) that reads the same
       * uniforms. Absent when none.
       */
      attributes?: readonly { property: string; expr: NodeId }[];
      /**
       * A condition (`display.omit`, D36 §3; ticket 0488) on the pixel's
       * point, emitted into the field's module as `versiera_field_omit(p)`
       * beside the attributes, and folded into the entry's root after the
       * realness test: where it is true the pixel is the not-drawn marker
       * (`vec2(marker, 0)` for a complex field). Absent when the cell has
       * none, or it is constant or uniform.
       */
      omit?: NodeId;
      /**
       * The cell's screen symbols, horizontal first, when its
       * `display.axes` makes them differ from `Plan.axes` (D33 §2). The
       * evaluator reads each symbol's range from the view axis in the
       * same screen direction (`stageScreen`). Absent: `Plan.axes`.
       */
      screen?: readonly SymbolId[];
      /** What forces a redraw. */
      triggers: readonly Trigger[];
    }
  | {
      /**
       * A shader cell (D31 §3): the cell's WGSL in a fixed prelude, its
       * `u.<name>` references as the `Inputs` struct at `@group(1)`.
       */
      kind: 'gpu-shader';
      id: StageId;
      cellId: string;
      /** The cell's WGSL as written, declaring `mainImage` (D31 §1): the decoded `shader` string. */
      source: string;
      /** The `Inputs` struct's fields in layout order (D31 §2). */
      inputs: readonly ShaderInput[];
      /** The slots the inputs read, sorted. */
      uniforms: readonly SlotId[];
      /** `uniform` on what the slots read, `view` on both axes, `frame` with `u.time`. */
      triggers: readonly Trigger[];
    }
  | {
      /**
       * A set-builder (D53 §3): evaluates `element` over the set's
       * parameters. Continuous ones are sampled over their range (ticket
       * 0071's adaptive sampler, `SWEEP_FALLBACK_SAMPLES` without it);
       * stepped ones take their fixed grid. A parameter's range does not
       * move with the view, so the only triggers are `uniform` (and
       * `frame` with `time`): pan and zoom never re-sample.
       */
      kind: 'cpu-sample-sweep';
      id: StageId;
      cellId: string;
      /** The set's element; for a set of drawings, the first drawing's first position. */
      element: PointExpr;
      /**
       * A collection of drawings (D54 §1) or `polygon(S)`'s vertices: what one
       * element is. The kernel then writes every component of it
       * (`sweepComponents`), not just `element`. Absent for points.
       */
      drawing?: SweepDrawing;
      /** In the order written; the kernel takes their values in this order. */
      parameters: readonly SweepParameter[];
      output: SweepOutput;
      /**
       * `flow(F, p, t)` (D46 V2–V7, ticket 1071): `element` is the start,
       * and the evaluator integrates the field from it instead of
       * evaluating the element along the time. `curves` output draws each
       * trajectory over the time parameter's range; `points` gives the
       * state at each stepped time, or at the one time of `flow.time`.
       */
      flow?: FlowPlan;
      /**
       * Display properties computed per element (tickets 0540, 0581): a
       * stepped point set's per point, a set of drawings' per drawing,
       * each a real function of the parameters, compiled as its own
       * kernel (`StageCode.attributes`). Absent when none.
       */
      attributes?: readonly { property: string; expr: NodeId }[];
      /** A fill that varies across each drawing (ticket 2547). Absent when none. */
      fill?: PixelFillPlan;
      /**
       * A condition (`display.omit`, D36 §3; ticket 0487) folded into the
       * root after the realness test: where it is true the sample is the
       * not-drawn marker (`NaN`). It reads the drawn point: the cell's screen symbols at the element's coordinates, and the parameters.
       * Absent when the cell has none, or it is constant or uniform.
       */
      omit?: NodeId;
      /**
       * D45 B8 (ticket 1067): the value's roots (`sweepComponents`, drawn as lines only) whose
       * missing last values are lifted into the omit kernel: the stage
       * computes each as though a missing value were its pick's other
       * member (`liftOf` in lift.ts), and leaves a sample out where the
       * root has no value, so the curve ends on the conditions' exact
       * edge, as for `omit`. Another cell that reads the value sees it
       * unchanged. Absent when none.
       */
      lifted?: readonly NodeId[];
      /**
       * `{ r : 0 <= t <= 1, r in roots(z^2 + t) }` (ticket 2564): the
       * stepped parameters that run over the members of a set in no
       * order, and the members to follow along the curves' interval.
       * `curves` output only. Absent when none.
       */
      follow?: readonly SweepFollow[];

      reads: readonly SlotId[];
      triggers: readonly Trigger[];
    }
  | {
      /**
       * A point, or a finite point set (D54 §1, ticket 0077): each
       * coordinate a folded constant or a uniform slot, in the order
       * written. Nothing to compile: the evaluator reads the values, so a
       * slider moves the points with no new plan. Derived slots come
       * from the `cpu-uniforms` stage, which runs first. Triggers:
       * `uniform` on what the points read (and `frame` with `time`).
       */
      kind: 'cpu-points';
      id: StageId;
      cellId: string;
      points: readonly PointPlan[];
      /**
       * A condition (`display.omit`, D36; ticket 0487) on the drawn point,
       * in the cell's screen symbols: where it is true the point is left
       * out. Codegen gives the stage a plane kernel for it, `(x, y, u)`,
       * 1 where true. Absent when the cell has none, or it is constant or
       * uniform.
       */
      omit?: NodeId;
      reads: readonly SlotId[];
      triggers: readonly Trigger[];
    }
  | {
      /**
       * A drawing, or a finite set of drawings of one kind (ticket 0465;
       * a list of several kinds is one stage per kind, ticket 1374): each
       * argument a folded constant or a uniform slot,
       * as `cpu-points`. Nothing to compile: a slider moves the drawing
       * with no new plan, and only this stage (after `cpu-uniforms`, for
       * a derived slot) re-runs. Triggers: `uniform` on what the
       * arguments read (and `frame` with `time`).
       */
      kind: 'cpu-drawings';
      id: StageId;
      cellId: string;
      drawing: DrawingKind;
      /** One per drawing, in the order written. */
      items: readonly DrawingPlan[];
      /** A fill that varies across each drawing (ticket 2547). Absent when none. */
      fill?: PixelFillPlan;
      reads: readonly SlotId[];
      triggers: readonly Trigger[];
    };

/**
 * A fill computed per pixel in its shader (ticket 2547): `polygon-fill-color`
 * or `-opacity` that reads the plane. Codegen gives it a WGSL module
 * (`CompiledPlan.fills`).
 */
export interface PixelFillPlan {
  /** The properties, `polygon-fill-color` and `-opacity` or both. */
  properties: readonly string[];
  /** Their real numbers: an opacity's, or a color's leaves `<property>_<k>`. */
  attributes: readonly { property: string; expr: NodeId }[];
  /**
   * What the set's names give each drawing (`pixelCut`): `attribute` names
   * the column of the stage's attributes that holds it.
   */
  inputs: readonly { attribute: string; expr: NodeId }[];
  /** The slots they read. */
  uniforms: readonly SlotId[];
  /** The cell's screen symbols, where they are not the view's (D33 §2). */
  screen?: readonly SymbolId[];
}

/**
 * One drawing's arguments (D34 §2), by slot, in argument order; the
 * layout `DrawingExpr` documents. Flattened for a renderer: each
 * position as two numbers (x, y, or re, im), then each real.
 */
export interface DrawingPlan {
  /** `text`, `tex`: the content as written. */
  content?: string;
  /** `text`, `tex` with `${…}` placeholders (ticket 0469): the literal text around them. */
  parts?: readonly string[];
  /** The placeholders' values, flattened last, two numbers each (re, im). */
  holes?: readonly ValuePlan[];
  /** Per placeholder, the texts its value is an index into, or null (ticket 2539). */
  texts?: HoleTexts;
  positions: readonly PointPlan[];
  reals: readonly ValuePlan[];
  /** As `SweepDrawing.padded`. */
  padded?: true;
}

/** What one element of a sweep over drawings is (D54 §1): the `DrawingExpr` of its one call. */
export interface SweepDrawing {
  kind: DrawingKind;
  content?: string;
  /** With `${…}` placeholders (ticket 0469): the literal text around them. */
  parts?: readonly string[];
  /** The placeholders, written last per element as two numbers (re, im). */
  holes?: readonly NodeId[];
  /** As `DrawingPlan.texts`. */
  texts?: HoleTexts;
  positions: readonly PointExpr[];
  reals: readonly NodeId[];
  /** The last vertices of a polygon's ring may be past the end of a shorter list (`NaN`). */
  padded?: true;
}

/** One value a sweep kernel computes per element: a complex one writes two outputs. */
export interface SweepComponent {
  node: NodeId;
  as: 'complex' | 'real';
}

/**
 * The values a sweep kernel writes per element, in order: for points the
 * element's two coordinates; for drawings each position's two (a
 * complex one as re, im) and then each real. `complex` nodes write two
 * outputs, `real` ones one.
 */
export function sweepComponents(
  stage: Pick<Extract<Stage, { kind: 'cpu-sample-sweep' }>, 'element' | 'drawing'>
): SweepComponent[] {
  const point = (e: PointExpr): SweepComponent[] =>
    'complex' in e
      ? [{ node: e.complex, as: 'complex' }]
      : [
          { node: e.x, as: 'real' },
          { node: e.y, as: 'real' },
        ];
  if (!stage.drawing) return point(stage.element);
  return [
    ...stage.drawing.positions.flatMap(point),
    ...stage.drawing.reals.map(node => ({ node, as: 'real' as const })),
    // A placeholder (ticket 0469) is real or complex: always two numbers.
    ...(stage.drawing.holes ?? []).map(node => ({ node, as: 'complex' as const })),
  ];
}

/** How many numbers a sweep kernel writes per element (`sweepComponents`). */
export function sweepStride(
  stage: Pick<Extract<Stage, { kind: 'cpu-sample-sweep' }>, 'element' | 'drawing'>
): number {
  return sweepComponents(stage).reduce((n, c) => n + (c.as === 'complex' ? 2 : 1), 0);
}

/**
 * A sweep's flow (D46, ticket 1071). Codegen gives it a field kernel
 * (`StageCode.flow`) over `[...state, ...parameters]`: the moving state
 * first, then the stage's parameters, the time parameter (if any) at the
 * running time. It writes one real per component of `field`.
 */
export interface FlowPlan {
  /** The field's components, one per `state` symbol, in its order. */
  field: readonly NodeId[];
  /** The moving state's `bound` symbols, one per component. */
  state: readonly SymbolId[];
  /** The time: one of the stage's parameters, or one value for the whole cell. */
  time: { parameter: SymbolId } | { value: ValuePlan };
  /**
   * The whole start (ticket 1347), when the state does not have two
   * components: a kernel of its own (`StageCode.begin`) over the stage's
   * parameters. Absent: the stage's element is the start.
   */
  begin?: readonly NodeId[];
  /**
   * What is drawn of the state (ticket 1347), when it is not the state
   * itself: a kernel (`StageCode.project`) over `[...state, ...parameters]`,
   * as the field's, writing a point.
   */
  project?: readonly NodeId[];
  /** The drawn point reads the time: the *at rest* stop (D46 V4) does not apply. */
  restless?: true;
}

/**
 * A stepped parameter that runs over a set's members, whose order changes
 * along the curve (ticket 2564). Codegen gives it a kernel
 * (`StageCode.follow`) writing each of `by`, a member at the parameter, as
 * a complex number; the evaluator joins each curve to the member that
 * continues it (`followMembers`). Each reads only parameters before it.
 */
export interface SweepFollow {
  parameter: SymbolId;
  by: readonly NodeId[];
}

/** A set's parameter in a sweep stage (D53 §3). */
export interface SweepParameter {
  symbol: SymbolId;
  continuous: boolean;
  start: ValuePlan;
  end: ValuePlan;
  step?: ValuePlan;
  /**
   * An open end of an interval clause, `lo < t` or `t < hi` (D53 §3,
   * ticket 1338): the sampler moves its first or last sample inside, so
   * the element is never evaluated at that end. Absent when closed.
   */
  openStart?: true;
  openEnd?: true;
  /** A written-out collection's members, read in turn (ticket 1346). */
  values?: readonly ValuePlan[];
  /**
   * Listed values stepped with the parameter before it (ticket 1347): not
   * a dimension of the product; member `k` of the parameter before it
   * reads member `k` of these. `pairedIndex` finds the one it follows.
   */
  paired?: true;
  /**
   * A stepped parameter's number of values, `a, a+h, …, ≤ b`, when its
   * range is constant; absent when a slider moves it (the evaluator
   * counts it when it runs).
   */
  count?: number;
}

/** What a sweep stage produces. */
export type SweepOutput =
  /** All parameters stepped: one point per element of the product, the last parameter fastest. */
  | { kind: 'points' }
  /** One continuous parameter: one curve in `along` per value of the stepped ones. */
  | { kind: 'curves'; along: SymbolId }
  /**
   * A collection of drawings (D54 §1): one drawing per element of the product
   * (all parameters stepped), the last parameter fastest; each element
   * is `stride` numbers (`sweepComponents`).
   */
  | { kind: 'drawings'; drawing: DrawingKind; stride: number }
  /**
   * `polygon(S)` over a set-builder: the points, in order, are one
   * polygon's vertices. With `sets` (tickets 0973, 1015) the vertex list
   * is longer: each entry is a set-builder, `drawing.positions[at]` its
   * element, its own parameters the next `parameters` of the stage's
   * (the sets' in order); every other position is a single vertex. The
   * vertices are the positions in order, each set standing for its points.
   * With `polygons` (a set of `polygon(S)`, ticket 2500) the first
   * `polygons` parameters are the set's: one polygon per element of their
   * product, its vertices the points of the parameters after them.
   */
  | {
      kind: 'vertices';
      sets?: readonly { at: number; parameters: number }[];
      polygons?: number;
    }
  /**
   * Two continuous parameters (D54 §1, ticket 1356): a filled region, the
   * image of the parameter rectangle, sampled on a lattice of it.
   */
  | { kind: 'region'; along: readonly [SymbolId, SymbolId] };

/** Samples per curve when the adaptive sampler is not used (ticket 0076, N ≈ 2048). */
export const SWEEP_FALLBACK_SAMPLES = 2048;

/**
 * A value read by a point or by a set's range: folded, or held
 * in a uniform slot that `setValue` updates with no new plan.
 */
export type ValuePlan =
  | { kind: 'constant'; value: number | { re: number; im: number } }
  | { kind: 'slot'; slot: SlotId };

/** A point of a `point` or a finite `point-set` (D52 §3): two coordinates or one complex value. */
export type PointPlan = { x: ValuePlan; y: ValuePlan } | { complex: ValuePlan };

/**
 * One field of a shader stage's `Inputs` struct (D31 §2), named after
 * the user's name. A constant is a field too, written once per `set`
 * (S2), so turning it into a slider changes neither the text nor the
 * pipeline.
 */
export interface ShaderInput {
  name: string;
  /** Real `f32`, complex `vec2f`, boolean `u32` (0 or 1). */
  type: 'f32' | 'vec2f' | 'u32';
  value: { kind: 'slot'; slot: SlotId } | { kind: 'constant'; value: Scalar };
}

export type StageKind = Stage['kind'];

/**
 * An expression-valued display property's value (ticket 0063): folded
 * to a number, or held in a uniform slot that `setValue` updates
 * (derived slots by the `cpu-uniforms` stage). `sample` (ticket 0065):
 * it varies along a curve, and the curve's `cpu-sample-curve` stage
 * computes it at every sample, as the attribute named after the property.
 */
export type DisplayValuePlan =
  | { kind: 'constant'; value: number }
  | {
      kind: 'slot';
      slot: SlotId;
      /**
       * The sliders and host values the slot reads, sorted, for a message
       * about its current value (D38 §3, ticket 0520: "`opacity` is not
       * real at a = −0.5"). Absent when it reads none.
       */
      reads?: readonly SymbolId[];
    }
  | { kind: 'sample'; stage: StageId }
  /**
   * A property that takes a list of numbers (D58 P9, ticket 2272): each
   * member folded or held in a uniform slot, as a number property is.
   */
  | { kind: 'list'; items: readonly ListMemberPlan[] }
  /**
   * A color property (D40 C1, C6, C10; ticket 1311): a tree of color
   * functions whose leaves say where each number comes from. Ticket 1974
   * computes its color.
   */
  | {
      kind: 'color';
      tree: ColorTree<ColorLeafPlan>;
      /** The fastest-changing leaf: what the color as a whole is. */
      rate: 'constant' | 'uniform' | 'sample';
      /** The drawing's stage, when `rate` is `sample`. */
      stage?: StageId;
      /** The fits it reads (D40 C11, ticket 1982): indices into `Plan.fits[cellId]`. */
      fits?: readonly number[];
      /**
       * Planned from the drawing's default color (`CellInput.colorDefaults`,
       * D40 C12, ticket 2062), not from the definition's text.
       */
      default?: true;
    };

/** One member of a planned display list (ticket 2272). */
export type ListMemberPlan =
  | { kind: 'constant'; value: number }
  | { kind: 'slot'; slot: SlotId; reads?: readonly SymbolId[] };

/**
 * One real input of a planned color (ticket 1311), planned as a number
 * display property is: folded to a constant, a uniform slot, or one more
 * attribute of the drawing's stage, named `<property>_<k>` after the
 * leaf's place `k` in `colorLeaves` (`color_0`, `color_1`, …).
 */
export type ColorLeafPlan =
  | { kind: 'constant'; value: number }
  | { kind: 'slot'; slot: SlotId; reads?: readonly SymbolId[] }
  /** Computed per sample by the drawing's stage, as its attribute `attribute`. */
  | { kind: 'sample'; attribute: string };

/**
 * A fitted call of a drawing (D40 C11, ticket 1982): `normalize(v)`,
 * `normalize(v, lo, hi)`, `centered(v)` or `centered(v, c)`. The analysis
 * lowered the call to arithmetic over the fit's slots; this says what the
 * viewer measures and where it writes the result. `normalize`'s range is
 * the least and greatest argument over the samples shown; `centered`'s
 * `m` the greatest `|v - c|`.
 */
export interface FitPlan {
  /** Its place in the drawing's list, shared by every call with the same kind, argument and ends. */
  index: number;
  kind: 'normalize' | 'centered';
  /**
   * What is measured: per sample, the drawing's attribute `fit_<index>`;
   * or a constant or a slot, when it is the same everywhere on the drawing.
   */
  argument: ColorLeafPlan;
  /** normalize: each end as written, or `'auto'` (fitted). */
  lo?: ColorLeafPlan | 'auto';
  hi?: ColorLeafPlan | 'auto';
  /** centered: the center; absent means 0. */
  center?: ColorLeafPlan;
  /** The slots the viewer writes the fitted numbers into: one per fitted end. */
  slots: { lo?: SlotId; hi?: SlotId; m?: SlotId };
  /**
   * D65 F6: the fit that measures this one's `'auto'` ends, whose slots
   * they are: `normalize(v, 0, @max(v))` reads the one range of `v`. It is
   * measured there, not here. Absent otherwise.
   */
  of?: number;
  /**
   * A `normalize` or `centered` call scales by exactly this range, so a
   * legend may stand for it. Absent where only `@min` or `@max` reads it.
   */
  scales?: true;
  /** The argument as written. */
  text: string;
  /** The call as written, `normalize(v)` (ticket 2068, for a message). */
  call?: string;
  /**
   * The argument is the drawing's `value` itself (D40 C5, ticket 1316):
   * its root reads `drawnValueId(cellId)`. A scalar field's legend is a
   * bar over this fit's range only then. Absent otherwise.
   */
  ofValue?: true;
}

export interface CellPlan {
  cellId: string;
  drawing: CellDrawing;
  /** Stages that produce this cell's picture, in run order. Empty when nothing is drawn. */
  stages: readonly StageId[];
  /**
   * ADR D30 §7 (ticket 0497): the uniform slots computed in ℝ⊥ that the
   * drawing reads through ℝ⊥ nodes only. When one holds `NaN`, every
   * sample is `NaN` and the drawing is empty. Absent when there are none.
   */
  emptiedBy?: readonly EmptiedBy[];
  /**
   * D53 §2 (ticket 1948): the steps of the sums and products the drawing
   * reads that are not known to be nonzero when the cell is planned, each
   * a slot or a constant 0. Where one is 0 the sum never reaches its end,
   * and the evaluator reports it. Absent when there are none.
   */
  reduceSteps?: readonly ValuePlan[];
  /**
   * D50 F6 (ticket 1301): one of the cell's stages reads the window, through
   * `view(u, v)`, a name, a function or a list, so a pan or zoom re-runs it.
   * The plot leaves such a cell out of auto-fit: fitting the window to a
   * drawing placed by the window would grow it without end. Absent otherwise.
   */
  anchored?: true;
  /**
   * Lists paired by position (D53 §7) whose lengths follow sliders
   * (ticket 1382). Where the lengths differ nothing is drawn, and the
   * evaluator reports them at the current slot values. Absent otherwise.
   */
  pairedLengths?: PairedLengthsPlan;
}

/** Paired lists' lengths, each a constant or a uniform slot (ticket 1382). */
export interface PairedLengthsPlan {
  /** The cell's value as written: `(L, [1, 2, 3])`. */
  text: string;
  /** Its source range. */
  range?: SourceRange;
  /** Each list, as written, and its length. */
  lists: readonly {
    name: string;
    length: { kind: 'constant'; value: number } | { kind: 'slot'; slot: SlotId };
  }[];
  /** The sliders and host values the lengths read, sorted, for the message. */
  reads: readonly SymbolId[];
}

/** A uniform slot whose `NaN` leaves a drawing with nothing to draw (D30 §7). */
export interface EmptiedBy {
  slot: SlotId;
  /** The innermost calls that can leave their real domain in the slot's value: `sqrt(a)`. */
  sources: readonly string[];
  /** The sliders and host values the slot reads, for the message. */
  reads: readonly SymbolId[];
}

/** A JSON-safe view of an annotated node, for `describe` and diagnostics. */
export interface PlanNode {
  op: string;
  /**
   * The serialized subexpression, for humans: `nodeText`, so at most
   * `NODE_TEXT_LIMIT` characters and a `…` (ticket 0961).
   */
  text: string;
  type: ValueType;
  rate: Rate;
  targets: readonly Target[];
  origin: Origin;
}

/**
 * A value as its numbers (ticket 2826): each a constant or a slot. A
 * complex slot whose value is real by the per-sample test is that number,
 * as a curve draws it (D30 §4); a boolean is 0 or 1.
 */
export type ValueTree = ValuePlan | { kind: 'tuple' | 'list' | 'set'; items: readonly ValueTree[] };

export interface Plan {
  version: 1;
  /** The view's axes, in view order. */
  axes: readonly SymbolId[];
  slots: readonly UniformSlot[];
  /** Topological: a stage appears after the stages it reads. */
  stages: readonly Stage[];
  cells: Readonly<Record<string, CellPlan>>;
  /**
   * Expression-valued display properties (ticket 0063), by cell id, then
   * property name. Only the ones that are valid display values; a bad
   * one is a diagnostic at `['cells', id, 'display', name]`.
   */
  display: Readonly<Record<string, Readonly<Record<string, DisplayValuePlan>>>>;
  /**
   * Every hoisted node (a maximal uniform subtree inside some stage's
   * expression) and the slot that holds its value. Codegen reads a slot
   * wherever its node occurs, instead of the subtree.
   */
  hoisted: Readonly<Record<NodeId, SlotId>>;
  /**
   * Fitted calls by drawing (cell id), in index order (D40 C11, ticket
   * 1982). Absent when there are none.
   */
  fits?: Readonly<Record<string, readonly FitPlan[]>>;
  /**
   * The live cells (D60 E1, ticket 2375), by cell id: a slider, a
   * checkbox, and a cell the caller marked editable. Absent when there
   * are none.
   */
  editables?: Readonly<Record<string, EditablePlan>>;
  /**
   * The texts the editable strings' numbers index (ticket 2391), as
   * written, and those the program compares them with, so `s == 'peak'`
   * is a comparison of two numbers. The evaluator adds each new text
   * after them. Absent when no string is editable.
   */
  texts?: readonly string[];
  /** The value `CompileOptions.value` asks for. Absent when it asks for none, or it is in error. */
  value?: ValueTree;
  /** True when any stage has a `frame` trigger, meaning the plot animates. */
  continuous: boolean;
  /**
   * The color scheme the plan was made for, when a cell reads the host
   * value `colorScheme` (ticket 2076, D62 T2): a constant of the plan, so
   * a viewer plans again when its scheme changes. Absent when no cell
   * reads it.
   */
  colorScheme?: ColorScheme;
  /**
   * The theme's color cycle the plan was made for, when a cell calls
   * `themeColor(n)` (D63 S4): a constant of the plan, like `colorScheme`.
   * Absent when no cell calls it.
   */
  themeColors?: readonly string[];
  /**
   * The theme's values the plan was made for, when a cell reads one or
   * calls `colormap` (D64 M2): constants of the plan, like `colorScheme`.
   */
  theme?: ThemeValues;
  /**
   * Each cell that draws, by id, its position among the cells that draw,
   * from 0: what `@cell` reads (D63 S4), and so the default color's
   * place in the theme's cycle, `themeColor(@cell)` (S7).
   */
  cellOrdinals?: Readonly<Record<string, number>>;
  /** The annotated nodes the stages and drawings refer to, by id. */
  nodes: Readonly<Record<NodeId, PlanNode>>;
  /**
   * The debug option `generalPaths` (D54 §4, ticket 1348): the evaluator
   * draws each collection by its general path.
   */
  general?: true;
}

/**
 * A live cell (D60 E1, ticket 2375): its value's type, and the numbers
 * that hold it, so a caller reads and writes it without parsing
 * (`Evaluator.editable`, `Evaluator.setEditable`).
 *
 * `numbers` are in the value's order, depth first: a real is one; a
 * boolean one, 0 or 1; a string one, its text's index in `Plan.texts`;
 * a complex number its real and then its imaginary part; a tuple each component's numbers in turn; a list or a set each
 * member's numbers in turn, a set's in the order written (ticket 2390).
 * Each is a slider symbol: `setUniform` on it works as on any slider, and
 * a change of value never changes the plan.
 */
export interface EditablePlan {
  /**
   * The name the cell defines; for an editable destructure (ticket
   * 2390), its pattern, `(a, b)`, which names the tuple it reads.
   */
  name: string;
  symbol: SymbolId;
  type: EditableType;
  numbers: readonly EditableNumberPlan[];
}

/** One number of a live value: its slider, its value as written, its range. */
export interface EditableNumberPlan {
  symbol: SymbolId;
  default: number;
  /** The slider's range; an end is absent where there is none. */
  min?: number;
  max?: number;
  step?: number;
}

/** A change to live state: what the runtime asks the plan about (§4). */
export type Change =
  | { kind: 'uniform'; symbol: SymbolId }
  | { kind: 'view'; axes: readonly SymbolId[] }
  | { kind: 'frame' };

/**
 * The stages a change re-runs (or, for a GPU stage, redraws), in plan
 * order. No change ever means "recompile": a structural edit builds a new
 * plan instead.
 */
export function stagesTriggeredBy(plan: Plan, change: Change): readonly StageId[] {
  return plan.stages
    .filter(s =>
      s.triggers.some(t => {
        switch (change.kind) {
          case 'uniform':
            return t.kind === 'uniform' && t.symbols.includes(change.symbol);
          case 'view':
            return t.kind === 'view' && t.axes.some(a => change.axes.includes(a));
          case 'frame':
            return t.kind === 'frame';
        }
      })
    )
    .map(s => s.id);
}

/**
 * A stage's screen symbols, horizontal first (D33 §2): a contour's
 * `axes`, a stage's `screen`, else the view's axes. The view's range in
 * direction `k` is the range of `screen[k]`.
 */
export function stageScreen(stage: Stage, plan: Pick<Plan, 'axes'>): readonly SymbolId[] {
  if (stage.kind === 'cpu-contour') return stage.axes;
  if (
    stage.kind === 'cpu-sample-curve' ||
    stage.kind === 'cpu-bake-1d' ||
    stage.kind === 'gpu-field'
  ) {
    return stage.screen ?? plan.axes;
  }
  return plan.axes;
}

/**
 * The view axis whose range a stage's `symbol` takes (D33 §2): the one in
 * the same screen direction. A symbol not on the stage's screen is its own.
 */
export function viewAxisOf(stage: Stage, plan: Pick<Plan, 'axes'>, symbol: SymbolId): SymbolId {
  const k = stageScreen(stage, plan).indexOf(symbol);
  return k >= 0 && k < plan.axes.length ? plan.axes[k] : symbol;
}

/**
 * For each parameter, the parameter whose position it takes (ticket
 * 1347): itself, or for a `paired` one the nearest one before it that is
 * not paired.
 */
export function pairedIndex(params: readonly { paired?: true }[]): number[] {
  const lead: number[] = [];
  params.forEach((p, i) => lead.push(p.paired && i > 0 ? lead[i - 1] : i));
  return lead;
}
