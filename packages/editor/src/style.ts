/**
 * The style panel (ticket 0416): a cell's display properties, and the
 * plot-level `display`, as controls in the cell editor, so a reader
 * never needs the JSON tab to read or change a style.
 *
 * The rows are built from the plot's own declarations
 * (`DISPLAY_PROPERTIES`, ticket 0038, derived from the property
 * specification, D47 N6), passed in by the page: this module keeps no
 * list of properties, and, like the rest of the editor,
 * imports nothing from `@versiera/*`. What a cell draws comes from
 * `describe()` (`kind`, `displayTypes`, `perSample`), and whether a setting applies
 * from the diagnostics' `code` (ticket 0417).
 *
 * A row shows its declaration's `label` under its `group` (D47 N5,
 * ticket 1095), never the long name, which is the row's tooltip and
 * what an edit writes.
 *
 * `cellStyleRows` and `plotStyleRows` are pure and tested headless;
 * `createStylePanel` renders a row list and keeps it current.
 */

import type { DescriptionLike, DiagnosticLike, Typing } from './cells/document.js';
import {
  colorCalls,
  createPainter,
  layOut,
  oneLine,
  withColor,
  type ColorCall,
  type Painter,
  setCodeSpans,
} from './code.js';
import {
  attachCompletion,
  editableTarget,
  fieldTarget,
  measuredText,
  type CompletionItems,
  type MeasuredRangeLike,
} from './complete.js';
import type { PlotStyleSupport } from './plot-settings.js';

/** A display value as written in a definition. */
/** A pair is a label's `offset` (D34 §3, ticket 0466). */
export type DisplayValueLike = number | string | boolean | readonly number[] | readonly string[];

/** Structural mirror of `@versiera/plot`'s `DisplayProperty`. */
export interface DisplayPropertyLike {
  name: string;
  type: 'number' | 'color' | 'boolean' | 'enum' | 'condition' | 'offset' | 'dash' | 'names';
  values?: readonly string[];
  min?: number;
  max?: number;
  auto?: boolean;
  none?: boolean;
  /** Further strings a number takes (`levels: "adaptive"`, ticket 0509). */
  keywords?: readonly string[];
  /** A number that also takes a list of numbers, of any length (tickets 2179, 2372). */
  list?: true;
  /** For a number: only whole numbers. */
  integer?: true;
  /** For a number: the range its slider covers where `min` and `max` do not bound it both ways. */
  slider?: readonly [number, number];
  /** For a number: the step its slider moves by. */
  step?: number;
  perSample?: boolean;
  /** For a `color`: it takes a color expression. */
  expression?: boolean;
  /** What an undefined value means (D38 §2, ticket 0520). */
  undefined?: 'not-drawn' | 'unset';
  /**
   * Absent: the property has no default. A field's `color` default is a
   * color expression (D40 C12, ticket 2062), drawn only where
   * `describe(id).defaults` names it.
   */
  default?: DisplayValueLike;
  description: string;
  /** The one-line form, where `description` is longer than 120 characters: the row's tooltip. */
  summary?: string;
  /** D47 N5: the words a row shows (`Intensity`); without one, the name. */
  label?: string;
  /** D47 N5: the group the row is shown under (`Grid`). */
  group?: string;
  /** Ticket 2515: it has an effect only while that property of the drawing has that value. */
  when?: { property: string; equals: string | number | boolean };
  /** The `display.type` the name is prefixed by; absent on `omit` and `visible`. */
  drawing?: string;
}

/** Structural mirror of `@versiera/plot`'s `DrawingDisplay`. */
export interface DrawingDisplayLike {
  kind: string;
  label: string;
  properties: readonly DisplayPropertyLike[];
}

/** What the style panel needs from the plot package; the page passes it. */
export interface StyleSupport {
  /** `DISPLAY_PROPERTIES`: every drawing's declared properties. */
  properties: readonly DrawingDisplayLike[];
  /**
   * `PROPERTY_SPEC`'s keys of a cell's `display` that no drawing lists
   * because each cell decides its values (`axes`, ticket 2555): a cell
   * that sets one shows it under its own group, not as foreign to its
   * drawing. `type` has a row of its own.
   */
  cellKeys?: readonly DisplayPropertyLike[];
  /** `parseColor`: RGBA in 0–1, or null. Without it a swatch shows only what CSS reads. */
  parseColor?: (text: string) => readonly number[] | null;
  /**
   * `mapColor` from `@versiera/core/color`: a map's color at `t`, sRGB
   * 0–1 (and alpha), or null for an unknown name; for `colormapGradient`.
   */
  colormap?: (name: string, t: number) => readonly number[] | null;
  /**
   * `dashLengths`: a dash value's visible lengths, CSS px, drawn
   * `lineWidth` wide (empty for solid), for the dash row's preview
   * (ticket 0711). Without it only a list is previewed.
   */
  dash?: (value: unknown, lineWidth: number) => readonly number[];
  /**
   * An expression to highlighted HTML, as `highlight.ts` gives it (ticket
   * 2520): the colors of a property's expression. Omitted, it is plain.
   */
  highlight?: (text: string) => string;
  /**
   * `COLOR_MAPS` from `@versiera/core/color` (ticket 1319): with it, each
   * `colormap` an expression calls gets a chip that picks another map.
   */
  maps?: readonly ColorMapLike[];
  /**
   * The theme's three maps by role, as the plot's style folds them (D64
   * M6): the chip draws `@diverging` as the map it is now and lists the
   * three first. Omitted, a theme's map draws as the default theme's.
   */
  themeMaps?: () => Readonly<Record<MapRole, string>>;
  /**
   * The plot's `style` schema (ticket 1411): with it the editor offers the
   * definition's `view` and `style` in Plot settings (ticket 2524). Its type lives in
   * `plot-settings.ts`, which builds those rows.
   */
  plotStyle?: PlotStyleSupport;
}

/** A theme's map row (`colormap-sequential`): its list shows a ramp. */
const isMapRow = (name: string) => /^colormap-(sequential|diverging|cyclic)$/.test(name);

/** Structural mirror of a `COLOR_MAPS` entry: `viridis`, `sequential`. */
export interface ColorMapLike {
  name: string;
  kind?: string;
}

/** The roles a theme gives a map (D64 M2). */
export type MapRole = 'sequential' | 'diverging' | 'cyclic';

/** The roles in the order the chip lists them. */
export const MAP_ROLES: readonly MapRole[] = ['sequential', 'diverging', 'cyclic'];

/** The default theme's maps on a light page, when the page gives none. */
const DEFAULT_THEME_MAPS: Readonly<Record<MapRole, string>> = {
  sequential: 'viridis',
  diverging: 'frostfireLight',
  cyclic: 'wheel',
};

/** The 0417 codes: a setting that is kept but does not apply to the drawing now. */
export const NOT_APPLYING_CODES: readonly string[] = [
  'display-not-applicable',
  'display-not-per-sample',
  'display-type-fallback',
];

/**
 * Which control edits a row. `type` is `display.type`; `text` a property no
 * drawing declares; `offset` a pair `dx, dy` (ticket 0466); `dash` a
 * keyword or a list of lengths `6, 4` (ticket 0671); `anchor` a label's
 * nine anchors as a 3×3 picker (ticket 0470); `range` a view range's two
 * ends, each a number or an expression (ticket 1411).
 */
export type StyleControl =
  | 'range'
  | 'number'
  | 'color'
  | 'boolean'
  | 'enum'
  | 'type'
  | 'text'
  | 'offset'
  | 'dash'
  | 'anchor';

/** One property in the panel. */
export interface StyleRow {
  name: string;
  /**
   * What the row's label shows (D47 N5, ticket 1095): the declaration's
   * words, `Intensity`. Absent only where the name is the words (a view
   * key) or nothing declares it; the name is then shown.
   */
  label?: string;
  /**
   * The heading the row sits under (`Grid`); rows of one group are
   * adjacent. Absent: before the first heading (`numbers`, `type`).
   */
  group?: string;
  control: StyleControl;
  /** The declaration the control follows; absent for `type` and `text`. */
  prop?: DisplayPropertyLike;
  /** For `enum` and `type`: the choices; for `dash`, its keywords (ticket 0711). */
  choices?: readonly string[];
  /** For `number` (and a `color` that takes `none`): the keyword it also takes, offered beside the field. */
  keyword?: string;
  /** What the keyword's button writes, when not the keyword itself (aspect's `1:1` writes 1). */
  keywordValue?: DisplayValueLike;
  /** For `range`: the two ends as written, each undefined when not set. */
  ends?: readonly [DisplayValueLike | undefined, DisplayValueLike | undefined];
  /** The value set at this level (the cell's own, or the plot's); undefined when not set. */
  value: DisplayValueLike | undefined;
  /**
   * Where the value in effect comes from. `set` is a plot setting
   * written in the definition's `view` or `style` (ticket 1411); `mixed`,
   * a row over several cells that do not agree (D61 F6).
   */
  source: 'cell' | 'plot' | 'set' | 'default' | 'mixed';
  /**
   * Ticket 1411: the row offers a reset to its default while set, and its
   * select's empty choice reads `default: …` rather than `inherit: …`.
   */
  reset?: boolean;
  /**
   * What applies when this level's value is cleared: the plot's, else
   * the default. Undefined at plot level when drawings' defaults differ.
   */
  inherited: DisplayValueLike | undefined;
  /** `inherited` described for a placeholder: `2`, `auto`, `varies by drawing`. */
  inheritedText: string;
  description: string;
  /**
   * `allowed`: may vary over the drawing (`perSample`, tickets 0065,
   * 0400); `varies`: the pipeline computes it per sample now
   * (`describe().perSample`, ticket 0499), so a variable read through a
   * definition counts.
   */
  perSample: 'no' | 'allowed' | 'varies';
  /**
   * It takes an expression (D26, D40 C2): a number, a color or a
   * condition on a cell or the plot-level `display`. Its row has the
   * `ƒ` toggle, which opens the expression field.
   */
  expression?: boolean;
  /**
   * What it may vary in, for the `f(x)` mark: the names, and how they run
   * over the drawing ("along the curve"). Absent where nothing varies.
   */
  varies?: { names: readonly string[]; where: string };
  /** A 0417 note: kept, not applied now. The row is dimmed and says why. */
  notApplying?: { message: string; severity: string; code: string };
  /** An error at the property (no code): the value is a mistake. */
  invalid?: string;
  /**
   * D61 F6: the row is over several cells. `parts` is each cell of its
   * section, with the cell's own row where it has the property; `value`
   * is undefined while the cells do not agree.
   */
  parts?: readonly StylePart[];
  /** What the plot does with the value now, where the value alone misleads (ticket 2860). */
  remark?: string;
  /** For a row over several cells: how many write the property (its reset is offered). */
  written?: number;
  /** For a row over several cells: what the cells report about it, for its tooltip. */
  reported?: string;
  /** The property has no effect now (`when`); given only where every row is asked for. */
  idle?: true;
}

/** One cell's share of a row over several (D61 F6). */
export interface StylePart {
  id: string;
  row: StyleRow | undefined;
}

/** A display property to write in one cell; undefined removes it. */
export interface StyleWrite {
  id: string;
  name: string;
  value: DisplayValueLike | undefined;
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const isValue = (x: unknown): x is DisplayValueLike =>
  typeof x === 'number' ||
  typeof x === 'string' ||
  typeof x === 'boolean' ||
  (Array.isArray(x) &&
    (x.every(v => typeof v === 'number') || x.every(v => typeof v === 'string')));

/** A display object's own values, ignoring anything that is not a display value. */
export function displayOf(input: unknown): Record<string, DisplayValueLike> {
  const out: Record<string, DisplayValueLike> = {};
  if (!isRecord(input)) return out;
  for (const [k, v] of Object.entries(input)) if (isValue(v)) out[k] = v;
  return out;
}

/** A value as the panel writes it in a field: `2`, `auto`, `1 + x^2`, `true`. */
export function formatStyleValue(value: DisplayValueLike | undefined): string {
  if (value === undefined) return '';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

const PAIR = /^\s*\[?\s*([^,\s\]]+)\s*,\s*([^,\s\]]+)\s*\]?\s*$/;

const NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

/**
 * What a field's text writes into the definition: undefined (remove the
 * property) for an empty field, a JSON number for a plain number, the
 * keyword for `auto`/`none` where the property takes it, `true`/`false`
 * for a boolean, and otherwise the text: an expression for a number
 * property (ticket 0063), a color name or hex for a color.
 */
