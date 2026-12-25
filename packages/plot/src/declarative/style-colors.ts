/**
 * A style color is an expression at the plot level (D62 T2). A value of
 * a `color` key, and each item of `line-colors`, is a CSS color, read
 * first as a cell's color is (D40 C2), or an expression of the
 * registry's constants and the host value `@colorScheme`, folded here with
 * the plot's compiler to one color. `colorScheme` is a constant of the
 * fold, so `if(@colorScheme == 'dark', 'white', 'black')` is the one color
 * the scheme picks; a change of scheme folds again.
 *
 * That is math, so it is done here, not in `theme.ts`, whose check has
 * no registry (as `grid-step.ts` folds a grid step).
 */

import {
  type CompileContext,
  HOST_NAMES,
  foldConstantColor,
  foldConstantMap,
  limitMessage,
  movedSystemName,
} from '@versiera/core/analysis';
import { COLOR_MAPS, nearestColorMap } from '@versiera/core/color';
import { cssColor, parseColor } from './display.js';
import {
  STYLE_SCHEMA,
  schemeColor,
  type ColorScheme,
  type PlotStyle,
  type StyleOverrides,
  type StyleProblem,
} from './theme.js';

/** One folded color, or why the text is no color here. */
type Folded = { ok: true; css: string } | { ok: false; problem: Omit<StyleProblem, 'path'> };

/** Folds, by scheme, key and text, so a set that changes nothing folds nothing. */
export type StyleColorCache = Map<string, Folded>;

/** The keys of type `color`. */
const COLOR_KEYS = (Object.keys(STYLE_SCHEMA) as (keyof PlotStyle)[]).filter(
  k => STYLE_SCHEMA[k].type === 'color'
);

/** The keys of type `colormap` (D64 M3). */
const MAP_KEYS = (Object.keys(STYLE_SCHEMA) as (keyof PlotStyle)[]).filter(
  k => STYLE_SCHEMA[k].type === 'colormap'
);

const isMapName = (text: string) => COLOR_MAPS.some(m => m.name === text);

/**
 * A style's map (D64 M3): a map's name, read first, or an expression of
 * constants and `@colorScheme` folded to one, as `colormap`'s second
 * argument is.
 */
function foldMap(
  text: string,
  key: string,
  scheme: ColorScheme,
  context: CompileContext,
  cache: StyleColorCache
): Folded {
  const t = text.trim();
  if (isMapName(t)) return { ok: true, css: t };
  const picked = schemeColor(t, scheme);
  if (picked !== t && isMapName(picked)) return { ok: true, css: picked };
  if (/^[A-Za-z]+$/.test(t)) {
    const near = nearestColorMap(t);
    return {
      ok: false,
      problem: { message: `'${t}' is not a color map${near ? `; did you mean '${near}'?` : ''}` },
    };
  }
  const id = `${scheme}\u0000${key}\u0000${t}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const r = foldConstantMap(t, context, scheme);
  const out: Folded = r.ok
    ? { ok: true, css: r.name }
    : r.why === 'free'
      ? { ok: false, problem: freeProblem(r.names[0]) }
      : { ok: false, problem: { message: r.why === 'error' ? r.message : `\`${t}\` is no map` } };
  cache.set(id, out);
  return out;
}

const isHost = (name: string): boolean =>
  name.startsWith('@') && (HOST_NAMES as readonly string[]).includes(name.slice(1));

/** Why a name is not in a style color's scope (D16, D62 T2). */
function freeProblem(name: string): Omit<StyleProblem, 'path'> {
  if (name === 'theme') {
    return {
      message:
        "`theme` is not defined here: the plot's color scheme is `@colorScheme`, 'light' or 'dark' " +
        "(`if(@colorScheme == 'dark', <dark>, <light>)`)",
    };
  }
  const moved = movedSystemName(name);
  if (moved) {
    return { message: `\`${name}\` is not defined; the system's ${name} is written \`${moved}\`` };
  }
  if (isHost(name)) {
    return { message: limitMessage('view-host-value', `\`${name}\``), limit: 'view-host-value' };
  }
  return {
    message:
      `\`${name}\` is not defined here: a style color is a CSS color, or an expression of ` +
      'constants and `@colorScheme`',
  };
}

function foldOne(
  text: string,
  key: string,
  scheme: ColorScheme,
  context: CompileContext,
  cache: StyleColorCache
): Folded {
  // A CSS color is read first (D40 C2); a conditional as the built-in
  // themes write it resolves without math.
  if (parseColor(text)) return { ok: true, css: text };
  const picked = schemeColor(text, scheme);
  if (picked !== text && parseColor(picked)) return { ok: true, css: picked };
  const id = `${scheme}\u0000${key}\u0000${text}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const r = foldConstantColor(text, context, key, scheme);
  let out: Folded;
  if (r.ok) out = { ok: true, css: cssColor(r.rgba) };
  else {
    switch (r.why) {
      case 'free':
        out = { ok: false, problem: freeProblem(r.names[0]) };
        break;
      case 'value':
        out = { ok: false, problem: freeProblem('@value') };
        break;
      case 'fit':
        out = {
          ok: false,
          problem: { message: `\`${r.call}\` has nothing to fit: a style color has no samples` },
        };
        break;
      case 'undefined':
        out = {
          ok: false,
          problem: { message: `\`${text}\` is not a color: one of its numbers is not finite` },
        };
        break;
      case 'error':
        out = { ok: false, problem: { message: r.message, phase: 'type' } };
        break;
    }
  }
  cache.set(id, out);
  return out;
}

/**
 * Fold every color of checked style overrides for `scheme`: each `color`
 * key, each item of `line-colors`, and each map (D64 M3) to its name. A color that does not fold is a
 * problem at its path under `style` and is left out (an item of
 * `line-colors` alone), so the value below it in the cascade applies.
 * The input is not changed.
 */
export function foldStyleColors(
  style: StyleOverrides,
  scheme: ColorScheme,
  context: CompileContext,
  cache: StyleColorCache = new Map()
): { style: StyleOverrides; problems: StyleProblem[] } {
  const out = structuredClone(style) as Record<string, unknown>;
  const problems: StyleProblem[] = [];
  for (const key of COLOR_KEYS) {
    const text = out[key];
    if (typeof text !== 'string') continue;
    const r = foldOne(text, key, scheme, context, cache);
    if (r.ok) out[key] = r.css;
    else {
      problems.push({ path: [key], ...r.problem });
      delete out[key];
    }
  }
  for (const key of MAP_KEYS) {
    const text = out[key];
    if (typeof text !== 'string') continue;
    const r = foldMap(text, key, scheme, context, cache);
    if (r.ok) out[key] = r.css;
    else {
      problems.push({ path: [key], ...r.problem });
      delete out[key];
    }
  }
  const list = out['line-colors'];
  if (Array.isArray(list)) {
    const kept: string[] = [];
    list.forEach((text: string, k) => {
      const r = foldOne(text, 'line-colors', scheme, context, cache);
      if (r.ok) kept.push(r.css);
      else problems.push({ path: ['line-colors', k], ...r.problem });
    });
    if (kept.length > 0) out['line-colors'] = kept;
    else delete out['line-colors'];
  }
  return { style: out as StyleOverrides, problems };
}
