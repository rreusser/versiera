/**
 * What an evaluator run gives its consumer: one output for each stage
 * that ran, and the record of what it was computed for (D42: both cross
 * from the worker, so all of it is plain data and typed arrays).
 */

import type { DrawingKind } from '../analysis/drawings.js';
import type { HoleTexts } from '../analysis/ir.js';
import type { StageId } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import type { Cut } from './assignments.js';
import type { BrokenPolygons } from './broken-vertices.js';
import type { FlowReport } from './flow-sweep.js';
import type { PlaneWindow, Scale } from './refine-for-view.js';
import type { Grid } from './sample-curve.js';

/** One curve's samples: `xs` along the independent axis, `ys` along the dependent one. */
export interface CurveOutput {
  cellId: string;
  independent: SymbolId;
  dependent: SymbolId;
  /**
   * Strictly increasing. Uniform: a bisected point is added at each domain
   * edge (ticket 0192). Adaptive: refined, with points inserted at breaks
   * and edges.
   */
  xs: Float64Array;
  /** Uniform: non-finite where the expression is undefined (D10). Adaptive: all finite. */
  ys: Float64Array;
  /** Adaptive only: indices into `xs` that start a new line segment. */
  breakBefore?: readonly number[];
  /**
   * Display properties that vary along the curve (ticket 0065), by
   * property name: the value at each of `xs`, computed in the same run.
   * Absent when the stage has none.
   */
  attributes?: Readonly<Record<string, Float64Array>>;
  /**
   * The member of the collection each sample belongs to (D59 P1, ticket
   * 2312), beside `xs`: its index in the collection's order (a product's
   * last parameter fastest), counting the members that were left out.
   * Absent when the curve is not a collection.
   */
  members?: Uint32Array;
  /** Adaptive only: independent values where a break is a pole (ticket 0255); unsorted. */
  poles?: readonly number[];
  /** Adaptive only: the uniform grid the samples refine, for the view's auto-fit. */
  grid?: Grid;
  /** Adaptive only: the independent range sampled (the window). */
  window?: readonly [number, number];
  /** Adaptive only: evaluations of the kernel, grid included. */
  evals?: number;
  /** Adaptive only: evaluations of `display.omit` (ticket 0770), when the cell has one. */
  omitEvals?: number;
}

/** One implicit curve's zero set, as polylines in the plane of `axes`. */
export interface ContourOutput {
  cellId: string;
  /** `[horizontal, vertical]` axis symbols: `xs` lie along the first. */
  axes: readonly [SymbolId, SymbolId];
  xs: Float64Array;
  ys: Float64Array;
  /** Indices into `xs` that start a new polyline. */
  breakBefore: readonly number[];
  /**
   * The stage's display attributes (ticket 0400), by property: one value
   * per vertex, beside `xs` and `ys`. Absent when the stage has none.
   */
  attributes?: Readonly<Record<string, Float64Array>>;
  /**
   * The member of the collection each vertex belongs to (D59 P1, ticket
   * 2312), beside `xs`: its index in the collection's order (a product's
   * last parameter fastest), counting the members that were left out.
   * Absent when the curve is not a collection.
   */
  members?: Uint32Array;
  /** The rectangle contoured: the view, or with `pixels` a window around it. */
  window: { x: readonly [number, number]; y: readonly [number, number] };
  /** Grid cells along each axis. */
  cells: readonly [number, number];
  /** Evaluations of the kernel. */
  evals: number;
  /** Sign changes rejected as poles, jumps or holes. */
  rejected: number;
  /** Grid cells refined where branches may pass between corners (ticket 0331). */
  refinedCells: number;
  /** Evaluations spent refining. */
  refineEvals: number;
  /** Refinement stopped at the view's edge or the budget (see `contourZero`). */
  refineClipped: boolean;
  /** Fine cells holding a root and a pole, marched on a finer lattice (ticket 0370). */
  microCells: number;
  /** Evaluations spent on them. */
  microEvals: number;
  /** Boxes tested with the kernel's `noZero` interval bound; 0 without one. */
  intervalEvals: number;
  /**
   * Every cell in view was refined and only the view drawn (ticket 0432):
   * the curve is dense there, so the contour is redone once the view
   * leaves it.
   */
  dense: boolean;
  /**
   * Dense, and left to the caller to draw per pixel (`ViewRanges.perPixel`):
   * there are no lines.
   */
  left?: boolean;
  /** Evaluations of `display.omit` (ticket 0489), when the cell has one. */
  omitEvals?: number;
  /** Grid nodes in view where the function touches 0 without changing sign (ticket 2178). */
  touches: number;
}

/**
 * One lookup table (ticket 0059): `values[i]` is the baked subtree at
 * `window[0] + i * (window[1] - window[0]) / (values.length - 1)`, as
 * 32-bit floats, the texture's format. Non-finite where the subtree is.
 */
