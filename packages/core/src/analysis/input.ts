/**
 * Inputs, shared types and diagnostics for the analysis layer
 * (docs/compiler.md §1, ADR D29).
 *
 * The analysis layer is a chain of pure phases. Each takes the previous
 * phase's output (plus the input and the registry) and returns a
 * `PhaseResult`: its value and the diagnostics it found. No phase
 * mutates its input, and no phase throws for a user error.
 */

import type { DrawableKind } from './drawable.js';
import type { DiagnosticCode } from './codes.js';
import type { LimitId } from './limits.js';
import type { DocsSection, Fix } from '../parser/main.js';

export type { Fix };
import { type OperationRegistry, createRange, type Range } from '@versiera/mathlib';

/**
 * Host values that may be in scope (D18 rule 6; ticket 0058 supplies their
 * values). The window's corners `view.x0` … (D50, ticket 1301) have names
 * no identifier can spell: only `view(u, v)` reads them.
 *
 * Every host value the viewer writes is a real number in a uniform slot
 * (`RealHostName`). Three names read them as other values (ticket 1391):
 * `pointer` is the point `(pointer.x, pointer.y)`, whose parts no
 * identifier can spell, and `pointerOver`, `pressed` and `playing` are
 * booleans, a slot's 0 or 1 read as `!= 0`. `colorScheme` (tickets 2076, 2526; D62
 * T0) is the string `'light'` or `'dark'`, a constant of the plan
 * (`ProgramInput.colorScheme`). The theme's values (D64 M2) are
 * constants of the plan too (`ProgramInput.theme`): two colors and the
 * names of three maps.
 */
export type HostName = RealHostName | 'pointer' | 'colorScheme' | ThemeValueName;

/** What a theme provides (D64 M2), each read as `@<name>`. */
export type ThemeValueName = 'background' | 'foreground' | 'sequential' | 'diverging' | 'cyclic';

/** The theme's values, in the order the reference lists them. */
export const THEME_VALUE_NAMES: readonly ThemeValueName[] = [
  'background',
  'foreground',
  'sequential',
  'diverging',
  'cyclic',
];

/** The values of a theme (D64 M2): two CSS colors and three map names. */
export type ThemeValues = Readonly<Record<ThemeValueName, string>>;

/**
 * The theme's maps when the caller gives none: the `default` theme's
 * (D64 M3). The colors have no default: a plot without a theme has none.
 */
export function defaultThemeMap(
  name: 'sequential' | 'diverging' | 'cyclic',
  scheme: ColorScheme
): string {
  if (name === 'sequential') return 'viridis';
  if (name === 'cyclic') return 'wheel';
  return scheme === 'dark' ? 'frostfire' : 'frostfireLight';
}

/** The host values held in a uniform slot, each a real number. */
export type RealHostName =
  | 'width'
  | 'height'
  | 'pixelRatio'
  | 'time'
  | 'playing'
  | 'pointer.x'
  | 'pointer.y'
  | 'pointerOver'
  | 'pressed'
  | 'view.x0'
  | 'view.x1'
  | 'view.y0'
  | 'view.y1';

/** Every host name, in a fixed order. The default for `ProgramInput.host`. */
export const HOST_NAMES: readonly HostName[] = [
  'width',
  'height',
  'pixelRatio',
  'time',
  'playing',
  'pointer',
  'pointer.x',
  'pointer.y',
  'pointerOver',
  'pressed',
  'colorScheme',
  'background',
  'foreground',
  'sequential',
  'diverging',
  'cyclic',
  'view.x0',
  'view.x1',
  'view.y0',
  'view.y1',
];

/** The host values that are booleans, each held as 0 or 1 (ticket 1391). */
export const BOOLEAN_HOSTS: readonly RealHostName[] = ['pointerOver', 'pressed', 'playing'];

/** The parts of the host value `@pointer`, horizontal first (ticket 1391). */
export const POINTER_HOSTS = ['pointer.x', 'pointer.y'] as const;

/**
 * The value of the host value `@colorScheme` (D62 T0): light or dark, as
 * CSS's `color-scheme` says it. Never `'auto'`: that is a setting of the
 * host's option, resolved before it reaches here.
 */
export type ColorScheme = 'light' | 'dark';

/**
 * The range each host value stays in (ADR D30 §3, ticket 0210): the type
 * phase's constraint on a reference to it. `time` is the
 * plot's clock, which a seek, a clock run backward or a `view.time-range`
 * that starts below 0 takes anywhere on the real line (ticket 2775). `width` and `height` are the plot's size in
 * CSS pixels, which is 0 in a collapsed container, so ≥ 0 rather than
 * D30's > 0: a constraint is a promise later phases rely on (0211).
 * `pixelRatio` is the device's, > 0.
 */
