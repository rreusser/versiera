/**
 * Plot spec schema — declarative input shape for `Plot.set(...)`.
 *
 * Two-tier types:
 *   - INPUT (what users write). Cells have no shorthand: each is
 *     `{ id?, value, ... }` (ADR D26; the id is optional since the
 *     ticket 0419 amendment, and the viewer assigns one).
 *   - NORMALIZED (what runtime sees, derived via Infer<typeof PlotSpec>):
 *     fully typed, fully expanded, no polymorphism. cells is always
 *     `SpecCell[]`: each is an expression `Cell` (`{ id?, value, ... }`)
 *     or a note `TextCell` (`{ id?, text }`, D27). A folder (D61) is
 *     replaced by the cells it holds.
 *
 * A cell has no `type` (ADR D22): what it draws is inferred by the
 * pipeline's drawable phase, and `display.type` corrects the drawing (D26, D27 §5). A
 * cell that still carries `type` is a schema error pointing there.
 *
 * The user-facing entry point is `parsePlotSpec(input: unknown): PlotSpec`,
 * which throws SchemaError with a path-aware message on invalid input.
 */

import type { LimitId } from '@versiera/core/analysis';
import { readDefinition } from '@versiera/core/analysis';
import * as v from './schema.js';
import { checkDisplay, displaySchema, type DisplayValue, type NameTest } from './display.js';
import { checkStyle, type StyleOverrides } from './theme.js';
import { FOLDER_KEYS, flattenEntries } from './folders.js';
import { DEFINITION_VERSION } from './version.js';

// ---- Defined names (ticket 2053) ----

/** How a definition is parsed. */
export interface ParseOptions {
  /**
   * Whether a name is a library's (a constant or a function), so that a
   * color property written as that name alone is an expression (ticket
   * 2053). `Plot.set` passes its registry's; without it only the
   * definition's own names count.
   */
  isLibraryName?: NameTest;
}

/**
 * The names the definition being parsed defines, with the libraries'
 * (ticket 2053): what the display check asks of a color property's
 * single word. Set for the length of one synchronous parse.
 */
let definedNames: NameTest | undefined;

/**
 * Run `parse` with `definedNames` set for `input`. The definition's own
 * names (`warm := …`, `f(t) := …`, read by math's `readDefinition`; a
 * set's `c in …`) are
 * read on the first question, which only a color property's word that
 * is not a CSS color asks.
 */
function withDefinedNames<T>(input: unknown, options: ParseOptions | undefined, parse: () => T): T {
  let own: Set<string> | undefined;
  const ownNames = (): Set<string> => {
    if (own !== undefined) return own;
    own = new Set();
    const cells = (input as { cells?: unknown } | null)?.cells;
    if (!Array.isArray(cells)) return own;
    for (const { cell } of flattenEntries(cells).entries) {
      const value = (cell as { value?: unknown } | null)?.value;
      if (typeof value !== 'string') continue;
      // A set's members, `c in ['tomato', 'teal']`, are names its style reads.
      for (const [, name] of value.matchAll(/([A-Za-z]\w*)\s+in\b/g)) own.add(name);
      const shape = readDefinition(value);
      if (shape.kind === 'value' || shape.kind === 'function') own.add(shape.name);
      else if (shape.kind === 'destructure') for (const n of shape.names) own.add(n);
    }
    return own;
  };
  const before = definedNames;
  definedNames = name => options?.isLibraryName?.(name) === true || ownNames().has(name);
  try {
    return parse();
  } finally {
    definedNames = before;
  }
}

// ---- Display ----

/**
 * Visual configuration: declared, typed properties (ADR D26, ticket
 * 0038). Each drawing declares the properties it reads
 * (`DISPLAY_PROPERTIES` in `display.ts`, from `PROPERTY_SPEC`); a property no drawing
 * declares, or a value of the wrong type, is a schema error that names
 * the property. `type` picks how the cell's inferred meaning is drawn
 * (D27 §5); the reconciler checks it against that meaning, and also
 * checks a cell's properties against the cell's own drawing.
 *
 * Display can appear in two places:
 *   - At the spec top level (`spec.display`): plot-level defaults that
 *     apply to every visual cell. Each must suit at least one drawing.
 *   - On a single cell (`cell.display`): overrides plot-level defaults
 *     for that cell only. Each must suit the cell's drawing.
 *
 * Cascade: cell.display ▷ spec.display ▷ the declared default.
 */
const PlotDisplay: v.Schema<Display> = displaySchema('plot', () => definedNames);
const CellDisplay: v.Schema<Display> = displaySchema('cell', () => definedNames);

export type Display = Record<string, DisplayValue>;

import { isLogTransform } from './slider-transform.js';

// ---- Slider ----

