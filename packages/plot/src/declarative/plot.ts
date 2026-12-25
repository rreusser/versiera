/**
 * Plot — the declarative orchestrator. Takes a PlotSpec, owns the
 * canvas / GPU device / shared services / layers, and reconciles every
 * `set()` call into the minimum amount of GPU work.
 *
 * Public surface (intentionally narrow):
 *   - `Plot.create(container, options?)` — async factory
 *   - `plot.set(spec)` — declarative update; never throws for bad cells
 *   - `plot.diagnostics()` / `plot.on('diagnostics', …)` — problems as data (ADR D28)
 *   - `plot.describe(cellId)` — what a cell draws and why
 *   - `plot.getView()` / `plot.on('view', …)` — the live view (ADR D25, D28)
 *   - `plot.setValue(name, v)` / `getValue` / `on('value', …)` — editable values (ADR D28, D60)
 *   - `plot.pause()` / `play()` / `paused` / `currentTime` / `playbackRate` — the clock `@time` reads (ADR D28 §10)
 *   - `plot.snapshot()` — the live view and values as a definition (ADR D28, D60 E5)
 *   - `plot.destroy()` — full teardown
 *
 * Reconciliation is by cell id (ADR D26): a cell keeps its layer when a
 * cell with the same id existed before and still resolves to the same
 * kind, wherever it moved in the list. A kind change destroys and
 * re-creates; a removed id destroys its layer. Draw order is reverse
 * cell order (ADR D39): the first cell is drawn on top.
 */

import { cellStage } from './cell-stage.js';
import {
  decideCell,
  declaresProperty,
  isExpressionValue,
  partDrawingsOf,
  type CellDraw,
  type CellFacts,
  type CellOutcome,
  type CellResolution,
} from './decide-cell.js';
import { completeDescription } from './describe-cell.js';
import { memberState, displayReads, sameColor } from './member-state.js';
import { typeAt, valueAt, withValueAt } from './editable-value.js';
import { PointDrags, type DragWrite } from './point-drags.js';
import { isPointsLayer, pointsOf } from './points-of.js';
import { FramePacer } from './frame-pacer.js';
import { HoverEvents, type PointerScene } from './hover.js';
import { Picker } from './picker.js';
import { PointerReadout } from './pointer-readout.js';
import type { LimitId } from '@versiera/core/analysis';
import {
  initWebGPU,
  releaseWebGPU,
  canvasPixelRatio,
  resizeCanvas,
  type WebGPUContext,
} from '../render/webgpu/device.js';
import { FrameDepth } from '../render/webgpu/frame-depth.js';
import { TextRenderer } from '../render/webgpu/text-renderer.js';
import type { TexTypesetter } from '../render/tex-outline.js';
import {
  parsePlotSpecParts,
  isShaderCell,
  isTextCell,
  type Cell,
  type TextCell,
  type Display,
  type View as ViewSpec,
} from './spec.js';
import {
  assertJsonShaped,
  limitFields,
  sameDiagnostics,
  type CellDescription,
  type EditableDescription,
  type DescribeOptions,
  type Diagnostic,
  type MeasuredRange,
} from './diagnostics.js';
import { containerSize, View, type ViewDefinition } from '../render/view.js';
import { axisLabelsShown, axisMargins, leftMarginFor, texOfLabel } from '../render/axes/layout.js';
import { CellIds, type Identified } from './cell-ids.js';
import { Clock } from './clock.js';
import { flattenEntries } from './folders.js';
import {
  plotColorEvaluator,
  plotDisplayEvaluator,
  resolveView,
  DEFAULT_TIME_RANGE,
  type TimeView,
  viewExpressionEvaluator,
  unfittedMessage,
  reducedRatioMessage,
  viewLimitMessage,
} from './view-definition.js';
import { foldGridSteps } from './grid-step.js';
import {
  analyzeSliders,
  clamp,
  editableKey,
  isLiveCell,
  notSliderMessage,
  dragNameProblem,
  type EditableState,
  type NameInfo,
  type SliderState,
} from './values.js';
import {
  nextDocument,
  snapshotDefinition,
  type Definition,
  type EditableLiteral,
  type DefinitionDocument,
} from './snapshot.js';
import { migrateDefinition } from './version.js';
import {
  attachInteractions,
  DEFAULT_INTERACTIONS,
  type Interaction,
  type PointDragHooks,
} from '../render/interactions.js';
import { canvasToData, dataToCanvas } from '../render/viewport.js';
import { type PixelRect } from '../render/webgpu/pick-pass.js';
import {
  SELECT_RADIUS_PX,
  TOUCH_SELECT_RADIUS_PX,
  type PickHit,
  type PickOptions,
  type Selection,
} from './pick.js';
import { readoutLines } from './readout.js';
import { ReadoutLayer, type Readout } from './readout-layer.js';
import { attachPointerSelect } from '../render/pointer-select.js';
import { displayReplans, programInputFor, viewNames, type ProgramCell } from './program-input.js';
import { attachPointerHost, type PointerState } from '../render/pointer-host.js';
import { REST_GLOW, type SelectionHalo } from '../render/webgpu/mark.js';
import type { MemberSelection, MemberState } from '../plot-types/selection.js';
import { sliderValueAt, type PointHandle } from './point-drag.js';
import { sliderScale, type SliderScale } from './slider-transform.js';
// Type only: the points renderer is a lazy chunk (ticket 0484).
import type { PointsLayer } from '../plot-types/points.js';
import {
  parseColor,
  cssColor,
  choicesOf,
  displayExpressions,
  inheritDisplay,
  isColorProperty,
  partProblems,
  resolveDisplay,
  POINT_DRAGGABLE,
  READOUT,
  draggableDefaults,
  takesColorExpression,
  resolvePlotDisplay,
  undefinedMeaning,
  type DisplayValue,
} from './display.js';
import {
  checkStyle,
  isColorSchemeSetting,
  parseStyle,
  resolveStyle,
  writesAxisLabels,
  resolveColorScheme,
  themeDisplayDefaults,
  programTheme,
  type ColorScheme,
  type ColorSchemeSetting,
  type PlotStyle,
  type ResolvedStyle,
  type StyleOverrides,
  type StyleProblem,
} from './theme.js';
import { foldStyleColors, type StyleColorCache } from './style-colors.js';
import {
  CompositeLayer,
  boundedStage,
  compositeStage,
  type CompositePart,
} from './composite-layer.js';
import { AxesBackgroundLayer, AxesForegroundLayer, defaultAxisLabel } from './axes-layer.js';
import { type Renderer } from '../plot-types/main.js';
import {
  type CellStage,
  type GpuProblem,
  type Layer,
  type LayerReporter,
  splitReporter,
  type PlotServices,
  type FrameContext,
  type RerunCause,
  viewRanges,
} from './layer.js';
import {
  catalog,
  compileProgram,
  composeRegistry,
  createCoreLibraries,
  createMath,
  type CatalogEntry,
  type MultiTargetLibrary,
} from '@versiera/core';
import {
  type CompileContext,
  DEFAULT_VIEW_AXES,
  DEFAULT_VIEW_COMPLEX,
  readDefinition,
  symbolId,
  type ColorDescription,
  type DefinitionShape,
  type Diagnostic as PipelineDiagnostic,
  type ProgramInput,
  type StageId,
  type SymbolId,
  describeAlgorithms,
  describeColorProperty,
  describeConstraints,
  describeValues,
  type CellValue,
  checkboxName,
  EDITABLE_CONDITION,
  limitMessage,
  withReferences,
  selectionSliderName,
  draggableSliderName,
  fitSymbolId,
  type Plan,
} from '@versiera/core/analysis';
import {
  allowsUnsafeEval,
  createEvaluator,
  describeEditableType,
  editableLiteral,
  editableValueProblem,
  type CompiledPlan,
  type EditableValue,
  type Evaluator,
} from '@versiera/core/evaluator';
import { hasFitSlot, measuredFits, type Rgba } from '@versiera/core/color';
import type { Evaluation, EvaluationClient } from '@versiera/core/worker';
import { createPlotEvaluation, type EvaluationSetting } from './evaluation.js';
import { takeAsked } from '../render/webgpu/ask-pipeline.js';
import {
  CustomLayerAdapter,
  type CustomLayerOptions,
  type AttachedLayer,
  type CustomLayerRenderMode,
} from '../render/custom-layer.js';
import { attachEditorButton } from './editor-link.js';

/**
 * The operation libraries every `Plot` registers before any
 * `PlotCreateOptions.libraries`: `createCoreLibraries()` (builtin-real,
 * builtin-complex), the same default `createMath` uses (ticket 0125).
 * The extended math library is not among them (ticket 0080): pass it in,
 * `Plot.create(container, { libraries: [createExtendedLibrary()] })`.
 * Exported so tools such as the docs site's function reference (ticket
 * 0030) can list what a cell can call, adding the libraries they pass.
 */
export function createDefaultLibraries(): MultiTargetLibrary[] {
  return createCoreLibraries();
}

/**
 * What the plot compiles and evaluates with (`compileProgram`,
 * `createEvaluator`; ticket 0057): one operation registry.
 * It comes from `composeRegistry` in `@versiera/core`, the
 * composition `createMath` uses too (ticket 0125). Pre-registers:
 *   - `builtin-real` (priority 25): JS `Math.*` + pi/e. Highest
 *     priority so a bare `sin` resolves to `Math.sin` directly. Also
 *     the source the runtime evaluator pulls bindings from for the
 *     standard transcendentals.
 *   - `builtin-complex` (priority 50): add/sub/mul/div/neg/inv with
 *     shader helpers for cmul/cdiv/cinv.
 *
 * then `libraries`, in order. The extended math library
 * (`@versiera/mathlib-extended`: besselj0, gamma, erf, …) is one of those
 * when the caller passes it (ticket 0080); without it, a call to one of
 * its functions is a `codegen` error that says how to add it.
 *
 * Layers and other downstream consumers should never register
 * implementations directly — the registry is the single source of
 * truth, owned at the Plot level. Layers never reach it: `PlotServices`
 * carries no registry (ticket 0079); a layer draws the `CellStage` the
 * plot compiled.
 */
function plotContext(libraries: readonly MultiTargetLibrary[] = []): CompileContext {
  return { registry: composeRegistry(libraries) };
}

/** URLs of an MSDF font atlas: the image and its glyph metadata. */
export interface FontAtlasUrls {
  atlasUrl: string;
  metadataUrl: string;
}

/**
 * The Roboto MSDF atlas bundled with `@versiera/plot` (ticket 0155),
 * resolved against this module: `dist/declarative/plot.js` →
 * `dist/font/`, where `scripts/copy-font.mjs` puts it. The
 * `new URL('literal', import.meta.url)` form is what Vite, webpack 5 and
 * Rollup (with an asset plugin) recognize and rewrite; native ESM
 * resolves it as is. Nothing is fetched until `Plot.create` loads it.
 */
export function defaultFontAtlas(): FontAtlasUrls {
  return {
    atlasUrl: new URL('../font/roboto-regular.png', import.meta.url).href,
    metadataUrl: new URL('../font/roboto-regular.json', import.meta.url).href,
  };
}

let loggedDefaultFont = false;

export type { CellResolution } from './decide-cell.js';

/** The light style, for a Plot built without its constructor (tests). */
const LIGHT_STYLE = parseStyle(resolveStyle('light'), 'light');

/**
 * How long, in ms, frames are drawn after the pointer was last over a point
 * that can be dragged, or moved one, though nothing changes (`keepWarm`).
 */
const WARM_MS = { hover: 1000, held: 3000 } as const;
/**
 * How long after a gesture last moved the view a pick still treats it
 * as moving (D59 P2): a pick then draws a window around the pointer, not
 * the whole at-rest image.
 */
const GESTURE_SETTLE_MS = 250;

/** The slots of the pointer's host values (ticket 1391). */
const POINTER_HOST_SLOTS: ReadonlySet<string> = new Set([
  'pointer.x',
  'pointer.y',
  'pointerOver',
  'pressed',
]);

export interface PlotCreateOptions {
  /**
   * MSDF atlas URLs for axis tick labels. Omit to use the bundled Roboto
   * atlas (`defaultFontAtlas()`); pass `false` to render without text.
   */
  text?: FontAtlasUrls | false;
  /**
   * Additional operation libraries registered into this plot's
   * registry after the built-in defaults (builtin-real,
   * builtin-complex). This is how the extended math library reaches a plot,
   * `{ libraries: [createExtendedLibrary()] }` from
   * `@versiera/mathlib-extended` (ticket 0080), and how userland math
   * does: register an operation with js-runtime and/or shader emits
   * and spec cells can call it like any built-in (ADR D14 / D2).
   */
  libraries?: readonly MultiTargetLibrary[];
  /**
   * A halo round the selected drawing, or the selected member of its
   * collection, in place of any halo its definition gives it (ticket
   * 2654): `width` CSS pixels on each side, in a CSS color. None by
   * default: a selection then shows only where a display expression reads
   * `selected` (D59 P3). A scalar field takes none, and a complex field
   * a faint one along its contours (ticket 2683).
   */
  selectionHalo?: { width: number; color: string };
  /**
   * Light or dark (D62 T0): the host value `@colorScheme` every cell and
   * style color reads, and so the default theme's colors. Default
   * `'light'`; `'auto'` follows `prefers-color-scheme` and its changes.
   * `plot.setColorScheme` switches.
   */
  colorScheme?: ColorSchemeSetting;
  /**
   * Removed (D62 T0): `colorScheme` says light or dark. Passing it warns
   * with the new name and does nothing.
   */
  theme?: never;
  /**
   * Style overrides merged over the default theme key by key: any subset
   * of `PlotStyle`, one flat object; a color may be an expression of
   * `colorScheme` (D62 T2). A definition's `style` applies over these.
   * `plot.setStyle` replaces them.
   */
  style?: StyleOverrides;
  /**
   * Whether shader cells (`{ id?, shader }`, ADR D31) may draw. Default
   * `true`. A host that renders definitions it did not write can pass
   * `false`: a shader cell is then a `plan` error and draws nothing, and
   * `snapshot()` still returns it as written.
   */
  shaders?: boolean;
  /**
   * A TeX typesetter for `tex(s, p)` cells (ADR D35 X2, ticket 0472):
   * `createTexTypesetter()` from the opt-in package `@versiera/tex`, which
   * loads KaTeX on the first formula. Without one, a `tex` cell is a
   * `plan` error naming the package, and the plot loads no TeX engine.
   */
  tex?: TexTypesetter;
  /**
   * Where the expensive stages are computed (D42): implicit curves for
   * now. `'auto'` (the default) uses the plot's own worker when it is
   * given no `libraries` and the page has `Worker`, and the main thread
   * otherwise: a worker cannot be sent functions, so a host that passes
   * libraries passes the worker that serves them, `{ worker }`, a module
   * that calls `serveEvaluation({ libraries })` from
   * `@versiera/core/worker`. `'main'`: never a worker. `inlineMs`: a stage
   * whose run takes this many milliseconds runs in the worker from then
   * on (default 4; `0` sends every run that may go). The worker needs a
   * bundler (Vite, webpack, Rollup) to find its module; without one, or
   * when it fails to start, the plot computes everything on the main
   * thread, as with `'main'`, and says so in an `info` diagnostic.
   */
  evaluation?: EvaluationSetting;
  /**
   * Whether the plot may make JavaScript from its formulas (`new
   * Function`), which a page with a content security policy has to allow
   * as `'unsafe-eval'` (ticket 0857). Default `true`: it does where the page
   * allows it, and where the page does not it says so in an `info`
   * diagnostic. `false`: never. Without it the plot draws the same
   * picture, and curves, sets and shared values take several times longer to
   * compute; what the GPU computes takes the same time.
   */
  unsafeEval?: boolean;
  /**
   * Whether a small button shows at the plot's top right corner while the
   * mouse is over it, which opens the plot as it is in the editor at
   * versiera.xyz, in a new tab (ticket 2883). Default `true`. The plot is
   * in the part of the address that a browser does not send, so no server
   * sees it.
   */
  editorLink?: boolean;
}

/** How long after a device is lost to ask for another, each time none is had, ms. */
const RECOVERY_DELAYS_MS = [0, 100, 300, 1000, 3000];
/** More devices lost than this within the window, and no other is asked for. */
const LOSSES_MAX = 3;
const LOSS_WINDOW_MS = 30_000;
/** Most messages of uncaught GPU errors listed: the first ones say what is wrong. */
const UNCAPTURED_MAX = 5;

/**
 * What a plot is built from. `create` makes them in the page; a test
 * builds a plot from its own, with no GPU (`test/make-plot.ts`).
 */
interface PlotParts {
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  gpu: WebGPUContext;
  text: TextRenderer | null;
  view?: View;
  libraries?: readonly MultiTargetLibrary[];
  shaders?: boolean;
  tex?: TexTypesetter | null;
  evaluation?: EvaluationSetting;
  unsafeEval?: boolean;
}

export class Plot {
  // Owned resources.
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private gpu!: WebGPUContext;
  private services!: PlotServices;
  /** The plot's one registry (ticket 0057); never handed to a layer (ticket 0079). */
  private readonly context: CompileContext;
  /** The libraries the plot was created with, for a slider's `transform` (ticket 2857). */
  private readonly libraries: readonly MultiTargetLibrary[];
  /** Compiles a slider's `transform`, made when the first one is read. */
  private transformMath: ReturnType<typeof createMath> | null = null;
  private view: View;

  /** Each cell as last resolved: what its layer was made from. */
  private currentResolutions: CellResolution[] = [];

  // Diagnostics (ADR D28). Schema problems come from the latest `set`;
  // cell diagnostics from the latest reconcile, which a `set` without
  // `cells` keeps.
  private schemaDiagnostics: Diagnostic[] = [];
  private cellDiagnostics: Diagnostic[] = [];
  private currentDiagnostics: Diagnostic[] = [];
  private descriptions = new Map<string, CellDescription>();
  private diagnosticsListeners = new Set<(all: Diagnostic[]) => void>();

  // View events (ADR D28, ticket 0043). Coalesced to one per animation
  // frame and sent only when the view differs from the last one sent.
  private viewListeners = new Set<(view: ViewDefinition) => void>();
  private timeListeners = new Set<(time: number) => void>();
  /** The clock as the `time` listeners last heard it. */
  private toldTime = '';
  private lastView: ViewDefinition | null = null;
  private viewEventHandle: number | null = null;

  /** Sliders and live values (ADR D28, ticket 0045). */
  private readonly live: LiveState = {
    sliders: new Map(),
    editables: new Map(),
    names: new Map(),
    misplaced: new Set(),
    sliderDiagnostics: [],
    valueDiagnostics: [],
    valueListeners: new Set(),
    input: null,
    document: {},
    shapes: new Map(),
    ids: new CellIds(),
  };

  // The compiled program and the evaluator that runs it (ticket 0057).
  // Replaced by every `set` with `cells`; `setValue` and animation frames
  // only call into the evaluator.
  private compiled: CompiledPlan | null = null;
  /** What `compiled` was compiled from; `describe(id, { constraints: true })` re-analyzes it. */
  private programInput: ProgramInput | null = null;
  /** `cellValues` of the input they were computed from. */
  private knownValues: {
    input: ProgramInput;
    /** The live values it was worked out at. */
    key: string;
    /** The cells they are of; absent when every cell's. */
    among?: ReadonlySet<string>;
    values: ReadonlyMap<string, CellValue>;
  } | null = null;
  private evaluator: Evaluator | null = null;
  /**
   * Where stages run (D42, ticket 0852): one for the plot's life, which
   * holds the worker, and a client for each evaluator.
   */
  private evaluation: Evaluation;
  /** The `unsafeEval` it was created with; an editor's support follows it. */
  readonly unsafeEval: boolean;
  private client: EvaluationClient | null = null;
  private cellStages = new Map<string, CellStage>();
  // Expression-valued display properties (ticket 0063): each cell's
  // values as the evaluator last gave them, and the warnings for values
  // a property does not accept (`lineWidth` below 0). Only cells with
  // expressions have an entry.
  private displayValues = new Map<string, Record<string, number>>();
  /**
   * D60 E2 (ticket 2376): each cell's `editable` condition as the
   * evaluator last gave it (1 true, 0 false, `NaN` undefined). Only a
   * live cell whose `editable` is an expression has an entry.
   */
  private editableConditions = new Map<string, number>();
  /**
   * Color expressions that are one color for the whole drawing (ticket
   * 1317, D40 C6): each cell's colors as `evaluator.color` last gave them,
   * `null` where undefined (D40 C7). A per-sample color is the stage's.
   */
  private displayColors = new Map<string, Record<string, Rgba | null>>();
  /**
   * Display lists of numbers (D58 P9, ticket 2272): each cell's lists as
   * `evaluator.list` last gave them. A slider in one is a uniform: the
   * list is re-read as the numbers are.
   */
  private displayLists = new Map<string, Record<string, number[]>>();
  private displayValueDiagnostics: Diagnostic[] = [];
  /** The host value `@time` (tickets 0058, 2241). */
  private readonly clock = new Clock();
  /** The view's `time-range` and `time-loop` as last set: they are the definition's, and no gesture moves them. */
  private timeView: TimeView = {};
  /** The time the stages last ran at; undefined for a new evaluator. A held clock runs them once. */
  private framedTime?: number;

  // Layer lifecycle.
  // Keyed by cell id; iteration order is cell order, so the reverse of
  // draw order among layers of equal zOrder (ADR D39: the first cell is
  // drawn on top). Only cells that built a layer have an entry.
  private dataLayers = new Map<string, Layer>();
  /**
   * Tickets 0543, 2102: cells whose `visible` is `false`, their own or
   * the plot-level default, and those in a hidden folder. Their layers are
   * kept and their stages run; `render()` leaves them out.
   */
  private hiddenCells: ReadonlySet<string> = new Set();
  /** Those of `hiddenCells` switched off themselves. */
  private ownHidden: ReadonlySet<string> = new Set();
  /** The cells in folders that are `visible: false`, over their own `visible` (ticket 2681). */
  private inHiddenFolder: ReadonlySet<string> = new Set();
  /**
   * Ticket 1409: hidden cells whose layer missed a rerun. A hidden layer
   * is not rerun and not given the view; showing it catches it up once.
   */
  private readonly staleHidden = new Set<string>();
  /**
   * Ticket 2180: stages a slider moved that also read `time`. The next
   * animation frame re-runs them anyway, so their layers wait for it and
   * run once, as a value change, instead of in `setValue` and again in
   * the frame.
   */
  private readonly toNextFrame = new Set<StageId>();
  /** What the last plan was made from, less `visible: true | false` (tickets 0543, 2102). */
  private planKey?: string;
  private customLayers: CustomLayerAdapter[] = []; // attachLayer-owned; spec reconciliation never touches these
  private axesBackground!: AxesBackgroundLayer;
  private axesForeground!: AxesForegroundLayer;

