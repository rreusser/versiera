/**
 * Declared, typed display properties (ADR D26, ticket 0038).
 *
 * Each drawing declares the display properties it reads: name, type,
 * default and a one-line description. The declarations are derived from
 * the property specification (`properties.ts`, D47 N6, ticket 2103),
 * which lists every property once. Validation reads them, so a
 * misspelled or wrong-typed property is a diagnostic instead of being
 * ignored, and the docs list the properties from the same data.
 *
 * Two checks, because what a cell draws is known only after planning:
 *
 *   - **Schema** (`checkDisplay`, while the definition is parsed): every
 *     property, plot-level or on a cell, must be declared by at least
 *     one drawing, with a value that declaration accepts.
 *   - **Per drawing** (`resolveDisplay`, in the reconciler): a cell's
 *     own properties must be declared by the cell's drawing. Plot-level
 *     properties are defaults for every drawing, so one that this
 *     drawing does not declare is skipped, not reported.
 *
 * Either way the bad property is reported and left out, and the cell
 * still draws (ADR D28 rule 6).
 *
 * `type` is on every drawing: it picks how the cell's value is drawn,
 * from the drawings its value shape allows (D33 §1), and the pipeline's
 * drawable phase checks it, so it is not checked here.
 *
 * A `number` property on a cell also takes an expression string (D26,
 * ticket 0063): `"line-width": "2 * m"`. The schema accepts the string;
 * the reconciler hands it to the compiler with the cell
 * (`displayExpressions`), which parses it, joins it to the dependency
 * graph and reports its problems at the property. The value the
 * evaluator gives it replaces the string before `resolveDisplay`, so
 * the range checks apply to the number. A property's own words are never
 * read as an expression, so `"line-color": "red"` is a color. The
 * plot-level `display` takes them too (D58 P11, ticket 2277):
 * `resolvePlotDisplay` folds one of constants at `set()`, as `view`
 * ranges are, and one that reads a name is written on every cell that
 * does not set the property (`inheritDisplay`), as if the author had.
 *
 * A property a drawing declares `perSample` (tickets 0065, 0400) may
 * also vary over that drawing: `"line-width": "1 + x^2"` along an explicit
 * curve, `"line-color": "colormap(normalize(atan2(y, x)), 'viridis')"` around an
 * implicit one, `"scalar-field-opacity": "exp(-x^2 - y^2)"` over a field. The compiler
 * computes it with the drawing (`PER_SAMPLE_PROPERTIES` goes to it as
 * `CellInput.perSample`): at the curve's samples or contour vertices,
 * which the layer draws per vertex, or per pixel in the field's shader;
 * the cascade's value stands in for it in the resolved display. A curve
 * or a set is colored by a number through a color expression, which
 * names the map and its range (D40 C8, ticket 2069).
 */

import type { LimitId } from '@versiera/core/analysis';
import type { PerSample, PerSampleDrawing } from '@versiera/core/analysis';
import {
  COLOR_MAPS,
  CSS_COLOR_NAMES,
  clampColor,
  parseCssColor,
  type Rgba,
} from '@versiera/core/color';
import { SchemaError, didYouMean, type Path } from './schema.js';
import { ReadsCellError, errorLimit } from './view-definition.js';
import { dashProblem } from './dash.js';
import {
  PROPERTY_SPEC,
  type KindVariant,
  type PropertyCondition,
  type PropertySpec,
} from './properties.js';

export {
  MARKER_SHAPES,
  TEXT_ANCHORS,
  COMPLEX_FIELD_COLOR,
  SCALAR_FIELD_COLOR,
} from './properties.js';

/** A declared display property's value: what a drawing reads. */
export type DisplayScalar = number | string | boolean;

/**
 * A display value as written in a definition. A list of names is only
 * `display.axes` (D33 §2), which no drawing declares.
 */
export type DisplayValue = DisplayScalar | readonly string[] | readonly number[];

/** One declared display property. */
export interface DisplayProperty {
  name: string;
  /**
   * `number`: a finite number, within `min`/`max` when given.
   * `color`: a CSS color in any CSS Color 4 notation (`parseColor`),
   * or the keywords `auto` and `none`, where the flags allow them.
   * `boolean`: `true` or `false`.
   * `enum`: one of `values`.
   * `condition`: an expression that is true or false (D36's `omit`), or
   * `true` or `false`. The compiler checks and computes it; a drawing
   * never reads it.
   * `offset`: two finite numbers `[dx, dy]`, CSS pixels, `dy` down (a
   * label's `offset`, D34 §3).
   * `dash`: `"solid"`, `"dashed"`, `"dotted"` or a list of lengths in CSS
   * pixels (ticket 0671, `declarative/dash.ts`).
   * `names`: a non-empty list of names (`point-drags`, ticket 2219).
   */
  type: 'number' | 'color' | 'boolean' | 'enum' | 'condition' | 'offset' | 'dash' | 'names';
  /** For `enum`: the accepted strings. */
  values?: readonly string[];
  /** For `number`: inclusive bounds. */
  min?: number;
  max?: number;
  /**
   * For `number`: the string `"auto"` is accepted too, meaning "fit it"
   * (ticket 0074). For `color`: meaning "follow another color" (a
   * marker's `fill`, ticket 0529).
   */
  auto?: boolean;
  /**
   * For `number`: the string `"none"` is accepted too, meaning "not set"
   * (ticket 0065). For `color`: meaning "no paint" (ticket 0529).
   */
  none?: boolean;
  /**
   * For `number`: further strings it accepts, each a mode of its own
   * rather than a number (`levels: "adaptive"`, ticket 0509). Never read
   * as an expression. For `dash`: its keywords, `solid` first (the
   * editor's choices, ticket 0711).
   */
  keywords?: readonly string[];
  /**
   * For `number`: it also takes a list of finite numbers, of any length
   * (a scalar field's written levels, tickets 2179, 2372); `min` and
   * `max` bound the single number only.
   */
  list?: true;
  /** For `number`: only whole numbers. */
  integer?: true;
  /** For `number`: the range an editor's slider covers (`PropertySpec.slider`). */
  slider?: readonly [number, number];
  /** For `number`: the step an editor's slider moves by. */
  step?: number;
  /**
   * For `number`: an expression may vary over this drawing (tickets
   * 0065, 0400): along an explicit curve's independent axis (reading
   * its dependent one as the drawn value, ticket 0562), over an
   * implicit curve's or a field's two screen variables. Elsewhere it
   * must not.
   */
  perSample?: boolean;
  /**
   * For `number`: what an undefined value means (D38 §2, R2; ticket
   * 0520), one that is not real, `NaN` or infinite. `not-drawn`: the
   * sample, or for a value the same at every sample the whole drawing,
   * is not drawn (`lineWidth`, a field's `opacity`). `unset`: as if the
   * property were not written, so the cascade's next value applies. Rate
   * never changes it (R3): per sample the renderer reads it, and a
   * uniform value is read by the plot, which skips the draw or uses the
   * inherited value.
   */
  undefined?: 'not-drawn' | 'unset';
  /**
   * For `color`: this drawing's color may be a color expression (D40;
   * ticket 1317), such as `"colormap(arg(@value) / (2 * pi) + 0.5,
   * 'viridis')"`. A string that parses as a CSS color is still one (D40 C2),
   * and a hex, or a single word that is not a defined name (ticket 2053),
   * is read as a CSS color, misspelled or not.
   */
  expression?: boolean;
  /**
   * The value a drawing uses when neither the cell nor the plot sets one.
   * Absent: the property is not set, and the drawing says what that means.
   * A color expression (a field's `color`, D40 C12, ticket 2062) is
   * planned by math (`colorDefaultsFor`), not resolved: `resolveDisplay`
   * leaves it out.
   */
  default?: DisplayScalar | readonly [number, number];

  /**
   * Where the plot's style gives the default instead (ticket 2050,
   * `themeDisplayDefaults`): the default in words, as `#/definition`
   * shows it. `default` is then the light theme's value, which only
   * code that resolves no style uses; `plot.describe(id).defaults` says
   * what one cell is drawn with.
   */
  styleDefault?: string;
  description: string;
  /** One line of at most 120 characters, where `description` is longer: the editor's tooltip. */
  summary?: string;
  /** D47 N5: what an editor shows for it, within `group` (`Intensity`). */
  label: string;
  /** D47 N5: the group an editor shows it under (`Grid`). */
  group: string;
  /** Ticket 2515: it has an effect only while that property of the drawing has that value. */
  when?: PropertyCondition;
  /**
   * The `display.type` whose prefix the name carries (D47 N2), for an
   * editor that groups several drawings' properties; absent on a bare
   * name (`omit`, `visible`), which every drawing has.
   */
  drawing?: string;
}

/** The display properties one drawing reads. */
export interface DrawingDisplay {
  /** The renderer kind (`Drawing.kind`) these properties belong to. */
  kind: string;
  /** What the drawing is, for people: "explicit curve". */
  label: string;
  properties: readonly DisplayProperty[];
}