/**
 * A slider declaration (ADR D28 §2): `{ min?, max?, step?, transform? }` on a cell
 * that defines a name with a real literal (`k := 3`). The literal is
 * the default value; `min` and `max` default to `0` and twice the
 * default (`-1` and `1` for a zero default); with `transform: "log"`, to a
 * tenth and ten times the default. The range is numbers, not
 * expressions: it is editor configuration and joins no dependency graph.
 * `transform` (ticket 2857) is the function the slider's travel is even
 * in, a function's name or an expression in the slider's own name
 * (`slider-transform.ts`); it moves the thumb only.
 */
const SLIDER_SHAPE = {
  min: v.optional(v.number()),
  max: v.optional(v.number()),
  step: v.optional(v.number()),
  transform: v.optional(v.string()),
  /** Removed (ticket 2857): read only to say what replaced it. */
  scale: v.optional(v.unknown()),
};
/** Why a range has no logarithmic scale. */
export const LOG_RANGE =
  'a slider with `"transform": "log"` needs `min` and `max` both above zero, or both below';
const SLIDER_KEYS = Object.keys(SLIDER_SHAPE).filter(key => key !== 'scale');
const SliderFields = v.object(SLIDER_SHAPE, { strict: true });

const Slider = v.transform(SliderFields, (slider, path) => {
  if (slider.min !== undefined && slider.max !== undefined && !(slider.min < slider.max)) {
    throw new v.SchemaError([...path, 'max'], `max must be greater than min`);
  }
  if (slider.step !== undefined && !(slider.step > 0)) {
    throw new v.SchemaError([...path, 'step'], `step must be positive`);
  }
  if (slider.scale !== undefined) {
    throw new v.SchemaError(
      [...path, 'scale'],
      slider.scale === 'log'
        ? '`scale` is now `transform`: write `"transform": "log"`'
        : '`scale` is now `transform`, a function such as "log"; leave it out for a linear slider'
    );
  }
  if (slider.transform !== undefined && slider.transform.trim() === '') {
    throw new v.SchemaError(
      [...path, 'transform'],
      'transform is a function, such as "log" or "sqrt"; leave it out for a linear slider'
    );
  }
  if (isLogTransform(slider.transform)) {
    const { min, max } = slider;
    const bad = min === 0 ? 'min' : max === 0 || (min ?? 1) * (max ?? min ?? 1) < 0 ? 'max' : null;
    if (bad !== null) throw new v.SchemaError([...path, bad], LOG_RANGE);
  }
  const out: Slider = {};
  if (slider.min !== undefined) out.min = slider.min;
  if (slider.max !== undefined) out.max = slider.max;
  if (slider.step !== undefined) out.step = slider.step;
  if (slider.transform !== undefined) out.transform = slider.transform.trim();
  return out;
});

export interface Slider {
  min?: number;
  max?: number;
  step?: number;
  transform?: string;
}

// ---- Numbers ----

/** The number systems a cell computes in (ADR D30 §5, the D27 amendment). */
export const NUMBER_SYSTEMS = ['complex', 'real'] as const;
export type Numbers = (typeof NUMBER_SYSTEMS)[number];

/** Why a `numbers` value is not one of the two, or null when it is. */
function numbersProblem(value: unknown): string | null {
  if (value === 'real' || value === 'complex') return null;
  const shown = typeof value === 'string' ? JSON.stringify(value) : `a ${typeof value}`;
  return (
    `\`numbers\` is "real" or "complex", not ${shown}` +
    (typeof value === 'string' ? v.didYouMean(value, NUMBER_SYSTEMS) : '')
  );
}

/**
 * `numbers` (ADR D30 §5, ticket 0212): `"real"` computes the cell in ℝ,
 * so a value off a function's real domain is `NaN` and is not drawn;
 * `"complex"`, the default, is ℂ-correct.
 */
const NumbersSchema: v.Schema<Numbers> = {
  parse(input, path = []) {
    const problem = numbersProblem(input);
    if (problem !== null) throw new v.SchemaError(path, problem);
    return input as Numbers;
  },
};

// ---- Editable ----

/** Why an `editable` value is not one (D60 E2), or null when it is. */
function editableProblem(value: unknown): string | null {
  if (typeof value === 'boolean' || typeof value === 'string') return null;
  const shown = value === null ? 'null' : Array.isArray(value) ? 'a list' : `a ${typeof value}`;
  return `\`editable\` is true, false or a condition such as "mode == 1", not ${shown}`;
}

/**
 * `editable` (D60 E1, E2; ticket 2376): `true` lets the viewer rewrite
 * the literal the cell defines (`P := (1, 2)`), so it is live and
 * addressable by `plot.setValue`; `false` beside `slider` or `checkbox`
 * is a disabled control; a condition (`"mode == 1"`) switches the
 * controls off while it is false. The host's `setValue` sets a live
 * value either way.
 */
const EditableSchema: v.Schema<boolean | string> = {
  parse(input, path = []) {
    const problem = editableProblem(input);
    if (problem !== null) throw new v.SchemaError(path, problem);
    return input as boolean | string;
  },
};

// ---- Cell ----