  // Style (ticket 0312) and color scheme (D62). Colors only: switching
  // writes buffers. The layers are kept as written; their colors are
  // folded for the scheme in effect (`style-colors.ts`).
  private colorSchemeSetting: ColorSchemeSetting = 'light';
  private hostStyle: StyleOverrides = {};
  private definitionStyle: StyleOverrides = {};
  private resolvedStyle: ResolvedStyle = LIGHT_STYLE;
  private removeColorSchemeListener: (() => void) | null = null;
  private styleColorCache: StyleColorCache = new Map();
  /** The definition's style colors that do not fold (D62 T2), for the scheme in effect. */
  private styleColorDiagnostics: Diagnostic[] = [];
  /** The host's, warned about once per text. */
  private warnedStyleColors = new Set<string>();
  /** Axis labels (ticket 1387): a `$…$` label without a typesetter, a TeX label that failed. */
  private axisLabelDiagnostics: Diagnostic[] = [];

  // Interaction lifecycle.
  private detachInteractions: (() => void) | null = null;
  /** The gestures last attached; null until a `set` attaches any. */
  private interactionList: readonly Interaction[] | null = null;
  /** Ticket 0494: whether the attached gestures include point drags. */
  private pointDrags = false;
  /** The points a pointer can drag, and the one it drags. */
  private readonly drags = new PointDrags({
    running: () => {
      const plan = this.compiled?.plan;
      return plan && this.evaluator ? { plan, evaluator: this.evaluator } : null;
    },
    view: () => this.view,
    layers: () => this.dataLayers,
    drawn: id => this.isDrawn(id),
    draggable: id => this.pointDraggable(id),
    sliders: () => this.live.sliders.values(),
    editables: () => this.live.editables,
    enabled: id => this.controlsEnabled(id),
    write: writes => this.writeDrag(writes),
  });

  // Render scheduling.
  /** When a frame is drawn. */
  private readonly frames = new FramePacer({
    draw: () => this.render(),
    // What is under a still pointer may have moved.
    sceneDrawn: () => this.readout.update(),
    finished: () => this.readout.prepare(),
    gpuDone: () => this.gpu.device.queue.onSubmittedWorkDone(),
  });

  // Picking (D59, ticket 2312): nothing until the first pick.
  private readonly picker = new Picker({
    device: () => (this.destroyed || this.lost ? null : this.gpu.device),
    canvas: () => this.canvas,
    view: () => this.view,
    plotArea: () => this.layerScissor(),
    drawn: () => this.drawnLayers(),
    layer: id => this.dataLayers.get(id),
    moving: () => this.viewMoving(),
    handleAt: (x, y) => (this.pointDrags ? this.drags.hitAt(x, y) : null),
    frames: this.frames,
  });
  /** When a gesture last moved the view (`performance.now()`): the view moves while it is recent. */
  private lastGesture = -Infinity;
  // Selection (D59 P3, ticket 2314): state the plot holds and does not show.
  private selected: Selection | null = null;
  /**
   * Whether the selection's member was picked (a click or tap on it, or
   * `select` given a member), as against its cell selected whole: the
   * halo is strong round a picked member and faint round the rest.
   */
  private picked = false;
  /** Cells `highlight` drew the selection's halo round, until the next selection (ticket 2682). */
  private highlighted: ReadonlySet<string> = new Set();
  /** The halo the host asks for round it (ticket 2654). */
  private selectionHalo: SelectionHalo | null = null;
  private selectListeners = new Set<(selection: Selection | null) => void>();
  private readonly pointerScene: PointerScene = {
    pick: (x, y, options) => this.pick(x, y, options),
    dragging: () => this.drags.dragging,
    dragged: () => this.drags.dragged(),
    destroyed: () => this.destroyed,
  };
  private readonly hover = new HoverEvents(this.pointerScene);
  private readonly readout = new PointerReadout({
    ...this.pointerScene,
    view: () => this.view,
    some: when => this.someReadout(when),
    on: (cellId, member) => this.readoutOn(cellId, member),
    describe: (hit, at) => this.readoutFor(hit, at),
    makeLayer: () => new ReadoutLayer(this.services, (this.resolvedStyle ?? LIGHT_STYLE).readout),
    redraw: () => this.scheduleRender(false, false),
  });
  /** Counts clicks, so a slow pick never overrides a later click. */
  private clicks = 0;
  private detachPointerSelect: (() => void) | null = null;
  private detachPointerHost: (() => void) | null = null;
  /** The pointer's state (ticket 1391), canvas CSS pixels; null until it first enters. */
  private pointerState: PointerState | null = null;
  /** The host value `@pointer` as last written, data coordinates: kept when the pointer leaves. */
  private pointerData: [number, number] = [NaN, NaN];
  /** `not-supported` warnings for `selected` a collection cannot draw per member. */
  private selectionDiagnostics: Diagnostic[] = [];
  /** Ticket 2228: what a cell's points cannot take of `draggable` per point. */
  private draggableDiagnostics: Diagnostic[] = [];

  // Container resize observer + window-level dpr listener.
  private resizeObserver: ResizeObserver | null = null;
  private removeDprListener: (() => void) | null = null;

  static async create(container: HTMLElement, options: PlotCreateOptions = {}): Promise<Plot> {
    // What a host can get wrong is checked before anything is made.
    const halo = options.selectionHalo ? readSelectionHalo(options.selectionHalo) : null;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:100%;display:block;';
    container.replaceChildren(canvas);
    // A start that fails leaves nothing behind (ticket 2822): no canvas, and no device.
    let undo = (): void => canvas.remove();
    try {
      const gpu = await initWebGPU(canvas);
      undo = () => {
        releaseWebGPU(gpu);
        canvas.remove();
      };
      const plot = await Plot.start(container, canvas, gpu, options);
      undo = () => plot.destroy();
      plot.selectionHalo = halo;
      if (options.style !== undefined) plot.setStyle(options.style);
      if ((options as { theme?: unknown }).theme !== undefined) {
        console.warn(
          "versiera: the `theme` option is now `colorScheme` ('light', 'dark' or 'auto'); `theme` is ignored"
        );
      }
      if (options.colorScheme !== undefined) plot.setColorScheme(options.colorScheme);
      if (options.editorLink !== false) plot.addEditorButton();
      return plot;
    } catch (e) {
      undo();
      throw e;
    }
  }

  /** The button that opens the plot in the site's editor (ticket 2883). */
  private addEditorButton(): void {
    this.removeEditorButton = attachEditorButton(this.container, {
      definition: () => {
        const definition = this.snapshot();
        // The host's style is the plot's look too; the definition's own wins, as here.
        const style = { ...this.hostStyle, ...definition.style };
        return Object.keys(style).length > 0 ? { ...definition, style } : definition;
      },
      corner: () => {
        const r = this.view.plotRect;
        return { top: r.y, right: this.view.cssWidth - r.x - r.width };
      },
      dark: () => this.colorScheme === 'dark',
    });
  }
  private removeEditorButton: (() => void) | null = null;

  /** The plot on `gpu`, once its text renderer is loaded. */
  private static async start(
    container: HTMLElement,
    canvas: HTMLCanvasElement,
    gpu: WebGPUContext,
    options: PlotCreateOptions
  ): Promise<Plot> {
    const r = containerSize(container);
    const most = gpu.device.limits.maxTextureDimension2D;
    resizeCanvas(canvas, r.width, r.height, canvasPixelRatio(r.width, r.height, most));

    let makeText = async (_: WebGPUContext): Promise<TextRenderer | null> => null;
    if (options.text !== false) {
      let atlas = options.text;
      if (atlas === undefined) {
        atlas = defaultFontAtlas();
        if (!loggedDefaultFont) {
          loggedDefaultFont = true;
          console.info(`versiera: axis labels use the bundled Roboto atlas (${atlas.atlasUrl})`);
        }
      }
      const { atlasUrl, metadataUrl } = atlas;
      makeText = ({ device, format }) =>
        TextRenderer.create({ device, format, atlasUrl, metadataUrl });
    }
    const text = await makeText(gpu);

    const { libraries, shaders, tex, evaluation, unsafeEval } = options;
    const plot = new Plot({
      container,
      canvas,
      gpu,
      text,
      libraries,
      shaders,
      tex,
      evaluation,
      unsafeEval,
    });
    plot.makeGpu = async () => {
      const made = await initWebGPU(canvas);
      try {
        return { gpu: made, text: await makeText(made) };
      } catch (e) {
        // No plot holds the device to destroy it later (ticket 0760).
        releaseWebGPU(made);
        throw e;
      }
    };
    plot.watchDevice();
    plot.watchPage();
    return plot;
  }

  private constructor({
    container,
    canvas,
    gpu,
    text,
    view = new View(container),
    libraries = [],
    shaders = true,
    tex = null,
    evaluation,
    unsafeEval = true,
  }: PlotParts) {
    this.container = container;
    this.canvas = canvas;
    this.context = plotContext(libraries);
    this.libraries = libraries;
    this.unsafeEval = unsafeEval;
    this.evaluation = createPlotEvaluation(evaluation, {
      registry: this.context.registry,
      libraries,
      unsafeEval,
      onLanded: () => this.scheduleRender(),
    });
    this.view = view;
    this.useGpu(gpu, text, { shaders, tex });
    this.applyStyle();

    // Default initial view so the first paint isn't degenerate before
    // the user calls `set()`.
    this.view.apply({});

    // Re-render, and queue a `view` event, whenever the view changes.
    this.watchView();
  }

  /** Notice what the page does: a resize, another pixel ratio, the pointer. */
  private watchPage(): void {
    // Container resize → re-measure (which preserves user pan/zoom but
    // re-derives yRange to keep aspect-locked plots conformal) → render.
    // The render path itself calls `resizeCanvas(canvas, …)` to update
    // the GPU-side pixel buffer. ResizeObserver fires for both element
    // resize and window resize as long as the container's box changes;
    // pure DPR changes (zoom in browser without resize) are caught by
    // the matchMedia listener below.
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // D59 P3 (ticket 2314): a click selects; hovering reports to `hover`.
    this.detachPointerSelect = attachPointerSelect(this.canvas, {
      click: (x, y, touch) => this.clickAt(x, y, touch),
      move: (x, y, touch) => this.pointerMoved(x, y, touch),
      leave: touch => this.pointerLeft(touch),
    });
    // Ticket 1391: the host values `@pointer`, `@pointerOver` and `@pressed`.
    // A plot that reads none of them does not redraw.
    this.detachPointerHost = attachPointerHost(this.canvas, {
      inside: (x, y) => {
        const r = this.view.plotRect;
        return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
      },
      change: state => {
        this.pointerState = state;
        if (this.readsPointer()) this.scheduleRender();
      },
    });

    // Browser zoom / monitor change can flip devicePixelRatio without
    // changing CSS dims (so ResizeObserver doesn't fire). matchMedia
    // on `(resolution: NdppX)` reports a transition out of the current
    // dpr; once it does, we handle the resize and re-bind for the new
    // dpr.
    const watchDpr = (): void => {
      if (typeof window.matchMedia !== 'function') return;
      const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      const listener = (): void => {
        this.handleResize();
        watchDpr();
      };
      mq.addEventListener('change', listener, { once: true });
      this.removeDprListener = () => mq.removeEventListener('change', listener);
    };
    watchDpr();
  }

  /** Take a device, and make on it what every plot has: the axes. */
  private useGpu(
    gpu: WebGPUContext,
    text: TextRenderer | null,
    host: Pick<PlotServices, 'shaders' | 'tex'>
  ): void {
    this.gpu = gpu;
    this.services = {
      device: gpu.device,
      format: gpu.format,
      text,
      shaders: host.shaders,
      tex: host.tex,
    };
    this.view.maxCanvasPx = gpu.device.limits.maxTextureDimension2D;
    this.axesBackground = new AxesBackgroundLayer(this.services);
    this.axesForeground = new AxesForegroundLayer(this.services, this.axesBackground);
    this.axesForeground.onAxisLabels = () => {
      this.syncAxisLabels();
      this.publishDiagnostics();
      this.scheduleRender();
    };
  }

  /** Makes a device and its text renderer; set by `create`. */
  private makeGpu: (() => Promise<{ gpu: WebGPUContext; text: TextRenderer | null }>) | null = null;
  /**
   * Ticket 2607: the GPU device is gone (a driver reset, another GPU, the
   * browser's GPU process ending). Nothing is drawn while this is set.
   * `final` when no other device is coming.
   */
  private lost: { final: boolean; message: string } | null = null;
  /** When devices were lost lately (`performance.now()`). */
  private losses: number[] = [];

  /**
   * What the device in use refused and nothing in the library caught
   * (ticket 2820): each message once, however many frames repeat it, until
   * the next `set` or device.
   */
  private readonly uncaptured = new Set<string>();

  /** A GPU error with no cell to report it on: the frame it was in may show nothing. */
  private reportUncaptured(message: string): void {
    if (this.destroyed || this.lost) return;
    const seen = this.uncaptured;
    if (seen.has(message) || seen.size >= UNCAPTURED_MAX) return;
    seen.add(message);
    this.publishDiagnostics();
  }

  /** Notice when the device in use is lost, or refuses something. */
  private watchDevice(): void {
    const { device } = this.gpu;
    device.addEventListener('uncapturederror', ({ error }) => {
      if (this.gpu.device === device) this.reportUncaptured(error.message);
    });
    void device.lost.then(({ reason }) => {
      if (!this.destroyed && this.gpu.device === device) void this.deviceLost(reason);
    });
  }

  /**
   * The device is lost: say so, stop drawing, and unless something
   * destroyed it on purpose, get another and make everything again from
   * the live definition. A device lost again and again is not asked for
   * again: what the plot draws may be what loses it.
   */
  private async deviceLost(reason: GPUDeviceLostReason): Promise<void> {
    const now = performance.now();
    this.losses = [...this.losses.filter(t => now - t < LOSS_WINDOW_MS), now];
    const cause =
      reason === 'destroyed'
        ? 'it was destroyed'
        : this.losses.length > LOSSES_MAX
          ? `it was lost ${this.losses.length} times in a short while`
          : undefined;
    this.setLost(cause);
    if (cause !== undefined) return;
    for (const wait of RECOVERY_DELAYS_MS) {
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      if (this.destroyed) return;
      const made = await this.makeGpu?.().catch(() => null);
      if (!made) continue;
      if (this.destroyed) {
        made.text?.destroy();
        releaseWebGPU(made.gpu);
        return;
      }
      this.rebuildOn(made.gpu, made.text);
      return;
    }
    this.setLost('no other device could be had');
  }

  /** Stop drawing; `cause` says why no other device is coming. */
  private setLost(cause?: string): void {
    this.lost = {
      final: cause !== undefined,
      message:
        cause === undefined
          ? 'the GPU device was lost, so nothing is drawn; the plot is asking for another'
          : `the GPU device was lost, so nothing is drawn: ${cause}. Reload the page to draw again`,
    };
    // A pick waiting for a frame finds nothing.
    if (this.lost.final) this.frames.end();
    else this.frames.stop();
    this.publishDiagnostics();
  }

  /** Make everything the plot had on its lost device again on this one. */
  private rebuildOn(gpu: WebGPUContext, text: TextRenderer | null): void {
    const old = this.services;
    this.picker.reset();
    for (const layer of this.dataLayers.values()) layer.destroy();
    this.dataLayers.clear();
    this.gpuProblems.clear();
    this.uncaptured.clear();
    this.readout.reset();
    this.axesForeground.destroy();
    this.axesBackground.destroy();
    this.frameDepth?.destroy();
    this.frameDepth = null;
    this.useGpu(gpu, text, old);
    this.lost = null;
    this.frames.resume();
    this.watchDevice();
    // An attached layer's `init` runs again, with the new device. One that
    // throws is the host's to see, and takes nothing else with it.
    this.customLayers = this.customLayers.filter(layer => {
      try {
        layer.restart(this.services);
        return true;
      } catch (e) {
        console.error('versiera: an attached layer failed to start on a new GPU device', e);
        return false;
      }
    });
    old.text?.destroy();
    this.applyStyle();
    this.replan();
    this.staleHidden.clear();
    this.syncGestures(false);
    this.publishDiagnostics();
    this.scheduleRender();
  }

  /**
   * Re-render and queue a `view` event on every view change: pan, zoom,
   * reset, resize, auto-fit, or a `set` that changes `view`.
   */
  private watchView(): void {
    this.lastView = this.getView();
    this.view.subscribe(() => {
      this.scheduleRender();
      this.scheduleViewEvent();
    });
  }

  private scheduleViewEvent(): void {
    if (this.viewEventHandle !== null) return;
    this.viewEventHandle = requestAnimationFrame(() => {
      this.viewEventHandle = null;
      this.flushViewEvent();
    });
  }

  /** Send a `view` event if the view changed since the last one sent. */
  private flushViewEvent(): void {
    const view = this.getView();
    if (this.lastView !== null && JSON.stringify(view) === JSON.stringify(this.lastView)) return;
    this.lastView = view;
    for (const handler of [...this.viewListeners]) handler(structuredClone(view));
  }

  private handleResize(): void {
    this.view.remeasure();
    this.scheduleRender();
  }

