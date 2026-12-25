/**
 * Display expressions (D26, ticket 0063).
 *
 * A cell's expression-valued display property (`lineWidth: '2 * m'`)
 * goes through the pipeline as an anonymous expression cell of its own,
 * so it is parsed, resolved, typed and rated exactly like a cell and
 * joins the dependency graph. Its id is derived from the owning cell's
 * id and the property name and cannot be written in a definition, so
 * nothing can refer to it.
 *
 * The anonymous cell never reaches the outside: the drawable phase
 * checks it is a real value the same for every sample (or, for a
 * property the viewer declares per-sample, one that varies over its
 * drawing: tickets 0065, 0400), `stage` gives it a constant, a uniform
 * slot or the drawing stage's attribute in `Plan.display` and leaves it
 * out of `Plan.cells`, and `ownDisplayDiagnostics` readdresses its
 * diagnostics to the owning cell at `['cells', id, 'display', name]`,
 * with ranges into the property's text.
 *
 * The plot-level `display` never comes here: it is closed (D16's
 * 2026-12-11 amendment, ticket 0431), so the viewer folds its
 * expressions to numbers at `set()`, as it does the `view`'s.
 */

import type { Capable } from './capability.js';
import type { Diagnostic, MistakeCode, ProblemCode } from './input.js';
import type { ElaboratedStatement, Node } from './ir.js';
import { limitProblem } from './limits.js';
import { pixelCut, readsPlane } from './pixel-fill.js';
import { axesOf } from './rate.js';
import { realnessOf, type RealnessContext } from './realness.js';
import type { SymbolId } from './symbols.js';
import { COLOR_MESSAGES } from './color.js';

/** Separates the owner's id from the property in an anonymous id. */
const MARK = '\u0000display.';

/** The anonymous cell id of `cellId`'s display property `property`. */
export function displayCellId(cellId: string, property: string): string {
  return `${cellId}${MARK}${property}`;
}

/** D60 E2 (ticket 2376): the key of a cell's `editable` condition in `CellInput.display`. */
export const EDITABLE_CONDITION = 'editable';

/** D59 P4 (ticket 2315): whether the drawing shows its value under the pointer. */
const READOUT = 'readout';

/** Ticket 2858: whether a pointer can drag the cell's points. */
const POINT_DRAGGABLE = 'point-draggable';

/**
 * A display property whose value is a condition, not a number: `omit`
 * (D36), `visible` (D47 N7, ticket 2102), `readout` (D59 P4, ticket
 * 2315) and `editable` (D60 E2, ticket 2376). Every other expression-valued property is a number.
 *
 * `editable` is not a display property: it is the cell key `editable`
 * written as an expression (`"editable": "mode == 1"`), which the viewer
 * hands over in `CellInput.display` so that it is planned and read as a
 * uniform condition like `visible`, whether or not the cell draws.
 */
export function isConditionProperty(property: string): boolean {
  return property === 'omit' || isWholeDrawingCondition(property);
}

/**
 * `visible` (D47 N7, ticket 2102) shows or hides a whole drawing: it may
 * read sliders and host values, never the drawn point. A shader cell
 * takes it too. So is `editable` (D60 E2): whether a control may change
 * the cell's value now; and `readout` (D59 P4): whether the drawing shows
 * its value under the pointer.
 */
export function isWholeDrawingCondition(property: string): boolean {
  return (
    property === 'visible' ||
    property === READOUT ||
    property === POINT_DRAGGABLE ||
    property === EDITABLE_CONDITION
  );
}

/** The owning cell and property of an anonymous display cell id, or null. */
export function displayOwner(id: string): { cellId: string; property: string } | null {
  const at = id.lastIndexOf(MARK);
  if (at < 0) return null;
  return { cellId: id.slice(0, at), property: id.slice(at + MARK.length) };
}

