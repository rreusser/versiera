/**
 * Plot style and themes (ticket 0312; D62). A `PlotStyle` is every
 * visual property the plot draws that a cell does not set itself:
 * background, major and minor grid, axis lines, frame, ticks, tick
 * labels and the default colors of lines.
 *
 * A style is one flat object of kebab-case keys (D47, ticket 1106).
 * Overrides merge over the default key by key, like a stylesheet: the
 * `default` theme ▷ the host's `style` option ▷ the definition's `style`.
 *
 * A theme is a named table of style values (D62 T1), plain data. The
 * `default` theme's colors are conditionals on the host value
 * `@colorScheme` (`if(@colorScheme == 'dark', <dark>, <light>)`), so light
 * and dark are a value, not structure (D62 T3); the four cover themes
 * write plain colors and draw the same in both schemes. A definition
 * does not name its theme: the editor's picker writes a theme's values
 * into the definition's `style`, where they are edited like any other
 * (the owner, 2026-12-19).
 *
 * Every property reaches the GPU as data (uniforms, vertex data, the
 * clear color), so changing any of them builds no shader or pipeline.
 */

import type { LimitId } from '@versiera/core/analysis';
import { parseCssColor } from '@versiera/core/color';
import type { ThemeValues } from '@versiera/core/analysis';
import { KIND_TYPES, parseColor, type DisplayValue } from './display.js';
import { didYouMean } from './schema.js';
import { LABEL_SIZE, PROPERTY_SPEC, type PropertySpec, type StyleEntry } from './properties.js';

/** Light or dark (D62 T0): the host value `@colorScheme`, as CSS names it. */
export type ColorScheme = 'light' | 'dark';
/** What `Plot.create({ colorScheme })` and `plot.setColorScheme` accept: `auto` follows `prefers-color-scheme`. */
export type ColorSchemeSetting = ColorScheme | 'auto';
/** The built-in themes (D62 T5). */
export type ThemeName = 'default' | 'topology' | 'calculus' | 'geometry' | 'fourier';

/** A grid step as written (ticket 1386): a number, an expression of constants, or null (automatic). */
export type GridStep = number | string | null;

/** A style value as a key's `type` takes it. */
type StyleValueOf<T> = T extends 'color' | 'string' | 'colormap'
  ? string
  : T extends 'number'
    ? number
    : T extends 'boolean'
      ? boolean
      : T extends 'colors'
        ? string[]
        : T extends 'step'
          ? GridStep
          : never;

/**
 * The plot's style, one flat object (D47 N1, N3; ticket 1106): every key
 * is what a definition's `style` writes, typed from the specification
 * (`PROPERTY_SPEC`, ticket 2103), where each is described. Colors are CSS
 * colors, as a cell's colors are; widths and lengths are CSS pixels.
 */
export type PlotStyle = { [E in StyleEntry as E['name']]: StyleValueOf<E['type']> };

/** Any subset of a style. */
export type StyleOverride = Partial<PlotStyle>;

/**
 * Style overrides, a host's or a definition's: any subset of a style. A
 * color may be an expression (D62 T2) until the plot folds it.
 */
export type StyleOverrides = StyleOverride;

export type RGBA = [number, number, number, number];

/** A line as the renderers take it. */
export interface ResolvedLine {
  color: RGBA;
  width: number;
  visible: boolean;
}

/** A style with colors parsed and grouped by what they draw, as the renderers take it. */
export interface ResolvedStyle {
  background: RGBA;
  /** The theme's ink, a polygon's outline (D68 L4). */
  foreground: RGBA;
  /** The `text-scale` in effect; `labels.size` already has it applied. */
  textScale: number;
  grid: {
    major: ResolvedLine;
    minor: ResolvedLine & { subdivisions: number };
    /** Folded steps; null is the automatic ladder (ticket 1386). */
    step: { x: number | null; y: number | null };
    /** Ticket 1412. */
    fade: boolean;
  };
  axis: ResolvedLine;
  frame: ResolvedLine;
  ticks: ResolvedLine & { length: number };
  /** `size` is the label size times `text-scale`: the CSS pixels drawn. */
  labels: { color: RGBA; size: number; visible: boolean; halo: { color: RGBA; width: number } };
  /** The label `display.readout` shows (ticket 2315); `size` as drawn. */
  readout: { color: RGBA; background: RGBA; size: number };
  /** As written: the plot decides whether they draw and with what names. */
  axisLabels: { x: string; y: string; visible: boolean };
  /** `line-colors`; they stay strings: they become a drawing's color property. */
  lineColors: readonly string[];
}