export function parseStyleInput(
  control: StyleControl,
  text: string,
  prop?: DisplayPropertyLike
): DisplayValueLike | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  if (control === 'number' && prop?.list) {
    // Ticket 2179: `[0]`, `[-1, 0, 1]` or `-1, 0, 1` is a list of numbers
    // (a bare `0` stays one number), of any length (ticket 2372).
    const bracketed = /^\[.*\]$/.test(trimmed);
    const inner = trimmed.replace(/^\[|\]$/g, '');
    if (bracketed && inner.trim() === '') return [];
    const parts = inner.split(',');
    if ((bracketed || parts.length > 1) && parts.every(p => NUMBER.test(p)))
      return parts.map(Number);
  }
  if (prop?.type === 'names') {
    // `a, b` or `[a, b]`: a list of names; the schema checks each.
    return trimmed
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map(n => n.trim().replace(/^["']|["']$/g, ''))
      .filter(n => n !== '');
  }
  if (control === 'offset') {
    // `0, -8` or `[0, -8]`; anything else is written as typed, and the
    // schema says what it expected.
    const m = PAIR.exec(trimmed);
    return m && NUMBER.test(m[1]) && NUMBER.test(m[2]) ? [Number(m[1]), Number(m[2])] : trimmed;
  }
  if (control === 'dash') {
    // `6, 4` or `[6, 4]`: a list of numbers; anything else (a keyword) as
    // typed, and the schema says what it expected.
    const parts = trimmed.replace(/^\[|\]$/g, '').split(',');
    return parts.every(p => NUMBER.test(p)) ? parts.map(Number) : trimmed;
  }
  if (control === 'number' || control === 'text') {
    if (NUMBER.test(trimmed)) return Number(trimmed);
    if (control === 'text' && (trimmed === 'true' || trimmed === 'false'))
      return trimmed === 'true';
    return trimmed;
  }
  if (control === 'boolean')
    return trimmed === 'true' ? true : trimmed === 'false' ? false : trimmed;
  return trimmed;
}

/** The values whose drawing covers the plane, or follows both of its axes. */
const OVER_PLANE = new Set(['real-field', 'complex-field', 'equation', 'region']);

/** How a drawing's variables run: along a curve, over the plane, or over a collection. */
function variesWhere({ meaning, variables = [] }: DescriptionLike): string {
  if (meaning === 'graph' || meaning === 'curve') return 'along the curve';
  if (!OVER_PLANE.has(meaning ?? '')) return 'from one to the next';
  return variables.length > 1 ? 'over the plane' : 'along the curve';
}

/**
 * A label's anchors (D34 §3, plot's `TEXT_ANCHORS`) as they sit on its
 * box, row by row: the 3×3 picker's layout (ticket 0470).
 */
export const ANCHOR_GRID: readonly (readonly string[])[] = [
  ['top-left', 'top', 'top-right'],
  ['left', 'center', 'right'],
  ['bottom-left', 'bottom', 'bottom-right'],
];

/** Whether an enum's values are exactly the nine anchors, in any order. */
function isAnchorEnum(prop: DisplayPropertyLike): boolean {
  const values = prop.values ?? [];
  const all = ANCHOR_GRID.flat();
  return values.length === all.length && all.every(a => values.includes(a));
}

/** Whether the property's text may be an expression, whose names the field completes. */
function takesExpression(prop: DisplayPropertyLike | undefined): boolean {
  return prop?.type === 'number' || prop?.type === 'condition' || prop?.expression === true;
}

function controlOf(prop: DisplayPropertyLike | undefined): StyleControl {
  if (!prop) return 'text';
  // A condition (`omit`, D36) is an expression: edited as text.
  if (prop.type === 'condition') return 'text';
  // A list of names (`point-drags`, ticket 2219): typed as `a, b`.
  if (prop.type === 'names') return 'text';
  if (prop.type === 'enum' && isAnchorEnum(prop)) return 'anchor';
  return prop.type;
}

/**
 * Whether a display property takes an expression (D26, D40 C2): a
 * number, a color or a condition; a list of numbers is typed as a list.
 */
function opensCodeBox(prop: DisplayPropertyLike | undefined): boolean {
  if (!prop) return false;
  return (
    (prop.type === 'number' && !prop.list) ||
    prop.type === 'color' ||
    prop.type === 'condition' ||
    prop.expression === true
  );
}

/**
 * A number row's slider (the style panel's one-line row): its range,
 * `slider` or else `min` to `max`, and its step, the declared one, 1 for
 * whole numbers, else the 1-2-5 step at or above a hundredth of the
 * range. None for a list, or a number bounded on one side only.
 */
export function sliderOf(
  prop: DisplayPropertyLike | undefined
): { min: number; max: number; step: number } | undefined {
  if (!prop || prop.type !== 'number' || prop.list) return undefined;
  const [min, max] =
    prop.slider ?? (prop.min !== undefined && prop.max !== undefined ? [prop.min, prop.max] : []);
  if (min === undefined || max === undefined || !(max > min)) return undefined;
  if (prop.step !== undefined) return { min, max, step: prop.step };
  if (prop.integer) return { min, max, step: 1 };
  const rough = (max - min) / 100;
  const decade = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(k => k * decade).find(s => s >= rough * (1 - 1e-9)) ?? rough;
  return { min, max, step: Number(step.toPrecision(12)) };
}

/**
 * Make `children` the parent's, leaving in place those already there in
 * order: a field that is taken out and put back loses its focus, in the
 * middle of a word when its text decides which rows show (ticket 2693).
 */
function arrange(parent: HTMLElement, children: readonly HTMLElement[]): void {
  const kept = new Set<Node>(children);
  for (const node of [...parent.childNodes]) if (!kept.has(node)) node.remove();
  children.forEach((child, i) => {
    if (parent.childNodes[i] !== child) parent.insertBefore(child, parent.childNodes[i] ?? null);
  });
}

/** An enum's values; a dash's keywords (ticket 0711), offered beside its custom list. */
function choicesOf(prop: DisplayPropertyLike | undefined): readonly string[] | undefined {
  if (prop?.type === 'enum') return prop.values;
  if (prop?.type === 'dash') return prop.keywords ?? [];
  return undefined;
}

function keywordOf(prop: DisplayPropertyLike | undefined): string | undefined {
  // A color that takes `none` (a point's `point-color`, D58 P5; a shape's
  // fill) offers it: the button is the way to a hollow marker or no fill.
  if (prop?.type === 'color') return prop.none ? 'none' : undefined;
  if (prop?.type !== 'number') return undefined;
  return prop.auto ? 'auto' : prop.none ? 'none' : prop.keywords?.[0];
}

/** The first drawing's declaration of `name`, for a property its own drawing lacks. */
function anyDeclaration(
  all: readonly DrawingDisplayLike[],
  name: string
): DisplayPropertyLike | undefined {
  for (const d of all) {
    const p = d.properties.find(q => q.name === name);
    if (p) return p;
  }
  return undefined;
}

/** Diagnostics at `[...prefix, name]`, by name. */
function notesAt(
  diagnostics: readonly DiagnosticLike[],
  prefix: readonly (string | number)[]
): Map<string, DiagnosticLike[]> {
  const out = new Map<string, DiagnosticLike[]>();
  for (const d of diagnostics) {
    const path = d.path ?? [];
    if (path.length !== prefix.length + 1 || !prefix.every((p, i) => path[i] === p)) continue;
    const name = path[prefix.length];
    if (typeof name !== 'string') continue;
    out.set(name, [...(out.get(name) ?? []), d]);
  }
  return out;
}

function withNotes(row: StyleRow, notes: readonly DiagnosticLike[] | undefined): StyleRow {
  if (!notes) return row;
  const coded = notes.find(d => d.code !== undefined && NOT_APPLYING_CODES.includes(d.code));
  if (coded)
    row.notApplying = { message: coded.message, severity: coded.severity, code: coded.code ?? '' };
  else {
    const error = notes.find(d => d.severity === 'error');
    if (error) row.invalid = error.message;
  }
  return row;
}

export interface CellStyleInput {
  /** The cell's `display`. */
  display: unknown;
  /** The definition's top-level `display`. */
  plotDisplay: unknown;
  /** `describe()` for the cell. */
  description: DescriptionLike | undefined;
  /**
   * The cell has an error and its drawing is not known: what it sets is
   * under each property's own heading, not `OTHER_GROUP` (ticket 2728).
   */
  undrawn?: boolean;
  /** Every diagnostic (any severity) and the cell's index, to find those at its properties. */
  diagnostics: readonly DiagnosticLike[];
  index: number;
  support: StyleSupport;
  /**
   * The cell's `numbers` key (ADR D30 §5, ticket 0212), as written. The
   * panel offers it for a cell that draws, or that sets it.
   */
  numbers?: unknown;
  /** Keep the rows that do not apply now, marked `idle`, for `mergedStyleRows`. */
  idle?: boolean;
}

/** The `numbers` row's description (D30 §5). */
const NUMBERS_DESCRIPTION =
  'The number system the cell computes in. complex, the default, gives every function its ' +
  'value over ℂ (sqrt(-1) is i). real computes in ℝ: values outside a function’s real ' +
  'domain are NaN and are not drawn.';

/**
 * The `numbers` row (ADR D30 §5, ticket 0212): a choice between the
 * default, `complex` (no key), and `real`. Setting it adds or removes
 * the cell's `numbers` key; the text is untouched. A bad value written in
 * the JSON is shown with the schema's message.
 */
function numbersRow(input: CellStyleInput): StyleRow | null {
  const { numbers, description } = input;
  if (numbers === undefined && !description?.drawnAs) return null;
  const at = ['cells', input.index, 'numbers'];
  const problem = input.diagnostics.find(
    d =>
      d.severity === 'error' &&
      d.path !== undefined &&
      d.path.length === at.length &&
      d.path.every((p, i) => p === at[i])
  );
  const value =
    typeof numbers === 'string' ? numbers : numbers === undefined ? undefined : String(numbers);
  return {
    name: 'numbers',
    label: 'Numbers',
    control: 'enum',
    choices: ['real'],
    value,
    source: value !== undefined ? 'cell' : 'default',
    inherited: 'complex',
    inheritedText: 'complex',
    description: NUMBERS_DESCRIPTION,
    perSample: 'no',
    ...(problem ? { invalid: problem.message } : {}),
  };
}

/**
 * A cell's style rows: `display.type` when its meaning offers a choice
 * (or the cell sets one), then each property its drawing declares, in
 * declaration order, then any property the cell sets that its drawing
 * does not declare. Those are not hidden: a 0417 `code` at the property
 * makes the row dimmed with the diagnostic's explanation. A cell that
 * draws nothing has rows only for what it sets. Empty when there is
 * nothing to show.
 */
export function cellStyleRows(input: CellStyleInput): StyleRow[] {
  const own = displayOf(input.display);
  const plot = displayOf(input.plotDisplay);
  const { description, support } = input;
  const drawing = description?.properties ? { properties: description.properties } : undefined;
  const notes = notesAt(input.diagnostics, ['cells', input.index, 'display']);
  const varies = description?.variables && {
    names: description.variables,
    where: variesWhere(description),
  };
  const rows: StyleRow[] = [];
  const numbers = numbersRow(input);
  if (numbers) rows.push(numbers);

  const choices = description?.displayTypes ?? [];
  if (choices.length > 1 || own.type !== undefined) {
    const fallback = choices[0];
    rows.push(
      withNotes(
        {
          name: 'type',
          label: 'Type',
          control: 'type',
          choices: choices.length > 0 ? choices : typeof own.type === 'string' ? [own.type] : [],
          value: own.type,
          source: own.type !== undefined ? 'cell' : 'default',
          inherited: fallback,
          inheritedText: fallback ?? '',
          description: `How to draw ${description?.type ? `this value, ${description.type}` : 'the cell'}.`,
          perSample: 'no',
        },
        notes.get('type')
      )
    );
  }

  const row = (
    name: string,
    prop: DisplayPropertyLike | undefined,
    declared: boolean,
    idle = false
  ) => {
    const value = own[name];
    const fromPlot = plot[name];
    // Ticket 2050: what the plot draws with, the theme's default where
    // the style gives one (a text's halo is the theme's background).
    // Ticket 2062: a default color that is an expression is drawn only
    // where the plot says so (`describe(id).defaults`): a field whose
    // plot-level `color` takes its place does not draw it.
    const declaredDefault =
      description !== undefined &&
      prop?.type === 'color' &&
      typeof prop.default === 'string' &&
      isColorExpression(prop.default, support.parseColor)
        ? undefined
        : prop?.default;
    const inherited = fromPlot ?? themeDefault(description, name) ?? declaredDefault;
    // Ticket 0499: whether it varies is the pipeline's answer, not a
    // match on the text, which misses a variable read through a definition.
    const per =
      declared && prop?.perSample
        ? typeof value === 'string' && description?.perSample?.includes(name)
          ? 'varies'
          : 'allowed'
        : 'no';
    rows.push(
      withNotes(
        {
          name,
          ...labelOf(prop, declared),
          group: declared || (input.undrawn && prop) ? prop?.group : OTHER_GROUP,
          control: controlOf(prop),
          prop,
          choices: choicesOf(prop),
          keyword: keywordOf(prop),
          value,
          source: value !== undefined ? 'cell' : fromPlot !== undefined ? 'plot' : 'default',
          inherited,
          inheritedText: formatStyleValue(inherited),
          description: prop?.summary ?? prop?.description ?? 'No drawing declares this property.',
          perSample: per,
          ...(opensCodeBox(prop) ? { expression: true } : {}),
          ...(per === 'no' || !varies ? {} : { varies }),
          ...(idle ? { idle } : {}),
          // Ticked, or a condition, and still no handle: say why.
          ...(name === 'point-draggable' &&
          description?.fixed !== undefined &&
          (value ?? inherited) !== false
            ? { remark: `Not draggable: ${description.fixed}.` }
            : {}),
        },
        notes.get(name)
      )
    );
  };

  // Ticket 2515: a property that has no effect now (a contour family the
  // field's coordinates do not draw) is left out, unless the cell sets it.
  const applies = (prop: DisplayPropertyLike) => {
    if (!prop.when || own[prop.name] !== undefined) return true;
    const at = prop.when.property;
    const now = own[at] ?? plot[at] ?? drawing?.properties.find(p => p.name === at)?.default;
    // An expression may pick any of its choices (ticket 2693).
    const values = drawing?.properties.find(p => p.name === at)?.values;
    if (values && typeof now === 'string' && !values.includes(now)) return true;
    return now === prop.when.equals;
  };
  for (const prop of drawing?.properties ?? []) {
    if (applies(prop)) row(prop.name, prop, true);
    else if (input.idle) row(prop.name, prop, true, true);
  }
  for (const name of Object.keys(own)) {
    if (name === 'type' || drawing?.properties.some(p => p.name === name)) continue;
    const key = support.cellKeys?.find(p => p.name === name);
    row(name, key ?? anyDeclaration(support.properties, name), key !== undefined);
  }
  return bodyFirst(byGroup(rows));
}

/**
 * A cell's rows with the group of the drawing's own color first, after
 * the rows that have no group (ticket 2515): a field is its fill before
 * it is its shading or its contours, whatever order they are declared in.
 */
function bodyFirst(rows: StyleRow[]): StyleRow[] {
  const body = rows.find(
    r => r.prop?.drawing !== undefined && r.name === `${r.prop.drawing}-color`
  )?.group;
  if (body === undefined) return rows;
  const rank = (r: StyleRow) => (r.group === undefined ? 0 : r.group === body ? 1 : 2);
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map(x => x.r);
}

/** The heading of a cell's rows its drawing does not declare (0417). */
export const OTHER_GROUP = 'Not for this drawing';

/** A `display.type` in words for a heading: `complex-field` is `Complex field`. */
export function drawingWords(type: string | undefined): string {
  if (type === undefined) return 'Every drawing';
  const words = type.replace(/-/g, ' ');
  return words[0].toUpperCase() + words.slice(1);
}

/**
 * A row's label (D47 N5): its declaration's words. A property shown
 * away from its own drawing (a cell's row it does not declare, ticket
 * 0417) names its drawing too, `Line color`, since `Color` alone would
 * not say whose. Nothing declared: the name as written.
 */
function labelOf(prop: DisplayPropertyLike | undefined, declared: boolean): { label?: string } {
  if (prop?.label === undefined) return {};
  if (declared || prop.drawing === undefined) return { label: prop.label };
  return { label: `${drawingWords(prop.drawing)} ${prop.label.toLowerCase()}` };
}

/**
 * The rows with each group's together, in the order the groups first
 * appear, rows without a group first. The group that holds the bare
 * names every drawing has (`visible`, `omit`) goes after the drawing's
 * own, and the rows its drawing does not declare last.
 */
function byGroup(rows: readonly StyleRow[]): StyleRow[] {
  const order: (string | undefined)[] = [];
  for (const r of rows) if (!order.includes(r.group)) order.push(r.group);
  const bare = rows.find(r => r.prop !== undefined && r.prop.drawing === undefined && r.prop.label);
  const rank = (g: string | undefined) =>
    g === undefined ? 0 : g === OTHER_GROUP ? 3 : bare !== undefined && g === bare.group ? 2 : 1;
  // By index: `sort` puts an undefined element last without asking.
  const ranked = order.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i);
  return ranked.flatMap(({ g }) => rows.filter(r => r.group === g));
}

/** The style's default for `name` that `describe()` reports (ticket 2050), if any. */
function themeDefault(
  description: DescriptionLike | undefined,
  name: string
): DisplayValueLike | undefined {
  const defaults = description?.defaults;
  return defaults && Object.hasOwn(defaults, name) ? defaults[name] : undefined;
}

// ---- Several cells at once (D61 F6) ----

/** A cell's own content, which is never wanted the same on several. */
const ONE_CELL_ONLY = new Set(['type', 'axes', 'point-drags', 'numbers']);

/** Whether two display values are the same: two expressions are when their text is. */
const sameStyleValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * One row for what several cells have for a property: the value they all
 * write, the one they all inherit, or `mixed`.
 */
function mergeRow(parts: readonly StylePart[]): StyleRow {
  const have = parts.flatMap(p => (p.row ? [p.row] : []));
  const base = have.find(r => r.group !== OTHER_GROUP) ?? have[0];
  const written = have.filter(r => r.value !== undefined).length;
  const sameValue = written === have.length && have.every(r => sameStyleValue(r.value, base.value));
  const sameInherited = have.every(
    r => r.inheritedText === base.inheritedText && sameStyleValue(r.inherited, base.inherited)
  );
  const mixed = !sameValue && !(written === 0 && sameInherited);
  // The same mistake in every cell, as when it is typed here, is the row's own (ticket 2680).
  const said = have[0]?.invalid;
  const shared =
    said !== undefined && have.every(r => r.invalid === said && !r.notApplying) ? said : undefined;
  const reports = shared ? 0 : have.filter(r => r.notApplying ?? r.invalid).length;
  const {
    notApplying: _notApplying,
    invalid: _invalid,
    idle: _idle,
    varies: _varies,
    ...shown
  } = base;
  const perSample = have.every(r => r.perSample === 'varies')
    ? 'varies'
    : have.every(r => r.perSample !== 'no')
      ? 'allowed'
      : 'no';
  const all = have.flatMap(r => r.varies ?? []);
  const varies = all.length > 0 && {
    names: [...new Set(all.flatMap(v => v.names))],
    where: all.every(v => v.where === all[0].where) ? all[0].where : 'over each drawing',
  };
  return {
    ...shown,
    value: sameValue ? base.value : undefined,
    inherited: !mixed && sameInherited ? base.inherited : undefined,
    inheritedText: !mixed && sameInherited ? base.inheritedText : 'mixed',
    source: mixed
      ? 'mixed'
      : sameValue
        ? 'cell'
        : have.every(r => r.source === 'plot')
          ? 'plot'
          : 'default',
    perSample,
    ...(perSample === 'no' || !varies ? {} : { varies }),
    parts,
    written,
    ...(shared ? { invalid: shared } : {}),
    ...(reports > 0
      ? {
          reported: `${reports} of ${have.length} cells report${reports === 1 ? 's' : ''} a problem with it; the cell's own style says what`,
        }
      : {}),
  };
}

/**
 * The rows of several cells as one panel's (D61 F6): the union of their
 * rows (`cellStyleRows` with `idle`), by name, in the order the drawing
 * declares them. One that applies to no cell is left out.
 */
export function mergedStyleRows(
  cells: readonly { id: string; rows: readonly StyleRow[] }[]
): StyleRow[] {
  const order: string[] = [];
  for (const { rows } of cells) {
    let at = 0;
    for (const { name } of rows) {
      if (ONE_CELL_ONLY.has(name)) continue;
      const known = order.indexOf(name);
      if (known < 0) order.splice(at++, 0, name);
      else at = known + 1;
    }
  }
  const merged = order.flatMap(name => {
    const parts = cells.map(({ id, rows }) => ({ id, row: rows.find(r => r.name === name) }));
    return parts.some(p => p.row && !p.row.idle) ? [mergeRow(parts)] : [];
  });
  return bodyFirst(byGroup(merged));
}

/**
 * What changing a row over several cells writes: the value, in each cell
 * whose drawing has the property (or that sets it all the same);
 * undefined takes it from each that writes it.
 */
export function styleWrites(
  row: StyleRow | undefined,
  value: DisplayValueLike | undefined
): StyleWrite[] {
  return (row?.parts ?? []).flatMap(({ id, row: own }) => {
    if (!own || (own.value === undefined && (value === undefined || own.group === OTHER_GROUP)))
      return [];
    return [{ id, name: own.name, value }];
  });
}

/** The cells of one drawing type in a panel over several cells (D61 F6). */
export interface StyleSection {
  /** The `display.type` in effect: `line`, `point`. */
  type: string;
  /** `Points · 3`. */
  title: string;
  rows: StyleRow[];
}

/** A type's word, for one drawing or several: `Point`, `Points`. */
function typeWords(type: string, n: number): string {
  if (type === 'text') return 'Text';
  if (type === 'tex') return 'TeX';
  const words = drawingWords(type);
  return n === 1 || words.endsWith('s') ? words : `${words}s`;
}

/**
 * Cells that draw, as a panel's sections: one for each drawing type, in
 * the order each first appears, with its cells' rows merged.
 */
export function styleSections(
  cells: readonly { id: string; input: CellStyleInput }[]
): StyleSection[] {
  const byType = new Map<string, { id: string; rows: StyleRow[] }[]>();
  for (const { id, input } of cells) {
    const { description } = input;
    const type =
      description?.properties?.find(p => p.drawing !== undefined)?.drawing ??
      description?.drawnAs ??
      undefined;
    if (type === undefined) continue;
    const rows = cellStyleRows({ ...input, idle: true });
    byType.set(type, [...(byType.get(type) ?? []), { id, rows }]);
  }
  return [...byType].map(([type, own]) => ({
    type,
    title: `${typeWords(type, own.length)} · ${own.length}`,
    rows: mergedStyleRows(own),
  }));
}

/** Each cell's own rows of a list over several cells, those that apply. */
function rowsByCell(rows: readonly StyleRow[]): { id: string; rows: StyleRow[] }[] {
  const out = new Map<string, StyleRow[]>();
  for (const r of rows) {
    for (const { id, row } of r.parts ?? []) {
      if (row && !row.idle) out.set(id, [...(out.get(id) ?? []), row]);
    }
  }
  return [...out].map(([id, own]) => ({ id, rows: own }));
}

export interface PlotStyleInput {
  /** The definition's top-level `display`. */
  plotDisplay: unknown;
  /** The properties of each drawing the plot draws now (`describe()`'s `properties` per cell). */
  drawings: readonly (readonly DisplayPropertyLike[])[];
  /** Every diagnostic, to find those at `['display', name]`. */
  diagnostics: readonly DiagnosticLike[];
  support: StyleSupport;
}

/**
 * The plot-level rows (ticket 0361, D16 2026-12-11): each property the
 * plot's drawings declare, once, in declaration order, then any other
 * the plot sets. A value here is a default for every cell that sets
 * none, an expression included (D58 P11); its field is plain text, with
 * no `f(x)` mark, since what it varies in is each cell's own.
 * When the drawings that declare a name differ in its default, the
 * inherited value is "varies by drawing".
 */
export function plotStyleRows(input: PlotStyleInput): StyleRow[] {
  const own = displayOf(input.plotDisplay);
  const { support } = input;
  const notes = notesAt(input.diagnostics, ['display']);
  // In the declarations' order (ticket 0361); each drawing once.
  const present = new Set(input.drawings);
  const declared = support.properties.map(d => d.properties).filter(d => present.has(d));
  const others = [...present].filter(d => !declared.includes(d));
  const byName = new Map<string, DisplayPropertyLike[]>();
  for (const d of [...declared, ...others]) {
    for (const p of d) byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  }
  for (const name of Object.keys(own)) {
    if (byName.has(name)) continue;
    const p = anyDeclaration(support.properties, name);
    byName.set(name, p ? [p] : []);
  }
  const rows: StyleRow[] = [];
  for (const [name, decls] of byName) {
    const prop = decls[0];
    const defaults = new Set(decls.map(p => String(p.default)));
    const inherited = defaults.size === 1 ? prop?.default : undefined;
    const value = own[name];
    // A plain field at plot level: no `f(x)`.
    rows.push(
      withNotes(
        {
          name,
          ...labelOf(prop, true),
          // Several drawings share this panel: the heading names the
          // drawing, then the group (`Complex field: Grid`).
          ...(prop?.group !== undefined ? { group: plotGroup(prop) } : {}),
          control: controlOf(prop),
          prop,
          choices: choicesOf(prop),
          keyword: keywordOf(prop),
          value,
          source: value !== undefined ? 'plot' : 'default',
          inherited,
          inheritedText:
            prop === undefined
              ? ''
              : inherited === undefined
                ? 'varies by drawing'
                : String(inherited),
          description: prop?.summary ?? prop?.description ?? 'No drawing declares this property.',
          perSample: 'no',
          ...(opensCodeBox(prop) ? { expression: true } : {}),
        },
        notes.get(name)
      )
    );
  }
  return byGroup(rows);
}

/** One kind of drawing in Plot settings' "Defaults for drawings" (ticket 2524). */
export interface DrawingDefaults {
  /** The `display.type` in effect (`point`); empty for the rows no drawing here declares. */
  type: string;
  /** `Points · 5`. */
  title: string;
  /** Its plot-level rows, grouped by part, as a cell's style is. */
  rows: StyleRow[];
}

/** The input of `drawingDefaults`: the plot's `display` and each cell's description. */
export interface DrawingDefaultsInput {
  plotDisplay: unknown;
  /** Each cell's `describe()` result, in order. */
  descriptions: readonly (DescriptionLike | undefined)[];
  diagnostics: readonly DiagnosticLike[];
  support: StyleSupport;
}

/**
 * The plot-level `display` by kind of drawing (ticket 2524 §3): one
 * entry per `display.type` the plot draws, in the order each first
 * appears, holding that kind's rows of `plotStyleRows` under its own
 * groups (`Halo`, not `Point: Halo`). A kind the plot does not draw is
 * not listed; a value the plot's `display` sets that none of its kinds
 * declares is kept, in a last entry of type `''`, so it can be read and
 * removed.
 */
export function drawingDefaults(input: DrawingDefaultsInput): DrawingDefaults[] {
  const byType = new Map<string, { count: number; properties: readonly DisplayPropertyLike[] }>();
  for (const description of input.descriptions) {
    const properties = description?.properties;
    if (!properties) continue;
    const type = properties.find(p => p.drawing !== undefined)?.drawing ?? description.drawnAs;
    if (!type) continue;
    const known = byType.get(type);
    byType.set(type, {
      count: (known?.count ?? 0) + 1,
      properties: known?.properties ?? properties,
    });
  }
  const all = plotStyleRows({
    plotDisplay: input.plotDisplay,
    drawings: [...byType.values()].map(k => k.properties),
    diagnostics: input.diagnostics,
    support: input.support,
  });
  const regroup = (r: StyleRow): StyleRow => ({
    ...r,
    group: r.prop?.group ?? drawingWords(r.prop?.drawing),
  });
  const placed = new Set<string>();
  const out: DrawingDefaults[] = [];
  for (const [type, { count, properties }] of byType) {
    const names = new Set(properties.map(p => p.name));
    const rows = all.filter(r => names.has(r.name)).map(regroup);
    for (const r of rows) placed.add(r.name);
    out.push({ type, title: `${typeWords(type, count)} · ${count}`, rows: byGroup(rows) });
  }
  const rest = all.filter(r => !placed.has(r.name));
  if (rest.length > 0) out.push({ type: '', title: 'Not drawn here', rows: rest });
  return out;
}

/**
 * A plot-level row's heading: its drawing in words, then its group,
 * unless they are the same words (`Line`); a bare name's is "Every
 * drawing".
 */
function plotGroup(prop: DisplayPropertyLike): string {
  const drawing = drawingWords(prop.drawing);
  if (prop.drawing === undefined || prop.group === undefined) return drawing;
  return prop.group.toLowerCase() === drawing.toLowerCase() ? drawing : `${drawing}: ${prop.group}`;
}

/** A CSS `linear-gradient` of a color map, or null when it is unknown. */
export function colormapGradient(
  name: string,
  colormap: StyleSupport['colormap'],
  stops = 9
): string | null {
  if (!colormap) return null;
  const parts: string[] = [];
  for (let i = 0; i < stops; i++) {
    const c = colormap(name, i / (stops - 1));
    if (!c) return null;
    const [r, g, b] = c.map(x => Math.round(Math.min(1, Math.max(0, x)) * 255));
    parts.push(`rgb(${r} ${g} ${b})`);
  }
  return `linear-gradient(to right, ${parts.join(', ')})`;
}

/**
 * The dash row's preview (ticket 0711): an SVG `stroke-dasharray` for a
 * line `lineWidth` wide with round caps, drawing the lengths the plot
 * draws: `''` for solid, null when the value is not a dash. A dash's
 * round ends lie inside its visible length (ticket 0671), so the
 * center-line segment is the length less the width (0, a dot, when the
 * length is no more than the width) and its gap grows by as much.
 */
export function dashPreview(
  value: DisplayValueLike | undefined,
  lineWidth: number,
  dash: StyleSupport['dash']
): string | null {
  const w = Math.max(0, lineWidth);
  let lengths: readonly number[];
  if (dash) {
    lengths = dash(value, w);
    if (lengths.length === 0) return value === 'solid' || value === undefined ? '' : null;
  } else if (value === 'solid' || value === undefined) {
    return '';
  } else if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(v => Number.isFinite(v) && v >= 0) &&
    value.some(v => v > 0)
  ) {
    lengths = value.length % 2 === 1 ? [...value, ...value] : value;
  } else {
    return null;
  }
  const out: number[] = [];
  for (let i = 0; i + 1 < lengths.length; i += 2) {
    const cap = Math.min(lengths[i], w);
    out.push(lengths[i] - cap, lengths[i + 1] + cap);
  }
  return out.map(v => +v.toFixed(3)).join(' ');
}