/**
 * A cell is the user's unit of input — a single expression that the
 * pipeline classifies as a binding, function definition, range, or
 * visual output.
 *
 * Wire form: `{ value: 'y = sin(x)' }`, or `{ id: 'curve', value: … }`.
 * The `id` is optional (the D26 amendment, ticket 0419): a written id
 * is kept and must be unique; a cell without one is assigned one by the
 * viewer (`cell-N`). There is no bare-string shorthand.
 * Cells that produce a visual output may carry an optional `display`
 * config, silently ignored on non-visual cells. There is no `type`
 * field (ADR D22); `display.type` corrects the drawing.
 */
const CellInput = v.object({
  /**
   * Stable, unique identity, optional. Layer reuse, diagnostics and
   * anything else that refers to a cell uses the id, written or assigned
   * by the viewer, never the cell's position.
   */
  id: v.optional(v.string()),
  value: v.string(),
  /**
   * Per-cell visual config; overrides plot-level `display` for this
   * cell only. Has no effect on non-visual cells.
   */
  display: v.optional(CellDisplay),
  /**
   * Declares the name this cell defines a slider (ADR D25 amendment,
   * D28 §2): uniform-rate, never folded, and addressable by
   * `plot.setValue`. Without it, `k := 3` is a constant that folds.
   */
  slider: v.optional(Slider),
  /**
   * Ticket 2261: declares the name this cell defines a checkbox. Its
   * value, `true` or `false`, is live and addressable by `plot.setValue`.
   * Without it, `on := false` is a constant that folds.
   */
  checkbox: v.optional(v.boolean()),
  /**
   * D60 E1, E2 (ticket 2376): the viewer may rewrite the literal this
   * cell defines (`true`), its controls are off (`false`, beside
   * `slider` or `checkbox`), or a condition says which. Without it and
   * without `slider` or `checkbox`, `P := (1, 2)` is a constant.
   */
  editable: v.optional(EditableSchema),
  /**
   * The number system the cell computes in (ADR D30 §5, ticket 0212):
   * `"complex"` (the default) or `"real"`. A toggle adds or removes the
   * key; the text is untouched.
   */
  numbers: v.optional(NumbersSchema),
});

/**
 * The normalized Cell shape every consumer sees. `display` and `slider`
 * are omitted (not `undefined`-valued) when the user didn't provide
 * them, so the runtime can distinguish "user said nothing" from "user
 * explicitly cleared it" if that ever matters.
 */
export interface Cell {
  /** Absent when the author wrote none; the viewer assigns one (ticket 0419). */
  id?: string;
  value: string;
  display?: Display;
  slider?: Slider;
  /** Ticket 2261: the cell defines a checkbox. Absent when not `true`. */
  checkbox?: true;
  /**
   * D60 E1, E2 (ticket 2376): `true`, `false` or a condition, as written.
   * Absent when not written: a cell with `slider` or `checkbox` is then
   * editable, any other is a constant.
   */
  editable?: boolean | string;
  /** ADR D30 §5: `"real"` computes the cell in ℝ. Absent is `"complex"`. */
  numbers?: Numbers;
}

const ExpressionCell: v.Schema<Cell> = v.transform(CellInput, (input, path): Cell => {
  const cell: Cell = withId(input.id, { value: input.value });
  if (input.display !== undefined) cell.display = input.display;
  if (input.slider !== undefined) cell.slider = input.slider;
  if (input.checkbox === true) {
    if (input.slider !== undefined) {
      throw new v.SchemaError(
        [...path, 'checkbox'],
        'a cell is a slider or a checkbox, not both: remove `slider` or `checkbox`'
      );
    }
    cell.checkbox = true;
  }
  if (input.editable !== undefined) cell.editable = input.editable;
  if (input.numbers !== undefined) cell.numbers = input.numbers;
  return cell;
});

/**
 * A note (ADR D27 §2, ticket 0039): prose beside the cells, like a
 * Desmos note. The viewer checks its id, if any, and otherwise ignores it: it is
 * never parsed, planned or drawn.
 */
export interface TextCell {
  id?: string;
  text: string;
}

const TextCellSchema: v.Schema<TextCell> = v.transform(
  v.object({ id: v.optional(v.string()), text: v.string() }),
  (input): TextCell => withId(input.id, { text: input.text })
);

/**
 * A shader cell (ADR D31, ticket 0067): WGSL that declares
 * `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f` (ticket 2422). It
 * reads `view.*` and `u.<name>` and defines no name. Data cells draw in
 * cell order with the first on top, so it draws under the cells before
 * it. `display` holds `opacity`.
 */
export interface ShaderCell {
  id?: string;
  shader: string;
  display?: Display;
}

const ShaderCellSchema: v.Schema<ShaderCell> = v.transform(
  v.object({
    id: v.optional(v.string()),
    shader: v.string(),
    display: v.optional(CellDisplay),
  }),
  (input): ShaderCell => {
    const cell: ShaderCell = withId(input.id, { shader: input.shader });
    if (input.display !== undefined) cell.display = input.display;
    return cell;
  }
);

/** `cell` with `id` first when one was written; no `id` key otherwise. */
function withId<T extends object>(id: string | undefined, cell: T): T & { id?: string } {
  return id === undefined ? cell : { id, ...cell };
}

