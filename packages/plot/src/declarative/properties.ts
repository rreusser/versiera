/**
 * The property specification (D47 N6, ticket 2103): every display
 * property and every style property, one entry each, as plain data.
 *
 * The owner, 2026-12-15: "maybe there should be a style specification to
 * unify the two, like listing min/max/type of the parameters so that a
 * UI can just implement the types and get the values from the spec".
 *
 * `PROPERTY_SPEC` holds no functions, so `JSON.stringify` writes all of
 * it (the build writes it to `dist/properties.json`, and the package
 * exports it as `@versiera/plot/properties`, a module that imports
 * nothing else of the plot). Everything else reads it:
 *
 *   - `display.ts` derives `DISPLAY_PROPERTIES`, the declarations per
 *     renderer kind, which validation, the cascade, "did you mean",
 *     `plot.describe(id).properties` and the editor read;
 *   - `theme.ts` derives `STYLE_SCHEMA` and the themes' shared values;
 *   - the docs' references list the entries.
 *
 * A UI implements one control per `type` and takes the rest from the
 * entry: its range or values, the keywords it also takes, its default,
 * and the `label` and `group` it shows instead of the long name (D47 N5).
 *
 * A default that depends on the theme or on another property is a word
 * in `defaultRule`; the code that resolves it (`themeDisplayDefaults`,
 * the themes' colors in `theme.ts`, a renderer's `"auto"`) is not part of
 * the specification (D47 N6).
 */

import { DASH_KEYWORDS } from './dash.js';

/**
 * The marker shapes a point may take (ticket 0529), in the order the
 * point renderer numbers them (`render/webgpu/points.ts` `MARKERS`; a
 * test checks they agree).
 */
export const MARKER_SHAPES = [
  'circle',
  'square',
  'diamond',
  'triangle',
  'triangle-down',
  'cross',
  'plus',
  'star',
] as const;

/**
 * Where a label's anchor point lies on its text (D34 §3, ticket 0466):
 * `"bottom"` puts the middle of the text's bottom edge on the position,
 * so the text sits above it.
 */
export const TEXT_ANCHORS = [
  'center',
  'left',
  'right',
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;

/**
 * Tick and legend labels' size at `text-scale` 1 (ticket 0451): the
 * style's `label-size` and a text's `text-size` by default.
 * `PLOT_LABEL_SIZE` in `theme.ts` is the same (a test checks they agree).
 */
export const LABEL_SIZE = 13;

/**
 * The default colors that are expressions (D40 C12, ticket 2062): what a
 * complex field and a real scalar field draw when no color is written.
 * Math plans them (`CellInput.colorDefaults`, `colorDefaultsFor`).
 */
export const COMPLEX_FIELD_COLOR = 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)';
export const SCALAR_FIELD_COLOR = 'colormap(normalize(@value))';
/** The most octaves `scalar-field-octave-count` blends (ticket 2272): the shader's loop bound. */
export const SCALAR_FIELD_MAX_OCTAVES = 8;

/**
 * D47 N6's closed list of types; a UI implements one control for each.
 *
 * - `number`: a finite number, within `min`/`max` when given (and whole
 *   with `integer`).
 * - `color`: a CSS color in any CSS Color 4 notation.
 * - `boolean`: `true` or `false`.
 * - `enum`: one of `values`.
 * - `string`: any text.
 * - `dash`: one of `keywords`, or a list of lengths in CSS pixels, dash
 *   then gap (`declarative/dash.ts`, ticket 0671).
 * - `offset`: two finite numbers `[dx, dy]`, CSS pixels, `dy` down.
 * - `condition`: an expression that is true or false, or `true` or
 *   `false` (D36's `omit`, D47 N7's `visible`).
 * - `step`: a grid step: a number above 0, an expression of constants,
 *   or `null` for the automatic ladder (ticket 1386).
 * - `colors`: a non-empty list of CSS colors.
 * - `names`: a list of names: `axes`' two screen variables, `point-drags`'
 *   editable values (tickets 2219, 2377).
 */
export type PropertyType =
  | 'number'
  | 'color'
  | 'boolean'
  | 'enum'
  | 'string'
  | 'dash'
  | 'offset'
  | 'condition'
  | 'step'
  | 'colors'
  | 'colormap'
  | 'names';

/** A value as the specification writes it: JSON. */
export type SpecValue = number | string | boolean | null | readonly number[] | readonly string[];

/**
 * What differs on one renderer kind of an entry's drawing type: a `line`
 * is drawn by four renderers (an explicit, an implicit and a parametric
 * curve, and points joined), a `text` by two (`text`, `tex`). A field
 * set here replaces the entry's; `null` removes it.
 */
export interface KindVariant {
  description?: string;
  perSample?: boolean;
  undefined?: 'not-drawn' | 'unset' | null;
  defaultRule?: string | null;
}

/** One property: one key of a `display` or of the plot's `style`. */
export interface PropertySpec {
  /** The key a definition writes: `line-width`, `grid-major-color`. */
  name: string;
  /**
   * `display`: a key of a cell's `display`, and of the plot-level
   * `display`, whose value is the default for every drawing that reads
   * it. `style`: a key of the plot's `style`.
   */
  scope: 'display' | 'style';
  /**
   * For a display property, the `display.type` it belongs to, whose name
   * prefixes it (D47 N2): `line`, `point`, `scalar-field`. `point` serves
   * `points` too, and `text` serves `tex`. Absent on a bare name, which
   * every drawing has (`omit`, `visible`; D47 N1).
   */
  drawing?: string;
  /** For a bare name: the drawing types that do not have it (`omit` on a shader). */
  except?: readonly string[];
  type: PropertyType;
  /** For `number`: inclusive bounds. */
  min?: number;
  max?: number;
  /** For `number`: only whole numbers. */
  integer?: boolean;
  /**
   * For `number`: the range an editor's slider covers, where `min` and
   * `max` do not bound it both ways (a width, a size). Typed values may
   * go past it.
   */
  slider?: readonly [number, number];
  /** For `number`: the step an editor's slider moves by; without one, about 1/200 of its range. */
  step?: number;
  /**
   * For `number`: it also takes a list of numbers, of any length (ticket
   * 2372), each a value of its own (a scalar field's written levels,
   * ticket 2179). `min`, `max` and `integer` bound the single number only.
   */
  list?: true;
  /** For `enum`: the accepted strings. */
  values?: readonly string[];
  /**
   * Strings it takes besides its type's values, each a mode of its own
   * and never read as an expression: `"auto"` (fit it, or follow another
   * property), `"none"` (not set, or no paint); for `dash`, its keywords, `solid` first.
   */
  keywords?: readonly string[];
  /**
   * Whether it takes an expression: a `number` or `condition` display
   * property on a cell (ticket 0063), a `color` that takes a color
   * expression (D40, ticket 1317), a grid `step` of constants.
   */
  expression?: boolean;
  /**
   * For a display property: an expression may vary over the drawing
   * (tickets 0065, 0400), per sample, per pixel or per element of a set.
   */
  perSample?: boolean;
  /**
   * For a `number`: what an undefined value means (D38 §2, R2; ticket
   * 0520), one that is not real, `NaN` or infinite. `not-drawn`: the
   * sample, or the whole drawing, is not drawn. `unset`: as if the
   * property were not written, so the cascade's next value applies.
   */
  undefined?: 'not-drawn' | 'unset';
  /**
   * The value used when nothing sets one. Absent: the property is not
   * set and the drawing says what that means, or `defaultRule` says
   * where the default comes from. A color expression (a field's color,
   * D40 C12) is planned by math, not resolved.
   */
  default?: SpecValue;
  /**
   * Where the default is not one value, the rule in words (D47 N6): the
   * theme's (a style color), the style's (a line's color, a text's size,
   * ticket 2050), or another property's. A display property with one
   * keeps `default` as the value drawn with no style.
   */
  defaultRule?: string;
  /**
   * For a point property (ticket 2228): the default on a point a pointer
   * can drag, where `default` (or `defaultRule`'s) is the default on any
   * other. The default reads the point's `draggable`: `point-line-width`'s
   * is `if(draggable, 2, 0)`. Written as data, since `draggable` is known
   * only once the plot has found the drag handles.
   */
  draggableDefault?: SpecValue;
  /** What it does, in the reference's words (Markdown). */
  description: string;
  /**
   * One line, at most 120 characters as text (Markdown): the
   * reference's index row and the editor's tooltip. Absent where
   * `description` is itself that short.
   */
  summary?: string;
  /** D47 N5: what a UI shows for it, within its group: `Intensity`. */
  label: string;
  /** D47 N5: the group a UI shows it under, within its drawing: `Grid`. */
  group: string;
  /**
   * For a display property (ticket 2515): it has an effect only while
   * another property of the same drawing has this value, as a family of
   * a complex field's contours is drawn only under its coordinates. A UI
   * leaves it out otherwise; the schema accepts it either way.
   */
  when?: PropertyCondition;
  /** For a display property: what differs on one renderer kind, by kind. */
  kinds?: Readonly<Record<string, KindVariant>>;
  /**
   * Its values are decided per cell, not listed here (owner, 2026-12-15):
   * `type`'s by the value's meaning (`plot.describe(id).displayTypes`),
   * `axes`' by the names the cell writes. Such an entry is a key of a
   * cell's `display` only, and no renderer reads it, so
   * `DISPLAY_PROPERTIES` leaves it out.
   */
  perCell?: boolean;
}

/**
 * One renderer: what draws a `display.type`, and so which properties a
 * drawing reads. `kind` is `plot.describe(id)`'s drawing kind.
 */
export interface DrawingSpec {
  kind: string;
  /** The `display.type` it draws, whose properties it reads (D47 N2). */
  type: string;
  /** What it is, for people: `explicit curve`. */
  label: string;
  /**
   * The parts it paints besides its body (D58 P1), each named by its
   * stem: `{ part: 'halo', prefix: 'text-halo' }` is `text-halo-width`
   * and `text-halo-color`. A part is declared only once every attribute
   * of `PART_ATTRIBUTES` is a property of the type (a test checks it).
   */
  parts?: readonly PartDeclaration[];
}

/** The specification: the renderers, and every property. */
export interface PropertySpecification {
  drawings: readonly DrawingSpec[];
  properties: readonly PropertySpec[];
}

/** "While `property` is `equals`": when a property has an effect (ticket 2515). */
export interface PropertyCondition {
  /** Another property of the same drawing: `complex-field-coordinates`. */
  property: string;
  /** The value it has when this one applies, its default included. */
  equals: string | number | boolean;
}

/** A text's and a formula's parts: the halo round the glyphs (ticket 2031). */
const TEXT_PARTS: readonly PartDeclaration[] = [{ part: 'halo', prefix: 'text-halo' }];

/**
 * A line's parts (D58 P3): its body, the `line` part named bare, with
 * its halo (ticket 2268), and its heads (ticket 2267). Every line kind
 * declares them; on a curve with no end (an explicit or implicit curve)
 * the heads have no effect (D58's open question 1).
 */
const LINE_PARTS: readonly PartDeclaration[] = [
  { part: 'line', prefix: 'line' },
  { part: 'head', prefix: 'line-head' },
];

/** Every renderer kind, in the order the references list them. */
const DRAWINGS: readonly DrawingSpec[] = [
  { kind: 'explicit2D', type: 'line', label: 'explicit curve', parts: LINE_PARTS },
  { kind: 'implicit2D', type: 'line', label: 'implicit curve', parts: LINE_PARTS },
  // D58 P8 (ticket 2274): the field is its fill, with four families of
  // contours over it, two of them drawn (`complex-field-coordinates`).
  {
    kind: 'complexField',
    type: 'complex-field',
    label: 'complex field',
    parts: ['mag', 'phase', 're', 'im'].map(f => ({
      part: 'contour' as const,
      prefix: `complex-field-${f}-contour`,
    })),
  },
  // Ticket 0074; D47: one `display.type`, `scalar-field` (the old types
  // `heatmap` and `contour`); D58 P9: the field is its fill, `"none"` for
  // its contours alone, with the contours a part over it (ticket 2271).
  {
    kind: 'scalarField',
    type: 'scalar-field',
    label: 'real scalar field',
    parts: [{ part: 'contour', prefix: 'scalar-field-contour' }],
  },
  // A parametric curve, or a family of them (D54 §1, ticket 0076).
  { kind: 'parametric2D', type: 'line', label: 'parametric curve', parts: LINE_PARTS },
  // `line(p, q, …)`, one or a set: points joined in order (D68 L1, ticket 2782).
  { kind: 'polyline', type: 'line', label: 'points joined by `line`', parts: LINE_PARTS },
  // `segment(p, q)`, one or a set (D58 P4, ticket 2267): a line.
  { kind: 'segment', type: 'line', label: 'segment', parts: LINE_PARTS },
  // A point or a point set drawn as points (D54 §1, tickets 0296, 0077).
  // D58 P5: its halo round the whole marker (ticket 2268).
  {
    kind: 'points',
    type: 'point',
    label: 'point',
    parts: [{ part: 'halo', prefix: 'point-halo' }],
  },
  // D58 P6: a shape's outline, with its halo (ticket 2268), and its inside.
  {
    kind: 'circle',
    type: 'circle',
    label: 'circle',
    parts: [
      { part: 'line', prefix: 'circle-line' },
      { part: 'fill', prefix: 'circle-fill' },
    ],
  },
  {
    kind: 'polygon',
    type: 'polygon',
    label: 'polygon',
    parts: [
      { part: 'line', prefix: 'polygon-line' },
      { part: 'fill', prefix: 'polygon-fill' },
    ],
  },
  // D54 §1, D58 P7 (ticket 1356): a region, filled, with its boundary.
  {
    kind: 'region',
    type: 'region',
    label: 'region',
    parts: [
      { part: 'line', prefix: 'region-line' },
      { part: 'fill', prefix: 'region-fill' },
    ],
  },
  // D43 R7 (ticket 1005): a region given by a condition, per pixel.
  {
    kind: 'conditionRegion',
    type: 'region',
    label: 'region given by a condition',
    parts: [
      { part: 'line', prefix: 'region-line' },
      { part: 'fill', prefix: 'region-fill' },
    ],
  },
  // D34's `text(s, p)` (ticket 0466) and D35's `tex(s, p)` (ticket 0472).
  { kind: 'text', type: 'text', label: 'text', parts: TEXT_PARTS },
  { kind: 'tex', type: 'text', label: 'TeX formula', parts: TEXT_PARTS },
  // A shader cell (D31 §5). Its color is the shader's to choose.
  { kind: 'shader', type: 'shader', label: 'shader' },
];