/**
 * Diagnostics as the outside sees them: one about a display
 * expression is the owning cell's, at its display property. The pipeline's notes about the anonymous cell
 * (`info`) are dropped.
 *
 * A default color (D40 C12, ticket 2062) is not text in the definition:
 * `defaults` gives each one's text by its anonymous id. Its diagnostic is
 * the cell's (`path: ['cells', id]`, no `range`) and starts "the default
 * `color` (`<text>`): "; its notes are dropped, the owner's included.
 */
export function ownDisplayDiagnostics(
  diagnostics: readonly Diagnostic[],
  defaults: ReadonlyMap<string, string> = new Map()
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const d of diagnostics) {
    const anonymous = d.cellId === undefined ? null : displayOwner(d.cellId);
    // A diagnostic the drawable phase already gave the owner, at the property.
    const atProperty =
      anonymous === null &&
      d.cellId !== undefined &&
      d.path?.length === 4 &&
      d.path[0] === 'cells' &&
      d.path[1] === d.cellId &&
      d.path[2] === 'display' &&
      typeof d.path[3] === 'string'
        ? { cellId: d.cellId, property: d.path[3] }
        : null;
    const owner = anonymous ?? atProperty;
    if (owner === null) {
      out.push(d);
      continue;
    }
    const text = defaults.get(displayCellId(owner.cellId, owner.property));
    if (text !== undefined) {
      if (d.severity === 'info') continue;
      const { range: _range, ...rest } = d;
      out.push({
        ...rest,
        cellId: owner.cellId,
        path: ['cells', owner.cellId],
        message: `the default \`${owner.property}\` (\`${text}\`): ${d.message}`,
      });
      continue;
    }
    if (anonymous === null) {
      out.push(d);
      continue;
    }
    if (d.severity === 'info') continue;
    out.push({
      ...d,
      cellId: owner.cellId,
      path: ['cells', owner.cellId, 'display', owner.property],
    });
  }
  // A cell whose value is in error draws nothing, so a warning that a
  // property would not vary per sample on it says nothing true: the
  // drawing it judges is the failed one, and it read as a second problem
  // ("it may vary only on a set of texts" on a set of texts; ticket 2170).
  const failed = new Set(
    out
      .filter(d => d.severity === 'error' && d.cellId !== undefined && d.path?.[2] !== 'display')
      .map(d => d.cellId)
  );
  return out.filter(d => !(d.code === 'display-not-per-sample' && failed.has(d.cellId)));
}

/**
 * Where a display property may vary per sample (tickets 0065, 0400).
 * `allowedOn`: the drawings, as people say them ("explicit curve"), on
 * which the viewer declares it per-sample (`CellInput.perSample`); empty
 * or absent when none does. `over`: the owning cell's drawing is one of
 * them, so the property may depend on these axes, computed where `target`
 * runs (`js`: the CPU stage beside the geometry; `wgsl`: the field's
 * shader). `drawing` names it in messages.
 */
export interface DisplaySampling {
  allowedOn?: readonly string[];
  /** The owner's drawing, as people say it ("a field"), for a condition's warning. */
  drawing?: string;
  /** The property's text as written, for messages that quote it. */
  text?: string;
  /** Appended to a message that the value is complex (D40 C5 rule 5, ticket 1313). */
  hint?: string;
  /**
   * The owner is one drawing with no parameters (`circle((0, 0), 1)`),
   * named as people say it ("circle"): a condition there may read only
   * sliders, and a set of such drawings its parameters (D36 §2, D54 §3;
   * ticket 0580).
   */
  single?: string;
  /**
   * The owner is a D34 set of drawings, or a polygon with a set among its
   * vertices, named as people say it ("polygon"): a condition there reads
   * sliders and the set's parameters, never the screen symbols, since a
   * drawing is not clipped per pixel (ticket 0972).
   */
  elements?: string;
  over?: {
    axes: readonly SymbolId[];
    target: 'js' | 'wgsl';
    /** "explicit curve", "implicit curve", "field". */
    drawing: string;
    /**
     * An explicit curve's dependent axis, which names the drawn value
     * at the sample (D40 C5, ticket 0562): it is in `axes`, and is not
     * what the curve is sampled over.
     */
    drawn?: SymbolId;
    /**
     * The plane's names, for a fill computed per pixel (ticket 2547): a
     * value that reads one runs in the fill's shader, with the numbers
     * of `axes` as its inputs.
     */
    pixel?: readonly SymbolId[];
  };
}

