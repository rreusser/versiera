/**
 * A plot-level color (D16 "A plot-level color is closed too", D40;
 * ticket 2068): a color expression in the top-level `display` folds
 * once, from constants alone, to one color.
 *
 * It is planned by the pipeline that plans a cell's color, so the plot
 * level and a cell never disagree about what a color expression means:
 * a program of one cell that carries the text as its `color`, in a scope
 * with no axis, no complex variable and no host value. The only names
 * left are the registry's constants and functions. The refusals are read
 * from the phases' data (the property's bindings, the plan's fits), not
 * from message text.
 */

import type { Rgba } from '../color/css.js';
import { evaluateColor } from '../color/evaluate.js';
import { hasFitSlot } from '../color/fit-range.js';
import { colorLeaves, mapColorTree, type ColorTree } from '../color/tree.js';
import { analyzeAndPlan } from './analyze.js';
import { unresolvedNames } from './constant-number.js';
import { displayCellId } from './display.js';
import { createInterpreter } from './fold.js';
import type { ColorScheme, CompileContext, Diagnostic, ProgramInput } from './input.js';
import { DRAGGABLE, SELECTED, parseProgram, stateName } from './parse.js';
import { resolve } from './resolve.js';
import { drawnValueId, symbolId, type SymbolTable } from './symbols.js';

/** What a plot-level color expression folds to (ticket 2068). */
export type ConstantColor =
  | { ok: true; rgba: Rgba }
  /**
   * Names the closed scope does not define, in source order, each once;
   * or `selected` and `draggable`, which a drawing defines for itself
   * (tickets 2314, 2228, 2430); or `themeColor` and `@cell`, which read
   * the plot's theme and the cell's place in it (ticket 2784).
   */
  | { ok: false; why: 'free'; names: readonly string[] }
  | { ok: false; why: 'value' }
  /** A fitted call with something to fit; `call` is its text as written. */
  | { ok: false; why: 'fit'; call: string }
  /** The color is undefined (D40 C7). */
  | { ok: false; why: 'undefined' }
  /** Anything else: math's first error on the text, its message unchanged. */
  | { ok: false; why: 'error'; message: string };

/** The owner cell of the one-cell program. */
const OWNER = 'plot';

/**
 * The message for a color that plans with no error and still does not
 * fold to numbers: in a closed scope only a fitted end is uniform, so this
 * is not expected.
 */
export const CONSTANT_COLOR_MESSAGE = 'this color does not fold to one color from constants';

/**
 * The color `source` folds to, as one color property of the plot-level
 * `display`, or why it does not. `source` is an expression, not a CSS
 * color: the viewer reads CSS first. `property` is the color property
 * it is written in (`fill`), which only math's own messages name: math
 * plans every color property alike. Never throws for a user's text
 * (D28).
 *
 * With `colorScheme`, `@colorScheme` is in scope and is a
 * constant of the plan (D62 T2): `if(@colorScheme == 'dark', 'white',
 * 'black')` folds to the one color the scheme picks. A style color is
 * folded so; the other host values stay out of scope.
 */
export function foldConstantColor(
  source: string,
  ctx: CompileContext,
  property = 'color',
  colorScheme?: ColorScheme
): ConstantColor {
  const r = foldConstant(source, ctx, property, colorScheme);
  return r.ok ? { ok: true, rgba: r.rgba } : r;
}

/** What a style's map folds to (D64 M3): a map's name, or why not. */
export type ConstantMap = { ok: true; name: string } | Exclude<ConstantColor, { ok: true }>;

/**
 * The map `source` folds to, a map's name or an expression of constants
 * and `@colorScheme` that folds to one, such as `if(@colorScheme ==
 * 'dark', 'frostfire', 'frostfireLight')` (D64 M3): read as the second
 * argument of `colormap`, so its messages are `colormap`'s.
 */
export function foldConstantMap(
  source: string,
  ctx: CompileContext,
  colorScheme?: ColorScheme
): ConstantMap {
  const r = foldConstant(`colormap(0, ${source})`, ctx, 'color', colorScheme);
  if (!r.ok) return r;
  return r.tree.op === 'map'
    ? { ok: true, name: r.tree.map }
    : { ok: false, why: 'error', message: CONSTANT_COLOR_MESSAGE };
}

