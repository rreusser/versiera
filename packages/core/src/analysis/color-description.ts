/**
 * What a color property's text says, for an editor (D40 C9, ticket
 * 1983): a constant, one map call (with its fitted call, when `t` is
 * one), or any other expression, with source ranges into the text.
 *
 * The style panel shows a swatch for a constant, a map dropdown that
 * replaces only the map's name, low/high fields and an invert toggle for
 * a fit, and the text field always. It edits the text, which stays the
 * source of truth (D24), so the description reads the property's own
 * text, its AST and the symbols `resolve` gave its names, never the
 * lowered plan: `elaborate` turns `normalize` into arithmetic (ticket
 * 1982), and a name read through a definition has no range in the
 * property.
 */

import type { AST, CallExpressionNode, IdentifierNode } from '../parser/ast.js';
import {
  isCallExpressionNode,
  isExpressionStatementNode,
  isIdentifierNode,
  isProductNode,
  isSumNode,
  isValueNode,
} from '../parser/ast.js';
import { isStringValue } from '../values/base.js';
import { parseCssColor, type Rgba } from '../color/css.js';
import { COLOR_MAPS } from '../color/maps.js';
import { displayCellId } from './display.js';
import { writtenNumber, type MeasureName } from './fit.js';
import type { CompileContext, ProgramInput, SourceRange } from './input.js';
import { parseProgram } from './parse.js';
import { resolve } from './resolve.js';
import type { SymbolId } from './symbols.js';

/** A piece of the property's text: what it says and where. */
export interface ColorTextSpan {
  /** The text as written. */
  text: string;
  /** Half-open offsets into the property's text. */
  range: SourceRange;
}

/**
 * One end of a fitted call (D40 C11): `'auto'` (fitted: left out, or
 * written `@min(v)` or `@max(v)` of the call's own `v`, D65) or the number
 * written. `range` is where it is written; absent when the call leaves
 * it out (`normalize(v)`'s two ends are `'auto'`, `centered(v)`'s center
 * is 0), so an editor that writes one inserts it after the argument.
 */
export interface ColorFitEnd {
  value: number | 'auto';
  range?: SourceRange;
}

/** A fitted call that is a map's whole `t`, or `1 - ` one (D40 C9, C11). */
export interface ColorFit {
  kind: 'normalize' | 'centered';
  /** The call, `normalize(v, -2, 2)`. */
  range: SourceRange;
  /** Its first argument, `v`. */
  argument: ColorTextSpan;
  /** `normalize`'s ends. */
  lo?: ColorFitEnd;
  hi?: ColorFitEnd;
  /** `centered`'s center (never `'auto'`). */
  center?: ColorFitEnd;
  /** `t` is `1 - ` the call. */
  inverted: boolean;
}

/** What one color property's text is (D40 C9). */
export type ColorDescription =
  /** A CSS literal, or one `color(s)` of a string without placeholders. */
  | { kind: 'constant'; rgba: Rgba; range: SourceRange }
  /**
   * The root is one `colormap(t, name)` (D64 M1). `name` is the map it
   * draws (`viridis`); `role` when the map is the theme's, written
   * `@diverging` or, for `@sequential`, left out. `nameRange` is the
   * second argument as written, absent when there is none, so a dropdown
   * replaces only it, or inserts one after `t`. `fit` when `t` is one
   * fitted call.
   */
  | {
      kind: 'map';
      name: string;
      role?: 'sequential' | 'diverging' | 'cyclic';
      nameRange?: SourceRange;
      t: ColorTextSpan;
      fit?: ColorFit;
    }
  /** Anything else: the text field only. */
  | { kind: 'expression' };

/**
 * A description of the drawing's default color (D40 C12, ticket 2062):
 * `describeColorProperty` with `isDefault`. The editor shows the formula
 * as text that the cell does not write.
 */
export type DefaultColorDescription = ColorDescription & { default: true };

const ROLES = ['sequential', 'diverging', 'cyclic'] as const;

/**
 * The description of `text`, a color property's value. A CSS literal is
 * a constant read before any parse (D40 C2), as the viewer reads it. Any
 * other text is read as the expression of `property` of cell `cellId` in
 * `input`, whose names `resolve` binds there: a map or a fitted call is
 * one only when its name means the built-in function (a cell that
 * defines `normalize` makes the call its own). Without `text`, the
 * property's text in `input`. Undefined when there is no text.
 *
 * With `isDefault`, `text` is the drawing's default color (ticket 2062),
 * which resolves in the library's scope, and the description says
 * `default: true`.
 */
export function describeColorProperty(
  input: ProgramInput,
  ctx: CompileContext,
  cellId: string,
  property: string,
  text?: string,
  isDefault?: boolean
): ColorDescription | DefaultColorDescription | undefined {
  const d = describeText(input, ctx, cellId, property, text, isDefault === true);
  return d && isDefault ? { ...d, default: true } : d;
}

