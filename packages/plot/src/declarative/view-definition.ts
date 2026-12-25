/**
 * The definition's `view`, resolved to numbers (D26, ticket 0313).
 *
 * A range entry or `aspect` may be an expression of constants, folded by
 * the plot's compiler. That is math, so it lives here on the declarative
 * side, not in `render/view.ts`: the renderer only applies the numbers
 * (ticket 0079).
 */

import {
  HOST_NAMES,
  foldConstantColor,
  foldConstantNumber,
  limitMessage,
  movedSystemName,
  type CompileContext,
  type LimitId,
} from '@versiera/core/analysis';
import type { Rgba } from '@versiera/core/color';
import {
  clampRange,
  drawableRange,
  narrowestSpan,
  rangeLimit,
  tooWide,
  VIEW_MAX_SPAN,
  VIEW_MIN_RELATIVE,
  type Viewport,
} from '../render/viewport.js';
import type { ResolvedView as ViewSpec, View as ParsedView } from './spec.js';
import type { ViewDefinition } from '../render/view.js';

/**
 * What says that the view is on a limit (ticket 2579), where a zoom stops:
 * absent while it is on none.
 */
export function viewLimitMessage({ xRange, yRange }: Viewport): string | undefined {
  const limit = rangeLimit(xRange) ?? rangeLimit(yRange);
  if (limit === undefined) return undefined;
  return limit === 'narrow'
    ? `the zoom stops here: numbers have about 16 digits, and this view is ${VIEW_MIN_RELATIVE} of its distance from 0`
    : `the zoom stops here: this view is ${VIEW_MAX_SPAN} wide, near the largest numbers there are`;
}

/** What says that the plot is drawn below the screen's resolution, and why (ticket 2606). */
export function reducedRatioMessage(view: {
  dpr: number;
  cssWidth: number;
  cssHeight: number;
  maxCanvasPx: number;
}): string | undefined {
  const screen = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  if (!(view.dpr < screen)) return undefined;
  const size = Math.round(Math.max(view.cssWidth, view.cssHeight) * screen);
  return `the plot is drawn at ${((100 * view.dpr) / screen).toFixed(0)}% of the screen's resolution: it is ${size} pixels on its longer side, and this GPU draws at most ${view.maxCanvasPx}`;
}

/** What says that the data span more than a view can, so the view is not fitted to them (ticket 2584). */
export function unfittedMessage(axes: readonly ('x' | 'y')[]): string {
  const ranges = axes.map(a => `\`${a}-range\``).join(' and ');
  return `the view is not fitted to the data, which are more than ${VIEW_MAX_SPAN} apart along ${axes.join(' and ')}; write ${ranges} to choose what is shown`;
}

/** A problem resolving a view: where (under `view`) and what. */
export interface ViewProblem {
  path: (string | number)[];
  message: string;
  /** The limit it is: a host value in a view value (ticket 2068). */
  limit?: LimitId;
}

/**
 * A plot-level value that is meaningful and not built yet (D55 §2): an
 * `Error` that carries which limit it is, which the catch that turns
 * it into a problem copies (ticket 2068).
 */
export class NotSupportedError extends Error {
  constructor(
    readonly limit: LimitId,
    detail: string
  ) {
    super(limitMessage(limit, detail));
  }
}

/** The limit an evaluator's `Error` carries, if any (`NotSupportedError`). */
export function errorLimit(e: unknown): { limit?: LimitId } {
  return e instanceof NotSupportedError ? { limit: e.limit } : {};
}

/**
 * Why a plot-level value cannot read `name`: the one place that chooses
 * (D16's ruling of 2026-12-14, later; ticket 2068). A host value
 * (`@width`, `@height`, `@pixelRatio`, `@time`) is in the plot level's scope
 * and not built yet, so it is the limit `hostLimit`; any other name is
 * something a cell makes, or nothing, and is the error `freeName` words.
 */
export function nameRefusal(
  name: string,
  freeName: (name: string) => string,
  hostLimit: LimitId
): Error {
  return name.startsWith('@') && (HOST_NAMES as readonly string[]).includes(name.slice(1))
    ? new NotSupportedError(hostLimit, `\`${name}\``)
    : movedSystemName(name)
      ? new Error(`\`${name}\` is not defined; the system's ${name} is written \`@${name}\``)
      : new Error(freeName(name));
}

/**
 * A parsed `view` with its range entries evaluated (D26, ticket 0313).
 * `evaluate` folds one expression to a number or throws an `Error`
 * whose message says why. A range with an entry that fails, or whose
 * ends are not `min < max`, is reported and left out, so it falls back
 * to its default; the rest of the view applies (D28).
 */
/** The `view` keys about the clock (`time-range`, `time-loop`), as written. */
export type TimeView = Pick<ViewDefinition, 'time-range' | 'time-loop'>;

/** The stretch `time-loop` repeats when the view gives no `time-range`, in seconds. */
export const DEFAULT_TIME_RANGE: readonly [number, number] = [0, 10];