/** Any cell of a definition: an expression cell, a note or a shader cell. */
export type SpecCell = Cell | TextCell | ShaderCell;

/** True for a note (`{ id?, text }`). */
export function isTextCell(cell: SpecCell): cell is TextCell {
  return 'text' in cell;
}

/** True for a shader cell (`{ id?, shader }`, D31). */
export function isShaderCell(cell: SpecCell): cell is ShaderCell {
  return 'shader' in cell;
}

/** The key that holds each cell kind's content (D27 §2, D31 §1). */
const CONTENT_KEYS = ['value', 'text', 'shader'] as const;
const KIND_NAMES =
  'a cell has exactly one of `value` (an expression), `text` (a note) or `shader` (WGSL)';

/**
 * A cell is an expression cell, a note or a shader cell, told apart by
 * which of `value`, `text` and `shader` it has (D27 §2, D31 §1).
 * Exactly one must be present. Strict: a problem `parsePlotSpecParts`
 * would report and leave out (an unknown key, a bad display property)
 * is thrown here.
 */
const Cell: v.Schema<SpecCell> = {
  parse(input, path = []) {
    const lenient = lenientCell(input, path);
    if (lenient.problems.length > 0) throw lenient.problems[0];
    if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
      const raw = input as Record<string, unknown>;
      const present = CONTENT_KEYS.filter(k => raw[k] !== undefined);
      if (present.length > 1) {
        throw new v.SchemaError(
          path,
          `${KIND_NAMES}; this one has ${present.map(k => `\`${k}\``).join(' and ')}`
        );
      }
      if (present.length === 0) throw new v.SchemaError(path, KIND_NAMES);
      if (present[0] === 'text') return TextCellSchema.parse(input, path);
      if (present[0] === 'shader') return ShaderCellSchema.parse(input, path);
    }
    return ExpressionCell.parse(input, path);
  },
};

/** D47 N7 (ticket 2102): the cell key `hidden` is gone, for `display.visible`. */
export const HIDDEN_MESSAGE =
  '`hidden` is now `"display": { "visible": false }` (`visible` is a display property, ' +
  'true, false or a condition of sliders)';

/** The keys an expression cell may have (D27 §2). */
const EXPRESSION_KEYS = ['id', 'value', 'display', 'slider', 'checkbox', 'editable', 'numbers'];
/** The keys a note may have (D27 §2). */
const NOTE_KEYS = ['id', 'text'];
/** The keys a shader cell may have (D31 §1). */
const SHADER_KEYS = ['id', 'shader', 'display'];

/**
 * Every key a definition's schema takes, by where it is written: what a
 * test checks against D47 N1 (kebab-case, nothing nested in `style`).
 * Display and style names are in `PROPERTY_SPEC` (ticket 2103).
 */
export function definitionKeys(): Readonly<Record<string, readonly string[]>> {
  return {
    definition: Object.keys(PlotSpecShape),
    view: VIEW_KEYS,
    cell: EXPRESSION_KEYS,
    note: NOTE_KEYS,
    shader: SHADER_KEYS,
    folder: FOLDER_KEYS,
    slider: SLIDER_KEYS,
  };
}

/**
 * The problems in a raw cell that are reported without dropping it
 * (ADR D28 rule 6), and the cell with the offending parts removed:
 * unknown keys (ticket 0264) and bad display properties (ticket 0038).
 * Strict parsing (`Cell.parse`) throws them instead. Input that is not
 * an object is returned as is, for `Cell.parse` to reject.
 */
function lenientCell(input: unknown, path: v.Path): { input: unknown; problems: v.SchemaError[] } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { input, problems: [] };
  }
  const raw = input as Record<string, unknown>;
  const errors: v.SchemaError[] = [];
  const out = { ...raw };
  // A cell with more than one of `value`, `text` and `shader`, or none,
  // is rejected by `Cell.parse`; until then it may have any key of any shape.
  const present = CONTENT_KEYS.filter(k => raw[k] !== undefined);
  const only = present.length === 1 ? present[0] : undefined;
  const isNote = only === 'text';
  const isShader = only === 'shader';
  const allowed = isNote
    ? NOTE_KEYS
    : isShader
      ? SHADER_KEYS
      : only === 'value'
        ? EXPRESSION_KEYS
        : [...new Set([...EXPRESSION_KEYS, ...NOTE_KEYS, ...SHADER_KEYS])];
  for (const key of Object.keys(raw)) {
    if (allowed.includes(key)) continue;
    delete out[key];
    let message: string;
    if (key === 'type') {
      // D22: there is no cell `type`; the drawing is inferred (ticket 0037).
      message =
        'a cell has no `type`: what it draws is inferred from its expression. ' +
        'To change how it is drawn, set `display.type` instead';
    } else if (key === 'hidden') {
      // D47 N7 (ticket 2102): `visible` is a display property now.
      message = HIDDEN_MESSAGE;
    } else if (isNote && EXPRESSION_KEYS.includes(key)) {
      message = `a note has only \`id\` and \`text\`; \`${key}\` belongs on an expression cell`;
    } else if (isShader && key === 'slider') {
      // D31 §1: a slider is a field on a statement; a shader reads it as `u.<name>`.
      message =
        'a shader cell has no `slider`: put the slider on a statement (`k := 3`) ' +
        'and read it in the shader as `u.k`. A shader cell has `id`, `shader`, `display`';
    } else {
      const expected = allowed.map(k => `\`${k}\``).join(', ');
      message =
        `unknown key \`${key}\`${v.didYouMean(key, allowed)}. ` +
        `${isNote ? 'A note' : isShader ? 'A shader cell' : 'A cell'} has ${expected}`;
    }
    errors.push(new v.SchemaError([...path, key], message));
  }
  // A bad `editable` is reported, and the cell is read without it.
  if (out.editable !== undefined) {
    const problem = editableProblem(out.editable);
    if (problem !== null) {
      errors.push(new v.SchemaError([...path, 'editable'], problem));
      delete out.editable;
    }
  }
  // A bad `numbers` is reported, and the cell computes in ℂ (D28 rule 6).
  if (out.numbers !== undefined) {
    const problem = numbersProblem(out.numbers);
    if (problem !== null) {
      errors.push(new v.SchemaError([...path, 'numbers'], problem));
      delete out.numbers;
    }
  }
  if (out.display !== undefined) {
    const { display, problems } = checkDisplay(out.display, 'cell', definedNames);
    for (const p of problems) {
      const at = p.key === '' ? [...path, 'display'] : [...path, 'display', p.key];
      errors.push(new v.SchemaError(at, p.message, p.limit));
    }
    if (display === undefined) delete out.display;
    else out.display = display;
  }
  return errors.length === 0 ? { input, problems: [] } : { input: out, problems: errors };
}

