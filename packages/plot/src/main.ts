/**
 * `@versiera/plot`: the public API, a page that shows a plot.
 *
 * Every name is written here, never `export *`, and
 * `test/public-api.test.ts` holds the same list, so a new export is a
 * decision. What it takes: a page outside this repository needs it, and no
 * narrower entry point fits:
 *
 *   - `./render`: the renderer on its own, with no math (ticket 0079)
 *   - `./properties`: the display and style properties, as data
 *   - `./editor-support`: what an editor of a plot needs
 *   - `./internals`: this repository's site, tests and tools; no promise
 */

export { Plot } from './declarative/plot.js';
export type {
  FontAtlasUrls,
  PlotCreateOptions,
  PlotValue,
  ValueEvent,
} from './declarative/plot.js';
export type { EvaluationSetting } from './declarative/evaluation.js';
export type { CatalogEntry, CatalogKind } from '@versiera/core';

// Whether the browser can, and the error `Plot.create` throws when not (ticket 0131).
export {
  isWebGPUSupported,
  WebGPUNotSupportedError,
  type WebGPUNavigator,
} from './render/webgpu/device.js';

// Problems and descriptions (D28).
export { applyFix } from './declarative/apply-fix.js';
export type {
  CellDescription,
  DescribeOptions,
  Diagnostic,
  DiagnosticCode,
  DiagnosticPhase,
  DiagnosticSeverity,
  DocsSection,
  EditableDescription,
  Fix,
  LimitId,
  MeasuredRange,
} from './declarative/diagnostics.js';
export type { PickHit, PickOptions, Selection } from './declarative/pick.js';

// The definition: its shape, its checks and its versions.
export { parsePlotSpec, parsePlotSpecParts } from './declarative/spec.js';
export type {
  Cell,
  Display,
  Interaction,
  ParseOptions,
  PlotSpec,
  ShaderCell,
  Slider,
  SpecCell,
  SpecProblem,
  TextCell,
  View as ViewSpec,
} from './declarative/spec.js';
export type { DisplayProperty, DisplayValue } from './declarative/display.js';
export type { SliderScale } from './declarative/slider-transform.js';
export type { Folder } from './declarative/folders.js';
export type { Definition } from './declarative/snapshot.js';
export { SchemaError } from './declarative/schema.js';
export {
  DEFINITION_VERSION,
  migrateDefinition,
  type MigrationNote,
  type VersionProblem,
} from './declarative/version.js';
// `set` keeps the gestures attached when a later definition omits the
// key, so a page that means "the default again" sends this list (ticket 1945).
export { DEFAULT_INTERACTIONS } from './render/interactions.js';

// Themes (D62).
export { THEME_NAMES, THEMES } from './declarative/theme.js';
export type {
  ColorScheme,
  ColorSchemeSetting,
  GridStep,
  PlotStyle,
  StyleOverride,
  StyleOverrides,
  Theme,
  ThemeName,
} from './declarative/theme.js';

// A layer of the page's own (D14): `plot.attachLayer`. The view it is
// given is a type here; `./render` has the class.
export { ZOrder } from './render/layer.js';
export type { FrameContext, PlotServices } from './render/layer.js';
export type {
  AttachedLayer,
  CustomLayerContext,
  CustomLayerFrame,
  CustomLayerOptions,
  CustomLayerRenderMode,
} from './render/custom-layer.js';
export type { ResolvedView, View, ViewDefinition, ViewMargins } from './render/view.js';
export type { PlotRect, Viewport } from './render/viewport.js';

// What a typesetter such as `@versiera/tex` implements (D35).
export type {
  TexOutline,
  TexOutlinePart,
  TexTypesetError,
  TexTypesetter,
} from './render/tex-outline.js';
