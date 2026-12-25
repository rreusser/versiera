/**
 * Colors as values (D40, ticket 1311): a call of a color function, a string
 * that names a color, and a color picked from several when it runs.
 */

import { serialize } from '../../parser/serialize.js';
import { parseCssColor, parseCssColorTemplate } from '../../color/css.js';
import { fillHole, holeNode, isFormatHole, isLive, isTextHole } from './text.js';
import { describeValue } from './values.js';
import { defaultThemeMap } from '../input.js';
import { colorMapEntry, nearestColorMap } from '../../color/maps.js';
import { bare, writtenIn } from './context.js';
import { arithmetic, make, originOf, pickNode } from './nodes.js';
import type { OrderedProgram } from '../order.js';
import type { Node } from '../ir.js';
import type { Library } from './nodes.js';
import { GRADIENT_SPACES } from '../../color/tree.js';
import { ElaborationError, limitError, typeError } from './errors.js';
import type { CssTemplateChannel } from '../../color/css.js';
import type { Context } from './context.js';
import type { ColorValue, StringValue, TextHole, Value } from './values.js';
import type { ColorFunctionName, ColorTree } from '../color.js';
import { COLOR_FUNCTIONS, COLOR_MESSAGES, grayTree } from '../color.js';
import type { AST, CallExpressionNode } from '../../parser/ast.js';

/** What colors are read with. */
export interface ColorParts {
  value: (ast: AST, ctx: Context) => Value;
  /** A value where one is expected: a collection is read once per member. */
  single: (v: Value, ast: AST, ctx: Context) => Value;
  asScalar: (v: Value, ast: AST, ctx: Context) => Node<object>;
  library: Library;
  /** A node's value when it is the same for the whole plot, and known now. */
  known: (n: Node<object>) => unknown;
  /** The theme's colors, and its map for each role (D63, D64). */
  theme: Partial<Pick<OrderedProgram, 'themeColors' | 'themeMaps'>>;
}