/** `#rrggbb` for a color's text, for `<input type="color">`; null when it does not parse. */
export function hexColor(text: string, parseColor: StyleSupport['parseColor']): string | null {
  const rgba = parseColor?.(text);
  if (!rgba) return /^#[0-9a-f]{6}$/i.test(text.trim()) ? text.trim().toLowerCase() : null;
  return `#${rgba
    .slice(0, 3)
    .map(x =>
      Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

/**
 * Whether a color row's text is a color expression (D40 C9; tickets
 * 1317, 2062): not empty, not a keyword (`auto`, `none`), and not a
 * color the swatch can show. The swatch and the opacity control do not
 * rewrite it; its text is the truth.
 */
export function isColorExpression(text: string, parseColor: StyleSupport['parseColor']): boolean {
  const t = text.trim();
  if (t === '' || t === 'auto' || t === 'none') return false;
  return hexColor(t, parseColor) === null && t.includes('(');
}

/**
 * A color's opacity, 0–1 (ticket 2051), for the opacity beside the
 * swatch; null when it does not parse (a keyword such as `none`). A
 * color without alpha is opaque.
 */
export function colorAlpha(text: string, parseColor: StyleSupport['parseColor']): number | null {
  const rgba = parseColor?.(text);
  if (!rgba) return /^#[0-9a-f]{6}$/i.test(text.trim()) ? 1 : null;
  const a = rgba[3] ?? 1;
  return Number.isFinite(a) ? Math.min(1, Math.max(0, a)) : 1;
}

/**
 * The color the swatch's `#rrggbb` and an opacity (0–1) write (ticket
 * 2051): `#rrggbb` while opaque, so a definition without alpha is
 * written as before, else `#rrggbbaa`.
 */