/**
 * Why a display expression cannot be a display value.
 * `display-not-per-sample` is an expression that is fine but that the
 * drawing cannot use as written (ticket 0417): a per-sample property that
 * varies on a drawing that cannot vary it. The drawable phase reports
 * that as a `warning`; a mistake is an `error`.
 */
export type DisplayValueProblem = { message: string } & ProblemCode;

/**
 * Rule 3 of `value` (D40 C5, ticket 1313): `drawing` ("an implicit
 * curve") draws no value; `names` are what it may read instead, the
 * cell's screen names.
 */
export function noValueMessage(drawing: string, names: readonly string[]): string {
  const read = [...names.map(n => `\`${n}\``), 'a parameter of the cell'];
  return (
    `\`@value\` is the number a curve or a field draws, and ${drawing} has none; ` +
    `use ${orList(read)}`
  );
}

/** The hint on a complex `value` in a real property (D40 C5, rule 5). */
export const COMPLEX_VALUE_HINT = 'try `abs(@value)`, `arg(@value)` or `re(@value)`';

/** `a`, `a or b`, `a, b or c`. */
function orList(words: readonly string[]): string {
  return words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/**
 * Why a display expression's statement cannot be a display value, or
 * null when it can: it must be a number that is real somewhere (D21, D38
 * §1: realness `real` or `partial`, at every rate; where a `partial` one
 * is not real it is undefined, which the plot reads per property), the
 * same for every sample (constant or uniform rate) unless `sampling.over`
 * lets it vary over the drawing's axes (tickets 0065, 0400), and
 * computable where it is computed: the CPU for a uniform value and a
 * curve's samples, the field's shader for a field's. `ctx` gives the
 * symbols and the definitions realness reads through.
 */
export function displayValueProblem(
  stmt: ElaboratedStatement<Capable>,
  property: string,
  ctx: RealnessContext,
  sampling: DisplaySampling = {}
): DisplayValueProblem | null {
  if (stmt.form !== 'expression') {
    return {
      message: `\`${property}\` takes ${isConditionProperty(property) ? 'a condition' : 'one number'}, and this is not ${isConditionProperty(property) ? 'one' : 'a number'}`,
      code: 'display-value',
    };
  }
  if (isConditionProperty(property)) return conditionProblem(stmt.body, property, ctx, sampling);
  return displayNodeProblem(stmt.body, property, ctx, sampling);
}

/**
 * A real leaf of a color property (D40 C1, ticket 1311): the color
 * function it is an argument of (`colormap`) and its text as
 * written, for the messages that say it is not a real number.
 */
export interface ColorLeaf {
  fn: string;
  text: string;
}

/**
 * `displayValueProblem` for one number: a number property's body, or
 * with `leaf` one real leaf of a color property, checked the same way.
 * A leaf's messages say which function's argument is not real (D40 C1);
 * the others name the property.
 */
export function displayNodeProblem(
  body: Node<Capable>,
  property: string,
  ctx: RealnessContext,
  sampling: DisplaySampling = {},
  leaf?: ColorLeaf
): DisplayValueProblem | null {
  const { symbols } = ctx;
  const problem = (message: string, code: MistakeCode): DisplayValueProblem => ({
    message,
    code,
  });
  const hint = sampling.hint ? `; ${sampling.hint}` : '';
  if (body.ann.type === 'boolean') {
    return problem(
      leaf
        ? `\`${leaf.fn}\` takes a real number, and \`${leaf.text}\` is true or false`
        : `\`${property}\` takes a real number, and this is true or false`,
      leaf ? 'color-argument' : 'display-value'
    );
  }
  const realness = realnessOf(body, ctx);
  if (leaf && (realness === 'never-real' || realness === 'complex')) {
    return problem(COLOR_MESSAGES.complexLeaf(leaf.fn, leaf.text), 'color-argument');
  }
  if (realness === 'never-real') {
    // D38 §1, worded as D30 §7.
    const imag = body.ann.constraint?.imag;
    const point = imag && imag.min.value === imag.max.value ? imag.min.value : undefined;
    return problem(
      `\`${property}\` is never real (${
        point !== undefined
          ? `its imaginary part is always ${point}`
          : 'its imaginary part is never 0'
      })${hint}`,
      'never-real'
    );
  }
  if (realness === 'complex') {
    return problem(
      `\`${property}\` takes a real number, and this is complex${hint}`,
      'display-value'
    );
  }
  const targets = body.ann.capability.targets;
  const onCpu = targets.includes('js');
  if (body.ann.rate.kind === 'sample') {
    const axes = axesOf(body.ann.rate);
    const nameOf = (a: SymbolId) => symbols.get(a).name;
    const names = axes.map(nameOf).join(' and ');
    const { over } = sampling;
    if (over !== undefined) {
      const others = axes.filter(a => !over.axes.includes(a) && !over.pixel?.includes(a));
      if (over.pixel && others.length === 0 && readsPlane(body, over.pixel)) {
        const { blocker } = pixelCut(body, over.pixel, ctx, over.axes.length > 0);
        if (blocker === undefined) return null;
        const fn = blocker.op === 'call' ? `\`${symbols.get(blocker.fn).name}\`` : 'this function';
        return {
          message: `\`${property}\` is computed for every pixel, and ${fn} can't run on the GPU yet`,
          code: 'not-supported',
          limit: 'function-target',
        };
      }
      if (others.length > 0) {
        const own = over.axes
          .filter(a => a !== over.drawn)
          .map(nameOf)
          .join(' and ');
        // D55 §2: a style that changes across one drawing of a set (a
        // gradient fill) is meaningful; the set's style is computed once
        // per drawing on the CPU, so it is a limit (ticket 2547).
        if (over.drawing.startsWith('set of ')) {
          return {
            message: acrossDrawingMessage(property, over.drawing, others.map(nameOf)),
            code: 'not-supported',
            limit: 'style-across-drawing',
          };
        }
        return problem(
          over.drawing === 'explicit curve'
            ? `\`${property}\` is computed along this curve, from ${own}, so it can't read ` +
                others.map(nameOf).join(' or ')
            : `\`${property}\` is computed ${perUnit(over.drawing)}, from ${own}, so it ` +
                `can't read ${others.map(nameOf).join(' or ')}`,
          'display-reads'
        );
      }
      if (!targets.includes(over.target)) {
        return noTarget(
          property,
          over.target,
          over.target === 'wgsl'
            ? 'this field computes it for every pixel'
            : 'this curve is computed'
        );
      }
      return null;
    }
    if (sampling.allowedOn && sampling.allowedOn.length > 0) {
      // Ticket 0417: not a mistake in the definition (the statement may
      // change back to a drawing that varies it), so a warning that says
      // what is drawn instead.
      return {
        message:
          `\`${property}\` varies with ${names}, and here it takes one value, so the plot's ` +
          `default is used; it can vary on ${
            sampling.allowedOn.length > 3
              ? `${sampling.allowedOn.slice(0, 2).map(aOrAn).join(', ')} and others`
              : orList(sampling.allowedOn.map(aOrAn))
          }`,
        code: 'display-not-per-sample',
      };
    }
    if (leaf) {
      // D40 rulings 4 and C6 (ticket 2065): a color that varies per
      // sample on a paint drawn in one color is a limit, not a mistake.
      return {
        message:
          `\`${property}\` varies with ${names}, and a color that varies over this drawing is ` +
          "not supported yet, so the plot's default is used",
        code: 'display-not-per-sample',
      };
    }
    return problem(
      `\`${property}\` varies with ${names}, and it takes one value for the whole drawing; ` +
        'use numbers, constants and sliders',
      'display-reads'
    );
  }
  if (body.ann.rate.kind === 'uniform' && !onCpu) {
    return noTarget(property, 'js', 'it is computed');
  }
  return null;
}

/**
 * `displayValueProblem` for a condition (`omit`, D36): it must be true
 * or false (§6), and it may vary over the drawn point, `sampling.over`
 * (§2: the screen symbols at the drawn point, and a set's parameters),
 * computed beside the drawing: on the CPU (ticket 0487), or per pixel in
 * a field's shader (ticket 0488). On a drawing with no stage to fold it
 * into a varying one is a warning, and the whole drawing is shown; on a
 * single D34 drawing the warning says what `omit` may read there
 * (ticket 0580).
 */
function conditionProblem(
  body: Node<Capable>,
  property: string,
  ctx: RealnessContext,
  sampling: DisplaySampling
): DisplayValueProblem | null {
  const problem = (message: string, code: MistakeCode): DisplayValueProblem => ({
    message,
    code,
  });
  if (body.ann.type !== 'boolean') {
    return problem(
      `\`${property}\` takes a condition, such as \`${
        property === EDITABLE_CONDITION ? 'mode == 1' : 'x^2 + y^2 < 1'
      }\`, and ${
        sampling.text !== undefined ? `\`${sampling.text}\`` : 'this'
      } is ${body.ann.type === 'complex' ? 'a complex number' : 'a number'}`,
      'display-value'
    );
  }
  const targets = body.ann.capability.targets;
  if (body.ann.rate.kind === 'sample' && isWholeDrawingCondition(property)) {
    // D47 N7: a condition that varies along the drawing is `omit`'s.
    const names = axesOf(body.ann.rate)
      .map(a => ctx.symbols.get(a).name)
      .join(' and ');
    if (property === EDITABLE_CONDITION) {
      // D60 E2: whether a control may change the value is one answer.
      return problem(
        `\`editable\` is true or false for the whole value, so it can't read ${names}; ` +
          'it may read sliders and editable values',
        'display-reads'
      );
    }
    if (property === READOUT) {
      return limitProblem('readout-varies', `this one reads ${names}`);
    }
    return problem(
      `\`${property}\` shows or hides the whole drawing, so it can't read ${names}; ` +
        '`omit` leaves out the part where its condition is true',
      'display-reads'
    );
  }
  if (body.ann.rate.kind === 'sample') {
    const axes = axesOf(body.ann.rate);
    const nameOf = (a: SymbolId) => ctx.symbols.get(a).name;
    const { over } = sampling;
    if (over === undefined && sampling.single !== undefined) {
      const kind = sampling.single;
      const many = kind === 'text' ? 'texts' : `${kind}s`;
      return {
        message:
          `\`${property}\` depends on ${axes.map(nameOf).join(' and ')}, and a ${kind} is left out ` +
          `whole or not at all, so it is not applied; ` +
          (kind === 'line'
            ? LINE_BREAK_HINT
            : kind === 'polygon'
              ? POLYGON_EDGE_HINT
              : `a condition on sliders works here, or on the parameters of a set of ${many}`),
        code: 'display-not-per-sample',
      };
    }
    if (over === undefined) {
      return {
        message:
          `\`${property}\` depends on ${axes.map(nameOf).join(' and ')}, and ` +
          `${sampling.drawing ?? 'this drawing'} can't leave out a part of itself yet, so all of ` +
          'it is shown',
        code: 'display-not-per-sample',
      };
    }
    const others = axes.filter(a => !over.axes.includes(a));
    if (others.length > 0 && sampling.elements !== undefined) {
      // Ticket 0972: a set of drawings, or a polygon's vertex set.
      const polygon = over.drawing === 'polygon';
      const line = over.drawing === 'line';
      const params = over.axes.map(nameOf).join(', ');
      return {
        message:
          `\`${property}\` depends on ${others.map(nameOf).join(' and ')}, and here it leaves out ` +
          `whole ${polygon ? 'vertices' : line ? 'points' : 'members'}, so it is not applied; write a condition on ${params}` +
          (polygon ? `; ${POLYGON_EDGE_HINT}` : line ? `; ${LINE_BREAK_HINT}` : ''),
        code: 'display-not-per-sample',
      };
    }
    if (others.length > 0) {
      return problem(
        `\`${property}\` tests each point of this ${over.drawing}, from ` +
          `${over.axes.map(nameOf).join(' and ')}, so it can't read ${others.map(nameOf).join(' or ')}`,
        'display-reads'
      );
    }
    if (!targets.includes(over.target)) {
      return noTarget(
        property,
        over.target,
        over.target === 'wgsl'
          ? 'this field computes it for every pixel'
          : `the ${over.drawing} is computed`
      );
    }
    return null;
  }
  if (body.ann.rate.kind === 'uniform' && !targets.includes('js')) {
    return noTarget(property, 'js', 'it is computed');
  }
  return null;
}