/**
 * A cell list, flat (D61 F4), whose written ids are unique. A duplicate
 * is reported at its second use. Cells without an id are not compared
 * (ticket 0419).
 */
const Cells: v.Schema<SpecCell[]> = {
  parse(input, path = []) {
    // `unknown` items: only the list itself is checked here.
    const { entries, problems } = flattenEntries(v.array(v.unknown()).parse(input, path), path);
    if (problems.length > 0) throw problems[0];
    const cells = entries.map(e => Cell.parse(e.cell, [...path, ...e.path]));
    const seen = new Map<string, number>();
    cells.forEach((cell, i) => {
      if (cell.id === undefined) return;
      const first = seen.get(cell.id);
      if (first !== undefined) {
        throw new v.SchemaError(
          [...path, ...entries[i].path, 'id'],
          `duplicate cell id ${JSON.stringify(cell.id)} (also used by cell ${first})`
        );
      }
      seen.set(cell.id, i);
    });
    return cells;
  },
};

// ---- View ----

/** A name usable as a variable in a cell's expression. */
const Identifier: v.Schema<string> = v.transform(v.string(), (name, path) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new v.SchemaError(path, `expected a variable name, got ${JSON.stringify(name)}`);
  }
  return name;
});

/** Two distinct axis names, horizontal first (D27). */
const Axes: v.Schema<[string, string]> = v.transform(
  v.tuple(Identifier, Identifier),
  (axes, path) => {
    if (axes[0] === axes[1]) {
      throw new v.SchemaError(path, `the two axes must have different names`);
    }
    return axes;
  }
);

/** The complex variable's name, or `null` for none (D27). */
const ComplexName: v.Schema<string | null> = {
  parse(input, path = []) {
    return input === null ? null : Identifier.parse(input, path);
  },
};

/**
 * One end of a view range: a number, or an expression that folds to a
 * real number with no free names, such as `"-pi"` (D26). Expressions
 * are evaluated against the plot's registry when the view is applied
 * (`resolveView` in `view-definition.ts`), not here: the schema has no registry.
 */
const RangeEnd: v.Schema<number | string> = {
  parse(input, path = []) {
    if (typeof input === 'string') {
      if (input.trim() === '') throw new v.SchemaError(path, 'expected a number or an expression');
      return input;
    }
    return v.number().parse(input, path);
  },
};

/**
 * A view range `[min, max]` (ticket 0313). When both ends are numbers,
 * `min < max` is checked here; with an expression it is checked once
 * the expression is evaluated.
 */
const ViewRange: v.Schema<[number | string, number | string]> = v.transform(
  v.tuple(RangeEnd, RangeEnd),
  (range, path) => {
    const [lo, hi] = range;
    if (typeof lo === 'number' && typeof hi === 'number' && !(lo < hi)) {
      throw new v.SchemaError(path, `expected [min, max] with min < max, got [${lo}, ${hi}]`);
    }
    return range;
  }
);

