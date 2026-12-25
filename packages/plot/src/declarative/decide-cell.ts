/**
 * What a planned cell draws and with what, and every problem that decides:
 * the part of `Plot.set` between the compiled program and the layers. It
 * makes no layer, so the plot acts on what it returns.
 */

import type {
  CellDrawing,
  Diagnostic as PipelineDiagnostic,
  Drawable,
  StageId,
} from '@versiera/core/analysis';
import { EDITABLE_CONDITION, EMPTY_CELL_REASON, type LimitId } from '@versiera/core/analysis';
import type { CompiledPlan } from '@versiera/core/evaluator';
import { chooseDrawingFor, rendererFor, type Drawing, type Renderer } from '../plot-types/main.js';
import { boundedStage, compositeKind, compositeStage } from './composite-layer.js';
import { describeCell, drawnPhrase, withAnchor, withGrid, withTables } from './describe-cell.js';
import { limitFields, type CellDescription, type Diagnostic } from './diagnostics.js';
import {
  choicesOf,
  displayExpressions,
  DISPLAY_PROPERTIES,
  isColorProperty,
  partProblems,
  type resolveDisplay,
} from './display.js';
import type { CellStage } from './layer.js';
import type { ProgramCell } from './program-input.js';
import { isShaderCell, type Display } from './spec.js';
import type { SliderState } from './values.js';

/**
 * Internal per-cell resolution record. Not public: `describe(cellId)`
 * and `diagnostics()` are the public views of it (ADR D28).
 */
export interface CellResolution {
  cell: ProgramCell;
  /** What the cell draws, or null when it draws nothing. */
  drawing: Drawing | null;
  /**
   * Why the cell isn't rendered: `non-visual` when the planner says it
   * draws nothing (a definition, a constant), `unmatched` when that
   * came with a problem, `rejected` for a parse or compile
   * error, `no-renderer` for a drawing with no renderer, `loading`
   * while its renderer's module loads (ticket 0484): the plot plans
   * again when it arrives.
   */
  reason?: 'non-visual' | 'unmatched' | 'rejected' | 'no-renderer' | 'loading';
  /** Detail when `reason === 'rejected'`. */
  error?: string;
  /**
   * What the pipeline's drawable phase says the cell draws, and why
   * (tickets 0035, 0053). Absent for cells that did not parse.
   */
  drawable?: Drawable;
  /**
   * The cell's stage in the compiled program, its generated code and
   * the evaluator that runs it (ticket 0057). Absent for cells that draw
   * nothing or whose stage failed to compile.
   */
  stage?: CellStage;
}

/** What a cell draws (null for nothing, with why), and any `display.type` problem. */
interface DrawingChoice {
  drawing: Drawing | null;
  why: string;
  displayTypeError?: string;
}

/**
 * Map the pipeline's drawable for a cell to a drawing. No AST analysis
 * happens here (ticket 0035): the pipeline decided what the cell means
 * and checked a string `display.type` against it (`displayType` is the
 * one in effect, D27 §5); a `display.type` that is not a string is
 * checked here.
 */
function chooseDrawing(
  cell: ProgramCell,
  drawable: Drawable,
  displayType: string | undefined,
  choices: readonly string[]
): DrawingChoice {
  const why = drawable.reason;
  if (drawable.kind === 'none') return { drawing: null, why };
  const raw = cell.display?.type;
  const { drawing, error } = chooseDrawingFor(
    drawable.kind,
    typeof raw === 'string' || raw === undefined ? displayType : raw,
    choices
  );
  return error === undefined ? { drawing, why } : { drawing, why, displayTypeError: error };
}

/** What draws one kind of a cell's drawings (ticket 1374), its points' and curves' included (ticket 2785). */
const PART_STAGES: ReadonlySet<string> = new Set([
  'cpu-drawings',
  'cpu-points',
  'cpu-sample-sweep',
]);

/**
 * What each part of a cell draws: one drawing per kind for a list of
 * drawings of several kinds (ticket 1374), its points and curves included
 * (ticket 2785); undefined for a cell drawn whole.
 */
export function partDrawingsOf(drawable: Drawable | undefined): Drawing[] | undefined {
  return drawable && 'kinds' in drawable
    ? drawable.kinds?.map(k => chooseDrawingFor(k, undefined).drawing)
    : undefined;
}