export interface BakeOutput {
  cellId: string;
  axis: SymbolId;
  window: readonly [number, number];
  values: Float32Array;
}

/**
 * What a set-builder draws (D54 §1, tickets 0076, 0077): points, or
 * polylines (one curve, or a family of curves). Coordinates are in the plane of the view's axes; a complex
 * element is its real and imaginary parts (D52 §3). Non-finite points are
 * left out, and the next point starts a new polyline.
 */
export interface SetOutput {
  cellId: string;
  /**
   * `points`: one per element, in the set's order. `lines`: polylines.
   * `region` (ticket 1356): a filled region, its triangles in `mesh`, and
   * here the polylines of its outline.
   */
  kind: 'points' | 'lines' | 'region';
  /**
   * `region`: the filled area as triangles, vertices in the plane of the
   * view's axes and three indices into them per triangle. Triangles may
   * overlap where the map folds; the renderer fills their union flat.
   */
  mesh?: {
    xs: Float64Array;
    ys: Float64Array;
    triangles: Uint32Array;
  };
  xs: Float64Array;
  ys: Float64Array;
  /**
   * Indices into `xs` that start a new polyline: each curve of a family
   * or grid, each break inside a curve, and for points each point after
   * one that was left out (a polyline through points breaks there).
   */
  breakBefore: readonly number[];
  /** The bounding box of the points, for auto-fit; null when there are none. */
  extent: { x: readonly [number, number]; y: readonly [number, number] } | null;
  /** Evaluations of the kernel (or points read). */
  evals: number;
  /** When the set has more members than are drawn (ticket 2605). */
  cut?: Cut;
  /** `lines`: evaluations of `display.omit` (ticket 0770), when the cell has one. */
  omitEvals?: number;
  /**
   * The display properties computed per element, by property, one value
   * per point beside `xs` (`NaN` where undefined): per point of a
   * stepped set-builder (ticket 0540), per vertex of a parametric curve,
   * at the vertex's parameters (ticket 0900). Absent when the stage has
   * none.
   */
  attributes?: Readonly<Record<string, Float64Array>>;
  /**
   * The member of the collection each point belongs to (D59 P1, ticket
   * 2312), beside `xs`: its index in the collection's order (a product's
   * last parameter fastest), counting the members that were left out.
   * Absent when the set is not a collection.
   */
  members?: Uint32Array;
  /**
   * `lines` swept along a continuous parameter (D59 P1, ticket 2313):
   * the parameter's value at each point, beside `xs`: a parametric
   * curve's `t`, a trajectory's time. Absent for points, and for lines
   * through a list of points.
   */
  parameters?: Float64Array;
  /**
   * A trajectory's (D46 V4, ticket 1071): how each one ended, per
   * direction integrated (backward first), in product order: the start,
   * the reason (`end`, `rest`, `undefined`, `blow-up`, `cap`; an open
   * set) and where. `Evaluator.flowStops()` reports the early ones.
   */
  stops?: readonly FlowReport[];
}

/**
 * A drawing or a set of drawings of one kind (D34, ticket 0465), from a
 * `cpu-drawings` stage or a sweep with `drawings` or `vertices` output:
 * what a drawing renderer reads. Drawing `k`'s numbers are
 * `values[starts[k]] … values[starts[k + 1] - 1]`, in its arguments'
 * order: each position as two (x, y), then each real (a circle's
 * radius). A drawing with a non-finite number is left out (D10); a
 * polygon instead leaves out each non-finite vertex, and a line keeps it
 * as a `NaN` pair, where it breaks. A `NaN` pair in a polygon stands
 * between two of its rings (D68 L3).
 */
export interface DrawingOutput {
  cellId: string;
  drawing: DrawingKind;
  values: Float64Array;
  /** `count + 1` offsets into `values`. */
  starts: readonly number[];
  count: number;
  /**
   * `text` and `tex`: each drawing's content, in order, as written (a
   * placeholder as `${…}`). Read the text to draw with `drawingTexts`,
   * which fills the placeholders in.
   */
  contents?: readonly string[];
  /**
   * `text` and `tex` with `${…}` placeholders (D34 §4, ticket 0469): per
   * drawing, the literal text around its placeholders, or null for a
   * drawing without any. A drawing with `n` placeholders ends its numbers
   * with their values, two each (re, im; a real one has im 0).
   */
  templates?: readonly (readonly string[] | null)[];
  /**
   * Per drawing, for each of its placeholders, null for a number, or the
   * texts its value is an index into (a string chosen when it runs,
   * ticket 2539); null for a drawing with none of those.
   */
  texts?: readonly (HoleTexts | null)[];
  /** Evaluations of the kernel (or drawings read). */
  evals: number;
  /** When the set has more members than are drawn (ticket 2605). */
  cut?: Cut;
  /** The polygons a vertex keeps from being drawn (ticket 2581); they are not in `values`. */
  broken?: BrokenPolygons;
  /**
   * A set of drawings' display properties computed per element (D54 §3,
   * ticket 0581), by property, one value per drawing (`count`), `NaN`
   * where undefined. Absent when the stage has none.
   */
  attributes?: Readonly<Record<string, Float64Array>>;
  /**
   * The member of the collection each drawing belongs to (D59 P1, ticket
   * 2312), beside the drawings (`count`): its index in the collection's order (a product's
   * last parameter fastest), counting the members that were left out.
   * Absent when the output is not a collection.
   */
  members?: Uint32Array;
}