/**
 * D47 N2: the `display.type` each renderer kind draws, whose name
 * prefixes every display property the kind declares (`line-width`). A
 * `text` and a `tex` share `text-`; a point and points share `point-`.
 */
export const KIND_TYPES: Readonly<Record<string, string>> = Object.fromEntries(
  PROPERTY_SPEC.drawings.map(d => [d.kind, d.type])
);

/**
 * D47 N2: each `display.type` a cell writes, by the prefix of its
 * properties (`points` and `point` are `point-`, `tex` is `text-`).
 */
export const TYPE_PREFIXES: Readonly<Record<string, string>> = {
  line: 'line',
  point: 'point',
  points: 'point',
  circle: 'circle',
  polygon: 'polygon',
  region: 'region',
  text: 'text',
  tex: 'text',
  'scalar-field': 'scalar-field',
  'complex-field': 'complex-field',
  shader: 'shader',
};

/**
 * D47 N3's first table as data: every display name before D47, by the
 * type whose name it became (ticket 1092). An old name is a `schema`
 * error that names its replacement (`renamedMessage`), never an alias
 * (N4); the docs corpus was rewritten from this table.
 */
export const D47_RENAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  line: {
    color: 'line-color',
    lineWidth: 'line-width',
    dash: 'line-dash',
    opacity: 'line-opacity',
  },
  point: {
    color: 'point-color',
    fill: 'point-fill-color',
    pointSize: 'point-size',
    marker: 'point-shape',
    lineWidth: 'point-line-width',
    opacity: 'point-opacity',
    draggable: 'point-draggable',
  },
  ...Object.fromEntries(
    (['circle', 'polygon'] as const).map(t => [
      t,
      {
        color: `${t}-color`,
        fill: `${t}-fill-color`,
        lineWidth: `${t}-line-width`,
        dash: `${t}-line-dash`,
        dashScale: `${t}-line-dash-scale`,
        opacity: `${t}-opacity`,
      },
    ])
  ),
  arrow: {
    color: 'arrow-color',
    lineWidth: 'arrow-line-width',
    arrowhead: 'arrow-head',
    headSize: 'arrow-head-size',
    opacity: 'arrow-opacity',
    dash: 'arrow-line-dash',
    dashScale: 'arrow-line-dash-scale',
  },
  text: {
    color: 'text-color',
    fontSize: 'text-size',
    anchor: 'text-anchor',
    offset: 'text-offset',
    digits: 'text-digits',
    opacity: 'text-opacity',
    haloWidth: 'text-halo-width',
    haloColor: 'text-halo-color',
  },
  'scalar-field': {
    color: 'scalar-field-color',
    opacity: 'scalar-field-opacity',
    levels: 'scalar-field-levels',
    lineWidth: 'scalar-field-level-width',
    gridSteps: 'scalar-field-level-steps',
    gridSpacing: 'scalar-field-level-spacing',
    legend: 'scalar-field-legend',
    part: 'scalar-field-part',
  },
  'complex-field': {
    color: 'complex-field-color',
    opacity: 'complex-field-opacity',
    fillOpacity: 'complex-field-fill-opacity',
    shading: 'complex-field-shading',
    shadingContrast: 'complex-field-shading-contrast',
    coordinates: 'complex-field-coordinates',
    grid: 'complex-field-grid',
    grid1: 'complex-field-grid1',
    grid2: 'complex-field-grid2',
    grid1Color: 'complex-field-grid1-color',
    grid2Color: 'complex-field-grid2-color',
    gridColor: 'complex-field-grid-color',
    gridIntensity: 'complex-field-grid-intensity',
    gridLineWidth: 'complex-field-grid-line-width',
    gridSteps: 'complex-field-grid-steps',
    gridSpacing: 'complex-field-grid-spacing',
    gridHalo: 'complex-field-grid-halo',
    fadeMin: 'complex-field-fade-min',
    fadeMax: 'complex-field-fade-max',
    fadeSharpness: 'complex-field-fade-sharpness',
    fadeExtent: 'complex-field-fade-extent',
  },
  shader: { opacity: 'shader-opacity' },
};

/**
 * D58's "Names removed and renamed" as data (ticket 2265): a display name
 * D58 removed, to its replacement. The value is the new name, or, where
 * there is none (`scalar-field-part`), a sentence that says what to write
 * instead. As D47 N4, an old name is a `schema` error that names its
 * replacement (`renamedMessage`), never an alias. The tickets of epic
 * 2263 fill it as they rename; the docs corpus is checked against it.
 */
/** D58 P8 (ticket 2274): the families `complex-field-coordinates` draws, in a message. */
const CF_FAMILIES_DRAWN =
  '`mag` and `phase` when polar (the default), `re` and `im` when `"complex-field-coordinates": "cartesian"`.';
/** Ticket 2101's mixed pair, in a message: two cells now (D58 P8). */
const CF_MIXED_PAIR =
  'A pair from different coordinates (`re` with `phase`) is two cells: a Cartesian one with `"complex-field-im-contour-opacity": 0` and a polar one with `"complex-field-mag-contour-opacity": 0` and `"complex-field-color": "none"`.';
/**
 * D58 P8 (ticket 2275): what replaces `complex-field-fade-min` (`zero`)
 * or `-fade-max` (`pole`), in a message. `"auto"` was the default;
 * `"none"` is a strength of 0; a modulus has no successor, and the
 * fade is written in the color instead.
 */
function cfFadeEnd(side: 'zero' | 'pole'): string {
  const strength = `complex-field-${side}-fade-strength`;
  const example =
    side === 'zero'
      ? '`"complex-field-color": "interpolateSRGB(colormap(fract(arg(@value) / (2 * pi)), \'wheel\'), color(\'black\'), clamp(1 - 2 * abs(@value), 0, 1))"` darkens below |f| = 0.5'
      : '`"complex-field-color": "interpolateSRGB(colormap(fract(arg(@value) / (2 * pi)), \'wheel\'), color(\'white\'), clamp(abs(@value) / 10 - 1, 0, 1))"` lightens above |f| = 10';
  return `zeros and poles are found locally, as \`"auto"\` did, and \`${strength}\` says how strongly that side fades (0.5 by default; \`"none"\` is 0). A fade past a modulus is written in \`complex-field-color\`, with \`${strength}\` at 0: ${example}.`;
}
/**
 * D58 P8 (ticket 2273): what replaces `complex-field-shading` and
 * `-shading-contrast`, in a message: one strength, their product divided
 * by 0.7, and the profile's exponent, once a constant 4.
 */
const CF_SHADING =
  "the shading is `complex-field-shading-strength`, the old `complex-field-shading` times `complex-field-shading-contrast` divided by 0.7: 0.5 is the default, the old one's look, 0 none, and it may exceed 1. The bands' profile is `complex-field-shading-exponent`, 2 by default.";
/** `complex-field-<f>-contour-<attribute>`, in a message. */
const cfFamily = (attribute: string): string =>
  `\`complex-field-<f>-contour-${attribute}\` for each family \`<f>\``;