  /**
   * Apply a declarative spec; reconcile against the previous one.
   *
   * Never throws for a bad definition (ADR D28 rule 6): every problem
   * becomes a diagnostic and the parts it does not affect still apply.
   * Throws a `TypeError` only when `input` is not JSON-shaped data (a
   * function, a class instance, a cycle). Does nothing on a destroyed plot.
   */
  set(input: unknown): void {
    if (this.destroyed) return;
    assertJsonShaped(input);
    // D66 (ticket 2633): a definition written in an older format is
    // brought to the current one first; what changed is reported below.
    const migrated = migrateDefinition(input);
    input = migrated.definition;
    // Ticket 2053: a color property written as a library's name alone
    // is an expression, as one written as a definition's name is. Asked
    // only of such a word, so the registry is read only then.
    const { spec, problems, cellIndices, cellPaths } = parsePlotSpecParts(input, {
      isLibraryName: name => {
        const registry = this.context.registry;
        return registry.hasOperation(name) || registry.getConstant(name) !== null;
      },
    });
    // Each input cell's id, written or assigned (I1, I2). Worked out over
    // the flat list as written (D61), so a cell dropped for a schema error
    // has one.
    const flat =
      spec.cells !== undefined ? flattenEntries((input as { cells: unknown[] }).cells).entries : [];
    const ids = spec.cells !== undefined ? this.live.ids.assign(flat.map(e => e.cell)) : undefined;
    const toDiagnostic = (
      p: {
        path: readonly (string | number)[];
        message: string;
        cellId?: string;
        limit?: LimitId;
      },
      severity: Diagnostic['severity']
    ): Diagnostic => {
      const d: Diagnostic = {
        severity,
        phase: 'schema',
        message: p.message,
        path: [...p.path],
        ...limitFields(p.limit),
      };
      const at =
        p.path[0] === 'cells'
          ? flat.findIndex(e => e.path.every((k, j) => k === p.path[j + 1]))
          : -1;
      const cellId = p.cellId ?? ids?.[at];
      if (cellId !== undefined) d.cellId = cellId;
      return d;
    };
    this.uncaptured.clear();
    this.schemaDiagnostics = [
      ...migrated.problems.map(p => toDiagnostic(p, 'error')),
      ...problems.map(p => toDiagnostic(p, 'error')),
      ...migrated.notes.map(n => toDiagnostic(n, n.severity ?? 'info')),
    ];

    // D25: the definition's `view` is the initial/reset value and the
    // viewer owns the live view, so an unchanged `view` keeps pan/zoom.
    // Range entries may be expressions (D26, ticket 0313); a bad one is
    // a schema diagnostic and its range falls back to the default.
    if (spec.view) {
      const resolved = resolveView(spec.view, viewExpressionEvaluator(this.context));
      for (const p of resolved.problems) {
        this.schemaDiagnostics.push({
          severity: 'error',
          phase: 'schema',
          message: p.message,
          path: p.path,
          ...limitFields(p.limit),
        });
      }
      this.view.applyDefinition(resolved.view);
      const before = JSON.stringify(this.timeView);
      // A stretch that starts somewhere new starts the clock there (ticket
      // 2775), on the first definition too: `[-2, 3]` plays from -2.
      const startOf = (t: TimeView) => t['time-range']?.[0] ?? 0;
      if (startOf(resolved.time) !== startOf(this.timeView)) {
        this.clock.time = startOf(resolved.time);
        this.publishTime();
      }
      this.timeView = resolved.time;
      this.clock.loop =
        resolved.time['time-loop'] === true
          ? (resolved.time['time-range'] ?? DEFAULT_TIME_RANGE)
          : null;
      if (JSON.stringify(this.timeView) !== before && this.lastView !== null)
        this.scheduleViewEvent();
    }

    // The top-level `display`'s expressions of constants fold to numbers,
    // and its color expressions to one color (tickets 0431, 2068), here;
    // one that reads a name is `inherited`: written on every cell that
    // does not set it (D58 P11, ticket 2277).
    const plotDisplay = resolvePlotDisplay(
      spec.display,
      plotDisplayEvaluator(this.context),
      plotColorEvaluator(this.context)
    );
    for (const p of plotDisplay.problems) {
      this.schemaDiagnostics.push({
        severity: 'error',
        phase: 'schema',
        message: p.message,
        path: ['display', p.key],
        ...limitFields(p.limit),
      });
    }

    // Ticket 0312: the definition's `style` applies over the theme and
    // the host's; a `set` without it keeps the last one, `{}` clears it.
    if (spec.style !== undefined) {
      // A grid step may be an expression of constants, folded here as a
      // view range is (D16, ticket 1386); a bad one is a schema diagnostic.
      const folded = foldGridSteps(spec.style, this.gridStepEvaluator());
      for (const p of folded.problems) {
        this.schemaDiagnostics.push({
          severity: 'error',
          phase: 'schema',
          message: p.message,
          path: ['style', ...p.path],
          ...limitFields(p.limit),
        });
      }
      this.definitionStyle = folded.style;
      this.applyStyle();
    }

    const live = this.live;
    live.document = nextDocument(live.document, input, spec);
    live.valueDiagnostics = [];
    if (spec.cells !== undefined) {
      // Notes (`{ id?, text }`, D27) are set aside here: they never reach
      // the parser or the planner. Statements and shader cells (D31) keep
      // their position in the input's flat list, which every path built
      // from here on counts in; `publishDiagnostics` turns it into the
      // path as written (D61 F3).
      const cells: ProgramCell[] = [];
      const indices: number[] = [];
      const notes: Identified<TextCell>[] = [];
      spec.cells.forEach((written, i) => {
        const index = cellIndices[i] ?? i;
        // `ids` covers every input cell whenever `spec.cells` is set.
        const id = ids?.[index] ?? written.id ?? '';
        const cell = { ...written, id };
        if (isTextCell(cell)) {
          notes.push(cell);
        } else {
          cells.push(cell);
          indices.push(index);
        }
      });
      // Sliders are read from the definition as written; a slider whose
      // literal is unchanged keeps the value `setValue` gave it. Only a
      // statement defines a name.
      const statements: Identified<Cell>[] = [];
      const statementIndices: number[] = [];
      cells.forEach((cell, i) => {
        if (isShaderCell(cell)) return;
        statements.push(cell);
        statementIndices.push(indices[i] ?? i);
      });
      const pathOf = (i: number): (string | number)[] => ['cells', statementIndices[i] ?? i];
      const shapes = statements.map(cell => this.shapeOf(cell.value));
      const analysis = analyzeSliders(
        statements,
        shapes,
        live,
        pathOf,
        (transform, name, lo, hi) => {
          const math = this.sliderMath();
          const made = sliderScale(src => math.compile(src), transform, name, lo, hi);
          return 'problem' in made ? made.problem : undefined;
        }
      );
      live.sliders = analysis.sliders;
      live.editables = analysis.editables;
      live.names = analysis.names;
      live.misplaced = analysis.misplaced;
      live.sliderDiagnostics = analysis.diagnostics;
      const inherited = inheritDisplay(cells, plotDisplay.inherited, isShaderCell);
      live.input = {
        cells: inherited.cells,
        written: cells,
        inherited: plotDisplay.inherited,
        inheritedKeys: inherited.keys,
        notes,
        display: plotDisplay.display,
        cellIndices: indices,
        cellPaths: new Map(cellIndices.map((index, i) => [index, cellPaths[i]])),
        view: spec.view,
      };
      // Tickets 0543, 2102: a set that changes only which cells are
      // `visible: false` is drawn again from the plan it has: nothing is
      // compiled, no layer is rebuilt.
      // A note's text is read by no cell, so typing in one plans nothing;
      // `ids` has the notes, so adding or removing one does (ticket 2603).
      const own = switchedOff(cells, plotDisplay.display);
      const inFolder = new Set(flat.flatMap((e, i) => (e.hidden && ids ? [ids[i]] : [])));
      const key = JSON.stringify([
        inherited.cells.map(withoutSwitch),
        withoutVisible(plotDisplay.display),
        indices,
        ids,
        // Of the view, only its names are planned: its ranges are the window's.
        viewNames(spec.view),
      ]);
      // Ticket 0619: `visible: false` on a cell that draws nothing is a
      // warning the plan reports, so a change to it there replans.
      // A folder's switch is none of the plan's: it is left out of `flipped`.
      const before = this.ownHidden;
      const flipped = [...own, ...before].filter(id => own.has(id) !== before.has(id));
      // With nothing flipped the plan is the one it has: a set that only
      // moves cells in or out of folders plans nothing (D61 F2).
      const samePlan =
        key === this.planKey && flipped.every(id => this.descriptions.get(id)?.drawnAs != null);
      this.inHiddenFolder = inFolder;
      this.setHiddenCells(own);
      this.planKey = key;
      if (!samePlan) this.replan();
      else this.followView();
      this.catchUpShown();
      this.applyFits();
      // Ticket 1387: the axis labels follow `view.axes` as written.
      const drawn = this.axisLabelsDrawn === true;
      if (this.syncAxisLabels() !== drawn) this.applyStyle();
    } else if (
      spec.display !== undefined &&
      live.input &&
      JSON.stringify(plotDisplay.inherited) !== JSON.stringify(live.input.inherited)
    ) {
      // D58 P11: the cells inherit other expressions, so they are planned again.
      const inherited = inheritDisplay(live.input.written, plotDisplay.inherited, isShaderCell);
      live.input = {
        ...live.input,
        cells: inherited.cells,
        inherited: plotDisplay.inherited,
        inheritedKeys: inherited.keys,
        display: plotDisplay.display,
      };
      this.setHiddenCells(switchedOff(live.input.cells, plotDisplay.display));
      this.planKey = undefined;
      this.replan();
      this.catchUpShown();
      this.applyFits();
    } else if (spec.display !== undefined) {
      // Display-only update: push new display through to existing layers.
      // The plot level's folded values are numbers and colors, so nothing
      // is compiled.
      if (live.input) live.input = { ...live.input, display: plotDisplay.display };
      // The key holds the display it was planned with, which is not this one.
      this.planKey = undefined;
      // D47 N7: a plot-level `visible` is the default for every cell.
      if (live.input) {
        this.setHiddenCells(switchedOff(live.input.cells, plotDisplay.display));
        this.catchUpShown();
      }
      // Ticket 2062: unless it changes which cells take a default color,
      // or which regions are dashed, which the plan carries.
      if (displayReplans(this.programInput, live.input?.cells ?? [], plotDisplay.display))
        this.replan();
      else this.applyDisplayUpdate(plotDisplay.display);
      this.applyFits();
    }

    // D27: absent `interactions` means all three. A later set without the
    // key keeps whatever is attached, so `[]` (a static figure) sticks.
    const interactions =
      spec.interactions ?? (this.detachInteractions === null ? DEFAULT_INTERACTIONS : undefined);
    if (interactions !== undefined) this.interactionList = interactions;
    this.syncGestures(interactions !== undefined);

    this.publishDiagnostics();
    this.scheduleRender();
  }

  /**
   * After a `set` that kept the plan: what reads the window (`view(u, v)`,
   * D50 F5) follows a range it changed. The next frame shows the layers
   * the view, as after a pan, unless an axis is fitted to them: `getView`
   * tells its range as soon as `set` returns.
   */
  private followView(): void {
    const ev = this.evaluator;
    if (ev === null) return;
    const moved = this.writeWindow(ev);
    if (moved.length > 0) this.runUniformStages(ev, moved);
    if (!this.view.fits('x') && !this.view.fits('y')) return;
    for (const [id, layer] of this.dataLayers) {
      if (!this.hiddenCells.has(id)) layer.setView(this.view);
    }
  }

  /** The cells left out of the picture: those switched off themselves, and a hidden folder's. */
  private setHiddenCells(own: ReadonlySet<string>): void {
    this.ownHidden = own;
    this.hiddenCells = new Set([...own, ...this.inHiddenFolder]);
  }

  /**
   * Attach the gestures (ticket 0494): `interactionList`, plus point drags
   * when some drawn point is draggable. Re-attaches when `force`, or when
   * whether any point is draggable changed, so a figure with none (and
   * `interactions: []`) attaches nothing and keeps the page's touch
   * scrolling.
   */
  private syncGestures(force: boolean): void {
    this.drags.reset();
    const list = this.interactionList;
    if (!list) return;
    const handles = this.drags.handles();
    this.syncDraggable(handles);
    const drags = handles.length > 0;
    if (!force && drags === this.pointDrags) return;
    this.pointDrags = drags;
    this.detachInteractions?.();
    this.detachInteractions = attachInteractions(list, {
      view: this.view,
      canvas: this.canvas,
      onChange: () => {
        this.lastGesture = performance.now();
        this.scheduleRender();
      },
      ...(drags ? { drag: this.pointDragHooks() } : {}),
    });
  }

  /**
   * Ticket 2228: tell each points layer which of its points have a drag
   * handle, which it draws with the handle's defaults, and set each
   * cell's `draggable`. A cell whose points are all handles, or none,
   * reads it as a uniform, true or false. A cell with both reads it per
   * point, as a collection reads `selected` (`memberState`): its layer
   * takes each number's and each color's two values (ticket 2437), and a
   * property it draws as one value for every point (a halo color) is a
   * `not-supported` warning, drawn as not draggable. Runs the uniform
   * stages that changes, as a slider does: nothing is compiled.
   */
  private syncDraggable(handles: readonly PointHandle[]): void {
    const byCell = new Map<string, Set<number>>();
    for (const h of handles) {
      let set = byCell.get(h.cellId);
      if (!set) byCell.set(h.cellId, (set = new Set()));
      set.add(h.index);
    }
    for (const [id, layer] of this.dataLayers) {
      pointsOf(layer)?.setHandles(byCell.get(id) ?? null);
    }
    const ev = this.evaluator;
    const plan = this.compiled?.plan;
    this.draggableDiagnostics = [];
    if (!ev || !plan) return;
    const stages = new Set<StageId>();
    for (const [cellId, symbol] of this.stateSliders(plan, draggableSliderName)) {
      const points = pointsOf(this.dataLayers.get(cellId));
      const mixed = points?.handles === 'some';
      const value = points?.handles === 'all' ? 1 : 0;
      for (const st of ev.setUniform(symbol, value)) stages.add(st);
      if (!points) continue;
      if (!mixed) {
        points.setDraggableState(null);
        continue;
      }
      const applied = this.draggablePerPoint(cellId, symbol, points);
      this.draggableDiagnostics.push(
        ...this.perMemberProblems(plan, cellId, symbol, applied, 'draggable')
      );
    }
    if (stages.size > 0) this.runUniformStages(ev, [...stages]);
  }

  /** A slider moved: the points of a cell with both kinds take their new values. */
  private syncDraggablePerPoint(): void {
    const plan = this.compiled?.plan;
    if (!plan) return;
    for (const [cellId, symbol] of this.stateSliders(plan, draggableSliderName)) {
      const layer = pointsOf(this.dataLayers.get(cellId));
      if (layer?.handles === 'some') {
        this.draggablePerPoint(cellId, symbol, layer);
      }
    }
  }

  /**
   * Tickets 2228, 2437: hand a points layer whose points are some
   * handles and some not what `draggable` changes (`memberState`). The
   * properties it took.
   */
  private draggablePerPoint(
    cellId: string,
    symbol: SymbolId,
    points: PointsLayer
  ): readonly string[] {
    if (!this.evaluator) return [];
    const state = this.memberStateOf(
      cellId,
      symbol,
      new Map([[symbol, 1]]),
      new Map([[symbol, 0]])
    );
    return points.setDraggableState(state);
  }

  /** `memberState` of a cell on the evaluator now. */
  private memberStateOf(
    cellId: string,
    symbol: SymbolId,
    on: ReadonlyMap<SymbolId, number>,
    off: ReadonlyMap<SymbolId, number>
  ): MemberState {
    const takes = this.declaredProperties(cellId);
    return memberState(this.evaluator!, this.compiled?.plan, takes, cellId, symbol, on, off);
  }

  /** The gesture hooks for the draggable points (ticket 0494). */
  private pointDragHooks(): PointDragHooks {
    return {
      pick: (x, y, touch) => {
        const hit = this.drags.grab(x, y, touch);
        if (hit) this.frames.keepWarm(WARM_MS.hover);
        return hit;
      },
      move: (target, x, y) => {
        this.frames.keepWarm(WARM_MS.held);
        const handle = target as PointHandle;
        this.drags.hold(handle);
        this.selectDragged(handle, x, y);
        this.drags.moveTo(handle, x, y);
      },
      // The readout is for what is under the pointer again.
      end: () => {
        this.frames.coolDown();
        this.readout.dropped(this.drags.release());
      },
    };
  }

  /**
   * A point that is dragged is selected, from its first move (D59 P3,
   * ticket 2668). A click before it still being picked selects nothing.
   */
  private selectDragged({ cellId, index }: PointHandle, x: number, y: number): void {
    if (this.selected?.cellId === cellId && this.selected.member === index) return;
    this.clicks++;
    const [px, py] = canvasToData(x, y, this.view.viewport, this.view.plotRect);
    const hit: PickHit = { cellId, member: index, kind: 'drawing', point: [px, py] };
    this.changeSelection({ cellId, member: index }, hit, true);
  }

  /** Write a drag's values, every one before a stage runs at a place it moved only half way to. */
  private writeDrag(writes: readonly DragWrite[]): void {
    const written = writes.flatMap(w => {
      if ('slider' in w) return this.writeSlider(w.slider, w.value);
      return (
        (w.part
          ? this.writeEditablePart(w.editable, w.part, w.value)
          : this.writeEditable(w.editable, w.value)) ?? []
      );
    });
    if (written.length > 0) this.commitValues(written);
  }

  /**
   * What is drawn at (x, y), canvas CSS pixels (D59 P1, P2): the cell,
   * the member of its collection, the kind of thing hit and the point in
   * data coordinates, or null for nothing. Within `options.radius` the
   * nearest hit wins, points (markers, text, TeX) before lines before
   * fills; a draggable point under the pointer wins over everything.
   * What is drawn on top wins, with the coverage drawn: a line's width
   * and dashes, `omit`, a field's undefined pixels.
   *
   * At rest the plot draws its pick pass once after the scene changes
   * and keeps it, so a pick is a lookup and the promise is already
   * resolved; while the view moves or the plot animates, each pick draws
   * the pass in a window around the position. A plot nobody picks from
   * never draws it.
   */
  pick(x: number, y: number, options: PickOptions = {}): Promise<PickHit | null> {
    return this.picker.pick(x, y, options);
  }

  /**
   * Everything drawn at (x, y), canvas CSS pixels, within
   * `options.radius` (D59 P3): one hit per cell and member, in stacking
   * order, the drawing on top first; within a cell, as `pick` ranks
   * them. Draws the pick pass of each cell in a window around the
   * position.
   */
  pickAll(x: number, y: number, options: PickOptions = {}): Promise<PickHit[]> {
    return this.picker.pickAll(x, y, options);
  }

  /** Whether the view or the drawing moves on its own: a gesture, or an animated plot. */
  private viewMoving(): boolean {
    return performance.now() - this.lastGesture < GESTURE_SETTLE_MS || this.animating();
  }

  /** Whether the plot draws frame after frame: its clock runs and something reads it, or an attached layer asks to. */
  private animating(): boolean {
    return (
      this.customLayers.some(l => l.renderMode === 'continuous') ||
      (this.evaluator?.plan.continuous === true && this.clock.running)
    );
  }

  /** Whether a cell is drawn now: not left out, switched off or hidden. */
  private isDrawn(cellId: string): boolean {
    return !this.omitted(cellId) && !this.notDrawn?.has(cellId) && !this.hiddenCells.has(cellId);
  }

  /** The cells' layers drawn now, in the order drawn: the cell on top last. */
  private drawnLayers(): [string, Layer][] {
    return [...this.dataLayers].filter(([id]) => this.isDrawn(id)).reverse();
  }

  /**
   * The plot rectangle in device pixels, as `render` scissors a clipped
   * layer: inside the canvas, and empty (zero wide or tall) on a canvas
   * its margins leave no room in. The rectangle itself is negative
   * there, and `setScissorRect` threw on it (ticket 2572).
   */
  private layerScissor(): PixelRect {
    const r = this.view.plotRect;
    const dpr = this.view.dpr;
    const fit = (lo: number, size: number, max: number): [number, number] => {
      const a = Math.min(max, Math.max(0, Math.round(lo * dpr)));
      return [a, Math.min(max - a, Math.max(0, Math.round(size * dpr)))];
    };
    const [x, width] = fit(r.x, r.width, this.canvas.width);
    const [y, height] = fit(r.y, r.height, this.canvas.height);
    return { x, y, width, height };
  }

  /**
   * Select a drawing from the host (D59 P3): the cell `cellId` and the
   * member of its collection (default 0), or null to clear the
   * selection. The plot shows nothing by itself: display expressions
   * that read `selected` draw it, and `selectionHalo` if the host asks
   * for it. Fires `select` when the selection
   * changes. Throws for an id that is not one of `cellIds()`.
   */
  select(cellId: string | null, member?: number): void {
    if (cellId !== null && !this.cellIds().includes(cellId)) {
      throw new RangeError(`Plot.select: no cell ${JSON.stringify(cellId)}`);
    }
    const index = member ?? 0;
    if (cellId !== null && !(Number.isInteger(index) && index >= 0)) {
      throw new RangeError(`Plot.select: member ${index} is not a whole number`);
    }
    const next = cellId === null ? null : { cellId, member: index };
    this.changeSelection(next, next, member !== undefined);
  }

  /**
   * Draw `selectionHalo` round these cells' drawings too, as an editor
   * does for a group of them (ticket 2682). None of them is selected: no
   * event fires and no expression reads it. The next call replaces them,
   * and the next `select`, click or tap clears them. Throws for an id
   * that is not one of `cellIds()`.
   */
  highlight(cellIds: readonly string[]): void {
    const known = this.cellIds();
    const unknown = cellIds.find(id => !known.includes(id));
    if (unknown !== undefined) {
      throw new RangeError(`Plot.highlight: no cell ${JSON.stringify(unknown)}`);
    }
    this.highlighted = new Set(cellIds);
    this.syncHalos();
    this.scheduleRender();
  }

  /** The selection (D59 P3): the cell and member selected, or null. */
  selection(): Selection | null {
    return this.selected ? { cellId: this.selected.cellId, member: this.selected.member } : null;
  }

  /** A click or tap (ticket 2314): select what is drawn there, or clear on empty space. */
  private clickAt(x: number, y: number, touch: boolean): void {
    const click = ++this.clicks;
    void this.pick(x, y, { radius: touch ? TOUCH_SELECT_RADIUS_PX : SELECT_RADIUS_PX }).then(
      hit => {
        if (this.destroyed || click !== this.clicks) return;
        this.changeSelection(hit ? { cellId: hit.cellId, member: hit.member } : null, hit, true);
        if (touch) this.readout.tapped(x, y, hit);
        else this.readout.update();
      }
    );
  }

  private pointerMoved(x: number, y: number, touch: boolean): void {
    this.hover.moved(x, y);
    if (!touch) this.readout.moved(x, y);
  }

  private pointerLeft(touch: boolean): void {
    this.hover.left();
    if (!touch) this.readout.left();
  }

  /**
   * Whether a cell's `point-draggable` holds now (ticket 2858): `true` or
   * `false` as written, its own or the plot level's, or a condition's
   * value. One that is not defined leaves the points draggable, as an
   * undefined `visible` leaves a drawing drawn.
   */
  private pointDraggable(cellId: string): boolean {
    const input = this.live.input;
    const own = input?.cells.find(c => c.id === cellId)?.display?.[POINT_DRAGGABLE];
    if (typeof own === 'string') return this.displayValues.get(cellId)?.[POINT_DRAGGABLE] !== 0;
    return (own ?? input?.display?.[POINT_DRAGGABLE]) !== false;
  }

  /** `describe`'s `fixed` (ticket 2860): why no point of the cell can be dragged now. */
  private fixedPoints(cellId: string): string | undefined {
    const kind = this.compiled?.plan.cells[cellId]?.drawing.drawable.kind;
    if (kind !== 'point' && kind !== 'point-set') return undefined;
    const input = this.live.input;
    const display = input?.cells.find(c => c.id === cellId)?.display;
    if (!this.pointDraggable(cellId)) {
      const own = display?.[POINT_DRAGGABLE];
      if (typeof own === 'string') return `\`${own}\` is false now`;
      return own === false
        ? '`point-draggable` is false'
        : "`point-draggable` is false in the plot's `display`";
    }
    const drags = display?.['point-drags'] ?? input?.display?.['point-drags'];
    return this.drags.fixed(cellId, Array.isArray(drags) ? (drags as string[]) : undefined);
  }

  /** A cell's `display.readout` as written, its own or the plot level's. */
  private readoutOf(cellId: string): unknown {
    const input = this.live.input;
    const own = input?.cells.find(c => c.id === cellId)?.display?.[READOUT];
    return own ?? input?.display?.[READOUT];
  }

  /**
   * Whether a cell's `readout` (D59 P4, ticket 2315) holds now for a
   * member of its drawing, which reads its own `selected` and
   * `draggable`; with no member, whether it holds for any.
   */
  private readoutOn(cellId: string, member?: number): boolean {
    const own = this.readoutOf(cellId);
    if (typeof own !== 'string') return own === true;
    const ev = this.evaluator;
    const plan = this.compiled?.plan;
    if (!ev || !plan) return false;
    const selection = this.selected?.cellId === cellId ? this.selected.member : null;
    const layer = this.dataLayers.get(cellId);
    const handle = (i: number) => isPointsLayer(layer) && layer.isHandleMember(i);
    const states: [SymbolId | undefined, readonly number[]][] = [
      [
        this.selectionSliders(plan).get(cellId),
        member !== undefined ? [member === selection ? 1 : 0] : selection === null ? [0] : [0, 1],
      ],
      [
        this.stateSliders(plan, draggableSliderName).get(cellId),
        member !== undefined ? [handle(member) ? 1 : 0] : [0, 1],
      ],
    ];
    let ways: Map<SymbolId, number>[] = [new Map()];
    for (const [symbol, values] of states) {
      if (symbol === undefined) continue;
      ways = ways.flatMap(w => values.map(v => new Map([...w, [symbol, v]])));
    }
    return ways.some(w => {
      const v = ev.displayAt(cellId, w)[READOUT];
      return v !== undefined && v !== 0 && !Number.isNaN(v);
    });
  }

  /**
   * Whether some drawing has a readout now, or ever: one that shows when
   * its cell is selected (a string, `readoutOn`) may, though it is not on yet.
   */
  private someReadout(when: 'now' | 'ever'): boolean {
    return [...this.dataLayers.keys()].some(
      id => (when === 'ever' && typeof this.readoutOf(id) === 'string') || this.readoutOn(id)
    );
  }