/** The default of a drawing's color that the style's palette gives (ticket 2050). */
const NEXT_COLOR =
  "`themeColor(@cell)`: the theme's `line-colors`, by the cell's position among the cells that draw";

/** The default of a polygon's outline (D68 L4). */
const FOREGROUND = "the theme's `foreground`, read as `@foreground`";

/** The defaults of a text's that the style's labels give (ticket 2050). */
const LABEL_COLOR = "the style's label color (`label-color`)";
const LABEL_SIZE_RULE = "the style's label size (`label-size` × `text-scale`)";
const LABEL_HALO_COLOR =
  "the style's label halo color (`label-halo-color`): the theme's background";

/**
 * A style color whose default is the default theme's (`theme.ts` `THEMES`):
 * a conditional on `colorScheme`, light's and dark's values (D62 T3).
 */
const THEME_RULE = "the default theme's, which follows `@colorScheme`";

// ---- parts (D58 P1) ----

/**
 * D58 P1.5: the parts a drawing paints, each with one fixed set of
 * attributes, the same on every type that has the part. A part's
 * properties are `<prefix>-<attribute>`: `circle-line-width`,
 * `text-halo-color`. A head's `ends` is the prefix itself (`line-head`,
 * `"none"`, `"end"`, `"start"` or `"both"`).
 *
 * A contour also has properties for where its lines fall (a step,
 * levels, a spacing); they differ by type, so they are not a template's.
 *
 * `DRAWINGS` declares which parts each type has (`DrawingSpec.parts`), and
 * the specification's test checks that every declared part has every
 * attribute here.
 */
export const PART_ATTRIBUTES = {
  line: ['color', 'width', 'opacity', 'dash', 'dash-scale', 'halo-width', 'halo-color'],
  fill: ['color', 'opacity'],
  contour: ['color', 'width', 'opacity', 'halo-width', 'halo-color'],
  halo: ['width', 'color'],
  head: ['ends', 'size'],
} as const;

/** A part of D58 P1.3: `line`, `fill`, `contour`, `halo`, `head`. */
export type PartName = keyof typeof PART_ATTRIBUTES;

/** An attribute of a part: `width` of a `line`, `ends` of a `head`. */
export type PartAttribute<P extends PartName = PartName> = (typeof PART_ATTRIBUTES)[P][number];

/** A part a drawing type has, and the stem of its names. */
export interface PartDeclaration {
  part: PartName;
  /**
   * The stem its names share: `line` for a line's body, `circle-line`,
   * `circle-fill`, `text-halo`, `line-head`, `complex-field-mag-contour`.
   */
  prefix: string;
}

/** The property an attribute of a part is: `<prefix>-<attribute>`, or `<prefix>` for a head's ends. */
export function partPropertyName(prefix: string, attribute: PartAttribute): string {
  return attribute === 'ends' ? prefix : `${prefix}-${attribute}`;
}

/** Every property a declared part has, in `PART_ATTRIBUTES`' order. */
export function partPropertyNames(declaration: PartDeclaration): string[] {
  const attributes: readonly PartAttribute[] = PART_ATTRIBUTES[declaration.part];
  return attributes.map(a => partPropertyName(declaration.prefix, a));
}

/** What one attribute of a part changes from its template: its prose, a default, a kind's variant. */
export type AttributeOverride = Partial<Omit<PropertySpec, 'name' | 'scope' | 'drawing' | 'type'>>;

/**
 * What a part's template is given. The template fixes each attribute's
 * name, type, range, keywords and how an undefined value is read; the
 * options say where the part is and how it reads, and an override
 * changes one attribute's entry (a key set to `undefined` removes it).
 */
export interface PartOptions<A extends PartAttribute> {
  /** The `display.type` the part belongs to: `line`, `circle`. */
  drawing: string;
  /** The stem of its names (`PartDeclaration.prefix`). */
  prefix: string;
  /** The group a UI shows its entries under (D47 N5): `Line`, `Outline`, `Halo`. */
  group: string;
  /** What it paints, in the reference's words: `the curve`, `the circle's outline`. */
  what: string;
  /** One element of a set, for a property that varies per element: `circle`, `segment`. */
  member?: string;
  /**
   * D58 P2.5: whether its color, width and opacity may vary over the
   * drawing (along a curve, per pixel, per element of a set). One flag
   * for all three, so what the color may read the others may too.
   */
  perSample?: boolean;
  /** For a `line`'s dash: how its pattern runs on this drawing, one or two sentences. */
  dashNote?: string;
  /**
   * The attributes to write, in this order; every attribute of the part
   * by default. A part that is not yet complete lists those it has, and
   * `DRAWINGS` does not declare it until it is.
   */
  only?: readonly A[];
  /** Per attribute, what differs from the template. */
  attributes?: { readonly [K in A]?: AttributeOverride };
}

/** The order of an entry's keys, so a generated entry reads as a written one does. */
const KEY_ORDER: readonly (keyof PropertySpec)[] = [
  'name',
  'scope',
  'drawing',
  'except',
  'type',
  'min',
  'max',
  'integer',
  'slider',
  'step',
  'list',
  'values',
  'keywords',
  'expression',
  'perSample',
  'undefined',
  'default',
  'defaultRule',
  'draggableDefault',
  'summary',
  'description',
  'label',
  'group',
  'when',
  'kinds',
  'perCell',
];

/** `spec` with its keys in `KEY_ORDER` and those set to `undefined` left out. */
function canonical(spec: PropertySpec): PropertySpec {
  const known = new Set<string>(KEY_ORDER);
  const extra = Object.keys(spec).filter(k => !known.has(k));
  if (extra.length > 0) throw new Error(`${spec.name}: unknown keys ${extra.join(', ')}`);
  const out: Record<string, unknown> = {};
  for (const k of KEY_ORDER) if (spec[k] !== undefined) out[k] = spec[k];
  return out as unknown as PropertySpec;
}

/** A part's entries: each attribute's template with its override. */
function partEntries<A extends PartAttribute>(
  o: PartOptions<A>,
  all: readonly A[],
  make: (attribute: A) => PropertySpec
): PropertySpec[] {
  return (o.only ?? all).map(a => canonical({ ...make(a), ...o.attributes?.[a] }));
}

/** The fields every attribute's entry starts with. */
function named(o: PartOptions<PartAttribute>, attribute: PartAttribute, label: string) {
  return {
    name: partPropertyName(o.prefix, attribute),
    scope: 'display' as const,
    drawing: o.drawing,
    label,
    group: o.group,
  };
}

/** Where a varying value is read per sample, and an undefined one inherits. */
const varying = (o: PartOptions<PartAttribute>) =>
  o.perSample ? { perSample: true, undefined: 'unset' as const } : {};

/** The halo color's default (D58 P3): the theme's background, as a label's. */
const HALO_COLOR_RULE = "the style's label halo color (`label-halo-color`), the theme's background";

function colorAttribute(
  o: PartOptions<PartAttribute>,
  defaults: { default: SpecValue; defaultRule?: string }
): PropertySpec {
  return {
    ...named(o, 'color', 'Color'),
    type: 'color',
    expression: true,
    ...varying(o),
    ...defaults,
    description: o.perSample
      ? `Color of ${o.what}: a CSS color, or a color expression, which may vary over the drawing.`
      : `Color of ${o.what}: a CSS color, or a color expression that is one color, which may read a slider.`,
  };
}

function widthAttribute(o: PartOptions<PartAttribute>, value: number): PropertySpec {
  return {
    ...named(o, 'width', 'Width'),
    type: 'number',
    min: 0,
    slider: [0, 10],
    expression: true,
    ...(o.perSample ? { perSample: true } : {}),
    undefined: 'not-drawn',
    default: value,
    description: `Width of ${o.what} in CSS pixels, constant under zoom; 0 for none.`,
  };
}

function opacityAttribute(o: PartOptions<PartAttribute>, value: number): PropertySpec {
  return {
    ...named(o, 'opacity', 'Opacity'),
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    ...(o.perSample ? { perSample: true } : {}),
    undefined: 'unset',
    default: value,
    description: `Opacity of ${o.what}, from 0 (none) to 1; it multiplies the alpha of its color.`,
  };
}

/**
 * `<prefix>-dash` (ticket 0671) on a part drawn with lines: `line-dash`,
 * or `<type>-line-dash` on a shape's outline (D47); `what` names the line
 * and `width` is the name its patterns are scaled by.
 */
function dashDescription(width: string, what: string, note: string): string {
  return `How ${what} is dashed: \`"solid"\`, \`"dashed"\` or \`"dotted"\` (patterns scaled by \`${width}\`), or a list of lengths in CSS pixels, dash then gap (\`[6, 4]\`; an odd list repeats), constant under zoom. Each length is what shows: a dash's round ends lie inside it. ${note}`;
}

function dashAttribute(o: PartOptions<PartAttribute>): PropertySpec {
  return {
    ...named(o, 'dash', 'Dash'),
    type: 'dash',
    keywords: DASH_KEYWORDS,
    default: 'solid',
    summary: `How ${o.what} is dashed: \`"solid"\`, \`"dashed"\`, \`"dotted"\`, or dash and gap lengths in CSS pixels.`,
    description: dashDescription(
      partPropertyName(o.prefix, 'width'),
      o.what,
      o.dashNote ?? 'The pattern runs on along the line.'
    ),
  };
}

/**
 * `<prefix>-dash-scale` (ticket 0710): one pattern, the part's
 * `<prefix>-dash`, at a scale that may vary per element, so a set mixes
 * solid (0) and dashed members.
 */
function dashScaleAttribute(o: PartOptions<PartAttribute>): PropertySpec {
  const member = o.member ?? 'member';
  return {
    ...named(o, 'dash-scale', 'Dash scale'),
    type: 'number',
    min: 0,
    slider: [0, 4],
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: 1,
    summary: `Multiplies the lengths of the dash pattern, 0 for solid; it may vary per ${member} of a set.`,
    description: `Multiplies the lengths of the \`${partPropertyName(o.prefix, 'dash')}\` pattern; 0 draws it solid. On a set an expression may vary per ${member}, in the set's names: \`"k % 2"\` dashes every other ${member} and draws the rest solid. Where it is undefined the inherited scale applies.`,
  };
}

function haloWidthAttribute(
  o: PartOptions<PartAttribute>,
  attribute: 'width' | 'halo-width',
  label: string
): PropertySpec {
  return {
    ...named(o, attribute, label),
    type: 'number',
    min: 0,
    slider: [0, 8],
    expression: true,
    undefined: 'unset',
    default: 0,
    description: `Width in CSS pixels of a halo round ${o.what}, drawn under it to keep it legible; 0 for none.`,
  };
}

function haloColorAttribute(
  o: PartOptions<PartAttribute>,
  attribute: 'color' | 'halo-color',
  label: string
): PropertySpec {
  return {
    ...named(o, attribute, label),
    type: 'color',
    expression: true,
    default: '#ffffff',
    defaultRule: HALO_COLOR_RULE,
    description: `Color of the halo round ${o.what}; the theme's background by default.`,
  };
}

/**
 * D58 P1.5's `line`: an outline, a border or a line's body (`prefix`
 * `line`). Palette color, width 2, solid, no halo.
 */
export function linePart(o: PartOptions<PartAttribute<'line'>>): PropertySpec[] {
  return partEntries(o, PART_ATTRIBUTES.line, a => {
    switch (a) {
      case 'color':
        return colorAttribute(o, { default: '#1f77b4', defaultRule: NEXT_COLOR });
      case 'width':
        return widthAttribute(o, 2);
      case 'opacity':
        return opacityAttribute(o, 1);
      case 'dash':
        return dashAttribute(o);
      case 'dash-scale':
        return dashScaleAttribute(o);
      case 'halo-width':
        return haloWidthAttribute(o, a, 'Halo width');
      case 'halo-color':
        return haloColorAttribute(o, a, 'Halo color');
    }
  });
}

/** D58 P1.5's `fill`: a shape's or a region's inside, a field's body. Palette color, opaque. */
export function fillPart(o: PartOptions<PartAttribute<'fill'>>): PropertySpec[] {
  return partEntries(o, PART_ATTRIBUTES.fill, a =>
    a === 'color'
      ? colorAttribute(o, { default: '#1f77b4', defaultRule: NEXT_COLOR })
      : opacityAttribute(o, 1)
  );
}

/**
 * D58 P1.5's `contour`: lines a field draws over its fill, computed per
 * pixel, so with no dash. Black, width 1, no halo; where the lines fall
 * is the type's own.
 */
export function contourPart(o: PartOptions<PartAttribute<'contour'>>): PropertySpec[] {
  return partEntries(o, PART_ATTRIBUTES.contour, a => {
    switch (a) {
      case 'color':
        return colorAttribute(o, { default: '#000000' });
      case 'width':
        return widthAttribute(o, 1);
      case 'opacity':
        return opacityAttribute(o, 1);
      case 'halo-width':
        return haloWidthAttribute(o, a, 'Halo width');
      case 'halo-color':
        return haloColorAttribute(o, a, 'Halo color');
    }
  });
}

/** D58 P1.5's `halo`: round a whole drawing that has no line part of its own (a text, a marker). */
export function haloPart(o: PartOptions<PartAttribute<'halo'>>): PropertySpec[] {
  return partEntries(o, PART_ATTRIBUTES.halo, a =>
    a === 'width' ? haloWidthAttribute(o, a, 'Width') : haloColorAttribute(o, a, 'Color')
  );
}

/** Where a head may be (D58 P3). */
const HEAD_ENDS = ['end', 'start', 'both', 'none'] as const;

/** D58 P1.5's `head`: at a line's ends, in the line's color and opacity. None by default, 10 px. */
export function headPart(o: PartOptions<PartAttribute<'head'>>): PropertySpec[] {
  return partEntries(o, PART_ATTRIBUTES.head, a =>
    a === 'ends'
      ? {
          ...named(o, a, 'Placement'),
          type: 'enum',
          values: HEAD_ENDS,
          default: 'none',
          description: `Which ends of ${o.what} have a head: \`end\`, \`start\`, \`both\` or \`none\`.`,
        }
      : {
          ...named(o, a, 'Size'),
          type: 'number',
          min: 0,
          slider: [0, 40],
          expression: true,
          ...varying(o),
          default: 10,
          description:
            'Length of a head in CSS pixels, constant under zoom; its width is 0.8 of that.',
        }
  );
}

