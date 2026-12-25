/**
 * `@versiera/plot/internals`: what this repository's site, tests and
 * measuring tools read of the plot beyond its public API. Nothing here is
 * a promise: it changes without notice, and no page outside this
 * repository imports it.
 */
export {
  planDefinition,
  type PlannedDefinition,
  type ProgramCell,
} from './declarative/program-input.js';
export {
  D47_RENAMES,
  D47_TYPE_RENAMES,
  D58_RENAMES,
  D58_TYPE_REMOVALS,
  DISPLAY_PROPERTIES,
  parseColor,
  resolvePlotDisplay,
} from './declarative/display.js';
export { D47_VIEW_RENAMES, isShaderCell, isTextCell } from './declarative/spec.js';
export { MAX_DEFINITION_BYTES, definitionShapeError } from './declarative/shape.js';
export { identifyCells } from './declarative/cell-ids.js';
export { flattenCells } from './declarative/folders.js';
export { createDefaultLibraries } from './declarative/plot.js';
export { dashLengths } from './declarative/dash.js';
export {
  D47_STYLE_RENAMES,
  DEFAULT_STYLE,
  programTheme,
  STYLE_SCHEMA,
  stylePaths,
  styleValue,
  themeStyle,
} from './declarative/theme.js';
export { plotColorEvaluator, plotDisplayEvaluator } from './declarative/view-definition.js';
export { chooseDrawingFor, rendererFor } from './plot-types/main.js';
