/**
 * The evaluator (docs/compiler.md §6, ADR D29). Level 5 — may import
 * analysis/, compiler/, registry/, values/ and sampling/; nothing in the
 * math core imports it.
 */

export type {
  CompiledPlan,
  FillCode,
  StageCode,
  UniformLayout,
  UniformField,
} from '../compiler/stage-codegen.js';
export { FILL_INPUTS, fieldFunctionName, wgslPropertyName } from '../compiler/stage-codegen.js';
export * from './kernels.js';
export * from './interpret.js';
export * from './evaluator.js';
export type { FitEnds } from './fit-ends.js';
export type * from './outputs.js';
export {
  FALLBACK_PLOT_PX,
  SAMPLE_WINDOW_FACTOR,
  ZOOM_RESAMPLE_FACTOR,
  type ViewRanges,
} from './view-ranges.js';
export { FAMILY_MAX_MEMBERS } from './family-members.js';
export { CURVE_EXTRA_EVALS, CURVE_GRID_SAMPLES, DEP_RESAMPLE_FACTOR } from './curve-stage.js';
export {
  CONTOUR_CELL_PX,
  CONTOUR_MAX_CELLS,
  CONTOUR_PAN_FOCUS,
  CONTOUR_WINDOW_FACTOR,
  CONTOUR_ZOOM_FACTOR,
  contourLoaded,
  provideContour,
} from './contour-stage.js';
export {
  BAKE_MAX_RESOLUTION,
  BAKE_MIN_RESOLUTION,
  BAKE_SAMPLES_PER_PX,
  BAKE_WINDOW_FACTOR,
  BAKE_ZOOM_FACTOR,
  sampleBake,
} from './bake-stage.js';
export { POINTS_MAX_EVALS } from './sweep-points.js';
export { SWEEP_CURVE_EVALS, SWEEP_GRID_SAMPLES, SWEEP_MAX_EVALS } from './sweep-samples.js';
export { loadContour } from './contour-load.js';
export * from './sample-curve.js';
export * from './contour.js';
export * from './sample-parametric.js';
export * from './locate.js';
export * from './format.js';
export * from './editable-value.js';
export * from './editable-literal.js';