/**
 * A text's or a formula's halo (ticket 2031): an outline round the
 * glyphs under every glyph's fill, as the style's label halo
 * (`style`'s `label-halo-`). The style's halo color is the theme's
 * default (`themeDisplayDefaults`); the width is not, so a style that
 * haloes its tick labels moves no drawing.
 */
function haloWidthDescription(what: string): string {
  return `Width in CSS pixels of an outline drawn round ${what}'s glyphs, under them, to keep it legible over the data, as the style's \`label-halo-width\` does for tick labels. Its default color is the theme's background, so on empty background it does not show; \`0\` for none. Constant under zoom.`;
}
function haloColorDescription(what: string): string {
  return `Color of the outline \`text-halo-width\` draws; the style's \`label-halo-color\` (the theme's background) by default, drawn as it is written. \`text-opacity\` fades it with ${what}. It also takes a color expression that is one color, which may read a slider (\`"oklch(0.7, 0.15, 360 * a)"\`).`;
}

/**
 * A halo's prose (D58 P3, ticket 2268): `what` is the paint it is round
 * (`the line`, `the circle's outline`), `opacity` the property that
 * fades it, and `member` the element of a set its width may vary per,
 * or with `along` what it may read along a curve (ticket 2310).
 */
function haloWidthText(
  what: string,
  color: string,
  opacity: string,
  member?: string,
  along?: string
): AttributeOverride {
  const per = along
    ? ` An expression may vary along the curve, ${along}, and is interpolated between samples; where it is undefined or negative the inherited width applies.`
    : member
      ? ` On a set an expression may vary per ${member}, in the set's names; where it is undefined the inherited width applies.`
      : ' One number for the drawing, or an expression of sliders.';
  return {
    summary: `Width in CSS pixels of a halo round ${what}, in \`${color}\`; 0 for none.`,
    description: `Width in CSS pixels of a halo round ${what}, drawn under the cell's drawings in \`${color}\` so that it stands off what lies beneath, constant under zoom; 0, the default, for none. A cell's halos are drawn together and never cover its own drawings, so where they overlap they neither darken each other nor break a line; they do cover the cells drawn beneath. The halo fades with \`${opacity}\`.${per}`,
  };
}

function haloColorText(what: string, width: string): AttributeOverride {
  return {
    summary: `Color of the halo \`${width}\` draws round ${what}; the theme's background by default.`,
    description: `Color of the halo \`${width}\` draws round ${what}; the style's label halo color (\`label-halo-color\`), the theme's background, by default. Its alpha is the halo's strength: \`"#ffffff80"\` lets half of what lies beneath show through. A CSS color, or a color expression that is one color, which may read a slider.`,
  };
}

// ---- line ----

const STROKE_CONSTANT = 'It is one of these words, not an expression: the line is built with it.';

const LINE_DASH_NOTE = 'The pattern runs on along the line and starts again after a break.';

// A line's body is its `line` part, named bare (D58 P1.2), with its
// halo (ticket 2268): one width per cell, per segment on a set of them.
const LINE: readonly PropertySpec[] = [
  ...linePart({
    drawing: 'line',
    prefix: 'line',
    group: 'Line',
    what: 'the curve',
    member: 'curve',
    perSample: true,
    dashNote: LINE_DASH_NOTE,
    only: ['color', 'width', 'dash', 'dash-scale', 'opacity', 'halo-width', 'halo-color'],
    attributes: {
      'halo-width': {
        // Ticket 2310: it varies along the curve, where the width does.
        perSample: true,
        ...haloWidthText(
          'the line, on each side',
          'line-halo-color',
          'line-opacity',
          undefined,
          'in the curve\'s variable and in its value there (`"4 * exp(-x^2)"` on `y = f(x)`, or `@value`)'
        ),
        kinds: {
          implicit2D: {
            description: haloWidthText(
              'the line, on each side',
              'line-halo-color',
              'line-opacity',
              undefined,
              'in the plane\'s two variables (`"1 + y^2"`)'
            ).description,
          },
          parametric2D: {
            description: haloWidthText(
              'the line, on each side',
              'line-halo-color',
              'line-opacity',
              undefined,
              'in the curve\'s parameters (`"1 + t/4"`), and on a family in its stepped parameters too'
            ).description,
          },
          polyline: {
            description: haloWidthText(
              'the line and its heads, on each side',
              'line-halo-color',
              'line-opacity',
              undefined,
              'per line of a set of lines, in the set\'s names (`"1 + k / 4"`)'
            ).description,
          },
          segment: {
            perSample: true,
            description: haloWidthText(
              'the segment and its heads, on each side',
              'line-halo-color',
              'line-opacity',
              'segment'
            ).description,
          },
        },
      },
      'halo-color': haloColorText('the line', 'line-halo-width'),
      color: {
        // Ticket 1315 (D40 C6, C11).
        summary: 'Line color: a CSS color, or a color expression that may vary along the curve.',
        description:
          "Line color: a CSS color, or a color expression. An expression may vary along the curve, in the curve's variable and in its value there (`y` on `y = f(x)`, or `@value`): `\"colormap(normalize(y), 'viridis')\"` colors it by height, with `normalize` fitted to the part of the curve in view (held while the view moves, refitted once it stops), and `centered(y)` puts 0 at the map's middle. Between two samples the color is interpolated. Where the expression is undefined the line takes the inherited color (the plot's `line-color`, else the default). An expression that is one color (`\"oklch(0.7, 0.15, 360 * a)\"`) colors the whole curve, and a slider it reads re-colors it without resampling.",
        kinds: {
          implicit2D: {
            // An implicit curve does not take the palette (`theme.ts` `PALETTE`).
            defaultRule: null,
            description:
              'Line color: a CSS color, or a color expression. An expression may vary along the curve, in the plane\'s two variables (`"colormap(normalize(atan2(y, x)), \'viridis\')"`); `normalize` and `centered` are fitted over the whole curve. An implicit curve has no `@value`. Between two samples the color is interpolated. Where the expression is undefined the line takes the inherited color (the plot\'s `line-color`, else the default). An expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`) colors the whole curve.',
          },
          parametric2D: {
            description:
              'Line color: a CSS color, or a color expression. An expression may vary along the curve, in the curve\'s parameters (`"colormap(normalize(t, 0, 2 * pi), \'sinebow\')"`), and on a family in its stepped parameters too; `normalize` and `centered` with no range are fitted over the whole curve or family. A parametric curve has no `@value`. Between two samples the color is interpolated. Where the expression is undefined the line takes the inherited color (the plot\'s `line-color`, else the default). An expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`) colors the whole curve.',
          },
          polyline: {
            // Ticket 2064 (D40 C6, C11).
            description:
              'Line color: a CSS color, or a color expression. On a set of lines an expression may vary per line, in the set\'s names (`"colormap(normalize(k), \'sinebow\')"`); one call of `line` has one color. `normalize` and `centered` with no range are fitted over the whole set. Where it is undefined the line takes the inherited color (the plot\'s `line-color`, else the default). An expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`) colors the whole line.',
          },
          segment: {
            // Ticket 2267 (D58 P4), as a shape's outline color.
            description:
              'Color of the segment and its heads: a CSS color, or a color expression. On a set of segments an expression may vary per segment, in the set\'s names (`"colormap(normalize(k), \'viridis\')"`), and `normalize` and `centered` with no range are fitted over the whole set. Where it is undefined the segment takes the inherited color (the plot\'s `line-color`, else the default). An expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`) colors every segment.',
          },
        },
      },
      width: {
        summary: 'Line width in CSS pixels; an expression may vary along the curve.',
        description:
          "Line width in CSS pixels. An expression may vary along the curve, in the curve's variable (`1 + x^2`) and in its value there (`1 + abs(y)` on `y = f(x)`); where it is negative or undefined the curve is not drawn.",
        kinds: {
          implicit2D: {
            description:
              "Line width in CSS pixels. An expression may vary along the curve, in the plane's two variables (`1 + y^2`); where it is negative or undefined the curve is not drawn.",
          },
          parametric2D: {
            // Ticket 0900.
            description:
              "Line width in CSS pixels. An expression may vary along the curve, in the curve's parameters (`1 + t/4`); where it is negative or undefined the curve is not drawn.",
          },
          polyline: {
            // Ticket 2266 (D58 P2.5): it varies where the color does.
            description:
              'Line width in CSS pixels. On a set of lines an expression may vary per line, in the set\'s names (`"1 + k / 4"`); where it is negative or undefined that line is not drawn.',
          },
          segment: {
            description:
              "Width of the segment in CSS pixels, constant under zoom; 0 draws only its heads. On a set of segments an expression may vary per segment, in the set's names; where it is undefined or negative that segment is not drawn.",
          },
        },
      },
      dash: {
        kinds: {
          polyline: {
            description: dashDescription('line-width', 'the line', LINE_DASH_NOTE),
          },
          segment: {
            description: dashDescription(
              'line-width',
              'the segment',
              "The pattern starts at the segment's first point, and its ends stay square. On a set, `line-dash-scale` varies it per segment."
            ),
          },
        },
      },
      'dash-scale': {
        // Ticket 2266 (D58 P3): new on a line, as a shape's outline has it.
        description:
          'Multiplies the lengths of the `line-dash` pattern; 0 draws it solid. An expression may vary along the curve, in what `line-color` may read, and on a set or a family of curves per curve, in its names: `"k % 2"` dashes every other curve and draws the rest solid. Where it is undefined the inherited scale applies. A slider it reads rescales the pattern without resampling where the expression is one number.',
        kinds: {
          segment: {
            description:
              'Multiplies the lengths of the `line-dash` pattern; 0 draws it solid. On a set of segments an expression may vary per segment, in the set\'s names: `"k % 2"` dashes every other segment and draws the rest solid. Where it is undefined the inherited scale applies.',
          },
        },
      },
      opacity: {
        // Ticket 2132: every drawing type has an opacity (owner, 2026-12-15).
        // Ticket 2266 (D58 P2.5, P3): it varies where the color does.
        undefined: 'not-drawn',
        summary: 'Opacity of the line, from 0 to 1; an expression may vary along the curve.',
        description:
          'Opacity of the line, from 0 (transparent) to 1; above 1 is 1. It multiplies the alpha of the line\'s color, a color expression\'s included. An expression may vary along the curve, in the curve\'s variable and in its value there (`"exp(-x^2)"` on `y = f(x)`, or `@value`), and is interpolated between samples; where it is undefined that stretch is not drawn. An expression that is one number may read sliders (`"1 - a"`): a move fades the line without resampling it.',
        kinds: {
          implicit2D: {
            description:
              'Opacity of the line, from 0 (transparent) to 1; above 1 is 1. It multiplies the alpha of the line\'s color. An expression may vary along the curve, in the plane\'s two variables (`"abs(x)"`), and is interpolated between vertices; where it is undefined that stretch is not drawn. An expression that is one number may read sliders (`"1 - a"`): a move fades the line without contouring it again.',
          },
          parametric2D: {
            description:
              'Opacity of the line, from 0 (transparent) to 1; above 1 is 1. It multiplies the alpha of the line\'s color. An expression may vary along the curve, in the curve\'s parameters (`"t / 6"`), and on a family in its stepped parameters too; it is interpolated between samples, and where it is undefined that stretch is not drawn. An expression that is one number may read sliders (`"1 - a"`): a move fades the line without resampling it.',
          },
          polyline: {
            description:
              'Opacity of the line, from 0 (transparent) to 1; above 1 is 1. On a set of lines an expression may vary per line, in the set\'s names (`"k / 5"`); where it is undefined that line is not drawn. An expression that is one number may read sliders (`"1 - a"`).',
          },
          segment: {
            // As a shape's (ticket 0581): an undefined opacity is inherited.
            undefined: 'unset',
            description:
              'Opacity of the segment and its heads, from 0 (transparent) to 1. On a set of segments an expression may vary per segment (`k/5`); where it is undefined the inherited opacity applies.',
          },
        },
      },
    },
  }),
  // Ticket 2379: a line's own, not its part's: a shape's outline has no
  // ends and its corners are round.
  {
    name: 'line-join',
    scope: 'display',
    drawing: 'line',
    type: 'enum',
    values: ['round', 'miter', 'bevel'],
    default: 'round',
    summary:
      'How the corners of the line are drawn: `round`, `miter` (sharp) or `bevel` (cut off).',
    description: `How the corners of the line are drawn: \`round\`, \`miter\` (the edges run on until they meet) or \`bevel\` (the corner cut straight across). It shows where the line turns sharply, as a \`line\` through points does. ${STROKE_CONSTANT}`,
    label: 'Join',
    group: 'Line',
    kinds: {
      segment: { description: 'No effect on a segment: it has no corners.' },
    },
  },
  {
    name: 'line-cap',
    scope: 'display',
    drawing: 'line',
    type: 'enum',
    values: ['round', 'butt', 'square'],
    default: 'round',
    summary: 'How the ends of the line and of its dashes are drawn: `round`, `butt` or `square`.',
    description: `How the ends of the line are drawn: \`round\`, \`butt\` (flat, at the last point) or \`square\` (flat, half the line's width past it). With \`butt\` or \`square\` the ends of its dashes are flat too, each dash as long as before. ${STROKE_CONSTANT}`,
    label: 'Cap',
    group: 'Line',
  },
  {
    name: 'line-miter-limit',
    scope: 'display',
    drawing: 'line',
    type: 'number',
    min: 1,
    slider: [1, 20],
    expression: true,
    undefined: 'unset',
    default: 4,
    summary: 'The longest `miter` corner, in line widths; a sharper corner is beveled.',
    description:
      'With `"line-join": "miter"`, the longest a corner may be from its inside to its tip, in line widths; a corner so sharp that it would be longer is drawn as a `bevel`. 4 keeps the corners wider than 29°. An expression may read sliders. It has no effect with another join.',
    label: 'Miter limit',
    group: 'Line',
    when: { property: 'line-join', equals: 'miter' },
    kinds: {
      segment: { description: 'No effect on a segment, which has no join to limit.' },
    },
  },
  // D58 P3 (ticket 2267): heads at the ends a line has.
  ...headPart({
    drawing: 'line',
    prefix: 'line-head',
    group: 'Heads',
    what: 'the line',
    member: 'segment',
    perSample: true,
    attributes: {
      ends: {
        summary:
          'Which ends of the line have a head: `end`, `start`, `both` or `none`. A curve with no end takes none.',
        description:
          "Which ends of the line have a head, drawn in the line's color and opacity and pointing along the line where it ends: `end`, `start`, `both` or `none`. A segment ends at its second point and starts at its first; points joined in order end at the last point; a parametric curve ends where its interval does. On a set or a family each member has its own heads. A curve with no end has none: on an explicit curve `y = f(x)`, which runs off the view, on an implicit curve, and on a curve that closes (its ends meet, as a full circle's do) it has no effect.",
        kinds: {
          explicit2D: {
            description:
              'No effect on an explicit curve `y = f(x)`: it runs off the view, so it has no end to draw a head at. A segment, points joined in order and a parametric curve take heads: `end`, `start`, `both` or `none`.',
          },
          implicit2D: {
            description:
              'No effect on an implicit curve: it has no start or end. A segment, points joined in order and a parametric curve take heads: `end`, `start`, `both` or `none`.',
          },
          parametric2D: {
            description:
              'Which ends of the curve have a head, drawn in its color and opacity there and pointing along it: `end` (where its interval ends), `start`, `both` or `none`. Each curve of a family, and each trajectory, has its own; where the curve breaks (a stretch where it is undefined, or left out by `omit`) each piece has its own. A curve that closes, its ends meeting, has none.',
          },
          polyline: {
            description:
              'Which ends of the line have a head, drawn in its color and opacity there and pointing along it: `end` (at the last point), `start` (at the first), `both` or `none`. Where the line breaks at a point left out, each piece has its own.',
          },
          segment: {
            description:
              'Which ends of the segment have a head, in its color and opacity: `end` (at its second point, `q` of `segment(p, q)`), `start` (at its first), `both` or `none`. An arrow is a segment with `"line-head": "end"`.',
          },
        },
      },
      size: {
        summary: 'Length of a head in CSS pixels, constant under zoom; its width is 0.8 of that.',
        description:
          "Length of a head in CSS pixels, constant under zoom (its width is 0.8 of that). A line shorter on screen than its heads draws them scaled down to fit. On a set an expression may vary per member, in the set's names; where it is undefined the inherited size applies.",
        // A curve with no end has no head to size.
        kinds: { explicit2D: { perSample: false }, implicit2D: { perSample: false } },
      },
    },
  }),
];