/** `view.time-range`: `[min, max]` in seconds, finite numbers with `min < max`. */
const TimeRange: v.Schema<[number, number]> = v.transform(
  v.tuple(v.number(), v.number()),
  (range, path) => {
    const [lo, hi] = range;
    if (!(Number.isFinite(lo) && lo < hi && Number.isFinite(hi))) {
      throw new v.SchemaError(path, `expected [min, max] with min < max, got [${lo}, ${hi}]`);
    }
    return range;
  }
);

const VIEW_SHAPE = {
  /**
   * The horizontal range `[min, max]` in data units (ticket 0313). Named
   * for the direction, not the axis: `axes: ["t", "y"]` still uses
   * `x-range`. Entries may be expressions (`["-pi", "pi"]`). Without it,
   * the range follows from `y-range` and the plot's shape, centered on 0.
   */
  'x-range': v.optional(ViewRange),
  /** The vertical range `[min, max]`, as `x-range`. */
  'y-range': v.optional(ViewRange),
  /**
   * Pixel-aspect lock: ratio of (pixels-per-y-unit) / (pixels-per-x-unit).
   * 1 = conformal (square data units), 2 = vertical stretch by 2×,
   * 0.5 = vertical compression. Omit for free aspect (the rect's pixel
   * aspect is whatever the container provides; ranges are independent).
   * With only one of `x-range`/`y-range`, the other follows from the plot
   * rect. With both, the two ranges are a minimum to show ("contain"):
   * the one too tight for the rect's shape widens about its center, and
   * neither shrinks (matplotlib's `adjustable='datalim'`; ticket 0191).
   * May be an expression of constants (`"sqrt(3) / 2"`, D16, ticket
   * 0064), folded at `set()` like a range end; it must be above 0.
   */
  aspect: v.optional(RangeEnd),
  /**
   * The axis names, horizontal then vertical (D27). Default
   * `["x", "y"]`. These are the only free variables a cell may use; any
   * other name a cell reads must be defined somewhere, or the cell
   * reports a `resolve` error. An axis name is never a definition.
   */
  axes: v.optional(Axes),
  /**
   * The complex variable (D27). Default `"z"`, standing for
   * `x + i*y` with the two axis names. A cell that defines the same
   * name takes precedence (with an `info` note); `null` removes it.
   */
  complex: v.optional(ComplexName),
  /**
   * The stretch of `@time` the plot is about, `[min, max]` in seconds:
   * what a time bar shows, and what `time-loop` repeats. Finite numbers,
   * with `min < max`; `min` may be below 0. The clock starts at `min`.
   * It limits nothing else: the clock runs on past `max` unless
   * `time-loop` is set.
   */
  'time-range': v.optional(TimeRange),
  /**
   * Whether the clock starts again from the start of `time-range` when
   * it reaches its end. Without a `time-range` the stretch is
   * `[0, 10]`.
   */
  'time-loop': v.optional(v.boolean()),
};

/** The keys `view` may have (D27). */
const VIEW_KEYS = Object.keys(VIEW_SHAPE);

/**
 * View keys that are gone, with what replaced them: those ticket 0313
 * removed, and the mixed-case names before D47 (ticket 1106). They are
 * unknown keys, reported with this hint instead of "did you mean".
 */
const REPLACED_VIEW_KEYS: Record<string, string> = {
  center: '`x-range: [min, max]` and `y-range: [min, max]`',
  xWidth: '`x-range: [min, max]`',
  yHeight: '`y-range: [min, max]`',
};

/** D47 N3: the view keys before D47, and their names now. */
export const D47_VIEW_RENAMES: Readonly<Record<string, string>> = {
  xRange: 'x-range',
  yRange: 'y-range',
};

const ViewFields = v.object(VIEW_SHAPE, { strict: true });

/**
 * The unknown keys of a raw `view`, as problems reported without
 * dropping the rest of the view (ADR D28, ticket 0273), and the view
 * with them removed. Input that is not an object is returned as is,
 * for `ViewFields` to reject.
 */
function lenientView(input: unknown, path: v.Path): { input: unknown; problems: v.SchemaError[] } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { input, problems: [] };
  }
  const raw = input as Record<string, unknown>;
  const unknown = Object.keys(raw).filter(key => !VIEW_KEYS.includes(key));
  if (unknown.length === 0) return { input, problems: [] };
  const out = { ...raw };
  const expected = VIEW_KEYS.map(k => `\`${k}\``).join(', ');
  const problems = unknown.map(key => {
    delete out[key];
    if (Object.hasOwn(D47_VIEW_RENAMES, key)) {
      return new v.SchemaError(
        [...path, key],
        `\`${key}\` is now \`${D47_VIEW_RENAMES[key]}\` (every key of a definition is kebab-case)`
      );
    }
    const replaced = Object.hasOwn(REPLACED_VIEW_KEYS, key) ? REPLACED_VIEW_KEYS[key] : undefined;
    if (replaced !== undefined) {
      return new v.SchemaError(
        [...path, key],
        `unknown key \`${key}\`: \`${key}\` was replaced by ${replaced}`
      );
    }
    return new v.SchemaError(
      [...path, key],
      `unknown key \`${key}\`${v.didYouMean(key, VIEW_KEYS)}. The view has ${expected}`
    );
  });
  return { input: out, problems };
}