/** The fields a compiler's diagnostic carries over as they are (D28). */
function references(
  d: Pick<Diagnostic, 'code' | 'limit' | 'docs' | 'fixes'>
): Pick<Diagnostic, 'code' | 'limit' | 'docs' | 'fixes'> {
  return {
    ...(d.code ? { code: d.code } : {}),
    ...(d.limit ? { limit: d.limit } : {}),
    ...(d.docs ? { docs: d.docs } : {}),
    ...(d.fixes ? { fixes: d.fixes } : {}),
  };
}

/** Whether a pipeline or reconciler diagnostic is about a display property. */
function atDisplayPath(d: { path?: readonly (string | number)[] }): boolean {
  return d.path?.[2] === 'display';
}

/** Whether drawing `kind` declares the display property `key` (ticket 2065). */
export function declaresProperty(kind: string, key: string): boolean {
  const drawing = DISPLAY_PROPERTIES.find(d => d.kind === kind);
  return drawing?.properties.some(p => p.name === key) ?? false;
}

/**
 * What a choice's expression that is no string should be (ticket 2693).
 * Math compares it with the property's strings, and the error is on that
 * comparison, which nobody wrote.
 */
function choiceMessage(cell: ProgramCell, d: PipelineDiagnostic): string | undefined {
  const key = String(d.path?.[3]);
  const choices = choicesOf(key);
  const text = displayExpressions(cell.display)[key];
  if (!choices || text === undefined || d.code !== 'string-arithmetic' || !d.range) return;
  if (text.slice(d.range[0], d.range[1]) !== text.trim()) return;
  const [a, b] = choices;
  return (
    `\`${key}\` is one of ${choices.map(c => JSON.stringify(c)).join(', ')}, and \`${text.trim()}\` ` +
    `gives no string; choose one with a condition, such as \`if(b, '${b}', '${a}')\``
  );
}

/**
 * Whether `key` on this cell is an expression a drawing of its declares
 * (ticket 0063): its value is checked as the evaluator updates it.
 */
export function isExpressionValue(
  cell: ProgramCell,
  kinds: readonly string[],
  key: string
): boolean {
  if (displayExpressions(cell.display)[key] === undefined) return false;
  return kinds.some(kind => declaresProperty(kind, key));
}

/** A cell's display as its drawing takes it: `resolveDisplay`, and the handle's for a point. */
export type ResolvedDisplay = ReturnType<typeof resolveDisplay> & { handleDisplay?: Display };

/** What deciding a cell reads of the program and the plot. */
export interface CellFacts {
  compiled: CompiledPlan;
  /** The pipeline's diagnostics for a cell. */
  diagnostics(cellId: string): readonly PipelineDiagnostic[];
  /** The display properties a cell inherits from the plot as expressions (D58 P11). */
  inherited(cellId: string): ReadonlySet<string> | undefined;
  /** The slider a cell declares. */
  slider(cellId: string): Pick<SliderState, 'checkbox'> | undefined;
  /** Why a drag cannot move a name (`dragNameProblem`), or null for a slider or an editable value. */
  dragProblem(name: string): string | null;
  /** Why no point of a cell can be dragged, with the plot's `point-drags` (`PointDrags.unmovable`). */
  unmovable(
    cellId: string,
    drags: readonly string[] | undefined
  ): { message: string; limit?: LimitId } | undefined;
  /** Whether the plot has a TeX typesetter. */
  tex: boolean;
  /** The cell's display on a drawing of `kind`. */
  display(cell: ProgramCell, kind: string): ResolvedDisplay;
  /** A stage of the program as a layer takes it. */
  stage(id: StageId, drawable: Drawable): CellStage;
}

/** What the plot records of a cell. */
export interface CellOutcome {
  diagnostics: readonly Diagnostic[];
  description: CellDescription;
  resolution: CellResolution;
}

/** What a cell's layer is made or updated with. */
export interface CellDraw {
  drawing: Drawing;
  stage: CellStage;
  display: Display;
  handleDisplay: Display | undefined;
  displayOf(kind: string): { display: Display; handleDisplay?: Display };
  /** The `kind` of the layer that draws it: one of another kind is replaced. */
  layerKind: string;
  create: NonNullable<Renderer['create']>;
  /** Each part's own, for a cell of several kinds (ticket 1374). */
  parts?: readonly {
    drawing: Drawing;
    display: Display;
    handleDisplay?: Display;
    create: NonNullable<Renderer['create']>;
  }[];
  /** What is recorded instead when the layer cannot be made or updated. */
  failed(error: string): CellOutcome;
}