/**
 * Tick and legend labels, CSS pixels at `text-scale` 1: the plot's step of
 * the type scale (ticket 0451, docs/conventions.md "Type scale").
 */
export const PLOT_LABEL_SIZE = LABEL_SIZE;

/** The style keys every theme sets (D62 T1): those whose declared default is the theme's. */
export type ThemeKey = Extract<StyleEntry, { defaultRule: string }>['name'] &
  Exclude<StyleEntry['name'], Extract<StyleEntry, { default: unknown }>['name']>;

/** A theme: a value, as written, for each key of `THEME_KEYS` (D62 T1). */
export type Theme = Readonly<Pick<PlotStyle, ThemeKey>>;

/** One color of the `default` theme: dark's and light's, as the conditional of D62 T3 writes them. */
interface SchemeColor {
  dark: string;
  light: string;
}

/**
 * The `default` theme's colors, today's light and dark tables (ticket
 * 0312), each the pair a conditional on `@colorScheme` picks between.
 */
const DEFAULT_PAIRS: Readonly<Record<Exclude<ThemeKey, 'line-colors'>, SchemeColor>> & {
  'line-colors': readonly SchemeColor[];
} = {
  background: { dark: '#16181d', light: '#ffffff' },
  foreground: { dark: '#c3c7cf', light: '#454545' },
  'grid-major-color': { dark: '#ffffff2e', light: '#0000002e' },
  'grid-minor-color': { dark: '#ffffff12', light: '#00000014' },
  'axis-color': { dark: '#ffffff80', light: '#00000073' },
  'frame-color': { dark: '#a3a8b3', light: '#454545' },
  'tick-color': { dark: '#a3a8b3', light: '#454545' },
  'label-color': { dark: '#c3c7cf', light: '#454545' },
  'label-halo-color': { dark: '#16181d', light: '#ffffff' },
  'readout-color': { dark: '#c3c7cf', light: '#454545' },
  'readout-background-color': { dark: '#16181d', light: '#ffffff' },
  // Light's color 1 is the declared `line-color` default, so a one-curve
  // plot looks as it did before themes. Dark's are saturated and
  // mid-light, not pastel: they must read on the dark background and
  // also over a complex field, which is light in both schemes.
  'line-colors': [
    { dark: '#3b8fe6', light: '#1f77b4' },
    { dark: '#ef4b4b', light: '#d62728' },
    { dark: '#26a862', light: '#2ca02c' },
    { dark: '#9c6bf0', light: '#9467bd' },
    { dark: '#ec8a1c', light: '#d97400' },
    { dark: '#14a8b8', light: '#17a2b8' },
  ],
  // D64 M3. glacier starts light, as the light page does; viridis
  // starts dark, as the dark page does.
  'colormap-sequential': { dark: 'viridis', light: 'glacier' },
  'colormap-diverging': { dark: 'frostfire', light: 'frostfireLight' },
  'colormap-cyclic': { dark: 'wheel', light: 'wheel' },
};

/** The conditional of D62 T3: `if(@colorScheme == 'dark', '<dark>', '<light>')`; one value when both are. */
function conditional(c: SchemeColor): string {
  if (c.dark === c.light) return c.dark;
  return `if(@colorScheme == 'dark', '${c.dark}', '${c.light}')`;
}