const CheckedView = v.transform(ViewFields, (view, path) => {
  if (view.complex != null && view.axes?.includes(view.complex)) {
    throw new v.SchemaError(
      [...path, 'complex'],
      `${JSON.stringify(view.complex)} is already an axis name`
    );
  }
  return view;
});

/**
 * The view. Strict: an unknown key, which `parsePlotSpecParts` reports
 * and leaves out, is thrown here with the same message.
 */
const View: v.Schema<v.Infer<typeof CheckedView>> = {
  parse(input, path = []) {
    const lenient = lenientView(input, path);
    if (lenient.problems.length > 0) throw lenient.problems[0];
    return CheckedView.parse(input, path);
  },
};

export type View = v.Infer<typeof View>;

/**
 * A view whose range entries are numbers: what `View` (the class in
 * `render/view.ts`) applies. `resolveView` makes one from a parsed `View`.
 */
export type { ResolvedView } from '../render/view.js';

// ---- Interactions ----

const Interaction = v.union(v.literal('pan'), v.literal('zoom'), v.literal('reset'));

export type Interaction = v.Infer<typeof Interaction>;

// ---- Style (ticket 0312) ----

/**
 * The definition's `style`: overrides of the plot style (`theme.ts`),
 * one flat object merged over the theme and the host's (D47). Strict parsing throws on
 * the first problem; `parsePlotSpecParts` reports each one and keeps
 * the rest.
 */
const Style: v.Schema<StyleOverrides> = {
  parse(input: unknown, path: v.Path = []): StyleOverrides {
    const { style, problems } = checkStyle(input);
    if (problems.length > 0)
      throw new v.SchemaError([...path, ...problems[0].path], problems[0].message);
    return style;
  },
};

// ---- Version (D66, ticket 2633) ----

/**
 * The format the definition was written in: a whole number from 1 to
 * `DEFINITION_VERSION`. `Plot.set` migrates an older one first
 * (`migrateDefinition`), so here it is the current one or absent.
 */
const Version: v.Schema<number> = {
  parse(input: unknown, path: v.Path = []): number {
    if (typeof input !== 'number' || !Number.isInteger(input) || input < 1)
      throw new v.SchemaError(path, `expected a whole number from 1, got ${JSON.stringify(input)}`);
    if (input > DEFINITION_VERSION)
      throw new v.SchemaError(
        path,
        `written for a newer format (${input}) than this version of Versiera reads (${DEFINITION_VERSION})`
      );
    return input;
  },
};

// ---- PlotSpec ----

const PlotSpecShape = {
  /** The format version (D66); absent means the current one. */
  version: v.optional(Version),
  view: v.optional(View),
  cells: v.optional(Cells),
  /** Plot-level visual defaults; cells override per-cell. */
  display: v.optional(PlotDisplay),
  interactions: v.optional(v.array(Interaction)),
  /** Plot style overrides: grid, axes, labels, line colors (ticket 0312), one flat object (D47). */
  style: v.optional(Style),
};

export const PlotSpec = v.object(PlotSpecShape, { strict: true });

export type PlotSpec = v.Infer<typeof PlotSpec>;

/**
 * Parse and normalize an arbitrary input into a PlotSpec. Throws
 * SchemaError with a path-aware message on invalid input.
 *
 * Examples:
 *   parsePlotSpec({ cells: [{ id: 'c1', value: 'y = sin(x)' }] })
 *     // → { cells: [{ id: 'c1', value: 'y = sin(x)' }] }
 *
 *   parsePlotSpec({ cells: ['y = sin(x)'] })
 *     // → throws SchemaError: at cells.0: expected object, got string
 *
 *   parsePlotSpec({
 *     cells: [{ id: 'm', value: '(z - 1) / (z + 1)', display: { 'complex-field-shading-strength': 0.8 } }],
 *     display: { 'complex-field-shading-strength': 2 },  // plot-level default
 *   })
 *     // the complex field renders with strength 0.8 (cell override wins).
 *
 *   parsePlotSpec({ cells: [{ id: 'c1', value: 'y = sin(x)', type: 'explicit2D' }] })
 *     // → throws SchemaError: at cells.0.type: a cell has no `type`: …
 *
 *   parsePlotSpec({ view: { aspect: true } })
 *     // → throws SchemaError: at view.aspect: expected finite number, got boolean
 */
export function parsePlotSpec(input: unknown, options?: ParseOptions): PlotSpec {
  return withDefinedNames(input, options, () => PlotSpec.parse(input));
}

/** One schema problem found by `parsePlotSpecParts`. */
export interface SpecProblem {
  path: v.Path;
  message: string;
  /** Set when the problem is inside a cell with a written string `id`. */
  cellId?: string;
  /** The limit of the implementation it is (D55 §2), when it is not a mistake. */
  limit?: LimitId;
}