  /** The label and the dot of a hit, by the canvas position `at`. */
  private readoutFor(hit: PickHit, at: [number, number]): Readout {
    const { viewport, plotRect } = this.view;
    const kind = this.currentResolutions.find(r => r.cell.id === hit.cellId)?.drawing?.kind;
    const curve = kind !== undefined && CURVE_KINDS.has(kind);
    const span = ([a, b]: readonly [number, number], px: number) => Math.abs(b - a) / px;
    const parameter = this.curveParameter(hit.cellId);
    const [dx, dy] = dataToCanvas(hit.point[0], hit.point[1], viewport, plotRect);
    // The cell selected (in the plot, or by an editor's row) gets a
    // crosshair through the point read, inside the plot area (ticket 2729).
    const { x: left, y: top, width, height } = plotRect;
    const inside = dx >= left && dx <= left + width && dy >= top && dy <= top + height;
    const crossed = inside && this.selected?.cellId === hit.cellId;
    return {
      lines: readoutLines(hit, {
        collection: this.dataLayers.get(hit.cellId)?.isCollection?.() ?? false,
        ...(parameter !== undefined ? { parameter } : {}),
        unitsPerPixel: [
          span(viewport.xRange, plotRect.width),
          span(viewport.yRange, plotRect.height),
        ],
      }),
      at,
      ...(curve ? { dot: [dx, dy] as const } : {}),
      ...(crossed
        ? {
            cross: {
              at: [dx, dy] as const,
              area: [left, top, left + width, top + height] as const,
            },
          }
        : {}),
    };
  }

  /** The name a cell's curve gives its parameter: `t`, for most. */
  private curveParameter(cellId: string): string | undefined {
    const plan = this.compiled?.plan;
    for (const s of plan?.stages ?? []) {
      if (s.kind !== 'cpu-sample-sweep' || s.cellId !== cellId || s.output.kind !== 'curves') {
        continue;
      }
      // `bound:<cell>/t`, with `@<offset>` after it when the cell binds `t` twice.
      const id = String(s.output.along);
      const name = id.slice(id.lastIndexOf('/') + 1).split('@')[0];
      return name === '' ? undefined : name;
    }
    return undefined;
  }

  /** Set the selection; on a change, draw it and fire `select` with `event` (or the selection). */
  private changeSelection(
    next: Selection | null,
    event: Selection | null = next,
    picked = false
  ): void {
    if (this.highlighted.size) this.highlight([]);
    const prev = this.selected;
    const same = prev?.cellId === next?.cellId && prev?.member === next?.member;
    if (same && (next === null || picked === this.picked)) return;
    this.picked = next !== null && picked;
    if (same) {
      // The same selection, now picked or no longer: only its halo changes.
      this.syncHalos();
      this.scheduleRender();
      return;
    }
    this.selected = next;
    this.syncSelection();
    this.publishDiagnostics();
    this.readout.update();
    for (const l of [...this.selectListeners]) l(next ? event : null);
  }

  /**
   * The hidden slider of each drawn cell whose display expressions read
   * `selected` (ticket 2314, `selectionSliderName`), by cell id.
   */
  private selectionSliders(plan: Plan): Map<string, SymbolId> {
    return this.stateSliders(plan, selectionSliderName);
  }

  /**
   * The hidden slider `nameOf` names for each drawn cell whose display
   * expressions read it (`selected`, ticket 2314; `draggable`, ticket
   * 2228), by cell id.
   */
  private stateSliders(plan: Plan, nameOf: (cellId: string) => string): Map<string, SymbolId> {
    const out = new Map<string, SymbolId>();
    const sliders = new Set(
      plan.slots.flatMap(s => (s.source.kind === 'slider' ? [s.source.symbol] : []))
    );
    for (const cellId of this.dataLayers.keys()) {
      const symbol = symbolId(`def:${nameOf(cellId)}`);
      if (sliders.has(symbol)) out.set(cellId, symbol);
    }
    return out;
  }

  /**
   * Draw the selection (D59 P3, ticket 2314). A selection whose cell is
   * gone is cleared. Each cell that reads `selected` takes it: a
   * collection draws its selected member apart (`Layer.selectMembers`),
   * its slider left false; a single drawing reads its slider, true when
   * it is the selection. Runs the uniform stages that changes, as a
   * slider does: no compile, no shader, no pipeline.
   */
  private syncSelection(): void {
    // A cell whose renderer is still loading keeps it: the plan that
    // follows the load comes here again (ticket 2790).
    const awaited =
      this.selected !== null &&
      (this._loadingRenderers?.size ?? 0) > 0 &&
      this.live.ids.ids().includes(this.selected.cellId);
    if (this.selected && !awaited && !this.dataLayers.has(this.selected.cellId)) {
      this.selected = null;
      for (const l of [...this.selectListeners]) l(null);
    }
    this.syncHalos();
    this.selectionDiagnostics = [];
    const ev = this.evaluator;
    const plan = this.compiled?.plan;
    if (!ev || !plan) return;
    const stages = new Set<StageId>();
    const problems: Diagnostic[] = [];
    for (const [cellId, symbol] of this.selectionSliders(plan)) {
      const member = this.selected?.cellId === cellId ? this.selected.member : null;
      const applied = this.selectMembersOf(cellId, symbol, member);
      const value = applied === null && member !== null ? 1 : 0;
      for (const s of ev.setUniform(symbol, value)) stages.add(s);
      if (applied !== null) {
        problems.push(...this.perMemberProblems(plan, cellId, symbol, applied, 'selected'));
      }
    }
    this.selectionDiagnostics = problems;
    if (stages.size > 0) this.runUniformStages(ev, [...stages]);
    this.scheduleRender();
  }

  /** Give each layer the selection's halo, or take it away. */
  private syncHalos(): void {
    const halo = this.selectionHalo;
    // A cell selected whole, or highlighted: all of it, faintly.
    const faint: SelectionHalo | null = halo && {
      ...halo,
      color: [halo.color[0], halo.color[1], halo.color[2], halo.color[3] * REST_GLOW],
    };
    for (const [id, layer] of this.dataLayers) {
      const selected = this.selected?.cellId === id ? this.selected : null;
      if (!halo || !faint) layer.highlight?.(null);
      // The member picked takes the halo whole, and the rest of its cell
      // faintly: the cell is what a reader edits (ticket 2669), and the
      // member is what they pointed at.
      else if (selected && this.picked)
        layer.highlight?.({ ...halo, member: selected.member, rest: true });
      else if (selected || this.highlighted.has(id)) layer.highlight?.({ ...faint, member: 'all' });
      else layer.highlight?.({ ...halo, member: null });
    }
  }

  /** A slider moved: the collections' selected members take their new values. */
  private syncMemberSelection(): void {
    const plan = this.compiled?.plan;
    if (!plan) return;
    for (const [cellId, symbol] of this.selectionSliders(plan)) {
      const member = this.selected?.cellId === cellId ? this.selected.member : null;
      this.selectMembersOf(cellId, symbol, member);
    }
  }

  /**
   * Hand a collection's layer its selected member and what `selected`
   * changes (`memberState`). Null when the cell's drawing is not a
   * collection. In a set whose points are some handles and some not, the
   * selected point is read with its own `draggable` (ticket 2437).
   */
  private selectMembersOf(
    cellId: string,
    symbol: SymbolId,
    member: number | null
  ): readonly string[] | null {
    const ev = this.evaluator;
    const layer = this.dataLayers.get(cellId);
    if (!ev || !layer?.selectMembers) return null;
    const plan = this.compiled?.plan;
    const drag = plan ? this.stateSliders(plan, draggableSliderName).get(cellId) : undefined;
    const handle =
      drag !== undefined &&
      member !== null &&
      isPointsLayer(layer) &&
      layer.handles === 'some' &&
      layer.isHandleMember(member);
    const at = (v: number) =>
      new Map(
        handle
          ? [
              [symbol, v],
              [drag, 1],
            ]
          : [[symbol, v]]
      );
    // No member of this cell selected: nothing to read.
    const selection: MemberSelection =
      member === null
        ? { member, values: {} }
        : { member, ...this.memberStateOf(cellId, symbol, at(1), at(0)) };
    return layer.selectMembers(selection);
  }

  /** The display properties a cell's drawing has, or undefined when unknown. */
  private declaredProperties(cellId: string): Set<string> | undefined {
    const declared = this.descriptions.get(cellId)?.properties;
    return declared ? new Set(declared.map(p => p.name)) : undefined;
  }

  /**
   * The `not-supported` warnings of a collection's display properties
   * that read `selected` (or a set's that read `draggable`) and that its
   * layer does not draw per member (`applied`): a property drawn as one
   * value for the whole drawing, such as a halo color or a dash pattern.
   * Every member is drawn as not selected there.
   */
  private perMemberProblems(
    plan: Plan,
    cellId: string,
    symbol: SymbolId,
    applied: readonly string[],
    name: 'selected' | 'draggable'
  ): Diagnostic[] {
    const out: Diagnostic[] = [];
    const indices = this.live.input?.cellIndices;
    const index = this.live.input?.cells.findIndex(c => c.id === cellId) ?? -1;
    const inherited = this.live.input?.inheritedKeys.get(cellId);
    const takes = this.declaredProperties(cellId);
    for (const [property, entry] of Object.entries(plan.display[cellId] ?? {})) {
      // A property the plot level gives every cell and this drawing has not.
      if (takes && !takes.has(property)) continue;
      // The plot reads a `readout` for the member under the pointer (`readoutOn`).
      if (applied.includes(property) || property === READOUT) continue;
      if (!displayReads(plan, entry, symbol)) continue;
      out.push({
        severity: 'warning',
        phase: 'plan',
        ...limitFields('display-not-per-sample'),
        message: limitMessage(
          'display-not-per-sample',
          name === 'selected'
            ? `\`${property}\` reads \`selected\`, which each member of the collection reads for itself`
            : `\`${property}\` reads \`draggable\`, true on some points of the set only`,
          name === 'selected'
            ? 'every member is drawn as not selected there'
            : 'every point is drawn as not draggable there'
        ),
        cellId,
        path: inherited?.has(property)
          ? ['display', property]
          : ['cells', indices?.[index] ?? index, 'display', property],
      });
    }
    return out;
  }

  /**
   * Set a live value (ADR D28 §1, D60 E5). `name` is the name the cell
   * defines: `k` for `k := 3` with a `slider` key, `on` for a checkbox,
   * `P` for `{ "value": "P := (1, 2)", "editable": true }`. `value` is
   * what the cell holds: a number, `true` or `false`, `[x, y]` for a
   * point, `[re, im]` for a complex number, an array of those for a list
   * (which keeps its length). A slider's value outside its range is
   * clamped, with a `warning` diagnostic. Every cell that reads the name
   * redraws, and the `value` event fires. The host sets a value whose
   * `editable` is false or a condition that is false now: that switches
   * off the controls, not the host.
   *
   * A value of another shape or length, or a number that is not finite,
   * changes nothing and is an `error` diagnostic at the cell, cleared by
   * the next `setValue` or `set`.
   *
   * Throws when `name` is not live — unknown, a constant, a function or
   * an invalid declaration: that is a programming error in the caller,
   * not a user error. Does nothing on a destroyed plot.
   *
   * Nothing is parsed or compiled again (ticket 0057): the value goes
   * to the evaluator as uniforms, which re-run only the stages that read
   * it. A curve re-samples; a field writes its uniform buffer and builds
   * no shader module or pipeline (ticket 0248).
   */
  setValue(name: string, value: PlotValue): void {
    if (this.destroyed) return;
    const live = this.live;
    const editable = live.editables.get(name);
    if (editable !== undefined) {
      const change = this.writeEditable(editable, value);
      if (change) this.commitValues([change]);
      return;
    }
    const info = live.names.get(name);
    if (info?.kind === 'destructured') {
      // Owner, 2026-12-17 (ticket 2377): a name of an editable destructure
      // sets its own component of the tuple.
      const whole = info.of === undefined ? undefined : live.editables.get(info.of);
      const part = whole?.parts?.find(p => p.name === name);
      if (whole !== undefined && part) {
        const change = this.writeEditablePart(whole, part, value);
        if (change) this.commitValues([change]);
        return;
      }
    }
    const slider = live.sliders.get(name);
    if (slider === undefined) throw new Error(notSliderMessage(name, info));
    if (slider.checkbox) {
      // Ticket 2261: a checkbox takes `true` or `false`.
      if (typeof value !== 'boolean') {
        this.refuseValue(slider.cellId, slider.path, `${name} takes \`true\` or \`false\``, value);
        return;
      }
      slider.value = value ? 1 : 0;
      this.commitValues([
        { stages: this.writeUniform(checkboxName(name), slider.value), event: { name, value } },
      ]);
      return;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.refuseValue(slider.cellId, slider.path, `${name} takes a finite number`, value);
      return;
    }
    this.commitValues([this.writeSlider(slider, value)]);
  }

  /**
   * What follows values written into the evaluator, one or several at
   * once: the stages they moved run, each once, then every listener
   * hears each value.
   */
  private commitValues(written: readonly WrittenValue[]): void {
    this.live.valueDiagnostics = written.flatMap(w => w.problem ?? []);
    const ev = this.evaluator;
    if (ev) this.runUniformStages(ev, [...new Set(written.flatMap(w => w.stages))]);
    this.publishDiagnostics();
    for (const { event } of written) {
      for (const handler of [...this.live.valueListeners]) handler(event);
    }
    this.scheduleRender();
  }

  /** Write a slider's number, held to its range and its steps. */
  private writeSlider(slider: SliderState, value: number): WrittenValue {
    const { name, min, max } = slider;
    const clamped = clamp(value, min, max);
    // A stepped slider takes its steps only, as its range input and a
    // handle's drag do (ticket 2172): analysis reads `n` with `step: 1` as
    // a whole number.
    const next = sliderValueAt(clamped, slider);
    slider.value = next;
    return {
      stages: this.writeUniform(name, next),
      event: { name, value: next },
      ...(clamped === value
        ? {}
        : {
            problem: {
              severity: 'warning',
              phase: 'resolve',
              message:
                `${value} is outside the slider range [${min}, ${max}] ` +
                `of \`${name}\`; it was set to ${next}`,
              cellId: slider.cellId,
              path: [...slider.path],
            },
          }),
    };
  }

  /**
   * Owner, 2026-12-17 (ticket 2377): `setValue(a, value)` for the name
   * `a` of an editable destructure `(a, b) := (1, 2)`: `value` is that
   * component's, checked against its type, and the tuple is written with
   * the others as they are. The `value` event names `a` and carries its
   * part, as `setValue` was given it.
   */
  private writeEditablePart(
    e: EditableState,
    { name, path }: NonNullable<EditableState['parts']>[number],
    value: PlotValue
  ): WrittenValue | undefined {
    const ev = this.evaluator;
    const entry = this.compiled?.plan.editables?.[e.cellId];
    const now = ev?.editable(e.cellId);
    if (ev === null || entry === undefined || now === undefined) {
      throw new Error(notSliderMessage(name, { cellId: e.cellId, kind: 'invalid-editable' }));
    }
    const type = typeAt(entry.type, path);
    const problem =
      editableValueProblem({ ...entry, name, type }, value) ??
      (hasNonFinite(value) ? `${name} takes finite numbers` : undefined);
    if (problem !== undefined) {
      this.refuseValue(e.cellId, e.path, problem, value);
      return undefined;
    }
    return this.writeEditable(e, withValueAt(now, path, value), name);
  }

  /**
   * D60 E5 (ticket 2376): `setValue` on an editable cell without `slider`
   * or `checkbox`. The evaluator checks the shape (`editableValueProblem`,
   * so a shape math adds needs nothing here) and writes the numbers.
   * `part` (ticket 2377): the name of a destructure's component that was
   * set, which the `value` event then names, with that component's value.
   */
  private writeEditable(
    e: EditableState,
    value: PlotValue,
    part?: string
  ): WrittenValue | undefined {
    const ev = this.evaluator;
    const entry = this.compiled?.plan.editables?.[e.cellId];
    if (ev === null || entry === undefined) {
      throw new Error(notSliderMessage(e.name, { cellId: e.cellId, kind: 'invalid-editable' }));
    }
    const problem =
      editableValueProblem(entry, value) ??
      (hasNonFinite(value) ? `${e.name} takes finite numbers` : undefined);
    if (problem !== undefined) {
      this.refuseValue(e.cellId, e.path, problem, value);
      return undefined;
    }
    const stages = ev.setEditable(e.cellId, value);
    const now = ev.editable(e.cellId)!;
    e.value = now;
    const at = part === undefined ? undefined : e.parts?.find(p => p.name === part);
    return {
      stages,
      event: at ? { name: at.name, value: valueAt(now, at.path) } : { name: e.name, value: now },
    };
  }

  /**
   * D60 E5: a `setValue` of the wrong shape changes nothing and is an
   * error at the cell until the next `setValue` or `set`.
   */
  private refuseValue(
    cellId: string,
    path: readonly (string | number)[],
    problem: string,
    value: unknown
  ): void {
    this.live.valueDiagnostics = [
      {
        severity: 'error',
        phase: 'resolve',
        message: `Plot.setValue: ${problem}, not ${describeValue(value)}; the value is unchanged`,
        cellId,
        path: path.slice(0, 2),
      },
    ];
    this.publishDiagnostics();
  }

  /**
   * Where the values of the slider `name` sit on its track (ticket 2857),
   * for a page that draws its own control: `to` a position between `min`
   * and `max`, `from` back. `null` for a name that is no slider, and for
   * a slider with no `transform`, which is linear.
   */
  sliderScale(name: string): SliderScale | null {
    const s = this.live.sliders.get(name);
    if (s?.transform === undefined) return null;
    const math = this.sliderMath();
    const made = sliderScale(src => math.compile(src), s.transform, name, s.min, s.max);
    return 'scale' in made ? made.scale : null;
  }

  private sliderMath(): ReturnType<typeof createMath> {
    return (this.transformMath ??= createMath({
      libraries: this.libraries,
      unsafeEval: this.unsafeEval,
    }));
  }

  /**
   * A live value (D60 E5): a slider's number, a checkbox's boolean
   * (ticket 2261), an editable cell's value in the shape `setValue`
   * takes; `undefined` when `name` is none of these.
   */
  getValue(name: string): PlotValue | undefined {
    const e = this.live.editables.get(name);
    if (e !== undefined) return this.evaluator?.editable(e.cellId);
    // Ticket 2377: a name of an editable destructure reads its component.
    const info = this.live.names.get(name);
    if (info?.kind === 'destructured' && info.of !== undefined) {
      const whole = this.live.editables.get(info.of);
      const part = whole?.parts?.find(p => p.name === name);
      const now = whole && this.evaluator?.editable(whole.cellId);
      if (part && now !== undefined) return valueAt(now, part.path);
    }
    const s = this.live.sliders.get(name);
    return s?.checkbox ? s.value !== 0 : s?.value;
  }

  /**
   * D60 E2 (ticket 2376): whether a control (a slider, a checkbox, a
   * drag) may change the live cell `cellId` now. `editable: false` says
   * no; a condition says no while it is false (one that is not defined
   * now says yes, as `visible` shows a drawing then). The host's
   * `setValue` is never stopped.
   */
  private controlsEnabled(cellId: string): boolean {
    const cell = this.live.input?.cells.find(c => c.id === cellId);
    if (cell === undefined || isShaderCell(cell)) return false;
    const key = editableKey(cell);
    if (typeof key === 'boolean') return key;
    return this.editableConditions.get(cellId) !== 0;
  }

  /**
   * Every current problem and inference note (ADR D28). Replaced
   * wholesale after each `set` or `setValue`; the returned array is a copy.
   */
  diagnostics(): Diagnostic[] {
    return this.currentDiagnostics.map(d => ({ ...d }));
  }

  /**
   * The id of each cell of the last `set` that carried `cells`, in the
   * order written (ADR D28, the D26 amendment I5, ticket 0419): the
   * written id, or the one the viewer assigned (`cell-N`). `ids[i]` is
   * the id of cell `i` of the flat list (`flattenCells`: a folder stands
   * for the cells it holds and has no id here, D61), notes and invalid cells included, so a host
   * that holds cells by position can call `describe` and file
   * diagnostics. A fresh array each call.
   */
  cellIds(): string[] {
    return this.live.ids.ids();
  }

  /**
   * Every name a cell of this plot can write (ticket 1433): its own
   * definitions and axes, the functions and constants of its libraries,
   * the `@` names and the language's words.
   */
  catalog(): CatalogEntry[] {
    const view = this.live.input?.view;
    const complex = view?.complex === undefined ? DEFAULT_VIEW_COMPLEX : view.complex;
    // A plot with no expression has no program, but still has axes.
    const names = this.compiled?.names ?? {
      axes: view?.axes ?? DEFAULT_VIEW_AXES,
      complex,
      definitions: [],
    };
    return catalog(this.context.registry, names);
  }

  /**
   * What the cell with this id draws and why; `undefined` for an unknown
   * id. With `{ constraints: true }` it also lists what the type phase
   * derived for each subexpression (ticket 0210), computed on demand.
   * With `{ algorithms: true }`, which algorithm computes each call
   * (ADR D30 §7, ticket 0211): `real`, `real-or-nan` or `complex`.
   * With `{ colors: true }`, what each color property's text says, for
   * an editor (ADR D40 C9, ticket 1983).
   */
  describe(cellId: string, options: DescribeOptions = {}): CellDescription | undefined {
    const d = this.descriptions.get(cellId);
    if (!d) return undefined;
    const out: CellDescription = { ...d };
    // Ticket 2605: a collection with more members than are drawn.
    const cut = this.evaluator?.cut(cellId);
    if (cut && out.type) out.type += `, ${cut.drawn} of them drawn`;
    // D42 (ticket 0852): where its stage last ran, and whether a run is out.
    const staged = this.cellStages.get(cellId);
    if (staged && this.client && staged.client === this.client) {
      const ids = (staged.parts ?? [staged]).map(p => p.stage.id);
      if (ids.some(id => this.client!.where(id) === 'worker')) out.evaluation = 'worker';
      if (ids.some(id => this.client!.pending(id))) out.pending = true;
    }
    const slot = d.drawnAs !== null ? this.styleSlots.get(cellId) : undefined;
    if (slot) {
      const defaults = themeDisplayDefaults(
        this.resolvedStyle ?? LIGHT_STYLE,
        slot.kind,
        slot.ordinal
      );
      // Ticket 2860: a handle is drawn with the handle's.
      const handle =
        pointsOf(this.dataLayers.get(cellId))?.handles === 'all'
          ? draggableDefaults(slot.kind)
          : undefined;
      if (defaults || handle) out.defaults = { ...defaults, ...handle };
    }
    const fixed = this.fixedPoints(cellId);
    if (fixed !== undefined) out.fixed = fixed;
    // Ticket 2062: a field whose color is the default is drawn with its formula.
    const formulas = this.defaultColors(cellId);
    if (Object.keys(formulas).length > 0) out.defaults = { ...out.defaults, ...formulas };
    if (options.constraints && this.programInput) {
      const constraints = describeConstraints(this.programInput, this.context, cellId);
      if (constraints) out.constraints = constraints;
    }
    if (options.algorithms && this.programInput) {
      const algorithms = describeAlgorithms(this.programInput, this.context, cellId);
      if (algorithms) out.algorithms = algorithms;
    }
    if (options.colors && this.programInput) {
      const colors = this.describeColors(this.programInput, cellId);
      if (colors) out.colors = colors;
    }
    if (options.value && options.source !== undefined && this.programInput) {
      const value = this.valueOfSource(this.programInput, cellId, options.source);
      if (value) out.value = value;
    } else if (options.value && this.showsValue(cellId) && this.programInput) {
      const value = this.cellValues(this.programInput, cellId, options.among).get(cellId);
      if (value) out.value = value;
    }
    const editable = this.describeEditable(cellId);
    if (editable) out.editable = editable;
    for (const info of this.live.names.values()) {
      const live = info.kind === 'slider' || info.kind === 'editable';
      if (info.cellId === cellId && (live || info.canEdit)) out.canEdit = true;
    }
    return out;
  }