const CONDITIONAL = /^if\(@colorScheme == 'dark', '([^']+)', '([^']+)'\)$/;

/**
 * The color the scheme picks from a conditional written as
 * `conditional` writes it, or the text itself when it is not one. The
 * plot folds any other expression with math (`style-colors.ts`); this
 * lets the built-in tables resolve without a registry, as the docs and
 * the editor read them.
 */
export function schemeColor(text: string, scheme: ColorScheme): string {
  const m = CONDITIONAL.exec(text);
  return m ? (scheme === 'dark' ? m[1] : m[2]) : text;
}

/** A theme of one look (D62 T5): one ink for the axes, ticks, labels and frame, and its ground under the labels. */
function oneLook(o: {
  ground: string;
  ink: string;
  axis?: string;
  grid?: [major: string, minor: string];
  cycle: readonly string[];
  /** Its maps by role (D64 M3): sequential, diverging, cyclic. */
  maps: [sequential: string, diverging: string, cyclic: string];
}): Theme {
  return {
    background: o.ground,
    foreground: o.ink,
    // A theme changes how the grid looks, never whether it is drawn
    // (ticket 2557): without its own, the ink at the default's alphas.
    'grid-major-color': o.grid?.[0] ?? `${o.ink}2e`,
    'grid-minor-color': o.grid?.[1] ?? `${o.ink}14`,
    'axis-color': o.axis ?? o.ink,
    'frame-color': o.ink,
    'tick-color': o.ink,
    'label-color': o.ink,
    'label-halo-color': o.ground,
    'readout-color': o.ink,
    'readout-background-color': o.ground,
    'line-colors': [...o.cycle],
    'colormap-sequential': o.maps[0],
    'colormap-diverging': o.maps[1],
    'colormap-cyclic': o.maps[2],
  };
}

/**
 * The built-in themes (D62 T5), each a value for every key of T1, as
 * written. Every one passes T1's rules in each scheme (`theme.test.ts`):
 * its axes, ticks and labels contrast with its ground at 3 : 1 or more,
 * and so does each of its six cycle colors, each distinct from the
 * others. On the cover themes' mid-tone grounds that leaves only deep
 * colors for the cycle: the covers' bright yellows and whites read there
 * only with a dark outline, which is a drawing's, not a theme's.
 */
export const THEMES: Readonly<Record<ThemeName, Theme>> = {
  default: {
    ...(Object.fromEntries(
      Object.entries(DEFAULT_PAIRS)
        .filter(([k]) => k !== 'line-colors')
        .map(([k, c]) => [k, conditional(c as SchemeColor)])
    ) as Omit<Theme, 'line-colors'>),
    'line-colors': DEFAULT_PAIRS['line-colors'].map(conditional),
  },
  // Introduction to Topology: an orange ground, red, blue and black.
  topology: oneLook({
    ground: '#f29a2e',
    ink: '#1a1a1a',
    cycle: ['#a3161c', '#1a4f8f', '#1a1a1a', '#1d6638', '#5b2a86', '#0d5c66'],
    maps: ['inferno', 'rdbu', 'wheel'],
  }),
  // Advanced Calculus: a sky-blue ground under red and orange discs.
  calculus: oneLook({
    ground: '#8fc7ea',
    ink: '#1a1a1a',
    cycle: ['#b0161e', '#8a4a00', '#1a1a1a', '#4b2a7a', '#1f5a30', '#7a1f5c'],
    maps: ['plasma', 'coolwarm', 'sinebow'],
  }),
  // Geometry, Relativity and the Fourth Dimension: cream and bright
  // colors on maroon.
  geometry: oneLook({
    ground: '#7a1f24',
    ink: '#fff4d6',
    cycle: ['#f2c21b', '#5b9ee6', '#4cbf6a', '#f07a2e', '#f5efe0', '#f29ab0'],
    maps: ['magma', 'lantern', 'ember'],
  }),
  // Fourier Series: a pale blue-grey ground, a hairline grid.
  fourier: oneLook({
    ground: '#c9d6de',
    ink: '#1a1a1a',
    grid: ['#1a1a1a33', '#1a1a1a14'],
    cycle: ['#2e7d4f', '#7d5f00', '#b81d26', '#5a3d8a', '#1a1a1a', '#1f5fa8'],
    maps: ['cividis', 'irisLight', 'wheel'],
  }),
};

/** The themes' names, `default` first. */
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

/** The keys every theme sets, in the specification's order. */
export const THEME_KEYS = Object.keys(THEMES.default) as ThemeKey[];

/** The style's entries of the specification, in its order. */
const STYLE_SPEC: readonly PropertySpec[] = PROPERTY_SPEC.properties.filter(
  p => p.scope === 'style'
);

/**
 * A complete style: the specification's defaults and theme `name`'s
 * values, each color as `scheme` resolves it. The `default` theme's
 * conditionals resolve here; a cover theme's plain colors are the same
 * in both schemes.
 */
export function themeStyle(name: ThemeName, scheme: ColorScheme): PlotStyle {
  const values = THEMES[name] as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    STYLE_SPEC.map(p => {
      const value = Object.hasOwn(values, p.name) ? values[p.name] : p.default;
      if (Array.isArray(value)) return [p.name, value.map(c => schemeColor(c as string, scheme))];
      return [p.name, typeof value === 'string' ? schemeColor(value, scheme) : value];
    })
  ) as PlotStyle;
}

