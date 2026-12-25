/**
 * Fitted calls (D40 C11, D65, ticket 1982): `normalize`, `centered`, `@min`
 * and `@max`, and the numbers the viewer measures for a drawing. A display
 * cell's are collected in its pass (`DisplayFits`), and are its drawing's
 * once `commit` says its statement is built.
 */

import { limitError, typeError } from './errors.js';
import { isCallExpressionNode } from '../../parser/ast.js';
import { fitSymbolId } from '../symbols.js';
import { children, walkNodes } from '../ir.js';
import { bare, callText } from './context.js';
import { arithmetic, literal, make, originOf } from './nodes.js';
import type { Value } from './values.js';
import type { Library } from './nodes.js';
import type { FitFunctionName, MeasureName } from '../fit.js';
import type { FitEnd, Symbol as SymbolDef, SymbolId, SymbolTable } from '../symbols.js';
import type { FitCall, Node } from '../ir.js';
import {
  FIT_MESSAGES,
  FIT_START,
  MAX_FITS,
  MEASURES,
  isMeasureName,
  writtenNumber,
} from '../fit.js';
import type { Context, DisplayFits, FitEntry } from './context.js';
import type { AST, CallExpressionNode } from '../../parser/ast.js';

/** What fits are read with. */
export interface FitParts {
  value: (ast: AST, ctx: Context) => Value;
  /** A value where one is expected: a collection is read once per member. */
  single: (v: Value, ast: AST, ctx: Context) => Value;
  asScalar: (v: Value, ast: AST, ctx: Context) => Node<object>;
  library: Library;
  symbols: Pick<SymbolTable, 'get'>;
  /** Adds the symbol of a number the viewer writes, or of one written in place. */
  declare: (symbol: SymbolDef) => void;
}