  /**
   * The value now of `cellId`, and of every cell or those of `among`
   * (ticket 2806), by id (ticket 1388), live values at what they are
   * (ticket 2689). It takes an analysis of its own, so it is computed when
   * first asked for and kept until `set` or a live value changes.
   */
  private cellValues(
    input: ProgramInput,
    cellId: string,
    among?: readonly string[]
  ): ReadonlyMap<string, CellValue> {
    const key = JSON.stringify(this.liveSources());
    const known = this.knownValues;
    if (known?.input !== input || known.key !== key || (known.among && !known.among.has(cellId))) {
      const asked = among && new Set([...among, cellId]);
      this.knownValues = {
        input,
        key,
        ...(asked ? { among: asked } : {}),
        values: describeValues(
          this.atLiveValues(input),
          this.context,
          id => (asked?.has(id) ?? true) && !this.isLive(id) && this.showsValue(id)
        ),
      };
    }
    return this.knownValues!.values;
  }

  /** The value the cell would have if its text were `source` (ticket 2689). */
  private valueOfSource(
    input: ProgramInput,
    cellId: string,
    source: string
  ): CellValue | undefined {
    const at = input.cells.findIndex(c => c.id === cellId);
    const draft = {
      id: cellId,
      source,
      ...(input.cells[at]?.numbers ? { numbers: 'real' as const } : {}),
    };
    const now = this.atLiveValues(input);
    const cells = at < 0 ? [...now.cells, draft] : now.cells.with(at, draft);
    return describeValues({ ...now, cells }, this.context, id => id === cellId).get(cellId);
  }

  /** Whether the cell holds a live value: a slider, a checkbox or an editable literal. */
  private isLive(cellId: string): boolean {
    const cell = this.live.input?.cells.find(c => c.id === cellId);
    return cell !== undefined && !isShaderCell(cell) && isLiveCell(cell);
  }

  /** The text of each live cell with its value now, by cell id. */
  private liveSources(): Record<string, string> {
    const ids = this.live.ids.ids();
    const out: Record<string, string> = {};
    flattenEntries(this.snapshot().cells ?? []).entries.forEach(({ cell }, i) => {
      const value = (cell as { value?: unknown } | null)?.value;
      if (typeof value === 'string' && ids[i] !== undefined && this.isLive(ids[i]))
        out[ids[i]] = value;
    });
    return out;
  }

  /** `input` with each live cell a constant, the value it has now. */
  private atLiveValues(input: ProgramInput): ProgramInput {
    const now = this.liveSources();
    const cells = input.cells.map(cell => {
      if (now[cell.id] === undefined) return cell;
      const { slider: _slider, checkbox: _checkbox, editable: _editable, ...rest } = cell;
      return { ...rest, source: now[cell.id] };
    });
    return { ...input, cells };
  }

  /**
   * Whether `describe`'s `value` is for this cell: one that draws nothing,
   * or whose value is a number or numbers, drawn as points (ticket 2686).
   */
  private showsValue(cellId: string): boolean {
    if (this.descriptions.get(cellId)?.drawnAs === null) return true;
    const d = this.compiled?.plan.cells[cellId]?.drawing.drawable;
    if (d?.kind === 'point') return 'complex' in d.element;
    return d?.kind === 'point-set' && d.elements.every(e => 'complex' in e);
  }

  /** `describe`'s `editable` (D60 E2, E5; ticket 2376), read now. */
  private describeEditable(cellId: string): EditableDescription | undefined {
    const entry = this.compiled?.plan.editables?.[cellId];
    const cell = this.live.input?.cells.find(c => c.id === cellId);
    if (entry === undefined || cell === undefined || isShaderCell(cell)) return undefined;
    const control =
      cell.slider !== undefined
        ? 'slider'
        : cell.checkbox || entry.type.kind === 'boolean'
          ? 'checkbox'
          : this.drags.moves(cellId)
            ? 'drag'
            : null;
    return {
      name: entry.name,
      takes: describeEditableType(entry.type),
      control,
      enabled: this.controlsEnabled(cellId),
    };
  }

  /**
   * `describe`'s `colors` (D40 C9, ticket 1983): each color property the
   * cell writes as text, a CSS literal or an expression, described by
   * math from its text; a keyword (`auto`, `none`) is not described. A
   * default color the plan drew (ticket 2062) is described from its
   * formula, with `default: true`.
   */
  private describeColors(
    input: ProgramInput,
    cellId: string
  ): Record<string, ColorDescription> | undefined {
    const cell = this.live.input?.cells.find(c => c.id === cellId);
    const out: Record<string, ColorDescription> = {};
    for (const [key, value] of Object.entries(cell?.display ?? {})) {
      if (typeof value !== 'string' || !isColorProperty(key)) continue;
      if (value.trim() === '' || value === 'auto' || value === 'none') continue;
      const d = describeColorProperty(input, this.context, cellId, key, value);
      if (d) out[key] = d;
    }
    for (const [key, text] of Object.entries(this.defaultColors(cellId))) {
      const d = describeColorProperty(input, this.context, cellId, key, text, true);
      if (d) out[key] = d;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /**
   * The colors the plan drew from the cell's defaults (D40 C12, ticket
   * 2062), by property: each one's formula.
   */
  private defaultColors(cellId: string): Record<string, string> {
    const plan = this.compiled?.plan;
    const kind = plan?.cells[cellId]?.drawing.drawable.kind;
    const texts = kind
      ? this.programInput?.cells.find(c => c.id === cellId)?.colorDefaults?.[kind]
      : undefined;
    const out: Record<string, string> = {};
    for (const [key, text] of Object.entries(texts ?? {})) {
      const planned = plan?.display[cellId]?.[key];
      if (planned?.kind === 'color' && planned.default === true) out[key] = text;
    }
    return out;
  }

  /**
   * The live view in definition form (ADR D25: the viewer owns the
   * view). Passed back as a definition's `view`, it reproduces the
   * window on screen.
   */
  getView(): ViewDefinition {
    return { ...this.view.toDefinition(), ...structuredClone(this.timeView) };
  }

  /**
   * The live state as a definition (ADR D25, D28 §4): the definition
   * last `set`, with `view` replaced by the live view (a range the
   * definition gave stays as given until a pan or zoom, ticket 2864) and each slider's
   * or editable cell's literal replaced by its live value (D60 E5). Passed to `set` — on this plot
   * or a fresh one — it reproduces the view, the slider values and the
   * diagnostics.
   *
   * Assigned ids are not written out (the D26 amendment, I3): a cell
   * written without an `id` has none in the snapshot. Set back into this
   * plot, its cells keep their assigned ids by content (I4); a new plot
   * assigns them afresh. Written ids are kept.
   *
   * Everything else is as the author wrote it: cell order and written ids, text
   * cells, `display`, `interactions`, and the rest of each cell's text
   * (only the literal is replaced; `editable` is kept as written). Parts left out of a later
   * `set` are kept, as `set` keeps them on screen. The result is plain
   * JSON and a fresh copy each call.
   */
  snapshot(): Definition {
    const ev = this.evaluator;
    const plan = this.compiled?.plan;
    const editables: EditableLiteral[] = [];
    for (const e of this.live.editables.values()) {
      // D60 E5 (ticket 2376): a value `setValue` wrote, written as math writes a literal.
      const entry = plan?.editables?.[e.cellId];
      const value = ev?.editable(e.cellId);
      if (e.value === undefined || entry === undefined || value === undefined) continue;
      editables.push({
        name: e.name,
        path: e.path,
        ...(e.literalRange ? { literalRange: e.literalRange } : {}),
        text: editableLiteral(entry.type, value),
      });
    }
    // Ticket 2864: the ranges the definition asked for, until a pan or zoom.
    const view = { ...this.view.toDefinition(true), ...structuredClone(this.timeView) };
    return snapshotDefinition(this.live.document, view, this.live.sliders, editables);
  }

  /**
   * Subscribe to an event. Returns an unsubscribe function.
   *
   * - `view` fires after pan, zoom, reset, resize, auto-fit, or a `set`
   *   that changes `view`, with the view in definition form. At most one
   *   per animation frame, and only when the view changed.
   * - `value` fires after every `setValue` that sets a value, with the
   *   name and the value after clamping, in the shape `setValue` takes.
   * - `diagnostics` fires with the full current list whenever it changes.
   * - `select` fires when the selection changes (D59 P3): with the hit a
   *   click or tap selected, `{ cellId, member }` after `select`, or null
   *   when it is cleared.
   * - `hover` fires when the hit under the pointer changes (another
   *   drawing or member, or another point or value on it), with the hit
   *   or null. A plot with no `hover` listener picks nothing on pointer
   *   moves.
   * - `time` fires with `currentTime` when a frame drew another time, when
   *   the clock is paused or played, and when `animated` changes.
   */
  on(event: 'view', handler: (view: ViewDefinition) => void): () => void;
  on(event: 'value', handler: (e: ValueEvent) => void): () => void;
  on(event: 'diagnostics', handler: (all: Diagnostic[]) => void): () => void;
  on(event: 'select', handler: (selection: Selection | null) => void): () => void;
  on(event: 'hover', handler: (hit: PickHit | null) => void): () => void;
  on(event: 'time', handler: (time: number) => void): () => void;
  on(
    event: 'view' | 'value' | 'diagnostics' | 'select' | 'hover' | 'time',
    handler:
      | ((view: ViewDefinition) => void)
      | ((e: ValueEvent) => void)
      | ((all: Diagnostic[]) => void)
      | ((selection: Selection | null) => void)
      | ((hit: PickHit | null) => void)
      | ((time: number) => void)
  ): () => void {
    const listeners = this.listenersFor(event) as Set<typeof handler>;
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }

  private listenersFor(event: string): Set<unknown> {
    switch (event) {
      case 'view':
        return this.viewListeners;
      case 'value':
        return this.live.valueListeners;
      case 'diagnostics':
        return this.diagnosticsListeners;
      case 'select':
        return this.selectListeners;
      case 'hover':
        return this.hover.listeners;
      case 'time':
        return this.timeListeners;
      default:
        throw new Error(`Plot.on: unknown event ${JSON.stringify(event)}`);
    }
  }

  /**
   * Says that the view is as narrow or as wide as it gets (ticket 2579), or
   * that the data span too much to be fitted (ticket 2584), or that the
   * plot is larger than the GPU draws at the screen's resolution (ticket 2606).
   */
  private viewLimit(): Diagnostic[] {
    const message = viewLimitMessage(this.view.viewport);
    const unfitted = this.view.tooWideToFit;
    const out: Diagnostic[] = [];
    if (message !== undefined) {
      out.push({ severity: 'info', phase: 'plan', message, path: ['view'] });
    }
    if (unfitted.length > 0) {
      const said = unfittedMessage(unfitted);
      out.push({ severity: 'warning', phase: 'plan', message: said, path: ['view'] });
    }
    // A fixed size names its own ratio: below the screen's is what was asked for.
    const coarse = this.view.fixedSize ? undefined : reducedRatioMessage(this.view);
    if (coarse !== undefined) out.push({ severity: 'info', phase: 'plan', message: coarse });
    return out;
  }

  private functionLimits(): Diagnostic[] {
    const ev = this.evaluator;
    return !ev ? [] : ev.beyondLimits(viewRanges(this.view, ev.plan.axes));
  }

  private publishDiagnostics(): void {
    const live = this.live;
    const paths = live.input?.cellPaths;
    // A cell's place, counted in the flat list, as the path written (D61 F3).
    const asWritten = (d: Diagnostic): Diagnostic => {
      const at = d.path?.[0] === 'cells' ? paths?.get(d.path[1] as number) : undefined;
      return at === undefined ? d : { ...d, path: [...at, ...d.path!.slice(2)] };
    };
    const flat = [
      ...this.axisLabelDiagnostics,
      ...this.styleColorDiagnostics,
      ...live.sliderDiagnostics,
      ...this.cellDiagnostics,
      // What a layer says of a device that is gone says nothing of the cell.
      ...(this.lost
        ? [{ severity: 'error', phase: 'gpu', message: this.lost.message } as const]
        : [
            ...this.gpuDiagnostics(),
            ...[...this.uncaptured].map(
              message =>
                ({
                  severity: 'error',
                  phase: 'gpu',
                  message: `the GPU refused part of a frame: ${message}`,
                }) as const
            ),
          ]),
      ...this.displayValueDiagnostics,
      ...this.selectionDiagnostics,
      ...this.draggableDiagnostics,
      ...live.valueDiagnostics,
      // ADR D30 §7 (ticket 0497): a drawing a slider value leaves empty.
      // From uniform slots only, so panning never changes it.
      ...(this.evaluator?.emptyDrawings() ?? []),
      // D53 §7 (ticket 1382): lists paired by position whose lengths,
      // following a slider, differ. From uniform slots only.
      ...(this.evaluator?.pairedLengths() ?? []),
      // D46 V4 (ticket 1072): what stopped a trajectory early, from its
      // stage's last run; a slider can change it, a pan never does.
      ...(this.evaluator?.flowStops() ?? []),
      // Ticket 2599: loops too long to compute, from each stage's last run.
      ...(this.evaluator?.overBudget() ?? []),
      // Ticket 2605: collections drawn in part.
      ...(this.evaluator?.cutShort() ?? []),
      // Ticket 2590: a function asked beyond its limit, for this view.
      ...this.functionLimits(),
      ...this.viewLimit(),
      ...this.evaluationDiagnostics(),
    ];
    // The parse gives the schema's own paths as written.
    const next = [...this.schemaDiagnostics, ...flat.map(asWritten)].map(withReferences);
    if (sameDiagnostics(next, this.currentDiagnostics)) return;
    this.currentDiagnostics = next;
    for (const handler of [...this.diagnosticsListeners]) handler(this.diagnostics());
  }

  /**
   * Strap custom rendering onto the plot (ADR D14). The layer draws
   * into the plot's render pass at its z-order, scissored to the plot
   * rect by default, with the interaction-synced view matrix supplied
   * each frame. Declarative `set()` calls never create, destroy, or
   * reorder attached layers — the two surfaces compose. On a destroyed
   * plot nothing is attached: `init` is not called, and what is returned
   * does nothing.
   */
  attachLayer(options: CustomLayerOptions): AttachedLayer {
    if (this.destroyed) {
      const renderMode = options.render ?? 'reactive';
      return { invalidate() {}, detach() {}, setRenderMode() {}, renderMode };
    }
    const adapter = new CustomLayerAdapter(options, this.view, this.services);
    this.customLayers.push(adapter);
    this.scheduleRender();

    let detached = false;
    return {
      invalidate: () => {
        if (!detached) this.scheduleRender();
      },
      detach: () => {
        // A destroyed plot has disposed it already.
        if (detached || this.destroyed) return;
        detached = true;
        const i = this.customLayers.indexOf(adapter);
        if (i !== -1) this.customLayers.splice(i, 1);
        adapter.destroy();
        this.scheduleRender();
      },
      setRenderMode: (mode: CustomLayerRenderMode) => {
        if (detached) return;
        adapter.renderMode = mode;
        // Entering continuous mode must kick the loop; the render path
        // keeps it alive from there.
        if (mode === 'continuous') this.scheduleRender();
      },
      get renderMode(): CustomLayerRenderMode {
        return adapter.renderMode;
      },
    };
  }

  /**
   * Resolves once the plot has drawn everything it has and nothing is in
   * flight (ticket 0525): no frame scheduled, no renderer module loading
   * (ticket 0484), no layer busy (a shader compiling, a color range
   * waiting for the view to settle, an attached layer whose `busy()`
   * holds, ticket 0557), and the GPU has finished the work
   * submitted. An animated plot (one that reads `time` and is not paused,
   * or a continuous custom layer) never stops drawing; for it, idle means the rest holds
   * and a frame has been drawn since the call. An automatic color range
   * and a fitted axis are not refitted as `time` moves (they are fitted
   * once, then again when the view settles or a slider moves, tickets
   * 0830, 2741), so neither breathes from frame to frame nor keeps an
   * animated plot busy. Resolves at once after
   * `destroy`, and when the GPU device is lost and no other can be had. For tests. To read the
   * pixels use `capture`: the canvas reads as empty once its frame is shown.
   */
  async whenIdle(): Promise<void> {
    return this.frames.whenIdle({
      animating: () => this.animating(),
      settled: () => this.settled(),
    });
  }

  /** Whether nothing but a frame is on its way (`whenIdle`). */
  private settled(): boolean {
    if ((this._loadingRenderers?.size ?? 0) > 0) return false;
    if (this.axesForeground.busy()) return false;
    // A readout on its way (ticket 2315).
    if (this.readout.busy) return false;
    // A computation in the worker (D42 W5, ticket 0852); a frame of an
    // animation asks quietly and holds nothing open while it plays. Held
    // (paused, or seeking for `capture`), its frame's runs end and are
    // waited for: the frame at a time is the whole of it, drawn.
    if (this.animating() ? this.client?.waiting() : this.client?.pending()) return false;
    // A hidden layer's work waits until it is shown (ticket 1409): no
    // frame brings it the view, so what it waits for never comes.
    for (const [id, layer] of this.dataLayers) {
      if (!this.hiddenCells.has(id) && layer.busy?.()) return false;
    }
    return !this.customLayers.some(layer => layer.busy());
  }

  /**
   * The plot's pixels, for a screenshot or a video frame (ticket 2702):
   * waits until the plot is idle (`whenIdle`), draws a frame and resolves
   * with a copy of the canvas. A WebGPU canvas can be read only in the
   * task that drew it, and the plot draws in an animation frame of its
   * own, so a page that reads the canvas itself may read nothing. With
   * `time`, the frame is the one at that `@time`: the clock is moved
   * there first, as setting `currentTime` moves it, and stays there;
   * `pause()` first, so that it does not run on while a sequence of
   * frames is taken. What is made of the frames (a picture, a video) is
   * the page's. Rejects after `destroy`, and when the GPU device is lost.
   */
  async capture(options: { time?: number } = {}): Promise<ImageBitmap> {
    if (options.time !== undefined) this.currentTime = options.time;
    await this.whenIdle();
    if (this.destroyed || this.lost) throw new Error('capture: the plot has nothing to draw on');
    // The frame is drawn and copied in one task: no present comes between.
    this.frames.drawNow();
    const { width, height } = this.canvas;
    const copy = new OffscreenCanvas(width, height);
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0);
    return copy.transferToImageBitmap();
  }

  /**
   * Draw at a fixed size, whatever the container's (ticket 2702):
   * `width` by `height` CSS pixels at `pixelRatio` device pixels per CSS
   * pixel (the screen's when left out), so the canvas has
   * `width * pixelRatio` by `height * pixelRatio` pixels on any screen.
   * The page may then size the container as it likes; the canvas is
   * stretched to it, and pointer positions are right only where the
   * container has this size. `null` follows the container again. With an
   * aspect lock the view is refitted, as on a resize. Throws a
   * `TypeError` for a size that is not finite and positive.
   */
  setFixedSize(size: { width: number; height: number; pixelRatio?: number } | null): void {
    if (size === null) {
      this.view.fixedSize = null;
    } else {
      const { width, height } = size;
      const pixelRatio = size.pixelRatio ?? (window.devicePixelRatio || 1);
      for (const [name, value] of Object.entries({ width, height, pixelRatio })) {
        if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) {
          throw new TypeError(
            `setFixedSize: ${name} takes a positive number, not ${String(value)}`
          );
        }
      }
      this.view.fixedSize = { width, height, pixelRatio };
    }
    this.handleResize();
  }

  /** Hold `@time` where it is: an animated plot stops drawing frames (ticket 2241). */
  pause(): void {
    this.clock.paused = true;
    this.publishTime();
    // One more frame: what reads `@playing` is drawn with its new value.
    this.scheduleRender();
  }

  /** Run `@time` on from where it was held. */
  play(): void {
    this.clock.paused = false;
    this.publishTime();
    this.scheduleRender();
  }

  /** Whether something the plot draws reads `@time`, so that its clock runs unless paused. */
  get animated(): boolean {
    return this.evaluator?.plan.continuous === true;
  }

  /** Tell the `time` listeners, if the clock is not as they last heard it. */
  private publishTime(): void {
    if (this.destroyed || this.timeListeners.size === 0) return;
    const now = `${this.clock.time} ${this.clock.paused} ${this.animated}`;
    if (now === this.toldTime) return;
    this.toldTime = now;
    for (const handler of [...this.timeListeners]) handler(this.clock.time);
  }

  /** Whether the clock is held. True after `pause()`, until `play()`. */
  get paused(): boolean {
    return this.clock.paused;
  }

  /**
   * `@time` as last drawn: the seconds the clock has run. Set it to seek,
   * playing or paused; any finite number, below 0 too. The stages that read it run
   * as a frame runs them, so an automatic color range holds. Throws a
   * `TypeError` for a number that is not finite.
   */
  get currentTime(): number {
    return this.clock.time;
  }

  set currentTime(seconds: number) {
    this.clock.time = seconds;
    this.scheduleRender();
  }

  /**
   * How many seconds `@time` moves in a second: 1 unless set. A new rate
   * counts from now on, so `@time` never jumps. 0 holds it, and below 0
   * it runs back, past 0 too. Throws a `TypeError` for a number that is not finite.
   */
  get playbackRate(): number {
    return this.clock.rate;
  }