/**
 * What a planner passes math of a folded style (D63 S4, D64 M2): the
 * cycle `themeColor(n)` reads and the five values the `@` names read.
 */
export function programTheme(style: Readonly<PlotStyle>): {
  themeColors: readonly string[];
  theme: ThemeValues;
} {
  return {
    themeColors: [...style['line-colors']],
    theme: {
      background: style.background,
      foreground: style.foreground,
      sequential: style['colormap-sequential'],
      diverging: style['colormap-diverging'],
      cyclic: style['colormap-cyclic'],
    },
  };
}

/** The style a plot that sets none draws, in each scheme: the `default` theme resolved. */
export const DEFAULT_STYLE: Readonly<Record<ColorScheme, Readonly<PlotStyle>>> = {
  light: themeStyle('default', 'light'),
  dark: themeStyle('default', 'dark'),
};

/**
 * The theme whose values `style` writes, each key of T1 equal, or
 * undefined: what the editor's picker shows as chosen. A style that
 * writes none of them is the `default` theme's.
 */
export function themeOf(
  style: Readonly<Record<string, unknown>> | undefined
): ThemeName | undefined {
  const written = THEME_KEYS.filter(k => style?.[k] !== undefined);
  if (written.length === 0) return 'default';
  return THEME_NAMES.find(name =>
    THEME_KEYS.every(
      k => JSON.stringify(style?.[k] ?? THEMES.default[k]) === JSON.stringify(THEMES[name][k])
    )
  );
}

// ---- the declared shape, for validation and the docs ----

/** One style property's type. */
export type StyleLeaf =
  | { type: 'color' }
  | { type: 'colors' }
  | { type: 'boolean' }
  /** A grid step (ticket 1386): a number above 0, an expression of constants, or null. */
  | { type: 'step' }
  | { type: 'string' }
  /** A map's name or an expression that folds to one (D64 M3); the plot folds it. */
  | { type: 'colormap' }
  | { type: 'number'; min: number; max?: number; integer?: boolean };

/**
 * Every style property and its type, one flat table (D47 N1), derived
 * from the specification (`PROPERTY_SPEC`, ticket 2103), which the
 * docs and the editor read for the rest.
 */
export const STYLE_SCHEMA: Readonly<Record<keyof PlotStyle, StyleLeaf>> = Object.fromEntries(
  STYLE_SPEC.map(p => [
    p.name,
    p.type === 'number'
      ? {
          type: 'number',
          min: p.min ?? 0,
          ...(p.max !== undefined ? { max: p.max } : {}),
          ...(p.integer ? { integer: true } : {}),
        }
      : { type: p.type },
  ])
) as Record<keyof PlotStyle, StyleLeaf>;

/** Every style key, in declaration order: `background`, `text-scale`, `grid-major-color`, … */
export function stylePaths(): [string, StyleLeaf][] {
  return Object.entries(STYLE_SCHEMA);
}

/** The value of one key of a style, for the docs. */
export function styleValue(style: PlotStyle, key: string): unknown {
  return (style as unknown as Record<string, unknown>)[key];
}

/**
 * D47 N3's second table as data: every style key before D47, as a
 * dotted path in the nested object it was, and its flat name now.
 * `curves.lineWidth` has none: the plot-level `display`'s `line-width`
 * says it.
 */