export const HOST_RANGES: Readonly<Record<RealHostName, Range>> = {
  width: createRange(0, true, Infinity, false),
  height: createRange(0, true, Infinity, false),
  pixelRatio: createRange(0, false, Infinity, false),
  time: createRange(-Infinity, false, Infinity, false),
  // The point under the pointer, in data coordinates (ticket 1391): `NaN`
  // until the pointer first enters the plot.
  'pointer.x': createRange(-Infinity, false, Infinity, false),
  'pointer.y': createRange(-Infinity, false, Infinity, false),
  // Booleans, 0 or 1.
  pointerOver: createRange(0, true, 1, true),
  pressed: createRange(0, true, 1, true),
  // Whether the clock `time` reads is running: false while it is paused.
  playing: createRange(0, true, 1, true),
  // The window's corners (D50 F5): anywhere on the real line.
  'view.x0': createRange(-Infinity, false, Infinity, false),
  'view.x1': createRange(-Infinity, false, Infinity, false),
  'view.y0': createRange(-Infinity, false, Infinity, false),
  'view.y1': createRange(-Infinity, false, Infinity, false),
};

/** The view's axes when none are given (D27 §3). */
export const DEFAULT_VIEW_AXES: readonly string[] = ['x', 'y'];

/** The view's complex variable when none is given (D27 §4). */
export const DEFAULT_VIEW_COMPLEX = 'z';

/** What the viewer hands the compiler. Strings only: the viewer never parses (ticket 0057). */
export interface ProgramInput {
  cells: readonly CellInput[];
  /** view.axes (D27 §3). Order matters: axes[0] is the horizontal axis. */
  axes: readonly string[];
  /** view.complex (D27 §4). `null` removes it. */
  complex: string | null;
  /** Host values in scope. Default: all of them. */
  host?: readonly HostName[];
  /**
   * The value of the host value `@colorScheme` (ticket 2076, D62 T2): a
   * constant of the plan, so `colorScheme == 'dark'` folds. Default
   * `'light'`. A plan that reads it says which one it was made for
   * (`Plan.colorScheme`).
   */
  colorScheme?: ColorScheme;
  /**
   * `@cell` (D63 S4): each drawing cell's position among the cells that
   * draw, by id, from 0. `analyzeWithDefaults` fills it from a first run
   * of the phases; a caller leaves it out.
   */
  cellOrdinals?: Readonly<Record<string, number>>;
  /**
   * The style's color cycle, `line-colors`, as CSS colors for this
   * `colorScheme`: what `themeColor(n)` reads (D63 S4), a constant of the
   * plan. A plan that reads it says which it was made for
   * (`Plan.themeColors`).
   */
  themeColors?: readonly string[];
  /**
   * The theme's values for this `colorScheme` (D64 M2): what
   * `@background`, `@foreground`, `@sequential`, `@diverging` and
   * `@cyclic` read, constants of the plan. Without it the maps are the
   * `default` theme's and the two colors are an error to read.
   */
  theme?: ThemeValues;
  options?: CompileOptions;
  /** How many levels deep an expression may nest; `compileProgram` lowers it when the call stack is short (ticket 2604). */
  maxNesting?: number;
}

/**
 * D33 §1: the real number of a complex value a scalar field draws. D58 P9
 * removed `scalar-field-part`: a complex value drawn as a scalar field
 * draws its modulus, and another number is written in the value.
 */
export type DisplayPart = 'modulus' | 're' | 'im' | 'arg';