// ---- complex-field ----

/**
 * D58 P8 (ticket 2274): a complex field's four families of contours, in
 * the order the shader numbers them. `complex-field-coordinates` picks
 * two: `mag` and `phase` when polar, `re` and `im` when Cartesian.
 */
export const COMPLEX_FIELD_FAMILIES = ['mag', 'phase', 're', 'im'] as const;
/** A family of a complex field's contours. */
export type ComplexFieldFamily = (typeof COMPLEX_FIELD_FAMILIES)[number];
const COMPLEX_FAMILIES = COMPLEX_FIELD_FAMILIES;
/** The most octaves `complex-field-octave-count` blends: the shader's loop bound. */
export const COMPLEX_FIELD_MAX_OCTAVES = 8;
/** `complex-field-octave-count`'s default (D58 P8). */
export const COMPLEX_FIELD_OCTAVE_COUNT = 5;
/** A family's `-contour-opacity` default (D58 P8): faint lines over the fill. */
export const COMPLEX_FIELD_CONTOUR_OPACITY = 0.2;

/** What each family's lines are lines of, and its heading (D47 N5). */
const FAMILY_WORDS: Readonly<
  Record<ComplexFieldFamily, { lines: string; group: string; label: string }>
> = {
  mag: {
    lines: 'constant modulus |w|, evenly spaced in log |w|',
    group: 'Modulus contours',
    label: 'Modulus spacing',
  },
  phase: {
    lines: 'constant argument arg w',
    group: 'Argument contours',
    label: 'Argument spacing',
  },
  re: { lines: 'constant real part re w', group: 'Real contours', label: 'Real spacing' },
  im: {
    lines: 'constant imaginary part im w',
    group: 'Imaginary contours',
    label: 'Imaginary spacing',
  },
};

/**
 * One family's properties (D58 P8): where its lines fall on screen
 * (`-contour-spacing`), then the contour part's paint, which may vary per
 * pixel (P2.5).
 */
function complexFamily(f: ComplexFieldFamily): PropertySpec[] {
  const prefix = `complex-field-${f}-contour`;
  const words = FAMILY_WORDS[f];
  const coordinates = f === 'mag' || f === 'phase' ? '`polar`' : '`cartesian`';
  const short = words.lines.split(',')[0];
  const drawn = `${words.group} are drawn only when \`complex-field-coordinates\` is ${coordinates}.`;
  // Ticket 2515: the same, as data, on the family's spacing and its part.
  const when: PropertyCondition = {
    property: 'complex-field-coordinates',
    equals: f === 'mag' || f === 'phase' ? 'polar' : 'cartesian',
  };
  return [
    {
      name: `${prefix}-spacing`,
      scope: 'display',
      drawing: 'complex-field',
      type: 'number',
      min: 1,
      slider: [1, 100],
      expression: true,
      undefined: 'unset',
      default: 2,
      summary: `The least distance on screen between the finest lines of ${short}, in CSS pixels.`,
      description: `The least distance on screen between the finest lines of ${words.lines}, in CSS pixels. The finest octave fades in where its lines are this far apart, and is at full strength where they are \`complex-field-octave-steps\` times as far, where the next finer one starts; nothing finer is drawn. \`complex-field-octave-count\` adds coarser octaves. Larger is sparser. ${drawn}`,
      label: words.label,
      group: 'Contours',
      when,
    },
    ...contourPart({
      drawing: 'complex-field',
      prefix,
      group: words.group,
      what: `the lines of ${short}`,
      perSample: true,
      attributes: {
        color: {
          summary: `Color of the lines of ${short}: a CSS color, or a color expression, which may vary per pixel.`,
          description: `Color of the lines of ${words.lines}: a CSS color, or a color expression, which may vary over the plane in its two variables and \`value\`. Black by default, over a fill and with none alike. Where the expression is undefined the inherited color applies. ${drawn}`,
        },
        width: {
          summary: `Width of the lines of ${short} in CSS pixels; 0 for none. It may vary over the plane.`,
          description: `Width of the lines of ${short} in CSS pixels, constant under zoom; 0 for none. An expression may vary over the plane, in its two variables and \`value\`; where it is undefined no line is drawn there. ${drawn}`,
        },
        opacity: {
          default: COMPLEX_FIELD_CONTOUR_OPACITY,
          summary: `Opacity of the lines of ${short}, from 0 (none) to 1; ${COMPLEX_FIELD_CONTOUR_OPACITY} by default.`,
          description: `Opacity of the lines of ${words.lines}, from 0 to 1, over the fill: \`complex-field-opacity\` then fades fill and lines together. ${COMPLEX_FIELD_CONTOUR_OPACITY} by default, a light texture over the fill; with \`"complex-field-color": "none"\` a picture of lines alone writes it, and the color. 0 draws none of this family, and as a number 0 builds none of its line code. An expression may vary over the plane, in its two variables and \`value\`; where it is undefined the inherited opacity applies. It multiplies the alpha of the family's color. ${drawn}`,
        },
        'halo-width': {
          summary: `Width in CSS pixels of a halo on each side of the lines of ${short}; 0 for none.`,
          description: `Width in CSS pixels of a halo on each side of the lines of ${short}, drawn under them over the fill or with none, so they read over whatever lies below; 0 for none. It fades with the family's opacity. ${drawn}`,
        },
      },
    }).map(entry => ({ ...entry, when })),
  ];
}

/**
 * A field's shading (D58 P8, P9; ticket 2273): bands that move the
 * fill's Oklab lightness, keeping its hue, at a strength (0 none, 0.5
 * the complex field's default, no upper limit) and with a profile
 * exponent. The same two entries on the complex and the scalar field.
 */
function shadingPart(o: {
  drawing: 'complex-field' | 'scalar-field';
  default: number;
  exponent: number;
  fill: string;
  bands: string;
}): PropertySpec[] {
  const d = o.drawing;
  return [
    {
      name: `${d}-shading-strength`,
      scope: 'display',
      drawing: d,
      type: 'number',
      min: 0,
      slider: [0, 2],
      expression: true,
      undefined: 'unset',
      default: o.default,
      summary: `How strongly shading bands lighten and darken the fill: 0 none, 0.5 the ${d === 'complex-field' ? 'default' : "complex field's default"}; no upper limit.`,
      description: `How strongly shading bands lighten and darken ${o.fill}, by moving its Oklab lightness and keeping its hue: 0 draws the bare fill, exactly; 0.5 is the complex field's default; there is no upper limit, since the lightness is clamped, so 1.5 is three times as strong as that. ${o.bands} \`${d}-shading-exponent\` shapes each band. ${o.default === 0 ? 'Off by default. ' : ''}A slider in it builds nothing.`,
      label: 'Strength',
      group: 'Shading',
    },
    {
      name: `${d}-shading-exponent`,
      scope: 'display',
      drawing: d,
      type: 'number',
      min: 0,
      slider: [1, 5],
      expression: true,
      undefined: 'unset',
      default: o.exponent,
      summary: `The profile of the ${d === 'complex-field' ? "plane's" : "field's"} shading bands: 1 a linear ramp across each band, larger concentrates the change at its edges.`,
      description: `The profile of each shading band, above 0: 1 is a linear ramp of lightness across the band, from dark at one edge to light at the other; the default ${o.exponent} keeps the middle of a band near the fill's own color and concentrates the change at its edges; below 1 the change gathers in the middle, and near 0 each band is two flat tones. No effect at \`${d}-shading-strength\` 0. A slider in it builds nothing.`,
      label: 'Exponent',
      group: 'Shading',
    },
  ];
}

const COMPLEX_FIELD: readonly PropertySpec[] = [
  // D58 P8 (ticket 2273): the shading is a strength and an exponent,
  // as the scalar field's (`shadingPart`).
  ...shadingPart({
    drawing: 'complex-field',
    default: 0.5,
    exponent: 2,
    fill: 'whatever fills the plane (the phase coloring, or a `complex-field-color`)',
    bands:
      'They follow `complex-field-coordinates`: polar, bands of the modulus and the argument; Cartesian, of the real and imaginary parts, in the octaves of `complex-field-octave-steps` and `-octave-count`, as the contour lines.',
  }),
  {
    // Ticket 0542, amending D37 §1; D58 P8 (ticket 2274): one choice for
    // the shading and the contours, which picks the two families drawn.
    name: 'complex-field-coordinates',
    scope: 'display',
    drawing: 'complex-field',
    type: 'enum',
    values: ['polar', 'cartesian'],
    // Ticket 2693: a string expression, `if(b, 'cartesian', 'polar')`.
    expression: true,
    default: 'polar',
    summary:
      'What the shading bands and contours follow: `polar` (the `mag` and `phase` families) or `cartesian` (`re` and `im`).',
    description:
      "What the shading bands and the contour lines follow: `polar`, the modulus and the argument, so the families `mag` (lines of constant |w|) and `phase` (constant arg w); `cartesian`, the real and imaginary parts, so the families `re` (constant re w) and `im` (constant im w), which cross at right angles where the value is analytic. Only those two families are drawn; the other two families' properties have no effect. Every family adapts to the zoom: finer lines fade in as you zoom in, so their spacing on screen stays even. The hue is the argument either way. A pair from different coordinates, `re` with `phase`, is two cells.",
    label: 'Coordinates',
    group: 'Contours',
  },
  {
    // D58 P8 (ticket 2274; was `complex-field-grid-steps`, ticket 0507).
    name: 'complex-field-octave-steps',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 2,
    slider: [2, 10],
    step: 1,
    expression: true,
    undefined: 'unset',
    default: 6,
    summary:
      'Steps per octave of the contours and the shading, at least 2: with 2 the lines halve as you zoom in, with 10 decades.',
    description:
      'How many steps each octave of contour lines is divided into, for all four families and the shading bands, floored to a whole number, at least 2. The lines fall at multiples of `complex-field-octave-steps`^k: with 2 they halve as you zoom in, with 10 they come in decades (1, 0.1, 0.01, …). Each finer octave fades in as its lines open up. A slider in it builds nothing.',
    label: 'Octave steps',
    group: 'Contours',
  },
  {
    // D58 P8 (ticket 2274): was a constant.
    name: 'complex-field-octave-count',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 1,
    max: COMPLEX_FIELD_MAX_OCTAVES,
    integer: true,
    expression: true,
    undefined: 'unset',
    default: COMPLEX_FIELD_OCTAVE_COUNT,
    summary: `How many octaves of contour lines and shading bands are blended at once, 1 to ${COMPLEX_FIELD_MAX_OCTAVES}.`,
    description: `How many octaves of contour lines, and of the shading bands, are blended at once, a whole number from 1 to ${COMPLEX_FIELD_MAX_OCTAVES}. More draws the coarser octaves too, each line of a coarser octave stronger than a finer one's; 1 draws one octave at a time, which switches as you zoom. A slider in it builds nothing.`,
    label: 'Octave count',
    group: 'Contours',
  },
  // D58 P8 (ticket 2274): four families of contours, each a contour part
  // with its own spacing. Only the two of `complex-field-coordinates` are
  // drawn.
  ...COMPLEX_FAMILIES.flatMap(f => complexFamily(f)),
  {
    // Ticket 1317 (D40 C2, C12): the fill as a color; ticket 2062: its
    // default is the expression math plans.
    name: 'complex-field-color',
    scope: 'display',
    drawing: 'complex-field',
    type: 'color',
    keywords: ['none'],
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: COMPLEX_FIELD_COLOR,
    summary:
      'What fills the plane: a CSS color, a color expression of `@value` per pixel, or `"none"`; the phase coloring by default.',
    description:
      "What fills the plane under the contour lines: a CSS color (`\"teal\"`, `\"oklch(0.7 0.15 200)\"`), one color for the whole plane, or a color expression computed per pixel, in which `@value` is the field's number there: `\"colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')\"` colors by phase through viridis. `normalize(v)` scales a number to the map by its range over what the view shows: `\"colormap(normalize(log(abs(@value))), 'magma')\"` is fitted on the GPU, at once when a slider moves and once a pan or zoom stops, to the middle 98% where a zero or a pole would stretch it; `normalize(v, lo, hi)` gives the range, and `centered(v)` puts 0 at the map's middle. `\"none\"` draws the contour lines alone, over whatever lies below (write their families' opacity and color: the defaults are faint). When it is not written, the plane is filled by the default, `colormap(fract(arg(@value) / (2 * pi)), @cyclic)`: the phase coloring, the theme's cyclic map (the wheel, in the default theme) by `@value`'s argument, in turns, taken into 0..1 by `fract` (every map holds its end color outside 0..1, a cyclic one too); writing that text out draws the same picture, and a plot-level `complex-field-color` takes the default's place. The shading, the fades and the contours apply over any fill alike. A slider the expression reads moves the colors without building anything, and the color's alpha thins the fill under full-strength lines (`withAlpha(c, a)`; `a` may vary over the plane); where the expression is undefined the pixel is not drawn; `fallback(c, d)` names a color there.",
    label: 'Color',
    group: 'Fill',
  },
  {
    // Ticket 0400.
    name: 'complex-field-opacity',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    perSample: true,
    undefined: 'not-drawn',
    default: 1,
    summary:
      'Opacity of the whole field, fill and contours together, from 0 to 1; an expression may vary over the plane.',
    description:
      "Opacity of the field, from 0 (transparent) to 1: it multiplies the fill and the contour lines over it together. An expression may vary over the plane, in its two variables (`exp(-(x^2 + y^2) / 4)`), computed per pixel in the field's shader; it is clamped to [0, 1].",
    label: 'Opacity',
    group: 'Drawing',
  },
  {
    // D58 P8 (ticket 2275).
    name: 'complex-field-zero-fade-strength',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    undefined: 'unset',
    default: 0.5,
    summary:
      'How strongly the fill darkens towards black near each zero, from 0 (no fade) to 1 (a hard edge).',
    description:
      "How strongly the fill darkens towards black near each zero, from 0 (no fade) to 1 (a hard edge). A zero is found locally, by how far `log|f|` dips below its average on a small circle whose radius `complex-field-fade-extent` sets, so only zeros darken (a region where `|f|` is merely small keeps its color) and the fade does not change as you pan. Lower values make it fainter and more gradual, higher ones stronger and more abrupt; the scale is logarithmic, so 0.25 and 0.75 are three times softer and sharper than the default 0.5. Where a value underflows 32-bit floats the pixel still fades to black, whatever the strength. To darken below a given modulus everywhere instead, write it in the color: `\"interpolateSRGB(colormap(fract(arg(@value) / (2 * pi)), 'wheel'), color('black'), clamp(1 - 2 * abs(@value), 0, 1))\"` darkens below `|f| = 0.5`, with this at 0. A slider in it builds nothing.",
    label: 'Zeros',
    group: 'Fades',
  },
  {
    // D58 P8 (ticket 2275).
    name: 'complex-field-pole-fade-strength',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    undefined: 'unset',
    default: 0.5,
    summary:
      'How strongly the fill lightens towards white near each pole, from 0 (no fade) to 1 (a hard edge).',
    description:
      'How strongly the fill lightens towards white near each pole, from 0 (no fade) to 1 (a hard edge). A pole is found locally as a zero is (see `complex-field-zero-fade-strength`), so a value that is merely large keeps its color. The scale is the same logarithmic one: 0.5 is the default. Where a value overflows 32-bit floats the pixel still fades to white, whatever the strength. A slider in it builds nothing.',
    label: 'Poles',
    group: 'Fades',
  },
  {
    // Ticket 0501.
    name: 'complex-field-fade-extent',
    scope: 'display',
    drawing: 'complex-field',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    undefined: 'unset',
    default: 0.1,
    summary:
      "How far a fade reaches around each zero and pole, as a share of half the view's diagonal.",
    description:
      "How far a fade reaches around each zero and pole, from 0 (no fade near them) to 1: the radius of the circle the fades compare against, as a share of half the view's diagonal (0.1 by default). The halos keep their size on screen as you zoom. Each side's strength is `complex-field-zero-fade-strength` and `complex-field-pole-fade-strength`.",
    label: 'Extent',
    group: 'Fades',
  },
];