/**
 * Parse a definition part by part, so one bad part does not reject the
 * rest (ADR D28: one bad cell never blanks the plot). A part that fails
 * is left out of `spec` — a bad `view`, `display` or `interactions`
 * reads as absent, a bad cell is dropped from `cells` — and reported in
 * `problems`. A cell whose written id repeats an earlier one is dropped
 * too. Cells are returned as written: a cell without an id has none
 * here; `Plot.set` assigns it one. `spec.cells` is the flat list (D61):
 * a folder is replaced by the cells it holds, and what is wrong with the
 * folder itself is a problem at its own path.
 * Input that is not an object yields an empty spec and one problem.
 */
export function parsePlotSpecParts(
  input: unknown,
  options?: ParseOptions
): {
  spec: PlotSpec;
  problems: SpecProblem[];
  /** For each cell kept in `spec.cells`, its position in the input's flat list of cells. */
  cellIndices: number[];
  /** For each cell kept in `spec.cells`, its path as written: `['cells', 1, 'cells', 0]`. */
  cellPaths: (string | number)[][];
} {
  return withDefinedNames(input, options, () => specParts(input));
}

function specParts(input: unknown): ReturnType<typeof parsePlotSpecParts> {
  const cellIndices: number[] = [];
  const cellPaths: (string | number)[][] = [];
  const problems: SpecProblem[] = [];
  const report = (e: unknown, fallbackPath: v.Path, cellId?: string): void => {
    const path = e instanceof v.SchemaError ? e.path : fallbackPath;
    // `path` says where; the message says only what (ticket 0266).
    const message = e instanceof v.SchemaError ? e.detail : String(e);
    const limit = e instanceof v.SchemaError ? e.limit : undefined;
    problems.push({
      path,
      message,
      ...(cellId !== undefined ? { cellId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
  };
  const spec: PlotSpec = {
    version: undefined,
    view: undefined,
    cells: undefined,
    display: undefined,
    interactions: undefined,
    style: undefined,
  };
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    report(new v.SchemaError([], 'the definition must be an object'), []);
    return { spec, problems, cellIndices, cellPaths };
  }
  const raw = input as Record<string, unknown>;
  const parts = { version: Version, view: View, interactions: v.array(Interaction) } as const;
  for (const key of Object.keys(raw)) {
    if (key !== 'cells' && key !== 'display' && key !== 'style' && !(key in parts))
      report(new v.SchemaError([key], 'unknown key'), [key]);
  }
  for (const key of Object.keys(parts) as (keyof typeof parts)[]) {
    if (raw[key] === undefined) continue;
    let part: unknown = raw[key];
    if (key === 'view') {
      // An unknown view key is reported; the rest of the view applies.
      const lenient = lenientView(part, ['view']);
      for (const p of lenient.problems) report(p, ['view']);
      part = lenient.input;
    }
    try {
      (spec as Record<string, unknown>)[key] = parts[key].parse(part, [key]);
    } catch (e) {
      report(e, [key]);
    }
  }
  // A bad display property is reported and left out; the rest apply.
  const plotDisplay = checkDisplay(raw.display, 'plot', definedNames);
  for (const p of plotDisplay.problems) {
    const path = p.key === '' ? ['display'] : ['display', p.key];
    report(new v.SchemaError(path, p.message, p.limit), path);
  }
  spec.display = plotDisplay.display;
  // A bad style key or value is reported and left out; the rest apply.
  if (raw.style !== undefined) {
    const style = checkStyle(raw.style);
    for (const p of style.problems) {
      const path = ['style', ...p.path];
      report(new v.SchemaError(path, p.message), path);
    }
    spec.style = style.style;
  }
  if (raw.cells !== undefined) {
    if (!Array.isArray(raw.cells)) {
      report(new v.SchemaError(['cells'], 'expected array'), ['cells']);
    } else {
      const cells: SpecCell[] = [];
      const seen = new Map<string, number>();
      const flat = flattenEntries(raw.cells);
      for (const p of flat.problems) report(p, ['cells']);
      flat.entries.forEach(({ cell: rawCell, path }, i) => {
        const at = ['cells', ...path];
        const rawId = (rawCell as { id?: unknown } | null)?.id;
        const cellId = typeof rawId === 'string' ? rawId : undefined;
        let cell: SpecCell;
        try {
          const lenient = lenientCell(rawCell, at);
          for (const p of lenient.problems) report(p, at, cellId);
          cell = Cell.parse(lenient.input, at);
        } catch (e) {
          report(e, at, cellId);
          return;
        }
        const first = cell.id === undefined ? undefined : seen.get(cell.id);
        if (first !== undefined && cell.id !== undefined) {
          const msg = `duplicate cell id ${JSON.stringify(cell.id)} (also used by cell ${first})`;
          report(new v.SchemaError([...at, 'id'], msg), [], cell.id);
          return;
        }
        if (cell.id !== undefined) seen.set(cell.id, i);
        cells.push(cell);
        cellIndices.push(i);
        cellPaths.push(at);
      });
      spec.cells = cells;
    }
  }
  return { spec, problems, cellIndices, cellPaths };
}