export const D47_STYLE_RENAMES: Readonly<Record<string, string | null>> = {
  textScale: 'text-scale',
  'grid.major.color': 'grid-major-color',
  'grid.major.width': 'grid-major-width',
  'grid.major.visible': 'grid-major-visible',
  'grid.minor.color': 'grid-minor-color',
  'grid.minor.width': 'grid-minor-width',
  'grid.minor.visible': 'grid-minor-visible',
  'grid.minor.subdivisions': 'grid-minor-subdivisions',
  'grid.step.x': 'grid-step-x',
  'grid.step.y': 'grid-step-y',
  'grid.fade': 'grid-fade',
  'axis.color': 'axis-color',
  'axis.width': 'axis-width',
  'axis.visible': 'axis-visible',
  'frame.color': 'frame-color',
  'frame.width': 'frame-width',
  'frame.visible': 'frame-visible',
  'ticks.color': 'tick-color',
  'ticks.width': 'tick-width',
  'ticks.visible': 'tick-visible',
  'ticks.length': 'tick-length',
  'labels.color': 'label-color',
  'labels.size': 'label-size',
  'labels.visible': 'label-visible',
  'labels.halo.color': 'label-halo-color',
  'labels.halo.width': 'label-halo-width',
  'axisLabels.x': 'axis-label-x',
  'axisLabels.y': 'axis-label-y',
  'axisLabels.visible': 'axis-label-visible',
  'curves.colors': 'line-colors',
  'curves.lineWidth': null,
};

/** The top-level keys of the nested style before D47: `grid`, `labels`, `curves`, … */
const D47_STYLE_GROUPS = new Set(
  Object.keys(D47_STYLE_RENAMES)
    .filter(k => k.includes('.'))
    .map(k => k.slice(0, k.indexOf('.')))
);

/** D47 N4: the message for an old dotted style key. */
function oldStyleKeyMessage(dotted: string): string {
  const now = D47_STYLE_RENAMES[dotted];
  if (now === null) {
    return (
      `\`${dotted}\` is gone: the plot-level \`display\`'s \`line-width\` is the default ` +
      'width of every line'
    );
  }
  return `\`${dotted}\` is now \`${now}\` (\`style\` is one flat object of kebab-case keys)`;
}

/** One style problem: where (the path under `style`) and what. */
export interface StyleProblem {
  path: (string | number)[];
  message: string;
  /** A limit (D55 §2): a grid step that reads a host value (ticket 2078). */
  limit?: LimitId;
  /** A color expression that is no color is a `type` error (D62 T2); otherwise `schema`. */
  phase?: 'type';
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/**
 * A word or a `#` that is no CSS color: a misspelled name or hex, never
 * an expression of constants (no constant is a color), so CSS's message
 * ("did you mean") says why. Anything else is kept for the plot to fold.
 */
function cssWordProblem(text: string): string | null {
  const t = text.trim();
  if (!/^(#\w*|[A-Za-z]+)$/.test(t)) return null;
  const color = parseCssColor(t);
  return color.ok ? null : color.message;
}

function leafProblem(leaf: StyleLeaf, value: unknown): string | null {
  switch (leaf.type) {
    // A CSS color, read first, or an expression the plot folds (D62 T2,
    // `style-colors.ts`), which reports one that is no color.
    case 'color':
      if (typeof value !== 'string' || value.trim() === '') {
        return `expected a color (a CSS color or an expression) as a string, got ${describe(value)}`;
      }
      return cssWordProblem(value);
    case 'colors':
      return Array.isArray(value) &&
        value.length > 0 &&
        value.every(c => typeof c === 'string' && c.trim() !== '' && cssWordProblem(c) === null)
        ? null
        : `expected a non-empty list of colors, got ${describe(value)}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `expected true or false, got ${describe(value)}`;
    case 'step':
      // An expression is folded, and checked, by the plot (`grid-step.ts`).
      if (value === null || (typeof value === 'string' && value.trim() !== '')) return null;
      return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? null
        : `expected a step above 0, an expression of constants or null, got ${describe(value)}`;
    case 'string':
      return typeof value === 'string' ? null : `expected a string, got ${describe(value)}`;
    case 'colormap':
      return typeof value === 'string' && value.trim() !== ''
        ? null
        : `expected a color map's name, such as 'viridis', or an expression, got ${describe(value)}`;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `expected a number, got ${describe(value)}`;
      }
      if (leaf.integer && !Number.isInteger(value)) return `expected a whole number, got ${value}`;
      if (value < leaf.min) return `expected a number of at least ${leaf.min}, got ${value}`;
      if (leaf.max !== undefined && value > leaf.max) {
        return `expected a number of at most ${leaf.max}, got ${value}`;
      }
      return null;
    }
  }
}

/**
 * The problems of an old nested key (`grid: { major: { color } }`): one
 * per leaf written, at its path, naming its flat key. A part that never
 * was a style key is unknown, at its path.
 */
function oldGroupProblems(
  value: unknown,
  dotted: string,
  path: (string | number)[],
  problems: StyleProblem[]
): void {
  if (Object.hasOwn(D47_STYLE_RENAMES, dotted)) {
    problems.push({ path, message: oldStyleKeyMessage(dotted) });
    return;
  }
  const below = Object.keys(D47_STYLE_RENAMES).filter(k => k.startsWith(`${dotted}.`));
  if (value && typeof value === 'object' && !Array.isArray(value) && below.length > 0) {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      problems.push({
        path,
        message: `\`${dotted}\` is gone: \`style\` is one flat object, as \`${D47_STYLE_RENAMES[below[0]]}\``,
      });
    }
    for (const [key, child] of entries) {
      oldGroupProblems(child, `${dotted}.${key}`, [...path, key], problems);
    }
    return;
  }
  const first = below.map(k => D47_STYLE_RENAMES[k]).find(k => k !== null);
  problems.push({
    path,
    message:
      below.length > 0
        ? `\`style\` is one flat object: \`${dotted}\` is written as a key such as \`${first}\``
        : `unknown style key \`${dotted}\``,
  });
}

