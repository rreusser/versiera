/**
 * A definition as the compiler takes it (`ProgramInput`, ticket 2830):
 * the cells with their sliders and display expressions, the names the
 * view gives the variables, and the theme. Pure, with no plot and no GPU.
 *
 * `programInputFor` is what `Plot` calls, on the parts it holds.
 * `planDefinition` starts from a definition as written, for a test or a
 * tool that plans one without a plot.
 */

import {
  type CompileContext,
  DEFAULT_VIEW_AXES,
  DEFAULT_VIEW_COMPLEX,
  EDITABLE_CONDITION,
  HOST_NAMES,
  readDefinition,
  type CellInput,
  type ProgramInput,
} from '@versiera/core/analysis';
import { identifyCells, type Identified } from './cell-ids.js';
import {
  boundaryLinesFor,
  choicesFor,
  colorDefaultsFor,
  colorsFor,
  displayExpressions,
  inheritDisplay,
  listsFor,
  PER_PIXEL_PROPERTIES,
  perSampleFor,
  resolvePlotDisplay,
  type DisplayProblem,
} from './display.js';
import { foldGridSteps } from './grid-step.js';
import {
  isShaderCell,
  isTextCell,
  parsePlotSpec,
  type Cell,
  type Display,
  type ShaderCell,
  type View as ViewSpec,
} from './spec.js';
import { foldStyleColors } from './style-colors.js';
import { programTheme, resolveStyle, type ColorScheme, type PlotStyle } from './theme.js';
import { analyzeSliders, isLiveCell, type SliderState } from './values.js';
import {
  plotColorEvaluator,
  plotDisplayEvaluator,
  viewExpressionEvaluator,
} from './view-definition.js';

/**
 * A cell the compiler sees: a statement or a shader cell (D31), with its
 * id written or assigned (ticket 0419). Notes never reach it.
 */
export type ProgramCell = Identified<Cell> | Identified<ShaderCell>;

/** What the compiler's input is made from. */
export interface ProgramParts {
  /** With the plot-level expressions each inherits written on it (`inheritDisplay`, D58 P11). */
  cells: readonly ProgramCell[];
  /** The plot's own `display`, folded (`resolvePlotDisplay`). */
  display: Display | undefined;
  /** Only its names for the variables are read: panning never recompiles (D25, D30 §3). */
  view: Pick<ViewSpec, 'axes' | 'complex'> | undefined;
  sliders: Iterable<SliderState>;
  /** Cells whose `slider` has no number to move (`SliderAnalysis`). */
  misplaced: ReadonlySet<string>;
  /** The style in effect, its colors folded for `colorScheme`. */
  style: PlotStyle;
  colorScheme: ColorScheme;
  /** Whether shader cells may run. */
  shaders: boolean;
}

/**
 * The whole program (ticket 0057): every cell goes in as text,
 * definitions included, so each cell sees the definitions in every
 * other cell, in any order.
 */
export function programInputFor(parts: ProgramParts): ProgramInput {
  const { cells, display, view, sliders, misplaced, style, colorScheme, shaders } = parts;
  const sliderOf = new Map([...sliders].map(s => [s.cellId, s]));
  // One with no number goes in too, with any range: the compiler says what is wrong.
  const rangeOf = (id: string) =>
    sliderOf.get(id) ?? (misplaced.has(id) ? { min: 0, max: 1 } : undefined);
  return {
    cells: cells.map(cell => cellInput(cell, rangeOf(cell.id), display)),
    ...viewNames(view),
    // `@time`, `@width`, `@height`, `@pixelRatio` (ticket 0058, D63).
    host: HOST_NAMES,
    // Ticket 2076, D62 T2: `@colorScheme` is a constant of the plan;
    // the plot plans again on a switch when the plan reads it.
    colorScheme,
    // `themeColor(n)` reads the theme's `line-colors` (D63), and the
    // `@` names its five values (D64 M2), folded for the scheme; the
    // plot plans again when they change.
    ...programTheme(style),
    options: { shaders },
  };
}

/** The names the view gives the variables: all a plan reads of it. */
export function viewNames(view: ProgramParts['view']): Pick<ProgramInput, 'axes' | 'complex'> {
  return {
    axes: view?.axes ?? DEFAULT_VIEW_AXES,
    complex: view?.complex === undefined ? DEFAULT_VIEW_COMPLEX : view.complex,
  };
}