// ---- scalar-field ----

// Its color is a color expression (D40; ticket 2070 removed `colormap`,
// `min` and `max`), whose default is the theme's sequential map (D64 M4):
// `default`'s is dark at its low end on a dark page and light on a light one.
const SCALAR_FIELD: readonly PropertySpec[] = [
  {
    // Ticket 1316 (D40 C6, C11), as the complex field's (ticket 1317);
    // ticket 2062: its default is the expression math plans.
    name: 'scalar-field-color',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'color',
    // D58 P9 (ticket 2271): no fill, the contours alone.
    keywords: ['none'],
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: SCALAR_FIELD_COLOR,
    summary:
      'What fills the field: a color expression of `@value`, one color, or `"none"`; by default the theme\'s sequential map.',
    description:
      "What colors the field: a color expression computed per pixel, in which `@value` is the field's number there. `\"colormap(1 - normalize(@value, -1, 1), 'magma')\"` is magma reversed over −1 to 1; `normalize(v)` with no range fits it to what the view shows (on the GPU, at once when a slider moves and once a pan or zoom stops), and `centered(v)` puts 0 at the map's middle. " +
      "When the color is a function of `@value` through one `normalize` or `centered` of `@value` itself, the legend is a bar over that call's range, drawn by the expression, with a tick at each contour line; any other expression (one that also reads `x` or `y`, say) draws no legend. Where the contour lines fall is their own: `scalar-field-contour-step`, `-contour-offset`, `-contour-levels` and `scalar-field-adaptive`. " +
      "A slider the expression reads moves the colors without building anything; the color's alpha multiplies the opacity; where the expression is undefined (`sqrt` of a negative value) the pixel is not drawn, and `fallback(c, color('gray'))` names a color for those pixels. " +
      'A CSS color (`"tomato"`), or an expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`), fills the whole field; it draws no legend. `"none"` draws no fill: the contour lines alone, in `scalar-field-contour-color` (black by default, at `scalar-field-contour-opacity`, so faint on the light theme and unseen on the dark one until a color or an opacity is written); when the contour color is itself a function of `@value` through one `normalize` or `centered`, the legend is a bar of the contour\'s colors over that call\'s range. A plot-level `scalar-field-color` reaches every field that has none of its own. When it is not written, the field is colored by the default, `colormap(normalize(@value))`: the theme\'s sequential map (in the default theme, viridis on a dark page and glacier on a light one) over the range of the field in view, with its legend bar; writing that text out draws the same picture.',
    label: 'Color',
    group: 'Field',
  },
  // D58 P9 (ticket 2273): the shading, as the complex field's, off by
  // default; its bands follow the contours' lattice.
  ...shadingPart({
    drawing: 'scalar-field',
    default: 0,
    exponent: 4,
    fill: 'the fill',
    bands:
      'The bands follow the regular contour lines, one band between neighboring lines: with `scalar-field-adaptive`, in their octaves; with it off, one band a `scalar-field-contour-step`; with step 0, none. The listed `scalar-field-contour-levels` make no bands.',
  }),
  // D58 P9 (ticket 2272): where the contour lines fall. The regular
  // lines are offset + n × step; with `adaptive` also the finer and
  // coarser octaves of that lattice, chosen by zoom; the listed levels
  // are added to them.
  {
    name: 'scalar-field-adaptive',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'boolean',
    default: true,
    summary:
      'Whether the contour lines follow the zoom in octaves of the step (`true`), or are exactly its multiples.',
    description:
      '`true`: the regular contour lines are `scalar-field-contour-offset` + n × `scalar-field-contour-step` × `scalar-field-octave-steps`^k, octave k chosen by zoom so that the finest lines stay at least `scalar-field-contour-spacing` apart on screen, a finer octave fading in as you zoom in and a coarser one as you zoom out; the level at the offset is on a line at every zoom. `false`: they are exactly offset + n × step at every zoom, and where they close up below about 2 CSS px they fade out, as an octave does, so a field zoomed far out is clean, not gray. With `false`, step 1 draws every whole number.',
    label: 'Adaptive',
    group: 'Contours',
  },
  {
    name: 'scalar-field-contour-step',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    min: 0,
    expression: true,
    undefined: 'unset',
    default: 1,
    summary: "The regular contour lines' spacing in the value's units; 0 for none.",
    description:
      "The spacing of the regular contour lines, in the value's units: a line wherever (value − `scalar-field-contour-offset`) is a whole multiple of it, and with `scalar-field-adaptive` also the octaves of that lattice. 0 draws no regular lines, which leaves the listed `scalar-field-contour-levels` alone. It may read a slider.",
    label: 'Step',
    group: 'Contours',
  },
  {
    name: 'scalar-field-contour-offset',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    expression: true,
    undefined: 'unset',
    default: 0,
    summary:
      'Shifts the regular contour lines: one wherever (value − offset) is a multiple of the step.',
    description:
      "Shifts the regular contour lines, in the value's units: a line wherever (value − offset) is a whole multiple of `scalar-field-contour-step`. With step 1, offset 0.5 draws the half-integers. With `scalar-field-adaptive` every octave contains the level at the offset, so that level is on a line at every zoom. It may read a slider.",
    label: 'Offset',
    group: 'Contours',
  },
  {
    name: 'scalar-field-contour-levels',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    // Ticket 2179; D58 P9 (ticket 2272); any length (ticket 2372).
    list: true,
    expression: true,
    undefined: 'unset',
    default: [],
    summary:
      'More contour lines at listed values: an expression that is a list (`"[0]"`, `"[1, a]"`), or a JSON list.',
    description: `More contour lines at listed values, added to the regular ones, never in their place: an expression that is a list of numbers (\`"[0]"\`, \`"[1, a]"\`, a named list \`"L"\`, \`"[ k / 4 : k in 1..3 ]"\`), or a JSON list of numbers (\`[0, 0.5]\`). A slider in it moves its line without building anything. A line is drawn at each value wherever the field reaches it: also where the value only touches it without crossing, as \`(x^2 + y^2 - 1)^2\` touches 0 on the unit circle. For the listed lines alone, set \`"scalar-field-contour-step": 0\`. With \`"scalar-field-color": "none"\` too, they are the lines of the equation \`f = L\` for the cell's value \`f\` and this list \`L\`, the same width and edge given the same color, opacity and halo; only the equation takes a dash. A list may be of any length, and its order does not matter; an empty list adds none.`,
    label: 'Levels',
    group: 'Contours',
  },
  {
    // D37 §3, ticket 0509 (`scalar-field-level-spacing` before D58).
    name: 'scalar-field-contour-spacing',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    min: 1,
    slider: [1, 100],
    expression: true,
    undefined: 'unset',
    default: 2,
    summary:
      'With `adaptive`: the least distance on screen between the finest contour lines, in CSS pixels.',
    description:
      'With `scalar-field-adaptive`: the least distance on screen between the finest contour lines, CSS px. The finest octave fades in where its lines are this far apart, and is at full strength where they are `scalar-field-octave-steps` times as far, where the next finer one starts; nothing finer is drawn. `scalar-field-octave-count` adds coarser octaves. No effect with `adaptive` off.',
    label: 'Spacing',
    group: 'Contours',
    // Ticket 2515: read only by the adaptive contours.
    when: { property: 'scalar-field-adaptive', equals: true },
  },
  {
    // D37 §3, ticket 0509 (`scalar-field-level-steps` before D58).
    name: 'scalar-field-octave-steps',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    min: 2,
    slider: [2, 10],
    step: 1,
    expression: true,
    undefined: 'unset',
    default: 10,
    summary: 'With `adaptive`: steps per octave of contour lines, at least 2 (10 gives decades).',
    description:
      'With `scalar-field-adaptive`: the ratio between the octaves of contour lines, floored, at least 2. With 10 and step 1 they come in decades (1, 0.1, 0.01, …), each finer one fading in as its lines open up; with 2 and step 3, at 3, 1.5, 0.75, … No effect with `adaptive` off.',
    label: 'Octave steps',
    group: 'Contours',
    // Ticket 2515: read only by the adaptive contours.
    when: { property: 'scalar-field-adaptive', equals: true },
  },
  {
    name: 'scalar-field-octave-count',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    min: 1,
    max: SCALAR_FIELD_MAX_OCTAVES,
    integer: true,
    expression: true,
    undefined: 'unset',
    default: 4,
    summary: `With \`adaptive\`: how many octaves of contour lines are blended, 1 to ${SCALAR_FIELD_MAX_OCTAVES}.`,
    description: `With \`scalar-field-adaptive\`: how many octaves of contour lines are blended at once, a whole number from 1 to ${SCALAR_FIELD_MAX_OCTAVES}. More draws the coarser octaves too, each fainter than the one below it; 1 draws one octave at a time, which switches as you zoom. A slider in it builds nothing. No effect with \`adaptive\` off.`,
    label: 'Octave count',
    group: 'Contours',
    // Ticket 2515: read only by the adaptive contours.
    when: { property: 'scalar-field-adaptive', equals: true },
  },
  // D58 P9 (ticket 2271): the contours' paint, one template's, over the
  // fill at their own opacity. Where they fall is above.
  ...contourPart({
    drawing: 'scalar-field',
    prefix: 'scalar-field-contour',
    group: 'Contours',
    what: 'the contour lines',
    perSample: true,
    attributes: {
      color: {
        summary:
          'Color of the contour lines: a CSS color, or a color expression of `@value`, which colors each line by its level.',
        description:
          'Color of the contour lines: a CSS color (`"crimson"`), or a color expression computed per pixel, in which `@value` is the field\'s number there, so each line takes the color of its level: `"colormap(normalize(@value), \'viridis\')"` colors the lines as the default fill colors the plane. Black by default, over a fill and with none alike: with `"scalar-field-color": "none"` black lines at the default opacity are faint on the light theme and do not show on the dark one, so a picture of lines alone writes its color and opacity. Where the expression is undefined the inherited color applies.',
      },
      width: {
        summary:
          'Width of the contour lines in CSS pixels; 0 for none. It may vary over the plane.',
        description:
          'Width of the contour lines in CSS pixels, constant under zoom; 0 for none. An expression may vary over the plane, in its two variables and `@value`; where it is undefined no line is drawn there.',
      },
      opacity: {
        // `SF_CONTOUR_OPACITY`, the alpha a line over a fill had before it
        // was a property (a test pins it).
        default: 0.5,
        summary: 'Opacity of the contour lines over the fill, from 0 (none) to 1; 0.5 by default.',
        description:
          'Opacity of the contour lines, from 0 to 1, over the fill: the field\'s `scalar-field-opacity` then fades fill and lines together. 0 draws no lines, and as a number 0 builds no line code at all. An expression may vary over the plane, in its two variables and `@value` (`"exp(-(x^2 + y^2))"`); where it is undefined the inherited opacity applies. It multiplies the alpha of `scalar-field-contour-color`.',
      },
      'halo-width': {
        summary: 'Width in CSS pixels of a halo on each side of every contour line; 0 for none.',
        description:
          'Width in CSS pixels of a halo on each side of every contour line, drawn under it in `scalar-field-contour-halo-color` to set it off from the fill; 0 for none. It fades with `scalar-field-contour-opacity`.',
      },
    },
  }),
  {
    name: 'scalar-field-legend',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'boolean',
    default: true,
    description:
      "A color bar in the plot's top-right corner with a tick per contour level, labeled at round values; `false` hides it.",
    label: 'Legend',
    group: 'Drawing',
  },
  {
    // Ticket 0400.
    name: 'scalar-field-opacity',
    scope: 'display',
    drawing: 'scalar-field',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    perSample: true,
    undefined: 'not-drawn',
    default: 1,
    summary:
      'Opacity of the field, fill and contours together, from 0 to 1; an expression may vary over the plane.',
    description:
      "Opacity of the field, from 0 (transparent) to 1: it multiplies the fill and the contour lines over it together, so the lines fade with the fill. An expression may vary over the plane, in its two variables (`exp(-(x^2 + y^2) / 4)`), computed per pixel in the field's shader; it is clamped to [0, 1].",
    label: 'Opacity',
    group: 'Drawing',
  },
];

