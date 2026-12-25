/** What `Plot.describe` says of a cell (ADR D28), and the phrases that say what it draws. Pure. */

import { displayExpressions, DISPLAY_PROPERTIES } from './display.js';
import type { CellDescription } from './diagnostics.js';
import { isShaderCell } from './spec.js';
import type { ProgramCell } from './program-input.js';
import type { Drawing } from '../plot-types/main.js';
import { parseRecovering } from '@versiera/core';
import type { CellDrawing, Diagnostic as PipelineDiagnostic, Plan } from '@versiera/core/analysis';
import type { CompiledPlan } from '@versiera/core/evaluator';

/**
 * A drawing's public name (D54 §2) as a phrase: "draws a curve". Never a
 * renderer's name.
 */
const DRAWN_PHRASES: Record<string, string> = {
  point: 'a point',
  points: 'points',
  line: 'a line',
  'scalar-field': 'a scalar field',
  'complex-field': 'a complex field',
  shader: 'a shader',
  text: 'text',
  tex: 'a TeX formula',
  circle: 'circles',
  polygon: 'polygons',
  region: 'a region',
};

export function drawnPhrase(drawnAs: string): string {
  return DRAWN_PHRASES[drawnAs] ?? drawnAs;
}

/**
 * `why`, followed by a complex field's coordinates, contours and fill
 * when they are not the defaults (D37 §1, tickets 0506, 0542; D58 P8,
 * ticket 2274): "…; in Cartesian coordinates (…), and no fill: only the
 * contour lines are drawn".
 */
export function withGrid(
  why: string,
  kind: string,
  display: Readonly<Record<string, unknown>>
): string {
  if (kind !== 'complexField') return why;
  const parts: string[] = [];
  const lines = drawnFamilies(display);
  if (display['complex-field-coordinates'] === 'cartesian') {
    parts.push(
      lines !== undefined
        ? `in Cartesian coordinates (bands of constant real and imaginary part), with ${lines}`
        : 'in Cartesian coordinates (bands and contour lines of constant real and imaginary part)'
    );
  } else if (lines !== undefined) {
    parts.push(`with ${lines}`);
  }
  if (display['complex-field-color'] === 'none')
    parts.push('no fill: only the contour lines are drawn');
  if (parts.length === 0) return why;
  return `${why}; ${parts.length === 2 ? `${parts[0]}, and ${parts[1]}` : parts[0].replace(/^no fill/, 'with no fill')}`;
}

/** What each family of contour lines is a line of (tickets 2101, 2274). */
const FAMILY_TEXT: Readonly<Record<string, string>> = {
  re: 'constant real part',
  im: 'constant imaginary part',
  phase: 'constant argument',
  mag: 'constant modulus',
};

/**
 * The families of contour lines drawn (D58 P8, ticket 2274), as text,
 * when either of the coordinates' two is off (its `-contour-opacity` the
 * number 0): "contour lines of constant argument only", or "no contour
 * lines". Undefined when both are drawn.
 */
function drawnFamilies(display: Readonly<Record<string, unknown>>): string | undefined {
  const pair =
    display['complex-field-coordinates'] === 'cartesian' ? ['re', 'im'] : ['mag', 'phase'];
  const on = pair.filter(f => display[`complex-field-${f}-contour-opacity`] !== 0);
  if (on.length === 2) return undefined;
  if (on.length === 0) return 'no contour lines';
  return `contour lines of ${FAMILY_TEXT[on[0]]} only`;
}

/**
 * D50 F6 (ticket 1302): `describe` says a drawing that reads the window
 * through `view(u, v)` is placed relative to the view.
 */
export function withAnchor(why: string, anchored: true | undefined): string {
  return anchored
    ? `${why}; it is placed relative to the view, so it keeps its place on the screen as the view moves, and the view's fit leaves it out`
    : why;
}

/**
 * `why`, followed by the subexpressions a field samples from lookup tables
 * and their axes (ticket 0367): "…; si(k * x) is sampled from a lookup
 * table over x, and si(k * y) from one over y".
 */