function checkLayer(
  input: unknown,
  path: (string | number)[],
  problems: StyleProblem[],
  extraKeys: readonly string[] = []
): Record<string, unknown> | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    problems.push({ path, message: `expected an object, got ${describe(input)}` });
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (extraKeys.includes(key)) continue;
    const leaf = Object.hasOwn(STYLE_SCHEMA, key)
      ? STYLE_SCHEMA[key as keyof PlotStyle]
      : undefined;
    if (leaf === undefined) {
      if (Object.hasOwn(D47_STYLE_RENAMES, key) || D47_STYLE_GROUPS.has(key)) {
        oldGroupProblems(value, key, [...path, key], problems);
        continue;
      }
      const known = [...Object.keys(STYLE_SCHEMA), ...extraKeys];
      problems.push({
        path: [...path, key],
        message:
          `unknown style key \`${key}\`${didYouMean(key, known)}. ` +
          `Here: ${known.map(k => `\`${k}\``).join(', ')}`,
      });
      continue;
    }
    const why = leafProblem(leaf, value);
    if (why === null) out[key] = Array.isArray(value) ? [...value] : value;
    else problems.push({ path: [...path, key], message: why });
  }
  return out;
}

/**
 * D62 T3: the message for `style.light` or `style.dark`, which are gone.
 * Light and dark are a value: a color that differs writes the
 * conditional on `@colorScheme`.
 */
function schemeKeyMessage(key: 'light' | 'dark'): string {
  return (
    `\`${key}\` is gone: a color that differs in light and dark is written as ` +
    "`if(@colorScheme == 'dark', <dark>, <light>)`, such as " +
    `\`"background": "if(@colorScheme == 'dark', '#16181d', 'white')"\``
  );
}

/**
 * Check style overrides. The valid parts are returned; every unknown
 * key ("did you mean"), key from before D47 (which names its flat key),
 * `light` or `dark` (which name the conditional, D62 T3) and bad value
 * is a problem and is left out, so the value below it in the cascade
 * applies. Paths are relative to the style. A color is kept as written:
 * the plot folds an expression (`style-colors.ts`).
 */
export function checkStyle(input: unknown): { style: StyleOverrides; problems: StyleProblem[] } {
  const problems: StyleProblem[] = [];
  const top = checkLayer(input, [], problems, ['light', 'dark']) ?? {};
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const name of ['light', 'dark'] as const) {
      if ((input as Record<string, unknown>)[name] === undefined) continue;
      problems.push({ path: [name], message: schemeKeyMessage(name) });
    }
  }
  return { style: top as StyleOverrides, problems };
}