  set playbackRate(rate: number) {
    this.clock.rate = rate;
    this.scheduleRender();
  }

  /**
   * Release everything: the layers, the GPU device, the listeners and the
   * canvas. A call after it draws nothing and makes nothing, so an answer
   * that arrives late needs no check: `set`, `setValue`, `attachLayer`,
   * `setStyle` and `setColorScheme` do nothing, and a pick finds nothing.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // Absent on a plot built without a GPU (tests).
    this.picker.reset();
    this.frames.end();
    if (this.viewEventHandle !== null) cancelAnimationFrame(this.viewEventHandle);
    this.viewEventHandle = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.removeDprListener?.();
    this.removeDprListener = null;
    this.removeColorSchemeListener?.();
    this.removeColorSchemeListener = null;
    this.detachInteractions?.();
    this.detachPointerSelect?.();
    this.detachPointerSelect = null;
    this.detachPointerHost?.();
    this.detachPointerHost = null;
    this.removeEditorButton?.();
    this.removeEditorButton = null;
    this.selectListeners.clear();
    this.hover.listeners.clear();
    this.diagnosticsListeners.clear();
    this.viewListeners.clear();
    this.timeListeners.clear();
    this.live.valueListeners.clear();
    // Nothing from the worker reaches a layer after this.
    this.evaluation.destroy();
    for (const layer of this.dataLayers.values()) layer.destroy();
    this.dataLayers.clear();
    this.frameDepth?.destroy();
    for (const layer of this.customLayers) layer.destroy();
    this.customLayers = [];
    this.readout.reset();
    this.axesForeground.destroy();
    this.axesBackground.destroy();
    this.services.text?.destroy();
    this.canvas.remove();
    // Ticket 0760: the plot made its device (`initWebGPU`), so it destroys
    // it. The last frame was submitted in an animation frame canceled
    // above, so nothing is submitted after. A renderer still loading, a
    // range readback, `whenIdle` or a shader's compile status settle
    // against a lost device and check `destroyed`; an attached layer's
    // `destroy` ran above, and a host holding its `device` finds it lost.
    releaseWebGPU(this.gpu);
  }

  /**
   * Switch light and dark (D62 T0): `'light'`, `'dark'`, or `'auto'` to
   * follow `prefers-color-scheme`. Sets the host value `@colorScheme` and
   * folds the style's colors again; a plan that reads `colorScheme` is
   * made again, which may build shaders, and one that does not is kept.
   * An unknown value is warned about and ignored.
   */
  setColorScheme(colorScheme: ColorSchemeSetting): void {
    if (this.destroyed) return;
    if (!isColorSchemeSetting(colorScheme)) {
      console.warn(
        `versiera: unknown color scheme ${JSON.stringify(colorScheme)}; expected light, dark or auto`
      );
      return;
    }
    this.colorSchemeSetting = colorScheme;
    this.removeColorSchemeListener?.();
    this.removeColorSchemeListener = null;
    if (colorScheme === 'auto' && typeof matchMedia === 'function') {
      const mq = matchMedia('(prefers-color-scheme: dark)');
      const listener = (): void => this.applyStyle();
      mq.addEventListener('change', listener);
      this.removeColorSchemeListener = () => mq.removeEventListener('change', listener);
    }
    this.applyStyle();
  }

  /**
   * Replace the host's style overrides (ticket 0312): any subset of
   * `PlotStyle` (one flat object), merged over the default theme; a color
   * may be an expression of `colorScheme` (D62 T2). `{}` clears them. The definition's
   * `style` still applies over these. An unknown key or bad value is
   * warned about and left out. Builds no shader or pipeline.
   */
  setStyle(style: StyleOverrides): void {
    if (this.destroyed) return;
    const { style: checked, problems } = checkStyle(style);
    const folded = foldGridSteps(checked, this.gridStepEvaluator());
    for (const p of [...problems, ...folded.problems]) {
      console.warn(`versiera: style${p.path.map(k => `.${k}`).join('')}: ${p.message}`);
    }
    this.hostStyle = folded.style;
    this.applyStyle();
  }

  /** Light or dark as drawn now (D62 T0): `auto` resolved. The host value `@colorScheme`. */
  get colorScheme(): ColorScheme {
    return resolveColorScheme(this.colorSchemeSetting);
  }

  /**
   * The complete style in effect, its colors folded for the scheme: the
   * default theme ▷ host `style` ▷ definition `style`.
   */
  get style(): PlotStyle {
    const scheme = this.colorScheme;
    return resolveStyle(
      scheme,
      this.foldedStyle(this.hostStyle, scheme, problems => {
        for (const p of problems) {
          const at = `style${p.path.map(k => `.${k}`).join('')}`;
          if (this.warnedStyleColors.has(`${at}:${p.message}`)) continue;
          this.warnedStyleColors.add(`${at}:${p.message}`);
          console.warn(`versiera: ${at}: ${p.message}`);
        }
      }),
      this.foldedStyle(this.definitionStyle, scheme, problems => {
        this.styleColorDiagnostics = problems.map(p => ({
          severity: 'error',
          phase: p.phase ?? 'schema',
          message: p.message,
          path: ['style', ...p.path],
          ...limitFields(p.limit),
        }));
      })
    );
  }

  /** A layer with its colors folded for `scheme` (D62 T2); `report` takes what does not fold. */
  private foldedStyle(
    layer: StyleOverrides,
    scheme: ColorScheme,
    report: (problems: StyleProblem[]) => void
  ): StyleOverrides {
    const { style, problems } = foldStyleColors(layer, scheme, this.context, this.styleColorCache);
    report(problems);
    return style;
  }

  // ---- internals ----

  /** Folds a grid step's expression (ticket 1386): closed, as a view value is (D16). */
  private gridStepEvaluator(): (source: string) => number {
    return viewExpressionEvaluator(
      this.context,
      name =>
        `\`${name}\` is not defined here: a grid step is a number or an expression of constants`
    );
  }

  private applyStyle(): void {
    const style = parseStyle(this.style, this.colorScheme);
    this.resolvedStyle = style;
    this.axesBackground.setStyle(style);
    this.axesForeground.setStyle(style);
    this.readout.layer?.setStyle(style);
    for (const layer of this.dataLayers.values()) layer.setStyle?.(style);
    // The gutters follow the label size (ticket 0451); a change re-lays
    // the plot rect out and notifies the view's subscribers. The left one
    // also grows for y labels it would cut (ticket 2458).
    const metrics = {
      labelSize: style.labels.size,
      labelsVisible: style.labels.visible,
      tickLength: style.ticks.visible ? style.ticks.length : 0,
      axisLabels: this.syncAxisLabels(),
    };
    const margins = axisMargins(metrics);
    this.view.setMargins(margins, (yRange, heightPx, cssWidth) =>
      leftMarginFor(
        margins.left,
        this.axesBackground.inner.widestYLabel(yRange, heightPx),
        metrics,
        cssWidth
      )
    );
    // Default line colors come from the style; push them to the layers.
    if (this.currentResolutions.length > 0) this.applyDisplayUpdate(this.live.input?.display);
    // Ticket 2076, D62 T2: a plan that reads `@colorScheme` was made for
    // one scheme, its comparisons folded; plan again for the other. So
    // for one that reads the theme's colors through `themeColor(n)`. A
    // plan that reads none of them is kept.
    const planned = this.compiled?.plan.colorScheme;
    const palette = this.compiled?.plan.themeColors;
    const paletteMoved =
      palette !== undefined &&
      (palette.length !== style.lineColors.length ||
        palette.some((c, k) => c !== style.lineColors[k]));
    // D64 M2: so for one that reads the theme's values.
    const theme = this.compiled?.plan.theme;
    const now = theme && programTheme(this.style).theme;
    const themeMoved =
      theme !== undefined &&
      (Object.keys(theme) as (keyof typeof theme)[]).some(k => theme[k] !== now?.[k]);
    if (
      ((planned !== undefined && planned !== this.colorScheme) || paletteMoved || themeMoved) &&
      !this.reconciling
    ) {
      this.replan();
      this.syncGestures(false);
      this.publishDiagnostics();
    }
    this.scheduleRender();
  }

  /** Whether the axis labels drew at the last `syncAxisLabels`, for the margins. */
  private axisLabelsDrawn = false;

  /**
   * The axis labels (ticket 1387): drawn when the style's
   * `axis-label-visible` and the definition writes `view.axes` or some
   * style layer gives an `axis-label-` key; each axis's text is the style's, else its `view.axes`
   * name. Pushes them to the axes layer, keeps their diagnostics, and
   * returns whether they draw, which sizes the margins.
   */
  private syncAxisLabels(): boolean {
    const style = this.style;
    const written = this.live.input?.view?.axes;
    const names = written ?? DEFAULT_VIEW_AXES;
    const shown = axisLabelsShown({
      visible: style['axis-label-visible'],
      viewAxesWritten: written !== undefined,
      styleWritten: writesAxisLabels(this.hostStyle) || writesAxisLabels(this.definitionStyle),
    });
    // A default name is typeset as math when a typesetter is loaded (ticket 1414).
    const typeset = Boolean(this.services.tex);
    const text = {
      x: style['axis-label-x'] || defaultAxisLabel(names[0], typeset),
      y: style['axis-label-y'] || defaultAxisLabel(names[1], typeset),
    };
    this.axesForeground.setAxisLabels({ shown, text });
    const diagnostics: Diagnostic[] = [];
    if (shown) {
      for (const axis of ['x', 'y'] as const) {
        if (texOfLabel(text[axis]) !== undefined && !this.services.tex) {
          diagnostics.push({
            severity: 'info',
            phase: 'schema',
            message:
              `the ${axis} axis label is TeX, drawn as plain text: create the plot with ` +
              '`Plot.create(el, { tex: createTexTypesetter() })` from `versiera/tex` to typeset it',
            path: ['style', `axis-label-${axis}`],
          });
        }
      }
      for (const p of this.axesForeground.axisLabelProblems()) {
        diagnostics.push({
          severity: 'warning',
          phase: 'gpu',
          message: `TeX: ${p.message} (the ${p.axis} axis label, drawn as plain text)`,
          path: ['style', `axis-label-${p.axis}`],
        });
      }
    }
    this.axisLabelDiagnostics = diagnostics;
    this.axisLabelsDrawn = shown;
    return shown;
  }

  /**
   * `resolveDisplay` with the style's defaults. A drawing that sets no
   * color takes `themeColor(@cell)` (D63 S7): its place in the theme's
   * cycle is its cell's position among the cells that draw, the plan's
   * `cellOrdinals`, which no other cell's style moves.
   */
  private displayFor(
    cellId: string,
    kind: string,
    plotDisplay: Display | undefined,
    cellDisplay: Readonly<Record<string, DisplayValue>> | undefined
  ): ReturnType<typeof resolveDisplay> & { handleDisplay?: Display } {
    const ordinal = this.compiled?.plan.cellOrdinals?.[cellId] ?? 0;
    // Ticket 2050: `describe(id).defaults` reads the style's defaults
    // for this drawing at this ordinal, with the style current then.
    this.styleSlots.set(cellId, { kind, ordinal });
    const defaults = themeDisplayDefaults(this.resolvedStyle ?? LIGHT_STYLE, kind, ordinal);
    const resolved = resolveDisplay(kind, plotDisplay, cellDisplay, defaults);
    // Ticket 2228: on a point a pointer can drag, the handle's defaults.
    const handle = draggableDefaults(kind);
    if (!handle) return resolved;
    const handleDisplay = resolveDisplay(kind, plotDisplay, cellDisplay, {
      ...defaults,
      ...handle,
    }).display;
    return { ...resolved, handleDisplay };
  }

  /**
   * Each drawn cell's drawing kind and the ordinal it took among the
   * style's colors (ticket 2050), for `describe(id).defaults`.
   */
  private readonly styleSlots = new Map<string, { kind: string; ordinal: number }>();

  /**
   * GPU problems by cell id (ticket 0314): what each layer last reported
   * after `set` returned. Kept across `set` calls for a layer that is
   * reused unchanged, since its module is not compiled again.
   */
  private readonly gpuProblems = new Map<string, readonly GpuProblem[]>();
  /** True while `reconcileLayers` runs. */
  private reconciling = false;

  /** The `gpu` diagnostics, addressed by each cell's current position. */
  private gpuDiagnostics(): Diagnostic[] {
    const input = this.live.input;
    const out: Diagnostic[] = [];
    if (!input) return out;
    input.cells.forEach((cell, i) => {
      for (const p of this.gpuProblems.get(cell.id) ?? []) {
        const d: Diagnostic = {
          severity: p.severity ?? 'error',
          phase: p.phase ?? 'gpu',
          message: p.message,
          cellId: cell.id,
          path: ['cells', input.cellIndices[i] ?? i, ...(p.path ?? [])],
        };
        if (p.range) d.range = [p.range[0], p.range[1]];
        out.push({ ...d, ...limitFields(p.limit) });
      }
    });
    return out;
  }

  /**
   * The reporter for the layer about to be built for `cellId`. A report
   * from a layer that no longer draws the cell (replaced, destroyed) is
   * dropped.
   */
  private reporterFor(cellId: string, holder: { layer?: Layer }): LayerReporter {
    const current = () =>
      holder.layer !== undefined && this.dataLayers.get(cellId) === holder.layer;
    return {
      // A layer may report from its constructor, before `holder.layer` is set.
      gpu: problems => {
        if (holder.layer !== undefined && !current()) return;
        if (problems.length === 0) {
          if (!this.gpuProblems.delete(cellId)) return;
        } else {
          this.gpuProblems.set(cellId, [...problems]);
        }
        // During `set`, the reconcile's own publish includes it.
        if (!this.reconciling) this.publishDiagnostics();
      },
      invalidate: () => {
        if (current()) this.scheduleRender();
      },
      // Ticket 1315: kept until the layers have been updated (`applyFits`),
      // never applied inside the call that reported. A layer reports
      // from its constructor too, before `holder.layer` is set.
      fit: (index, range) => {
        if (holder.layer !== undefined && !current()) return;
        const pending = (this.pendingFits ??= new Map());
        let fits = pending.get(cellId);
        if (fits === undefined) pending.set(cellId, (fits = new Map()));
        fits.set(index, { ...range });
        this.scheduleRender();
      },
    };
  }

  /**
   * Fitted ranges layers reported (ticket 1315, D40 C11), by cell, then
   * by fit index; the latest report of a fit wins. `applyFits` empties it.
   */
  private pendingFits?: Map<string, Map<number, { lo?: number; hi?: number; m?: number }>>;

  /**
   * Write the fits layers reported into the evaluator (`setFit`, ticket
   * 1982) and re-run the stages that returns, with the cause `'fit'`, as
   * `setUniform`'s are re-run. Called once the layers have been updated:
   * at the end of `set` and of a slider move, and in each frame after the
   * layers took the view, before anything is drawn, so a fit shows in the
   * frame that caused it. A re-run layer may report again; the same
   * numbers re-run nothing, so this ends; a bound guards a fit that
   * would not settle.
   */
  private applyFits(): void {
    for (let round = 0; round < 4 && this.pendingFits !== undefined; round++) {
      const pending = this.pendingFits;
      this.pendingFits = undefined;
      const ev = this.evaluator;
      if (ev === null) return;
      const stages = new Set<StageId>();
      for (const [cellId, fits] of pending) {
        for (const [index, range] of fits) {
          for (const id of ev.setFit(cellId, index, range)) stages.add(id);
        }
      }
      this.rerunStages(ev, [...stages], 'fit');
    }
    this.pendingFits = undefined;
  }

  /**
   * Compile the last definition's cells and reconcile the layers with the
   * result. A slider's live value is not written into the text: the
   * evaluator holds it as a uniform (ticket 0057).
   */
  private replan(): void {
    const live = this.live;
    if (live.input === null) return;
    const { cells, notes, display, cellIndices, view } = live.input;
    this.reconciling = true;
    try {
      this.reconcileLayers(cells, display, cellIndices, view);
    } finally {
      this.reconciling = false;
    }
    this.applyFits();
    for (const note of notes) {
      this.descriptions.set(note.id, { drawnAs: null, reason: 'a note; it draws nothing' });
    }
    // A cell dropped for a schema error keeps its id addressable.
    for (const p of this.schemaDiagnostics) {
      if (p.cellId !== undefined && !this.descriptions.has(p.cellId)) {
        this.descriptions.set(p.cellId, {
          drawnAs: null,
          reason: 'the cell is not valid; see its schema diagnostic',
        });
      }
    }
    const used = new Set(cells.flatMap(c => (isShaderCell(c) ? [] : [c.value])));
    for (const source of live.shapes.keys()) if (!used.has(source)) live.shapes.delete(source);
    this.syncSelection();
  }

  /**
   * Load a renderer a cell needs (ticket 0484), then plan again so its
   * layer is built, and publish and draw. Once per renderer while it
   * loads; nothing after `destroy`.
   */
  private awaitRenderer(renderer: Renderer): void {
    const loading = (this._loadingRenderers ??= new Set());
    if (loading.has(renderer)) return;
    loading.add(renderer);
    const done = (): void => {
      loading.delete(renderer);
      if (this.destroyed) return;
      // A failed load is reported by the replan, which does not load it
      // again, so this cannot loop.
      this.replan();
      // A points layer that just arrived may be draggable (ticket 0494).
      this.syncGestures(false);
      this.publishDiagnostics();
      this.scheduleRender();
    };
    renderer.load().then(done, done);
  }
  private _loadingRenderers?: Set<Renderer>;
  private destroyed = false;

  /** What a cell's text defines, cached by text (math reads it; plot never parses). */
  private shapeOf(source: string): DefinitionShape {
    const shapes = this.live.shapes;
    let shape = shapes.get(source);
    if (shape === undefined) {
      shape = readDefinition(source);
      shapes.set(source, shape);
    }
    return shape;
  }

  /**
   * Hand a slider's value to the evaluator. Returns the stages it moved,
   * for `runUniformStages`: no compile, no new layer, no shader (ticket
   * 0248).
   */
  private writeUniform(name: string, value: number): readonly StageId[] {
    return this.evaluator?.setUniform(symbolId(`def:${name}`), value) ?? [];
  }

  /** The stages a uniform change triggered, run as a slider move runs them. */
  private runUniformStages(ev: Evaluator, stages: readonly StageId[]): void {
    // Ticket 2180: a curve the next frame re-samples for `time` waits
    // for it. Its slots, the derived ones included, are written now, so
    // what reads the evaluator sees the value at once (D28). A field
    // only writes its uniforms, and refits at once (ticket 0830).
    const framed = ev.plan.continuous
      ? new Set(
          ev.plan.stages
            .filter(
              s =>
                (s.kind === 'cpu-sample-curve' || s.kind === 'cpu-sample-sweep') &&
                s.triggers.some(t => t.kind === 'frame')
            )
            .map(s => s.id)
        )
      : new Set<StageId>();
    const later = stages.filter(id => framed.has(id));
    for (const id of later) this.toNextFrame.add(id);
    this.rerunStages(ev, later.length > 0 ? stages.filter(id => !framed.has(id)) : stages);
    this.applyFits();
    this.refreshDisplay(true);
  }

  /**
   * Write the host values `width`, `height` (the plot area, CSS pixels)
   * and `pixelRatio` (device pixels per CSS pixel) into the evaluator
   * (ticket 0058). Returns the stages they re-run: none when no stage
   * reads them or nothing changed, so calling it every frame is free.
   */
  private writeHostSize(ev: Evaluator): StageId[] {
    const rect = this.view.plotRect;
    const values: [string, number][] = [
      ['width', rect.width],
      ['height', rect.height],
      ['pixelRatio', this.view.dpr],
    ];
    return values.flatMap(([name, value]) => ev.setUniform(symbolId(`host:${name}`), value));
  }

  /**
   * D50 F5 (ticket 1302): write the window's corners, the host values
   * `view(u, v)` reads, from the viewport in f64. Returns the stages they
   * re-run: none when nothing reads the window or it did not move, so a
   * pan costs a definition without `view` nothing.
   */
  private writeWindow(ev: Evaluator): StageId[] {
    const { xRange, yRange } = this.view.viewport;
    const values: [string, number][] = [
      ['view.x0', xRange[0]],
      ['view.x1', xRange[1]],
      ['view.y0', yRange[0]],
      ['view.y1', yRange[1]],
    ];
    const out = new Set<StageId>();
    for (const [name, value] of values) {
      for (const s of ev.setUniform(symbolId(`host:${name}`), value)) out.add(s);
    }
    return [...out];
  }

  /** Whether the plan reads `pointer`, `pointerOver` or `pressed` (ticket 1391). */
  private readsPointer(): boolean {
    const plan = this.evaluator?.plan;
    return (
      plan !== undefined &&
      plan.slots.some(s => s.source.kind === 'host' && POINTER_HOST_SLOTS.has(s.source.name))
    );
  }

  /**
   * Ticket 1391: write the pointer's host values, `pointer` in data
   * coordinates of the view now. While the pointer is away it keeps the
   * point it was last over, `NaN` before it first entered. Returns the
   * stages they re-run: none when nothing reads them or nothing changed.
   */
  private writePointer(ev: Evaluator): StageId[] {
    const state = this.pointerState;
    if (state !== null && (state.over || state.pressed)) {
      this.pointerData = canvasToData(state.x, state.y, this.view.viewport, this.view.plotRect);
    }
    const [px, py] = this.pointerData;
    const values: [string, number][] = [
      ['pointer.x', px],
      ['pointer.y', py],
      ['pointerOver', state?.over ? 1 : 0],
      ['pressed', state?.pressed ? 1 : 0],
      // Ticket 2858: `@playing`, written with them at every frame.
      ['playing', this.clock.paused ? 0 : 1],
    ];
    const out = new Set<StageId>();
    for (const [name, value] of values) {
      for (const s of ev.setUniform(symbolId(`host:${name}`), value)) out.add(s);
    }
    return [...out];
  }

  /**
   * The values the system provides now, by their `@` names (D63): what
   * an editor shows beside each name in its completion list. A drawing's
   * own names (`@value`, `@index`, `@cell`) depend on the drawing and
   * the sample, and are not here.
   */
  systemValues(): Record<string, number | string | boolean | readonly [number, number] | null> {
    const rect = this.view.plotRect;
    const state = this.pointerState;
    // Where the pointer is now, not where it was at the last frame: a
    // plot that reads no pointer value draws no frame when it moves.
    const [px, py] =
      state !== null && (state.over || state.pressed)
        ? canvasToData(state.x, state.y, this.view.viewport, this.view.plotRect)
        : this.pointerData;
    return {
      '@colorScheme': this.colorScheme,
      '@width': rect.width,
      '@height': rect.height,
      '@pixelRatio': this.view.dpr,
      '@time': this.clock.time,
      '@playing': !this.clock.paused,
      '@pointer': Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null,
      '@pointerOver': Boolean(state?.over),
      '@pressed': Boolean(state?.pressed),
    };
  }