export interface CellDecision extends CellOutcome {
  /** Plot-level expressions the cell inherits and cannot compute, with why (ticket 2277). */
  missed: readonly { key: string; why: string }[];
  /** Its renderer's module, to load before the cell can be drawn (ticket 0484). */
  awaiting?: Renderer;
  /** What to draw; absent when there is nothing, or not yet. */
  draw?: CellDraw;
}

/** What a report says besides whose it is; `sub` is where, under the cell's path. */
type Report = (d: Omit<Diagnostic, 'cellId' | 'path'>, ...sub: (string | number)[]) => void;

/** Decide `cell`, written at `path` of the definition. */
export function decideCell(
  cell: ProgramCell,
  path: readonly (string | number)[],
  facts: CellFacts
): CellDecision {
  const { plan } = facts.compiled;
  const planned = plan.cells[cell.id];
  const drawable: Drawable = planned?.drawing.drawable ?? {
    kind: 'none',
    reason: 'the cell could not be planned',
  };
  const diagnostics: Diagnostic[] = [];
  const missed: { key: string; why: string }[] = [];
  const report: Report = (d, ...sub) => {
    diagnostics.push({ ...d, cellId: cell.id, path: [...path, ...sub] });
  };
  const nothing = (
    description: CellDescription,
    resolution: Omit<CellResolution, 'cell'>
  ): CellDecision => ({
    diagnostics,
    missed,
    description,
    resolution: { cell, ...resolution },
  });

  const own = facts.diagnostics(cell.id);
  const inherited = facts.inherited(cell.id);
  const { parseError, colors, inheritedFailures } = reportPipeline(
    cell,
    own,
    drawable,
    inherited,
    report
  );
  if (parseError) {
    return nothing(describeCell(null, 'the cell does not parse'), {
      drawing: null,
      reason: 'rejected',
      error: parseError.message,
    });
  }

  const choice = chooseDrawing(
    cell,
    drawable,
    planned?.drawing.displayType ?? undefined,
    planned?.drawing.choices ?? []
  );
  const { drawing, why } = choice;
  const parts = partDrawingsOf(drawable);
  const kinds = (parts ?? (drawing ? [drawing] : [])).map(d => d.kind);
  // Any part of a cell of several kinds may declare it (ticket 2818).
  const declared = (key: string) => kinds.some(kind => declaresProperty(kind, key));

  // Ticket 1317: the compiler's diagnostics of a color expression.
  // Every color property a drawing declares takes one (ticket 2064).
  // Ticket 2065: a drawing that does not declare the key drops the
  // compiler's, since nothing draws it, and the display check below
  // says it does not apply.
  for (const d of colors) {
    if (drawing !== null && !declared(String(d.path![3]))) continue;
    report(carried(d), ...d.path!.slice(2));
  }
  if (drawing !== null) {
    for (const d of inheritedFailures) {
      const key = String(d.path![3]);
      if (declared(key)) missed.push({ key, why: d.message });
    }
  }
  if (choice.displayTypeError !== undefined) {
    // A `display.type` that is not a string is a `resolve` error, and
    // the cell draws its default. A string the value shape does not
    // allow is the pipeline's warning (D33 §1, ticket 0417).
    const message = choice.displayTypeError;
    report({ severity: 'error', phase: 'resolve', message }, 'display', 'type');
  }
  if (drawing === null) {
    const { description, ...resolution } = reportUndrawn(
      cell,
      why,
      facts.slider(cell.id),
      planned?.drawing,
      diagnostics,
      report
    );
    return nothing(description, { drawing: null, drawable, ...resolution });
  }

  const describe = (reason: string) => describeCell(drawing, reason, planned?.drawing);
  const undrawable = (error: string): CellDecision => {
    report({ severity: 'error', phase: 'plan', message: error });
    return nothing(describe(`${why}; it is not drawn: ${error}`), {
      drawing,
      reason: 'no-renderer',
      drawable,
    });
  };
  if (kinds.includes('tex') && !facts.tex) {
    // D35 X2 (ticket 0472): TeX is opt-in, as the extended math library is (ticket 0080).
    return undrawable(
      'a TeX formula needs a typesetter: create the plot with ' +
        '`Plot.create(el, { tex: createTexTypesetter() })` from `versiera/tex`'
    );
  }
  const found = kinds.map(k => rendererFor(k));
  const renderers = found.filter(r => r !== undefined);
  if (renderers.length < found.length || renderers.length === 0) {
    return undrawable(
      `this is a bug in Versiera, not in the plot: ${drawnPhrase(drawing.displayType)} has no renderer`
    );
  }

  const stageId = drawingStage(facts.compiled, planned?.stages ?? []);
  // The pipeline could not stage the cell or generate its code (e.g. a
  // field calling a function with no WGSL implementation, ticket 0036): it
  // reported why as an error, and any layer the cell had goes.
  const failure = diagnostics.find(
    d =>
      d.severity === 'error' && (d.phase === 'codegen' || d.phase === 'plan') && !atDisplayPath(d)
  );
  if (stageId === undefined || !hasCode(facts.compiled, stageId) || failure) {
    const error = failure?.message ?? 'the cell could not be compiled';
    if (!failure) report({ severity: 'error', phase: 'codegen', message: error });
    return nothing(describe(`${why}; it failed to compile`), {
      drawing,
      reason: 'rejected',
      error,
      drawable,
    });
  }
  const stagesOf = (wanted: (kind: string) => boolean) =>
    planned!.stages
      .filter(id => wanted(plan.stages.find(s => s.id === id)!.kind))
      .map(id => facts.stage(id, drawable));
  const stage = parts
    ? compositeStage(stagesOf(kind => PART_STAGES.has(kind)))
    : boundedStage(
        facts.stage(stageId, drawable),
        // A dashed region's boundary (ticket 2787), beside its shader.
        drawing.kind === 'conditionRegion' ? stagesOf(kind => kind === 'cpu-contour') : []
      );

  // Ticket 0038: the cell's display properties must be ones its
  // drawing declares. A bad one is reported and the default used.
  // Each part resolves its own display (ticket 1374); the first last,
  // so `describe(id).defaults` reads its kind's.
  const displays = parts
    ? kinds
        .toReversed()
        .map(k => facts.display(cell, k))
        .reverse()
    : [facts.display(cell, drawing.kind)];
  const problems = parts ? partProblems(kinds, displays) : displays[0].problems;
  reportDisplay(cell, kinds, problems, own, inherited, report);
  reportDragNames(cell, displays, facts, report);

  // Of several, the first not loaded yet, else the first.
  const renderer = renderers.find(r => !r.create) ?? renderers[0];
  if (!renderer.create) {
    // Ticket 0484: the renderer's module is not loaded. Everything
    // above (compile, display) is checked already; the layer is
    // built when the module arrives and the plot plans again. A
    // module that failed to load is an error for the page's life (a
    // browser keeps a failed module import failed).
    if (renderer.error !== undefined) {
      const error = `the renderer of ${drawnPhrase(drawing.displayType)} failed to load: ${renderer.error}`;
      report({ severity: 'error', phase: 'plan', message: error });
      return nothing(describe(`${why}; ${error}`), {
        drawing,
        reason: 'rejected',
        error,
        drawable,
        stage,
      });
    }
    report(drawsNote(drawing, why));
    return {
      ...nothing(describe(withTables(why, plan, stageId)), {
        drawing,
        reason: 'loading',
        drawable,
        stage,
      }),
      awaiting: renderer,
    };
  }

  const { display, handleDisplay } = displays[0];
  const before = [...diagnostics];
  // D28 rule 5: inference reasons are `info` entries.
  report(drawsNote(drawing, why));
  const reason = withGrid(
    withTables(withAnchor(why, planned?.anchored), plan, stageId),
    drawing.kind,
    display
  );
  return {
    diagnostics,
    missed,
    description: describe(reason),
    resolution: { cell, drawing, drawable, stage },
    draw: {
      drawing,
      stage,
      display,
      handleDisplay,
      displayOf: k => {
        const r = facts.display(cell, k);
        return {
          display: r.display,
          ...(r.handleDisplay ? { handleDisplay: r.handleDisplay } : {}),
        };
      },
      layerKind: parts ? compositeKind(kinds) : drawing.kind,
      create: renderer.create,
      ...(parts
        ? {
            parts: parts.map((d, k) => ({
              drawing: d,
              display: displays[k].display,
              ...(displays[k].handleDisplay ? { handleDisplay: displays[k].handleDisplay } : {}),
              create: renderers[k].create!,
            })),
          }
        : {}),
      failed: error => ({
        diagnostics: [
          ...before,
          { severity: 'error', phase: 'codegen', message: error, cellId: cell.id, path: [...path] },
        ],
        description: describe(`${why}; it failed to compile`),
        resolution: { cell, drawing, reason: 'rejected', error, drawable, stage },
      }),
    },
  };
}