// ---- resolving ----

export function isColorSchemeSetting(value: unknown): value is ColorSchemeSetting {
  return value === 'light' || value === 'dark' || value === 'auto';
}

/**
 * `auto` through `prefers-color-scheme`. Without `matchMedia` (a test,
 * a worker) it is light.
 */
export function systemColorScheme(): ColorScheme {
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  return mq?.matches ? 'dark' : 'light';
}

export function resolveColorScheme(setting: ColorSchemeSetting): ColorScheme {
  return setting === 'auto' ? systemColorScheme() : setting;
}

function merge(base: Record<string, unknown>, over: Record<string, unknown> | undefined): void {
  if (!over) return;
  for (const [key, value] of Object.entries(over)) {
    if (value === undefined || !(key in base)) continue;
    base[key] = Array.isArray(value) ? [...value] : value;
  }
}

/**
 * The style in effect: the `default` theme as `scheme` resolves it,
 * then each layer of overrides in order. Layers are expected to be
 * checked with `checkStyle`, and their colors folded (`style-colors.ts`).
 */
export function resolveStyle(
  scheme: ColorScheme,
  ...layers: (StyleOverrides | undefined)[]
): PlotStyle {
  const style = structuredClone(DEFAULT_STYLE[scheme]) as unknown as Record<string, unknown>;
  for (const layer of layers) merge(style, layer as Record<string, unknown> | undefined);
  return style as unknown as PlotStyle;
}

const foldedStep = (s: GridStep): number | null => (typeof s === 'number' && s > 0 ? s : null);

/** Parse a style's colors for the renderers; a bad color falls back to the default's. */
export function parseStyle(style: PlotStyle, scheme: ColorScheme): ResolvedStyle {
  const base = DEFAULT_STYLE[scheme];
  const rgba = (key: keyof PlotStyle): RGBA =>
    (parseColor(style[key] as string) ?? parseColor(base[key] as string))!;
  const lineOf = (part: 'grid-major' | 'grid-minor' | 'axis' | 'frame' | 'tick'): ResolvedLine => ({
    color: rgba(`${part}-color`),
    width: style[`${part}-width`],
    visible: style[`${part}-visible`],
  });
  return {
    background: rgba('background'),
    foreground: rgba('foreground'),
    textScale: style['text-scale'],
    grid: {
      major: lineOf('grid-major'),
      minor: { ...lineOf('grid-minor'), subdivisions: style['grid-minor-subdivisions'] },
      // An unfolded expression never reaches here; if one did, it is automatic.
      step: { x: foldedStep(style['grid-step-x']), y: foldedStep(style['grid-step-y']) },
      fade: style['grid-fade'],
    },
    axis: lineOf('axis'),
    frame: lineOf('frame'),
    ticks: { ...lineOf('tick'), length: style['tick-length'] },
    labels: {
      color: rgba('label-color'),
      size: style['label-size'] * style['text-scale'],
      visible: style['label-visible'],
      halo: { color: rgba('label-halo-color'), width: style['label-halo-width'] },
    },
    readout: {
      color: rgba('readout-color'),
      background: rgba('readout-background-color'),
      size: style['readout-size'] * style['text-scale'],
    },
    axisLabels: {
      x: style['axis-label-x'],
      y: style['axis-label-y'],
      visible: style['axis-label-visible'],
    },
    lineColors: [...style['line-colors']],
  };
}

const AXIS_LABEL_KEYS = ['axis-label-x', 'axis-label-y', 'axis-label-visible'] as const;

/** Whether a layer of style overrides gives an `axis-label-` key (ticket 1387). */
export function writesAxisLabels(overrides: StyleOverrides | undefined): boolean {
  return AXIS_LABEL_KEYS.some(k => overrides?.[k] !== undefined);
}

/**
 * The drawings that take the style's `line-colors` (ticket 0076), each
 * `themeColor(@cell)` when it sets no color of its own (D63 S7); a
 * polygon's outline takes the `foreground` instead (D68 L4).
 */
