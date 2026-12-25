/**
 * Plot settings in the cell editor (tickets 1411, 2524): one panel, in
 * place of the cell list, for the definition's `view` (`aspect`,
 * `x-range`, `y-range`), its `style` (ticket 0312) and its plot-level
 * `display` by kind of drawing, in the part cards of a cell's style
 * (ticket 2515), so a reader can square the axes or turn the minor grid
 * on without the JSON tab.
 *
 * The style rows are generated from the plot's property specification
 * (`PROPERTY_SPEC`'s style entries, D47 N6), passed in by the page: this
 * module keeps no list of style properties, and, like the rest of the
 * editor, imports nothing from `@versiera/*`. Each row shows its entry's
 * label under its group (D47 N5, ticket 1095). A property of a type it
 * does not know is edited as text, so a property the plot adds appears
 * here unchanged.
 *
 * `viewRows`, `styleGroups` and the `with…` helpers are pure and tested
 * headless; `createPlotSettings` renders them with `createStylePanel`.
 */

import type { CompletionItems } from './complete.js';
import type { DescriptionLike, DiagnosticLike, Typing } from './cells/document.js';
import {
  cardSummary,
  colormapGradient,
  createStylePanel,
  drawingDefaults,
  formatStyleValue,
  type DrawingDefaults,
  type DisplayPropertyLike,
  type DisplayValueLike,
  type StylePanel,
  type StyleRow,
  type StyleSupport,
} from './style.js';

/** A style property's type and range; `type` is open, so a new type is text. */
export interface StyleLeafLike {
  type: string;
  min?: number;
  max?: number;
  integer?: boolean;
}

/** Structural mirror of a style entry of `@versiera/plot`'s `PROPERTY_SPEC`. */
export interface StylePropertyLike extends StyleLeafLike {
  name: string;
  /** D47 N5: the words a row shows (`Width`). */
  label: string;
  /** D47 N5: the group it is shown under (`Major grid`). */
  group: string;
  description: string;
  /** The one-line form, where `description` is longer than 120 characters: the row's tooltip. */
  summary?: string;
}

/** What the plot settings need from the plot package; the page passes it. */
export interface PlotStyleSupport {
  /** The specification's style entries, in its order. */
  properties: readonly StylePropertyLike[];
  /** The value of `name` in the default style drawn now, for a row's placeholder. */
  defaultValue?: (name: string) => unknown;
  /**
   * The built-in themes, `default` first, for the picker; each one's
   * swatch in the scheme drawn now. Without it there is no picker.
   */
  themes?: () => readonly ThemeChoice[];
  /** Every named map and its kind, for a map row's choices (`colormap-diverging` lists the diverging ones). */
  maps?: readonly { name: string; kind?: string }[];
}

/** One built-in theme, as the picker shows and writes it. */
export interface ThemeChoice {
  name: string;
  /** Its value of each key it sets, as written. */
  values: Readonly<Record<string, unknown>>;
  /** Its ground and its cycle, as drawn now: the swatch. */
  ground: string;
  cycle: readonly string[];
  /** Its sequential, diverging and cyclic maps, as drawn now: the ramps. */
  maps?: readonly string[];
}

/**
 * The theme whose values `style` writes, or undefined when its colors
 * are its own. A style that writes none of the keys a theme sets is
 * `default`'s, which is the plot's own default; one that writes every
 * key as a theme does is that theme's.
 */
export function chosenTheme(style: unknown, themes: readonly ThemeChoice[]): string | undefined {
  const keys = Object.keys(themes[0]?.values ?? {});
  const at = (k: string) => (isRecord(style) ? style[k] : undefined);
  if (keys.every(k => at(k) === undefined)) return themes[0]?.name;
  return themes.find(t =>
    keys.every(k => JSON.stringify(at(k) ?? themes[0].values[k]) === JSON.stringify(t.values[k]))
  )?.name;
}

/**
 * `style` with `theme`'s values written into it (the owner, 2026-12-19:
 * the definition carries the values, not a reference): every key a theme
 * sets, replaced; the first theme, `default`, removes them, so the plot
 * draws its own default. Every other key is kept. Null when nothing
 * changes.
 */