export interface FieldOutput {
  cellId: string;
  /** The stage's user uniform struct, packed per its layout; absent when it reads no slot or no layout is known. */
  uniforms?: ArrayBuffer;
}

export interface StageOutputs {
  /** Each `cpu-sample-curve` stage that ran. */
  curves: Readonly<Record<StageId, CurveOutput>>;
  /** Each `cpu-contour` stage that ran (ticket 0073). */
  contours: Readonly<Record<StageId, ContourOutput>>;
  /** Each `gpu-field` or `gpu-shader` stage in the list: redraw it, with these uniforms. */
  fields: Readonly<Record<StageId, FieldOutput>>;
  /** Each `cpu-bake-1d` stage that ran (ticket 0059): upload its table. */
  bakes: Readonly<Record<StageId, BakeOutput>>;
  /** Each `cpu-sample-sweep` and `cpu-points` stage that ran (tickets 0076, 0077). */
  sets: Readonly<Record<StageId, SetOutput>>;
  /**
   * Each `cpu-drawings` stage, and each sweep over drawings or a
   * polygon's vertices, that ran (D34, ticket 0465).
   */
  drawings: Readonly<Record<StageId, DrawingOutput>>;
  /** The CPU stages that ran, in plan order. */
  ran: readonly StageId[];
}

/** What a curve was last sampled adaptively for (`StageRecord.sampled`). */
export interface SampledRecord {
  /** The independent range sampled. */
  window: readonly [number, number];
  /** The visible width it was sampled at. */
  width: number;
  /** The visible dependent span, which set its pixel tolerance. */
  depSpan: number;
  /** The view it was sampled for (`shownOf`), for `onViewRest`; empty where that was a fit's. */
  for: readonly number[];
}

/** What a contour was last computed for (`StageRecord.contoured`). */
export interface ContouredRecord {
  window: { x: readonly [number, number]; y: readonly [number, number] };
  /** The visible spans it was contoured at. */
  span: readonly [number, number];
  /** The view it was refined for (ticket 0331), when refinement stopped at its edge. */
  refined: { x: readonly [number, number]; y: readonly [number, number] } | null;
  /** The view it was contoured for (`shownOf`), for `onViewRest`. */
  for: readonly number[];
}

/** What a lookup table was last baked for (`StageRecord.baked`). */
export interface BakedRecord {
  window: readonly [number, number];
  width: number;
  /** Samples in the table. */
  n: number;
  /** The values of the slots it reads, as a key. */
  reads: string;
}

/**
 * What one stage's runs have left in the evaluator that ran them (D42 W2,
 * ticket 2753), as plain data: no `Map`, `Set`, function or class
 * instance, so `structuredClone` copies it and a message carries it. An
 * absent entry is no such record. A run reads its stage's record and
 * nothing else of its past: two evaluators of one plan with equal slot
 * values (`load`) and an equal record (`adopt`) give, for the same view,
 * equal outputs and equal records after.
 */
export interface StageRecord {
  /** A `cpu-sample-curve` sampled adaptively: for `onViewChange` and `onViewRest`. */
  sampled?: SampledRecord;
  /** A `cpu-contour` contoured for a pixel size: for the window policy and the next run (a pan). */
  contoured?: ContouredRecord;
  /** A `cpu-contour` whose last run left a dense curve to the per-pixel renderer: the next run stays. */
  leftDense?: true;
  /**
   * A `cpu-sample-sweep` of curves drawn for a screen: their coarsest
   * scale, the view they were refined for, and where sampling them asked a
   * function beyond its limit. Not the samples: an evaluator that adopts it
   * samples afresh, to the same numbers.
   */
  swept?: { scale: Scale; refined?: { view: PlaneWindow; window: PlaneWindow }; beyond?: string };
  /** A `cpu-bake-1d`: for `onViewChange` and `packUniforms` (the table's window). */
  baked?: BakedRecord;
  /** The last run spent its budget of steps: the longest loop's steps then (`overBudget`). */
  spent?: number;
  /** The last run asked a function beyond its limit: where (`beyondLimits`). */
  beyond?: string;
  /** The last run drew only part of a collection (`cutShort`, `cut`). */
  cut?: Cut;
  /** A flow's stops in its last run (`flowStops`). */
  flowReports?: readonly FlowReport[];
}