export interface CellInput {
  id: string;
  /**
   * The cell's `value` text, or a shader cell's WGSL (`kind: 'shader'`).
   * Note cells (`{ id, text }`) are not passed in.
   */
  source: string;
  /**
   * `statement` (the default): `source` is a cell's `value`, in the
   * expression language. `shader`: `source` is a shader cell's `shader`
   * text, WGSL (D31, ticket 0067).
   */
  kind?: 'statement' | 'shader';
  /** D28 §2. Present means: this definition is a slider. */
  slider?: { min: number; max: number; step?: number };
  /**
   * Ticket 2261. This definition is a checkbox: its value, `true` or
   * `false`, is live. The parse phase reads it as a hidden slider
   * `checkboxName(name)` in 0..1 with step 1 and `name := <that> != 0`.
   */
  checkbox?: boolean;
  /**
   * D60 E1 (tickets 2375, 2390): the caller may rewrite this definition's
   * value, so it is live: never folded, uniform-rate wherever it is read.
   * The value must be a literal (no names in it): a real, a boolean, a
   * complex number, or a tuple, list or set of those. A destructure of a
   * literal, `(a, b) := (1, 2)`, makes each name live. A string is
   * `not-supported` today (`editable.ts`). The plan describes each live cell in `Plan.editables`. A cell with
   * `slider` or `checkbox` is live without it.
   */
  editable?: boolean;
  /**
   * ADR D30 §5 (ticket 0212): the number system the cell computes in.
   * `complex` (the default) is ℂ-correct. `real` computes every
   * operation with its real signature, so a value off a function's real
   * domain is `NaN` and is not drawn (D10). It covers the cell's own
   * nodes, any user function inlined into them, and the nodes of a
   * function cell marked `real` wherever it is inlined.
   */
  numbers?: 'real' | 'complex';
  /**
   * D27 §5, D33 §1. Any drawing the cell's value shape allows
   * (`DRAWINGS`); checked by the drawable phase, not by the schema.
   */
  displayType?: string;
  /**
   * D33 §2 (ticket 0388): `display.axes`, the cell's own screen
   * variables, horizontal first, with the shape of `ProgramInput.axes`.
   * A name that is a view axis keeps its symbol; any other is a symbol
   * scoped to this cell, `axis:<cellId>/<name>`. `resolve` checks it.
   */
  axes?: readonly string[];
  /**
   * Display properties written as expressions (D26, ticket 0063), by
   * property name: `{ lineWidth: '2 * m' }`, or a color for one that
   * `colors` lists. Each is parsed
   * by the cell parser and joins the dependency graph; it must be real
   * and the same for every sample (constant or uniform rate), unless
   * `perSample` names it. The plan gives each a constant or a uniform
   * slot (`Plan.display`).
   *
   * `editable` here is the cell's `editable` condition (D60 E2, ticket
   * 2376: `"editable": "mode == 1"`), not a display property: a
   * condition read for the whole cell, as `visible` is, whether or not
   * the cell draws.
   */
  display?: Readonly<Record<string, string>>;
  /**
   * The display properties that may vary per sample, by drawing: the
   * viewer's declaration, not the definition's (tickets 0065, 0400). On
   * an explicit curve such a property may depend on the curve's
   * independent axis, and the curve's stage computes it at every sample;
   * on an implicit curve it may depend on both of the cell's screen
   * variables and is computed at every contour vertex; on a field it may
   * depend on both and is computed per pixel in the field's shader
   * (`Plan.display` kind `sample`); on a stepped point set or a set of
   * drawings it may depend on the set's parameters and is computed per
   * element in its sweep (tickets 0540, 0581). On any other drawing it
   * must be the same for every sample.
   */
  perSample?: PerSample;
  /**
   * The properties of `perSample` that may vary across one drawing too
   * (ticket 2547): the viewer's declaration of what it paints per pixel,
   * a polygon's fill. Such a property may read the cell's two screen
   * variables, on a set of those drawings or on one.
   */
  perPixel?: PerSample;
  /**
   * The entries of `display` that take a color (D40 C1): the viewer's
   * declaration (ticket 1311). Such an entry's expression must be a
   * color, planned as a tree over real leaves (`Plan.display` kind
   * `color`); every other entry's must be a number or, for `omit`, a
   * condition.
   */
  colors?: readonly string[];
  /**
   * The entries of `display` that take a list of numbers (D58 P9, ticket
   * 2272): the viewer's declaration, as `colors` is. Such an entry's
   * expression is a list (`"[1, a]"`, a name bound to one) of any length
   * (ticket 2372) or one number, a list of one; each member is planned
   * as a number property is (`Plan.display` kind `list`).
   */
  lists?: Readonly<Record<string, true>>;
  /**
   * The properties in `display` that take one of a few strings (ticket
   * 2693), each with those strings: `{ coordinates: ['polar',
   * 'cartesian'] }`. The expression is a string, and its value in the
   * plan is a number, the index of the string, or -1 for any other.
   */
  choices?: Readonly<Record<string, readonly string[]>>;
  /**
   * The default color expressions of this cell, by the kind of drawing
   * it may turn out to be and by display property (D40 C12; ticket
   * 2062): `{ 'complex-field': { color: 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)' } }`.
   * `analyze` plans one where the cell's drawing is of that kind and
   * `display` has no entry for the property. The viewer leaves a kind
   * out when the cell's color comes from elsewhere (a CSS color,
   * `"none"`, the plot's color), which math cannot see.
   */
  colorDefaults?: Readonly<Partial<Record<DrawableKind, Readonly<Record<string, string>>>>>;
  /**
   * Set by `analyze` on its second run: the properties in `display` that
   * are defaults (`colorDefaults`). A caller never sets it. A default
   * resolves in the library's scope, and its diagnostics are the cell's
   * (ticket 2062).
   */
  defaulted?: readonly string[];
  /**
   * The boundary of a region given by a condition is wanted as lines too,
   * for a dash to run along (ticket 2787).
   */
  boundaryLines?: boolean;
}