export function colorWithAlpha(hex: string, alpha: number): string {
  const rgb = hex.trim().toLowerCase().slice(0, 7);
  const a = Math.round(Math.min(1, Math.max(0, Number.isFinite(alpha) ? alpha : 1)) * 255);
  return a === 255 ? rgb : `${rgb}${a.toString(16).padStart(2, '0')}`;
}

/** An opacity as the control shows it: a whole percent. */
export function alphaPercent(alpha: number): number {
  return Math.round(alpha * 100);
}

/** One `colormap(t, name)` in an expression's text (D64 M1). */
export interface MapCall {
  /** The map it draws: `viridis`, the theme's for a role. */
  name: string;
  /** The theme's role, when the map is written `@diverging` or, for `@sequential`, left out. */
  role?: MapRole;
  /** Half-open offsets of `colormap` in the text, where the chip sits. */
  start: number;
  end: number;
  /**
   * What a pick replaces: from the comma before the name to the closing
   * parenthesis, or the empty span at it when there is no name.
   */
  cut: [number, number];
}

/** A map's name as written: `'viridis'` or `"viridis"`. */
const QUOTED = /^(['"])([A-Za-z]+)\1$/;

/**
 * Every `colormap` call whose map is a built-in one, by name or by the
 * theme's role, in `text`, in order (tickets 1319, 2531): found anywhere
 * in the expression, not only at its root, and never inside a string.
 */
export function mapCalls(
  text: string,
  maps: readonly ColorMapLike[],
  themeMaps: Readonly<Record<MapRole, string>> = DEFAULT_THEME_MAPS
): MapCall[] {
  const names = new Set(maps.map(m => m.name));
  const out: MapCall[] = [];
  const word = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|@?[A-Za-z_][A-Za-z0-9_]*/g;
  for (const m of text.matchAll(word)) {
    if (m[0] !== 'colormap') continue;
    const end = m.index + m[0].length;
    const open = text.slice(end).search(/\S/);
    if (open < 0 || text[end + open] !== '(') continue;
    const args = topLevelArgs(text, end + open);
    if (!args) continue;
    const { commas, close } = args;
    if (commas.length === 0) {
      out.push({
        name: themeMaps.sequential,
        role: 'sequential',
        start: m.index,
        end,
        cut: [close, close],
      });
      continue;
    }
    if (commas.length !== 1) continue;
    const written = text.slice(commas[0] + 1, close).trim();
    const quoted = QUOTED.exec(written);
    const role = MAP_ROLES.find(r => written === `@${r}`);
    const cut: [number, number] = [commas[0], close];
    if (quoted && names.has(quoted[2])) out.push({ name: quoted[2], start: m.index, end, cut });
    else if (role) out.push({ name: themeMaps[role], role, start: m.index, end, cut });
  }
  return out;
}

/** The top-level commas of the call whose `(` is at `open`, and its `)`; undefined if unclosed. */
function topLevelArgs(text: string, open: number): { commas: number[]; close: number } | undefined {
  const commas: number[] = [];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') {
      const shut = text.indexOf(c, i + 1);
      if (shut < 0) return undefined;
      i = shut;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return { commas, close: i };
    } else if (c === ',' && depth === 1) commas.push(i);
  }
  return undefined;
}

/** What a pick writes: a map by name, or the theme's by role. */
export type MapChoice = { name: string } | { role: MapRole };

/** Stand for a map's chip and a constant color's in `chipped`: characters no expression holds. */
export const CHIP_MARK = '\u0001';
export const COLOR_MARK = '\u0002';

/**
 * `text` with a mark before each call that has a chip, in order: what the
 * source field holds, chips and all.
 */
export function chipped(text: string, calls: readonly (MapCall | ColorCall)[]): string {
  let out = '';
  let at = 0;
  for (const call of calls) {
    out += text.slice(at, call.start) + ('css' in call ? COLOR_MARK : CHIP_MARK);
    at = call.start;
  }
  return out + text.slice(at);
}

/**
 * `text` with the map of `call` replaced by `choice`: only its second
 * argument changes. The theme's sequential map is `colormap(t)`, with none.
 */
export function withMap(text: string, call: MapCall, choice: MapChoice): string {
  const written =
    'role' in choice
      ? choice.role === 'sequential'
        ? ''
        : `, @${choice.role}`
      : `, '${choice.name}'`;
  return text.slice(0, call.cut[0]) + written + text.slice(call.cut[1]);
}

/**
 * Whether a row's text is an expression, which gets the panel's full
 * width (ticket 1319): a color expression, or for a
 * number or a condition anything that is not a number, a list of
 * numbers, a boolean or one of the property's keywords.
 */
export function isExpressionText(
  row: Pick<StyleRow, 'control' | 'prop'>,
  text: string,
  parseColor: StyleSupport['parseColor']
): boolean {
  const t = text.trim();
  if (row.control === 'color') return isColorExpression(t, parseColor);
  // Ticket 2693: a choice's text that is none of its choices.
  if (row.control === 'enum')
    return row.prop?.expression === true && t !== '' && !row.prop.values?.includes(t);
  const condition = row.control === 'text' && row.prop?.type === 'condition';
  if (row.control !== 'number' && !condition) return false;
  if (t === '' || NUMBER.test(t) || t === 'true' || t === 'false') return false;
  if (t === 'auto' || t === 'none' || row.prop?.keywords?.includes(t)) return false;
  if (Array.isArray(parseStyleInput(row.control, t, row.prop))) return false;
  return /[A-Za-z_]/.test(t);
}

/**
 * Whether a row is a checkbox (ticket 2677): a boolean, or a condition
 * that is often just on or off (`visible`, `readout`), whose ƒ opens the
 * expression. `omit` says where, so it is text.
 */
export function isCheckRow(row: Pick<StyleRow, 'control' | 'prop' | 'name'>): boolean {
  return row.control === 'boolean' || (row.prop?.type === 'condition' && row.name !== 'omit');
}

/** Whether a checkbox row sets nothing and inherits a condition that is not just on or off. */
export function inheritsCondition(row: Pick<StyleRow, 'value' | 'inherited'>): boolean {
  const from = row.inherited;
  return row.value === undefined && typeof from === 'string' && from !== 'true' && from !== 'false';
}

/** What a click that makes a checkbox `on` writes: nothing where the row inherits that. */
export function checkedValue(
  row: Pick<StyleRow, 'inherited'>,
  on: boolean
): DisplayValueLike | undefined {
  return String(row.inherited) === String(on) ? undefined : on;
}

/** What a card's header says of its rows (ticket 2515). */
export interface CardSummary {
  /** One line: `off`, what is set (`width 3 · color #d7362b`), or nothing. */
  text: string;
  /** The part is not drawn: its opacity, or a shading's strength, is 0. */
  off: boolean;
  /** Whether the card starts open: it holds something the cell sets or a note, and is not off. */
  open: boolean;
}

/**
 * A group's summary for its card's header: `off` when the part is not
 * drawn, else the first two values set at this level, else how many come
 * from the plot, else that its points cannot be dragged, else nothing: a
 * word there reads as something set (ticket 2860). An expression is `ƒ` and a list its length: the header has no room for
 * either.
 */
export function cardSummary(rows: readonly StyleRow[]): CardSummary {
  // Over several cells the part is off when each cell's is (D61 F6).
  const each = rows.some(r => r.parts) ? rowsByCell(rows).map(c => cardSummary(c.rows)) : undefined;
  const zero = (r: StyleRow | undefined) => r !== undefined && (r.value ?? r.inherited) === 0;
  // Its opacity or a shading's strength is 0, or its own width is: the
  // first width of the card, since a contour's card has its halo's too.
  const visible = visibleRow(rows);
  // Twins (ticket 2515) are off when each is.
  const groups = [...new Set(rows.map(r => r.group))];
  const twins =
    each === undefined && groups.length > 1
      ? groups.map(g => cardSummary(rows.filter(r => r.group === g)))
      : undefined;
  const off =
    each?.every(c => c.off) ??
    twins?.every(c => c.off) ??
    (visible !== undefined
      ? (visible.value ?? visible.inherited) === false
      : rows.some(r => /-opacity$|shading-strength$/.test(r.name) && zero(r)) ||
        zero(rows.find(r => r.name.endsWith('-width'))));
  const set = rows.filter(r => r.value !== undefined || (r.written ?? 0) > 0);
  const noted = rows.some(r => (r.notApplying ?? r.invalid ?? r.reported) !== undefined);
  const short = (r: StyleRow) => {
    const v = r.value;
    // A list of names (`axes`, ticket 2555) as written: it is short.
    if (Array.isArray(v) && r.prop?.type === 'names') return v.join(', ');
    // A list (a palette, contour levels) by its length: its text never fits.
    if (Array.isArray(v)) {
      return `${v.length} ${v.every(x => typeof x === 'string') ? 'colors' : 'values'}`;
    }
    const text = formatStyleValue(v);
    return text.includes('(') || text.length > 14 ? 'ƒ' : text;
  };
  const words = set
    .slice(0, 2)
    .map(r => `${(r.label ?? r.name).toLowerCase()} ${r.source === 'mixed' ? 'mixed' : short(r)}`);
  if (set.length > 2) words.push(`+${set.length - 2}`);
  const fromPlot = rows.filter(r => r.source === 'plot').length;
  const text = off
    ? 'off'
    : words.length > 0
      ? words.join(' · ')
      : fromPlot > 0
        ? `${fromPlot} from the plot`
        : rows.some(r => r.remark !== undefined && !r.parts)
          ? 'not draggable'
          : '';
  return { text, off, open: noted || (!off && set.length > 0) };
}

/** A plot style group's `-visible` row, which turns its part on and off; a drawing has none. */
function visibleRow(rows: readonly StyleRow[]): StyleRow | undefined {
  return rows.find(r => r.control === 'boolean' && r.name.endsWith('-visible') && !r.parts);
}

/** A card's switch (ticket 2515): the property that turns its part off, and what a click writes. */
export interface CardSwitch {
  /** The property a click writes: the part's opacity or strength, else its width. */
  name: string;
  /** Whether the part is drawn now. */
  on: boolean;
  /** What a click writes: 0 to turn it off; to turn it on, a value, or `undefined` to clear a written 0. */
  write: DisplayValueLike | undefined;
}

/**
 * The switch of a group's card, or none. A part is off at zero (D58: no
 * on/off property), so the switch writes that zero to the part's
 * opacity, a shading's strength, or, where it has neither, its width;
 * and turns it on by clearing a written zero, or, where the inherited
 * value is the zero, by writing a value that shows (half opacity, a
 * strength of 1, a hairline, two pixels of halo). The card that holds
 * the drawing's own color has none: that is the drawing, not a part of
 * it, and `visible` hides it.
 */
export function cardSwitch(rows: readonly StyleRow[]): CardSwitch | undefined {
  // A part of the plot's style is shown by its `-visible` (D47): the switch is that.
  const visible = visibleRow(rows);
  if (visible) {
    const on = (visible.value ?? visible.inherited) !== false;
    const inheritsOn = visible.inherited !== false;
    return {
      name: visible.name,
      on,
      write: on ? false : visible.value === false && inheritsOn ? undefined : true,
    };
  }
  const own = (r: StyleRow, attribute: string) =>
    r.prop?.drawing !== undefined && r.name === `${r.prop.drawing}-${attribute}`;
  if (rows.some(r => own(r, 'color'))) return undefined;
  const zero = (r: StyleRow | undefined) => r !== undefined && (r.value ?? r.inherited) === 0;
  const fades = rows.filter(r => /-opacity$|shading-strength$/.test(r.name) && !own(r, 'opacity'));
  const width = rows.find(r => r.name.endsWith('-width'));
  const off = fades.find(zero) ?? (zero(width) ? width : undefined);
  if (off) {
    const shows = /-opacity$/.test(off.name) ? 0.5 : /-halo-width$/.test(off.name) ? 2 : 1;
    const inherits = off.value === 0 && off.inherited !== 0 && off.inherited !== undefined;
    return { name: off.name, on: false, write: inherits ? undefined : shows };
  }
  const key = fades[0] ?? width;
  return key ? { name: key.name, on: true, write: 0 } : undefined;
}

/** A card's switch as the panel shows it: one cell's part, or the same part of several (D61 F6). */
export interface SwitchState {
  state: 'on' | 'off' | 'mixed';
  /** The properties a click writes, named for its tooltip. */
  names: string[];
  /** What a click writes, by cell; `id` is empty in a panel over one thing. */
  writes: (StyleWrite & { from: DisplayValueLike | undefined })[];
}

/**
 * The switch of a group's rows. Over several cells it is on or off when
 * every cell's is, and `mixed` otherwise; a click on a mixed or an on
 * switch turns every one off, on an off switch every one on.
 */
export function switchState(rows: readonly StyleRow[]): SwitchState | undefined {
  const cells = rows.some(r => r.parts) ? rowsByCell(rows) : [{ id: '', rows }];
  const each = cells.flatMap(({ id, rows: own }) => {
    const now = cardSwitch(own);
    return now ? [{ id, now, from: own.find(r => r.name === now.name)?.value }] : [];
  });
  if (each.length === 0) return undefined;
  const on = each.filter(e => e.now.on).length;
  const state = on === 0 ? 'off' : on === each.length ? 'on' : 'mixed';
  const changed = state === 'mixed' ? each.filter(e => e.now.on) : each;
  return {
    state,
    names: [...new Set(changed.map(e => e.now.name))],
    writes: changed.map(({ id, now, from }) => ({ id, name: now.name, value: now.write, from })),
  };
}