/** The `info` entry of a cell that draws. */
function drawsNote(drawing: Drawing, why: string): Omit<Diagnostic, 'cellId' | 'path'> {
  return {
    severity: 'info',
    phase: 'plan',
    message: `draws ${drawnPhrase(drawing.displayType)}: ${why}`,
  };
}

/** A compiler's diagnostic as the plot reports it, less where it is. */
function carried(d: PipelineDiagnostic): Omit<Diagnostic, 'cellId' | 'path'> {
  return {
    severity: d.severity,
    phase: d.phase,
    message: d.message,
    ...(d.range ? { range: d.range } : {}),
    ...references(d),
  };
}

/**
 * Report the pipeline's diagnostics of a cell, but those that wait for its
 * drawing: a color expression's (ticket 1317), and the failures of what it
 * inherits. The drawable's reason is an `info` worded once it is known.
 */
function reportPipeline(
  cell: ProgramCell,
  own: readonly PipelineDiagnostic[],
  drawable: Drawable,
  inherited: ReadonlySet<string> | undefined,
  report: Report
): {
  parseError: PipelineDiagnostic | undefined;
  colors: PipelineDiagnostic[];
  inheritedFailures: PipelineDiagnostic[];
} {
  let parseError: PipelineDiagnostic | undefined;
  const written = displayExpressions(cell.display);
  const colors: PipelineDiagnostic[] = [];
  const inheritedFailures: PipelineDiagnostic[] = [];
  for (const d of own) {
    if (d.severity === 'info' && d.message === drawable.reason) continue;
    // A problem in a display expression (ticket 0063) is at its
    // property; the cell still draws, with that property's default.
    const atDisplay = atDisplayPath(d);
    const key = atDisplay ? String(d.path![3]) : '';
    if (atDisplay && inherited?.has(key)) {
      if (d.severity === 'error') inheritedFailures.push(d);
      continue;
    }
    if (atDisplay && isColorProperty(key) && written[key] !== undefined) {
      colors.push(d);
      continue;
    }
    // A default color's problem (ticket 2062) is at the cell, and the
    // cell still draws.
    const atDefault = d.path?.length === 2;
    if (d.phase === 'parse' && d.severity === 'error' && !atDisplay && !atDefault) {
      parseError ??= d;
    }
    const message = (atDisplay && choiceMessage(cell, d)) || d.message;
    report({ ...carried(d), message }, ...pathInCell(cell, d));
  }
  return { parseError, colors, inheritedFailures };
}