const PALETTE: ReadonlySet<string> = new Set([
  'explicit2D',
  'parametric2D',
  'polyline',
  // Ticket 0077: points take a color (their size is `point-size`).
  'points',
  // D34 E6 (tickets 0467, 0468): shapes take a color.
  'circle',
  'polygon',
  // D58 P7 (ticket 1356): a region's boundary and fill.
  'region',
  'conditionRegion',
  // D58 P4 (ticket 2267): a segment is a line.
  'segment',
]);

/**
 * The style's defaults for one drawing, which sit between the
 * definition's display and the declared defaults in the cascade
 * (cell ▷ plot ▷ style ▷ declared). `ordinal` is the cell's position
 * among the cells that draw, `@cell` (D63 S7).
 */
export function themeDisplayDefaults(
  style: ResolvedStyle,
  kind: string,
  ordinal: number
): Record<string, DisplayValue> | undefined {
  // A text (D34, ticket 0466) or a TeX formula (D35, ticket 0472) is a
  // label: the style's label color and size, `text-scale` applied, and
  // its halo color (ticket 2031). Not its halo width: a style that
  // haloes its tick labels moves no drawing.
  if (kind === 'text' || kind === 'tex')
    return {
      'text-color': rgbaHex(style.labels.color),
      'text-size': style.labels.size,
      'text-halo-color': rgbaHex(style.labels.halo.color),
    };
  // D58 P3, P5, P6 (ticket 2268): a halo's color is the label halo's,
  // the theme's background, as a text's.
  // A scalar field's contour halo (D58 P9, ticket 2271), likewise.
  // A complex field's four contour families (D58 P8, ticket 2274), each.
  const haloKeys = HALO_COLORS[kind];
  const halo = haloKeys
    ? Object.fromEntries(
        (typeof haloKeys === 'string' ? [haloKeys] : haloKeys).map(k => [
          k,
          rgbaHex(style.labels.halo.color),
        ])
      )
    : undefined;
  if (!PALETTE.has(kind)) return halo;
  return { ...paletteDefaults(style, kind, ordinal), ...halo };
}

/** The halo color property of each drawing kind that has one (ticket 2268). */
const HALO_COLORS: Readonly<Record<string, string | readonly string[]>> = {
  explicit2D: 'line-halo-color',
  implicit2D: 'line-halo-color',
  parametric2D: 'line-halo-color',
  polyline: 'line-halo-color',
  segment: 'line-halo-color',
  points: 'point-halo-color',
  circle: 'circle-line-halo-color',
  polygon: 'polygon-line-halo-color',
  region: 'region-line-halo-color',
  conditionRegion: 'region-line-halo-color',
  scalarField: 'scalar-field-contour-halo-color',
  complexField: ['mag', 'phase', 're', 'im'].map(f => `complex-field-${f}-contour-halo-color`),
};

/** The palette's color of a drawing of a palette kind, by the names it paints with. */
function paletteDefaults(
  style: ResolvedStyle,
  kind: string,
  ordinal: number
): Record<string, DisplayValue> {
  const colors = style.lineColors;
  // D47: each drawing's own name, `line-color`, `point-color`. The
  // width is the declared default's, or the plot-level `display`'s
  // (ticket 1106: `curves.lineWidth` is gone).
  const color = colors[ordinal % colors.length];
  // D58 P5 (ticket 2269): a marker's border takes the palette color too.
  if (kind === 'points') return { 'point-color': color, 'point-line-color': color };
  // D68 L4 (ticket 2784): a polygon is its inside, in the palette color,
  // edged in the theme's ink.
  if (kind === 'polygon') {
    return { 'polygon-line-color': rgbaHex(style.foreground), 'polygon-fill-color': color };
  }
  // D58 P6 (ticket 2270): a shape has no bare color; its outline and its
  // fill both take the palette color.
  const type = KIND_TYPES[kind];
  if (type === 'circle' || type === 'polygon' || type === 'region') {
    return { [`${type}-line-color`]: color, [`${type}-fill-color`]: color };
  }
  return { [`${type}-color`]: color };
}

/**
 * `#rrggbbaa` for a parsed color, so a resolved one can be a display
 * default; `#rrggbb` when it is opaque, as an editor shows it (ticket 2050).
 */
function rgbaHex(c: RGBA): string {
  const hex = c.map(v =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
  );
  return `#${(hex[3] === 'ff' ? hex.slice(0, 3) : hex).join('')}`;
}