function cellInput(
  cell: ProgramCell,
  slider: Pick<SliderState, 'min' | 'max' | 'step'> | undefined,
  plotDisplay: Display | undefined
): CellInput {
  const input: CellInput = isShaderCell(cell)
    ? { id: cell.id, source: cell.shader, kind: 'shader' }
    : { id: cell.id, source: cell.value };
  // ADR D30 §5 (ticket 0212): the cell computes in ℝ.
  if (!isShaderCell(cell) && cell.numbers === 'real') input.numbers = 'real';
  // A valid slider goes in with its range; its value is a uniform slot.
  if (!isShaderCell(cell) && cell.checkbox) {
    input.checkbox = true;
  } else if (slider) {
    input.slider = {
      min: slider.min,
      max: slider.max,
      ...(slider.step !== undefined ? { step: slider.step } : {}),
    };
  }
  // D60 E1 (ticket 2376): an editable literal is live; math checks
  // that it is a literal and plans its numbers as sliders with no range.
  const live = !isShaderCell(cell) && isLiveCell(cell);
  if (live && cell.slider === undefined && !cell.checkbox) input.editable = true;
  const type = cell.display?.type;
  if (typeof type === 'string') input.displayType = type;
  // D33 §2 (ticket 0388): the cell's own screen variables. The schema
  // checked it is a list; the pipeline checks its names.
  const axes = cell.display?.axes;
  if (Array.isArray(axes)) input.axes = axes;
  // Ticket 0063: expression-valued display properties go to the
  // compiler with the cell; their values come back from the evaluator.
  const expressions = displayExpressions(cell.display);
  if (Object.keys(expressions).length > 0) {
    input.display = expressions;
    // Tickets 0065, 0400: the ones that may vary over a drawing.
    const perSample = perSampleFor(expressions);
    if (perSample) {
      input.perSample = perSample;
      input.perPixel = PER_PIXEL_PROPERTIES;
    }
    // Ticket 1317 (D40 C1): the ones that take a color.
    const colors = colorsFor(expressions);
    if (colors) input.colors = colors;
    // D58 P9 (ticket 2272): the ones that take a list of numbers.
    const lists = listsFor(expressions);
    if (lists) input.lists = lists;
    // Ticket 2693: the ones that give one of a few strings.
    const oneOf = choicesFor(expressions);
    if (oneOf) input.choices = oneOf;
  }
  // D60 E2 (ticket 2376): an `editable` condition is planned as a
  // uniform condition, as `visible` is, and read with the display.
  if (live && typeof cell.editable === 'string') {
    input.display = { ...input.display, [EDITABLE_CONDITION]: cell.editable };
  }
  if (!isShaderCell(cell)) Object.assign(input, inheritedInput(cell, plotDisplay));
  return input;
}

/**
 * What a cell's input takes from the plot's own display: the default
 * colors math plans for the drawing the cell turns out to be, unless its
 * color comes from elsewhere (D40 C12, ticket 2062), and whether a
 * region's boundary is dashed (ticket 2787).
 */
function inheritedInput(
  cell: Cell,
  plotDisplay: Display | undefined
): Pick<CellInput, 'colorDefaults' | 'boundaryLines'> {
  const colorDefaults = colorDefaultsFor(cell.display, plotDisplay);
  return {
    ...(colorDefaults ? { colorDefaults } : {}),
    ...(boundaryLinesFor(cell.display, plotDisplay) ? { boundaryLines: true } : {}),
  };
}

/** Whether `cells`, planned as `input`, plan otherwise under another plot-level display. */
export function displayReplans(
  input: ProgramInput | null,
  cells: readonly ProgramCell[],
  plotDisplay: Display | undefined
): boolean {
  const planned = new Map(input?.cells.map(c => [c.id, c]));
  return cells.some(cell => {
    const was = planned.get(cell.id);
    if (was === undefined || isShaderCell(cell)) return false;
    const now = inheritedInput(cell, plotDisplay);
    return (
      JSON.stringify(now.colorDefaults) !== JSON.stringify(was.colorDefaults) ||
      now.boundaryLines !== was.boundaryLines
    );
  });
}

/** A definition ready to compile, as a new plot in the light scheme would hold it. */
export interface PlannedDefinition {
  input: ProgramInput;
  cells: readonly ProgramCell[];
  /** By cell id, the properties the cell took from the plot-level display. */
  inheritedKeys: ReadonlyMap<string, ReadonlySet<string>>;
  /** What is wrong with the plot-level display. */
  displayProblems: readonly DisplayProblem[];
}

/** `definition` with no plot; one that breaks the schema throws, as `parsePlotSpec` does. */
export function planDefinition(definition: unknown, context: CompileContext): PlannedDefinition {
  const spec = parsePlotSpec(definition);
  const display = resolvePlotDisplay(
    spec.display,
    plotDisplayEvaluator(context),
    plotColorEvaluator(context)
  );
  const written = identifyCells(spec.cells ?? []).filter(
    (cell): cell is ProgramCell => !isTextCell(cell)
  );
  const { cells, keys } = inheritDisplay(written, display.inherited, isShaderCell);
  const statements = written.filter((c): c is Identified<Cell> => !isShaderCell(c));
  const { sliders, misplaced } = analyzeSliders(
    statements,
    statements.map(c => readDefinition(c.value)),
    { sliders: new Map(), editables: new Map() },
    i => ['cells', i]
  );
  const colorScheme = 'light';
  const steps = foldGridSteps(spec.style ?? {}, viewExpressionEvaluator(context));
  const { style } = foldStyleColors(steps.style, colorScheme, context);
  return {
    input: programInputFor({
      cells,
      display: display.display,
      view: spec.view,
      sliders: sliders.values(),
      misplaced,
      style: resolveStyle(colorScheme, style),
      colorScheme,
      shaders: true,
    }),
    cells,
    inheritedKeys: keys,
    displayProblems: display.problems,
  };
}