/**
 * Where in its cell a compiler's diagnostic is. The pipeline addresses a
 * cell by id; the viewer by its index.
 */
function pathInCell(cell: ProgramCell, d: PipelineDiagnostic): (string | number)[] {
  // D60 E2 (ticket 2376): the `editable` condition is the cell's key.
  // A list index (`display.axes[0]`, ticket 0388) stays a number.
  if (atDisplayPath(d)) return d.path![3] === EDITABLE_CONDITION ? ['editable'] : d.path!.slice(2);
  if (d.phase === 'parse') return ['value'];
  // A range in a shader cell is in its `shader` text (D31 §6).
  if (isShaderCell(cell) && d.range) return ['shader'];
  return d.path?.slice(2).map(String) ?? [];
}

/**
 * Report a cell the pipeline says draws nothing, because of `why`: a
 * definition, a constant, or a cell with a problem already in `diagnostics`.
 */
function reportUndrawn(
  cell: ProgramCell,
  why: string,
  slider: Pick<SliderState, 'checkbox'> | undefined,
  planned: CellDrawing | undefined,
  diagnostics: readonly Diagnostic[],
  report: Report
): Pick<CellResolution, 'reason' | 'error'> & { description: CellDescription } {
  const problem = diagnostics.some(d => d.severity !== 'info');
  // An empty cell (ticket 1396) reports nothing; `describe` says "empty cell".
  if (!problem && why !== EMPTY_CELL_REASON) {
    report({ severity: 'info', phase: 'plan', message: `not drawn: ${why}` });
  }
  // Ticket 0619: there is nothing to hide.
  if (!problem && cell.display?.visible === false) {
    const message = '`visible` has no effect: this cell draws nothing';
    report({ severity: 'warning', phase: 'plan', message }, 'display', 'visible');
  }
  // A slider cell says so (ticket 0045).
  const control = slider && (slider.checkbox ? 'checkbox' : 'slider');
  const description = describeCell(
    null,
    control ? `defines a ${control}; it draws nothing` : why,
    planned
  );
  // A type error (`besselj0(z)`, `floor(z)`) excludes the cell
  // before drawable inference, where the planner reported it in
  // codegen; either way it is a cell that failed to compile.
  const compileError = diagnostics.find(
    d =>
      d.severity === 'error' && (d.phase === 'type' || d.phase === 'codegen') && !atDisplayPath(d)
  );
  if (compileError) return { description, reason: 'rejected', error: compileError.message };
  return { description, reason: problem ? 'unmatched' : 'non-visual' };
}