function foldConstant(
  source: string,
  ctx: CompileContext,
  property: string,
  colorScheme: ColorScheme | undefined
): { ok: true; rgba: Rgba; tree: ColorTree<number> } | Exclude<ConstantColor, { ok: true }> {
  const input: ProgramInput = {
    cells: [{ id: OWNER, source: '', display: { [property]: source }, colors: [property] }],
    axes: [],
    complex: null,
    host: colorScheme === undefined ? [] : ['colorScheme'],
    ...(colorScheme === undefined ? {} : { colorScheme }),
  };
  const id = displayCellId(OWNER, property);

  // `value` and the free names, from what `resolve` bound.
  const parsed = parseProgram(input).value;
  const resolved = resolve(parsed, input, ctx).value;
  const own = resolved.cells.find(c => c.id === id);
  if (own?.ast) {
    const symbols = [...own.bindings.values()];
    if (symbols.includes(drawnValueId(OWNER))) return { ok: false, why: 'value' };
    // `selected` and `draggable` are each drawing's own (ticket 2430): the
    // color is read on each cell, as one that reads a cell's name is.
    const states = [SELECTED, DRAGGABLE].filter(n =>
      symbols.includes(symbolId(`def:${stateName(n, OWNER)}`))
    );
    if (states.length > 0) return { ok: false, why: 'free', names: states };
    // The theme's cycle and a cell's place in it (D63 S4, S7) are read on
    // each cell too. A style (`colorScheme`) is what gives the cycle, so it
    // cannot read it: that stays math's error.
    if (colorScheme === undefined) {
      const themed = [
        ...(symbols.includes(symbolId('color:themeColor')) ? ['themeColor'] : []),
        ...([...own.bindings.keys()].some(n => n.name === '@cell') ? ['@cell'] : []),
      ];
      if (themed.length > 0) return { ok: false, why: 'free', names: themed };
    }
    const names = unresolvedNames(own, resolved.symbols);
    if (names.length > 0) return { ok: false, why: 'free', names };
  }

  const { value, diagnostics } = analyzeAndPlan(input, ctx);
  const plan = value.plan.display[OWNER]?.[property];
  const errors = diagnostics.filter(d => d.severity === 'error' && counts(d, property));
  const fit = value.plan.fits?.[OWNER]?.find(f => hasFitSlot(f));
  if (fit !== undefined) return { ok: false, why: 'fit', call: fit.call ?? fit.text };
  if (errors.length > 0) return { ok: false, why: 'error', message: errors[0].message };
  const stmt = value.program.cells.get(id);
  if (plan?.kind !== 'color' || plan.rate === 'sample' || stmt?.form !== 'color') {
    return { ok: false, why: 'error', message: CONSTANT_COLOR_MESSAGE };
  }
  // A constant leaf is a literal. A uniform one, with no fitted end, reads
  // only the ends written as numbers, which `elaborate` pins to slots
  // (ticket 2060): read here as the numbers they hold.
  const interpreter = createInterpreter(ctx.registry, pinnedAsConstants(value.program.symbols));
  const leaves = colorLeaves(stmt.tree).map(n => interpreter.value(n, value.program.definitions));
  if (!leaves.every((v): v is number => typeof v === 'number')) {
    return { ok: false, why: 'error', message: CONSTANT_COLOR_MESSAGE };
  }
  const tree = mapColorTree(stmt.tree, (_n, k) => leaves[k]);
  const rgba = evaluateColor(tree);
  return rgba === null ? { ok: false, why: 'undefined' } : { ok: true, rgba, tree };
}

/** A diagnostic on the property, or on no cell. */
function counts(d: Diagnostic, property: string): boolean {
  if (d.cellId === undefined) return true;
  return d.path?.[2] === 'display' && d.path[3] === property;
}

/** `symbols`, with each pinned fit end (ticket 2060) read as the constant it holds. */
function pinnedAsConstants(symbols: SymbolTable): SymbolTable {
  return {
    get(sid) {
      const s = symbols.get(sid);
      return s.kind === 'fit' && s.value !== undefined
        ? { kind: 'library-constant', id: s.id, name: s.name, value: s.value }
        : s;
    },
    all: () => symbols.all(),
  };
}