export const D58_RENAMES: Readonly<Record<string, string>> = {
  // ticket 2271
  'scalar-field-fill':
    'a field is its fill: no fill is `"scalar-field-color": "none"`, and its contours are `scalar-field-contour-*`.',
  'scalar-field-part':
    'write the real number to draw in the value: `abs(…)`, `re(…)`, `im(…)` or `arg(…)`; a complex value drawn as a `scalar-field` draws its modulus.',
  'scalar-field-level-width': 'scalar-field-contour-width',
  // ticket 2272 (D58 P9): where the contours fall.
  'scalar-field-levels':
    'a list of levels is `scalar-field-contour-levels` (`"[0, 1]"`); `"adaptive"` is `"scalar-field-adaptive": true`, the default; a count of levels has no replacement: write the lines\' spacing, `scalar-field-contour-step`, in the value\'s units.',
  'scalar-field-level-steps': 'scalar-field-octave-steps',
  'scalar-field-level-spacing': 'scalar-field-contour-spacing',
  // ticket 2269
  'point-fill-color':
    'write the marker\'s inside as `point-color` and its border as `point-line-color`. A definition that wrote both `point-color` and `point-fill-color` swaps them: `point-fill-color` becomes `point-color`, and `point-color` becomes `point-line-color`. `"auto"` (the inside in the border\'s color) is that color written in both.',
  // ticket 2270 (D58 P6): a shape's outline is its `line` part.
  'circle-color': 'circle-line-color',
  'polygon-color': 'polygon-line-color',
  // ticket 2267 (D58 P3, P4): an arrow is a segment with heads, a line.
  'arrow-color': 'line-color',
  'arrow-line-width': 'line-width',
  'arrow-line-dash': 'line-dash',
  'arrow-line-dash-scale': 'line-dash-scale',
  'arrow-opacity': 'line-opacity',
  'arrow-head': 'line-head',
  'arrow-head-size': 'line-head-size',
  // ticket 2274 (D58 P8): the complex field's lines are four contour
  // families, two drawn, chosen by `complex-field-coordinates`.
  'complex-field-grid': `the lines are contour families, each off at a \`-contour-opacity\` of 0: ${CF_FAMILIES_DRAWN} No lines at all is both of them at 0.`,
  'complex-field-grid1': `the families drawn are those of \`complex-field-coordinates\`: ${CF_FAMILIES_DRAWN} ${CF_MIXED_PAIR}`,
  'complex-field-grid2': `the families drawn are those of \`complex-field-coordinates\`: ${CF_FAMILIES_DRAWN} ${CF_MIXED_PAIR}`,
  'complex-field-grid-color': `each family has its own color, ${cfFamily('color')}. ${CF_FAMILIES_DRAWN}`,
  'complex-field-grid1-color': `the first family's color is \`complex-field-mag-contour-color\` when polar, \`complex-field-re-contour-color\` when Cartesian.`,
  'complex-field-grid2-color': `the second family's color is \`complex-field-phase-contour-color\` when polar, \`complex-field-im-contour-color\` when Cartesian.`,
  'complex-field-grid-intensity': `each family has its own opacity, ${cfFamily('opacity')}, 0.2 by default; 0 turns the family off. ${CF_FAMILIES_DRAWN}`,
  'complex-field-grid-line-width': `each family has its own width, ${cfFamily('width')}, in CSS pixels. ${CF_FAMILIES_DRAWN}`,
  'complex-field-grid-steps': 'complex-field-octave-steps',
  'complex-field-grid-spacing': `each family has its own spacing, ${cfFamily('spacing')}, in CSS pixels. ${CF_FAMILIES_DRAWN}`,
  'complex-field-grid-halo': `each family has its own halo, ${cfFamily('halo-width')} in CSS pixels and ${cfFamily('halo-color')}, under its lines over a fill or with none. ${CF_FAMILIES_DRAWN}`,
  'complex-field-fill-opacity':
    "the fill's opacity is the alpha of `complex-field-color`: `\"withAlpha(colormap(fract(arg(@value) / (2 * pi)), 'wheel'), 0.3)\"` thins the default fill, and the alpha may vary over the plane.",
  // ticket 2275 (D58 P8): the fades are a strength for zeros and one for poles.
  'complex-field-fade-min': cfFadeEnd('zero'),
  'complex-field-fade-max': cfFadeEnd('pole'),
  'complex-field-fade-sharpness':
    'the fades have a strength each, on the same scale: `complex-field-zero-fade-strength` and `complex-field-pole-fade-strength`, 0.5 by default, 0 for none.',
  // ticket 2273 (D58 P8): the shading is a strength and an exponent. The
  // new strength is the old product, shading × contrast, divided by 0.7
  // (twice the old default contrast), so 0.5 is the old default look.
  'complex-field-shading': CF_SHADING,
  'complex-field-shading-contrast': CF_SHADING,
};

/**
 * D58's `display.type` names removed (ticket 2267), each with what to
 * write instead: a `schema` error, as a removed property's.
 */
export const D58_TYPE_REMOVALS: Readonly<Record<string, string>> = {
  arrow:
    '`"type": "arrow"` is removed: an arrow is `segment(p, q)`, drawn as a line, with `"line-head": "end"`',
};

/** Whether a `D58_RENAMES` value is a property's name, not a sentence. */
const isPropertyName = (s: string): boolean => /^[a-z][a-z0-9-]*$/.test(s);

/** A name as it is now: `name`, or where `D58_RENAMES` took it (a sentence when it has no successor). */
function afterD58(name: string): string {
  const seen = new Set<string>();
  let now = name;
  while (Object.hasOwn(D58_RENAMES, now) && !seen.has(now)) {
    seen.add(now);
    now = D58_RENAMES[now];
    if (!isPropertyName(now)) break;
  }
  return now;
}

/** D58: the message for a display name D58 removed, or undefined when `key` is none. */
function d58Message(key: string): string | undefined {
  if (!Object.hasOwn(D58_RENAMES, key)) return undefined;
  const now = afterD58(key);
  return isPropertyName(now)
    ? `\`${key}\` is now \`${now}\` (a display property is named by the part it paints)`
    : `\`${key}\` is removed: ${now}`;
}

/**
 * D47 N2: the `display.type` names before D47. `contour` is
 * `scalar-field` with `"scalar-field-color": "none"` (D58 P9).
 */
export const D47_TYPE_RENAMES: Readonly<Record<string, string>> = {
  curve: 'line',
  heatmap: 'scalar-field',
  contour: 'scalar-field',
  'domain-coloring': 'complex-field',
};

/** The words for a type in a message: "a line", "text". */
const TYPE_WORDS: Readonly<Record<string, string>> = {
  line: 'a line',
  point: 'a point',
  circle: 'a circle',
  polygon: 'a polygon',
  region: 'a region',
  // D47's `arrow` names are D58's segment's (ticket 2267).
  arrow: 'a segment',
  text: 'text or a formula',
  'scalar-field': 'a scalar field',
  'complex-field': 'a complex field',
  shader: 'a shader',
};

/**
 * D47 N4: the message for a display name from before D47, or undefined
 * when `key` is none. `type` is the cell's `display.type` when it wrote
 * one, which picks the one replacement; otherwise every type's is
 * listed.
 */
function renamedMessage(key: string, type: unknown): string | undefined {
  const by = Object.entries(D47_RENAMES).filter(([, m]) => Object.hasOwn(m, key));
  if (by.length === 0) return undefined;
  // An old type name (`"curve"`) picks its new type's names too.
  const written =
    typeof type === 'string' && Object.hasOwn(D47_TYPE_RENAMES, type)
      ? D47_TYPE_RENAMES[type]
      : type;
  // `arrow` left the types (D58 P4) but still picks its D47 names.
  const prefix =
    written === 'arrow'
      ? 'arrow'
      : typeof written === 'string' && Object.hasOwn(TYPE_PREFIXES, written)
        ? TYPE_PREFIXES[written]
        : undefined;
  const own = by.find(([t]) => t === prefix);
  // A name D58 renamed since is given as it is now (`afterD58`); one it
  // removed, by its D47 name (`point-fill-color`), whose own message
  // says what to write.
  const live = by.filter(([, m]) => isPropertyName(afterD58(m[key])));
  const list = [
    ...new Set(
      by.map(([t, m]) =>
        isPropertyName(afterD58(m[key]))
          ? `\`${afterD58(m[key])}\` on ${TYPE_WORDS[t] ?? t}`
          : `\`${m[key]}\` on ${TYPE_WORDS[t] ?? t} (since removed)`
      )
    ),
  ];
  if (own !== undefined || by.length === 1 || live.length === 0) {
    const d47 = (own ?? by[0])[1][key];
    const now = afterD58(d47);
    return isPropertyName(now)
      ? `\`${key}\` is now \`${now}\` (a display property is named by its drawing's type)`
      : `\`${key}\` became \`${d47}\`, which is removed: ${now}`;
  }
  return list.length === 1
    ? `\`${key}\` is now named by the drawing's type: ${list[0]}`
    : `\`${key}\` is now named by the drawing's type: ` +
        `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`;
}

/** D47 N2: the message for a `display.type` from before D47, or one D58 removed; else undefined. */
function renamedTypeMessage(value: unknown): string | undefined {
  if (typeof value === 'string' && Object.hasOwn(D58_TYPE_REMOVALS, value)) {
    return D58_TYPE_REMOVALS[value];
  }
  if (typeof value !== 'string' || !Object.hasOwn(D47_TYPE_RENAMES, value)) return undefined;
  const now = D47_TYPE_RENAMES[value];
  if (value === 'contour') {
    return '`"type": "contour"` is now `"type": "scalar-field"` with `"scalar-field-color": "none"`';
  }
  return `\`"type": "${value}"\` is now \`"type": "${now}"\``;
}

/**
 * One drawing's declaration of a property, from its entry in the
 * specification (D47 N6, ticket 2103): the entry with the renderer
 * kind's variant applied, and its keywords `"auto"` and `"none"` as the
 * flags the checks read.
 */