export function createColors({
  value,
  single,
  asScalar,
  library,
  known: knownValue,
  theme,
}: ColorParts) {
  const ix = arithmetic(library);
  /**
   * A call of a color function (D40 C1–C4, ticket 1311): its color, a
   * tree over its number arguments, each elaborated as any number is.
   * `color(s)` is parsed here and stored as it comes back (D40 C4: it is
   * clamped once, when it is drawn); the rest is never folded here.
   */
  const colorCall = (ast: CallExpressionNode, name: ColorFunctionName, ctx: Context): Value => {
    const fn = COLOR_FUNCTIONS[name];
    const args = ast.args.map(a => bare(a));
    const call = writtenIn(ast, ctx);
    const least = fn.args.length - (fn.optional ?? 0);
    if (args.length < least || (!fn.variadic && args.length > fn.args.length)) {
      throw typeError(COLOR_MESSAGES.arity(fn, call), ast, 'wrong-argument-count');
    }
    /** A checked function's placeholder argument where a color is needed. */
    const placeholder: ColorTree<Node<object>> = { op: 'css', rgba: [0, 0, 0, 1], text: '' };
    const num = (k: number): Node<object> => {
      const a = args[k];
      const v = single(value(a, ctx), a, ctx);
      if (v.kind === 'color') {
        throw typeError(
          COLOR_MESSAGES.colorArgument(fn, call, k, writtenIn(a, ctx)),
          ast,
          'color-argument'
        );
      }
      return asScalar(v, a, ctx);
    };
    const cssColor = (v: Extract<Value, { kind: 'string' }>, a: AST) => stringColor(v, a, ctx);
    const col = (k: number): ColorTree<Node<object>> => {
      const a = args[k];
      const v = single(value(a, ctx), a, ctx);
      if (v.kind === 'color') return v.tree;
      // A string where a color is required is that CSS color (ticket 2475).
      if (v.kind === 'string') return cssColor(v, a);
      // A real number where a color is required is a gray (ticket 2476).
      if (v.kind === 'scalar') return grayTree(asScalar(v, a, ctx));
      throw typeError(
        COLOR_MESSAGES.notAColor(call, k, writtenIn(a, ctx), describeValue(v)),
        ast,
        'color-argument'
      );
    };
    const tree = ((): ColorTree<Node<object>> => {
      switch (name) {
        case 'color': {
          const a = args[0];
          const v = single(value(a, ctx), a, ctx);
          if (v.kind !== 'string') {
            if (ctx.dry && v.kind === 'scalar') return placeholder;
            throw typeError(COLOR_MESSAGES.notAString(call), ast, 'color-argument');
          }
          // D52 §6: a placeholder's text is a number, so a string with
          // one is the channel function its text spells (ticket 1985).
          return cssColor(v, a);
        }
        case 'themeColor':
          return themeColorTree(num(0), ast, ctx);
        case 'colormap': {
          // D64 M1: the map's name folds when the plan is made; with none
          // it is the theme's sequential map.
          const t = num(0);
          if (args.length === 1) return { op: 'map', map: themeMap('sequential'), t };
          const a = args[1];
          const v = single(value(a, ctx), a, ctx);
          if (v.kind !== 'string') {
            if (ctx.dry && v.kind === 'scalar') return { op: 'map', map: 'viridis', t };
            throw typeError(
              COLOR_MESSAGES.mapNotAString(call, writtenIn(a, ctx)),
              a,
              'color-argument'
            );
          }
          if (isLive(v)) throw limitError('editable-string-use', a.range);
          // A name chosen when it runs is one of the texts it may be
          // (ticket 2545). A number in one spells no map's name.
          return perText(v, a, ctx, s => {
            const text = s.parts.join('');
            const known = s.holes.length === 0 ? colorMapEntry(text) : undefined;
            if (known) return { op: 'map', map: known.name, t };
            const written = v.holes.some(isTextHole) ? `'${text}'` : writtenIn(a, ctx);
            throw new ElaborationError(
              COLOR_MESSAGES.unknownMap(
                call,
                written,
                s.holes.length === 0 ? nearestColorMap(text) : undefined
              ),
              a.range,
              'resolve',
              'unknown-color-map'
            );
          });
        }
        case 'rgb':
        case 'hsl':
        case 'oklch': {
          const channels = [num(0), num(1), num(2)] as const;
          return args.length === 4 ? { op: name, channels, alpha: num(3) } : { op: name, channels };
        }
        case 'interpolateOklab':
        case 'interpolateSRGB':
        case 'interpolateLinear': {
          const a = col(0);
          const b = col(1);
          return { op: name, a, b, t: num(2) };
        }
        case 'gradient': {
          // The space is a constant string naming one of three (D40 C3).
          const a = args[0];
          const v = single(value(a, ctx), a, ctx);
          if (v.kind === 'string' && isLive(v)) throw limitError('editable-string-use', a.range);
          const space = v.kind === 'string' && v.holes.length === 0 ? v.parts.join('') : null;
          const known = GRADIENT_SPACES.find(s => s === space);
          if (!known && !(ctx.dry && v.kind === 'scalar')) {
            throw typeError(
              COLOR_MESSAGES.gradientSpace(call, writtenIn(a, ctx)),
              a,
              'color-argument'
            );
          }
          const t = num(1);
          const stops = args.slice(2).map((_, k) => col(k + 2));
          return { op: 'gradient', space: known ?? 'oklab', stops, t };
        }
        case 'withAlpha': {
          const color = col(0);
          return { op: 'withAlpha', color, alpha: num(1) };
        }
        case 'lighten':
        case 'darken': {
          const color = col(0);
          return { op: name, color, amount: num(1) };
        }
        case 'fallback': {
          const color = col(0);
          return { op: 'fallback', color, otherwise: col(1) };
        }
        default:
          if (fn.style) {
            // An Arb phase style of a complex value w (ticket 2236): its
            // phase in turns, and a lightness given or Arb's
            // 1 - 1 / (1 + |w|^0.2).
            const w = num(0);
            const b = ix(ast, ctx);
            const t = b.over(b.call('arg', w), b.num(2 * Math.PI));
            const l =
              args.length === 2
                ? num(1)
                : b.plus(
                    b.num(1),
                    b.neg(b.over(b.num(1), b.plus(b.num(1), b.pow(b.call('abs', w), b.num(0.2)))))
                  );
            return { op: 'phaseStyle', style: fn.style, t, l };
          }
          throw new Error(`elaborate: no color function ${name}`);
      }
    })();
    return { kind: 'color', tree };
  };

  /** The theme's map for a role (D64 M2): as given, else the `default` theme's. */
  const themeMap = (role: 'sequential' | 'diverging' | 'cyclic'): string =>
    theme.themeMaps?.[role] ?? defaultThemeMap(role, 'light');

  /**
   * `themeColor(n)` (D63 S4): color n of the theme's cycle, from 0,
   * wrapping around. A constant n is that color, as written in the
   * theme; one known only when it runs picks each channel.
   */
  const themeColorTree = (
    n: Node<object>,
    ast: CallExpressionNode,
    ctx: Context
  ): ColorTree<Node<object>> => {
    const palette = (theme.themeColors ?? []).flatMap(text => {
      const parsed = parseCssColor(text);
      return parsed.ok ? [{ text, rgba: parsed.rgba }] : [];
    });
    if (palette.length === 0) {
      if (ctx.dry) return { op: 'css', rgba: [0, 0, 0, 1], text: '' };
      throw typeError(
        "themeColor(n) reads the theme's colors, and this plot has none",
        ast,
        'color-argument'
      );
    }
    const count = palette.length;
    const known = ctx.dry ? undefined : knownValue(n);
    if (typeof known === 'number' && Number.isFinite(known)) {
      const k = ((Math.floor(known) % count) + count) % count;
      return { op: 'css', rgba: palette[k].rgba, text: palette[k].text };
    }
    // Known when it runs: m = floor(n) mod count, and each channel picked.
    const { num, plus, times, neg, over, call } = ix(ast, ctx);
    const whole = call('floor', n);
    // `+ 0.5`: a whole number over count is never near a whole number.
    const turns = call('floor', over(plus(whole, num(0.5)), num(count)));
    const m = plus(whole, neg(times(num(count), turns)));
    const pickAll = (c: number) =>
      pickNode(
        m,
        palette.map(p => num(p.rgba[c])),
        ast,
        ctx
      );
    const channels = [pickAll(0), pickAll(1), pickAll(2)] as const;
    return palette.every(p => p.rgba[3] === 1)
      ? { op: 'rgb', channels }
      : { op: 'rgb', channels, alpha: pickAll(3) };
  };

  /**
   * A string read as `color(s)` (D40 C2): its CSS color, or, with
   * `${…}` holes, the channel function its text spells (ticket 1985).
   * Also a string wherever a color is required (ticket 2475).
   */
  const stringColor = (
    v: Extract<Value, { kind: 'string' }>,
    a: AST,
    ctx: Context
  ): ColorTree<Node<object>> => {
    if (isLive(v)) throw limitError('editable-string-use', a.range);
    if (v.holes.some(isTextHole)) return perText(v, a, ctx, s => stringColor(s, a, ctx));
    if (v.holes.some(isFormatHole)) throw limitError('formatted-string-use', a.range);
    if (v.holes.length > 0) return colorTemplate(v.parts, v.holes.map(holeNode), a, ctx);
    const text = v.parts.join('');
    const parsed = parseCssColor(text);
    if (!parsed.ok) throw typeError(parsed.message, a, 'color-argument');
    return { op: 'css', rgba: parsed.rgba, text };
  };

  /**
   * The color `of` makes from a string, for each text the string may be
   * when it runs (tickets 2539, 2545), and the one its text hole says.
   */
  const perText = (
    v: StringValue,
    a: AST,
    ctx: Context,
    of: (s: StringValue) => ColorTree<Node<object>>
  ): ColorTree<Node<object>> => {
    const k = v.holes.findIndex(isTextHole);
    if (k < 0) return of(v);
    const h = v.holes[k] as TextHole;
    const { at, strings } = v.oneOf ?? {
      at: h.at,
      strings: h.of.map(text => fillHole(v, k, text)),
    };
    const colors = strings.map(s => ({ kind: 'color' as const, tree: perText(s, a, ctx, of) }));
    return pickColor(at, colors, a, ctx).tree;
  };

  /**
   * `color('hsl(${h} 50% 50%)')` (ticket 1985): when every placeholder
   * is a whole channel or the alpha of a CSS notation that has a channel
   * function, that function, `hsl(h, 0.5, 0.5)`, with CSS's units
   * converted (`parseCssColorTemplate`). Any other placeholder is the
   * limit `color-string-placeholder`; a string with no meaning at any
   * value is the parser's `type` error.
   */
  const colorTemplate = (
    parts: readonly string[],
    holes: readonly Node<object>[],
    a: AST,
    ctx: Context
  ): ColorTree<Node<object>> => {
    const read = parseCssColorTemplate(parts);
    if (!read.ok) {
      if ('limit' in read) throw limitError('color-string-placeholder', a.range, read.limit);
      throw typeError(read.message, a, 'color-argument');
    }
    const { num, times, call } = ix(a, ctx);
    const leaf = (c: CssTemplateChannel): Node<object> => {
      if ('value' in c) return num(c.value);
      const scaled = c.scale === 1 ? holes[c.hole] : times(num(c.scale), holes[c.hole]);
      if (!c.clamp) return scaled;
      const low = call('max', scaled, num(c.clamp[0]));
      return Number.isFinite(c.clamp[1]) ? call('min', low, num(c.clamp[1])) : low;
    };
    const channels = [
      leaf(read.channels[0]),
      leaf(read.channels[1]),
      leaf(read.channels[2]),
    ] as const;
    return read.alpha
      ? { op: read.fn, channels, alpha: leaf(read.alpha) }
      : { op: read.fn, channels };
  };

  /**
   * Color `i` of `colors` (ticket 2539): each channel picked where every
   * one is a constant, else a chain of `if`s. No color where `i` is none
   * of them, as `pick` gives `NaN`.
   */
  const pickColor = (
    i: Node<object>,
    colors: readonly ColorValue[],
    ast: AST,
    ctx: Context
  ): ColorValue => {
    const { num } = ix(ast, ctx);
    const rgba = colors.flatMap(c => (c.tree.op === 'css' ? [c.tree.rgba] : []));
    if (rgba.length === colors.length) {
      const channel = (c: number) =>
        pickNode(
          i,
          rgba.map(p => num(p[c])),
          ast,
          ctx
        );
      const channels = [channel(0), channel(1), channel(2)] as const;
      const opaque = rgba.every(p => p[3] === 1);
      return {
        kind: 'color',
        tree: opaque ? { op: 'rgb', channels } : { op: 'rgb', channels, alpha: channel(3) },
      };
    }
    const text = serialize(bare(ast));
    const isAt = (j: number, otherwise: number) =>
      pickNode(
        make({ op: 'compare', cmp: '==', left: i, right: num(j) }, originOf(ctx, ast), ctx.alloc),
        [num(otherwise), num(1)],
        ast,
        ctx
      );
    const last = colors.length - 1;
    let tree: ColorTree<Node<object>> = {
      op: 'if',
      no: colors[last].tree,
      yes: colors[last].tree,
      t: isAt(last, NaN),
      text,
    };
    for (let j = last - 1; j >= 0; j--) {
      tree = { op: 'if', no: tree, yes: colors[j].tree, t: isAt(j, 0), text };
    }
    return { kind: 'color', tree };
  };

  return { colorCall, themeMap, stringColor, pickColor };
}