export function withTheme(
  style: unknown,
  theme: ThemeChoice,
  themes: readonly ThemeChoice[]
): Record<string, unknown> | null {
  const out: Record<string, unknown> = isRecord(style) ? { ...style } : {};
  const isDefault = theme.name === themes[0]?.name;
  for (const key of Object.keys(themes[0]?.values ?? theme.values)) {
    if (isDefault) delete out[key];
    else out[key] = structuredClone(theme.values[key]);
  }
  return JSON.stringify(out) === JSON.stringify(isRecord(style) ? style : {}) ? null : out;
}

/** The live view's ranges, for "Use current view". */
export interface LiveRanges {
  'x-range': readonly [number, number];
  'y-range': readonly [number, number];
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const VIEW_DESCRIPTIONS: Readonly<Record<string, string>> = {
  aspect:
    'Pixels per y unit over pixels per x unit: 1 makes a circle round. A number or an expression of constants (sqrt(3)/2); free when empty.',
  'x-range':
    'The horizontal range shown, [min, max]. Each end a number or an expression (-pi). Empty: it follows from the other range, or the data.',
  'y-range': 'The vertical range shown, [min, max], as x-range.',
};

/** Non-`info` diagnostics at `prefix` or below it, first first. */
function problemAt(
  diagnostics: readonly DiagnosticLike[],
  prefix: readonly (string | number)[]
): DiagnosticLike | undefined {
  return diagnostics.find(
    d =>
      d.severity !== 'info' &&
      d.path !== undefined &&
      d.path.length >= prefix.length &&
      prefix.every((p, i) => d.path?.[i] === p)
  );
}

/** A value from the definition as a row holds it: arrays and objects pass through. */
const asValue = (x: unknown): DisplayValueLike | undefined =>
  x === undefined || x === null ? undefined : (x as DisplayValueLike);

export interface ViewRowsInput {
  /** The definition's `view`, as written. */
  view: unknown;
  /** Every diagnostic, to find those at `['view', key, …]`. */
  diagnostics: readonly DiagnosticLike[];
}

/**
 * The view rows: `aspect` (a number or an expression, with a one-click
 * `1:1`), then `x-range` and `y-range`, two ends each. `view.axes` and
 * `view.complex` rename the free variables, so they are not here.
 */
export function viewRows(input: ViewRowsInput): StyleRow[] {
  const view = isRecord(input.view) ? input.view : {};
  const row = (name: string, label: string, control: 'number' | 'range'): StyleRow => {
    const value = asValue(view[name]);
    const problem = problemAt(input.diagnostics, ['view', name]);
    const range = Array.isArray(value) ? (value as unknown[]) : [];
    return {
      name,
      // Words, as the style's rows (ticket 1095); the key is the tooltip.
      label,
      control,
      ...(control === 'number' ? { keyword: '1:1', keywordValue: 1 } : {}),
      ...(control === 'range'
        ? { ends: [asValue(range[0]), asValue(range[1])] as [DisplayValueLike?, DisplayValueLike?] }
        : {}),
      value,
      source: value !== undefined ? 'set' : 'default',
      inherited: undefined,
      inheritedText: control === 'number' ? 'free' : 'auto',
      description: VIEW_DESCRIPTIONS[name] ?? '',
      perSample: 'no',
      reset: true,
      ...(problem ? { invalid: problem.message } : {}),
    } as StyleRow;
  };
  return [
    row('aspect', 'Aspect', 'number'),
    row('x-range', 'x range', 'range'),
    row('y-range', 'y range', 'range'),
  ];
}

/** One group of style rows: the entries of one group of the specification. */
export interface StyleGroup {
  /** The group's name, as the specification gives it (`Major grid`). */
  id: string;
  /** What its heading shows: the same words. */
  label: string;
  rows: StyleRow[];
}

export interface StyleGroupsInput {
  /** The definition's `style`, as written. */
  style: unknown;
  /** Every diagnostic, to find those at `['style', …path]`. */
  diagnostics: readonly DiagnosticLike[];
  support: PlotStyleSupport;
}

/** The value of one key of a written style, or undefined. */
export function styleValueAt(style: unknown, key: string): unknown {
  return isRecord(style) ? style[key] : undefined;
}

/** How a leaf's value is edited: its control and, for a number or color, a declaration. */
function controlOf(
  path: string,
  leaf: StyleLeafLike,
  fallback: unknown,
  description: string,
  maps: PlotStyleSupport['maps']
): Pick<StyleRow, 'control' | 'prop' | 'choices'> {
  if (leaf.type === 'boolean') return { control: 'boolean' };
  // A theme's map (`colormap-diverging`): the named maps of that kind.
  if (leaf.type === 'colormap') {
    const kind = path.replace(/^colormap-/, '');
    const choices = (maps ?? []).filter(m => m.kind === kind).map(m => m.name);
    return { control: 'enum', choices };
  }
  if (leaf.type === 'color' || leaf.type === 'number') {
    const prop: DisplayPropertyLike = {
      name: path,
      type: leaf.type,
      ...(leaf.min !== undefined ? { min: leaf.min } : {}),
      ...(leaf.max !== undefined ? { max: leaf.max } : {}),
      default: (asValue(fallback) ?? '') as DisplayValueLike,
      description,
    };
    return { control: leaf.type, prop };
  }
  // `colors` and any leaf type this module does not know: a text field.
  return { control: 'text' };
}

/** `number, 0 to 64` for a description's end, from the leaf. */
function leafType(leaf: StyleLeafLike): string {
  if (leaf.type !== 'number') return leaf.type;
  const range =
    leaf.min === undefined
      ? ''
      : leaf.max === undefined
        ? `, at least ${leaf.min}`
        : `, ${leaf.min} to ${leaf.max}`;
  return `${leaf.integer ? 'whole number' : 'number'}${range}`;
}

/** A written value as its text field shows it: a list of strings joined, anything else as JSON. */
export function styleText(value: unknown): DisplayValueLike | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.every(v => typeof v === 'string' || typeof v === 'number'))
    return value.join(', ');
  if (typeof value === 'object' || value === null) return JSON.stringify(value);
  return value as DisplayValueLike;
}