export function createFits({ value, single, asScalar, library, symbols, declare }: FitParts) {
  const ix = arithmetic(library);
  const elab = (ast: AST, ctx: Context) => asScalar(value(ast, ctx), ast, ctx);
  /** Each drawing's fits, committed once a display statement is built. */
  const fitsOf = new Map<string, FitEntry[]>();

  /** Keys a call with a pinned end and no source range by itself (ticket 2060). */
  let unplacedFits = 0;

  /**
   * The drawing's fit with `key`, made when it has none: its place in the
   * drawing's list, a symbol for each of `ends` the viewer writes, and one
   * for each number in `pins` (ticket 2060). One that measures counts
   * towards `MAX_FITS`.
   */
  const fitEntry = (
    key: string,
    ends: readonly ('lo' | 'hi' | 'm')[],
    pins: { lo?: number; hi?: number; c?: number },
    ast: AST,
    scratch: DisplayFits
  ): FitEntry => {
    const all = [...(fitsOf.get(scratch.owner) ?? []), ...scratch.added];
    const known = all.find(e => e.key === key);
    if (known) return known;
    if (ends.length > 0 && all.filter(e => e.fitted).length >= MAX_FITS) {
      throw limitError('fit-count', ast.range);
    }
    const index = all.length;
    const symbol = (end: FitEnd, v?: number): SymbolId => {
      const id = fitSymbolId(scratch.owner, index, end);
      declare({
        kind: 'fit',
        id,
        name: `fit_${index}_${end}`,
        cellId: scratch.owner,
        index,
        end,
        ...(v !== undefined ? { value: v } : {}),
      });
      return id;
    };
    const entry: FitEntry = {
      key,
      index,
      fitted: ends.length > 0,
      symbols: Object.fromEntries(ends.map(end => [end, symbol(end)])),
      pinned: {},
    };
    for (const end of ['lo', 'hi', 'c'] as const) {
      const v = pins[end];
      if (v !== undefined) entry.pinned[end] = symbol(end, v);
    }
    scratch.added.push(entry);
    return entry;
  };

  /** What every call says of itself in the drawing's fits: its argument's text, its own, and where. */
  const fitPlace = (ast: CallExpressionNode, ctx: Context) => ({
    text: callText(bare(ast.args[0]), ctx),
    call: callText(ast, ctx),
    ...(ast.range && !ctx.inlinedFrom ? { range: ast.range } : {}),
  });

  /**
   * The range of `argument`, `ast`'s first argument, over the samples the
   * drawing shows (D65 F1): one measurement per expression, by hash (F6),
   * whatever reads it.
   */
  const measured = (
    argument: Node<object>,
    ast: CallExpressionNode,
    ctx: Context,
    scratch: DisplayFits,
    scales = false
  ): FitEntry => {
    const entry = fitEntry(`range|${argument.hash}`, ['lo', 'hi'], {}, ast, scratch);
    const { calls } = scratch;
    const known = calls.get(entry.index) ?? {
      index: entry.index,
      kind: 'normalize' as const,
      argument,
      lo: 'auto' as const,
      hi: 'auto' as const,
      symbols: entry.symbols,
      ...fitPlace(ast, ctx),
    };
    calls.set(entry.index, scales ? { ...known, scales: true } : known);
    return entry;
  };

  /**
   * `@min(v)` or `@max(v)` (D65 F1): the fit symbol the viewer writes once
   * it has measured `v`, with the argument's hash. `resolve` binds the
   * names in a drawing's display expressions only. While a function's body
   * is checked with placeholder arguments it is its starting value.
   */
  const measure = (
    ast: CallExpressionNode,
    name: MeasureName,
    ctx: Context
  ): { node: Node<object>; of?: string } => {
    if (ast.args.length !== 1)
      throw typeError(FIT_MESSAGES.measureArgs(name), ast, 'measured-range');
    const end = MEASURES[name];
    if (!ctx.dry && ctx.fitArg) throw limitError('fit-nested', ast.range);
    const argument = elab(bare(ast.args[0]), { ...ctx, fitArg: true });
    const scratch = ctx.pass.fits;
    if (ctx.dry || !scratch) return { node: literal(FIT_START[end], ast, ctx) };
    const symbol = measured(argument, ast, ctx, scratch).symbols[end] as SymbolId;
    return {
      node: make({ op: 'ref', symbol }, originOf(ctx, ast), ctx.alloc),
      of: argument.hash,
    };
  };

  /** Whether a number reads what the viewer measures. */
  const readsMeasured = (root: Node<object>): boolean => {
    let found = false;
    walkNodes(root, n => {
      if (found) return undefined;
      if (n.op !== 'ref') return children(n);
      const s = symbols.get(n.symbol);
      found = s.kind === 'fit' && s.value === undefined;
      return undefined;
    });
    return found;
  };

  /**
   * `normalize(v)`, `normalize(v, lo, hi)`, `centered(v)`, `centered(v,
   * c)` (D65 F2, D40 C11): lowered to the arithmetic it stands for.
   * `normalize(v)` is `normalize(v, @min(v), @max(v))`, so it reads the
   * range of `v` that `@min(v)` reads. A call that measures nothing is
   * plain arithmetic, legal anywhere; any other belongs to the drawing
   * whose display expression it is in.
   *
   * In a display expression each call is registered in the drawing's fits,
   * for the legend and an editor's controls. An end or center that is a
   * number as written (`-2`, `writtenNumber`) is *pinned* (ticket 2060, D40
   * C6): a fit symbol with the number as its `value`, read in place of the
   * number, so the number lives in a slot and editing it changes no
   * shader's text. A call with a pinned end is registered by where it is
   * written (its range), never merged with another by the number, so the
   * plan's shape does not follow a value.
   */
  const fitCall = (ast: CallExpressionNode, name: FitFunctionName, ctx: Context): Value => {
    const args = ast.args.map(a => bare(a));
    const call = callText(ast, ctx);
    if (name === 'normalize') {
      if (args.length !== 1 && args.length !== 3) {
        throw typeError(FIT_MESSAGES.normalizeArity(call), ast, 'wrong-argument-count');
      }
    } else if (args.length !== 1 && args.length !== 2) {
      throw typeError(FIT_MESSAGES.centeredArgs(call), ast, 'measured-range');
    }
    /** Argument `k`, a number: `of` when it is the `end` of the range of an expression, by its hash. */
    const number = (k: number, end?: 'lo' | 'hi'): { node: Node<object>; of?: string } => {
      const a = args[k];
      if (isCallExpressionNode(a)) {
        const symbol = ctx.cell.bindings.get(a.callee);
        const s = symbol ? symbols.get(symbol) : undefined;
        if (s?.kind === 'language-function' && isMeasureName(s.name)) {
          const m = measure(a, s.name, ctx);
          return MEASURES[s.name] === end ? m : { node: m.node };
        }
      }
      const v = single(value(a, ctx), a, ctx);
      if (v.kind === 'string') {
        if (ctx.dry) return { node: literal(0, a, ctx) };
        if (end === undefined)
          throw typeError(FIT_MESSAGES.centeredArgs(call), ast, 'measured-range');
        throw typeError(
          v.holes.length === 0 && v.parts.join('') === 'auto'
            ? FIT_MESSAGES.auto(call, callText(args[0], ctx), end)
            : FIT_MESSAGES.badEnd(call, callText(a, ctx)),
          ast,
          'measured-range'
        );
      }
      return { node: asScalar(v, a, ctx) };
    };
    const fitted = args.length === 1 || name === 'centered';
    if (fitted && !ctx.dry) {
      if (!ctx.pass.fits) throw limitError('fit-outside-display', ast.range);
      if (ctx.fitArg) throw limitError('fit-nested', ast.range);
    }
    const argument = elab(args[0], fitted ? { ...ctx, fitArg: true } : ctx);
    const { num, plus, neg, times, over } = ix(ast, ctx);
    const ref = (symbol: SymbolId) => make({ op: 'ref', symbol }, originOf(ctx, ast), ctx.alloc);
    const minus = (a: Node<object>, b: Node<object>) => plus(a, neg(b));
    const scaled = (lo: Node<object>, hi: Node<object>): Value => ({
      kind: 'scalar',
      node: over(minus(argument, lo), minus(hi, lo)),
    });
    // Registering: a display cell's call, not one checked dry.
    const scratch = ctx.dry ? undefined : ctx.pass.fits;
    const register = (entry: FitEntry, record: Partial<FitCall<object>>) => {
      if (!scratch || scratch.calls.has(entry.index)) return;
      scratch.calls.set(entry.index, {
        index: entry.index,
        kind: name,
        argument,
        symbols: entry.symbols,
        ...fitPlace(ast, ctx),
        ...record,
      });
    };
    /** The number argument `k` is as written, in a display expression: it is pinned. */
    const pinnedAt = (k: number): number | undefined =>
      scratch && args[k] !== undefined ? writtenNumber(args[k]) : undefined;
    const place = () =>
      scratch && ast.range && !ctx.inlinedFrom
        ? `@${scratch.display}:${ast.range[0]}-${ast.range[1]}`
        : `#${unplacedFits++}`;

    if (name === 'centered') {
      const written = args.length === 2 ? number(1).node : undefined;
      if (!scratch) {
        const c = written ?? num(0);
        return {
          kind: 'scalar',
          node: plus(num(0.5), over(minus(argument, c), times(num(2), num(FIT_START.m)))),
        };
      }
      const c = pinnedAt(1);
      const key = `centered|${argument.hash}|${c !== undefined ? place() : (written?.hash ?? '-')}`;
      const entry = fitEntry(key, ['m'], c !== undefined ? { c } : {}, ast, scratch);
      const center = entry.pinned.c !== undefined ? ref(entry.pinned.c) : written;
      register(entry, { ...(center !== undefined ? { center } : {}), scales: true });
      const M = ref(entry.symbols.m as SymbolId);
      return {
        kind: 'scalar',
        node: plus(num(0.5), over(minus(argument, center ?? num(0)), times(num(2), M))),
      };
    }

    if (args.length === 1) {
      if (!scratch) return scaled(num(FIT_START.lo), num(FIT_START.hi));
      const { lo, hi } = measured(argument, ast, ctx, scratch, true).symbols;
      return scaled(ref(lo as SymbolId), ref(hi as SymbolId));
    }
    let lo = number(1, 'lo');
    let hi = number(2, 'hi');
    if (!scratch) return scaled(lo.node, hi.node);
    const own = { lo: lo.of === argument.hash, hi: hi.of === argument.hash };
    if (own.lo && own.hi) {
      // `normalize(v)` written out: the same one fit.
      measured(argument, ast, ctx, scratch, true);
      return scaled(lo.node, hi.node);
    }
    const pins = { lo: pinnedAt(1), hi: pinnedAt(2) };
    const at = pins.lo !== undefined || pins.hi !== undefined ? place() : '';
    const endKey = (end: 'lo' | 'hi', n: Node<object>) => (pins[end] !== undefined ? at : n.hash);
    const entry = fitEntry(
      ['normalize', argument.hash, endKey('lo', lo.node), endKey('hi', hi.node)].join('|'),
      [],
      pins,
      ast,
      scratch
    );
    // A pinned end is read through its symbol, in the record too.
    if (entry.pinned.lo !== undefined) lo = { node: ref(entry.pinned.lo) };
    if (entry.pinned.hi !== undefined) hi = { node: ref(entry.pinned.hi) };
    // An end measured over `v` itself is the range's own symbol; the range
    // pass writes it on the GPU, where no arithmetic on it is known yet.
    const range = own.lo || own.hi ? measured(argument, ast, ctx, scratch) : undefined;
    const other = (end: 'lo' | 'hi', n: Node<object>) => !own[end] && readsMeasured(n);
    register(entry, {
      lo: own.lo ? 'auto' : lo.node,
      hi: own.hi ? 'auto' : hi.node,
      symbols: {
        ...(own.lo ? { lo: range?.symbols.lo } : {}),
        ...(own.hi ? { hi: range?.symbols.hi } : {}),
      },
      ...(range ? { of: range.index } : {}),
      ...(other('lo', lo.node) || other('hi', hi.node) ? {} : { scales: true as const }),
    });
    return scaled(lo.node, hi.node);
  };

  /** A display cell's statement is built: its fits are its drawing's, and its calls the statement's. */
  const commit = ({ owner, added, calls }: DisplayFits): FitCall<object>[] => {
    fitsOf.set(owner, [...(fitsOf.get(owner) ?? []), ...added]);
    return [...calls.values()].sort((a, b) => a.index - b.index);
  };

  return { fitCall, measure, commit };
}
