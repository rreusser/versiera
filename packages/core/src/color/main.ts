/**
 * `@versiera/core/color`: color as a value (D40). The CSS color parser
 * (ticket 1980), the color-space conversions, and the color library
 * (ticket 1312): the maps as functions of t, the sources, the mixes,
 * `lighten` and `darken`, in JavaScript and, from the same numbers, in
 * WGSL (`COLOR_WGSL`); and a color as data, a tree of color functions
 * over real leaves (`ColorTree`, ticket 1311), and its evaluator in
 * JavaScript and WGSL (ticket 1974); and the table of every map a
 * field's shader reads (ticket 2061).
 *
 * `color/` is a leaf of math's layers: it imports nothing outside itself.
 */

export {
  parseCssColor,
  parseCssColorTemplate,
  clampColor,
  CSS_COLOR_NAMES,
  type Rgba,
  type CssColor,
  type CssColorTemplate,
  type CssTemplateChannel,
} from './css.js';
export * from './spaces.js';
export {
  COLOR_MAPS,
  REMOVED_MAP_FUNCTIONS,
  PHASE_WHEEL_ZERO,
  RAINBOW_M1,
  RAINBOW_M2,
  colorMapEntry,
  nearestColorMap,
  mapColor,
  type ColorMapEntry,
  type ColorMapKind,
  type ColorMapName,
} from './maps.js';
export {
  rgb,
  hsl,
  oklch,
  interpolateOklab,
  interpolateSRGB,
  interpolateLinear,
  gradient,
  gradientSegment,
  withAlpha,
  lighten,
  darken,
} from './operations.js';
export { COLOR_WGSL, COLOR_OPERATIONS_WGSL, mapCallWgsl } from './wgsl.js';
export {
  MAP_TABLE_WIDTH,
  colorMapTable,
  colorMapTableLookup,
  colorMapTableWgsl,
} from './map-table.js';
export {
  mapColorTree,
  colorLeaves,
  colorConstants,
  colorConstantPositions,
  GRADIENT_SPACES,
  type ColorTree,
  type GradientSpace,
} from './tree.js';
export { evaluateColor, colorOfTree } from './evaluate.js';
export { colorFunctionWgsl, UNDEFINED_COLOR_WGSL, type ColorWgslInputs } from './tree-wgsl.js';
export {
  fitRange,
  fitRangeWgsl,
  hasFitSlot,
  measuredFits,
  type FitRangeInput,
  type FitRangeOutput,
  type FitRangePlan,
  type FitRangeLeaf,
  type FitRangeLayout,
} from './fit-range.js';
