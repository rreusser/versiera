/**
 * What an editor needs to know of the plot it edits, as plain data and
 * functions: the display properties and themes, the color maps, the
 * functions a cell can call and the names in scope where one is typed.
 *
 * `@versiera/editor` takes it (`attachEditor(host, plot, { support })`);
 * neither package imports the other (D24, D69). It is an entry point of
 * its own, `@versiera/plot/editor-support`, so a page with no editor
 * loads none of it.
 */
import { catalog, composeRegistry, createMath, type CatalogEntry } from '@versiera/core';
import {
  DEFAULT_VIEW_AXES,
  DEFAULT_VIEW_COMPLEX,
  namesInScope,
  SYSTEM_NAME_GROUPS,
  SYSTEM_NAMES,
  type NameInScope,
  type ProgramInput,
  type ScopePlace,
} from '@versiera/core/analysis';
import { COLOR_MAPS, mapColor } from '@versiera/core/color';
import { applyFix } from './declarative/apply-fix.js';
import { dashLengths } from './declarative/dash.js';
import type { Diagnostic } from './declarative/diagnostics.js';
import { DISPLAY_PROPERTIES, parseColor } from './declarative/display.js';
import type { Plot, PlotCreateOptions } from './declarative/plot.js';
import { PROPERTY_SPEC } from './declarative/properties.js';
import {
  DEFAULT_STYLE,
  styleValue,
  THEME_NAMES,
  THEMES,
  themeStyle,
  type ColorScheme,
} from './declarative/theme.js';
import { sliderScale, type SliderScale } from './declarative/slider-transform.js';
import { DEFAULT_INTERACTIONS } from './render/interactions.js';

export interface EditorSupportOptions {
  /** The libraries the plot was created with, after the core functions. */
  libraries?: PlotCreateOptions['libraries'];
  /** The color scheme while there is no plot. Default `'light'`. */
  colorScheme?: () => ColorScheme;
}

/** A cell as an editor holds it. */
interface CellLike {
  id: string;
  value?: string;
  display?: unknown;
}

/** What `editorSupport` gives. */
export type EditorSupport = ReturnType<typeof editorSupport>;

/**
 * The support for an editor of `plot`, or of the plot a function gives,
 * `null` until there is one.
 */