export function resolveView(
  view: ParsedView,
  evaluate: (source: string) => number
): { view: ViewSpec; time: TimeView; problems: ViewProblem[] } {
  const problems: ViewProblem[] = [];
  // The clock's keys are not the window's: changing them moves no pan or zoom.
  const time: TimeView = {};
  if (view['time-range'] !== undefined) time['time-range'] = [...view['time-range']];
  if (view['time-loop'] !== undefined) time['time-loop'] = view['time-loop'];
  const range = (key: 'x-range' | 'y-range'): [number, number] | undefined => {
    const raw = view[key];
    if (raw === undefined) return undefined;
    const out: number[] = [];
    for (const [i, end] of raw.entries()) {
      if (typeof end === 'number') {
        out.push(end);
        continue;
      }
      try {
        out.push(evaluate(end));
      } catch (e) {
        problems.push({ path: ['view', key, i], message: (e as Error).message, ...errorLimit(e) });
        return undefined;
      }
    }
    const [lo, hi] = out as [number, number];
    if (!(lo < hi)) {
      problems.push({
        path: ['view', key],
        message: `expected [min, max] with min < max, got [${lo}, ${hi}]`,
      });
      return undefined;
    }
    if (!drawableRange([lo, hi])) {
      const [a, b] = clampRange([lo, hi]);
      problems.push({
        path: ['view', key],
        message: tooWide([lo, hi])
          ? `this range is too wide to draw; the widest is ${VIEW_MAX_SPAN}, which is shown instead`
          : `this range is too narrow to draw; the narrowest here is ${Number(narrowestSpan([a, b]).toPrecision(3))}, ` +
            `${VIEW_MIN_RELATIVE} of its distance from 0, which is shown instead`,
      });
      return [a, b];
    }
    return [lo, hi];
  };
  const out: ViewSpec = {};
  const xRange = range('x-range');
  const yRange = range('y-range');
  if (xRange !== undefined) out.xRange = xRange;
  if (yRange !== undefined) out.yRange = yRange;
  // A closed expression like a range end (D16, ticket 0064); a bad one
  // is a problem and the aspect is left unlocked.
  if (view.aspect !== undefined) {
    try {
      const aspect = typeof view.aspect === 'number' ? view.aspect : evaluate(view.aspect);
      if (aspect > 0) out.aspect = aspect;
      else
        problems.push({
          path: ['view', 'aspect'],
          message: `expected a number above 0, got ${aspect}`,
        });
    } catch (e) {
      problems.push({ path: ['view', 'aspect'], message: (e as Error).message, ...errorLimit(e) });
    }
  }
  if (view.axes !== undefined) out.axes = view.axes;
  if (view.complex !== undefined) out.complex = view.complex;
  return { view: out, time, problems };
}

/** What a plot-level value is folded with: the plot's registry. */
type Scope = Pick<CompileContext, 'registry'>;

/**
 * The number `source` folds to as math reads it in a cell of its own
 * (`foldConstantNumber`, ticket 2816), finite, or an `Error` with a
 * reader-facing reason. `refuse` makes the error for a name that is not
 * a constant; `library` is what says that an unloaded library has it.
 */
function finiteNumber(
  source: string,
  scope: Scope,
  refuse: (name: string, library: string | undefined) => Error
): number {
  const r = foldConstantNumber(source, { registry: scope.registry });
  const text = JSON.stringify(source);
  if (!r.ok) {
    switch (r.why) {
      case 'free':
        throw refuse(r.names[0], r.library);
      case 'not-real':
        throw new Error(`${text} is not a real number`);
      case 'error':
        throw new Error(`${text} is not a valid expression: ${r.message}`);
    }
  }
  if (!Number.isFinite(r.value)) throw new Error(`${text} is ${r.value}, not a finite number`);
  return r.value;
}

/**
 * An evaluator for `resolveView`, so a range entry reads the same
 * constants (`pi`, `e`, a library's) and has the same value as in a cell
 * (D26). Names defined by cells are not in scope: plot-level fields are
 * closed (D16's 2026-12-11 amendment). `freeName` words the error for a
 * name that is not a constant. A host value is the limit
 * `view-host-value` instead (`nameRefusal`, ticket 2068).
 */
export function viewExpressionEvaluator(
  scope: Scope,
  freeName: (name: string) => string = name =>
    `\`${name}\` is not defined here: a view value is a number or an expression of constants`
): (source: string) => number {
  return source =>
    finiteNumber(source, scope, (name, library) =>
      library !== undefined ? new Error(library) : nameRefusal(name, freeName, 'view-host-value')
    );
}

/**
 * A plot-level display value that does not fold from constants because
 * it reads something a cell has: a slider, a definition, an axis, a host
 * value, `value` or a range fitted over a drawing (D58 P11, ticket 2277).
 * It is not a problem: `resolvePlotDisplay` writes it on every cell
 * that does not set the property, where it is planned as the cell's own.
 */
export class ReadsCellError extends Error {}

/**
 * The evaluator for the plot-level `display`'s expressions
 * (`resolvePlotDisplay`): one that folds from constants is a number;
 * one that reads a name throws `ReadsCellError` (D58 P11, ticket 2277),
 * any other failure an `Error` that says why.
 */
export function plotDisplayEvaluator(scope: Scope): (source: string) => number {
  return source =>
    finiteNumber(source, scope, name => new ReadsCellError(`\`${name}\` is read on each cell`));
}

/**
 * The evaluator for the plot-level `display`'s color expressions
 * (`resolvePlotDisplay`; ticket 2068): math folds the text once, from
 * constants, to one color (`foldConstantColor`). It returns the color,
 * `null` where the color is undefined (D40 C7), throws `ReadsCellError`
 * for one that reads a name, `value` or a fitted range, which is then
 * written on each cell (D58 P11, ticket 2277), or an `Error` that says
 * why it is no color. `key` is the property, for math's own messages.
 */
export function plotColorEvaluator(scope: Scope): (source: string, key: string) => Rgba | null {
  return (source, key) => {
    const r = foldConstantColor(source, { registry: scope.registry }, key);
    if (r.ok) return r.rgba;
    switch (r.why) {
      case 'undefined':
        return null;
      case 'free':
      case 'value':
      case 'fit':
        throw new ReadsCellError(`\`${source}\` is read on each cell`);
      case 'error':
        throw new Error(r.message);
    }
  };
}