function declaration(spec: PropertySpec, kind: string): DisplayProperty {
  const variant: KindVariant = spec.kinds?.[kind] ?? {};
  const pick = <K extends keyof KindVariant>(key: K, base: KindVariant[K]) =>
    Object.hasOwn(variant, key) ? variant[key] : base;
  const keywords = spec.keywords ?? [];
  const rest = keywords.filter(k => k !== 'auto' && k !== 'none');
  const perSample = pick('perSample', spec.perSample);
  const undefinedMeans = pick('undefined', spec.undefined);
  const rule = pick('defaultRule', spec.defaultRule);
  return {
    name: spec.name,
    type: spec.type as DisplayProperty['type'],
    ...(spec.values !== undefined ? { values: spec.values } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(keywords.includes('auto') ? { auto: true } : {}),
    ...(keywords.includes('none') ? { none: true } : {}),
    ...(rest.length > 0 ? { keywords: rest } : {}),
    ...(spec.list !== undefined ? { list: spec.list } : {}),
    ...(spec.integer ? { integer: true as const } : {}),
    ...(spec.slider !== undefined ? { slider: spec.slider } : {}),
    ...(spec.step !== undefined ? { step: spec.step } : {}),
    ...(perSample ? { perSample: true } : {}),
    ...(undefinedMeans ? { undefined: undefinedMeans } : {}),
    // On a display property only a color's flag is read (ticket 1317), and
    // a choice's (ticket 2693): a number or a condition takes an
    // expression on every cell.
    ...((spec.type === 'color' || spec.type === 'enum') && spec.expression
      ? { expression: true }
      : {}),
    ...(spec.default !== undefined ? { default: spec.default as DisplayProperty['default'] } : {}),
    ...(rule ? { styleDefault: rule } : {}),
    description: pick('description', spec.description) ?? spec.description,
    ...(spec.summary !== undefined ? { summary: spec.summary } : {}),
    label: spec.label,
    group: spec.group,
    ...(spec.when !== undefined ? { when: spec.when } : {}),
    ...(spec.drawing !== undefined ? { drawing: spec.drawing } : {}),
  };
}

/**
 * Every drawing's display properties, derived from the specification
 * (`PROPERTY_SPEC`, ticket 2103): for each renderer kind, the entries of
 * its `display.type`, then the bare names it has (`omit`, `visible`).
 * Validation, the cascade, "did you mean", `describe(id).properties` and
 * the docs read this. A drawing with no entry here (one with no renderer
 * yet) has its cell properties checked only at the schema level.
 */
export const DISPLAY_PROPERTIES: readonly DrawingDisplay[] = PROPERTY_SPEC.drawings.map(d => ({
  kind: d.kind,
  label: d.label,
  properties: PROPERTY_SPEC.properties
    .filter(
      p =>
        p.scope === 'display' &&
        !p.perCell &&
        (p.drawing === d.type || (p.drawing === undefined && !p.except?.includes(d.type)))
    )
    .map(p => declaration(p, d.kind)),
}));

/**
 * Ticket 2228: the defaults on a point a pointer can drag, by property,
 * for a drawing `kind` (`PropertySpec.draggableDefault`): the handle's
 * ring and edge. Undefined for a kind that has none. The plot resolves a
 * second display with these over the theme's (`resolveDisplay`'s
 * `defaults`), which the layer draws its handles with.
 */
export function draggableDefaults(kind: string): Record<string, DisplayValue> | undefined {
  const names = new Set(DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties.map(p => p.name));
  const out: Record<string, DisplayValue> = {};
  for (const p of PROPERTY_SPEC.properties) {
    if (p.draggableDefault !== undefined && names.has(p.name)) {
      out[p.name] = p.draggableDefault as DisplayValue;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** `display.visible` (D47 N7, ticket 2102), as every drawing declares it. */
export const VISIBLE: DisplayProperty = DISPLAY_PROPERTIES.find(
  d => d.kind === 'shader'
)!.properties.find(p => p.name === 'visible')!;

/** `display.point-draggable` (tickets 0494, 2858): whether a pointer can drag the cell's points. */
export const POINT_DRAGGABLE = 'point-draggable';

/** `display.readout` (D59 P4, ticket 2315): whether the drawing shows its value under the pointer. */
export const READOUT = 'readout';

/** The property every drawing has: how to draw its meaning (D27 §5). */
const TYPE = 'type';

/**
 * A drawn cell's own screen variables (D33 §2, ticket 0388): a list of
 * names, horizontal first. Like `type` it is on every drawing and is not
 * declared per drawing; the schema checks it is a list of strings, and
 * the pipeline checks the names, the length and where it appears.
 */
export const AXES = 'axes';

/** One display problem: the property it is about and what is wrong. */
export interface DisplayProblem {
  key: string;
  message: string;
  /** The limit it is (ticket 1317), when it is not a mistake. */
  limit?: LimitId;
  /**
   * `display-not-applicable` (ticket 0417): the drawing does not
   * declare `key`, though another drawing does. Not a mistake in the
   * definition: the property is kept, ignored while the cell draws
   * this, and applies again if it draws something that declares it.
   */
  code?: 'display-not-applicable';
}

/** Every declared name, for "did you mean". */
function allNames(): string[] {
  const names = new Set<string>([TYPE, AXES]);
  for (const d of DISPLAY_PROPERTIES) for (const p of d.properties) names.add(p.name);
  return [...names];
}

function declarationsNamed(name: string): { drawing: DrawingDisplay; prop: DisplayProperty }[] {
  const out: { drawing: DrawingDisplay; prop: DisplayProperty }[] = [];
  for (const drawing of DISPLAY_PROPERTIES) {
    const prop = drawing.properties.find(p => p.name === name);
    if (prop) out.push({ drawing, prop });
  }
  return out;
}

/**
 * Whether a name is defined by the definition or a library (ticket
 * 2053): what the schema check asks of a color property's single word.
 */
export type NameTest = (name: string) => boolean;

/**
 * Why `value` does not fit `prop`, or null when it does. With
 * `expressions` (the schema check of a display), a non-empty
 * string is accepted for a `number` property: it is an expression, and
 * the compiler checks it. `isDefined` says which single words are
 * defined names, for a color property (ticket 2053).
 */
function valueProblem(
  prop: DisplayProperty,
  value: unknown,
  expressions = false,
  isDefined?: NameTest
): string | null {
  const got = describe(value);
  switch (prop.type) {
    case 'number':
      if (prop.auto && value === 'auto') return null;
      if (prop.none && value === 'none') return null;
      if (typeof value === 'string' && prop.keywords?.includes(value)) return null;
      if (expressions && typeof value === 'string' && value.trim() !== '') return null;
      // Ticket 2179: a list of numbers, of any length (ticket 2372).
      if (prop.list && Array.isArray(value)) {
        return value.every(v => typeof v === 'number' && Number.isFinite(v))
          ? null
          : `expected a list of numbers, such as [0] or [-1, 0, 1], got ${JSON.stringify(value)}`;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        const kinds = [
          'a number',
          ...(prop.auto ? ['"auto"'] : []),
          ...(prop.none ? ['"none"'] : []),
          ...(prop.keywords ?? []).map(k => JSON.stringify(k)),
          ...(prop.list ? ['a list of numbers'] : []),
        ];
        if (expressions) kinds.push('an expression');
        const list =
          kinds.length > 2
            ? `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}`
            : kinds.join(' or ');
        return `expected ${list}, got ${got}`;
      }
      if (prop.min !== undefined && value < prop.min) {
        return `expected a number of at least ${prop.min}, got ${value}`;
      }
      if (prop.max !== undefined && value > prop.max) {
        return `expected a number of at most ${prop.max}, got ${value}`;
      }
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : `expected true or false, got ${got}`;
    case 'condition':
      return typeof value === 'boolean' || (typeof value === 'string' && value.trim() !== '')
        ? null
        : `expected a condition, such as "x^2 + y^2 < 1", or true or false, got ${got}`;
    case 'offset':
      return Array.isArray(value) &&
        value.length === 2 &&
        value.every(v => typeof v === 'number' && Number.isFinite(v))
        ? null
        : `expected two numbers [dx, dy] in CSS pixels, such as [0, -8], got ${
            Array.isArray(value) ? JSON.stringify(value) : got
          }`;
    case 'dash':
      return dashProblem(value);
    case 'names':
      return Array.isArray(value) &&
        value.length > 0 &&
        value.every(v => typeof v === 'string' && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(v))
        ? null
        : `expected a list of names, such as ["a", "b"], got ${
            Array.isArray(value) ? JSON.stringify(value) : got
          }`;
    case 'enum':
      return typeof value === 'string' &&
        (prop.values?.includes(value) ||
          (expressions && prop.expression === true && isChoiceExpressionText(value, isDefined)))
        ? null
        : `expected one of ${(prop.values ?? []).map(v => JSON.stringify(v)).join(', ')}, got ${got}`;
    case 'color': {
      if (prop.auto && value === 'auto') return null;
      if (prop.none && value === 'none') return null;
      const keywords = [...(prop.auto ? ['"auto"'] : []), ...(prop.none ? ['"none"'] : [])];
      const or = keywords.join(' or ');
      if (typeof value !== 'string') {
        return `expected a CSS color as a string${or === '' ? '' : `, or ${or}`}, got ${got}`;
      }
      // Ticket 1317: a color expression, which the compiler checks;
      // ticket 2053: a defined name alone is one too.
      if (expressions && prop.expression && isColorExpressionText(value, isDefined)) return null;
      const color = parseCssColor(value);
      return color.ok ? null : color.message;
    }
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/**
 * The schema-level check: each property must be declared by some
 * drawing, with a value that one of its declarations accepts. Returns
 * the properties that pass and one problem per property that does not.
 *
 * `level` is `plot` for the definition's `display` and `cell` for a
 * cell's. `type` is a cell property: at plot level it is reported.
 * `isDefined` names the definition's and the libraries' names: a color
 * property's single word that is one is an expression (ticket 2053).
 */
export function checkDisplay(
  input: unknown,
  level: 'plot' | 'cell',
  isDefined?: NameTest
): { display: Record<string, DisplayValue> | undefined; problems: DisplayProblem[] } {
  if (input === undefined) return { display: undefined, problems: [] };
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {
      display: undefined,
      problems: [{ key: '', message: `expected an object, got ${describe(input)}` }],
    };
  }
  const display: Record<string, DisplayValue> = {};
  const problems: DisplayProblem[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (key === TYPE) {
      if (level === 'plot') {
        problems.push({
          key,
          message: '`display.type` picks how one cell is drawn; set it on the cell',
        });
      } else if (renamedTypeMessage(value) !== undefined) {
        problems.push({ key, message: renamedTypeMessage(value)! });
      } else if (isPrimitive(value)) {
        // Checked against the cell's meaning by the reconciler (D27 §5).
        display[key] = value;
      } else {
        problems.push({ key, message: `expected a string, got ${describe(value)}` });
      }
      continue;
    }
    if (key === AXES) {
      if (level === 'plot') {
        problems.push({
          key,
          message: 'display.axes is per cell; to rename the axes of every cell, set view.axes',
        });
      } else if (Array.isArray(value) && value.every(v => typeof v === 'string')) {
        display[key] = [...(value as string[])];
      } else {
        problems.push({
          key,
          message: `expected a list of names, such as ["p", "q"], got ${describe(value)}`,
        });
      }
      continue;
    }
    const moved = movedValue(key, value) ?? movedFillValue(key, value);
    if (moved !== undefined) {
      problems.push({ key, message: moved });
      continue;
    }
    const decls = declarationsNamed(key);
    if (level === 'plot' && (key === VISIBLE.name || key === POINT_DRAGGABLE)) {
      // D47 N7: at plot level, the default for every drawing.
      if (typeof value === 'boolean') display[key] = value;
      else {
        problems.push({
          key,
          message:
            `a plot-level \`${key}\` is true or false, the default for every drawing; ` +
            `a condition is written on a cell, got ${describe(value)}`,
        });
      }
      continue;
    }
    // D59 P4: a plot-level `readout` is every cell's, a condition too.
    if (level === 'plot' && key !== READOUT && decls.some(d => d.prop.type === 'condition')) {
      // D36 M6: the plot-level display is closed to constants (ticket 0431).
      problems.push({
        key,
        message: `${key} is per cell; it reads x and y, which a plot-level value cannot`,
      });
      continue;
    }
    if (decls.length === 0) {
      const renamed = Object.hasOwn(RENAMED_PROPERTIES, key) ? RENAMED_PROPERTIES[key] : undefined;
      // D58's renames, then D47's (N4): an old name names its replacement.
      const d47 = d58Message(key) ?? renamedMessage(key, (input as Record<string, unknown>)[TYPE]);
      problems.push({
        key,
        message:
          key === 'colorValue'
            ? replacedColorValue(input as Record<string, unknown>)
            : key === 'coloring'
              ? replacedColoring(input as Record<string, unknown>)
              : key === 'gridReColor' || key === 'gridImColor'
                ? replacedGridColor(key, input as Record<string, unknown>)
                : (OLD_COLOR_KEYS as readonly string[]).includes(key)
                  ? replacedColorKey(key, input as Record<string, unknown>)
                  : renamed !== undefined
                    ? renamedThen(key, renamed)
                    : d47 !== undefined
                      ? d47
                      : `unknown display property \`${key}\`${didYouMean(key, allNames())}`,
      });
      continue;
    }
    const why = decls.map(d => valueProblem(d.prop, value, true, isDefined));
    if (why.some(w => w === null)) {
      display[key] = value as DisplayValue;
    } else {
      problems.push({ key, message: `\`${key}\`: ${why[0]}` });
    }
  }
  return { display, problems };
}

/**
 * Whether a display value is an expression for the compiler (ticket
 * 0063): a non-empty string for a property some drawing declares as a
 * `number`, other than `"auto"` where that is accepted; or, for a
 * `color` property some drawing declares with `expression` (ticket 1317),
 * a string that is not a CSS color (`isColorExpressionText`); or, for an
 * `enum` property declared so (ticket 2693), one that is none of its values.
 */
function isExpression(key: string, value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  if (isCondition(key)) return true;
  // Ticket 1317 (D40 C2): a color property's string is an expression
  // when some drawing takes one there, it is not a keyword the property
  // accepts, and it is not a CSS color, nor a hex (a misspelled color
  // keeps its did-you-mean). A single word passed the schema check only
  // as a CSS color or a defined name (ticket 2053), so here a word that
  // is not a CSS color is a defined name.
  const colors = declarationsNamed(key).filter(d => d.prop.type === 'color');
  if (colors.length > 0) {
    if (!colors.some(d => d.prop.expression)) return false;
    if (value === 'auto' && colors.some(d => d.prop.auto)) return false;
    if (value === 'none' && colors.some(d => d.prop.none)) return false;
    return isColorExpressionText(value, () => true);
  }
  const choices = choicesOf(key);
  if (choices) return !choices.includes(value) && isChoiceExpressionText(value, () => true);
  const numbers = declarationsNamed(key).filter(d => d.prop.type === 'number');
  if (numbers.length === 0) return false;
  if (value === 'auto' && numbers.some(d => d.prop.auto)) return false;
  if (value === 'none' && numbers.some(d => d.prop.none)) return false;
  if (numbers.some(d => d.prop.keywords?.includes(value))) return false;
  return numbers.length === declarationsNamed(key).length;
}

/**
 * Whether a color property's string is an expression rather than a CSS
 * color (D40 C2, ticket 1317): `parseCssColor` refuses it, and it is not
 * a hex, which is a misspelled CSS color. A single word is an expression
 * when `isDefined` says it is a defined name (`"warm"` with
 * `warm := color('#f80')`, ticket 2053), and otherwise a misspelled CSS
 * color (`"tomatoe"`), which keeps its did-you-mean.
 */
export function isColorExpressionText(value: string, isDefined?: NameTest): boolean {
  if (value.trim() === '' || parseCssColor(value).ok) return false;
  if (/^\s*#\S*\s*$/.test(value)) return false;
  const word = /^\s*([A-Za-z]+)\s*$/.exec(value);
  return word === null || isDefined?.(word[1]) === true;
}

/**
 * Whether an `enum` property's string that is none of its values is an
 * expression (ticket 2693): a single word is one only when it is a
 * defined name, and otherwise a misspelled choice.
 */
function isChoiceExpressionText(value: string, isDefined?: NameTest): boolean {
  if (value.trim() === '') return false;
  const word = /^\s*([\p{L}_][\p{L}\p{N}_-]*)\s*$/u.exec(value);
  return word === null || isDefined?.(word[1]) === true;
}

/** The strings an `enum` property that takes an expression may be (ticket 2693), or undefined. */
export function choicesOf(key: string): readonly string[] | undefined {
  return declarationsNamed(key).find(d => d.prop.type === 'enum' && d.prop.expression)?.prop.values;
}

/** The expressions among `expressions` that give one of a few strings: `CellInput.choices`. */
export function choicesFor(
  expressions: Readonly<Record<string, string>>
): Record<string, readonly string[]> | undefined {
  const out: Record<string, readonly string[]> = {};
  for (const key of Object.keys(expressions)) {
    const values = choicesOf(key);
    if (values) out[key] = values;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Whether `key` is a color property (ticket 1317): its expression goes to math in `CellInput.colors`. */
export function isColorProperty(key: string): boolean {
  return declarationsNamed(key).some(d => d.prop.type === 'color');
}

/**
 * The keys among a cell's display expressions that take a color, or
 * undefined when none does: what the plot passes as `CellInput.colors`
 * (ticket 1317).
 */
export function colorsFor(expressions: Readonly<Record<string, string>>): string[] | undefined {
  const colors = Object.keys(expressions).filter(isColorProperty);
  return colors.length > 0 ? colors : undefined;
}

/**
 * The expressions among `expressions` whose property takes a list of
 * numbers (D58 P9, ticket 2272), of any length (ticket 2372):
 * `CellInput.lists`, so math plans each as a list.
 */
export function listsFor(
  expressions: Readonly<Record<string, string>>
): Record<string, true> | undefined {
  const out: Record<string, true> = {};
  for (const key of Object.keys(expressions)) {
    if (takesList(key)) out[key] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Whether a property takes a list of numbers (ticket 2272). */
export function takesList(key: string): boolean {
  return declarationsNamed(key).some(d => d.prop.list === true);
}

/**
 * Whether drawing `kind` takes a color expression for `key` (ticket
 * 1317): its own declaration of the property says `expression: true`.
 */
export function takesColorExpression(kind: string, key: string): boolean {
  const prop = DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties.find(p => p.name === key);
  return prop?.type === 'color' && prop.expression === true;
}

/**
 * A display's expression-valued properties: a cell's go to the compiler
 * (`CellInput.display`); the plot level's are folded by
 * `resolvePlotDisplay`. Empty when it has none.
 */
export function displayExpressions(
  display: Readonly<Record<string, DisplayValue>> | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(display ?? {})) {
    if (key !== TYPE && key !== AXES && isExpression(key, value)) out[key] = value;
    // A condition written `true` or `false` is the same as the text (D36);
    // but `visible` (D47 N7, ticket 2102), `readout` and `point-draggable`
    // written so are the viewer's alone.
    else if (
      typeof value === 'boolean' &&
      isCondition(key) &&
      key !== VISIBLE.name &&
      key !== READOUT &&
      key !== POINT_DRAGGABLE
    ) {
      out[key] = String(value);
    }
  }
  return out;
}

/**
 * What an undefined value of `key` means on drawing `kind` (D38 §2, R2;
 * ticket 0520), or undefined when the drawing declares no number
 * property `key`.
 */
export function undefinedMeaning(kind: string, key: string): 'not-drawn' | 'unset' | undefined {
  const prop = DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties.find(p => p.name === key);
  return prop?.type === 'number' ? (prop.undefined ?? 'unset') : undefined;
}

/** Whether `key` is a condition property (`omit`, D36): never a renderer's. */
export function isCondition(key: string): boolean {
  return declarationsNamed(key).some(d => d.prop.type === 'condition');
}

/**
 * The plot-level `display` with each expression that folds from
 * constants folded to a number (D16, ticket 0431), or to one color, kept
 * as the CSS text the layers read (`cssColor`; ticket 2068). A folded
 * value must fit some drawing's declaration, as a number written there
 * must (`checkDisplay`); one that does not, or that does not parse, is a
 * problem and is left out, so the cascade's default applies (D28).
 *
 * One that reads a name (a slider, a definition, an axis, a host value,
 * `value` or a fitted range) does not fold: the evaluators throw
 * `ReadsCellError`, and it is returned in `inherited`, as written, to be
 * written on every cell that does not set the property (D58 P11, ticket
 * 2277; `inheritDisplay`). An `Error` with a code (`NotSupportedError`)
 * gives the problem that code.
 */
export function resolvePlotDisplay(
  display: Readonly<Record<string, DisplayValue>> | undefined,
  evaluate: (source: string) => number,
  evaluateColor: (source: string, key: string) => Rgba | null
): {
  display: Record<string, DisplayValue> | undefined;
  problems: DisplayProblem[];
  inherited: Record<string, string>;
} {
  const expressions = displayExpressions(display);
  if (display === undefined || Object.keys(expressions).length === 0) {
    return { display, problems: [], inherited: {} };
  }
  const out: Record<string, DisplayValue> = { ...display };
  const problems: DisplayProblem[] = [];
  const inherited: Record<string, string> = {};
  for (const [key, source] of Object.entries(expressions)) {
    delete out[key];
    if (isColorProperty(key)) {
      let rgba: Rgba | null;
      try {
        rgba = evaluateColor(source, key);
      } catch (e) {
        if (e instanceof ReadsCellError) inherited[key] = source;
        else problems.push({ key, message: (e as Error).message, ...errorLimit(e) });
        continue;
      }
      if (rgba === null) {
        problems.push({
          key,
          message: `\`${key}\`: \`${source}\` is not a color: one of its numbers is not finite`,
        });
      } else out[key] = cssColor(rgba);
      continue;
    }
    // A list of numbers (ticket 2272) is planned per cell, as one that
    // reads a name is: math plans its members. So are a condition and a choice.
    if (takesList(key) || isCondition(key) || choicesOf(key)) {
      inherited[key] = source;
      continue;
    }
    let value: number;
    try {
      value = evaluate(source);
    } catch (e) {
      if (e instanceof ReadsCellError) inherited[key] = source;
      else problems.push({ key, message: (e as Error).message, ...errorLimit(e) });
      continue;
    }
    const why = declarationsNamed(key).map(d => valueProblem(d.prop, value));
    if (why.some(w => w === null)) out[key] = value;
    else problems.push({ key, message: `\`${key}\`: ${why[0]}, from \`${source}\`` });
  }
  return { display: out, problems, inherited };
}

/**
 * The cells with the plot-level expressions that read a name written on
 * each cell that does not set the property itself (D58 P11, ticket
 * 2277): exactly as if the author had written them there. Shader cells
 * (D31) are left as they are. `keys` holds, by cell id, the properties
 * a cell took this way, so their diagnostics are the plot's.
 */
export function inheritDisplay<C extends { id: string; display?: Record<string, DisplayValue> }>(
  cells: readonly C[],
  inherited: Readonly<Record<string, string>>,
  isShader: (cell: C) => boolean
): { cells: C[]; keys: Map<string, Set<string>> } {
  const keys = new Map<string, Set<string>>();
  if (Object.keys(inherited).length === 0) return { cells: [...cells], keys };
  const out = cells.map(cell => {
    if (isShader(cell)) return cell;
    const taken = Object.keys(inherited).filter(k => cell.display?.[k] === undefined);
    if (taken.length === 0) return cell;
    keys.set(cell.id, new Set(taken));
    const display: Record<string, DisplayValue> = { ...cell.display };
    for (const k of taken) display[k] = inherited[k];
    return { ...cell, display };
  });
  return { cells: out, keys };
}

/**
 * The renderer kinds that draw each drawing a property may vary on, as
 * `plot-types/main.ts`'s table has them (a test checks they agree).
 */
export const PER_SAMPLE_RENDERERS: Readonly<Record<PerSampleDrawing, readonly string[]>> = {
  'explicit-curve': ['explicit2D'],
  'implicit-curve': ['implicit2D'],
  'scalar-field': ['scalarField'],
  'complex-field': ['complexField'],
  'condition-region': ['conditionRegion'],
  'point-set': ['points'],
  'parametric-curve': ['parametric2D'],
  trajectory: ['parametric2D', 'points'],
  line: ['polyline'],
  circle: ['circle'],
  polygon: ['polygon'],
  segment: ['segment'],
  text: ['text'],
};

/**
 * Per drawing, the properties its renderers declare `perSample` (tickets
 * 0065, 0400), for the compiler (`CellInput.perSample`): it lets them
 * vary over that drawing, and still reports them on any other.
 */
export const PER_SAMPLE_PROPERTIES: PerSample = Object.fromEntries(
  (Object.entries(PER_SAMPLE_RENDERERS) as [PerSampleDrawing, readonly string[]][]).map(
    ([drawing, kinds]) => [
      drawing,
      [
        ...new Set(
          DISPLAY_PROPERTIES.filter(d => kinds.includes(d.kind))
            .flatMap(d => d.properties.filter(p => p.perSample))
            .map(p => p.name)
        ),
      ],
    ]
  )
);

/**
 * Those of them that may vary across one drawing too, for the compiler
 * (`CellInput.perPixel`, ticket 2547): the fills `render/webgpu/shapes.ts`
 * computes per pixel.
 */
export const PER_PIXEL_PROPERTIES: PerSample = {
  circle: ['circle-fill-color', 'circle-fill-opacity'],
  polygon: ['polygon-fill-color', 'polygon-fill-opacity'],
};

/**
 * The value for `CellInput.colorDefaults` (D40 C12, ticket 2062): from
 * each color declaration whose default is an expression, that default,
 * by the drawable kinds its renderer draws (`PER_SAMPLE_RENDERERS`). A
 * default is left out when the cell's color comes from elsewhere, which
 * math cannot see: a `color` on the plot, or a `color` on the cell that
 * is not an expression (a CSS color, `"none"`). A cell's color
 * expression keeps the default: math plans it in
 * the expression's place when the expression is in error (ticket 2079).
 * Undefined when every kind is left out.
 */
export function colorDefaultsFor(
  cellDisplay: Readonly<Record<string, DisplayValue>> | undefined,
  plotDisplay: Readonly<Record<string, DisplayValue>> | undefined
): Partial<Record<PerSampleDrawing, Record<string, string>>> | undefined {
  const cell = cellDisplay ?? {};
  const plot = plotDisplay ?? {};
  const out: Partial<Record<PerSampleDrawing, Record<string, string>>> = {};
  for (const [drawing, kinds] of Object.entries(PER_SAMPLE_RENDERERS) as [
    PerSampleDrawing,
    readonly string[],
  ][]) {
    for (const d of DISPLAY_PROPERTIES) {
      if (!kinds.includes(d.kind)) continue;
      for (const p of d.properties) {
        if (p.type !== 'color' || !p.expression || typeof p.default !== 'string') continue;
        if (!isColorExpressionText(p.default)) continue;
        if (plot[p.name] !== undefined) continue;
        const own = cell[p.name];
        if (own !== undefined && !isExpression(p.name, own)) continue;
        (out[drawing] ??= {})[p.name] = p.default;
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The value for `CellInput.boundaryLines` (ticket 2787): whether a region
 * the cell turns out to draw has a dashed boundary.
 */
export function boundaryLinesFor(
  cellDisplay: Readonly<Record<string, DisplayValue>> | undefined,
  plotDisplay: Readonly<Record<string, DisplayValue>> | undefined
): boolean {
  const dash = cellDisplay?.['region-line-dash'] ?? plotDisplay?.['region-line-dash'];
  return dash !== undefined && dash !== 'solid';
}

/**
 * `PER_SAMPLE_PROPERTIES` narrowed to the properties a cell writes as
 * expressions, or undefined when it writes none of them: what the plot
 * passes as `CellInput.perSample`.
 */
export function perSampleFor(expressions: Readonly<Record<string, string>>): PerSample | undefined {
  const out: Partial<Record<PerSampleDrawing, readonly string[]>> = {};
  for (const [drawing, names] of Object.entries(PER_SAMPLE_PROPERTIES) as [
    PerSampleDrawing,
    readonly string[],
  ][]) {
    const written = names.filter(n => expressions[n] !== undefined);
    if (written.length > 0) out[drawing] = written;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isPrimitive(value: unknown): value is DisplayValue {
  return typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number';
}

/**
 * Display properties that were renamed (ticket 0541), old name to new.
 * An old name is a schema problem that names the new one; it is not an
 * alias, so a definition says one thing one way.
 */
export const RENAMED_PROPERTIES: Readonly<Record<string, string>> = {
  contrast: 'complex-field-shading-contrast',
};

/**
 * The message for a name `RENAMED_PROPERTIES` renamed: its new name, or,
 * where D58 has since removed that one (`contrast`, ticket 2273), what
 * D58 says to write.
 */
function renamedThen(key: string, renamed: string): string {
  const now = afterD58(renamed);
  if (now === renamed) return `\`${key}\` is now \`${renamed}\``;
  return isPropertyName(now)
    ? `\`${key}\` is now \`${now}\` (a display property is named by the part it paints)`
    : `\`${key}\` became \`${renamed}\`, which is removed: ${now}`;
}

/**
 * A message for a value whose meaning moved to another property
 * (ticket 0542): `grid: "cartesian"` is now
 * `"complex-field-coordinates": "cartesian"` (D47).
 */
function movedValue(key: string, value: unknown): string | undefined {
  if (key !== 'grid' && key !== 'complex-field-grid') return undefined;
  if (value === 'polar' || value === 'cartesian') {
    return `\`"${key}": "${value}"\` is now \`"complex-field-coordinates": "${value}"\` (the lines are contour families, each off at a \`-contour-opacity\` of 0)`;
  }
  if (value === 'none') {
    return `\`"${key}": "none"\` is removed: the lines are contour families, each off at a \`-contour-opacity\` of 0: ${CF_FAMILIES_DRAWN}`;
  }
  return undefined;
}

/**
 * D58 P6 (ticket 2270): a shape's fill color is a color. `"none"` was no
 * fill, which is now `<shape>-fill-opacity` at 0, a circle's default; `"auto"`
 * was the outline's color, which the fill's default now is too (the
 * cell's palette color), or which it writes as `<shape>-fill-color`.
 */
function movedFillValue(key: string, value: unknown): string | undefined {
  const m = /^(circle|polygon)-fill-color$/.exec(key);
  if (m === null) return undefined;
  const opacity = `${m[1]}-fill-opacity`;
  if (value === 'none') {
    return `\`"${key}": "none"\` is removed: no fill is \`"${opacity}": 0\`${m[1] === 'circle' ? ', the default' : ''}`;
  }
  if (value === 'auto') {
    return `\`"${key}": "auto"\` is removed: the fill's color is the palette color by default, or the one \`${key}\` writes, drawn at \`${opacity}\``;
  }
  return undefined;
}

/** The properties D40 C8 folds into a color expression (tickets 2069, 2070). */
const OLD_COLOR_KEYS = ['colormap', 'min', 'max'] as const;

/**
 * D40 C8's rewrite table: the color expression that says what
 * `colormap`, `min` and `max` in `display` said of the number `number`
 * (`colorValue`'s text on a curve, `value` on a field). `colormap` of
 * the map (`'viridis'` when no `colormap`), of `normalize` over
 * the written ends, an absent or `"auto"` end `@min` or `@max`; with neither end
 * written, `normalize(number)`, or `centered(number)` for a diverging
 * map (today's centering, C11).
 */
export function colorFromOldKeys(
  number: string,
  display: Readonly<Record<string, unknown>>
): string {
  const text = (v: unknown) => (typeof v === 'string' ? v : String(v));
  const map = COLOR_MAPS.find(m => m.name === display.colormap) ?? COLOR_MAPS[0];
  const written = (k: 'min' | 'max') => display[k] !== undefined && display[k] !== 'auto';
  let inner: string;
  if (written('min') || written('max')) {
    const end = (k: 'min' | 'max') => (written(k) ? text(display[k]) : `@${k}(${number})`);
    inner = `normalize(${number}, ${end('min')}, ${end('max')})`;
  } else {
    inner = map.kind === 'diverging' ? `centered(${number})` : `normalize(${number})`;
  }
  return `colormap(${inner}, '${map.name}')`;
}

/** `colormap`, `min`, `max` as the display writes them, in that order, as message text. */
function oldKeysWritten(display: Readonly<Record<string, unknown>>): string[] {
  return OLD_COLOR_KEYS.filter(k => display[k] !== undefined);
}

/**
 * D40 C8 (ticket 2069): what replaces `colorValue` in this display, as a
 * message. `colorValue` is declared by no drawing; a display that writes
 * it is told the color expression that says the same, spelled out from
 * its own `colorValue`, `colormap`, `min`, `max` and `color`. Nothing is
 * rewritten for the author: the message is the whole fix.
 */
export function replacedColorValue(display: Readonly<Record<string, unknown>>): string {
  const value = display.colorValue;
  if (value === 'none') return '`colorValue` was removed; delete it';
  const old = oldKeysWritten(display);
  const remove = old.length > 0 ? ` and remove ${old.map(k => `\`${k}\``).join(', ')}` : '';
  const written = ['line-color', 'point-color', 'color'].find(k => display[k] !== undefined);
  const color = written === undefined ? undefined : display[written];
  if (typeof color === 'string' && parseColor(color) === null) {
    return `\`colorValue\` was removed and \`${written}\` already colors this drawing; delete \`colorValue\`${remove}`;
  }
  let expression = colorFromOldKeys(typeof value === 'string' ? value : String(value), display);
  if (typeof color === 'string') expression = `fallback(${expression}, color('${color}'))`;
  // D47: the key is the drawing's; a written one says which drawing it is.
  if (written === 'line-color' || written === 'point-color') {
    return `\`colorValue\` is now a color expression: write \`"${written}": "${expression}"\`${remove}`;
  }
  return (
    `\`colorValue\` is now a color expression: write \`"line-color": "${expression}"\` ` +
    `(\`"point-color"\` on points)${remove}`
  );
}

/**
 * D40 C8 (ticket 2070): what replaces `key` (`colormap`, `min` or `max`)
 * in this display, as a message. No drawing declares them, and the check
 * does not know what the cell draws, so the message is built from the
 * display alone: beside `colorValue`, a pointer to that message, which
 * names all three; beside a written `color`, which already wins, delete
 * it; else the first of the three the display writes carries the color
 * a heatmap writes instead (its number is `@value`), and the others point
 * to it.
 */
export function replacedColorKey(key: string, display: Readonly<Record<string, unknown>>): string {
  if (display.colorValue !== undefined && display.colorValue !== 'none') {
    return `\`${key}\` was removed with \`colorValue\`; see the message there`;
  }
  const fill = display['complex-field-color'] ?? display.color;
  if (fill === undefined && (display.coloring === 're' || display.coloring === 'im')) {
    return `\`${key}\` was removed with \`coloring\`; see the message there`;
  }
  const color = ['scalar-field-color', 'color'].find(k => display[k] !== undefined);
  if (color !== undefined) {
    return `\`${key}\` was removed and \`${color}\` already colors this drawing; delete it`;
  }
  const old = oldKeysWritten(display);
  const first = old[0] ?? key;
  if (key !== first) return `\`${key}\` was removed with \`${first}\`; see the message there`;
  const remove = old.map(k => `\`${k}\``).join(', ');
  return (
    `\`${key}\` is now part of the color: on a scalar field write ` +
    `\`"scalar-field-color": "${colorFromOldKeys('@value', display)}"\` and remove ${remove}`
  );
}

/**
 * D40 C8, C12 (ticket 2071): what replaces `coloring` in this display, as
 * a message. No drawing declares it: a complex field is filled by
 * `color`, whose default is the phase coloring. A written `color` won
 * over `coloring`, so beside one the fix is to delete it. A part, `re` or
 * `im`, is C8's rewrite from the display's own values (`colorFromOldKeys`
 * over `re(@value)` or `im(@value)`), with a shading strength of 0 and
 * both fade strengths 0, which keep that fill's old pixels but where a
 * value leaves f32's range (it was never shaded or faded, C13). Nothing is rewritten for the author.
 */
export function replacedColoring(display: Readonly<Record<string, unknown>>): string {
  const value = display.coloring;
  const color = ['complex-field-color', 'color'].find(k => display[k] !== undefined);
  if (color !== undefined) {
    return `\`coloring\` is removed and \`${color}\` already says what fills the plane: delete \`coloring\``;
  }
  if (value === 'phase') {
    return "`coloring` is removed: the phase coloring is a complex field's default fill, so delete `coloring`";
  }
  if (value === 'none')
    return '`coloring` is removed: for the contour lines alone write `"complex-field-color": "none"`';
  if (value === 're' || value === 'im') {
    const part = value === 're' ? 'real' : 'imaginary';
    const old = oldKeysWritten(display);
    const remove = old.length > 0 ? ` and remove ${old.map(k => `\`${k}\``).join(', ')}` : '';
    return (
      `\`coloring\` is removed: to fill by the ${part} part write ` +
      `\`"complex-field-color": "${colorFromOldKeys(`${value}(@value)`, display)}"\`, ` +
      `\`"complex-field-shading-strength": 0\`, \`"complex-field-zero-fade-strength": 0\` and \`"complex-field-pole-fade-strength": 0\`${remove}`
    );
  }
  return '`coloring` is removed: the fill is `complex-field-color`, a color, a color expression or `"none"`';
}

/**
 * Ticket 2101: what replaces `gridReColor` or `gridImColor` in this
 * display, as a message. No drawing declares them. `gridReColor` colored
 * the first family whatever `coordinates` made it (on a polar grid, the
 * circles of constant modulus); since D58 P8 (ticket 2274) each family
 * has its own color, `complex-field-<f>-contour-color`, so the rewrite
 * names the family the display's coordinates draw. Nothing is rewritten
 * for the author: the message is the whole fix.
 */
export function replacedGridColor(
  key: 'gridReColor' | 'gridImColor',
  display: Readonly<Record<string, unknown>>
): string {
  const first = key === 'gridReColor';
  const cartesian =
    display['complex-field-coordinates'] === 'cartesian' || display.coordinates === 'cartesian';
  const f = cartesian ? (first ? 're' : 'im') : first ? 'mag' : 'phase';
  const family = first ? 'first' : 'second';
  return (
    `\`${key}\` is removed: the ${family} family of lines is colored by \`complex-field-${f}-contour-color\`; ` +
    `write \`"complex-field-${f}-contour-color": ${JSON.stringify(display[key])}\``
  );
}

/**
 * The schema the spec uses for a `display`: `checkDisplay`, throwing
 * its first problem. Lenient parsing (`parsePlotSpecParts`) calls
 * `checkDisplay` directly so it can report every problem and keep the
 * rest.
 */
export function displaySchema(level: 'plot' | 'cell', isDefined?: () => NameTest | undefined) {
  return {
    parse(input: unknown, path: Path = []): Record<string, DisplayValue> {
      const { display, problems } = checkDisplay(input, level, isDefined?.());
      if (problems.length > 0) {
        const [p] = problems;
        throw new SchemaError(p.key === '' ? path : [...path, p.key], p.message);
      }
      return display ?? {};
    },
  };
}

/** The problem of a cell property that none of the `drawings` the cell draws declares. */
function undeclared(
  key: string,
  drawings: readonly (typeof DISPLAY_PROPERTIES)[number][]
): DisplayProblem {
  const others = declarationsNamed(key).map(d => withArticle(d.drawing.label));
  const drawn = drawings.map(d => withArticle(d.label));
  const properties = new Set(drawings.flatMap(d => d.properties.map(p => p.name)));
  const names = [...properties].map(name => `\`${name}\``).join(', ');
  if (others.length > 0) {
    // Ticket 0417: declared by another drawing, so the cell's statement
    // may draw that again; kept and ignored, not an error.
    return {
      key,
      message:
        `\`${key}\` does not apply to ${drawn.join(' or ')}, only to ` +
        `${others.join(' or ')}; it is kept and ignored while the cell draws ` +
        `${drawn.join(' and ')}. Its properties: ${names}, \`type\``,
      code: 'display-not-applicable',
    };
  }
  return {
    key,
    message:
      `${drawn.join(' or ')} has no display property \`${key}\`. ` +
      `Its properties: ${names}, \`type\``,
  };
}

/**
 * The display problems of a cell drawn in parts of several kinds (ticket
 * 1374), once per property, from each part's resolution: that a property
 * does not apply only when it applies to no part, since each part takes
 * the properties its kind declares.
 */
export function partProblems(
  kinds: readonly string[],
  parts: readonly { problems: readonly DisplayProblem[] }[]
): DisplayProblem[] {
  const out = new Map<string, DisplayProblem>();
  for (const p of parts.flatMap(part => part.problems)) {
    if (out.has(p.key)) continue;
    if (p.code !== 'display-not-applicable') out.set(p.key, p);
    else if (parts.every(o => o.problems.some(q => q.key === p.key && q.code === p.code))) {
      const drawings = DISPLAY_PROPERTIES.filter(d => kinds.includes(d.kind));
      out.set(p.key, undeclared(p.key, drawings));
    }
  }
  return [...out.values()];
}

/**
 * The display one drawing uses: its declared properties, each from the
 * cell, else the plot, else the theme's default when it has one, else
 * the declaration's default (cell ▷ plot ▷ theme ▷ default). `type` is
 * passed through from the cell. A cell property the drawing does not
 * declare is a problem, coded `display-not-applicable` when another
 * drawing declares it (ticket 0417); a plot-level one is a default
 * meant for other drawings and is skipped.
 *
 * A kind with no declarations keeps the plain merge and reports
 * nothing.
 */
export function resolveDisplay(
  kind: string,
  plotDisplay: Readonly<Record<string, DisplayValue>> | undefined,
  cellDisplay: Readonly<Record<string, DisplayValue>> | undefined,
  /** Defaults that win over the declared ones: the plot theme's (ticket 0312). */
  defaults?: Readonly<Record<string, DisplayValue>>
): { display: Record<string, DisplayValue>; problems: DisplayProblem[] } {
  const drawing = DISPLAY_PROPERTIES.find(d => d.kind === kind);
  if (!drawing) return { display: { ...plotDisplay, ...cellDisplay }, problems: [] };
  const display: Record<string, DisplayValue> = {};
  const problems: DisplayProblem[] = [];
  const cell = cellDisplay ?? {};
  for (const key of Object.keys(cell)) {
    if (key === TYPE || key === AXES || drawing.properties.some(p => p.name === key)) continue;
    problems.push(undeclared(key, [drawing]));
  }
  if (cell[TYPE] !== undefined) display[TYPE] = cell[TYPE];
  if (cell[AXES] !== undefined) display[AXES] = cell[AXES];
  for (const prop of drawing.properties) {
    // A condition is the compiler's (D36): checked and computed there.
    if (prop.type === 'condition') continue;
    const own = cell[prop.name];
    const fromPlot = plotDisplay?.[prop.name];
    if (own !== undefined && valueProblem(prop, own) === null) display[prop.name] = own;
    else if (fromPlot !== undefined && valueProblem(prop, fromPlot) === null) {
      display[prop.name] = fromPlot;
    } else {
      const fallback = defaults?.[prop.name] ?? prop.default;
      // A property with no default (ticket 1317) is left unset; so is a
      // default color that is an expression, which the plan carries
      // (D40 C12, ticket 2062).
      const planned =
        prop.type === 'color' && typeof fallback === 'string' && isColorExpressionText(fallback);
      if (fallback !== undefined && !planned) display[prop.name] = fallback;
    }
    if (own !== undefined) {
      const why = valueProblem(prop, own);
      if (why !== null) problems.push({ key: prop.name, message: `\`${prop.name}\`: ${why}` });
    }
  }
  return { display, problems };
}

function withArticle(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}

// ---- colors ----

/**
 * An opacity display property (`line-opacity`, ticket 2132), as a number
 * in [0, 1]: 1 when it is not set or not a finite number.
 */
export function readOpacity(display: Readonly<Record<string, unknown>>, key: string): number {
  const v = display[key];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

/**
 * Parse a color in any CSS Color 4 notation (math's `parseCssColor`:
 * hex, a name, `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`,
 * `oklch()`, `color()`), as RGBA in 0–1, clamped to sRGB because the
 * callers upload it. Null for anything else.
 */
export function parseColor(input: string): [number, number, number, number] | null {
  const color = parseCssColor(input);
  return color.ok ? [...clampColor(color.rgba)] : null;
}

/** One color as the CSS string the layers read with `parseColor` (ticket 1317). */
export function cssColor(c: Rgba): string {
  // No exponent: a channel below 1e-6 is 0 to any screen.
  const n = (v: number) => (Math.abs(v) < 1e-6 ? '0' : String(v));
  return `color(srgb ${n(c[0])} ${n(c[1])} ${n(c[2])} / ${n(c[3])})`;
}

/** Every CSS color name `parseColor` accepts, for tests and docs. */
export { CSS_COLOR_NAMES };