/**
 * The style rows, one per style entry of the specification, under the
 * entry's group (D47 N5, ticket 1095) in the order the groups first
 * appear, each labeled with the entry's words. The style is one flat
 * object (D47); the full name is what a row writes. Only the top-level
 * `style` is read: a per-theme `style.light`/`style.dark` is not edited
 * here.
 */
export function styleGroups(input: StyleGroupsInput): StyleGroup[] {
  const groups = new Map<string, StyleGroup>();
  for (const entry of input.support.properties) {
    const path = entry.name;
    let group = groups.get(entry.group);
    if (!group) {
      group = { id: entry.group, label: entry.group, rows: [] };
      groups.set(entry.group, group);
    }
    const written = styleValueAt(input.style, path);
    const fallback = input.support.defaultValue?.(path);
    const text = (v: unknown) =>
      entry.type === 'color' || entry.type === 'number' || entry.type === 'boolean'
        ? asValue(v)
        : styleText(v);
    const value = text(written);
    const inherited = text(fallback);
    const description = `${entry.summary ?? entry.description} (${leafType(entry)})`;
    const problem = problemAt(input.diagnostics, ['style', path]);
    group.rows.push({
      name: path,
      label: entry.label,
      group: entry.group,
      ...controlOf(path, entry, fallback, description, input.support.maps),
      value,
      source: value !== undefined ? 'set' : 'default',
      inherited,
      inheritedText: formatStyleValue(inherited),
      description,
      perSample: 'no',
      reset: true,
      ...(problem ? { invalid: problem.message } : {}),
    });
  }
  return [...groups.values()];
}

/**
 * What a style field's value writes for `leaf`: a list of colors from
 * `a, b`; for a leaf type this module does not know, JSON when the text
 * is a JSON list or object, else what `parseStyleInput` makes of text.
 */