/** The kinds of stage that draw a cell, not only compute for one. */
const DRAWING_STAGES: ReadonlySet<string> = new Set([
  'cpu-sample-curve',
  'gpu-field',
  'cpu-contour',
  'gpu-shader',
  'cpu-sample-sweep',
  'cpu-points',
  'cpu-drawings',
]);

/** The one of a cell's stages that draws it. */
function drawingStage({ plan }: CompiledPlan, stages: readonly StageId[]): StageId | undefined {
  return stages.find(id => DRAWING_STAGES.has(plan.stages.find(s => s.id === id)?.kind ?? ''));
}

/**
 * Whether a stage has the code it needs. A points stage has none: it reads
 * its slots (ticket 0077); so does a drawings stage (D34, tickets 0465–0468).
 */
function hasCode({ plan, code }: CompiledPlan, id: StageId): boolean {
  const kind = plan.stages.find(s => s.id === id)?.kind;
  return kind === 'cpu-points' || kind === 'cpu-drawings' || code[id] !== undefined;
}

/** Report the problems of a cell's display on its drawing's `kinds`. */
function reportDisplay(
  cell: ProgramCell,
  kinds: readonly string[],
  problems: ResolvedDisplay['problems'],
  own: readonly PipelineDiagnostic[],
  inherited: ReadonlySet<string> | undefined,
  report: Report
): void {
  const written = displayExpressions(cell.display);
  for (const { key, code, message } of problems) {
    // A value from an expression is checked by `checkDisplayValues`,
    // again whenever a slider moves it. One the cell inherits is a
    // default for every drawing, as a folded plot-level one is.
    if (isExpressionValue(cell, kinds, key) || inherited?.has(key)) continue;
    if (code !== 'display-not-applicable') {
      report({ severity: 'error', phase: 'resolve', message }, 'display', key);
      continue;
    }
    // Ticket 0417: kept for another drawing, ignored by this one.
    // Once per property: the pipeline may already have said why
    // (a per-sample expression on a drawing that cannot vary it).
    // A color expression's (ticket 2065) were dropped.
    const color = isColorProperty(key) && written[key] !== undefined;
    if (!color && own.some(d => atDisplayPath(d) && d.path![3] === key)) continue;
    report({ severity: 'info', phase: 'resolve', message, code }, 'display', key);
  }
}

/**
 * Ticket 2219: `point-drags` names sliders, and (ticket 2377) editable
 * values. Any other name drives nothing: an error (ticket 2861) that
 * says which it is, one no cell defines, a computed value, or a
 * written-out value whose cell is not `editable`.
 */
function reportDragNames(
  cell: ProgramCell,
  displays: readonly ResolvedDisplay[],
  facts: Pick<CellFacts, 'dragProblem' | 'unmovable'>,
  report: Report
): void {
  const listed = displays.map(d => d.display['point-drags']).find(Array.isArray);
  const drags = listed?.filter((n): n is string => typeof n === 'string');
  let named = true;
  for (const name of new Set(drags ?? [])) {
    const why = facts.dragProblem(name);
    if (why === null) continue;
    named = false;
    const message = `\`point-drags\` names a value no drag can move: ${why}`;
    report({ severity: 'error', phase: 'resolve', message }, 'display', 'point-drags');
  }
  // Ticket 2866: a cell that asks for a drag none of its points can have.
  // The default `point-draggable` asks for nothing, and so does `false`.
  const asked = cell.display?.['point-draggable'];
  const wrote = drags !== undefined ? 'point-drags' : 'point-draggable';
  if (!named || (drags === undefined && (asked === undefined || asked === false))) return;
  const none = facts.unmovable(cell.id, drags);
  if (!none) return;
  report(
    { severity: 'error', phase: 'plan', message: none.message, ...limitFields(none.limit) },
    'display',
    wrote
  );
}