  /**
   * What `@min(v)` and `@max(v)` are now in a cell's display expressions
   * (D65): each expression measured over the drawing, as written, with its
   * range, whether `@min` and `@max` read it or `normalize(v)` does. A
   * promise, since a field's ranges are measured on the GPU and are read
   * back only when asked for. Empty for a cell that measures nothing.
   */
  async measuredRanges(cellId: string): Promise<MeasuredRange[]> {
    const ev = this.evaluator;
    const fits = this.compiled?.plan.fits?.[cellId] ?? [];
    const ranges = fits.filter(f => f.kind === 'normalize' && hasFitSlot(f));
    if (ev === null || ranges.length === 0) return [];
    const onGpu = measuredFits(fits);
    const layer = this.dataLayers.get(cellId);
    const read = (await layer?.measured?.()) ?? null;
    if (layer?.measured && read === null) return [];
    return ranges.flatMap(f => {
      const j = onGpu.indexOf(f);
      const [min, max] =
        read !== null && j >= 0
          ? read[j]
          : (['lo', 'hi'] as const).map(end => ev.value(fitSymbolId(cellId, f.index, end)) ?? NaN);
      // One value everywhere, which its color's range is widened by ½ around.
      if (j < 0 && f.argument.kind !== 'sample' && f.lo === 'auto' && f.hi === 'auto') {
        return [{ text: f.text, min: (min + max) / 2, max: (min + max) / 2 }];
      }
      return Number.isFinite(min) && Number.isFinite(max) ? [{ text: f.text, min, max }] : [];
    });
  }

  /**
   * A frame's host values: the plot size, then (for an animated program)
   * `time`. The size's stages re-run as a value change; the stages only
   * the clock moved re-run as a frame, which holds an automatic color
   * range instead of refitting it (ticket 0830).
   */
  private runHostValues(ev: Evaluator, time: number): void {
    // `time` first: a stage the size re-runs may read it too (a derived
    // slot holds every uniform display value), and must see this frame's.
    // At the time they last ran (a pan while paused), the stages are current.
    const frameStages =
      ev.plan.continuous && (this.clock.running || time !== this.framedTime)
        ? ev.onFrame(time)
        : [];
    this.framedTime = time;
    const size = [...new Set([...this.writeHostSize(ev), ...this.writePointer(ev)])];
    // D50 F5 (ticket 1302): a stage the window moved re-runs as `view`,
    // which holds an automatic color range mid-gesture, as a frame does.
    const windowed = this.writeWindow(ev).filter(s => !size.includes(s));
    const sized = [...size, ...windowed];
    this.rerunStages(ev, size);
    this.rerunStages(ev, windowed, 'view');
    // Ticket 2180: the stages a slider moved since the last frame run
    // here, once, at this frame's `time`, as a value change.
    const moved = [...this.toNextFrame].filter(s => !sized.includes(s));
    this.toNextFrame.clear();
    if (!ev.plan.continuous) return this.rerunStages(ev, moved);
    const timed = frameStages.filter(s => !sized.includes(s));
    if (moved.length === 0) return this.rerunStages(ev, timed, 'frame');
    // The derived slots that read `time` first, then the moved drawings.
    const derived = new Set(ev.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id));
    this.rerunStages(
      ev,
      timed.filter(s => derived.has(s))
    );
    this.rerunStages(ev, moved);
    this.rerunStages(
      ev,
      timed.filter(s => !derived.has(s) && !moved.includes(s)),
      'frame'
    );
  }

  /** Run the CPU uniform stages among `stages`, then rerun the layers of the rest. */
  private rerunStages(
    ev: Evaluator,
    stages: readonly StageId[],
    cause: RerunCause = 'value'
  ): void {
    if (stages.length === 0 || this.compiled === null) return;
    const plan = this.compiled.plan;
    const uniformStages = plan.stages.filter(
      s => s.kind === 'cpu-uniforms' && stages.includes(s.id)
    );
    if (uniformStages.length > 0) {
      ev.run(
        uniformStages.map(s => s.id),
        { ranges: {} }
      );
    }
    for (const [cellId, prev] of this.cellStages) {
      const own = prev.parts ?? [prev, ...(prev.boundary ?? [])];
      if (!own.some(p => stages.includes(p.stage.id))) continue;
      const compiled = this.compiled;
      const again = (p: CellStage) => cellStage(ev, prev.client, compiled, p.stage.id, p.drawable);
      const next = prev.parts
        ? compositeStage(prev.parts.map(again))
        : boundedStage(again(prev), (prev.boundary ?? []).map(again));
      this.cellStages.set(cellId, next);
      const res = this.currentResolutions.find(r => r.cell.id === cellId);
      if (res) res.stage = next;
      // Ticket 1409: a hidden drawing feeds only its own layer, so its
      // work waits until it is shown.
      if (this.hiddenCells.has(cellId)) {
        this.staleHidden.add(cellId);
        continue;
      }
      this.dataLayers.get(cellId)?.rerun?.(next, cause);
    }
  }

  /**
   * Ticket 1409: rerun each shown layer that missed a rerun while hidden,
   * with its current stage. The next frame's `setView` brings it to the
   * view.
   */
  private catchUpShown(): void {
    for (const id of [...this.staleHidden]) {
      if (this.hiddenCells.has(id)) continue;
      this.staleHidden.delete(id);
      const stage = this.cellStages.get(id);
      if (stage) this.dataLayers.get(id)?.rerun?.(stage, 'value');
    }
  }

  /** The program last planned, as text, and its plan; a plan is never written to. */
  private lastPlan?: { input: string; compiled: ReturnType<typeof compileProgram> };

  /**
   * Bring the layers to `cells`: compile them, start the program, decide what
   * each draws (`decideCell`), and make, update or destroy its layer.
   */
  private reconcileLayers(
    cells: readonly ProgramCell[],
    plotDisplay?: Display,
    cellIndices?: readonly number[],
    view?: ViewSpec
  ): void {
    // Layers not yet claimed by a cell of the new list. Whatever is left
    // at the end belongs to a removed cell (or a failed rebuild) and is
    // destroyed.
    const unclaimed = new Map(this.dataLayers);
    const layers = new Map<string, Layer>();
    const stages = new Map<string, CellStage>();
    const outcomes: CellOutcome[] = [];
    const missed = new Map<string, { cells: string[]; why: string }>();
    let compiled: CompiledPlan | null = null;
    let diagnostics: ReadonlyMap<string, readonly PipelineDiagnostic[]> = new Map();

    if (cells.length > 0) {
      const input = this.programFor(cells, plotDisplay, view);
      const planned = this.planProgram(input);
      compiled = planned.value;
      const { evaluator, client } = this.startProgram(compiled);
      this.readDisplays(evaluator, input);
      diagnostics = byCell([...planned.diagnostics, ...evaluator.diagnostics]);
      const facts = this.cellFacts(compiled, evaluator, client, plotDisplay, diagnostics);
      this.styleSlots.clear();
      cells.forEach((cell, i) => {
        const decision = decideCell(cell, ['cells', cellIndices?.[i] ?? i], facts);
        // Once per property, below, with the cells that miss it.
        for (const { key, why } of decision.missed) {
          const entry = missed.get(key) ?? { cells: [], why };
          if (!entry.cells.includes(cell.id)) entry.cells.push(cell.id);
          missed.set(key, entry);
        }
        if (decision.awaiting) this.awaitRenderer(decision.awaiting);
        const { draw } = decision;
        if (!draw) {
          outcomes.push(decision);
          return;
        }
        const existing = unclaimed.get(cell.id);
        unclaimed.delete(cell.id);
        try {
          const layer = this.layerFor(cell, draw, existing);
          // D50 F6 (ticket 1302): a drawing placed by the window is left out
          // of the window's fit, which it would otherwise grow without end.
          for (const l of layer instanceof CompositeLayer
            ? layer.parts.map(p => p.layer)
            : [layer]) {
            this.view.setFitted(l, !compiled!.plan.cells[cell.id]?.anchored);
          }
          layers.set(cell.id, layer);
          stages.set(cell.id, draw.stage);
          outcomes.push(decision);
        } catch (e) {
          // A layer that cannot be built is reported like any other rejected
          // cell rather than escaping set() and leaving the plot
          // half-reconciled.
          outcomes.push(draw.failed(e instanceof Error ? e.message : String(e)));
        }
      });
    } else {
      // Nothing to compile: a definition with no expression cells.
      this.compiled = null;
      this.evaluator = null;
      this.client = null;
      this.drags.reset();
    }

    // Destroy the layers of cells that are gone or no longer draw.
    for (const layer of unclaimed.values()) layer.destroy();
    for (const id of [...this.gpuProblems.keys()]) {
      if (!layers.has(id)) this.gpuProblems.delete(id);
    }
    this.dataLayers = layers;
    this.cellStages = stages;
    this.currentResolutions = outcomes.map(o => o.resolution);
    this.cellDiagnostics = outcomes.flatMap(o => o.diagnostics);
    for (const [key, { cells: ids, why }] of missed) {
      this.cellDiagnostics.push({
        severity: 'warning',
        phase: 'resolve',
        message: inheritedMissMessage(key, this.live.input?.inherited[key] ?? '', ids, why),
        path: ['display', key],
      });
    }
    this.descriptions = new Map(
      outcomes.map(({ resolution: { cell }, description }) => [
        cell.id,
        completeDescription(description, cell, compiled!.plan, diagnostics.get(cell.id) ?? []),
      ])
    );
    this.displayValueDiagnostics = compiled ? this.checkDisplayValues(plotDisplay) : [];
  }

  /** The whole program, for the pipeline. */
  private programFor(
    cells: readonly ProgramCell[],
    display: Display | undefined,
    view: ViewSpec | undefined
  ): ProgramInput {
    return (this.programInput = programInputFor({
      cells,
      display,
      view,
      sliders: this.live.sliders.values(),
      misplaced: this.live.misplaced,
      style: this.style,
      colorScheme: this.colorScheme,
      shaders: this.services.shaders !== false,
    }));
  }

  /**
   * The program compiled, once. The pipeline reports every problem per cell
   * and never throws for a bad definition (D28). Planning is the dear part,
   * and a replan may change nothing in it: a renderer has loaded, or the
   * device is another (ticket 2649).
   */
  private planProgram(input: ProgramInput): ReturnType<typeof compileProgram> {
    const text = JSON.stringify(input);
    if (this.lastPlan?.input !== text) {
      this.lastPlan = { input: text, compiled: compileProgram(input, this.context) };
    }
    return this.lastPlan.compiled;
  }

  /** Make the plot run a compiled program: an evaluator at the live values and the current time. */
  private startProgram(compiled: CompiledPlan): {
    evaluator: Evaluator;
    client: EvaluationClient;
  } {
    const { plan } = compiled;
    const ev = createEvaluator(compiled, this.context, { unsafeEval: this.unsafeEval });
    const client = this.evaluation.attach(compiled, ev);
    for (const sl of this.live.sliders.values()) {
      // Ticket 2261: a checkbox's value is its hidden slider's.
      ev.setUniform(symbolId(`def:${sl.checkbox ? checkboxName(sl.name) : sl.name}`), sl.value);
    }
    // D60 E1 (ticket 2376): an editable value `setValue` wrote, kept by a
    // `set` that kept its cell. One the new plan does not take is dropped.
    for (const e of this.live.editables.values()) {
      if (e.value === undefined) continue;
      if (plan.editables?.[e.cellId] === undefined) {
        delete e.value;
        continue;
      }
      try {
        ev.setEditable(e.cellId, e.value);
      } catch {
        delete e.value;
      }
    }
    // Host values before any stage reads them; a new plan starts at the current time.
    this.writeHostSize(ev);
    this.writeWindow(ev);
    this.writePointer(ev);
    ev.onFrame(this.clock.time);
    this.framedTime = undefined;
    // Derived slots (`2 * a`) before any stage reads them.
    const uniformStages = plan.stages.filter(s => s.kind === 'cpu-uniforms');
    if (uniformStages.length > 0) {
      ev.run(
        uniformStages.map(s => s.id),
        { ranges: {} }
      );
    }
    this.compiled = compiled;
    // Ticket 2377: the drag handles and values follow the plan.
    this.drags.reset();
    this.evaluator = ev;
    this.client = client;
    this.toNextFrame.clear();
    return { evaluator: ev, client };
  }

  /** Read each cell's display values, colors and lists of a program just started. */
  private readDisplays(ev: Evaluator, programInput: ProgramInput): void {
    this.displayValues = new Map();
    this.displayColors = new Map();
    this.displayLists = new Map();
    this.editableConditions = new Map();
    for (const input of programInput.cells) {
      if (input.display !== undefined) {
        const { [EDITABLE_CONDITION]: editable, ...values } = ev.display(input.id);
        if (input.display[EDITABLE_CONDITION] !== undefined)
          this.editableConditions.set(input.id, editable);
        if (Object.keys(input.display).some(k => k !== EDITABLE_CONDITION))
          this.displayValues.set(input.id, values);
      }
      const colors = readColors(ev, input.id, input.colors);
      if (colors !== undefined) this.displayColors.set(input.id, colors);
      const lists = readLists(ev, input.id, input.lists);
      if (lists !== undefined) this.displayLists.set(input.id, lists);
    }
  }

  /** What `decideCell` reads of the program just started. */
  private cellFacts(
    compiled: CompiledPlan,
    evaluator: Evaluator,
    client: EvaluationClient,
    plotDisplay: Display | undefined,
    diagnostics: ReadonlyMap<string, readonly PipelineDiagnostic[]>
  ): CellFacts {
    const { live } = this;
    const sliders = new Map([...live.sliders.values()].map(sl => [sl.cellId, sl]));
    return {
      compiled,
      diagnostics: id => diagnostics.get(id) ?? [],
      inherited: id => live.input?.inheritedKeys.get(id),
      slider: id => sliders.get(id),
      dragProblem: name => dragNameProblem(name, live.names.get(name)),
      unmovable: (id, drags) => this.drags.unmovable(id, drags, compiled.plan),
      tex: Boolean(this.services.tex),
      display: (cell, kind) =>
        this.displayFor(cell.id, kind, plotDisplay, this.cellDisplay(cell, kind)),
      stage: (id, drawable) => cellStage(evaluator, client, compiled, id, drawable),
    };
  }

  /**
   * The layer that draws a cell: the one it had, updated, if it is of the
   * same kind, else a new one. Throws when it cannot be made or updated,
   * and then the cell has none: one left inconsistent is destroyed.
   */
  private layerFor(cell: ProgramCell, draw: CellDraw, existing: Layer | undefined): Layer {
    const { drawing, display, handleDisplay, stage } = draw;
    if (existing && (existing as unknown as { kind?: string }).kind === draw.layerKind) {
      const { displayOf } = draw;
      try {
        existing.update({
          cell,
          drawing,
          display,
          handleDisplay,
          view: this.view,
          stage,
          displayOf,
        });
        existing.setView(this.view);
        return existing;
      } catch (e) {
        existing.destroy();
        throw e;
      }
    }
    existing?.destroy();
    this.gpuProblems.delete(cell.id);
    const holder: { layer?: Layer } = {};
    const report = this.reporterFor(cell.id, holder);
    const { view, services } = this;
    const layer = draw.parts
      ? this.compositeLayer(cell, draw.parts, stage, report)
      : draw.create({ cell, drawing, display, handleDisplay, view, services, stage, report });
    holder.layer = layer;
    layer.setStyle?.(this.resolvedStyle ?? LIGHT_STYLE);
    return layer;
  }

  /** Ticket 1374: one layer of a cell of several kinds, each part from its own stage. */
  private compositeLayer(
    cell: ProgramCell,
    parts: NonNullable<CellDraw['parts']>,
    stage: CellStage,
    report: LayerReporter
  ): CompositeLayer {
    const { view, services } = this;
    const made: CompositePart[] = [];
    const partReporter = splitReporter(report);
    try {
      parts.forEach(({ create, ...part }, k) => {
        const own = { cell, ...part, view, services, stage: stage.parts![k] };
        made.push({ drawing: part.drawing, layer: create({ ...own, report: partReporter() }) });
      });
    } catch (e) {
      for (const part of made) part.layer.destroy();
      throw e;
    }
    return new CompositeLayer(made);
  }

  private applyDisplayUpdate(plotDisplay: Display | undefined, only?: ReadonlySet<string>): void {
    // Only cells that built a layer have one under their id; a cell can
    // have a drawing and still have none ('rejected' when its layer
    // failed to build, 'no-renderer').
    for (const res of this.currentResolutions) {
      const { cell, drawing } = res;
      if (only && !only.has(cell.id)) continue;
      const layer = this.dataLayers.get(cell.id);
      if (!layer || !drawing) continue;
      const { display, handleDisplay } = this.displayFor(
        cell.id,
        drawing.kind,
        plotDisplay,
        this.cellDisplay(cell, drawing.kind)
      );
      const displayOf = (k: string) => {
        const r = this.displayFor(cell.id, k, plotDisplay, this.cellDisplay(cell, k));
        return {
          display: r.display,
          ...(r.handleDisplay ? { handleDisplay: r.handleDisplay } : {}),
        };
      };
      layer.update({ cell, drawing, display, handleDisplay, view: this.view, displayOf });
    }
  }

  /**
   * A cell's display with each expression replaced by the value the
   * evaluator gave it (ticket 0063). An expression with no value (one
   * the compiler reported) is left out, so the cascade fills it.
   *
   * A color expression (ticket 1317) that is one color is written as a
   * CSS string, `color(srgb r g b / a)`, which every layer reads with
   * `parseColor`. It is left out where it is undefined (the inherited
   * color applies, D40 C7; a field instead draws nothing, tickets 2070,
   * 2071), where it varies per sample (the drawing's
   * stage carries it), and on a drawing `kind` that declares the color
   * without taking one. On a drawing that does not declare the key its
   * text is kept, so `resolveDisplay` says it does not apply (ticket 2065).
   */
  private cellDisplay(cell: ProgramCell, kind?: string): Display | undefined {
    const values = this.displayValues.get(cell.id);
    if (values === undefined || cell.display === undefined) return cell.display;
    const colors = this.displayColors.get(cell.id);
    const out: Record<string, DisplayValue> = { ...cell.display };
    for (const key of Object.keys(displayExpressions(cell.display))) {
      if (isColorProperty(key)) {
        if (kind !== undefined && !declaresProperty(kind, key)) continue;
        const c = colors?.[key];
        const takes = kind === undefined || takesColorExpression(kind, key);
        if (takes && c) out[key] = cssColor(c);
        // D40 C7 (tickets 2070, 2071): a field whose one color is
        // undefined draws nothing, the plot's color notwithstanding. A
        // complex field reads "transparent" beside a written expression as
        // no color, and leaves out its grid too (`resolveGridStyle`).
        else if (
          takes &&
          c === null &&
          ((kind === 'scalarField' && key === 'scalar-field-color') ||
            (kind === 'complexField' && key === 'complex-field-color'))
        ) {
          out[key] = 'transparent';
        } else delete out[key];
        continue;
      }
      // A list (ticket 2272): its members that are real; one that is
      // not draws no line.
      const list = this.displayLists.get(cell.id)?.[key];
      if (list !== undefined) {
        out[key] = list.filter(n => Number.isFinite(n));
        continue;
      }
      // Ticket 2693: the index of one of the property's strings.
      const value = choicesOf(key)?.[values[key]] ?? (choicesOf(key) ? undefined : values[key]);
      if (value !== undefined) out[key] = value;
      else delete out[key];
    }
    return out;
  }

  /**
   * Re-read the expression-valued display properties after uniforms
   * changed (ticket 0063): a slider step, a host value or a frame. Only
   * when one changed do the layers take the new display, through the
   * display-only update: no stage, no shader, no pipeline. After a
   * slider step (`moved`), what a collection's selected member and a
   * set's handles are drawn with is read again too (tickets 2430,
   * 2437): a value on may follow a slider that the value off does not.
   */
  private refreshDisplay(moved = false): void {
    const ev = this.evaluator;
    if (ev === null) return;
    if (moved) {
      this.syncMemberSelection();
      this.syncDraggablePerPoint();
    }
    // Ticket 2858: a `point-draggable` condition changed, so the handles
    // are found again; that sets each cell's `draggable`, which the
    // display values read below.
    let draggableMoved = false;
    for (const [id, prev] of this.displayValues) {
      if (!(POINT_DRAGGABLE in prev)) continue;
      const now = ev.display(id)[POINT_DRAGGABLE];
      if (Object.is(now, prev[POINT_DRAGGABLE])) continue;
      this.displayValues.set(id, { ...prev, [POINT_DRAGGABLE]: now });
      draggableMoved = true;
    }
    if (draggableMoved) {
      this.syncGestures(false);
      // Ticket 2860: the `time` event tells it, once this frame is drawn
      // (`describe`'s `fixed`): a paused clock would say nothing more.
      this.toldTime = '';
    }
    // D60 E2 (ticket 2376): the `editable` conditions, read as `visible` is.
    for (const id of this.editableConditions.keys()) {
      this.editableConditions.set(id, ev.display(id)[EDITABLE_CONDITION]);
    }
    if (this.displayValues.size === 0) return;
    const changed = new Set<string>();
    for (const [id, prev] of this.displayValues) {
      const { [EDITABLE_CONDITION]: _editable, ...next } = ev.display(id);
      if (Object.keys(next).every(k => Object.is(next[k], prev[k]))) continue;
      this.displayValues.set(id, next);
      changed.add(id);
    }
    // Ticket 1317: a uniform color, re-read as the numbers are.
    for (const [id, prev] of this.displayColors) {
      const next = readColors(ev, id, Object.keys(prev))!;
      if (Object.keys(next).every(k => sameColor(next[k], prev[k]))) continue;
      this.displayColors.set(id, next);
      changed.add(id);
    }
    // Ticket 2272: a list, re-read as the numbers are.
    for (const [id, prev] of this.displayLists) {
      const next = readLists(ev, id, Object.keys(prev))!;
      if (Object.keys(next).every(k => sameList(next[k], prev[k]))) continue;
      this.displayLists.set(id, next);
      changed.add(id);
    }
    // An undefined value's warning names the sliders' values (D38 §3,
    // ticket 0520), which move while it stays NaN.
    const undefinedNow =
      [...this.displayValues.values()].some(v => Object.values(v).some(n => !Number.isFinite(n))) ||
      [...this.displayColors.values()].some(v => Object.values(v).some(c => c === null));
    if (changed.size === 0 && !undefinedNow) return;
    const plotDisplay = this.live.input?.display;
    if (changed.size > 0) this.applyDisplayUpdate(plotDisplay, changed);
    // A host value moved what a collection's selected member is drawn with.
    if (changed.size > 0 && !moved) {
      this.syncMemberSelection();
      this.syncDraggablePerPoint();
    }
    this.displayValueDiagnostics = this.checkDisplayValues(plotDisplay);
    this.publishDiagnostics();
  }

  /**
   * A warning for each expression-valued display property whose current
   * value its drawing does not accept (\`lineWidth\` of -1): the
   * cascade's value is drawn instead until the value is good again.
   *
   * An undefined value (not real, `NaN` or infinite; D38 §3, ticket 0520)
   * means what its declaration says (`undefinedMeaning`): `not-drawn`
   * puts the cell in `notDrawn`, so `render` skips its layers while it
   * lasts (of a cell of several kinds, the parts that declare it), and `unset` lets the inherited value apply. Either way a
   * warning names the values it read.
   */
  private checkDisplayValues(plotDisplay: Display | undefined): Diagnostic[] {
    const out: Diagnostic[] = [];
    const notDrawn = new Set<string>();
    const indices = this.live.input?.cellIndices;
    this.currentResolutions.forEach((res, i) => {
      const { cell, drawing } = res;
      const values = this.displayValues.get(cell.id);
      // Of several kinds, only the parts that read an undefined value are left out (ticket 2818).
      const leftOut = new Set<string>();
      const layer = this.dataLayers.get(cell.id);
      if (layer instanceof CompositeLayer) layer.leftOut = leftOut;
      if (!drawing || values === undefined) return;
      const expressions = displayExpressions(cell.display);
      const kinds = (partDrawingsOf(res.drawable) ?? [drawing]).map(d => d.kind);
      const parts = kinds.map(k => resolveDisplay(k, plotDisplay, this.cellDisplay(cell, k)));
      const problems = kinds.length > 1 ? partProblems(kinds, parts) : parts[0].problems;
      /** The value a property has instead, on the first part that declares it. */
      const applied = (key: string) =>
        formatDisplayValue(parts[kinds.findIndex(k => declaresProperty(k, key))]?.display[key]);
      // A value the cell inherits (D58 P11) is written at the plot level.
      const inherited = this.live.input?.inheritedKeys.get(cell.id);
      const pathOf = (key: string): (string | number)[] =>
        inherited?.has(key) ? ['display', key] : ['cells', indices?.[i] ?? i, 'display', key];
      // Ticket 1317 (D40 C7): an undefined uniform color; the inherited
      // color applies, except on a field, which is then not drawn
      // (tickets 2070, 2071).
      for (const [key, c] of Object.entries(this.displayColors.get(cell.id) ?? {})) {
        if (c !== null || !kinds.some(k => takesColorExpression(k, key))) continue;
        const at = this.evaluator?.displayReads(cell.id, key) ?? '';
        out.push({
          severity: 'warning',
          phase: 'resolve',
          message:
            `\`${key}\` is undefined` +
            (at !== '' ? ` at ${at}` : '') +
            ` (\`${expressions[key]}\`); ` +
            ((drawing.kind === 'scalarField' && key === 'scalar-field-color') ||
            (drawing.kind === 'complexField' && key === 'complex-field-color')
              ? 'the field is not drawn'
              : 'the inherited color applies'),
          cellId: cell.id,
          path: pathOf(key),
        });
      }
      // Ticket 2693: a choice's expression that gives none of its strings.
      for (const [key, value] of Object.entries(values)) {
        const choices = choicesOf(key);
        if (!choices || choices[value] !== undefined) continue;
        if (!isExpressionValue(cell, kinds, key)) continue;
        out.push({
          severity: 'warning',
          phase: 'resolve',
          message:
            `\`${key}\` is none of ${choices.map(c => JSON.stringify(c)).join(', ')} ` +
            `(\`${expressions[key]}\`); the inherited ${applied(key)} applies`,
          cellId: cell.id,
          path: pathOf(key),
        });
      }
      for (const p of problems) {
        if (!isExpressionValue(cell, kinds, p.key)) continue;
        const path = pathOf(p.key);
        const value = values[p.key];
        const declaring = kinds.filter(k => declaresProperty(k, p.key));
        const meaning = undefinedMeaning(declaring[0], p.key);
        if (meaning !== undefined && typeof value === 'number' && !Number.isFinite(value)) {
          const at = this.evaluator?.displayReads(cell.id, p.key) ?? '';
          const what =
            `\`${p.key}\` is not real` +
            (at !== '' ? ` at ${at}` : '') +
            ` (\`${expressions[p.key]}\`)`;
          if (meaning === 'not-drawn') for (const k of declaring) leftOut.add(k);
          const nouns = [...new Set(declaring.map(drawingNoun))];
          const then =
            meaning === 'not-drawn'
              ? `the ${nouns.join(' and the ')} ${nouns.length > 1 ? 'are' : 'is'} not drawn`
              : `the inherited ${applied(p.key)} applies`;
          out.push({
            severity: 'warning',
            phase: 'resolve',
            message: `${what}; ${then}`,
            cellId: cell.id,
            path,
          });
          continue;
        }
        out.push({
          severity: 'warning',
          phase: 'resolve',
          message: `${p.message}, from \`${expressions[p.key]}\`; it is not applied`,
          cellId: cell.id,
          path,
        });
      }
      if (kinds.every(k => leftOut.has(k))) notDrawn.add(cell.id);
    });
    this.notDrawn = notDrawn;
    return out;
  }

  /**
   * The cells a uniform display value leaves undrawn while it is
   * undefined (D38 §3, ticket 0520): a `not-drawn` property such as
   * `lineWidth: "asin(a)"` at a = 1.5. Set by `checkDisplayValues`.
   */
  private notDrawn?: ReadonlySet<string>;

  /**
   * Whether the cell's `display.omit` (D36) holds for its whole drawing:
   * folded true, or a condition of sliders that is true now. A condition
   * that varies over the drawing is folded into its stage instead.
   */
  /**
   * Whether a drawing is skipped by a condition the compiler computed
   * (D36 §4, ticket 0487): an `omit` of sliders that is true, or a
   * `visible` of sliders that is false (D47 N7, ticket 2102). Either is
   * drawn when its value is not defined.
   */
  private omitted(cellId: string): boolean {
    const values = this.displayValues.get(cellId);
    const omit = values?.omit;
    if (omit !== undefined && omit !== 0 && !Number.isNaN(omit)) return true;
    return values?.visible === 0;
  }

  /**
   * Draw a frame soon (`FramePacer.request`). `fromLoop`: the animation
   * loop asks. `scene` false: what the pick pass draws has not changed.
   */
  private scheduleRender(fromLoop = false, scene = true): void {
    this.frames.request(fromLoop, scene);
  }

  /**
   * D42 (ticket 0852): a run the worker could not do, an error on its
   * cell whose drawing keeps what it had; and why the plot computes on
   * the main thread when its worker could not be used.
   */
  private evaluationDiagnostics(): Diagnostic[] {
    const out: Diagnostic[] = [];
    const fallback = this.evaluation.fallback;
    if (fallback) out.push({ severity: 'info', phase: 'plan', message: `${fallback}.` });
    if (this.unsafeEval && !allowsUnsafeEval()) {
      out.push({
        severity: 'info',
        phase: 'plan',
        message:
          "this page's content security policy has no 'unsafe-eval', so the plot is computed several times more slowly. " +
          'Add it to `script-src`, or create the plot with `unsafeEval: false` to accept this.',
      });
    }
    const plan = this.compiled?.plan;
    for (const { stage, message } of this.client?.failures() ?? []) {
      const s = plan?.stages.find(x => x.id === stage);
      const cellId = s && 'cellId' in s ? s.cellId : undefined;
      out.push({ severity: 'error', phase: 'plan', message, ...(cellId ? { cellId } : {}) });
    }
    return out;
  }

  /** What `publishBudget` last published, when that was anything. */
  private budgetPublished?: string;
  /**
   * Publish what changed in what the last runs could not draw: a stage that
   * a layer ran again for this view may spend its budget of steps (ticket
   * 2599) or draw part of a collection (ticket 2605), or no longer; the
   * view may have reached a limit (ticket 2579) or left it.
   */
  private publishBudget(ev: Evaluator | null): void {
    const found = [
      ...(ev?.overBudget() ?? []),
      ...(ev?.cutShort() ?? []),
      // A stop that changes with an animated value (D46 V4).
      ...(ev?.flowStops() ?? []),
      ...this.functionLimits(),
      ...this.viewLimit(),
      ...this.evaluationDiagnostics(),
    ].map(d => `${d.cellId}: ${d.message}`);
    const now = found.length > 0 ? found.join('\n') : undefined;
    if (now !== this.budgetPublished) this.publishDiagnostics();
    this.budgetPublished = now;
  }
  /** Draw a frame; `frames` calls it. */
  private render(): void {
    takeAsked(this.gpu.device);
    this.view.measure();
    resizeCanvas(this.canvas, this.view.cssWidth, this.view.cssHeight, this.view.dpr);
    // D42 W3 (ticket 0852): results from the worker reach the layers
    // here, before they see the view, so this frame's fits and draw show
    // them.
    if (this.client?.flush()) this.publishDiagnostics();

    // Host values (ticket 0058). A resize re-runs only the stages that
    // read `width`, `height` or `pixelRatio`; no recompile. An animated
    // program (one that reads `time`) sets `time` on every frame and
    // re-runs the stages it triggers (docs/compiler.md §4).
    const ev = this.evaluator;
    if (ev !== null) {
      // The clock runs while something reads it: only an animated frame moves it.
      if (ev.plan.continuous) this.clock.tick(performance.now());
      else this.clock.rest();
      this.runHostValues(ev, this.clock.time);
      this.refreshDisplay();
    }

    // Ensure layers see the latest view dims.
    this.axesBackground.setView(this.view);
    this.axesForeground.setView(this.view);
    // Ticket 1409: a hidden layer is not resampled for the view.
    for (const [id, l] of this.dataLayers) if (!this.hiddenCells.has(id)) l.setView(this.view);
    for (const l of this.customLayers) l.setView(this.view);
    this.readout.layer?.setView(this.view);
    // Ticket 1315: a fit a layer measured above (or since the last frame).
    if (ev !== null) this.applyFits();
    this.publishBudget(ev);

    const frame: FrameContext = {
      canvasPxWidth: this.canvas.width,
      canvasPxHeight: this.canvas.height,
      cssWidth: this.view.cssWidth,
      cssHeight: this.view.cssHeight,
      dpr: this.view.dpr,
    };

    const allLayers: Layer[] = [
      this.axesBackground,
      // ADR D39: the first cell is drawn on top, so cells draw last to
      // first. D36 §4 (ticket 0487): a drawing whose `display.omit` is true
      // for every sample (a constant, or one of sliders) is skipped; nothing
      // is resampled or rebuilt. So is one whose `visible` is false
      // (tickets 0543, 2102), and one whose uniform `lineWidth` or field
      // `opacity` is undefined now (D38 §3, ticket 0520).
      ...[...this.dataLayers]
        .filter(([id]) => this.isDrawn(id))
        .map(([, l]) => l)
        .reverse(),
      // Attached layers (D14) keep their `zOrder` (default `ZOrder.Data +
      // 10`, above every cell); among equal ones, the later attached is on
      // top, as `appendChild` stacks.
      ...this.customLayers,
      this.axesForeground,
      ...(this.readout.layer ? [this.readout.layer] : []),
    ];
    // Stable sort: layers of equal zOrder keep the order above.
    allLayers.sort((a, b) => a.zOrder - b.zOrder);

    const bg = (this.resolvedStyle ?? LIGHT_STYLE).background;
    const encoder = this.gpu.device.createCommandEncoder();
    const canvasView = this.gpu.context.getCurrentTexture().createView();
    const [width, height] = [this.canvas.width, this.canvas.height];
    this.frameDepth ??= new FrameDepth(this.gpu.device);
    const frameDepth = this.frameDepth;
    const begin = (load: GPULoadOp, depth: boolean) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: canvasView,
            clearValue: { r: bg[0], g: bg[1], b: bg[2], a: bg[3] },
            loadOp: load,
            storeOp: 'store',
          },
        ],
        ...(depth ? { depthStencilAttachment: frameDepth.attachment(width, height) } : {}),
      });
      if (depth) frameDepth.count(pass, width, height);
      return pass;
    };
    let pass = begin('clear', true);
    let hasDepth = true;
    const scissor = (p: GPURenderPassEncoder, layer: Layer) => {
      if (layer.clipToPlotRect) {
        const r = this.layerScissor();
        p.setScissorRect(r.x, r.y, r.width, r.height);
      } else {
        p.setScissorRect(0, 0, this.canvas.width, this.canvas.height);
      }
    };

    for (const layer of allLayers) {
      // An attached layer's pipelines are its own, and know of no depth
      // buffer: it draws in a pass that has none.
      const own = !(layer instanceof CustomLayerAdapter);
      if (own !== hasDepth) {
        pass.end();
        pass = begin('load', own);
        hasDepth = own;
      }
      scissor(pass, layer);
      layer.draw(pass, frame);
    }

    pass.end();
    this.gpu.device.queue.submit([encoder.finish()]);
    this.frames.submitted();

    // After the frame, so that a listener may seek or pause.
    this.publishTime();

    // Continuous-mode custom layers keep the rAF loop alive. Reactive
    // rendering stays fully event-driven when none are attached.
    // A paused clock lets an animated plot rest too (ticket 2241).
    if (this.animating()) this.scheduleRender(true);
  }

  /** The frame's depth buffer, for drawings that must not build up where they overlap themselves. */
  private frameDepth: FrameDepth | null = null;
}