// ---- point ----

/**
 * The handle's dark edge (ticket 2225): `point-halo-color` on a point a
 * pointer can drag (ticket 2228), so the white ring reads on white too.
 */
export const HANDLE_EDGE_COLOR = 'rgb(22 24 29 / 0.85)';

// As markers (ticket 0529). D58 P5 (ticket 2269): the body is the
// marker's inside, `point-color` (`"none"` for a hollow marker); the
// border is `point-line-color` and `point-line-width`. Both colors
// default to the cell's palette color, so a ring is `"point-color":
// "none"` with a border width.
//
// The border is built from the `line` template but is not declared as a
// part (`DRAWINGS`): D58 P5 lists a point's properties in full and gives
// its border only a color and a width. A marker's opacity is
// `point-opacity`, its halo `point-halo-*` round the whole marker
// (ticket 2268), and a dash on a few pixels of border has nothing to
// show, so the `line` part's other attributes are not a point's.
const POINT: readonly PropertySpec[] = [
  {
    // Ticket 2064 (D40 C6, C11); D58 P5 (ticket 2269).
    name: 'point-color',
    scope: 'display',
    drawing: 'point',
    type: 'color',
    keywords: ['none'],
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: '#1f77b4',
    defaultRule: NEXT_COLOR,
    summary:
      'The marker\'s inside: a CSS color, a color expression that may vary per point of a set, or `"none"` for a hollow marker.',
    description:
      'The marker\'s inside: a CSS color, or a color expression. On a stepped set an expression may vary per point, in the set\'s names (`"colormap(normalize(k), \'viridis\')"`), and `normalize` and `centered` with no range are fitted over the whole set. Where it is undefined the point takes the inherited color (the plot\'s `point-color`, else the default), or the one `fallback` names. An expression that is one color (`"oklch(0.7, 0.15, 360 * a)"`) colors every point. `"none"` leaves the inside empty: with a `point-line-width` the marker is a ring, its border in `point-line-color`. A `cross` and a `plus` are drawn in this color.',
    label: 'Color',
    group: 'Marker',
  },
  {
    name: 'point-size',
    scope: 'display',
    drawing: 'point',
    type: 'number',
    min: 0,
    slider: [0, 40],
    expression: true,
    // Ticket 0540: per point of a stepped set.
    perSample: true,
    undefined: 'unset',
    default: 6,
    // Ticket 2549: a handle is big enough to see its fill inside its ring.
    draggableDefault: 12,
    summary: 'Marker diameter in CSS pixels, constant under zoom; it may vary per point of a set.',
    description:
      "Marker diameter in CSS pixels, constant under zoom: 6 by default, and 12 on a point a pointer can drag, so its fill shows inside the handle's ring. On a stepped set an expression may vary per point, in the set's names (`4 + k/2`); where it is undefined or negative the point takes the inherited size.",
    label: 'Size',
    group: 'Marker',
  },
  {
    // Ticket 0529.
    name: 'point-shape',
    scope: 'display',
    drawing: 'point',
    type: 'enum',
    values: MARKER_SHAPES,
    default: 'circle',
    summary:
      'Marker shape: `circle`, `square`, `diamond`, `triangle`, `triangle-down`, `cross`, `plus` or `star`.',
    description:
      'Marker shape: `circle`, `square`, `diamond`, `triangle` (pointing up), `triangle-down`, `cross` (×), `plus` (+) or `star` (five points). Each is about as heavy as the circle of the same `point-size`.',
    label: 'Shape',
    group: 'Marker',
  },
  // D58 P5 (ticket 2269): the border, as the `line` template writes it.
  ...linePart({
    drawing: 'point',
    prefix: 'point-line',
    group: 'Border',
    what: "the marker's border",
    member: 'point',
    perSample: true,
    only: ['color', 'width'],
    attributes: {
      color: {
        summary:
          "The marker's border: a CSS color, or a color expression that may vary per point of a set.",
        description:
          "The marker's border, drawn `point-line-width` wide: a CSS color, or a color expression. On a stepped set an expression may vary per point, in the set's names, as `point-color` may. Where it is undefined the point takes the inherited border color (the plot's `point-line-color`, else the default). It defaults to the cell's palette color, as `point-color` does, so `\"point-color\": \"none\"` with a width draws a ring in the cell's color; on a point a pointer can drag it defaults to white, the handle's ring.",
        draggableDefault: '#ffffff',
      },
      width: {
        default: 0,
        summary:
          "Width of the marker's border in CSS pixels; 0 for none. It may vary per point of a set.",
        description:
          "Width of the marker's border in CSS pixels, in `point-line-color`, centered on its outline, constant under zoom; 0 for none. On a stepped set an expression may vary per point, in the set's names (`k / 4`); where it is undefined or negative that point is not drawn. On a point a pointer can drag it defaults to 2: with the defaults of `point-line-color` and the halo, a draggable point is drawn as a handle, its color in the fill, a 2 px white ring and a thin dark edge outside it, so it reads on any background. Each of the four reads `draggable`, so writing one changes only that part of the handle.",
        draggableDefault: 2,
      },
    },
  }),
  {
    // Ticket 0529.
    name: 'point-opacity',
    scope: 'display',
    drawing: 'point',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: 1,
    summary:
      'Opacity of the markers, fill and border together, from 0 to 1; it may vary per point of a set.',
    description:
      'Opacity of the markers, from 0 (transparent) to 1, fill and border together. On a set an expression may vary per point (`k/5`); where it is undefined the inherited opacity applies.',
    label: 'Opacity',
    group: 'Drawing',
  },
  // D58 P5 (ticket 2268): a halo round the whole marker, outside its border.
  ...haloPart({
    drawing: 'point',
    prefix: 'point-halo',
    group: 'Halo',
    what: 'the marker',
    member: 'point',
    attributes: {
      width: {
        perSample: true,
        ...haloWidthText(
          'the whole marker, outside its border,',
          'point-halo-color',
          'point-opacity',
          'point'
        ),
        description:
          haloWidthText(
            'the whole marker, outside its border,',
            'point-halo-color',
            'point-opacity',
            'point'
          ).description +
          " On a point a pointer can drag it defaults to 1, the handle's thin dark edge.",
        draggableDefault: 1,
      },
      color: {
        ...haloColorText('the marker', 'point-halo-width'),
        description:
          haloColorText('the marker', 'point-halo-width').description +
          " On a point a pointer can drag it defaults to a dark gray at 85%, the handle's edge, in both themes.",
        draggableDefault: HANDLE_EDGE_COLOR,
      },
    },
  }),
  {
    // Ticket 0494.
    name: 'point-draggable',
    scope: 'display',
    drawing: 'point',
    type: 'condition',
    expression: true,
    default: true,
    summary:
      'Whether a pointer can drag the point, moving the editable values it reads; a condition too, such as `!@playing`.',
    description:
      'Whether a pointer can drag the point: `true`, `false`, or a condition of sliders and host values, one answer for all the points of the cell, such as `!@playing` (fixed while the clock runs, a handle once it is paused) or `mode == 1`. A change of its value builds no shader. At plot level it is `true` or `false`, the default for every cell. A draggable point is drawn as a handle, a white ring with a thin dark edge: those are the defaults of `point-line-width`, `point-line-color`, `point-halo-width` and `point-halo-color` on such a point, and a display expression reads whether its point can be dragged as `draggable`. A point that is an editable value (`P` with `P := (1, 2)` marked `editable`), or a member of an editable list of points, follows the pointer, and the drag writes the value. A coordinate that is a slider (`a` in `(a, b)` or `(a, sin(a))`) follows the drag, within its range and step. A coordinate computed from editable values (`(2*a, b)`, `(r*cos(t), r*sin(t))`, `(P + Q) / 2`) moves them too: the drag solves for the values the point reads, so it goes as near the pointer as their ranges allow. A complex point (`{ a + b*i, }`, `{ r*exp(t*i), }`, an editable `w`) drags the same way, its real and imaginary parts as x and y. A value whose `editable` is false now holds still. A coordinate that reads no editable value stays fixed, and a point that reads none never drags. `false` hides the handle; the values stay editable by other controls and `setValue`.',
    label: 'Draggable',
    group: 'Drawing',
  },
  {
    // Ticket 2219.
    name: 'point-drags',
    scope: 'display',
    drawing: 'point',
    type: 'names',
    summary:
      'The editable values a drag of the point moves, such as `["t"]`; the others it reads are held.',
    description:
      'The editable values a drag of the point moves, as a list of their names: a slider, or a cell marked `editable` (all of its numbers). Without it a drag moves every editable value the point reads. With it the others are held: `(t, c * t^2)` with `["t"]` slides along the parabola and leaves `c`, where without it the drag reshapes the parabola too; `(P + Q) / 2` with `["Q"]` moves `Q` only. A coordinate that reads no listed value stays fixed, and a cell whose points read none is an error. A name no drag can move is an error that says why: no cell defines it, its value is computed, or its cell is not editable. Points computed as a set, such as a comprehension, cannot be dragged yet, and a cell that lists values for them says so.',
    label: 'Drags',
    group: 'Drawing',
  },
];

// ---- circle, polygon ----

// D34 §3's shapes (tickets 0467, 0468), with D58 P6's two parts: a shape
// has no obvious body, so no bare color. Its `line` part is the outline
// and its `fill` part the inside, each with its own opacity, and
// `<shape>-opacity` multiplies both. A circle starts as an outline in the
// cell's palette color: its fill's opacity is 0, so a tinted one is one
// property (`"circle-fill-opacity": 0.2`). A polygon starts filled in that
// color, with its outline in the theme's `foreground` (D68 L4). Every paint may vary per member of a
// set.
const SHAPES: readonly PropertySpec[] = (['circle', 'polygon'] as const).flatMap(
  (kind): PropertySpec[] => [
    // The outline's halo (D58 P6, ticket 2268), per element of a set.
    ...linePart({
      drawing: kind,
      prefix: `${kind}-line`,
      group: 'Outline',
      what: `the ${kind}'s outline`,
      member: kind,
      // Ticket 0581: per element of a set.
      perSample: true,
      dashNote: `The pattern is stretched to go round the outline a whole number of times. On a set, \`${kind}-line-dash-scale\` varies it per element.`,
      only: ['color', 'width', 'opacity', 'dash', 'dash-scale', 'halo-width', 'halo-color'],
      attributes: {
        'halo-width': {
          perSample: true,
          ...haloWidthText(
            `the ${kind}'s outline, on each side`,
            `${kind}-line-halo-color`,
            `${kind}-line-opacity\` and \`${kind}-opacity`,
            kind
          ),
        },
        'halo-color': haloColorText(`the ${kind}'s outline`, `${kind}-line-halo-width`),
        color: {
          // Ticket 2064 (D40 C6, C11); D58 P6. A polygon's is D68 L4's.
          ...(kind === 'polygon' ? { default: '#454545', defaultRule: FOREGROUND } : {}),
          summary: `The ${kind}'s outline color: a CSS color, or a color expression that may vary per ${kind} of a set.`,
          description: `The ${kind}'s outline color: a CSS color, or a color expression. On a set an expression may vary per ${kind}, in the set's names (\`"oklch(0.7, 0.15, 72 * k)"\`), and \`normalize\` and \`centered\` with no range are fitted over the whole set. Where it is undefined the ${kind} takes the inherited color (the plot's \`${kind}-line-color\`, else the default). An expression that is one color (\`"oklch(0.7, 0.15, 360 * a)"\`) colors every ${kind}.`,
        },
        width: {
          summary: `Width of the ${kind}'s outline in CSS pixels; 0 for none.`,
          description: `Width of the ${kind}'s outline in CSS pixels, centered on it, constant under zoom; 0 for none. On a set an expression may vary per ${kind}, in the set's names (\`k\`); where it is undefined or negative that ${kind} is not drawn.`,
        },
        opacity: {
          summary: `Opacity of the ${kind}'s outline, from 0 to 1; it may vary per ${kind} of a set.`,
          description: `Opacity of the ${kind}'s outline, from 0 (none) to 1; it multiplies the alpha of \`${kind}-line-color\`, and \`${kind}-opacity\` multiplies it. At 0 the fill reaches the outline. On a set an expression may vary per ${kind} (\`k/5\`); where it is undefined the inherited opacity applies.`,
        },
      },
    }),
    ...fillPart({
      drawing: kind,
      prefix: `${kind}-fill`,
      group: 'Fill',
      what: `the ${kind}'s inside`,
      member: kind,
      perSample: true,
      attributes: {
        color: {
          summary: `The ${kind}'s fill color: a CSS color, or a color expression that may vary per ${kind} of a set.`,
          description: `The color of the ${kind}'s inside: a CSS color, or a color expression. It is drawn at \`${kind}-fill-opacity\`${kind === 'circle' ? ', which is 0 by default, so writing a color alone shows nothing' : ''}. On a set an expression may vary per ${kind}, in the set's names (\`"colormap(normalize(k), 'viridis')"\`). It may read the plane too, \`x\` and \`y\`, and then varies across the ${kind}, pixel by pixel. Where it is undefined the ${kind} takes the inherited color.${
            kind === 'polygon'
              ? ' A polygon is filled by the even-odd rule: where its edges cross, a region wound twice is left empty.'
              : ''
          }`,
        },
        opacity: {
          default: kind === 'polygon' ? 1 : 0,
          summary: `Opacity of the ${kind}'s fill, from 0 (no fill) to 1; it may vary per ${kind} of a set.`,
          description: `Opacity of the ${kind}'s inside, ${kind === 'polygon' ? 'from 0 (no fill) to 1 (solid, the default)' : 'from 0 (no fill, the default) to 1'}; it multiplies the alpha of \`${kind}-fill-color\`, and \`${kind}-opacity\` multiplies it. \`0.2\` tints the inside in the ${kind}'s color under a solid outline. On a set an expression may vary per ${kind} (\`k/5\`). It may read the plane too, and then varies across the ${kind}, pixel by pixel (\`x\`). Where it is undefined the inherited opacity applies.`,
        },
      },
    }),
    {
      name: `${kind}-opacity`,
      scope: 'display',
      drawing: kind,
      type: 'number',
      min: 0,
      max: 1,
      expression: true,
      perSample: true,
      undefined: 'unset',
      default: 1,
      summary: `Opacity of the whole ${kind}, from 0 to 1: it multiplies the outline's and the fill's; it may vary per ${kind} of a set.`,
      description: `Opacity of the whole ${kind}, from 0 (transparent) to 1: it multiplies \`${kind}-line-opacity\` and \`${kind}-fill-opacity\`. On a set an expression may vary per ${kind} (\`k/5\`); where it is undefined the inherited opacity applies.`,
      label: 'Opacity',
      group: 'Drawing',
    },
  ]
);