export function styleInput(leaf: StyleLeafLike, value: DisplayValueLike | undefined): unknown {
  if (typeof value !== 'string') return value;
  if (leaf.type === 'colors') {
    const list = value
      .replace(/^\s*\[|\]\s*$/g, '')
      .split(',')
      .map(s => s.trim().replace(/^"(.*)"$/, '$1'))
      .filter(s => s !== '');
    return list.length > 0 ? list : undefined;
  }
  if (leaf.type === 'color' || leaf.type === 'number' || leaf.type === 'boolean') return value;
  const trimmed = value.trim();
  if (/^[[{"]/.test(trimmed)) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * `style` with `key` set to `value` (undefined removes it). Everything
 * else is kept. An emptied style is `{}`,
 * not removed: a definition without `style` keeps the plot's previous
 * one. Null when nothing changes.
 */
export function withStylePath(
  style: unknown,
  key: string,
  value: unknown
): Record<string, unknown> | null {
  if (JSON.stringify(styleValueAt(style, key)) === JSON.stringify(value)) return null;
  const out: Record<string, unknown> = isRecord(style) ? { ...style } : {};
  if (value === undefined) delete out[key];
  else out[key] = value;
  return out;
}

/**
 * `view` with each key of `patch` set (undefined removes it). An emptied
 * view is `{}`, not removed: a definition without `view` keeps the live
 * one. Null when nothing changes.
 */
export function withView(
  view: unknown,
  patch: Readonly<Record<string, unknown>>
): Record<string, unknown> | null {
  const out: Record<string, unknown> = isRecord(view) ? { ...view } : {};
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (JSON.stringify(out[key]) === JSON.stringify(value)) continue;
    changed = true;
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return changed ? out : null;
}

/**
 * A range with one end replaced. Both ends empty removes the range; one
 * empty end is written as `""`, which the schema reports on the row, so
 * the other end is kept while the first is retyped.
 */
export function withRangeEnd(
  range: unknown,
  end: 0 | 1,
  value: DisplayValueLike | undefined
): [number | string, number | string] | undefined {
  const ends: unknown[] = Array.isArray(range) ? [range[0], range[1]] : [undefined, undefined];
  ends[end] = value;
  const clean = ends.map(e =>
    typeof e === 'number' || (typeof e === 'string' && e.trim() !== '') ? e : undefined
  );
  if (clean.every(e => e === undefined)) return undefined;
  return [(clean[0] ?? '') as number | string, (clean[1] ?? '') as number | string];
}

/**
 * A live range rounded for the definition: about four significant
 * digits of its width, so a pan writes `[-3.142, 3.142]`, not 17 digits.
 */
export function roundRange(range: readonly [number, number]): [number, number] {
  const [lo, hi] = range;
  const width = Math.abs(hi - lo);
  const digits =
    width > 0 && Number.isFinite(width) ? Math.max(0, 3 - Math.floor(Math.log10(width))) : 3;
  const round = (v: number) => {
    const r = Number(v.toFixed(Math.min(digits, 15)));
    return Object.is(r, -0) ? 0 : r;
  };
  return [round(lo), round(hi)];
}

/**
 * What the View card's header says (ticket 2524): `square, ±1.6`,
 * `x 0 to 10 · y -1 to 1`, or `auto` when nothing is written.
 */
export function viewSummary(view: unknown): string {
  const v = isRecord(view) ? view : {};
  const parts: string[] = [];
  const aspect = v.aspect;
  if (aspect === 1) parts.push('square');
  else if (aspect !== undefined) parts.push(`aspect ${formatStyleValue(asValue(aspect))}`);
  // A live view written by "Use the current view" is rounded already; a typed one may not be.
  const end = (x: unknown) =>
    typeof x === 'number' ? String(Number(x.toPrecision(3))) : String(x ?? '');
  const range = (r: unknown) =>
    Array.isArray(r) && r.length === 2 ? [end(r[0]), end(r[1])] : null;
  const x = range(v['x-range']);
  const y = range(v['y-range']);
  const symmetric = (r: string[] | null) =>
    r !== null && r[0].startsWith('-') && r[0].slice(1) === r[1] ? `±${r[1]}` : null;
  if (x && y && x[0] === y[0] && x[1] === y[1] && symmetric(x)) parts.push(symmetric(x)!);
  else {
    const words = (axis: string, r: string[] | null) =>
      r ? `${axis} ${symmetric(r) ?? `${r[0]} to ${r[1]}`}` : null;
    const both = [words('x', x), words('y', y)].filter(w => w !== null);
    if (both.length > 0) parts.push(both.join(' · '));
  }
  return parts.length === 0 ? 'auto' : parts.join(', ');
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

export interface PlotSettingsOptions {
  /** The style support; `plotStyle` must be set. */
  support: StyleSupport & { plotStyle: PlotStyleSupport };
  /** Set view keys (undefined removes one); `typing` debounces as a statement does. */
  setView(patch: Record<string, unknown>, typing: Typing): void;
  /** Set a style key (undefined removes it). */
  setStyle(path: string, value: unknown, typing: Typing): void;
  /** Replace the whole `style`, as one edit: the theme picker writes several keys. */
  replaceStyle(style: Record<string, unknown>): void;
  /** Set a key of the plot-level `display` (undefined removes it). */
  setPlotDisplay(name: string, value: DisplayValueLike | undefined, typing: Typing): void;
  /** Send a debounced edit now. */
  flush(): void;
  /** The live view, for "Use the current view"; without it there is no such button. */
  currentView?: () => LiveRanges | undefined;
  /** The names a default's expression may read (ticket 2537). */
  names?: () => CompletionItems | undefined;
  /** The head's back button, "‹ Cells": close the panel. */
  close(): void;
  /**
   * The panel is a popover beside the cells, not in their place (the
   * editor page, ticket 2707): its head's button reads Close.
   */
  popover?: boolean;
}

export interface PlotSettingsInput {
  view: unknown;
  style: unknown;
  /** The definition's plot-level `display`. */
  plotDisplay?: unknown;
  /** Each cell's description, for the kinds of drawing the plot has. */
  descriptions?: readonly (DescriptionLike | undefined)[];
  diagnostics: readonly DiagnosticLike[];
}

export interface PlotSettings {
  readonly element: HTMLElement;
  /** What leads the first section, above the View card: the theme picker. */
  readonly lead: HTMLElement;
  /** The head's back button, which takes focus when the panel opens. */
  readonly back: HTMLButtonElement;
  /** Render the rows; returns them for a summary. */
  update(input: PlotSettingsInput): {
    view: StyleRow[];
    groups: StyleGroup[];
    drawings: DrawingDefaults[];
  };
}

/**
 * Plot settings (ticket 2524 §3): one panel, shown in place of the cell
 * list. Its head is "‹ Cells" and its title; then two sections of part
 * cards, the same cards a cell's style uses (ticket 2515). The plot's:
 * View (the ranges, the aspect, "Use the current view") and one card
 * per group of the specification's style entries. Defaults for drawings:
 * one card per kind of drawing the plot has, opening to the cards of
 * that kind's plot-level `display`. A closed card's header says what it
 * sets. Rows are kept while the plot answers, so a field keeps its focus.
 */
export function createPlotSettings(doc: Document, options: PlotSettingsOptions): PlotSettings {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const element = make('div', 'plot-settings');
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Plot settings');
  const leaves = new Map(options.support.plotStyle.properties.map(p => [p.name, p]));
  let current: unknown = undefined;

  const head = make('div', 'plot-settings-bar');
  const back = make(
    'button',
    options.popover ? 'plot-settings-back plot-settings-close' : 'plot-settings-back',
    options.popover ? 'Close' : 'Cells'
  );
  back.type = 'button';
  back.title = options.popover ? 'Close Plot settings' : 'Back to the cells';
  back.addEventListener('click', () => options.close());
  head.append(back, make('h3', 'plot-settings-title', 'Plot settings'));

  /** A section's heading: its name in small capitals and a line of what it holds. */
  const sectionHead = (title: string, sub: string) => {
    const h = make('h4', 'plot-settings-heading', title);
    h.append(make('span', 'plot-settings-sub', sub));
    return h;
  };
  /** A card as the style panel draws one (ticket 2515), for content of its own. */
  const card = (title: string, open: boolean) => {
    const el = make('section', 'style-card');
    const heading = make('div', 'style-card-heading');
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '5');
    const toggle = make('button', 'style-card-toggle');
    toggle.type = 'button';
    const titleEl = make('span', 'style-card-title', title);
    const summary = make('span', 'style-card-summary');
    toggle.append(titleEl, summary);
    heading.append(toggle);
    const body = make('div', 'plot-settings-card-body');
    body.id = `plot-settings-card-${++cardSerial}`;
    toggle.setAttribute('aria-controls', body.id);
    const show = (now: boolean) => {
      toggle.setAttribute('aria-expanded', String(now));
      body.hidden = !now;
    };
    show(open);
    toggle.addEventListener('click', () => show(body.hidden));
    el.append(heading, body);
    return { el, title: titleEl, summary, body };
  };

  // --- The plot ---------------------------------------------------------------
  const plotSection = make('section', 'plot-settings-section');
  const lead = make('div', 'plot-settings-lead');
  const viewCard = card('View', true);
  viewCard.el.classList.add('plot-settings-view');
  const viewPanel = createStylePanel(doc, {
    label: 'View',
    support: options.support,
    set: (name, value, typing, end) => {
      if (end === undefined) {
        options.setView({ [name]: value }, typing);
        return;
      }
      const range = isRecord(current) ? current[name] : undefined;
      options.setView({ [name]: withRangeEnd(range, end, value) }, typing);
    },
    flush: () => options.flush(),
  });
  viewCard.body.append(viewPanel.element);
  if (options.currentView) {
    const use = make('button', 'plot-settings-use', 'Use the current view');
    use.type = 'button';
    use.title = 'Write the view on screen (after a pan or zoom) into x-range and y-range';
    use.addEventListener('click', () => {
      const live = options.currentView?.();
      if (!live) return;
      options.setView(
        { 'x-range': roundRange(live['x-range']), 'y-range': roundRange(live['y-range']) },
        false
      );
    });
    viewCard.body.append(use);
  }
  const stylePanel = createStylePanel(doc, {
    label: 'Plot style',
    support: options.support,
    set: (name, value, typing) => {
      const leaf = leaves.get(name) ?? { type: 'text' };
      options.setStyle(name, styleInput(leaf, value), typing);
    },
    flush: () => options.flush(),
  });
  stylePanel.element.classList.add('plot-settings-cards');
  // The picker (D62 T6): one row per theme, its name beside a strip of
  // its ground and its cycle. Choosing one writes its values into the
  // style; `default` removes them.
  const themes = options.support.plotStyle.themes;
  const picker = make('div', 'theme-picker');
  picker.setAttribute('role', 'radiogroup');
  picker.setAttribute('aria-label', 'Theme');
  const own = make(
    'p',
    'style-hint theme-picker-note',
    'The colors are your own: choosing a theme writes over them.'
  );
  own.hidden = true;
  const themeRows = new Map<string, HTMLButtonElement>();
  let choices: readonly ThemeChoice[] = [];
  /** The definition's style, as the last update gave it. */
  let style: unknown = undefined;
  const choose = (choice: ThemeChoice) => {
    const next = withTheme(style, choice, choices);
    if (next) options.replaceStyle(next);
  };
  const renderPicker = () => {
    if (!themes) return;
    choices = themes();
    for (const choice of choices) {
      let row = themeRows.get(choice.name);
      if (!row) {
        row = make('button', 'theme-choice');
        row.type = 'button';
        row.setAttribute('role', 'radio');
        row.dataset.theme = choice.name;
        row.append(make('span', 'theme-choice-name', choice.name), make('span', 'theme-strip'));
        row.addEventListener('click', () => {
          const c = choices.find(t => t.name === row!.dataset.theme);
          if (c) choose(c);
        });
        row.addEventListener('keydown', e => {
          const rows = [...themeRows.values()];
          const k = rows.indexOf(row!);
          const to =
            e.key === 'ArrowDown' || e.key === 'ArrowRight'
              ? rows[(k + 1) % rows.length]
              : e.key === 'ArrowUp' || e.key === 'ArrowLeft'
                ? rows[(k - 1 + rows.length) % rows.length]
                : undefined;
          if (!to) return;
          e.preventDefault();
          to.focus();
          to.click();
        });
        themeRows.set(choice.name, row);
        picker.append(row);
      }
      const strip = row.querySelector('.theme-strip')!;
      const ground = make('span', 'theme-strip-ground');
      ground.style.background = choice.ground;
      const cycle = choice.cycle.map(c => {
        const sw = make('span', 'theme-strip-color');
        sw.style.background = c;
        return sw;
      });
      ground.append(...cycle);
      // D64 M6: the theme's three maps beside its colors.
      const ramps = (choice.maps ?? []).map(name => {
        const ramp = make('span', 'theme-strip-ramp');
        ramp.style.background = colormapGradient(name, options.support.colormap) ?? '';
        ramp.title = name;
        return ramp;
      });
      strip.replaceChildren(ground, ...ramps);
      const maps = choice.maps?.length ? `; ${choice.maps.join(', ')}` : '';
      row.title = `${choice.name}: ${choice.ground}; ${choice.cycle.join(', ')}${maps}`;
    }
    const chosen = chosenTheme(style, choices);
    for (const [name, row] of themeRows) {
      const on = name === chosen;
      row.setAttribute('aria-checked', String(on));
      // One stop in the tab order: the chosen row, or the first.
      row.tabIndex = on || (chosen === undefined && name === choices[0]?.name) ? 0 : -1;
    }
    own.hidden = chosen !== undefined;
  };
  if (themes) lead.append(picker, own);
  const plotHead = sectionHead('Theme', 'its colors, view, grid, axes and text');
  plotSection.append(plotHead, lead, viewCard.el, stylePanel.element);

  // --- Defaults for drawings --------------------------------------------------
  const drawingSection = make('section', 'plot-settings-section');
  const kinds = make('div', 'plot-settings-kinds');
  const nothing = make(
    'p',
    'style-hint',
    'Nothing draws yet. Once a cell draws, the defaults of its kind are set here.'
  );
  drawingSection.append(
    sectionHead('Defaults for drawings', 'for every cell that sets none'),
    nothing,
    kinds
  );
  /** By `display.type`: a kind keeps its card, and its open cards, while the panel lives. */
  const kindViews = new Map<string, { card: ReturnType<typeof card>; panel: StylePanel }>();
  const kindView = (kind: DrawingDefaults) => {
    const known = kindViews.get(kind.type);
    if (known) return known;
    const c = card(kind.title, false);
    c.el.classList.add('plot-settings-kind');
    const panel = createStylePanel(doc, {
      label: `Defaults: ${kind.title}`,
      support: options.support,
      set: (name, value, typing) => options.setPlotDisplay(name, value, typing),
      flush: () => options.flush(),
      names: options.names,
    });
    c.body.append(panel.element);
    const view = { card: c, panel };
    kindViews.set(kind.type, view);
    return view;
  };

  element.append(head, plotSection, drawingSection);

  return {
    element,
    lead,
    back,
    update(input) {
      current = input.view;
      style = input.style;
      renderPicker();
      const view = viewRows({ view: input.view, diagnostics: input.diagnostics });
      viewPanel.update(view);
      viewCard.summary.textContent = viewSummary(input.view);
      viewCard.el.classList.toggle(
        'has-notes',
        view.some(r => r.invalid)
      );
      const groups = styleGroups({
        style: input.style,
        diagnostics: input.diagnostics,
        support: options.support.plotStyle,
      });
      stylePanel.update(groups.flatMap(g => g.rows));
      const drawings = drawingDefaults({
        plotDisplay: input.plotDisplay,
        descriptions: input.descriptions ?? [],
        diagnostics: input.diagnostics,
        support: options.support,
      });
      nothing.hidden = drawings.length > 0;
      const shown = drawings.map(kind => {
        const v = kindView(kind);
        v.card.title.textContent = kind.title;
        v.card.summary.textContent = cardSummary(kind.rows).text;
        v.panel.update(kind.rows, `Defaults: ${kind.title}`);
        return v.card.el;
      });
      // Only when the kinds change, so a field being typed in keeps its focus.
      if (shown.length !== kinds.children.length || shown.some((el, i) => kinds.children[i] !== el))
        kinds.replaceChildren(...shown);
      return { view, groups, drawings };
    },
  };
}

/** Page-unique ids for the cards' `aria-controls`. */
let cardSerial = 0;