/** A card of the panel (ticket 2515): one group, or several that have the same rows. */
export interface CardPlan {
  /** Its groups, in order: one, or the columns of a card of twins. */
  groups: string[];
  /** Its header: the group, or the twins' names with what they share (`Modulus · Argument contours`). */
  title: string;
  /** With several groups: each column's heading, its name without the shared words. */
  heads: string[];
  /** Indices into the rows, by group. */
  rows: number[][];
}

/**
 * The panel's cards, in order (ticket 2515). Neighboring groups that have
 * the same rows, at least three, under the same labels are twins: the
 * same part on different things, as a complex field's families of
 * contours are, and they share one card, a column each, so the reader
 * compares them across and does not scroll between them. Rows with no
 * group come as a card with no group.
 */
export function cardPlans(rows: readonly StyleRow[]): CardPlan[] {
  const plans: CardPlan[] = [];
  const labels = (plan: CardPlan) => plan.rows[0].map(i => rows[i].label ?? rows[i].name).join('|');
  rows.forEach((r, i) => {
    const last = plans[plans.length - 1];
    if (last && r.group === rows[i - 1]?.group) last.rows[last.rows.length - 1].push(i);
    else if (r.group === undefined) plans.push({ groups: [], title: '', heads: [], rows: [[i]] });
    else plans.push({ groups: [r.group], title: r.group, heads: [], rows: [[i]] });
  });
  const merged: CardPlan[] = [];
  for (const plan of plans) {
    const last = merged[merged.length - 1];
    const twin =
      last !== undefined &&
      last.groups.length > 0 &&
      plan.groups.length > 0 &&
      plan.rows[0].length >= 3 &&
      labels(last) === labels(plan);
    if (twin) {
      last.groups.push(...plan.groups);
      last.rows.push(...plan.rows);
    } else merged.push(plan);
  }
  for (const plan of merged) {
    if (plan.groups.length < 2) continue;
    // The words every name ends with are said once, after the names.
    const words = plan.groups.map(g => g.split(' '));
    let shared = 0;
    while (
      words.every(w => w.length > shared + 1) &&
      words.every(w => w[w.length - 1 - shared] === words[0][words[0].length - 1 - shared])
    )
      shared++;
    plan.heads = words.map(w => w.slice(0, w.length - shared).join(' '));
    const tail = shared > 0 ? ` ${words[0].slice(-shared).join(' ')}` : '';
    plan.title = `${plan.heads.join(' · ')}${tail}`;
  }
  return merged;
}