function describeText(
  input: ProgramInput,
  ctx: CompileContext,
  cellId: string,
  property: string,
  text: string | undefined,
  isDefault: boolean
): ColorDescription | undefined {
  const source = text ?? input.cells.find(c => c.id === cellId)?.display?.[property];
  if (source === undefined) return undefined;
  const css = parseCssColor(source);
  if (css.ok) {
    const start = source.length - source.trimStart().length;
    return { kind: 'constant', rgba: css.rgba, range: [start, source.trimEnd().length] };
  }
  // The property's expression, resolved with the rest of the program.
  const cell = input.cells.find(c => c.id === cellId);
  if (!cell || cell.kind === 'shader') return { kind: 'expression' };
  const program: ProgramInput = {
    ...input,
    cells: input.cells.map(c =>
      c.id === cellId
        ? {
            ...c,
            display: { ...c.display, [property]: source },
            ...(isDefault ? { defaulted: [...(c.defaulted ?? []), property] } : {}),
          }
        : c
    ),
  };
  const id = displayCellId(cellId, property);
  const parsed = parseProgram(program).value;
  const resolved = resolve(parsed, program, ctx).value;
  const own = resolved.cells.find(c => c.id === id);
  if (!own?.ast) return { kind: 'expression' };
  return describeAst(
    own.ast,
    source,
    (n: IdentifierNode) => own.bindings.get(n),
    resolved.themeMaps
  );
}

/** The description of an expression's AST, its names bound by `bound`. */
function describeAst(
  ast: AST,
  source: string,
  bound: (n: IdentifierNode) => SymbolId | undefined,
  themeMaps: Readonly<Record<(typeof ROLES)[number], string>>
): ColorDescription {
  const root = isExpressionStatementNode(ast) ? ast.expression : ast;
  const expression = { kind: 'expression' } as const;
  if (!isCallExpressionNode(root)) return expression;
  const span = (n: AST): ColorTextSpan | undefined =>
    n.range
      ? { text: source.slice(n.range[0], n.range[1]), range: [n.range[0], n.range[1]] }
      : undefined;
  const callee = calledAs(root, bound);
  if (callee === 'color:color' && root.args.length === 1) {
    const arg = root.args[0];
    if (!root.range || !isValueNode(arg) || !isStringValue(arg.value)) return expression;
    const css = parseCssColor(arg.value.value);
    return css.ok ? { kind: 'constant', rgba: css.rgba, range: [...root.range] } : expression;
  }
  if (callee !== 'color:colormap' || root.args.length < 1 || root.args.length > 2) {
    return expression;
  }
  const t = span(root.args[0]);
  if (!t) return expression;
  const fit = fitOf(root.args[0], bound, span);
  const second = root.args[1];
  let name: string;
  let role: (typeof ROLES)[number] | undefined;
  if (second === undefined) {
    role = 'sequential';
    name = themeMaps.sequential;
  } else if (isValueNode(second) && isStringValue(second.value)) {
    const written = second.value.value;
    const known = COLOR_MAPS.find(m => m.name === written);
    if (!known) return expression;
    name = known.name;
  } else if (isIdentifierNode(second)) {
    role = ROLES.find(r => bound(second) === `host:${r}`);
    if (!role) return expression;
    name = themeMaps[role];
  } else return expression;
  if (second !== undefined && !second.range) return expression;
  return {
    kind: 'map',
    name,
    ...(role ? { role } : {}),
    ...(second?.range ? { nameRange: [second.range[0], second.range[1]] as SourceRange } : {}),
    t,
    ...(fit ? { fit } : {}),
  };
}

/** The symbol a call's name is bound to, as text (`color:colormap`). */
const calledAs = (call: CallExpressionNode, bound: (n: IdentifierNode) => SymbolId | undefined) =>
  bound(call.callee) as string | undefined;

/**
 * The fit when `t` is `normalize(v, …)`, `1 - normalize(v, …)`,
 * `centered(v, …)` or `1 - centered(v, …)`, with each end a number as
 * written, or `@min(v)` or `@max(v)` of the same `v`; otherwise undefined.
 */
function fitOf(
  t: AST,
  bound: (n: IdentifierNode) => SymbolId | undefined,
  span: (n: AST) => ColorTextSpan | undefined
): ColorFit | undefined {
  let call: AST = t;
  let inverted = false;
  // `1 - f` parses as the sum of 1 and the product of -1 and f.
  if (isSumNode(t) && t.terms.length === 2 && writtenNumber(t.terms[0]) === 1) {
    const second = t.terms[1];
    if (
      isProductNode(second) &&
      second.factors.length === 2 &&
      writtenNumber(second.factors[0]) === -1
    ) {
      call = second.factors[1];
      inverted = true;
    }
  }
  if (!isCallExpressionNode(call) || !call.range) return undefined;
  const callee = calledAs(call, bound);
  const kind =
    callee === 'lang:normalize' ? 'normalize' : callee === 'lang:centered' ? 'centered' : undefined;
  if (kind === undefined) return undefined;
  const args = call.args;
  const argument = args[0] === undefined ? undefined : span(args[0]);
  if (!argument) return undefined;
  const end = (n: AST, measure?: MeasureName): ColorFitEnd | undefined => {
    if (!n.range) return undefined;
    const range: SourceRange = [n.range[0], n.range[1]];
    if (
      isCallExpressionNode(n) &&
      measure !== undefined &&
      calledAs(n, bound) === `lang:${measure}` &&
      n.args.length === 1 &&
      n.args[0].hash === args[0].hash
    ) {
      return { value: 'auto', range };
    }
    const v = writtenNumber(n);
    return v === undefined ? undefined : { value: v, range };
  };
  const out: ColorFit = { kind, range: [call.range[0], call.range[1]], argument, inverted };
  if (kind === 'normalize') {
    if (args.length === 1) return { ...out, lo: { value: 'auto' }, hi: { value: 'auto' } };
    if (args.length !== 3) return undefined;
    const lo = end(args[1], '@min');
    const hi = end(args[2], '@max');
    return lo && hi ? { ...out, lo, hi } : undefined;
  }
  if (args.length === 1) return { ...out, center: { value: 0 } };
  if (args.length !== 2) return undefined;
  const center = end(args[1]);
  return center ? { ...out, center } : undefined;
}