/**
 * The color expressions among `keys` that are one color for the whole
 * drawing (ticket 1317): `evaluator.color`'s answer for each, or
 * undefined when there are none. A per-sample color, and one math
 * reported a problem on, are not here.
 */
function readColors(
  ev: Evaluator,
  cellId: string,
  keys: readonly string[] | undefined
): Record<string, Rgba | null> | undefined {
  const out: Record<string, Rgba | null> = {};
  for (const key of keys ?? []) {
    const c = ev.color(cellId, key);
    if (c !== undefined) out[key] = c;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A cell's display lists of numbers (ticket 2272), as the evaluator has them now. */
function readLists(
  ev: Evaluator,
  cellId: string,
  keys: Readonly<Record<string, true>> | readonly string[] | undefined
): Record<string, number[]> | undefined {
  const out: Record<string, number[]> = {};
  for (const key of Array.isArray(keys) ? keys : Object.keys(keys ?? {})) {
    const list = ev.list(cellId, key);
    if (list !== undefined) out[key] = list;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sameList(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((v, k) => Object.is(v, b[k]));
}

/**
 * The warning for a plot-level expression that some cells inherit and
 * cannot compute (D58 P11, ticket 2277): one for the property, naming
 * how many cells take the default instead, and the first one's reason.
 */
function inheritedMissMessage(
  key: string,
  source: string,
  cellIds: readonly string[],
  why: string
): string {
  const n = cellIds.length;
  const shown = cellIds.slice(0, 3).map(id => `\`${id}\``);
  if (n > 3) shown.push('…');
  return (
    `the plot-level \`${key}\` (\`${source}\`) does not apply to ${n} ` +
    `${n === 1 ? 'cell' : 'cells'} (${shown.join(', ')}), which ${n === 1 ? 'takes' : 'take'} ` +
    `its default. On \`${cellIds[0]}\`: ${why}`
  );
}

/**
 * A value `setValue` takes and `getValue` and the `value` event give
 * (D60 E5, ticket 2376): what the cell holds. A number; `true` or
 * `false`; `[x, y]` for a point (a tuple, as an array of its numbers);
 * `[re, im]` for a complex number; an array of those for a list.
 */
export type PlotValue = EditableValue;

/** Payload of the `value` event (ADR D28, D60 E5). */
export interface ValueEvent {
  name: string;
  /**
   * The value now, in the shape `setValue` takes: a slider's number
   * after clamping, a checkbox's boolean (ticket 2261), an editable
   * cell's value (D60 E5).
   */
  value: PlotValue;
}

/** The pipeline's diagnostics by the cell they are at. */
function byCell(
  diagnostics: readonly PipelineDiagnostic[]
): ReadonlyMap<string, readonly PipelineDiagnostic[]> {
  const out = new Map<string, PipelineDiagnostic[]>();
  for (const d of diagnostics) {
    if (d.cellId === undefined) continue;
    const list = out.get(d.cellId) ?? [];
    list.push(d);
    out.set(d.cellId, list);
  }
  return out;
}

/** One live value written into the evaluator, and not yet acted on (`commitValues`). */
interface WrittenValue {
  /** The stages it moved. */
  stages: readonly StageId[];
  event: ValueEvent;
  /** What the value's cell says of it until the next is set. */
  problem?: Diagnostic;
}

/** The value channel's state and the definition cache; see `Plot.live`. */
interface LiveState {
  sliders: Map<string, SliderState>;
  /** D60 E1 (ticket 2376): editable cells without `slider` or `checkbox`, by name. */
  editables: Map<string, EditableState>;
  /** Every name a cell defines, so `setValue` can say why it refuses one. */
  names: Map<string, NameInfo>;
  /** Cells whose `slider` has no number to move. */
  misplaced: ReadonlySet<string>;
  /** Slider declaration problems from the latest `set` with `cells`. */
  sliderDiagnostics: Diagnostic[];
  /** The clamp warning from the latest `setValue`; cleared by `set`. */
  valueDiagnostics: Diagnostic[];
  valueListeners: Set<(e: ValueEvent) => void>;
  /** What the latest `set` with `cells` asked to reconcile. */
  input: {
    /**
     * Statements and shader cells; notes are kept apart and never
     * compiled. Each holds the plot-level expressions it inherits
     * (`inheritDisplay`, D58 P11).
     */
    cells: readonly ProgramCell[];
    /** The same cells as written, without what they inherit. */
    written: readonly ProgramCell[];
    /** The plot-level expressions that read a name, as written (D58 P11). */
    inherited: Readonly<Record<string, string>>;
    /** By cell id, the properties the cell took from `inherited`. */
    inheritedKeys: ReadonlyMap<string, ReadonlySet<string>>;
    notes: readonly Identified<TextCell>[];
    display: Display | undefined;
    /** Each of `cells`' position in the input's flat list of cells (D61). */
    cellIndices: readonly number[];
    /** The path as written of the cell at a position of the flat list. */
    cellPaths: ReadonlyMap<number, readonly (string | number)[]>;
    view: ViewSpec | undefined;
  } | null;
  /** The definition as written, for `snapshot()`; see `nextDocument`. */
  document: DefinitionDocument;
  /** What each source text defines (`readDefinition`), by text. */
  shapes: Map<string, DefinitionShape>;
  /** Written and assigned cell ids (the D26 amendment, ticket 0419). */
  ids: CellIds;
}

/** Whether a value holds a number that is not finite (D60 E5: a literal never does). */
function hasNonFinite(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  return Array.isArray(value) && value.some(hasNonFinite);
}

function describeValue(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `[${value.map(describeValue).join(', ')}]`;
  if (typeof value === 'object' && value !== null) return 'an object';
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

// ---- Describing cells (ADR D28) ----

/** What a drawing is called in "the … is not drawn" (D38 §3, ticket 0520). */
function drawingNoun(kind: string): string {
  if (kind === 'scalarField' || kind === 'complexField') return 'field';
  if (kind === 'explicit2D' || kind === 'implicit2D' || kind === 'parametric2D') {
    return 'curve';
  }
  if (kind === 'polyline') return 'line';
  if (kind === 'points') return 'point';
  return kind;
}

/** A display value in a message: `0.35`, `"auto"`. */
function formatDisplayValue(value: unknown): string {
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

/** `PlotCreateOptions.selectionHalo`, checked: a host's mistake throws. */
function readSelectionHalo(o: { width: number; color: string }): SelectionHalo {
  const color = parseColor(o.color);
  if (!color)
    throw new TypeError(
      `Plot.create: selectionHalo.color ${JSON.stringify(o.color)} is not a CSS color`
    );
  if (!(Number.isFinite(o.width) && o.width > 0)) {
    throw new TypeError(`Plot.create: selectionHalo.width ${o.width} is not a positive number`);
  }
  return { width: o.width, color };
}

/**
 * D47 N7 (ticket 2102): the cells switched off, those whose `visible` is
 * `false`: their own, else the plot-level default. A condition is the
 * compiler's, read back through `omitted`.
 */
function switchedOff(
  cells: readonly ProgramCell[],
  plotDisplay: Readonly<Record<string, unknown>> | undefined
): ReadonlySet<string> {
  const fallback = plotDisplay?.visible;
  const off = new Set<string>();
  for (const cell of cells) {
    const own = cell.display?.visible;
    const visible = own !== undefined ? own : fallback;
    if (visible === false) off.add(cell.id);
  }
  return off;
}

/** A display less a `visible` that is `true` or `false`: what the plan does not depend on. */
function withoutVisible<D extends Readonly<Record<string, unknown>>>(
  display: D | undefined
): D | undefined {
  if (typeof display?.visible !== 'boolean') return display;
  const { visible: _visible, ...rest } = display;
  return rest as unknown as D;
}

/** A cell less a `visible` that is `true` or `false`, for the plan key. */
function withoutSwitch(cell: ProgramCell): ProgramCell {
  if (typeof cell.display?.visible !== 'boolean') return cell;
  const { display: _display, ...rest } = cell;
  const display = withoutVisible(cell.display);
  // `{ visible: false }` alone keys as no display at all.
  return (Object.keys(display ?? {}).length > 0 ? { ...rest, display } : rest) as ProgramCell;
}

/** The renderer kinds that draw curves, whose readout has a dot (D59 P4). */
const CURVE_KINDS: ReadonlySet<string> = new Set([
  'explicit2D',
  'implicit2D',
  'parametric2D',
  'polyline',
]);