/** The count of rows that are kept but do not apply, for the toggle's badge. */
export function notApplyingCount(rows: readonly StyleRow[]): number {
  return rows.filter(r => r.notApplying).length;
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

export interface StylePanelOptions {
  /** What the panel is for, in its group label: `Style of wave`, `Defaults: Points · 3`. */
  label: string;
  support: StyleSupport;
  /**
   * Write `value` (undefined removes the property). `typing` is true
   * for a keystroke in a field, which the editor sends after a short
   * pause, and `'drag'` for a slider or a picker being dragged, sent
   * once a frame.
   * `end` is which end of a `range` row the value is (ticket 1411).
   */
  set(name: string, value: DisplayValueLike | undefined, typing: Typing, end?: 0 | 1): void;
  /** For rows over several cells (D61 F6): a switch, which may write another value in each. */
  setEach?(writes: readonly StyleWrite[]): void;
  /** Send a debounced edit now (a field lost focus). */
  flush(): void;
  /** The names the expression of a property may read (D63 S5); without it, none is completed. */
  names?: (property: string) => CompletionItems | undefined;
  /** The ranges the drawing measures now, for the tooltip of an expression that reads one (D65 F7). */
  measured?: () => Promise<readonly MeasuredRangeLike[]>;
}

export interface StylePanel {
  readonly element: HTMLElement;
  update(rows: readonly StyleRow[], label?: string): void;
}

interface RowView {
  el: HTMLElement;
  source: HTMLElement;
  note: HTMLElement;
  fx?: HTMLElement;
  field?: HTMLInputElement;
  /** A number's slider, beside its field (one-line rows). */
  slider?: HTMLInputElement;
  check?: HTMLInputElement;
  select?: HTMLSelectElement;
  /** A theme map row's ramp, beside its list (D64 M6). */
  ramp?: HTMLElement;
  swatch?: HTMLInputElement;
  /** The color's opacity in percent, beside the swatch (ticket 2051). */
  alpha?: HTMLInputElement;
  keyword?: HTMLButtonElement;
  /** A `range` row's two fields (ticket 1411). */
  ends?: [HTMLInputElement, HTMLInputElement];
  /** The reset to the default, on a row that offers one (ticket 1411). */
  reset?: HTMLButtonElement;
  /** The dash row's preview stroke (ticket 0711). */
  dashLine?: SVGLineElement;
  /** The dash row's list field is open with no list written yet ("custom…" chosen). */
  custom?: boolean;
  /** The anchor picker's nine buttons, in `ANCHOR_GRID` order (ticket 0470). */
  anchors?: HTMLButtonElement[];
  /** The anchor in effect, written beside the picker. */
  anchorValue?: HTMLElement;
  /** The expression field (ticket 1319), on a row that takes an expression. */
  expr?: ExprView;
}

/** A group's card (ticket 2515): a header that opens it, and its rows. */
interface CardView {
  el: HTMLElement;
  toggle: HTMLButtonElement;
  summary: HTMLElement;
  body: HTMLElement;
  /** The groups whose rows it holds. */
  groups: string[];
  /** Each group's switch, beside the card's header or over its column. */
  switches: Map<string, HTMLButtonElement>;
  /** Open or closed, once the card has been shown; the reader's toggle after that. */
  open?: boolean;
}

/** A row's expression field: its source, laid out over lines, with its chips (tickets 1319, 2520). */
interface ExprView {
  box: HTMLElement;
  /** An editable block, not a textarea: it holds a chip before each map's name and each color. */
  source: HTMLElement;
  menu: HTMLElement;
  /** The color input the color chips open, under whichever opened it. */
  picker: HTMLInputElement;
  /** The index of the color the picker edits, or -1. */
  picking: number;
  /** The source has focus. */
  editing: boolean;
  /** Opened by the `f(x)` mark on a value that is not an expression yet. */
  forced: boolean;
  painter: Painter | null;
  /** The columns the text was laid out to. */
  columns: number;
  /** The frame that lays out and paints, when one is due. */
  frame: number;
  /** The index of the map whose menu is open, or -1. */
  open: number;
  /** The property, for a preview's write. */
  name: string;
  /**
   * While a hovered map is previewed on the plot: the value the cell had
   * before (`undefined` when it set none), written back when the menu
   * closes with no map chosen.
   */
  previewFrom?: { value: DisplayValueLike | undefined };
  /** Stops listening for what closes the open menu. */
  unlisten?: () => void;
}

/** The dash select's entry that opens the list field (ticket 0711). */
const CUSTOM = '\u0000custom';
const SVG = 'http://www.w3.org/2000/svg';

let serial = 0;

/** The columns an expression field last had, for one not laid out yet: panels are about as wide. */
let lastColumns = 48;
/** A character's width in an expression field's font, by the font. */
const columnWidths = new Map<string, number>();
function columnWidth(el: HTMLElement): number {
  const win = el.ownerDocument.defaultView;
  const font = el.isConnected && win ? win.getComputedStyle(el).font : '';
  if (font === '') return 7;
  const known = columnWidths.get(font);
  if (known !== undefined) return known;
  const context = el.ownerDocument.createElement('canvas').getContext('2d');
  if (!context) return 7;
  context.font = font;
  const width = context.measureText('0').width || 7;
  columnWidths.set(font, width);
  return width;
}

/**
 * A row's identity for reuse: its name, its label (which changes when
 * the drawing that declares it is known, ticket 1095) and the shape of
 * its control.
 */
const rowKey = (r: StyleRow): string =>
  `${r.name}:${r.label ?? ''}:${r.control}:${r.perSample === 'no' ? '' : 'f'}:${r.keyword ?? ''}:${r.reset ? 'r' : ''}${r.parts ? 'm' : ''}`;

/**
 * A style panel: one row per property under its group's heading, each a
 * label (the declaration's words; the property's full name and its
 * description as the title, and for a screen reader), the control, and
 * where the value comes from. Rows are kept while the list of
 * properties is the same, so a field being typed in keeps its focus and
 * text while the plot answers.
 */
export function createStylePanel(doc: Document, options: StylePanelOptions): StylePanel {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const element = make('div', 'style-panel');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label);
  let signature = '';
  /** By `rowKey`: a row whose control changes is built afresh. */
  let views = new Map<string, RowView>();
  let current: readonly StyleRow[] = [];
  const rowNamed = (name: string) => current.find(r => r.name === name);
  /** The width a dash is previewed at: the drawing's when a plain number (at most 6), else 2. */
  const dashWidth = () => {
    // D47: `line-width`, or a shape's `<type>-line-width`.
    const width = current.find(r => r.name === 'line-width' || r.name.endsWith('-line-width'));
    const w = width?.value ?? width?.inherited;
    return typeof w === 'number' && w > 0 ? Math.min(w, 6) : 2;
  };

  /** By group: a card keeps its element, and whether it is open, while the panel lives. */
  const cards = new Map<string, CardView>();
  const showCard = (card: CardView) => {
    card.toggle.setAttribute('aria-expanded', String(card.open === true));
    card.body.hidden = card.open !== true;
  };
  /** What a switch last turned off, by cell and property: turning it on again writes that back. */
  const turnedOff = new Map<string, DisplayValueLike>();
  const switchFor = (card: CardView, group: string): HTMLButtonElement => {
    const known = card.switches.get(group);
    if (known) return known;
    const button = make('button', 'style-switch');
    button.type = 'button';
    button.setAttribute('role', 'switch');
    button.addEventListener('click', () => {
      const now = switchState(current.filter(r => r.group === group));
      if (!now) return;
      const writes = now.writes.map(({ id, name, value, from }) => {
        const key = `${id}>${name}`;
        const back = turnedOff.get(key);
        turnedOff.delete(key);
        if (now.state === 'off') return { id, name, value: back ?? value };
        if (from !== undefined) turnedOff.set(key, from);
        return { id, name, value };
      });
      if (options.setEach) options.setEach(writes);
      else for (const w of writes) options.set(w.name, w.value, false);
    });
    card.switches.set(group, button);
    return button;
  };
  const cardFor = (plan: CardPlan): CardView => {
    const key = plan.groups.join('|');
    const known = cards.get(key);
    if (known) return known;
    const el = make('section', 'style-card');
    const heading = make('div', 'style-card-heading');
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '5');
    const toggle = make('button', 'style-card-toggle');
    toggle.type = 'button';
    const body = make('div', 'style-card-body');
    body.id = `style-card-${++serial}`;
    toggle.setAttribute('aria-controls', body.id);
    const summary = make('span', 'style-card-summary');
    toggle.append(make('span', 'style-card-title', plan.title), summary);
    heading.append(toggle);
    el.append(heading, body);
    const card: CardView = { el, toggle, summary, body, groups: plan.groups, switches: new Map() };
    // One group: its switch is beside the header. Twins have one over each column.
    if (plan.groups.length === 1) heading.append(switchFor(card, plan.groups[0]));
    toggle.addEventListener('click', () => {
      card.open = card.open !== true;
      showCard(card);
    });
    cards.set(key, card);
    return card;
  };

  const build = (row: StyleRow): RowView => {
    const id = `style-${++serial}`;
    const el = make('div', 'style-row');
    el.dataset.name = row.name;
    el.dataset.control = row.control;
    const name = make('label', 'style-name');
    name.htmlFor = id;
    // D47 N5 (ticket 1095): words, not the long name, which the
    // tooltip gives with the description and which an edit writes.
    name.append(
      row.label === undefined
        ? make('code', undefined, row.name)
        : make('span', undefined, row.label)
    );
    // A tooltip shows text, so the description's code marks come off.
    const words = row.description.replace(/`/g, '');
    name.title = row.label === undefined ? words : `${row.name}: ${words}`;
    const desc = make(
      'span',
      'visually-hidden',
      row.label === undefined ? words : `${row.name}. ${words}`
    );
    desc.id = `${id}-desc`;
    const control = make('div', 'style-control');
    const source = make('span', 'style-source');
    source.id = `${id}-source`;
    const note = make('p', 'style-note');
    note.id = `${id}-note`;
    const view: RowView = { el, source, note };
    const describedBy = `${desc.id} ${source.id} ${note.id}`;
    // A note held still while the row had focus takes its place once
    // focus leaves the row (`showNote`).
    el.addEventListener('focusout', e => {
      if (el.contains(e.relatedTarget as Node | null)) return;
      queueMicrotask(() => {
        if (el.contains(doc.activeElement)) return;
        const now = rowNamed(row.name);
        if (now) showNote(view, now);
      });
    });

    if (row.perSample !== 'no' || row.expression) {
      // Ticket 1319: the mark opens the expression field, at the end of
      // the row's line. Pressed again it closes it, back to the number or
      // the color, unless the field holds an expression, which a slider
      // or a swatch cannot show.
      const fx = make('button', 'style-fx');
      fx.type = 'button';
      fx.addEventListener('mousedown', e => e.preventDefault());
      fx.addEventListener('click', e => {
        e.preventDefault();
        const ex = view.expr;
        if (!ex) return;
        if (ex.box.hidden) {
          editExpr(view, true);
          return;
        }
        const now = rowNamed(row.name);
        if (!now || isExpressionText(now, textUnder(ex.source), options.support.parseColor)) return;
        ex.forced = false;
        ex.editing = false;
        if (doc.activeElement === ex.source) ex.source.blur();
        options.flush();
        fillExpr(now, view);
        (view.field ?? view.check ?? view.select ?? view.swatch)?.focus();
      });
      view.fx = fx;
    }

    const set = (value: DisplayValueLike | undefined, typing: Typing = false) =>
      options.set(row.name, value, typing);

    if (row.control === 'range') {
      // Ticket 1411: a view range's two ends, each a number or an
      // expression (`-pi`), sent one end at a time.
      const fields = ([0, 1] as const).map(end => {
        const field = make('input', 'style-input');
        field.type = 'text';
        if (end === 0) field.id = id;
        field.spellcheck = false;
        field.setAttribute('autocomplete', 'off');
        field.setAttribute('autocapitalize', 'off');
        field.setAttribute('aria-label', `${row.name} ${end === 0 ? 'min' : 'max'}`);
        field.setAttribute('aria-describedby', describedBy);
        field.addEventListener('input', () =>
          options.set(row.name, parseStyleInput('number', field.value), true, end)
        );
        field.addEventListener('change', () => options.flush());
        field.addEventListener('keydown', e => {
          if ((e as KeyboardEvent).key !== 'Enter') return;
          e.preventDefault();
          options.flush();
        });
        return field;
      }) as [HTMLInputElement, HTMLInputElement];
      control.append(fields[0], make('span', 'style-range-to', 'to'), fields[1]);
      view.ends = fields;
    } else if (row.control === 'dash') {
      // Ticket 0711: the keywords as choices, "custom…" for a list typed
      // in the field beside it, and a preview of the pattern.
      const select = make('select', 'style-select');
      select.id = id;
      select.setAttribute('aria-describedby', describedBy);
      const field = make('input', 'style-input');
      field.type = 'text';
      field.spellcheck = false;
      field.placeholder = 'dash, gap, …';
      field.setAttribute('autocomplete', 'off');
      field.setAttribute('autocapitalize', 'off');
      field.setAttribute('aria-label', `${row.name}: lengths in CSS pixels, dash then gap`);
      field.setAttribute('aria-describedby', describedBy);
      select.addEventListener('change', () => {
        const v = select.value;
        view.custom = v === CUSTOM;
        if (v === CUSTOM) {
          field.hidden = false;
          field.focus();
          // Start from the pattern in effect, as a list; solid has none, so
          // nothing is written until one is typed.
          const typed = parseStyleInput('dash', field.value);
          const now = rowNamed(row.name);
          const lengths = Array.isArray(typed)
            ? typed
            : (options.support.dash?.(now?.value ?? now?.inherited, dashWidth()) ?? []);
          if (lengths.length > 0) {
            field.value = lengths.join(', ');
            set([...lengths]);
          }
          return;
        }
        field.value = '';
        set(v === '' ? undefined : v);
      });
      field.addEventListener('input', () => set(parseStyleInput('dash', field.value), true));
      field.addEventListener('change', () => options.flush());
      field.addEventListener('keydown', e => {
        if ((e as KeyboardEvent).key !== 'Enter') return;
        e.preventDefault();
        options.flush();
      });
      const svg = doc.createElementNS(SVG, 'svg');
      svg.setAttribute('class', 'style-dash');
      svg.setAttribute('viewBox', '0 0 56 14');
      svg.setAttribute('aria-hidden', 'true');
      const line = doc.createElementNS(SVG, 'line');
      line.setAttribute('x1', '3');
      line.setAttribute('x2', '53');
      line.setAttribute('y1', '7');
      line.setAttribute('y2', '7');
      line.setAttribute('stroke-linecap', 'round');
      svg.append(line);
      control.append(select, field, svg);
      view.select = select;
      view.field = field;
      view.dashLine = line;
    } else if (row.control === 'anchor') {
      // Ticket 0470: the nine anchors where they sit on a label's box, a
      // radio group with arrow keys (roving focus). Clicking the anchor
      // set on this level clears it, to inherit.
      name.removeAttribute('for');
      name.id = `${id}-name`;
      const grid = make('div', 'style-anchor');
      grid.id = id;
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-labelledby', name.id);
      grid.setAttribute('aria-describedby', describedBy);
      const cells = ANCHOR_GRID.flat();
      const buttons = cells.map(anchor => {
        const b = make('button', 'style-anchor-cell');
        b.type = 'button';
        b.dataset.anchor = anchor;
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-label', anchor);
        b.title = anchor;
        b.addEventListener('click', () => {
          const own = rowNamed(row.name)?.value;
          set(own === anchor ? undefined : anchor);
        });
        b.addEventListener('keydown', e => {
          const key = (e as KeyboardEvent).key;
          const i = cells.indexOf(anchor);
          const [r, c] = [Math.floor(i / 3), i % 3];
          const to =
            key === 'ArrowLeft'
              ? [r, c - 1]
              : key === 'ArrowRight'
                ? [r, c + 1]
                : key === 'ArrowUp'
                  ? [r - 1, c]
                  : key === 'ArrowDown'
                    ? [r + 1, c]
                    : null;
          if (!to) return;
          e.preventDefault();
          const [nr, nc] = to;
          if (nr < 0 || nr > 2 || nc < 0 || nc > 2) return;
          const next = buttons[nr * 3 + nc];
          next.focus();
          // A radio group selects as focus moves.
          set(cells[nr * 3 + nc]);
        });
        return b;
      });
      grid.append(...buttons);
      const value = make('code', 'style-anchor-value');
      value.setAttribute('aria-hidden', 'true');
      control.append(grid, value);
      view.anchors = buttons;
      view.anchorValue = value;
    } else if (isCheckRow(row)) {
      const check = make('input', 'style-check');
      check.type = 'checkbox';
      check.id = id;
      check.setAttribute('aria-describedby', describedBy);
      check.addEventListener('change', () => {
        const now = rowNamed(row.name) ?? row;
        // A condition from the plot, such as the editor's `selected`
        // (ticket 2868), holds some of the time: the first click turns it off.
        if (inheritsCondition(now)) check.checked = false;
        set(checkedValue(now, check.checked));
      });
      control.append(check);
      view.check = check;
      if (row.prop?.type === 'condition') view.expr = buildExpr(row, view, describedBy);
    } else if (row.control === 'enum' || row.control === 'type') {
      const select = make('select', 'style-select');
      select.id = id;
      select.setAttribute('aria-describedby', describedBy);
      select.addEventListener('change', () => {
        const v = select.value;
        if (v === '') set(undefined);
        else set(v);
      });
      if (isMapRow(row.name)) {
        const ramp = make('span', 'style-ramp');
        ramp.setAttribute('aria-hidden', 'true');
        control.append(ramp);
        view.ramp = ramp;
      }
      control.append(select);
      view.select = select;
      if (row.expression) view.expr = buildExpr(row, view, describedBy);
    } else {
      /** A color's opacity and its unit, after its text (swatch, text, opacity). */
      let opacity: HTMLElement[] = [];
      if (row.control === 'color') {
        // Ticket 2051: a native picker has no alpha, so the opacity sits
        // beside it. Picking a hue keeps the opacity; a new opacity keeps
        // the hue. Either writes `#rrggbb`, or `#rrggbbaa` when translucent.
        const parse = options.support.parseColor;
        /** The color in effect: the field's text, else the row's value or inherited one. */
        const effective = () => {
          const now = rowNamed(row.name);
          const typed = view.field?.value.trim() ?? '';
          return typed !== '' ? typed : formatStyleValue(now?.value ?? now?.inherited);
        };
        const write = (value: string, how: Typing = true) => {
          set(value, how);
          if (view.field) view.field.value = value;
        };
        const swatch = make('input', 'style-swatch');
        swatch.type = 'color';
        swatch.setAttribute('aria-label', `${row.name}: pick a color`);
        swatch.addEventListener('input', () =>
          write(colorWithAlpha(swatch.value, colorAlpha(effective(), parse) ?? 1), 'drag')
        );
        swatch.addEventListener('change', () => options.flush());
        const alpha = make('input', 'style-alpha');
        alpha.type = 'number';
        alpha.min = '0';
        alpha.max = '100';
        alpha.step = '1';
        alpha.setAttribute('aria-label', `${row.name}: opacity in percent`);
        alpha.title = 'Opacity, %';
        alpha.addEventListener('input', () => {
          const percent = Number(alpha.value);
          if (alpha.value.trim() === '' || !Number.isFinite(percent)) return;
          const now = rowNamed(row.name);
          const hex =
            hexColor(effective(), parse) ??
            hexColor(formatStyleValue(now?.inherited), parse) ??
            swatch.value;
          write(colorWithAlpha(hex, percent / 100));
        });
        alpha.addEventListener('change', () => options.flush());
        const percent = make('span', 'style-alpha-unit', '%');
        percent.setAttribute('aria-hidden', 'true');
        control.append(swatch);
        opacity = [alpha, percent];
        view.swatch = swatch;
        view.alpha = alpha;
      }
      const field = make('input', 'style-input');
      field.type = 'text';
      field.id = id;
      field.spellcheck = false;
      field.setAttribute('autocomplete', 'off');
      field.setAttribute('autocapitalize', 'off');
      field.setAttribute('aria-describedby', describedBy);
      field.addEventListener('input', () =>
        set(parseStyleInput(row.control, field.value, row.prop), true)
      );
      field.addEventListener('change', () => options.flush());
      field.addEventListener('keydown', e => {
        if ((e as KeyboardEvent).key !== 'Enter') return;
        e.preventDefault();
        options.flush();
      });
      control.append(field, ...opacity);
      view.field = field;
      const range = row.control === 'number' ? sliderOf(row.prop) : undefined;
      if (range) {
        // One-line rows: the number's slider, which writes as it is
        // dragged and keeps the field's text in step.
        const slider = make('input', 'style-slider');
        slider.type = 'range';
        slider.min = String(range.min);
        slider.max = String(range.max);
        slider.step = String(range.step);
        slider.tabIndex = -1;
        slider.setAttribute('aria-hidden', 'true');
        slider.addEventListener('input', () => {
          const value = Number(slider.value);
          field.value = String(value);
          set(value, 'drag');
        });
        slider.addEventListener('change', () => options.flush());
        field.addEventListener('input', () => {
          const typed = parseStyleInput('number', field.value, row.prop);
          if (typeof typed === 'number') slider.value = String(typed);
        });
        control.append(slider);
        view.slider = slider;
      }
      const names = takesExpression(row.prop) ? options.names?.(row.name) : undefined;
      if (names) {
        const parse = options.support.parseColor;
        // `red` is a color, written whole: Enter keeps it.
        const isColor = (text: string) => row.control === 'color' && !!parse?.(text.trim());
        attachCompletion(fieldTarget(field), (query, text) =>
          isColor(text) ? [] : names(query, text)
        );
      }
      if (row.keyword) {
        const word = row.keyword;
        const writes = row.keywordValue ?? word;
        const keyword = make('button', 'style-keyword', word);
        keyword.type = 'button';
        keyword.addEventListener('click', () => {
          const pressed = rowNamed(row.name)?.value === writes;
          set(pressed ? undefined : writes);
        });
        control.append(keyword);
        view.keyword = keyword;
      }
      if (
        row.control === 'color' ||
        row.prop?.type === 'condition' ||
        (row.control === 'number' && (row.perSample !== 'no' || row.expression === true))
      )
        view.expr = buildExpr(row, view, describedBy);
    }
    if (row.reset || row.parts) {
      // Over several cells an empty field may say "mixed", so clearing is a button (D61 F6).
      const what = row.parts ? 'Remove it from each cell that sets it' : 'Reset to the default';
      const reset = make('button', 'style-reset', '×');
      reset.type = 'button';
      reset.title = what;
      reset.setAttribute(
        'aria-label',
        row.parts ? `Remove ${row.name} from each cell` : `Reset ${row.name} to the default`
      );
      reset.addEventListener('click', () => set(undefined));
      control.append(reset);
      view.reset = reset;
    }
    el.append(name, desc, control, source);
    if (view.fx) el.append(view.fx);
    el.append(note);
    if (view.expr) el.append(view.expr.box);
    return view;
  };

  /**
   * The text under `node`, as the source field holds it: a line break is a
   * newline, and a chip nothing, or with `marks` what `chipped` has for it.
   */
  const textUnder = (node: Node, marks = false): string => {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out += (child as Text).data;
      else if (child.nodeName === 'BR') out += '\n';
      else if ((child as HTMLElement).classList?.contains('style-chip')) {
        const color = (child as HTMLElement).classList.contains('style-color-chip');
        if (marks) out += color ? COLOR_MARK : CHIP_MARK;
      } else out += textUnder(child, marks);
    }
    return out;
  };

  /** The caret's offset in the source's text, or null when it is elsewhere. */
  const caretIn = (source: HTMLElement): number | null => {
    const selection = doc.getSelection();
    if (!selection || selection.rangeCount === 0 || !source.contains(selection.focusNode))
      return null;
    const before = doc.createRange();
    before.selectNodeContents(source);
    before.setEnd(selection.focusNode as Node, selection.focusOffset);
    return textUnder(before.cloneContents()).length;
  };

  /** Put the caret `offset` characters into the source's text. */
  const setCaret = (source: HTMLElement, offset: number) => {
    const selection = doc.getSelection();
    if (!selection) return;
    let left = offset;
    let last: Text | null = null;
    const walker = doc.createTreeWalker(source, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      last = node as Text;
      if (left <= last.data.length) {
        selection.collapse(last, left);
        return;
      }
      left -= last.data.length;
    }
    if (last) selection.collapse(last, last.data.length);
    else selection.collapse(source, 0);
  };

  /** A chip of the source field. Without text, so the field's text is the expression. */
  const sourceChip = (cls: string, label: string, title: string, open: () => void) => {
    const chip = make('button', `style-chip ${cls}`);
    chip.type = 'button';
    chip.contentEditable = 'false';
    chip.setAttribute('aria-label', label);
    chip.title = title;
    // Keep the caret where it is: opening a menu does not end the edit.
    chip.addEventListener('mousedown', ev => ev.preventDefault());
    chip.addEventListener('click', ev => {
      ev.stopPropagation();
      open();
    });
    return chip;
  };

  /** A map's chip: its ramp, and a mark that it opens a menu. */
  const mapChip = (row: StyleRow, view: RowView, call: MapCall, index: number) => {
    const chip = sourceChip(
      'style-map-chip',
      `${row.name}: color map ${call.role ? `@${call.role}, now ` : ''}${call.name}, pick another`,
      `${call.role ? `@${call.role}: ` : ''}${call.name}: pick another map`,
      () => {
        if (view.expr?.open === index) closeMenu(view.expr);
        else openMenu(row, view, index);
      }
    );
    chip.setAttribute('aria-haspopup', 'listbox');
    chip.setAttribute('aria-expanded', String(view.expr?.open === index));
    chip.style.background = colormapGradient(call.name, options.support.colormap) ?? '';
    return chip;
  };

  /** A constant color's chip (ticket 2520): the color, over a checkerboard where it is see-through. */
  const colorChip = (row: StyleRow, view: RowView, call: ColorCall, index: number) => {
    const chip = sourceChip(
      'style-color-chip',
      `${row.name}: color ${index + 1}, pick another`,
      'Pick a color',
      () => openPicker(view, index, chip)
    );
    chip.style.setProperty('--chip', call.css);
    return chip;
  };

  /** The colors in `text` that have a chip: those the page can read. */
  const colorsIn = (text: string) =>
    colorCalls(text).filter(c => options.support.parseColor?.(c.css));

  /** Every call in `text` that has a chip, in order. */
  const chipCalls = (text: string): (MapCall | ColorCall)[] =>
    [
      ...(options.support.maps
        ? mapCalls(text, options.support.maps, options.support.themeMaps?.())
        : []),
      ...colorsIn(text),
    ].sort((a, b) => a.start - b.start);

  /** The source field's content for `text`: the text, with its chips. */
  const renderSource = (row: StyleRow, view: RowView, text: string) => {
    const e = view.expr;
    if (!e) return;
    const children: Node[] = [];
    let at = 0;
    let maps = 0;
    let colors = 0;
    for (const call of chipCalls(text)) {
      if (call.start > at) children.push(doc.createTextNode(text.slice(at, call.start)));
      children.push(
        'css' in call ? colorChip(row, view, call, colors++) : mapChip(row, view, call, maps++)
      );
      at = call.start;
    }
    if (at < text.length) children.push(doc.createTextNode(text.slice(at)));
    e.source.replaceChildren(...children);
    schedule(row, view);
  };

  /** The width of a chip with its margins, in columns: a map's, and a color's (`style.css`). */
  const chipColumns = (call: MapCall | ColorCall, column: number) =>
    ('css' in call ? 18 : 32) / column;

  /** `text`, one line, broken over the lines of the field; as it is before the field has a width. */
  const laidOut = (view: RowView, text: string): string => {
    const e = view.expr;
    if (!e) return text;
    const flat = oneLine(text);
    const column = columnWidth(e.source);
    return layOut(
      flat,
      e.columns,
      chipCalls(flat).map(c => ({ at: c.start, columns: chipColumns(c, column) }))
    );
  };

  /**
   * On the next frame: lay the text out again if the field's width has
   * changed and it is not being edited, and paint it. On a frame, as the
   * field is often filled before it is in the page.
   */
  const schedule = (row: StyleRow, view: RowView) => {
    const e = view.expr;
    const win = doc.defaultView;
    if (!e || !win || e.frame !== 0) return;
    e.frame = win.requestAnimationFrame(() => {
      e.frame = 0;
      if (!e.source.isConnected || e.source.clientWidth === 0) return;
      const style = win.getComputedStyle(e.source);
      const room =
        e.source.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const columns = Math.max(20, room / columnWidth(e.source) - 0.05);
      if (columns !== e.columns) {
        e.columns = lastColumns = columns;
        const text = textUnder(e.source);
        const next = laidOut(view, text);
        if (!e.editing && next !== text) renderSource(row, view, next);
      }
      const nodes: Text[] = [];
      const walker = doc.createTreeWalker(e.source, 4 /* NodeFilter.SHOW_TEXT */);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
      e.painter?.paint(nodes);
    });
  };

  /**
   * After a keystroke: the chips are rebuilt only when they no longer
   * sit before the calls that have one (a name typed, deleted or
   * renamed), so plain typing keeps the browser's own undo. A color
   * changed by typing recolors its chip.
   */
  const syncSource = (row: StyleRow, view: RowView) => {
    const e = view.expr;
    if (!e) return;
    const text = textUnder(e.source);
    schedule(row, view);
    if (textUnder(e.source, true) === chipped(text, chipCalls(text))) {
      const chips = e.source.querySelectorAll<HTMLElement>('.style-color-chip');
      colorsIn(text).forEach((c, i) => chips[i].style.setProperty('--chip', c.css));
      return;
    }
    const caret = caretIn(e.source);
    closeMenu(e);
    renderSource(row, view, text);
    if (caret !== null) setCaret(e.source, caret);
  };

  /** Show a row's source and put the caret in it. */
  const editExpr = (view: RowView, force = false) => {
    const e = view.expr;
    if (!e) return;
    if (force) e.forced = true;
    e.editing = true;
    const row = rowNamed(view.el.dataset.name ?? '');
    if (row) fillExpr(row, view);
    e.source.focus();
    setCaret(e.source, textUnder(e.source).length);
  };

  /**
   * The expression field (tickets 1319, 2520): under the row at the
   * panel's full width, the source as code, laid out when it is not being
   * edited, with a chip per color map it calls and per constant color.
   */
  const buildExpr = (row: StyleRow, view: RowView, describedBy: string): ExprView => {
    const box = make('div', 'style-expr');
    box.hidden = true;
    const source = make('div', 'style-expr-source');
    // Text only, where the browser has it; either way only the text is read.
    source.contentEditable = 'plaintext-only';
    if (source.contentEditable !== 'plaintext-only') source.contentEditable = 'true';
    source.spellcheck = false;
    source.setAttribute('role', 'textbox');
    source.setAttribute('aria-multiline', 'true');
    source.setAttribute('autocapitalize', 'off');
    source.setAttribute('aria-label', row.name);
    source.setAttribute('aria-describedby', describedBy);
    const names = options.names?.(row.name);
    if (names) attachCompletion(editableTarget(source), names);
    const measured = options.measured;
    if (measured) {
      source.addEventListener('pointerenter', () => {
        const said = (ranges: readonly MeasuredRangeLike[]) => {
          source.title = measuredText(textUnder(source), ranges);
        };
        measured().then(said, () => said([]));
      });
    }
    const menu = make('div', 'style-expr-menu');
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    const picker = make('input', 'style-expr-picker');
    picker.type = 'color';
    picker.tabIndex = -1;
    picker.setAttribute('aria-hidden', 'true');
    box.append(source, menu, picker);
    const e: ExprView = {
      box,
      source,
      menu,
      picker,
      picking: -1,
      editing: false,
      forced: false,
      painter: options.support.highlight ? createPainter(source, options.support.highlight) : null,
      columns: lastColumns,
      frame: 0,
      open: -1,
      name: row.name,
    };
    // The field's width follows the panel, the window and the reader's text size.
    if (typeof ResizeObserver !== 'undefined')
      new ResizeObserver(() => schedule(row, view)).observe(source);
    picker.addEventListener('input', () => pickColor(row, view));
    picker.addEventListener('change', () => options.flush());
    source.addEventListener('focus', () => {
      e.editing = true;
    });
    source.addEventListener('input', ev => {
      // A composition (an input method) is left alone until it ends.
      if ((ev as InputEvent).isComposing) return;
      syncSource(row, view);
      options.set(
        row.name,
        parseStyleInput(row.control, oneLine(textUnder(source)), row.prop),
        true
      );
    });
    source.addEventListener('change', () => options.flush());
    source.addEventListener('keydown', ev => {
      const k = ev as KeyboardEvent;
      // Shift+Enter sends it, as it sends a cell, and the box stays open;
      // Enter starts a new line, as in a note.
      if (k.key === 'Enter' && k.shiftKey && !k.altKey && !k.isComposing) {
        ev.preventDefault();
        options.flush();
        return;
      }
      // Escape goes on to the row the panel is in, which it selects.
      if (k.key === 'Escape') source.blur();
    });
    source.addEventListener('blur', () => {
      e.editing = false;
      options.flush();
      const now = rowNamed(row.name);
      // A field emptied, or left holding a plain number, goes back to its row.
      if (now) fillExpr(now, view);
    });
    return e;
  };

  /** The text a row's expression field holds: its own value, else the one it inherits. */
  const exprText = (row: StyleRow) => formatStyleValue(row.value ?? row.inherited);

  const closeMenu = (e: ExprView) => {
    e.unlisten?.();
    e.unlisten = undefined;
    // A map was only previewed: the plot gets its own back.
    if (e.previewFrom) {
      const back = e.previewFrom.value;
      e.previewFrom = undefined;
      options.set(e.name, back, false);
    }
    e.open = -1;
    e.menu.hidden = true;
    e.menu.replaceChildren();
    for (const chip of e.box.querySelectorAll('.style-map-chip'))
      chip.setAttribute('aria-expanded', 'false');
  };

  /**
   * Put `next` in the field after a chip changed the call at `start`, and
   * send it. The caret stays in the same place in the text, past a call
   * that grew or shrank.
   */
  const rewrite = (row: StyleRow, view: RowView, next: string, start: number, typing: Typing) => {
    const e = view.expr;
    if (!e) return;
    const was = textUnder(e.source).length;
    const caret = e.editing ? caretIn(e.source) : null;
    renderSource(row, view, e.editing ? next : laidOut(view, next));
    if (caret !== null)
      setCaret(e.source, caret <= start ? caret : Math.max(start, caret + next.length - was));
    options.set(row.name, oneLine(next), typing);
  };

  /** Open the color picker for the color at `index`, under its chip. */
  const openPicker = (view: RowView, index: number, chip: HTMLElement) => {
    const e = view.expr;
    const call = e && colorsIn(textUnder(e.source))[index];
    if (!e || !call) return;
    closeMenu(e);
    e.picking = index;
    e.picker.value = hexColor(call.css, options.support.parseColor) ?? '#000000';
    // The browser places its picker by the input, which is not seen.
    const [at, box] = [chip.getBoundingClientRect(), e.box.getBoundingClientRect()];
    e.picker.style.left = `${at.left - box.left}px`;
    e.picker.style.top = `${at.top - box.top}px`;
    e.picker.click();
  };

  /** The picker moved: rewrite the color it was opened for, keeping its opacity. */
  const pickColor = (row: StyleRow, view: RowView) => {
    const e = view.expr;
    if (!e) return;
    const text = textUnder(e.source);
    const call = colorsIn(text)[e.picking];
    if (!call) return;
    const alpha = colorAlpha(call.css, options.support.parseColor) ?? 1;
    const next = withColor(text, call, colorWithAlpha(e.picker.value, alpha));
    rewrite(row, view, next, call.start, 'drag');
  };

  const openMenu = (row: StyleRow, view: RowView, index: number) => {
    const e = view.expr;
    const maps = options.support.maps;
    if (!e || !maps) return;
    closeMenu(e);
    e.open = index;
    e.source.querySelectorAll('.style-map-chip')[index]?.setAttribute('aria-expanded', 'true');
    const text = () => textUnder(e.source);
    const themeMaps = options.support.themeMaps?.() ?? DEFAULT_THEME_MAPS;
    const current = mapCalls(text(), maps, themeMaps)[index];
    const children: HTMLElement[] = [];
    const option = (label: string, map: string, selected: boolean, choice: MapChoice) => {
      const button = make('button', 'style-map-option');
      button.type = 'button';
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(selected));
      const ramp = make('span', 'style-map-ramp');
      ramp.style.background = colormapGradient(map, options.support.colormap) ?? '';
      button.append(ramp, make('span', 'style-map-name', label));
      button.addEventListener('mousedown', ev => ev.preventDefault());
      // Hovered or focused, the map is drawn on the plot at once; it is
      // kept only when chosen, and closing the menu puts the old one back.
      const preview = () => {
        const now = text();
        const call = mapCalls(now, maps, themeMaps)[index];
        if (!call) return;
        e.previewFrom ??= { value: rowNamed(row.name)?.value };
        options.set(row.name, oneLine(withMap(now, call, choice)), true);
      };
      button.addEventListener('pointerenter', preview);
      button.addEventListener('focus', preview);
      button.addEventListener('click', () => {
        // The text is read again: it may have been typed in since the menu opened.
        const now = text();
        const call = mapCalls(now, maps, themeMaps)[index];
        e.previewFrom = undefined;
        closeMenu(e);
        if (!call) return;
        rewrite(row, view, withMap(now, call, choice), call.start, false);
      });
      return button;
    };
    // D64 M6: the theme's three first, each drawn as the style's map.
    children.push(make('div', 'style-map-kind', 'the theme'));
    for (const role of MAP_ROLES) {
      const selected = current?.role === role;
      children.push(option(`@${role} · ${themeMaps[role]}`, themeMaps[role], selected, { role }));
    }
    let kind: string | undefined;
    for (const map of maps) {
      if (map.kind !== undefined && map.kind !== kind) {
        kind = map.kind;
        children.push(make('div', 'style-map-kind', kind));
      }
      const selected = current?.role === undefined && current?.name === map.name;
      children.push(option(map.name, map.name, selected, { name: map.name }));
    }
    e.menu.replaceChildren(...children);
    e.menu.hidden = false;
    // A press anywhere but the menu and its chip closes it, putting a
    // previewed map back.
    const outside = (ev: Event) => {
      const at = ev.target as Element | null;
      if (e.open === index && (e.menu.contains(at) || at?.closest?.('.style-map-chip'))) return;
      closeMenu(e);
    };
    // Escape closes it wherever the focus is (the pointer opens it without
    // moving the focus), before the row or the page hears the key (ticket
    // 2662). A menu whose panel has gone takes nothing.
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      const within = e.menu.contains(doc.activeElement);
      if (e.menu.isConnected) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      closeMenu(e);
      if (within) e.source.focus();
    };
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('keydown', escape, true);
    e.unlisten = () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('keydown', escape, true);
    };
  };

  /**
   * A row's expression field for `row`: shown while its text is an
   * expression (or the mark opened it, or it is being edited), in place
   * of the row's swatch and one-line field.
   */
  const fillExpr = (row: StyleRow, view: RowView) => {
    const e = view.expr;
    if (!e) return;
    const text = exprText(row);
    const expression = isExpressionText(row, text, options.support.parseColor);
    // Typing in the one-line field does not move the caret to another field.
    const typing = view.field !== undefined && doc.activeElement === view.field;
    const on = (expression && !typing) || e.editing || e.forced;
    view.el.classList.toggle('expr-mode', on);
    e.box.hidden = !on;
    if (view.fx) {
      view.fx.setAttribute('aria-pressed', String(on));
      // An expression has no number or color to go back to.
      const locked = on && expression;
      view.fx.classList.toggle('locked', locked);
      view.fx.setAttribute('aria-disabled', String(locked));
      const base = view.fx.dataset.title ?? view.fx.title;
      view.fx.title = locked
        ? `${base}. Clear it to go back to a ${view.check ? 'checkbox' : view.select ? 'menu' : row.control === 'color' ? 'color' : 'number'}`
        : base;
    }
    if (!on) return;
    e.box.classList.toggle('inherited', row.value === undefined);
    // A map only previewed from the open menu is drawn, not written: the
    // text keeps its height, so the menu under it never moves under the
    // pointer (a longer name wrapped, moved the menu, hovered another).
    if (e.previewFrom) return;
    if (!e.editing || doc.activeElement !== e.source) {
      // Forced open on a plain value: the source starts from what is written.
      const shown = laidOut(view, expression || row.value !== undefined ? text : '');
      if (textUnder(e.source) !== shown) renderSource(row, view, shown);
      e.source.dataset.placeholder = row.inheritedText;
    }
    schedule(row, view);
  };

  /**
   * A row's note: why it is not applied or not valid. Nothing moves while
   * the row has focus: a note that appears floats over the rows below
   * (`.floating`), and one already in place keeps its space when it
   * clears (`.held`). Once focus leaves the row, the note takes its place.
   */
  const showNote = (view: RowView, row: StyleRow) => {
    const why = row.notApplying?.message ?? row.invalid ?? row.remark;
    const note = view.note;
    if (!view.el.contains(doc.activeElement)) {
      note.classList.remove('floating', 'held');
      if (why !== undefined) setCodeSpans(note, why);
      note.hidden = why === undefined;
      return;
    }
    const placed = !note.hidden && !note.classList.contains('floating');
    if (why !== undefined) {
      setCodeSpans(note, why);
      note.classList.remove('held');
      if (!placed) note.classList.add('floating');
      note.hidden = false;
    } else if (placed) {
      note.classList.add('held');
    } else {
      note.classList.remove('floating');
      note.hidden = true;
    }
  };

  const fill = (row: StyleRow, view: RowView) => {
    const focused = (node: Element | undefined) => node !== undefined && doc.activeElement === node;
    view.el.classList.toggle('not-applying', row.notApplying !== undefined);
    view.el.classList.toggle('invalid', (row.invalid ?? row.reported) !== undefined);
    view.el.classList.toggle('mixed', row.source === 'mixed');
    view.el.title = row.reported ?? '';
    view.source.textContent = row.source;
    view.source.dataset.source = row.source;
    view.source.title =
      row.source === 'cell'
        ? row.parts
          ? 'Set the same on every cell'
          : 'Set on this cell; clear it to inherit'
        : row.source === 'plot'
          ? 'From the plot-level display'
          : row.source === 'set'
            ? 'Set in the definition; reset it for the default'
            : row.source === 'mixed'
              ? 'The cells differ; a change is written to each'
              : 'The default';
    showNote(view, row);
    if (view.fx) {
      const over = row.varies && `${row.varies.where}, in ${row.varies.names.join(' and ')}`;
      // The mark is one letter; its title says what an expression may read.
      view.fx.textContent = 'ƒ';
      view.fx.classList.toggle('active', row.perSample === 'varies');
      view.fx.title =
        row.perSample === 'no' || !over
          ? 'An expression'
          : row.perSample === 'varies'
            ? `Varies ${over}`
            : `An expression; it may vary ${over}`;
      view.fx.dataset.title = view.fx.title;
    }
    if (view.slider && !focused(view.slider)) {
      const v = row.value ?? row.inherited;
      const n = typeof v === 'number' ? v : Number(formatStyleValue(v));
      view.slider.value = Number.isFinite(n) ? String(n) : view.slider.min;
    }
    if (row.control === 'dash') fillDash(row, view, focused);
    else if (row.control === 'anchor') fillAnchor(row, view);
    else if (view.select && !focused(view.select)) {
      const choices = [...(row.choices ?? [])].map(String);
      const own = row.value === undefined ? '' : String(row.value);
      if (own !== '' && !choices.includes(own)) choices.push(own);
      // The empty choice says what clearing gives: the plot's value or the default.
      const options = [
        {
          value: '',
          text:
            row.source === 'mixed'
              ? 'mixed'
              : row.inherited === undefined
                ? row.reset
                  ? 'default'
                  : 'inherit'
                : row.reset
                  ? `default: ${row.inheritedText}`
                  : row.name === 'numbers'
                    ? `${row.inheritedText} (default)`
                    : `inherit: ${row.inheritedText}`,
        },
        ...choices.map(c => ({ value: c, text: c })),
      ];
      setOptions(view.select, options);
      view.select.value = own;
    }
    if (view.check) {
      const now = String(row.value ?? row.inherited);
      view.check.checked = now === 'true';
      // Cells that differ, or a formula: neither on nor off.
      view.check.indeterminate = now !== 'true' && now !== 'false';
    }
    if (view.ramp) {
      const map = formatStyleValue(row.value ?? row.inherited);
      view.ramp.style.background = colormapGradient(map, options.support.colormap) ?? '';
      view.ramp.title = map;
    }
    if (view.field && row.control !== 'dash' && !focused(view.field)) {
      // A number's list (ticket 2179) keeps its brackets, so `[0]` reads back as a list.
      view.field.value =
        row.control === 'number' && Array.isArray(row.value)
          ? `[${row.value.join(', ')}]`
          : formatStyleValue(row.value);
      view.field.placeholder = row.inheritedText;
    }
    if (view.swatch && !focused(view.swatch)) {
      const effective = formatStyleValue(row.value ?? row.inherited);
      const hex = hexColor(effective, options.support.parseColor);
      view.swatch.value = hex ?? '#000000';
      // A keyword (`auto`, `none`: a point's `point-color`, D58 P5) has no color to show.
      view.swatch.classList.toggle('no-color', hex === null && row.source !== 'mixed');
      // A color expression, written or the default (ticket 2062), is
      // edited as text: the swatch and the opacity do not rewrite it.
      const expression = isColorExpression(effective, options.support.parseColor);
      view.swatch.disabled = expression;
      // Cells of several colors have no one hue to keep.
      if (view.alpha) view.alpha.disabled = expression || row.source === 'mixed';
    }
    if (view.alpha && !focused(view.alpha)) {
      // As the text field: the value written, else the inherited one faint.
      const alphaOf = (v: DisplayValueLike | undefined) =>
        v === undefined ? null : colorAlpha(formatStyleValue(v), options.support.parseColor);
      const own = alphaOf(row.value);
      const inherited = alphaOf(row.inherited);
      view.alpha.value = own === null ? '' : String(alphaPercent(own));
      view.alpha.placeholder = inherited === null ? '' : String(alphaPercent(inherited));
    }
    if (view.ends) {
      for (const [i, field] of view.ends.entries()) {
        if (focused(field)) continue;
        field.value = formatStyleValue(row.ends?.[i]);
        field.placeholder = row.inheritedText;
      }
    }
    if (view.reset) view.reset.hidden = row.parts ? row.written === 0 : row.value === undefined;
    if (view.expr) fillExpr(row, view);
    if (view.keyword) {
      const pressed = row.value === (row.keywordValue ?? row.keyword);
      view.keyword.setAttribute('aria-pressed', String(pressed));
      view.keyword.title = pressed
        ? `Clear ${row.name}: inherit ${row.inheritedText || 'the default'}`
        : `Set ${row.name} to "${row.keyword}"`;
      view.keyword.setAttribute('aria-label', `${row.name} ${row.keyword}`);
    }
  };

  /** A select's options, rebuilt only when they change. */
  const setOptions = (
    select: HTMLSelectElement,
    list: readonly { value: string; text: string }[]
  ) => {
    const key = list.map(o => `${o.value}\u0000${o.text}`).join('\u0001');
    if (select.dataset.key === key) return;
    select.dataset.key = key;
    select.replaceChildren(
      ...list.map(o => {
        const opt = doc.createElement('option');
        opt.value = o.value;
        opt.textContent = o.text;
        return opt;
      })
    );
  };

  /**
   * The anchor picker (ticket 0470): the anchor set at this level is
   * checked; the inherited one, when nothing is set, is marked lightly.
   * One button takes Tab: the checked one, else the one in effect.
   */
  const fillAnchor = (row: StyleRow, view: RowView) => {
    const { anchors, anchorValue } = view;
    if (!anchors || !anchorValue) return;
    const own = typeof row.value === 'string' ? row.value : undefined;
    const effective = own ?? (typeof row.inherited === 'string' ? row.inherited : undefined);
    let tabbable = anchors.find(b => b.dataset.anchor === effective) ?? anchors[4];
    for (const b of anchors) {
      const anchor = b.dataset.anchor;
      b.setAttribute('aria-checked', String(anchor === own));
      b.classList.toggle('inherited', own === undefined && anchor === effective);
      b.title =
        anchor === own
          ? `${anchor}: click to clear (inherit ${row.inheritedText || 'the default'})`
          : (anchor ?? '');
    }
    if (own !== undefined && !anchors.some(b => b.dataset.anchor === own)) tabbable = anchors[4];
    for (const b of anchors) b.tabIndex = b === tabbable ? 0 : -1;
    // A value that is no anchor (a typo) is shown as written; the note says why.
    anchorValue.textContent = own ?? `inherit: ${row.inheritedText}`;
    // Ticket 2515: the picker says a known anchor; only a typo needs its word.
    anchorValue.hidden = own === undefined || anchors.some(b => b.dataset.anchor === own);
    anchorValue.classList.toggle('inherited', own === undefined);
  };

  /** The dash row (ticket 0711): its choice, its list field, its preview. */
  const fillDash = (
    row: StyleRow,
    view: RowView,
    focused: (node: Element | undefined) => boolean
  ) => {
    const { select, field, dashLine } = view;
    if (!select || !field || !dashLine) return;
    const keywords = [...(row.choices ?? [])];
    const value = row.value;
    const list = Array.isArray(value);
    // A string that is not a keyword (a typo) is shown as written, and the note says why.
    const other = typeof value === 'string' && !keywords.includes(value) ? value : undefined;
    // "custom…" stays open on solid until a list is typed; another keyword closes it.
    if (list || (value !== undefined && value !== 'solid')) view.custom = false;
    const custom = list || view.custom === true;
    if (!focused(select)) {
      setOptions(select, [
        {
          value: '',
          text: row.source === 'mixed' ? 'mixed' : `inherit: ${row.inheritedText}`,
        },
        ...keywords.map(k => ({ value: k, text: k })),
        ...(other !== undefined ? [{ value: other, text: other }] : []),
        { value: CUSTOM, text: 'custom…' },
      ]);
      select.value = custom ? CUSTOM : value === undefined ? '' : String(value);
    }
    field.hidden = !custom;
    select.parentElement?.classList.toggle('dash-custom', custom);
    if (!focused(field)) field.value = list ? formatStyleValue(value) : '';
    const lineWidth = dashWidth();
    const dasharray = dashPreview(value ?? row.inherited, lineWidth, options.support.dash);
    dashLine.setAttribute('stroke-width', String(lineWidth));
    dashLine.setAttribute('stroke-dasharray', dasharray || 'none');
    dashLine.parentElement?.classList.toggle('invalid', dasharray === null);
  };

  return {
    element,
    update(rows, label) {
      current = rows;
      if (label !== undefined) element.setAttribute('aria-label', label);
      const keys = rows.map(rowKey);
      const next = rows.map((r, i) => `${r.group ?? ''}>${keys[i]}`).join('|');
      if (next !== signature) {
        signature = next;
        // Rows that stay keep their elements, so focus survives a drawing change.
        const old = views;
        views = new Map(keys.map((key, i) => [key, old.get(key) ?? build(rows[i])]));
        // A card for each group (D47 N5, ticket 1095; ticket 2515), twins
        // in one, a column each; the rows with no group sit in their own.
        const children: HTMLElement[] = [];
        for (const plan of cardPlans(rows)) {
          const card = plan.groups.length > 0 ? cardFor(plan) : undefined;
          const body = card?.body ?? make('div', 'style-card-body');
          const inside: HTMLElement[] = [];
          const twins = plan.groups.length > 1;
          body.classList.toggle('style-twins', twins);
          body.style.setProperty('--twins', String(plan.groups.length));
          if (twins) {
            plan.heads.forEach((head, column) => {
              const el = make('div', 'style-twin-head');
              el.append(make('span', undefined, head));
              if (card) el.append(switchFor(card, plan.groups[column]));
              el.style.gridColumn = String(column + 1);
              inside.push(el);
            });
          }
          // Across, then down: a row of the card is one property of each twin.
          const depth = Math.max(...plan.rows.map(r => r.length));
          for (let at = 0; at < depth; at++) {
            plan.rows.forEach((indices, column) => {
              const view = indices[at] === undefined ? undefined : views.get(keys[indices[at]]);
              if (!view) return;
              view.el.style.gridColumn = twins ? String(column + 1) : '';
              inside.push(view.el);
            });
          }
          arrange(body, inside);
          children.push(card?.el ?? body);
        }
        arrange(element, children);
      }
      rows.forEach((r, i) => {
        const view = views.get(keys[i]);
        if (view) fill(r, view);
      });
      const first = rows.find(r => r.group !== undefined)?.group;
      for (const card of cards.values()) {
        // A card of an earlier set of rows is kept, off the panel.
        if (card.el.parentElement !== element) continue;
        const own = rows.filter(r => r.group !== undefined && card.groups.includes(r.group));
        if (own.length === 0) continue;
        const summary = cardSummary(own);
        card.summary.textContent = summary.text;
        card.el.classList.toggle('off', summary.off);
        for (const [group, button] of card.switches) {
          const now = switchState(rows.filter(r => r.group === group));
          const state = now?.state ?? 'off';
          button.hidden = now === undefined;
          button.setAttribute('aria-checked', state === 'mixed' ? state : String(state === 'on'));
          button.setAttribute('aria-label', `${group}: ${state}`);
          button.title = now
            ? `${state === 'off' ? 'Turn on' : 'Turn off'}: writes ${now.names.join(', ')}`
            : '';
        }
        // Open or closed is decided once, when the card is first shown: a
        // card does not close under a reader who clears its last value.
        card.open ??= summary.open || (first !== undefined && card.groups.includes(first));
        showCard(card);
      }
    },
  };
}