// ---- region ----

// D54 §1 and D58 P7 (ticket 1356): a set of points over two intervals is
// a filled region. A region has a shape's two parts and names: its
// boundary, the outline of the area it covers (`region-line-*`), and its
// inside (`region-fill-*`), whose opacity defaults to 0.25, not 0, since
// a region with no fill is only its boundary. `region-opacity`
// multiplies both. One value per cell, or an expression of sliders: a
// slider in any of them builds nothing.
const REGION: readonly PropertySpec[] = [
  ...linePart({
    drawing: 'region',
    prefix: 'region-line',
    group: 'Boundary',
    what: "the region's boundary",
    dashNote: 'The pattern runs on along each piece of the boundary.',
    attributes: {
      color: {
        summary: "The color of the region's boundary.",
        description:
          "Color of the region's boundary, the outline of the area it fills (where the map that makes the region folds over itself, the fold is not drawn inside it): a CSS color, or a color expression that is one color, which may read a slider. By default the cell's palette color, which the fill takes too.",
      },
      width: {
        summary: "Width of the region's boundary in CSS pixels; 0 for none.",
        description:
          "Width of the region's boundary in CSS pixels, constant under zoom; 0 for a fill with no boundary. Where the fill meets the boundary it is not antialiased, so a fill with no boundary shows its pixels at the edge.",
      },
      opacity: {
        summary: "Opacity of the region's boundary, from 0 to 1.",
        description:
          "Opacity of the region's boundary, from 0 (none) to 1; it multiplies the alpha of `region-line-color`, and `region-opacity` multiplies it.",
      },
      'dash-scale': {
        perSample: undefined,
        summary: undefined,
        description: 'Multiplies the lengths of the `region-line-dash` pattern; 0 draws it solid.',
      },
      'halo-width': haloWidthText(
        "the region's boundary, on each side",
        'region-line-halo-color',
        'region-line-opacity` and `region-opacity'
      ),
      'halo-color': haloColorText("the region's boundary", 'region-line-halo-width'),
    },
  }),
  ...fillPart({
    drawing: 'region',
    prefix: 'region-fill',
    group: 'Fill',
    what: "the region's inside",
    attributes: {
      color: {
        summary: "The region's fill color.",
        description:
          "The color of the region's inside: a CSS color, or a color expression that is one color, which may read a slider. By default the cell's palette color. Where the map that makes the region folds over itself, so that a point of the plane is the image of two points of the parameters, the fill is one shade: a point is in the region or it is not.",
        kinds: {
          conditionRegion: {
            perSample: true,
            description:
              "The color of the region's inside: a CSS color, or a color expression, which may read a slider and may vary over the plane (`\"colormap(normalize(x, -1, 1), 'viridis')\"`). A range left out, `normalize(x)`, is fitted to the part of the region in view. By default the cell's palette color, which a point where the expression is undefined takes too.",
          },
        },
      },
      opacity: {
        default: 0.25,
        summary: "Opacity of the region's fill, from 0 (no fill) to 1.",
        description:
          "Opacity of the region's inside, from 0 (no fill) to 1; it multiplies the alpha of `region-fill-color`, and `region-opacity` multiplies it. 0.25 by default, so the boundary and what lies beneath show through.",
        kinds: {
          conditionRegion: {
            perSample: true,
            description:
              'Opacity of the region\'s inside, from 0 (no fill) to 1; it multiplies the alpha of `region-fill-color`, and `region-opacity` multiplies it. 0.25 by default. An expression may vary over the plane (`"0.5 / (1 + x^2)"`).',
          },
        },
      },
    },
  }),
  {
    name: 'region-opacity',
    scope: 'display',
    drawing: 'region',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    undefined: 'unset',
    default: 1,
    description:
      'Opacity of the whole region, from 0 (transparent) to 1: it multiplies `region-line-opacity` and `region-fill-opacity`.',
    label: 'Opacity',
    group: 'Drawing',
  },
];

// ---- text ----

// D34's `text(s, p)` (ticket 0466): MSDF glyphs anchored in data units,
// sized in CSS pixels. D35's `tex(s, p)` (ticket 0472): outlines from the
// host's TeX typesetter, with text's properties. Every property is span
// data, uniforms or instance data, so none builds a pipeline or
// re-typesets. The style's label color and size are the defaults of both
// (`themeDisplayDefaults`).
const TEXT: readonly PropertySpec[] = [
  {
    // Ticket 2064 (D40 C6, C11).
    name: 'text-color',
    scope: 'display',
    drawing: 'text',
    type: 'color',
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: '#454545',
    defaultRule: LABEL_COLOR,
    summary: "Text color, the theme's label color by default: a CSS color, or a color expression.",
    description:
      "Text color; the theme's label color by default. A CSS color, or a color expression. On a set an expression may vary per text, in the set's names (`\"colormap(normalize(k), 'viridis')\"`), and `normalize` and `centered` with no range are fitted over the whole set; its alpha is multiplied by `text-opacity`. Where it is undefined the text takes the inherited color (the plot's `text-color`, else the theme's). An expression that is one color (`\"oklch(0.7, 0.15, 360 * a)\"`) colors every text.",
    label: 'Color',
    group: 'Text',
    kinds: {
      tex: {
        perSample: false,
        undefined: null,
        description:
          'Formula color; the theme\'s label color by default. It also takes a color expression that is one color, which may read a slider (`"oklch(0.7, 0.15, 360 * a)"`).',
      },
    },
  },
  {
    name: 'text-size',
    scope: 'display',
    drawing: 'text',
    type: 'number',
    min: 0,
    slider: [0, 48],
    expression: true,
    // Ticket 0581: per element of a set, as `text-opacity`, `text-color`.
    perSample: true,
    undefined: 'unset',
    default: LABEL_SIZE,
    defaultRule: LABEL_SIZE_RULE,
    summary: "Font size in CSS pixels, constant under zoom; the plot's label size by default.",
    description:
      "Font size in CSS pixels, constant under zoom; the plot's label size (13 times the style's `text-scale`) by default. On a set an expression may vary per text, in the set's names; where it is undefined the inherited size applies.",
    label: 'Size',
    group: 'Text',
    kinds: {
      tex: {
        perSample: false,
        description:
          "Size of the formula's em in CSS pixels, constant under zoom; the plot's label size (13 times the style's `text-scale`) by default.",
      },
    },
  },
  {
    name: 'text-anchor',
    scope: 'display',
    drawing: 'text',
    type: 'enum',
    values: TEXT_ANCHORS,
    default: 'center',
    summary: 'Which point of the text sits on its position: `center`, an edge or a corner.',
    description:
      'Which point of the text sits on its position: `center`, an edge (`left`, `right`, `top`, `bottom`) or a corner (`top-left` …). `"bottom"` puts the text above the position.',
    label: 'Anchor',
    group: 'Placement',
    kinds: {
      tex: {
        description:
          'Which point of the formula\'s box (its width, and its height above and depth below the baseline) sits on its position: `center`, an edge or a corner. `"bottom"` puts the formula above the position.',
      },
    },
  },
  {
    name: 'text-offset',
    scope: 'display',
    drawing: 'text',
    type: 'offset',
    default: [0, 0],
    description:
      'A shift `[dx, dy]` in CSS pixels after anchoring, `dy` down: `[0, -8]` lifts the text 8 px. Constant under zoom.',
    label: 'Offset',
    group: 'Placement',
    kinds: {
      tex: {
        description:
          'A shift `[dx, dy]` in CSS pixels after anchoring, `dy` down. Constant under zoom.',
      },
    },
  },
  {
    name: 'text-opacity',
    scope: 'display',
    drawing: 'text',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    perSample: true,
    undefined: 'unset',
    default: 1,
    summary: 'Opacity of the text, from 0 to 1; it may vary per text of a set.',
    description:
      'Opacity of the text, from 0 (transparent) to 1. On a set an expression may vary per text (`k/5`); where it is undefined the inherited opacity applies.',
    label: 'Opacity',
    group: 'Drawing',
    kinds: {
      tex: {
        perSample: false,
        description: 'Opacity of the formula, from 0 (transparent) to 1.',
      },
    },
  },
  {
    // D34 §4, tickets 0469, 0615: the format of a `${…}` placeholder.
    name: 'text-digits',
    scope: 'display',
    drawing: 'text',
    type: 'number',
    min: 1,
    max: 17,
    step: 1,
    expression: true,
    undefined: 'unset',
    default: 4,
    summary: "Significant digits of each `${…}` placeholder's value in the text.",
    description:
      "Significant digits of each `${…}` placeholder's value in the text (`'a = ${a}'`), rounded to a whole number; trailing zeros are dropped and a complex value prints as `a + bi`.",
    label: 'Digits',
    group: 'Text',
    kinds: {
      tex: {
        description:
          "Significant digits of each `${…}` placeholder's value in the formula (`'a = ${a}'`), as for `text`; an infinity is typeset as `\\infty`.",
      },
    },
  },
  ...haloPart({
    drawing: 'text',
    prefix: 'text-halo',
    group: 'Halo',
    what: 'the text',
    attributes: {
      width: {
        // Ticket 2031. Ticket 2224: a halo by default, in the background
        // color, so a label over lines or a field stays legible; on empty
        // background it is unseen.
        default: 2,
        // Ticket 2310: per text of a set, as `text-size`.
        perSample: true,
        summary:
          'Width in CSS pixels of an outline round the glyphs that keeps the text legible; 0 for none.',
        description: `${haloWidthDescription('the text')} On a set an expression may vary per text, in the set's names; where it is undefined the inherited width applies.`,
        kinds: { tex: { perSample: false, description: haloWidthDescription('the formula') } },
      },
      color: {
        // Ticket 2031.
        defaultRule: LABEL_HALO_COLOR,
        summary: "Color of the outline `text-halo-width` draws; the theme's background by default.",
        description: haloColorDescription('the text'),
        kinds: { tex: { description: haloColorDescription('the formula') } },
      },
    },
  }),
];

// ---- shader ----

const SHADER: readonly PropertySpec[] = [
  {
    name: 'shader-opacity',
    scope: 'display',
    drawing: 'shader',
    type: 'number',
    min: 0,
    max: 1,
    expression: true,
    undefined: 'unset',
    default: 1,
    description:
      "Multiplies the shader's premultiplied output (`view.opacity`), from 0 (hidden) to 1.",
    label: 'Opacity',
    group: 'Drawing',
  },
];

// ---- the bare names (D47 N1) ----

/**
 * `display.omit` (D36, ticket 0487): a condition, written in the
 * expression language, true where the sample is left out. Every drawing
 * but a shader has it (a shader writes its condition in WGSL; the
 * compiler warns). It is cell-level: a plot-level one is a schema
 * problem, since it reads the drawn point.
 */
const OMIT: PropertySpec = {
  name: 'omit',
  scope: 'display',
  except: ['shader'],
  type: 'condition',
  expression: true,
  default: false,
  summary: 'A condition: where it is true the drawing is left out, such as `x^2 + y^2 < 1`.',
  description:
    'A condition, such as `x^2 + y^2 < 1`: where it is true the drawing is left out. `x` and `y` are where the sample is drawn (on `y = f(x)`, the sample and its value; on a set, also its parameters; on a field, the pixel, computed in its shader). One of sliders only shows or hides the whole drawing. A comparison with a value that is not real is false.',
  label: 'Leave out where',
  group: 'Drawing',
};

/**
 * `display.visible` (D47 N7, ticket 2102): whether the whole drawing is
 * drawn. Every drawing has it, a shader too. At plot level it is a
 * default, `true` or `false`.
 */
const VISIBLE: PropertySpec = {
  name: 'visible',
  scope: 'display',
  type: 'condition',
  expression: true,
  default: true,
  summary:
    'Whether the drawing is drawn: `true`, `false`, or a condition of sliders, such as `n > 3`.',
  description:
    'Whether the drawing is drawn: `true`, `false`, or a condition of sliders and host values, such as `n > 3`. A drawing that is not visible is not drawn and cannot be dragged; its value is still computed for the cells that read it, and a change builds no shader. A condition that reads `x` or `y` varies along the drawing: write it as `omit`. At plot level it is `true` or `false`, the default for every drawing.',
  label: 'Visible',
  group: 'Drawing',
};

/**
 * `display.readout` (D59 P4, ticket 2315): whether the drawing shows its
 * value under the pointer. Every drawing has it. At plot level it is the
 * default for every cell, a condition included.
 */
const READOUT: PropertySpec = {
  name: 'readout',
  scope: 'display',
  type: 'condition',
  expression: true,
  default: false,
  summary: 'Whether a label by the pointer shows the value of the drawing under it.',
  description:
    "Whether the drawing shows its value in a small label while the pointer is over it: the point of a curve, with a dot there and the curve's parameter; a point's coordinates; a field's value, with the modulus and argument of a complex one; and the index of one of several. For the selected drawing, a dashed crosshair also marks the point read. On a touch screen a tap shows it, until the next tap. `true`, `false`, or a condition of sliders or of `selected`: `\"selected\"` shows it for the selected drawing alone. The label takes the style's `readout-color`, `readout-background-color` and `readout-size`.",
  label: 'Readout',
  group: 'Drawing',
};