export function editorSupport(
  plot: Plot | (() => Plot | null),
  { libraries = [], colorScheme = () => 'light' }: EditorSupportOptions = {}
) {
  const current = typeof plot === 'function' ? plot : () => plot;
  const scheme = () => current()?.colorScheme ?? colorScheme();
  const style = () => current()?.style ?? DEFAULT_STYLE[scheme()];

  // Made on first use: a page may never type a name or show a formula.
  let math: ReturnType<typeof createMath> | null = null;
  const compilerOf = () => (math ??= createMath({ libraries, unsafeEval: current()?.unsafeEval }));
  let registry: ReturnType<typeof composeRegistry> | null = null;
  const functions = () => (registry ??= composeRegistry(libraries));
  let entries: readonly CatalogEntry[] | null = null;

  return {
    /** A statement as LaTeX; throws for text it cannot read. */
    latex: (value: string): string => {
      return compilerOf().latex(value);
    },

    /**
     * Where the values of a slider `name` over `[min, max]` sit on its
     * track under `transform` (ticket 2857), or `null` for one that
     * can't be used: the slider is then linear.
     */
    sliderScale: (
      transform: string,
      name: string,
      min: number,
      max: number
    ): SliderScale | null => {
      const compiler = compilerOf();
      const made = sliderScale(src => compiler.compile(src), transform, name, min, max);
      return 'scale' in made ? made.scale : null;
    },

    /** The `@` names the system provides, each under its group's heading. */
    systemNames: SYSTEM_NAMES.map(n => ({ ...n, group: SYSTEM_NAME_GROUPS[n.group] })),

    /** The functions and constants a cell can use, by name. */
    catalog: (): readonly CatalogEntry[] =>
      (entries ??= catalog(functions())
        .filter(
          e => e.available && (e.kind === 'function' || e.kind === 'constant') && !isOperator(e)
        )
        .sort((a, b) => a.name.localeCompare(b.name))),

    /** The plot's own names in scope at `place` of the cells and the view an editor holds. */
    scope: (cells: readonly CellLike[], view: unknown, place: ScopePlace): NameInScope[] | null => {
      const v = (view ?? {}) as { axes?: unknown; complex?: unknown };
      const input: ProgramInput = {
        cells: cells.flatMap(c => {
          if (c.value === undefined) return [];
          const axes = (c.display as { axes?: unknown } | undefined)?.axes;
          return [{ id: c.id, source: c.value, ...(isNames(axes) ? { axes } : {}) }];
        }),
        axes: isNames(v.axes) ? v.axes : DEFAULT_VIEW_AXES,
        complex:
          v.complex === null || typeof v.complex === 'string' ? v.complex : DEFAULT_VIEW_COMPLEX,
      };
      // A formula is laid out over lines; a space keeps each offset.
      const text = place.text.replace(/[\r\n]/g, ' ');
      return namesInScope(input, { registry: functions() }, { ...place, text });
    },

    /** The cells with a diagnostic's fix made (`applyFix`). */
    applyFix: <T extends { readonly cells?: readonly unknown[] }>(
      definition: T,
      diagnostic: object,
      index?: number
    ): T => applyFix(definition, diagnostic as Diagnostic, index),

    /** The gestures of a definition that names none. */
    interactions: DEFAULT_INTERACTIONS as readonly string[],

    /** For the style panel and Plot settings. */
    style: {
      properties: DISPLAY_PROPERTIES,
      // A cell's own keys no drawing lists (`axes`).
      cellKeys: PROPERTY_SPEC.properties
        .filter(p => p.perCell && p.type === 'names')
        .map(p => ({
          name: p.name,
          type: 'names' as const,
          label: p.label,
          group: p.group,
          description: p.description,
          summary: p.summary,
        })),
      // `@foreground` and `@background` are the theme's colors (D63): the
      // swatch shows the color they are in the plot's style now.
      parseColor: (text: string) => {
        const name = text.trim();
        return name === '@foreground' || name === '@background'
          ? parseColor(style()[name.slice(1) as 'foreground' | 'background'])
          : parseColor(text);
      },
      colormap: (name: string, t: number) => mapColor(name, t),
      maps: COLOR_MAPS,
      // D64 M6: the theme's maps, as the plot's style folds them now.
      themeMaps: () => {
        const s = style();
        return {
          sequential: s['colormap-sequential'],
          diverging: s['colormap-diverging'],
          cyclic: s['colormap-cyclic'],
        };
      },
      dash: dashLengths,
      // Rows from the specification's style entries, defaults from the
      // default style in the scheme drawn now, and the built-in themes.
      plotStyle: {
        properties: PROPERTY_SPEC.properties.filter(p => p.scope === 'style'),
        maps: COLOR_MAPS,
        defaultValue: (name: string) => styleValue(DEFAULT_STYLE[scheme()], name),
        themes: () =>
          THEME_NAMES.map(name => {
            const drawn = themeStyle(name, scheme());
            return {
              name,
              values: THEMES[name],
              ground: drawn.background,
              cycle: drawn['line-colors'],
              maps: [
                drawn['colormap-sequential'],
                drawn['colormap-diverging'],
                drawn['colormap-cyclic'],
              ],
            };
          }),
      },
    },
  };
}

const isNames = (a: unknown): a is string[] =>
  Array.isArray(a) && a.every(n => typeof n === 'string');

/** What an operator is computed by: no cell calls it by name. */
const OPERATORS = new Set(['add', 'subtract', 'neg', 'multiply', 'divide', 'inv', 'mod', 'pow']);
const isOperator = (e: CatalogEntry) => OPERATORS.has(e.name);