/** The drawings on which a display property may vary per sample (ticket 0400). */
export type PerSampleDrawing =
  | 'explicit-curve'
  | 'implicit-curve'
  | 'scalar-field'
  | 'complex-field'
  /** A region given by a condition, per pixel (ticket 1005). */
  | 'condition-region'
  /** A stepped point set, per point (ticket 0540). */
  | 'point-set'
  /** A parametric curve, per sample in its parameters (ticket 0900). */
  | 'parametric-curve'
  /** A trajectory of `flow`, per vertex in its time and stepped parameters (D46 V5). */
  | 'trajectory'
  /** A collection of drawings, per element (D54 §3, ticket 0581). */
  | 'line'
  | 'circle'
  | 'polygon'
  | 'segment'
  | 'text';

/** Per drawing, the display properties the viewer lets vary per sample. */
export type PerSample = Readonly<Partial<Record<PerSampleDrawing, readonly string[]>>>;

export interface CompileOptions {
  /**
   * The id of a definition whose value the plan computes into slots
   * (`Plan.value`, ticket 2826), whether or not anything draws it: what
   * `createMath().compile` and `evaluate` ask for.
   */
  value?: string;
  /**
   * The axes that are inputs of `createMath().code` (ticket 2828), by name,
   * each with the range its caller's constraint gives it. They span no
   * plane, so a value that reads one is no field. A plot's axes are not
   * inputs, and have no range, since panning must not change a constraint.
   */
  inputs?: Readonly<Record<string, { range?: Range }>>;
  /** Run the optional CAS pass (§8). Default true. The pipeline must be correct with false. */
  simplify?: boolean;
  /**
   * Whether shader cells may draw (D31 S3). Default true. With false, a
   * shader cell is a `plan` error and gets no stage; its references are
   * still checked.
   */
  shaders?: boolean;
  /**
   * D30's forced all-ℂ plan (ticket 0211): every call with a declared
   * real domain takes its complex signature, and no node is computed in
   * ℝ⊥. For the equivalence test, which checks the optimized plan draws
   * the same points. Default false.
   */
  allComplex?: boolean;
  /**
   * D54 §4 (ticket 1348): draw every collection by its general path, each
   * member evaluated on its own and each interval sampled uniformly, in
   * place of the specialized sweeps and the shared integration of a
   * trajectory. For the tests that compare the two; never faster. Default
   * false.
   */
  generalPaths?: boolean;
  /**
   * Ticket 1002 (D43 R5): plan each scalar field's gradient, which its
   * module computes with the value in `versiera_field_grad`. Default false:
   * a renderer that does not read it has no use for the code.
   */
  fieldGradients?: boolean;
}

/** One registry for the whole pipeline (the registry is the single source of truth). */
export interface CompileContext {
  registry: OperationRegistry;
}

/** Half-open `[start, end)` offsets into a cell's source. */
export type SourceRange = [number, number];

export type { DiagnosticCode } from './codes.js';

/**
 * Which mistake a problem is, and for a limit of the implementation which
 * row of `LIMITS`: the two go together from where the problem is found
 * (ticket 2832), so no one reads the message to know.
 */
export type ProblemCode =
  | { code: MistakeCode; limit?: undefined }
  | { code: 'not-supported'; limit: LimitId };

/** A code that needs no more said: every one but that of a limit. */
export type MistakeCode = Exclude<DiagnosticCode, 'not-supported'>;

/** `code` written alone, or as it is. */
export const problemCode = (code: MistakeCode | ProblemCode): ProblemCode =>
  typeof code === 'string' ? { code } : code;

/**
 * D28's `Diagnostic`. Pipeline phases map onto D28's closed `phase`
 * list (compiler.md §1, O8): resolve, order, elaborate and rate report
 * `resolve`; capability, drawable, fold and stage report `plan`.
 * What a host can act on is a field, never text to read out of
 * `message` (ticket 1452).
 */
export type Diagnostic = DiagnosticFields & (ProblemCode | { code?: undefined; limit?: undefined });

interface DiagnosticFields {
  severity: 'error' | 'warning' | 'info';
  phase: 'schema' | 'parse' | 'resolve' | 'type' | 'plan' | 'codegen' | 'gpu';
  message: string;
  cellId?: string;
  path?: (string | number)[];
  range?: SourceRange;
  /** The reference section that explains the rule: a page and a section, never a URL. */
  docs?: DocsSection;
  /** Ways out that can be applied as they are, most likely first. At most two. */
  fixes?: readonly Fix[];
}

export interface PhaseResult<T> {
  value: T;
  diagnostics: readonly Diagnostic[];
}