export function withTables(why: string, plan: CompiledPlan['plan'], stageId: string): string {
  const stage = plan.stages.find(s => s.id === stageId);
  if (stage?.kind !== 'gpu-field' || stage.textures.length === 0) return why;
  const parts = stage.textures.map((t, k) => {
    const bake = plan.stages.find(s => s.id === t.from);
    const text = bake?.kind === 'cpu-bake-1d' ? plan.nodes[bake.expr]?.text : undefined;
    // A cell-scoped axis (`axis:<cellId>/p`, D33 §2) reads as its name.
    const axis = t.axis.replace(/^axis:(?:.*\/)?/, '');
    const what = text ?? 'a subexpression';
    return k === 0
      ? `${what} is sampled from a lookup table over ${axis}`
      : `${what} from one over ${axis}`;
  });
  const list =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
  return `${why}; ${list}`;
}

/**
 * What `describe` says of a cell that draws `drawing`, or nothing, and why;
 * `planned` is what the pipeline made of its value.
 */
export function describeCell(
  drawing: Drawing | null,
  reason: string,
  planned?: Pick<
    CellDrawing,
    'choices' | 'type' | 'typeText' | 'collection' | 'mixed' | 'variables'
  >
): CellDescription {
  const what: Partial<CellDescription> = planned?.type
    ? {
        ...(planned.typeText ? { type: planned.typeText } : {}),
        meaning: planned.mixed ? 'drawing' : planned.type,
        ...(planned.collection ? { collection: planned.collection } : {}),
        ...(planned.variables ? { variables: planned.variables } : {}),
      }
    : {};
  if (drawing === null) return { ...what, drawnAs: null, reason };
  const choices = planned?.choices ?? [];
  const alternatives = choices.filter(c => c !== drawing.displayType);
  const declared = DISPLAY_PROPERTIES.find(d => d.kind === drawing.kind)?.properties;
  return {
    ...what,
    drawnAs: drawing.displayType,
    reason,
    ...(alternatives.length > 0 ? { alternatives } : {}),
    // The type's choices, default first (D54 §2, ticket 0416).
    displayTypes: choices.length > 0 ? [...choices] : [drawing.displayType],
    ...(declared ? { properties: declared } : {}),
  };
}

/** The text a cell's value was read as when it was incomplete (ticket 0545). */
function completedText(source: string): string | undefined {
  try {
    const { recovery } = parseRecovering(source);
    return recovery && !recovery.emptySide ? recovery.completed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A cell's description with what the plan as a whole adds to it: its own
 * axes, what varies per sample, its holes, its numbers, and what it was read
 * as when it was incomplete. `diagnostics` are the pipeline's for the cell.
 */
export function completeDescription(
  own: CellDescription,
  cell: ProgramCell,
  plan: Plan,
  diagnostics: readonly PipelineDiagnostic[]
): CellDescription {
  const out = { ...own };
  // D33 §4: a cell whose `display.axes` the pipeline accepted lists its
  // own screen variables; the axes' labels stay `view.axes` (M6).
  const screen = plan.cells[cell.id]?.drawing.screen;
  const axes = cell.display?.axes;
  if (screen && Array.isArray(axes) && !screen.every((s, k) => s === plan.axes[k])) {
    out.axes = [...axes];
  }
  const display = plan.display[cell.id];
  if (own.drawnAs !== null && display) {
    // Ticket 0499: the display properties the plan computes per sample,
    // so an editor need not guess from the text which ones vary. A color
    // (D40) is planned as `kind: 'color'`, and varies per sample when its
    // fastest leaf does; one planned from the drawing's default (a complex
    // field's domain coloring) has no expression written, so is not listed.
    const perSample = Object.keys(display).filter(k => {
      const entry = display[k];
      return (
        entry.kind === 'sample' ||
        (entry.kind === 'color' && entry.rate === 'sample' && !entry.default)
      );
    });
    if (perSample.length > 0) out.perSample = perSample;
    // D36 §1 (ticket 0487): a cell with a hole says where, after what
    // its value draws; the value itself is unchanged.
    const { omit } = display;
    const text = displayExpressions(cell.display).omit;
    if (omit && text !== undefined && !(omit.kind === 'constant' && omit.value === 0)) {
      out.reason = `${own.reason}, leaving out where \`${text}\` (display.omit)`;
    }
  }
  if (isShaderCell(cell)) return out;
  // ADR D30 §5, the D28 amendment (ticket 0212): a cell computed in ℝ says so.
  if (cell.numbers === 'real') out.numbers = 'real';
  // Ticket 0545: a cell read with an insertion at its end says what it was read as.
  const incomplete = diagnostics.some(
    d => d.code === 'incomplete-input' && d.path?.[2] !== 'display'
  );
  const completed = incomplete ? completedText(cell.value) : undefined;
  if (completed !== undefined) out.completed = completed;
  return out;
}