/** The `function-target` limit on a property, whose value is needed `where`. */
function noTarget(property: string, target: 'js' | 'wgsl', where: string): DisplayValueProblem {
  return {
    message: `\`${property}\` calls a function that can't run on the ${
      target === 'wgsl' ? 'GPU' : 'CPU'
    } yet, where ${where}`,
    code: 'not-supported',
    limit: 'function-target',
  };
}

/**
 * Where a per-sample property is computed, as people say it: "once for
 * each polygon", "once for each point", "at each point of this field".
 */
function perUnit(drawing: string): string {
  if (drawing === 'point set') return 'once for each point';
  const element = /^set of (\w+?)s$/.exec(drawing)?.[1];
  if (element !== undefined) return `once for each ${element}`;
  return `at each point of this ${drawing}`;
}

/**
 * The `style-across-drawing` limit (ticket 2547), said plainly:
 * "`polygon-fill-opacity` can't vary across a polygon yet, so it can't
 * use x."
 */
function acrossDrawingMessage(property: string, drawing: string, reads: readonly string[]): string {
  const one = /^set of (\w+?)s$/.exec(drawing)?.[1] ?? 'drawing';
  const or =
    reads.length <= 1
      ? (reads[0] ?? '')
      : `${reads.slice(0, -1).join(', ')} or ${reads[reads.length - 1]}`;
  return `\`${property}\` can't vary across ${aOrAn(one)} yet, so it can't use ${or}`;
}

/**
 * The same limit for a fitted call in a fill's color (ticket 2547): its
 * range is measured over the drawings, never over their pixels.
 */
export function pixelFitMessage(call: string, text: string, drawing: string): string {
  const one = /^set of (\w+?)s$/.exec(drawing)?.[1] ?? 'drawing';
  return (
    `\`${call}\` can't find its range across ${aOrAn(one)} yet; ` +
    `give the range: \`normalize(${text}, lo, hi)\``
  );
}

/** How to fill part of a region with a polygon instead (tickets 0972, 0973). */
const LINE_BREAK_HINT = 'to break it, give it an undefined point, such as `if(x > 0, (x, y))`';
const POLYGON_EDGE_HINT = 'to cut it along a curve, make the curve an edge of the polygon';

/** "an explicit curve", "a field". */
function aOrAn(words: string): string {
  return /^[aeiou]/i.test(words) ? `an ${words}` : `a ${words}`;
}