export interface SectionsPanelOptions {
  label: string;
  support: StyleSupport;
  /** Write each cell's property, as one edit; `typing` as in `StylePanelOptions.set`. */
  write(writes: readonly StyleWrite[], typing: Typing): void;
  flush(): void;
}

export interface SectionsPanel {
  readonly element: HTMLElement;
  update(sections: readonly StyleSection[], label: string): void;
}

/**
 * The style panel over several cells (D61 F6): a style panel for each
 * drawing type, under its heading when there are several.
 */
export function createSectionsPanel(doc: Document, options: SectionsPanelOptions): SectionsPanel {
  const element = doc.createElement('div');
  element.className = 'style-sections';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label);
  interface View {
    el: HTMLElement;
    heading: HTMLElement;
    panel: StylePanel;
    rows: readonly StyleRow[];
  }
  /** By type: a section keeps its panel, and its open cards, while this one lives. */
  const views = new Map<string, View>();
  const viewOf = (type: string): View => {
    const known = views.get(type);
    if (known) return known;
    const el = doc.createElement('section');
    el.className = 'style-section';
    const heading = doc.createElement('h4');
    heading.className = 'style-section-title';
    const view: View = {
      el,
      heading,
      rows: [],
      panel: createStylePanel(doc, {
        label: options.label,
        support: options.support,
        set: (name, value, typing) =>
          options.write(
            styleWrites(
              view.rows.find(r => r.name === name),
              value
            ),
            typing
          ),
        setEach: writes => options.write(writes, false),
        flush: options.flush,
      }),
    };
    el.append(heading, view.panel.element);
    views.set(type, view);
    return view;
  };
  return {
    element,
    update(sections, label) {
      element.setAttribute('aria-label', label);
      const shown = sections.map(s => {
        const view = viewOf(s.type);
        view.rows = s.rows;
        view.heading.textContent = s.title;
        view.heading.hidden = sections.length < 2;
        view.panel.update(s.rows, sections.length < 2 ? label : `${label}: ${s.title}`);
        return view.el;
      });
      // Only when the types change, so a field being typed in keeps its focus.
      if (
        shown.length !== element.children.length ||
        shown.some((el, i) => element.children[i] !== el)
      )
        element.replaceChildren(...shown);
    },
  };
}