/**
 * `display.type` (D47 N1, D54 §2): how to draw the cell's value, from the
 * closed list its meaning allows. A cell's key only.
 */
const TYPE: PropertySpec = {
  name: 'type',
  scope: 'display',
  type: 'enum',
  perCell: true,
  defaultRule: "the default drawing for the value's type",
  summary:
    "How to draw the cell's value, from the drawings its type allows, such as `scalar-field` for `abs(z)`.",
  description:
    "How to draw the cell's value, never what it means: one of the drawings its type allows, listed by `plot.describe(id).displayTypes`, such as `scalar-field` or `complex-field` for `abs(z)`. A cell's key only: at plot level it is an error.",
  label: 'Type',
  group: 'Drawing',
};

/**
 * `display.axes` (D33 §2): the cell's own screen variables, horizontal
 * first. Bare, beside `type`, `omit` and `visible`; a cell's key only.
 */
const AXES: PropertySpec = {
  name: 'axes',
  scope: 'display',
  except: ['shader'],
  type: 'names',
  perCell: true,
  defaultRule: 'the `view.axes` names',
  summary: 'This cell\'s own screen variables, horizontal first, such as `["p", "q"]`.',
  description:
    'This cell\'s own screen variables, horizontal first, two different names: the cell draws what it would draw in a view whose `axes` were these, so `q = sin(p)` with `["p", "q"]` is a curve with `p` across and `q` up, sharing the other cells\' pan and zoom.',
  label: 'Axes',
  group: 'Drawing',
};

// ---- style (ticket 0312; one flat object, D47 N1, ticket 1106) ----

/**
 * Every style property. A color whose default is the theme's has
 * `defaultRule` and no `default`: `theme.ts`'s `THEMES` gives each
 * theme's (D62 T1); the default theme's follows `colorScheme`. Typed `as const` so `theme.ts` derives `PlotStyle` from it.
 */
const STYLE = [
  {
    name: 'background',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'The canvas behind everything; read in an expression as `@background`.',
    label: 'Background',
    group: 'General',
  },
  {
    name: 'foreground',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    summary: "The theme's ink, at 3 : 1 or more against the background; `@foreground`.",
    description:
      "The theme's ink: what its text and axes are drawn in, at a contrast of 3 : 1 or more against `background`. A drawing reads it as `@foreground`, so it follows the theme. The axes, ticks, labels and frame keep keys of their own.",
    label: 'Foreground',
    group: 'General',
  },
  {
    name: 'text-scale',
    scope: 'style',
    type: 'number',
    min: 0.5,
    max: 4,
    default: 1,
    summary: 'Multiplies every size of plot text (tick labels, legends); the margins grow with it.',
    description:
      'Multiplies every size of plot text (tick labels, legends). The margins around the plot and the legend’s layout grow with it. The docs site sets it from its text-size buttons.',
    label: 'Text scale',
    group: 'General',
  },
  {
    name: 'grid-major-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'Major gridlines, one per labeled tick.',
    label: 'Color',
    group: 'Major grid',
  },
  {
    name: 'grid-major-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 1,
    description: 'Major gridline width, CSS pixels.',
    label: 'Width',
    group: 'Major grid',
  },
  {
    name: 'grid-major-visible',
    scope: 'style',
    type: 'boolean',
    default: true,
    description: 'Draw the major gridlines.',
    label: 'Visible',
    group: 'Major grid',
  },
  {
    name: 'grid-minor-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'Minor gridlines, between the major ones.',
    label: 'Color',
    group: 'Minor grid',
  },
  {
    name: 'grid-minor-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 1,
    description: 'Minor gridline width, CSS pixels.',
    label: 'Width',
    group: 'Minor grid',
  },
  {
    name: 'grid-minor-visible',
    scope: 'style',
    type: 'boolean',
    default: false,
    description: 'Draw the minor gridlines.',
    label: 'Visible',
    group: 'Minor grid',
  },
  {
    name: 'grid-minor-subdivisions',
    scope: 'style',
    type: 'number',
    min: 1,
    max: 10,
    integer: true,
    default: 5,
    description: 'Intervals per major interval (`5` puts four lines between majors).',
    label: 'Subdivisions',
    group: 'Minor grid',
  },
  {
    // Ticket 1386.
    name: 'grid-step-x',
    scope: 'style',
    type: 'step',
    expression: true,
    default: null,
    summary:
      'A fixed step for the vertical lines and the x labels, such as `"pi/2"`; `null` for the automatic ladder.',
    description:
      'A fixed step for the vertical lines and the x labels: they sit at integer multiples of it. A number above 0 or an expression of constants, folded when the definition is set as a `view` range is (`"pi/2"` labels `π/2`, `π`, `3π/2`). Zoomed far out, it is multiplied by the smallest 1-2-5 factor that keeps the lines apart. `null` (the default) is the automatic ladder. A step that is not above 0 or reads a cell is a `schema` diagnostic, and the axis keeps the ladder.',
    label: 'Step x',
    group: 'Grid',
  },
  {
    name: 'grid-step-y',
    scope: 'style',
    type: 'step',
    expression: true,
    default: null,
    description: 'The same for the horizontal lines and the y labels.',
    label: 'Step y',
    group: 'Grid',
  },
  {
    // Ticket 1412.
    name: 'grid-fade',
    scope: 'style',
    type: 'boolean',
    default: false,
    summary: 'Let grid lines fade in and out as the view zooms, instead of appearing at once.',
    description:
      'Let lines fade in and out as the view zooms instead of appearing at once. Each family of lines (on the chain 1, 2, 10, 20, …, or the step times it) fades in over one octave of on-screen spacing, from 28 to 56 CSS px apart, and out the same way; its tick marks and labels fade with it. Minor lines, when shown, are the same chain from a finer spacing, faded out as each becomes a major line. `false` draws the grid as before.',
    label: 'Fade',
    group: 'Grid',
  },
  {
    name: 'axis-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'The lines x = 0 and y = 0, when in view.',
    label: 'Color',
    group: 'Axes',
  },
  {
    name: 'axis-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 1,
    description: 'Axis line width, CSS pixels.',
    label: 'Width',
    group: 'Axes',
  },
  {
    name: 'axis-visible',
    scope: 'style',
    type: 'boolean',
    default: false,
    description: 'Draw the axis lines.',
    label: 'Visible',
    group: 'Axes',
  },
  {
    name: 'frame-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'The rectangle around the plot area.',
    label: 'Color',
    group: 'Frame',
  },
  {
    name: 'frame-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 1,
    description: 'Frame width, CSS pixels.',
    label: 'Width',
    group: 'Frame',
  },
  {
    name: 'frame-visible',
    scope: 'style',
    type: 'boolean',
    default: true,
    description: 'Draw the frame.',
    label: 'Visible',
    group: 'Frame',
  },
  {
    name: 'tick-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'Tick marks outside the frame.',
    label: 'Color',
    group: 'Ticks',
  },
  {
    name: 'tick-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 1,
    description: 'Tick mark width, CSS pixels.',
    label: 'Width',
    group: 'Ticks',
  },
  {
    name: 'tick-visible',
    scope: 'style',
    type: 'boolean',
    default: true,
    description: 'Draw the tick marks.',
    label: 'Visible',
    group: 'Ticks',
  },
  {
    name: 'tick-length',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 64,
    default: 6,
    description: 'Tick mark length, CSS pixels. Labels sit just past it.',
    label: 'Length',
    group: 'Ticks',
  },
  {
    name: 'label-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'Tick label text.',
    label: 'Color',
    group: 'Labels',
  },
  {
    name: 'label-size',
    scope: 'style',
    type: 'number',
    min: 1,
    max: 96,
    default: LABEL_SIZE,
    description: 'Tick and legend label size, CSS pixels, before `text-scale`.',
    label: 'Size',
    group: 'Labels',
  },
  {
    name: 'label-visible',
    scope: 'style',
    type: 'boolean',
    default: true,
    description: 'Draw the tick labels.',
    label: 'Visible',
    group: 'Labels',
  },
  {
    name: 'label-halo-color',
    scope: 'style',
    type: 'color',
    defaultRule: "the theme's background",
    summary: 'Color of an outline around each label, to keep it legible over data.',
    description:
      'An outline around each label, to keep it legible over data: tick labels and axis labels, their arrows and typeset (TeX) labels included.',
    label: 'Halo color',
    group: 'Labels',
  },
  {
    name: 'label-halo-width',
    scope: 'style',
    type: 'number',
    min: 0,
    max: 16,
    default: 0,
    description: 'Outline width, CSS pixels; `0` for none.',
    label: 'Halo width',
    group: 'Labels',
  },
  {
    // Ticket 2315.
    name: 'readout-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description:
      'The text of the label that `readout` shows, its border, the dot on a curve and the crosshair of the selected drawing.',
    label: 'Color',
    group: 'Readout',
  },
  {
    name: 'readout-background-color',
    scope: 'style',
    type: 'color',
    defaultRule: THEME_RULE,
    description: 'The box behind the label that `readout` shows.',
    label: 'Background',
    group: 'Readout',
  },
  {
    name: 'readout-size',
    scope: 'style',
    type: 'number',
    min: 1,
    max: 96,
    default: LABEL_SIZE,
    description: 'Text size of the label that `readout` shows, CSS pixels, before `text-scale`.',
    label: 'Size',
    group: 'Readout',
  },
  {
    // Ticket 1387.
    name: 'axis-label-x',
    scope: 'style',
    type: 'string',
    default: '',
    defaultRule: 'the `view.axes` name',
    summary:
      "The horizontal axis's label: plain text, or TeX in `$…$`; empty for the `view.axes` name.",
    description:
      'The horizontal axis’s label, drawn `x →` at the right end of the axis, below the tick labels, in their color, size and halo. Empty: the axis’s `view.axes` name, typeset as math when the plot has the opt-in typesetter (italic `t`, `θ` for `theta`, `x₁` for `x1`, and a longer name in monospace, as the LaTeX target prints it) and drawn as plain upright text without it. Plain text (`"time (s)"`), or TeX when written `$…$` (`"$\\theta$"`), or text with math in it (`"$t$ (s)"`), typeset when the plot has the opt-in typesetter (`Plot.create(el, { tex })`) and otherwise drawn as plain text with an `info` diagnostic. The arrow points the way values grow.',
    label: 'Horizontal',
    group: 'Axis labels',
  },
  {
    name: 'axis-label-y',
    scope: 'style',
    type: 'string',
    default: '',
    defaultRule: 'the `view.axes` name',
    description:
      'The vertical axis’s label, drawn `↑ y` above the top of the axis, at the tick labels’ column. As `axis-label-x` otherwise.',
    label: 'Vertical',
    group: 'Axis labels',
  },
  {
    name: 'axis-label-visible',
    scope: 'style',
    type: 'boolean',
    default: true,
    summary: 'Draw the axis labels, which show once the definition names the axes.',
    description:
      'Draw the axis labels. They are drawn only when the definition names the axes: when it writes `view.axes`, or gives any `axis-label-` key (`"axis-label-visible": true` shows the default names). `false` hides both. The top and bottom margins grow by one label row each while they are drawn.',
    label: 'Visible',
    group: 'Axis labels',
  },
  {
    // Ticket 0076.
    name: 'line-colors',
    scope: 'style',
    type: 'colors',
    defaultRule: THEME_RULE,
    summary:
      "The theme's cycle of colors, `themeColor(n)`; a drawing with no color of its own takes `themeColor(@cell)`.",
    description:
      "The theme's cycle of colors, read as `themeColor(n)`, from 0, wrapping around. A line, segment, point, circle or polygon that sets no color of its own (`line-color`, `circle-line-color`, …) draws `themeColor(@cell)`: the color at its cell's place among the cells that draw, so one cell's color never moves another's (a circle's and a region's fill takes it too; a polygon's fill does, and its outline takes `foreground`). A default width is the plot-level `display`’s `line-width` (`circle-line-width`, …).",
    label: 'Palette',
    group: 'General',
  },
  {
    name: 'colormap-sequential',
    scope: 'style',
    type: 'colormap',
    defaultRule: THEME_RULE,
    summary: "The theme's map for a magnitude, low to high: `@sequential`, and `colormap(t)`.",
    description:
      "The theme's map for a magnitude, low to high: the name of a sequential map, such as `'viridis'`, or an expression that folds to one. A drawing reads it as `@sequential`; `colormap(t)` is `colormap(t, @sequential)`, and a scalar field that sets no color draws `colormap(normalize(@value))`.",
    label: 'Sequential',
    group: 'Color maps',
  },
  {
    name: 'colormap-diverging',
    scope: 'style',
    type: 'colormap',
    defaultRule: THEME_RULE,
    summary: "The theme's map for a signed value about a middle: `@diverging`.",
    description:
      "The theme's map for a signed value about a middle, read as `@diverging`, as in `colormap(centered(@value), @diverging)`: the name of a diverging map, or an expression that folds to one. The default theme's follows the scheme, `if(@colorScheme == 'dark', 'frostfire', 'frostfireLight')`.",
    label: 'Diverging',
    group: 'Color maps',
  },
  {
    name: 'colormap-cyclic',
    scope: 'style',
    type: 'colormap',
    defaultRule: THEME_RULE,
    summary: "The theme's map for a phase or an angle: `@cyclic`.",
    description:
      "The theme's map for a phase, an angle or anything periodic, read as `@cyclic`: the name of a cyclic map, or an expression that folds to one. A complex field that sets no color draws `colormap(fract(arg(@value) / (2 * pi)), @cyclic)`.",
    label: 'Cyclic',
    group: 'Color maps',
  },
] as const satisfies readonly PropertySpec[];

/** The style's entries as typed (`theme.ts` derives `PlotStyle` from them). */
export type StyleEntry = (typeof STYLE)[number];

/**
 * The specification: every renderer and every display and style
 * property, plain data (D47 N6, ticket 2103). Display properties come
 * first, by drawing type, then the bare names, then the style.
 */
export const PROPERTY_SPEC: PropertySpecification = {
  drawings: DRAWINGS,
  properties: [
    ...LINE,
    ...COMPLEX_FIELD,
    ...SCALAR_FIELD,
    ...POINT,
    ...SHAPES,
    ...REGION,
    ...TEXT,
    ...SHADER,
    TYPE,
    AXES,
    OMIT,
    VISIBLE,
    READOUT,
    ...STYLE,
  ],
};
