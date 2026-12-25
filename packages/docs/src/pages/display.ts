/**
 * `/display`, the display properties (ticket 2123): every key of a
 * cell's `display`, and of the plot's `style`, built from the plot
 * package's property specification (`PROPERTY_SPEC`, ticket 2103), not
 * from a list of its own.
 *
 * The page opens on the naming pattern and a filter, then a section per
 * drawing type, the bare names (`type`, `axes`, `omit`, `visible`)
 * first and the plot's style last. Each section opens on an index, one
 * row per property (name, type, default, one line), and every row links
 * to the property's entry in the same section. Entries that share a stem
 * (`circle-line-dash`, `polygon-line-dash`) say what is true of their
 * type and link the first entry for the rest, so no entry repeats
 * another's sentence. The page opens on the naming rule: a type's body
 * is named bare, anything layered on it is a named part with the same
 * attributes everywhere (`PART_ATTRIBUTES`, shown as a table), and zero
 * turns a part off. A part a drawing paints beside its body (a label's
 * halo, a line's heads, a field's contours) sits under a heading of its
 * own, as do a field's shading and where its contours fall, and a
 * complex field's fades. "How a value is read" closes the page: the
 * rules every property follows.
 *
 * The docs test checks that every specified property has an entry and
 * every entry a specified property, that every sample parses, and that
 * no two entries share a paragraph.
 */
import { THEME_NAMES } from '@versiera/plot';
import { DEFAULT_STYLE, themeStyle, styleValue } from '@versiera/plot/internals';
import {
  PART_ATTRIBUTES,
  PROPERTY_SPEC,
  partPropertyNames,
  type DrawingSpec,
  type PartDeclaration,
  type PropertySpec,
} from '@versiera/plot/properties';
import { DRAWINGS } from '@versiera/core/analysis';
import { codeBlock } from '../code-block.js';
import { renderInline, renderMarkdown } from '../markdown.js';
import { formatReference } from './reference-format.js';
import { compactJson, renderEntry, type ReferenceLink } from './reference-entry.js';
import {
  apiHref,
  definitionHref,
  displayHref,
  guideHref,
  languageSectionHref,
  sectionHref,
} from './routes.js';

// ---- the sections ----

/** One section of the page: the bare names, a drawing type, or the style. */
export interface DisplaySection {
  /** Its heading's id and the filter's value: the drawing type, `bare` or `style`. */
  id: string;
  /** The heading, and the filter's label. */
  title: string;
  /** Inline markdown under the heading: what the section's properties are for. */
  lede: string;
  /** Its properties, in the specification's order. */
  properties: readonly PropertySpec[];
}

/** The id of the bare names' section. */
export const BARE_ID = 'bare-names';
/** The id of the plot style's section. */
export const STYLE_ID = 'style';
/** The themes' heading in the style section. */
export const THEMES_ID = 'themes';

/** The scheme the page draws in: the site's, read from `<html data-theme>`. */
const siteScheme = (doc: Document): 'light' | 'dark' =>
  doc.documentElement?.dataset?.theme === 'dark' ? 'dark' : 'light';
/** The id of the table of what each value draws, in the bare names' section. */
export const DISPLAY_TYPES_ID = 'display-types';
/** The id of the complex field's shading, contours and fades. */
export const COMPLEX_GRID_ID = 'shading-contours-and-fades';
/** The id of the scalar field's shading and where its contours fall. */
export const SCALAR_GRID_ID = 'shading-and-where-contours-fall';
/** The id of the naming rule, at the top of the page. */
export const NAMING_ID = 'how-names-are-built';
/** The id of "How a value is read". */
export const RULES_ID = 'how-a-value-is-read';

/**
 * A field's groups under a heading of their own, after its parts: the
 * properties that are not paint of one part (where the contours fall,
 * the shading, the fades).
 */
const FIELD_GROUPS: Readonly<
  Record<string, { id: string; title: string; groups: ReadonlySet<string>; prose: () => string }>
> = {
  'scalar-field': {
    id: SCALAR_GRID_ID,
    title: 'Shading and where the contours fall',
    groups: new Set(['Shading', 'Contours']),
    prose: () =>
      `Where the contour lines fall (a step and an offset, the levels listed, and with \`scalar-field-adaptive\` the octaves that follow the zoom) and the bands that shade the fill. How the lines look is the contours' part above.\n[Color a heatmap](${sectionHref(guideHref('color'), 'color-a-heatmap')}) shows how to use them.`,
  },
  'complex-field': {
    id: COMPLEX_GRID_ID,
    title: 'Shading, contours and fades',
    groups: new Set(['Shading', 'Contours', 'Fades']),
    prose: () =>
      `Bands that shade the fill, the coordinates and octaves of the contour lines (constant modulus and argument, or real and imaginary part; each family's color, width, opacity and halo are its part above), and fades that mark zeros and poles.\nThe defaults suit most functions.`,
  },
};

/** What a part is, in the naming rule's table. */
const PART_MEANING: Readonly<Record<keyof typeof PART_ATTRIBUTES, string>> = {
  line: "a curve's stroke, which is its body, and a shape's outline",
  fill: "a shape's inside",
  contour: "a field's level lines",
  halo: 'a band of background round the drawing',
  head: "a line's arrowheads; which `ends` is the part's own name, `line-head`",
};

/** The naming rule: the passage the page opens on, with the parts' table. */
export const NAMING_PROSE = `
Every name but a bare one starts with its drawing type, and the rest says which
part it paints:

- **The body is named bare.** A type whose body is one obvious paint names it
  with the type alone: \`line-color\` is a curve's stroke, \`scalar-field-color\`
  and \`complex-field-color\` a field's fill, \`point-color\` a marker's inside,
  \`text-color\` a label's glyphs.
- **Anything layered on it is a named part**, \`<type>-<part>-<attribute>\`: a
  curve's \`line-halo-width\` and \`line-head-size\`, a field's
  \`scalar-field-contour-color\`. A circle or a polygon has no obvious body, so
  its outline and its inside are both parts, \`circle-line-width\` and
  \`circle-fill-opacity\`.
- **Every part has the same attributes everywhere**, so a name learned on one
  drawing is right on the next:

| Part | Attributes | What it is |
| --- | --- | --- |
${(Object.keys(PART_ATTRIBUTES) as (keyof typeof PART_ATTRIBUTES)[])
  .map(
    part =>
      `| \`${part}\` | ${PART_ATTRIBUTES[part].map(a => `\`${a}\``).join(', ')} | ${PART_MEANING[part]} |`
  )
  .join('\n')}

- **\`<type>-opacity\` fades everything** the drawing paints, parts and body
  together.
- **Zero turns a part off**: a fill or a family of contours at opacity 0, a
  halo at width 0, a field's regular contours at step 0, its shading at
  strength 0. Nothing else is needed to switch one off, and the part's other
  values are kept for when it comes back.

So a circle's outline is \`circle-line-color\` and \`circle-line-width\`, and
its inside \`circle-fill-color\` at \`circle-fill-opacity\`:`;

/** The drawing types, in the page's order, with their headings. */
const TYPE_SECTIONS: readonly { type: string; title: string; lede: string }[] = [
  {
    type: 'line',
    title: 'Curves',
    lede: 'An explicit, implicit or parametric curve, a `line(p, q, …)` through points and a `segment(p, q)`. With `"line-head": "end"`, one with ends is an arrow.',
  },
  { type: 'point', title: 'Points', lede: 'A point, or a set of points, drawn as markers.' },
  {
    type: 'circle',
    title: 'Circles',
    lede: 'A `circle(center, r)`, or a set of them. It starts as an outline, with no fill.',
  },
  {
    type: 'polygon',
    title: 'Polygons',
    lede: 'A `polygon(p, q, …)`, or a set of them. It starts filled, with its outline in the theme’s `foreground`.',
  },
  {
    type: 'region',
    title: 'Regions',
    lede: 'The points where a condition such as `y < x` holds, or a set of points over two intervals: filled, with its outline as its boundary.',
  },
  {
    type: 'text',
    title: 'Labels',
    lede: 'A `text(s, p)` label, or a `tex(s, p)` formula, which take the same properties.',
  },
  {
    type: 'scalar-field',
    title: 'Scalar fields',
    lede: 'A real value over the plane, filled with colors or drawn as level lines.',
  },
  {
    type: 'complex-field',
    title: 'Complex fields',
    lede: 'A complex value over the plane, colored by its phase.',
  },
  { type: 'shader', title: 'Shaders', lede: 'A shader cell, which picks its own colors.' },
];

const displayOf = (p: PropertySpec): boolean => p.scope === 'display';

/** Every section, in the page's order. */
export const DISPLAY_SECTIONS: readonly DisplaySection[] = [
  {
    id: BARE_ID,
    title: 'Bare names',
    lede: 'The names with no drawing type in front, which every drawing has, a shader all but `omit` and `axes`.',
    properties: PROPERTY_SPEC.properties.filter(p => displayOf(p) && p.drawing === undefined),
  },
  ...TYPE_SECTIONS.map(s => ({
    id: s.type,
    title: s.title,
    lede: s.lede,
    properties: PROPERTY_SPEC.properties.filter(p => displayOf(p) && p.drawing === s.type),
  })),
  {
    id: STYLE_ID,
    title: 'The plot’s style',
    lede: 'The keys of the definition’s top-level `style`: everything a cell does not draw itself.',
    properties: PROPERTY_SPEC.properties.filter(p => p.scope === 'style'),
  },
];

/** A part a drawing type paints beside its body, under its own heading. */
export interface PartSection {
  /** Its heading's id: `<prefix>-part`, which no property's name is. */
  id: string;
  /** The heading: its entries' group (`Halo`, `Heads`). */
  title: string;
  /** Its properties, in the specification's order. */
  properties: readonly PropertySpec[];
}

/**
 * A type section's parts, each under its own heading: the parts its
 * drawings declare, but the body (a part named by the type alone, as a
 * line's `line`), whose entries are the section's own.
 */
export function partSections(section: DisplaySection): PartSection[] {
  const declared = new Map<string, PartDeclaration>();
  for (const d of PROPERTY_SPEC.drawings.filter(x => x.type === section.id)) {
    for (const part of d.parts ?? []) if (part.prefix !== d.type) declared.set(part.prefix, part);
  }
  return [...declared.values()].flatMap(part => {
    const names = new Set(partPropertyNames(part));
    const properties = section.properties.filter(p => names.has(p.name));
    return properties.length === 0
      ? []
      : [{ id: `${part.prefix}-part`, title: properties[0].group, properties }];
  });
}

/** The section a property's entry is in. */
export function sectionOf(p: PropertySpec): DisplaySection {
  return DISPLAY_SECTIONS.find(s => s.properties.includes(p))!;
}

/** `/display?s=<name>`: a property's entry. */
export function propertyHref(name: string): string {
  return sectionHref(displayHref(), name);
}

// ---- one property ----

const code = (v: unknown): string => `\`${JSON.stringify(v)}\``;

/** "number, 0 to 1, or "auto"": the type as the entry states it. */
export function typeText(p: PropertySpec): string {
  const keywords = p.type === 'dash' ? [] : (p.keywords ?? []);
  const or = keywords.length > 0 ? `, or ${keywords.map(code).join(' or ')}` : '';
  switch (p.type) {
    case 'number': {
      const whole = p.integer ? 'whole number' : 'number';
      const range =
        p.min !== undefined && p.max !== undefined
          ? `, ${p.min} to ${p.max}`
          : p.min !== undefined
            ? ` ≥ ${p.min}`
            : p.max !== undefined
              ? ` ≤ ${p.max}`
              : '';
      const list = p.list ? ', or a list of numbers' : '';
      return `${whole}${range}${or}${list}`;
    }
    default:
      return otherType(p, or);
  }
}

/** Every type but a number, as the entry states it. */
function otherType(p: PropertySpec, or: string): string {
  if (p.type === 'color')
    return `${p.expression ? 'CSS color or color expression' : 'CSS color'}${or}`;
  if (p.type === 'enum') {
    if (p.perCell) return "a drawing the value's type allows";
    const values = (p.values ?? []).map(code).join(', ');
    return p.expression ? `${values}, or an expression that gives one` : values;
  }
  if (p.type === 'dash')
    return `${(p.keywords ?? []).map(code).join(', ')}, or lengths in CSS pixels`;
  if (p.type === 'offset') return '`[dx, dy]` in CSS pixels';
  if (p.type === 'condition') return 'condition, `true` or `false`';
  if (p.type === 'names') return p.name === 'axes' ? 'two names' : 'list of slider names';
  if (p.type === 'step') return 'number above 0, expression of constants, or `null`';
  if (p.type === 'colors') return 'list of CSS colors';
  return p.type;
}

/** The type in an index row: the entry's, or "choice" for a long list. */
function typeShort(p: PropertySpec): string {
  if (p.type === 'enum' && !p.perCell) return p.expression ? 'choice, expression' : 'choice';
  if (p.type === 'dash') return 'dash';
  if (p.type === 'color') return p.expression ? 'color, expression' : 'color';
  if (p.type === 'number') {
    const range =
      p.min !== undefined && p.max !== undefined
        ? ` ${p.min}–${p.max}`
        : p.min !== undefined
          ? ` ≥ ${p.min}`
          : '';
    return `number${range}`;
  }
  return typeText(p);
}

/** A style key's default in each theme, or `null` when the themes agree. */
function themeDefaults(p: PropertySpec): { light: unknown; dark: unknown } | null {
  if (p.scope !== 'style') return null;
  const light = styleValue(DEFAULT_STYLE.light, p.name);
  const dark = styleValue(DEFAULT_STYLE.dark, p.name);
  return JSON.stringify(light) === JSON.stringify(dark) ? null : { light, dark };
}

const shown = (v: unknown): string =>
  v === null
    ? 'automatic'
    : Array.isArray(v)
      ? v.length === 0
        ? 'none'
        : `\`${v.join(', ')}\``
      : code(v);

/** The default as the entry states it. */
export function defaultText(p: PropertySpec): string {
  const themes = themeDefaults(p);
  if (themes) return `light ${shown(themes.light)}, dark ${shown(themes.dark)}`;
  if (p.scope === 'style') {
    return p.defaultRule !== undefined && p.default !== undefined
      ? p.defaultRule
      : shown(styleValue(DEFAULT_STYLE.light, p.name));
  }
  const plain = p.defaultRule ?? (p.default === undefined ? 'not set' : shown(p.default));
  // A point's handle (ticket 2228): the default on a point a pointer can drag.
  if (p.draggableDefault !== undefined) {
    return `${shown(p.draggableDefault)} on a draggable point, else ${plain}`;
  }
  return plain;
}

/** The default in an index row: short. */
function defaultShort(p: PropertySpec): string {
  if (themeDefaults(p)) return 'the theme’s';
  if (p.draggableDefault !== undefined) return 'reads `draggable`';
  if (p.scope === 'display' && p.defaultRule !== undefined) {
    return p.perCell ? 'per cell' : 'the style’s';
  }
  if (typeof p.default === 'string' && p.default.length > 16) return 'an expression';
  return defaultText(p);
}

/** Facts beyond the type and default, from the specification's flags. */
function extraFacts(p: PropertySpec): [string, string][] {
  if (p.scope !== 'display' || p.perCell) return [];
  const facts: [string, string][] = [];
  const rules = (id: string) => sectionHref(displayHref(), id);
  // `omit` reads the drawn point: it varies along the drawing as a per-sample property does.
  if (p.perSample || p.name === 'omit')
    facts.push(['Varies', `[per sample](${rules('varying-along-a-drawing')})`]);
  else if (p.expression && p.type !== 'color')
    facts.push(['Expression', `[the same everywhere](${rules('a-number-as-an-expression')})`]);
  if (p.undefined)
    facts.push([
      'Undefined',
      `[${p.undefined === 'not-drawn' ? 'not drawn' : 'inherited'}](${rules('undefined-values')})`,
    ]);
  if (p.except?.length) facts.push(['Not on', p.except.map(t => `\`${t}\``).join(', ')]);
  return facts;
}

/** A value of the property worth showing, where its type's rule is not. */
const SAMPLE_VALUES: Readonly<Record<string, unknown>> = {
  'line-color': "colormap(normalize(y), 'viridis')",
  'line-width': '1 + abs(y)',
  'complex-field-color': "colormap(normalize(log(abs(@value))), 'magma')",
  'scalar-field-color': "colormap(normalize(@value), 'magma')",
  'scalar-field-contour-levels': [-0.5, 0, 0.5],
  'point-size': 10,
  'text-digits': 3,
  omit: 'x^2 + y^2 < 1',
  visible: false,
  axes: ['p', 'q'],
  'point-drags': ['t'],
  type: 'complex-field',
  // The style's: where the theme's value shows nothing.
  'grid-step-x': 'pi/2',
  'grid-step-y': 0.5,
  'grid-fade': true,
  'axis-label-x': 'time (s)',
  'axis-label-y': 'amplitude',
};

/** The cell each drawing type's samples draw. */
const SAMPLE_CELLS: Readonly<Record<string, Record<string, unknown>>> = {
  line: { value: 'y = sin(x)' },
  point: { value: '(1, 2)' },
  circle: { value: 'circle((0, 0), 1)' },
  polygon: { value: 'polygon((0, 0), (2, 0), (1, 1.5))' },
  region: { value: '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2*pi }' },
  text: { value: "text('peak', (1, 1))" },
  'scalar-field': { value: 'sin(x) * cos(y)' },
  'complex-field': { value: '(z^2 - 1) / z' },
  shader: {
    shader:
      'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(0.2, 0.4, 0.8, 0.5); }',
  },
};

/** A value of `p` other than its default. */
function sampleValue(p: PropertySpec): unknown {
  if (Object.hasOwn(SAMPLE_VALUES, p.name)) return SAMPLE_VALUES[p.name];
  if (p.scope === 'style') return styleValue(DEFAULT_STYLE.dark, p.name);
  switch (p.type) {
    case 'number': {
      if (p.max === 1) return p.default === 0.5 ? 0.8 : 0.5;
      const base = typeof p.default === 'number' ? p.default : (p.min ?? 0) + 1;
      const v = base === 0 ? 2 : base * 2;
      return p.max !== undefined ? Math.min(v, p.max) : v;
    }
    default:
      return otherSample(p);
  }
}

/** A value of any type but a number. */
function otherSample(p: PropertySpec): unknown {
  if (p.type === 'color') return 'crimson';
  if (p.type === 'enum') return (p.values ?? []).find(v => v !== p.default);
  if (p.type === 'boolean') return p.default !== true;
  if (p.type === 'dash') return 'dashed';
  if (p.type === 'offset') return [0, -8];
  return p.default;
}

/** A whole definition that sets `p`: what its entry shows. */
export function sampleOf(p: PropertySpec): Record<string, unknown> {
  const value = sampleValue(p);
  if (p.scope === 'style') {
    return { style: { [p.name]: value }, cells: [{ value: 'y = sin(x)' }] };
  }
  if (p.name === 'axes') {
    return { cells: [{ value: 'y = cos(x)' }, { value: 'q = sin(p)', display: { axes: value } }] };
  }
  if (p.name === 'type') return { cells: [{ value: 'abs(z)', display: { type: value } }] };
  if (p.name === 'point-drags') {
    return {
      cells: [
        { value: 't := 1', slider: { min: -2, max: 2 } },
        { value: 'c := 0.5', slider: { min: 0.1, max: 2 } },
        { value: '(t, c * t^2)', display: { [p.name]: value } },
        { value: 'y = c * x^2' },
      ],
    };
  }
  const cell = SAMPLE_CELLS[p.drawing ?? 'line'];
  // A complex field's `re` and `im` families are drawn with Cartesian coordinates only.
  if (/^complex-field-(re|im)-/.test(p.name)) {
    return {
      cells: [{ ...cell, display: { 'complex-field-coordinates': 'cartesian', [p.name]: value } }],
    };
  }
  return { cells: [{ ...cell, display: { [p.name]: value } }] };
}

/**
 * The part of the sample an entry shows: the cell, or the `style`, when
 * the rest is only the curve it styles.
 */
function shownSample(p: PropertySpec): unknown {
  const sample = sampleOf(p);
  if (p.scope === 'style') return { style: sample.style };
  const cells = sample.cells as unknown[];
  return cells.length === 1 ? cells[0] : sample;
}

// ---- what an entry says ----

/** The stem a name shares with other types' (`line-width` of `circle-line-width`). */
export function stemOf(p: PropertySpec): string {
  if (p.drawing === undefined) return p.name;
  // Digits are dropped from the stem (`a1-color` and `a2-color` are one).
  const stem = p.name.slice(p.drawing.length + 1).replace(/\d/g, '#');
  // A curve's `line-width` is the same stem as a circle's `circle-line-width`.
  return p.drawing === 'line' && (stem === 'width' || stem === 'dash') ? `line-${stem}` : stem;
}

/** A description's sentences. */
export function sentences(text: string): string[] {
  return text
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z`"(])/)
    .map(s => s.trim())
    .filter(s => s !== '');
}

/** A sentence with its type's word taken out, to compare with another type's. */
function neutral(sentence: string, type: string | undefined): string {
  if (type === undefined) return sentence;
  const word = type.replace(/[-]/g, '\\-');
  return sentence.replace(new RegExp(`\\b${word}\\b`, 'g'), '◇').replace(/\s+/g, ' ');
}

/** The words of a sentence worth comparing: lower case, four letters or more. */
const wordsOf = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => w !== 'pixels' && w !== 'with');

/** Whether `line` says every word of `sentence` (CSS px is CSS pixels). */
function covers(line: string, sentence: string): boolean {
  const said = new Set(wordsOf(line));
  return wordsOf(sentence.replace(/\bpx\b/g, '')).every(w => said.has(w));
}

const article = (label: string): string =>
  /^points\b/.test(label) ? '' : /^[aeiou]/i.test(label) ? 'an' : 'a';
/** "a circle", "an explicit curve", "points joined by `line`". */
const withArticle = (label: string): string => `${article(label)} ${label}`.trim();

/** The renderers of a type, for "On an implicit curve". */
const drawingsOf = (type: string): readonly DrawingSpec[] =>
  PROPERTY_SPEC.drawings.filter(d => d.type === type);

/**
 * Detail the specification's one paragraph does not hold, by property:
 * what a reference says of a bare name beyond its description.
 */
const MORE: Readonly<Record<string, string>> = {
  type: `
The value's type, and which axes it reads, decide its drawing; how it was
written does not. A type says what the drawing is, and its properties how it
looks: a scalar field drawn as level lines only is \`scalar-field\` with
\`"scalar-field-color": "none"\`. A real value may be drawn as a complex field (hue
shows its sign); a complex value drawn as a \`scalar-field\` draws its modulus, and
another real number of it is written in the value (\`re(…)\`, \`im(…)\`,
\`arg(…)\`); \`sin(x)\`
as a scalar field is the same on every vertical line. Every value's choices are
in [What each value draws](${sectionHref(displayHref(), DISPLAY_TYPES_ID)}).

\`plot.describe(id)\` says when the drawing was chosen ("drawn as a scalar field
(display.type)"), lists the \`alternatives\`, and reports the name in
\`drawnAs\`. A string the type does not allow (a line drawn as a field) is kept
for when the statement means something else again: a \`resolve\` warning with
code \`display-type-fallback\` lists the choices, and the default draws. A list
of points draws as points, and \`"type": "line"\` on one is an error: to join
them, write \`line(…)\` around the list. A value that is not a string is an error, and so is a type name from before the
kebab-case names (\`curve\`, \`heatmap\`, \`contour\`, \`domain-coloring\`): its
message names the new one.`,
  axes: `
A name that is a view axis keeps its meaning, so \`["y", "x"]\` swaps the two
directions for this cell, and definitions that read \`x\` and \`y\` follow. Any
other name is free in this cell only, its display expressions included
(\`"line-width": "1 + p^2"\` varies along the curve); another cell that uses it
gets an error that says what to write there. A mapped name must be free
in the plot: one a cell defines, or the view's complex variable, is an error, as
is \`i\`; a host value or library name is shadowed in this cell, with a warning.
Definitions keep the view's names: a cell mapped to \`p, q\` that reads
\`r := sqrt(x^2 + y^2)\` is an error suggesting \`r(x, y) := …\` and \`r(p, q)\`,
and \`z\` there suggests \`p + i*q\`.

It is only for a cell that draws an expression or a relation: on a definition, a
shader, a point or set, or the plot-level \`display\` it is a \`schema\` error, as
are a wrong length and a repeated name. A rejected mapping draws nothing. The
axis labels stay \`view.axes\` (or the style keys \`axis-label-x\` and
\`axis-label-y\`); \`plot.describe(id).axes\` lists the cell's names.`,
  omit: `
On an implicit curve \`x\` and \`y\` are the grid point, and each branch is
clipped where the condition switches, bisected along the segment that crosses
it; on an explicit curve the gap's ends are bisected to the condition's edge.

A circle, polygon, segment, text or formula has no drawn point: there the
condition reads sliders and a set's parameters, and leaves out the whole drawing,
one element of a set of drawings, or one vertex of a polygon whose vertices are a
set. A condition on \`x\` and \`y\` there is a \`display-not-per-sample\` warning
and is not applied; to fill the region under a curve, write the region,
\`a <= x <= b && 0 <= y <= f(x)\`.

On a scalar or complex field it is computed per pixel in the field's shader, with
\`x\`, \`y\` and \`z\` the pixel's point (\`"abs(z) < 1"\`, or
\`"!inpolygon(z, v1, v2, v3)"\` for the outside of a polygon): the pixels it
leaves out are transparent, and a scalar field's color range is fitted to the
rest. A slider in it is a uniform, so moving it builds no shader and resamples
nothing. In a cell with \`axes\` it reads the cell's own names.

It never changes the value: \`describe\` adds "leaving out where …
(display.omit)". \`"sqrt(x) < 1"\` keeps x < 0. A number is a \`resolve\` error;
on a shader cell it is a \`display-not-applicable\` warning; on the plot-level
\`display\` it is a \`schema\` error.`,
  visible: `
With \`false\` nothing else about the cell changes: its \`display\` is kept, and a
definition or slider it reads stays defined for the cells that use it. Turning
it on or off redraws without compiling anything, and \`snapshot()\` keeps it. A
slider in a condition is a uniform, so moving it builds no shader and resamples
nothing. A condition that reads the drawn point (\`x\`, \`y\`, a set's
parameter) is an error that says so, and the drawing is drawn. On a cell that
draws nothing (a definition, a constant, a slider) \`false\` has no effect and
is a warning. At plot level a condition is a \`schema\` error.

In the docs editor, clicking the icon at the left of a drawing, such as :icon-curve:
for a curve (or Enter or Space on it), writes and removes \`"visible": false\`; a row whose \`visible\` is a condition
has no toggle, and the condition is **Visible** under **Drawing** in its style
panel :icon-style:. The cell key \`hidden\`, which this replaces, is a \`schema\`
error that names it.`,
};

/** Links an entry ends on. */
const SEE: Readonly<Record<string, readonly ReferenceLink[]>> = {
  omit: [
    {
      text: 'Leave part of a drawing out',
      href: sectionHref(guideHref('piecewise'), 'leave-part-of-a-drawing-out'),
    },
  ],
  visible: [
    {
      text: 'Show a drawing on a condition',
      href: sectionHref(guideHref('editor'), 'show-a-drawing-on-a-condition'),
    },
  ],
};

/** What a section's entries link to by default. */
const SECTION_SEE: Readonly<Record<string, readonly ReferenceLink[]>> = {
  'complex-field': [
    {
      text: 'Color a complex field',
      href: sectionHref(guideHref('color'), 'color-a-complex-field'),
    },
  ],
  'scalar-field': [
    { text: 'Color a heatmap', href: sectionHref(guideHref('color'), 'color-a-heatmap') },
  ],
};
const DEFAULT_SEE: readonly ReferenceLink[] = [
  { text: 'Style a cell', href: sectionHref(guideHref('editor'), 'style-a-cell') },
];

/** What an entry says beyond its one line, and the entries it shares the rest with. */
export interface EntryDetail {
  /** Markdown: the description and its renderers' variants, less what `same` says. */
  detail: string;
  /** Earlier entries of the same stem whose sentences this one leaves to them. */
  same: readonly PropertySpec[];
}

/**
 * Each property's detail, as the page renders it: its description and
 * its renderers' variants, less every sentence an earlier entry of the
 * same stem already says, which it links instead.
 */
export function entryDetails(): Map<string, EntryDetail> {
  const out = new Map<string, EntryDetail>();
  /** Stem → the entries that have said something, in page order. */
  const said = new Map<string, { p: PropertySpec; sentences: Set<string> }[]>();
  for (const section of DISPLAY_SECTIONS) {
    for (const p of section.properties) {
      const parts: string[] = [];
      const own = p.summary === undefined ? [] : sentences(p.description);
      const stem = stemOf(p);
      const earlier = p.scope === 'display' ? (said.get(stem) ?? []) : [];
      const sources: PropertySpec[] = [];
      const kept = own.filter((s, i) => {
        // The one line was written from the first sentence: it is not said twice.
        if (i === 0 && p.summary !== undefined && covers(p.summary, s)) return false;
        const from = earlier.find(e => e.sentences.has(neutral(s, p.drawing)));
        if (from && !sources.includes(from.p)) sources.push(from.p);
        return from === undefined;
      });
      if (kept.length > 0) parts.push(kept.join(' '));
      for (const [kind, variant] of Object.entries(p.kinds ?? {})) {
        if (variant.description === undefined) continue;
        const base = new Set(sentences(p.description));
        const differs = sentences(variant.description).filter(s => !base.has(s));
        if (differs.length === 0) continue;
        const label = PROPERTY_SPEC.drawings.find(d => d.kind === kind)?.label ?? kind;
        parts.push(`**On ${withArticle(label)}:** ${differs.join(' ')}`);
      }
      if (Object.hasOwn(MORE, p.name)) parts.push(MORE[p.name].trim());
      out.set(p.name, { detail: parts.join('\n\n'), same: sources });
      const list = said.get(stem) ?? [];
      list.push({ p, sentences: new Set(own.map(s => neutral(s, p.drawing))) });
      said.set(stem, list);
    }
  }
  return out;
}

/** The drawing a type's entry is of, in words: "circle", "curve". */
function typeLabel(p: PropertySpec): string {
  if (p.drawing === 'line') return 'curve';
  if (p.drawing === 'text') return 'label';
  return (p.drawing ?? '').replace(/-/g, ' ');
}

/** The entry of one property, as the shared renderer takes it. */
export function entryOf(p: PropertySpec, details: Map<string, EntryDetail>) {
  const { detail, same } = details.get(p.name) ?? { detail: '', same: [] };
  // What it shares with another entry is said there: "the same on a circle".
  const shared: ReferenceLink[] = same.map(s => ({
    text:
      s.drawing === p.drawing
        ? `the same as \`${s.name}\``
        : `the same on ${withArticle(typeLabel(s))}: \`${s.name}\``,
    href: propertyHref(s.name),
  }));
  return {
    id: p.name,
    name: p.name,
    facts: [['Type', typeText(p)], ['Default', defaultText(p)], ...extraFacts(p)] as const,
    summary: p.summary ?? p.description,
    sample: { code: compactJson(shownSample(p), 90), lang: 'json' },
    ...(detail !== '' ? { detail } : {}),
    seeAlso: [...shared, ...(SEE[p.name] ?? SECTION_SEE[sectionOf(p).id] ?? DEFAULT_SEE)],
  };
}

// ---- what each value draws ----

/** An example of each value type, for the table of what each value draws. */
export const VALUE_EXAMPLES: Readonly<Record<string, string>> = {
  graph: 'sin(x)',
  'real-field': 'x * y',
  'complex-field': '1 / z',
  equation: 'x^2 + y^2 = 1',
  shader: '(a shader cell)',
  point: '(1, 2)',
  points: '{ (0, 1), (1, 3) }',
  curve: '{ (cos(t), sin(t)) : 0 <= t <= 2*pi }',
  region: '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2*pi }',
  text: "text('peak', (2, 1))",
  circle: 'circle((0, 0), r)',
  line: 'line((0, 0), (1, 1), (2, 0))',
  polygon: 'polygon((0, 0), (1, 0), (0, 1))',
  segment: 'segment((0, 0), (1, a))',
  tex: "tex('\\alpha^2', (1, 0.5))",
};

/** The table's rows, from the pipeline's table of drawings. */
export function displayTypeRows(): {
  type: string;
  label: string;
  example: string;
  types: readonly string[];
  default: string | null;
}[] {
  return Object.entries(DRAWINGS).map(([type, row]) => ({
    type,
    label: row.label,
    example: VALUE_EXAMPLES[type] ?? '',
    types: row.types,
    default: row.default,
  }));
}

/** The values with no `display.type` of their own: the last rows of the table. */
const UNDRAWN_VALUES: readonly { label: string; example: string; drawn: string }[] = [
  {
    label: 'a finite list or set of any value above',
    example: '{ circle((k, 0), 0.3) : k in 1..3 }',
    drawn: 'each member, by its own row',
  },
  { label: 'a definition', example: 'f(t) := t^2', drawn: 'nothing' },
  {
    label: 'a number, boolean, string, color, function or longer tuple that reads no axis',
    example: 'sin(2)',
    drawn: 'nothing: a value to read',
  },
  {
    label: 'a vector field (a point that reads the axes)',
    example: '(y, -sin(x))',
    drawn: 'not drawn yet (`not-supported`)',
  },
];

const DISPLAY_TYPES_PROSE = `A cell draws its value. Its drawing follows from the value's type and the axes it reads, never from how it was written; \`type\` picks another drawing from the row's list, whose first is the default.`;

// ---- how a value is read ----

/** One rule every property follows: a subsection of "How a value is read". */
export interface DisplayRule {
  id: string;
  title: string;
  prose: string;
  /** A whole definition the rule shows; the docs test parses and plans it. */
  example?: Record<string, unknown>;
}

export const DISPLAY_RULES: readonly DisplayRule[] = [
  {
    id: 'where-a-value-comes-from',
    title: 'Where a value comes from',
    prose: `
A value is taken from the cell's \`display\`, else the plot-level \`display\`,
else the default in the property's entry. A plot-level name is a default for
every drawing of its type: \`line-width\` for every line. \`type\` and \`axes\`
are a cell's only; at plot level they are an error.

An unknown property, or a value of the wrong type, is a \`schema\` error that
names it (\`line-wdith\` asks "did you mean \`line-width\`?"), and the rest of the
cell still draws. A name from before the kebab-case names, such as \`color\` or
\`lineWidth\`, and an old type name, such as \`curve\`, is an error that names
its replacement, and is not applied.`,
    example: {
      display: { 'line-width': 3 },
      cells: [{ value: 'y = sin(x)' }, { value: 'y = cos(x)', display: { 'line-width': 1 } }],
    },
  },
  {
    id: 'a-property-for-another-drawing',
    title: 'A property for another drawing',
    prose: `
A property that is right for another drawing but not this one is kept, not an
error. What a cell draws follows its statement, so editing \`sin(x) * cos(y)\`
into \`y = sin(x)\` turns a scalar field's \`scalar-field-contour-step\` into one a line
does not read. While the cell draws a line it is ignored, noted by an \`info\`
diagnostic with code \`display-not-applicable\`, and it applies again when the
statement changes back, with no edit to \`display\`.`,
  },
  {
    id: 'a-number-as-an-expression',
    title: 'A number as an expression',
    prose: `
A number property also takes an expression string: \`"line-width": "1 + 2 * m"\`
follows the slider \`m\`. It is in the same language as \`value\` and sees the same
names. Unless the property varies per sample (below), it must be a real value
that is the same everywhere: it may read sliders, constants, definitions and
host values, but not an axis. Over constants it folds to a number; over a
slider, \`setValue\` updates it with no recompile and no new shader.

\`complex-field-coordinates\` takes an expression that gives one of its two
strings, so a checkbox \`b\` can switch it:
\`"complex-field-coordinates": "if(b, 'cartesian', 'polar')"\`. The other
choices, such as \`line-join\`, take one of their own words only.

A problem in the expression is a diagnostic at \`["cells", i, "display", name]\`
with a range into its text, and the property takes its default; a value the
property does not accept (a negative width) is a warning while it lasts.`,
    example: {
      cells: [
        { value: 'm := 1', slider: { min: 0, max: 4 } },
        { value: 'y = sin(x)', display: { 'line-width': '1 + 2 * m' } },
      ],
    },
  },
  {
    id: 'expressions-at-plot-level',
    title: 'Expressions at plot level',
    prose: `
A property in the plot-level \`display\` means exactly that property written on
every cell that does not set it. An expression of constants, \`"line-width":
"sqrt(2)"\`, folds to a number when the definition is set, as a \`view\` range
does; a color of constants, \`"line-color": "colormap(0.3, 'viridis')"\`, folds
to one color.

Any other expression is read on each cell, with whatever that cell could read:
a slider, a definition, the plot's own values (\`@width\`, \`@time\`), the
curve's variable, \`@value\`. \`"line-opacity": "a"\` fades every line with the
slider \`a\`, with nothing rebuilt, and \`"line-color":
"colormap(normalize(y), 'viridis')"\` colors every curve \`y = f(x)\` by its
own height. A cell's own value still wins.

Where it cannot apply to a cell (it reads a name that cell does not have, as
\`y\` on a parametric curve), that cell takes the default, and the plot reports
one \`warning\` at \`["display", name]\`, with no \`cellId\`, that names the
property and how many cells it missed. An expression that does not parse, or a
constant the property does not accept, is an error there, and the default
applies.`,
    example: {
      display: { 'line-width': 'sqrt(2)', 'line-opacity': 'a' },
      cells: [
        { value: 'a := 0.6', slider: { min: 0, max: 1 } },
        { value: 'y = sin(x)' },
        { value: 'y = cos(x)' },
      ],
    },
  },
  {
    id: 'varying-along-a-drawing',
    title: 'Varying along a drawing',
    prose: `
A property whose entry says it varies **per sample** may be an expression that
changes along the drawing:

- on an explicit curve, \`line-width\`, \`line-color\` and the halo's
  \`line-halo-width\` in the curve's variable
  (\`"1 + x^2"\` on \`y = sin(x)\`, \`"1 + y^2"\` on \`x = cos(y)\`); the dependent
  axis names the curve's value at the sample, so \`"1 + 3 * abs(y)"\` on
  \`y = sin(x)\` reads \`sin(x)\`, computed once;
- on an implicit curve, the same in both of the plane's variables, at every
  vertex of the contour;
- on a field, its opacity and color over the plane, per pixel in the field's
  shader, which reads sliders as uniforms;
- on a stepped point set, \`point-size\`, \`point-color\` and \`point-opacity\` per
  point, in the set's own names (\`"point-size": "4 + k/2"\` on
  \`{ (k, sin(k)) : k in 0..20..1 }\`);
- on a set of circles, polygons, segments or labels, their widths, opacities,
  colors and dash scales, a segment's head size and a label's size, per element
  (\`"circle-opacity": "k/5"\` on \`{ circle((k, 0), 0.3) : k in 1..5..1 }\`),
  and a halo's width on a set of circles, polygons, segments, points or labels.

A slider in them re-samples the curve or writes a buffer, with no recompile.
One drawing, a finite set of them and \`polygon(S)\` have nothing to vary over.
In a cell with \`axes\` they are written in the cell's own names
(\`"cos(p)"\`). Any other property must be the same everywhere: an expression
that varies, on a drawing that cannot vary it (\`"line-width": "x"\` on a field),
is a \`warning\` with code \`display-not-per-sample\` naming the drawings that
can, and the inherited value applies.`,
    example: {
      cells: [
        {
          value: 'y = sin(x)',
          display: {
            'line-width': '1 + abs(cos(x))',
            'line-color': "colormap(normalize(cos(x)), 'magma')",
          },
        },
      ],
    },
  },
  {
    id: 'the-drawn-value',
    title: 'The drawn value',
    prose: `
In a cell's display expressions \`@value\` is the number the cell draws
at the sample, read from the drawing's own evaluation, so the cell's expression
is computed once: \`"scalar-field-opacity": "0.2 + 0.8 * abs(@value)"\` on
\`sin(x) * cos(y)\`, or \`"omit": "abs(@value) > 10"\` on a complex field.

| Drawing | \`@value\` is |
| --- | --- |
| real scalar field | the field's number at the pixel, real |
| a complex value drawn as a \`scalar-field\` | its modulus, real |
| complex field | w, the cell's complex number at the pixel; a real property needs \`abs(@value)\`, \`arg(@value)\` or \`re(@value)\` |
| explicit curve \`y = f(x)\` or \`x = g(y)\` | the dependent value at the sample, the same number \`y\` (or \`x\`) names there |
| implicit or parametric curve, trajectory, point, set, drawing | none: \`@value\` is a \`resolve\` error that says what to read instead |

A cell may define a name \`value\` of its own. It is a different name from \`@value\`.`,
    example: {
      cells: [
        {
          value: 'sin(x) * cos(y)',
          display: { 'scalar-field-opacity': '0.2 + 0.8 * abs(@value)' },
        },
      ],
    },
  },
  {
    id: 'the-selected-drawing',
    title: 'The selected drawing',
    prose: `
In a cell's display expressions, \`selected\` is true for the drawing a click
selected (or \`plot.select\`) and false for every other:
\`"line-width": "if(selected, 3, 1.5)"\` at the plot level draws the selected
curve thicker. The plot shows a selection only through such an expression, or with the halo a
page asks for when it creates the plot (\`selectionHalo\`), as the editor here does.
Selecting builds nothing; it changes a value, as a slider does.

In a collection (the points of a set, the curves of a family, a set of
circles, polygons, segments or labels) it is true for the selected member only,
and what reads it follows it per member: a width, a size, an opacity, a dash
scale, a color, and a value that varies along the curve, such as
\`"line-width": "if(selected, 3, 1) * (1 + x^2)"\` on a family. A color is
mixed by the condition:
\`interpolateSRGB(color('gray'), color('red'), if(selected, 1, 0))\`. A
property the collection draws as one value for all its members, such as a halo's
color or a dash pattern, or any property of a set of TeX formulas, is a
\`not-supported\` warning at the property there, and every member is drawn as
not selected in it. A cell that defines \`selected\` replaces it in display
expressions, with an \`info\`.`,
    example: {
      display: {
        'line-width': 'if(selected, 3, 1.5)',
        'point-color': "interpolateSRGB(color('gray'), color('red'), if(selected, 1, 0))",
      },
      cells: [
        { value: 'y = sin(x)' },
        { value: 'y = cos(x)' },
        { value: '[(-2, 0.5), (0, 0.5), (2, 0.5)]' },
      ],
    },
  },
  {
    id: 'a-draggable-point',
    title: 'A draggable point',
    prose: `
In a point's display expressions, \`draggable\` is true for a point a pointer
can drag and false for every other: \`"point-size": "if(draggable, 10, 5)"\`
draws the handles larger. A point is draggable when it reads a slider or an
editable value, and its \`point-draggable\` is not false (it may be a condition, such as
\`!@playing\`). In the docs editor that is
**Draggable**, under **Drawing** in the cell's style panel :icon-style:.

A draggable point is drawn as a handle: its color fills it, with a 2 px white
ring and a thin dark edge outside it, so it reads on any background. The ring
and the edge are the defaults of four properties on a draggable point:
\`point-line-width\` 2, \`point-line-color\` white, \`point-halo-width\` 1 and
\`point-halo-color\` a dark gray at 85%. Elsewhere they keep their usual
defaults, and writing one changes only that part of the handle:
\`"point-halo-width": 0\` drops the edge and keeps the ring.

In a list whose points are some draggable and some not, what reads
\`draggable\` follows it per point: a width, a size, an opacity, and the fill's
and the border's colors. The halo's color is one for the whole list, so a
\`point-halo-color\` that reads \`draggable\` there is a \`not-supported\`
warning, and every point is drawn as not draggable in it. A cell that defines
\`draggable\` replaces it in display expressions, with an \`info\`.`,
    example: {
      cells: [
        { value: 'a := 1', slider: { min: -2, max: 2 } },
        {
          value: '[(a, 1), (0, 0), (-1, 1)]',
          display: { 'point-size': 'if(draggable, 12, 6)', 'point-line-color': '#ffd166' },
        },
      ],
    },
  },
  {
    id: 'undefined-values',
    title: 'Undefined values',
    prose: `
A display expression may be only partly real: \`"line-width": "sqrt(x)"\` is
accepted, as \`y = sqrt(x)\` is. Where a number property's value is undefined
(\`NaN\`, infinite, or with an imaginary part), its entry says what happens:
**not drawn** for every width and a field's opacity, so that part is not drawn,
and **inherited** for the rest, so the plot's value or the default applies. A
color takes the inherited color and is left out of a fitted range.

Per sample, the curve, contour vertex or pixel is affected, and an \`info\` at
the property says where ("\`sqrt(x)\` is not real for x < 0; there the curve is
not drawn"). A value of sliders means the same at every sample: while
\`"complex-field-opacity": "sqrt(a)"\` is undefined (a < 0) the whole field is
not drawn, and while \`"complex-field-shading-exponent": "sqrt(a)"\` is, the
inherited 4 applies, each with a \`warning\` that names the sliders' values;
moving the slider builds no shader.

A width that is not real is no width, so nothing is drawn, and a comparison in
\`omit\` with an operand that is not real is false, so the sample is kept. A value
that is never real (\`"1 + i"\`) or complex (it reads \`z\`) is an error at the
property. In a cell with \`"numbers": "real"\` the display expressions are
computed in ℝ too.`,
  },
  {
    id: 'colors',
    title: 'Colors',
    prose: `
A color is a string in any CSS color notation: hex (\`#f80\`, \`#ff880080\`), a
name (\`tomato\`, \`transparent\`), \`rgb()\`, \`hsl()\`, \`hwb()\`, \`lab()\`,
\`lch()\`, \`oklab()\`, \`oklch()\`, or \`color()\` in \`srgb\`, \`srgb-linear\` or
\`display-p3\`, with an optional alpha (\`"oklch(0.7 0.15 250 / 50%)"\`). A
color outside sRGB is clipped when it is drawn. A string that is not a color is
a \`schema\` error that says why (\`"tomatoe"\` asks "did you mean \`tomato\`?"),
and the property takes the inherited color. The same holds for every color in
the style.

A color property that takes an expression takes a color expression, which names
its map and range: \`"line-color": "colormap(normalize(y, 0, 2), 'magma')"\`.
[Color a drawing](${guideHref('color')}) says how, and
[Color](${languageSectionHref('color')}) lists the functions.

A string that is a CSS color is read as one before any expression, so a cell
named \`red\` does not change \`"line-color": "red"\`. A name defined by a cell
or a library, written alone, is an expression: with \`warm := color('#f80')\`,
\`"scalar-field-color": "warm"\` fills the field with it.

A line's, a field's and a stepped set's color may vary along the drawing, as
above, and so may a marker's inside and border, and a circle's or a polygon's
fill, over a set, and a complex field's contour lines over the plane. A color
that is one for the whole drawing (a halo) takes a constant or a slider
expression; one that varies over the drawing there, such as
\`"complex-field-mag-contour-halo-color": "colormap(re(@value), 'viridis')"\`, is
not applied.

A fitted \`normalize\` or \`centered\` is measured per drawing. A field measures
it on the GPU over a 256×256 grid of the view, following each peak to its top,
and fits the middle 98% where a pole would stretch it; a slider builds nothing. An explicit or
implicit curve measures it over its samples in view, held while the view moves;
a parametric curve or a family over all its samples. A set measures it over the
whole set, leaving out elements not drawn or with opacity 0.`,
  },
  {
    id: 'halos',
    title: 'Halos',
    prose: `
A halo is a band drawn under a drawing, in the theme's background by default, so
that it stands off what lies beneath it: \`text-halo-width\` round a label,
\`line-halo-width\` on each side of a line (a curve, a \`line\`, a
segment, and their heads), \`circle-line-halo-width\` and
\`polygon-line-halo-width\` round a shape's outline, and \`point-halo-width\`
round a whole marker, outside its border. Each is in CSS pixels and constant
under zoom; a line's, an outline's and a marker's are 0 by default.

Each drawing's halo is drawn under it, so a curve that crosses itself shows no
break, and a cell's halo covers the cells drawn beneath it. A see-through halo is
as flat where a line crosses itself, or where letters meet, as anywhere else. A
halo fades with its drawing's opacity, and the alpha of its color
(\`line-halo-color\`, …) is its own strength. A line's halo width may vary
along the curve as its width does (\`"line-halo-width": "4 * exp(-x^2)"\` on
\`y = sin(x)\`), and on a set per member, a label's per text.`,
    example: {
      cells: [
        {
          value: '{ (2 * sin(2 * t), 2 * sin(3 * t)) : 0 <= t <= 2 * pi }',
          display: { 'line-halo-width': 3, 'line-width': 2.5 },
        },
        { value: 'y = x / 2', display: { 'line-width': 2 } },
      ],
    },
  },
  {
    id: 'in-the-editor',
    title: 'In the editor',
    prose: `
In the docs editor's Cells tab, a drawing cell's style button :icon-style: opens its
display properties, each row named in words in its group's card ("Modulus
contours" › "Opacity"; the full name and the one line here are the row's tooltip, and the
name is what an edit writes). A card's header says in a line what is set in it,
or \`off\` where its opacity is 0, and opens and closes it. A part's card has a
switch: off writes 0 to its opacity (a shading's strength, or its width where it
has no opacity), and on takes that 0 away, or writes a value that shows where
the part is off by default. A property that has no
effect now is left out unless the cell sets it: a complex field shows the two
contour families its coordinates draw, side by side in one card, since they have
the same rows. A label's anchor is a picker of the nine places on its box, with
its offset beside it. A dot by a row's name says its value is
the cell's, a ring the plot's, and neither the default; the default shown is the one the cell is drawn with, the
theme's where the style gives it (\`plot.describe(id).defaults\`). Emptying a
field removes the property, so the inherited value applies again.

A number field takes an expression, and an \`ƒ\` mark shows a property that
may vary: along the curve, over an implicit curve's or a field's plane, or per
element of a set, in the variables its tooltip names (solid once its expression
varies there, as \`plot.describe(id).perSample\` says; \`variables\` there
lists the names). An expression
is shown below its row as code, laid out over lines when it is long (the
definition keeps it on one), and edited there. A color map it calls has a chip
before its name that picks another, and so has each constant color,
\`color('tomato')\` or \`rgb(1, 0.5, 0)\`, which opens the color picker. A color
has a swatch, an opacity in percent (written as \`#rrggbbaa\`; picking a hue
keeps it) and a text field that takes any CSS color; a choice is a select, and
\`auto\` or \`none\` a button beside the number. A setting with a
\`display-not-applicable\` or \`display-not-per-sample\` diagnostic is dimmed,
with the diagnostic's explanation, not hidden.

A folder's style button :icon-style: opens the same panel over the cells in it that draw
something, in a section for each drawing type when there are several. A value
every cell has is shown as a cell's is; where they differ the row says "mixed"
and its dot is half filled. Changing a row writes the value to each of those
cells, and its × removes it from each. Nothing is kept on the folder, so a cell
added later does not take the others' style.

**Plot settings** :icon-plot-settings:, in the site's header on the editor and
an example's page, opens one panel under its button, over the plot, with the
cells left in place; "Close", the button again or Escape closes it. In a
guide figure, where the button is in the bar above the cells, the panel
takes the cell list's place and "‹ Cells" returns to it. Its first section is the plot's: View, which edits the
definition's \`view\` (\`aspect\`, with a one-click \`1:1\`; \`x-range\` and
\`y-range\`, two ends each, numbers or expressions; and "Use the current view",
which writes the panned or zoomed view into both ranges), then the top-level
\`style\` as cards, one per group of [the plot's style](${sectionHref(displayHref(), STYLE_ID)}),
a group that can be hidden with its switch. A property of a type the editor does
not know is a text field. "Defaults for drawings" edits the plot-level
\`display\`: one card per kind of drawing the plot has, with the count of its
cells, opening to that kind's cards; a value the plot sets for a kind it does
not draw is kept, under "Not drawn here". A closed card's header says what it
sets. A set value has a reset (×), and a \`schema\` diagnostic at its path
shows on its row.

While a statement has focus nothing else in the editor changes height: its
typeset preview and its problems float over the rows below, a new problem shows
once typing pauses, and the other rows' problems and style panels wait until it
loses focus. Every edit goes through \`set\`, as a JSON edit does, and the JSON
tab shows it. An example page says **Edited** in its bar once its definition
differs from the example, and asks before a link or a closed tab discards it;
reloading the page restores the example.`,
  },
  {
    id: 'as-data',
    title: 'As data',
    prose: `
Every display and style property is also data, for an editor of your own:
[\`PROPERTY_SPEC\`](${sectionHref(apiHref(), 'property-spec')}) from
\`versiera/properties\`, also written out as
\`versiera/properties.json\`. This page is built from it.

Its \`properties\` list each property once: \`name\`, \`scope\` (\`display\` or
\`style\`), \`drawing\` (the \`display.type\` whose prefix it carries; absent on
the bare names), \`type\` (one of \`number\`, \`color\`, \`boolean\`, \`enum\`,
\`string\`, \`dash\`, \`offset\`, \`condition\`, \`step\`, \`colors\`, \`names\`),
\`min\`, \`max\`, \`values\`, the \`keywords\` it also takes (\`"auto"\`,
\`"none"\`), whether it takes an \`expression\`, its \`default\` or, where the
theme or another property decides, \`defaultRule\` in words, a \`description\`, a
one-line \`summary\` where the description is longer, and the \`label\` and
\`group\` an editor shows instead of the name ("Modulus contours" › "Opacity"
for \`complex-field-mag-contour-opacity\`). Its \`drawings\` name each renderer, the
\`display.type\` it draws, and the \`parts\` it paints beside its body, each a
\`part\` and the \`prefix\` its names share (\`text-halo\` for \`text-halo-width\`
and \`text-halo-color\`); a part has the same attributes on every drawing, listed
by \`PART_ATTRIBUTES\`. \`type\` and \`axes\` are marked \`perCell\`: their
values are decided per cell (\`plot.describe(id).displayTypes\`, the names the
cell writes), and a plot-level \`display\` cannot set them.`,
  },
];

/** The style section's introduction: the default theme, the cascade, style colors as expressions, themes. */
const STYLE_PROSE = `
The style is one flat object of kebab-case keys, each named for the part it
draws. A plot that sets none draws the **default** theme, whose colors follow the
page: each is a conditional on the host value \`@colorScheme\`,
\`if(@colorScheme == 'dark', <dark>, <light>)\`, and the host says light or dark
with \`Plot.create(el, { colorScheme })\` or
[\`plot.setColorScheme\`](${sectionHref(apiHref(), 'setcolorscheme')}). Overrides
apply over it key by key like a stylesheet: the default, then the host's
\`style\` option ([\`plot.setStyle\`](${sectionHref(apiHref(), 'setstyle')})),
then the definition's [\`style\`](${sectionHref(definitionHref(), 'style')}).

A style color, and each color of \`line-colors\`, is a CSS color or an expression
of constants and \`@colorScheme\`. The comparison is decided when the plot is
made, so a conditional is one color, and a change of scheme folds it again:

\`\`\`json
{ "style": { "background": "if(@colorScheme == 'dark', '#16181d', 'white')" } }
\`\`\`

A cell's or the plot's \`display\` color still wins over \`line-colors\`. An
unknown key (with a "did you mean") or a bad value is a \`schema\` diagnostic at
its path, and the value below it applies; an expression that is no color is a
\`type\` error. \`light\` and \`dark\` blocks are gone: each is an error that
names the conditional. A key written as the style once was, nested (a \`grid\`
object that holds \`major\`) or in camelCase, is an error that names its flat
key, and is not applied. Changing the style or the scheme rebuilds no shader. The
label font is not a style property: it is a font atlas, chosen by
\`Plot.create\`'s \`text\` option.`;

/** The themes' introduction, above their table. */
const THEMES_PROSE = `
A theme is a named set of style values: the ground, the ink of the axes, ticks,
labels and frame, the grid, and the six colors uncolored drawings take in turn
(\`THEMES\` in the package). Each one's axes, ticks, labels and cycle colors
contrast with its ground at 3 : 1 or more. A definition does not name its theme:
**Plot settings ▸ Theme** :icon-plot-settings: in the editor writes a theme's values into \`style\`,
where any of them can be changed, and \`default\` removes them. The four cover
themes, after the covers of mathematics paperbacks, write plain colors and draw
the same on a light and a dark page.`;

/** The themes, one row each: name, a swatch strip of its ground and cycle, and its values. */
function themesTable(doc: Document, scheme: 'light' | 'dark'): HTMLElement {
  const table = doc.createElement('table');
  table.className = 'themes-table';
  const head = doc.createElement('tr');
  for (const t of ['Theme', 'Ground and cycle', 'Ink']) {
    const th = doc.createElement('th');
    th.textContent = t;
    head.append(th);
  }
  table.append(head);
  for (const name of THEME_NAMES) {
    const drawn = themeStyle(name, scheme);
    const tr = doc.createElement('tr');
    const n = doc.createElement('td');
    const code = doc.createElement('code');
    code.textContent = name;
    n.append(code);
    const strip = doc.createElement('td');
    const ground = doc.createElement('span');
    ground.className = 'theme-strip-ground';
    ground.style.background = drawn.background;
    ground.title = drawn.background;
    for (const c of drawn['line-colors']) {
      const sw = doc.createElement('span');
      sw.className = 'theme-strip-color';
      sw.style.background = c;
      sw.title = c;
      ground.append(sw);
    }
    strip.append(ground);
    const ink = doc.createElement('td');
    const inkCode = doc.createElement('code');
    inkCode.textContent = name === 'default' ? 'follows the page' : drawn['label-color'];
    ink.append(inkCode);
    tr.append(n, strip, ink);
    table.append(tr);
  }
  return table;
}

// ---- the page ----

/** Render the page into `el`, showing one section when `only` names one. */
export function renderDisplayReference(el: HTMLElement, only: string | null = null): void {
  const doc = el.ownerDocument;
  const h = <K extends keyof HTMLElementTagNameMap>(name: K, text?: string, cls?: string) => {
    const node = doc.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const markdown = (text: string, cls = 'prose') => {
    const div = h('div', undefined, cls);
    div.innerHTML = renderMarkdown(text.trim());
    return div;
  };
  const inlineP = (text: string, cls: string) => {
    const p = h('p', undefined, cls);
    p.innerHTML = renderInline(text);
    return p;
  };
  const namingHeading = () => {
    const heading = h('h2', 'How names are built');
    heading.id = NAMING_ID;
    return heading;
  };
  const shownSection = DISPLAY_SECTIONS.find(s => s.id === only) ?? null;
  const here = displayHref(shownSection?.id ?? null);

  el.replaceChildren(
    h('h1', 'Display properties'),
    markdown(
      `How a cell is drawn: the keys of a cell's \`display\`, of the plot-level \`display\` that sets defaults for every drawing, and of the plot's \`style\`. Where they go in a definition: [the definition format](${definitionHref()}).`,
      'prose lede'
    ),
    namingHeading(),
    markdown(NAMING_PROSE),
    codeBlock(
      doc,
      compactJson({
        value: 'circle((0, 0), 1)',
        display: {
          'circle-line-width': 3,
          'circle-fill-color': 'gold',
          'circle-fill-opacity': 0.5,
        },
      }),
      'json'
    )
  );

  const filter = h('nav', undefined, 'tags display-filter');
  filter.setAttribute('aria-label', 'Show one drawing');
  const chip = (id: string | null, text: string) => {
    const a = h('a', text, id === (shownSection?.id ?? null) ? 'tag active' : 'tag');
    a.href = displayHref(id);
    if (id === (shownSection?.id ?? null)) a.setAttribute('aria-current', 'true');
    return a;
  };
  filter.append(chip(null, 'All'));
  for (const s of DISPLAY_SECTIONS) filter.append(chip(s.id, s.title));
  el.append(filter);

  const details = entryDetails();
  const index = (props: readonly PropertySpec[]) => {
    const table = h('table', undefined, 'lang-table ref-overview display-index');
    const head = h('tr');
    for (const x of ['Name', 'Type', 'Default', 'Description']) head.append(h('th', x));
    table.append(head);
    for (const p of props) {
      const tr = h('tr');
      const name = h('td');
      const a = h('a');
      a.href = sectionHref(here, p.name);
      a.append(h('code', p.name));
      name.append(a);
      const cell = (md: string) => {
        const td = h('td');
        td.innerHTML = renderInline(md);
        return td;
      };
      tr.append(name, cell(typeShort(p)), cell(defaultShort(p)), cell(p.summary ?? p.description));
      table.append(tr);
    }
    return table;
  };
  const entries = (props: readonly PropertySpec[]) =>
    props.map(p => renderEntry(doc, entryOf(p, details), 'h4'));

  for (const section of DISPLAY_SECTIONS) {
    if (shownSection && section !== shownSection) continue;
    const box = h('section', undefined, 'display-section');
    box.dataset.drawing = section.id;
    const heading = h('h2', section.title);
    heading.id = section.id;
    box.append(heading, inlineP(section.lede, 'display-section-lede'));
    if (section.id === STYLE_ID) {
      box.append(markdown(STYLE_PROSE));
      const themes = h('h3', 'Themes');
      themes.id = THEMES_ID;
      box.append(themes, markdown(THEMES_PROSE), themesTable(doc, siteScheme(doc)));
    }

    const fieldGroups = FIELD_GROUPS[section.id];
    const grid = fieldGroups ? section.properties.filter(p => fieldGroups.groups.has(p.group)) : [];
    const parts = partSections(section);
    const main = section.properties.filter(
      p => !grid.includes(p) && !parts.some(s => s.properties.includes(p))
    );
    box.append(index(main));
    const drawings = drawingsOf(section.id);
    if (drawings.length > 0) {
      const bare = DISPLAY_SECTIONS[0].properties.filter(p => !p.except?.includes(section.id));
      box.append(
        inlineP(
          `Drawn by: ${drawings.map(d => withArticle(d.label)).join(', ')}. It also takes the bare names ${bare
            .map(p => `[\`${p.name}\`](${sectionHref(displayHref(), p.name)})`)
            .join(', ')}.`,
          'display-section-note'
        )
      );
    }
    box.append(...entries(main));
    if (section.id === BARE_ID) {
      const typesHeading = h('h3', 'What each value draws');
      typesHeading.id = DISPLAY_TYPES_ID;
      box.append(typesHeading, markdown(DISPLAY_TYPES_PROSE), typesTable(h));
    }
    for (const part of parts) {
      const sub = h('h3', part.title);
      sub.id = part.id;
      box.append(sub, index(part.properties), ...entries(part.properties));
    }
    if (fieldGroups && grid.length > 0) {
      const sub = h('h3', fieldGroups.title);
      sub.id = fieldGroups.id;
      box.append(sub, markdown(fieldGroups.prose()), index(grid), ...entries(grid));
    }
    el.append(box);
  }

  if (!shownSection) {
    const rules = h('section', undefined, 'display-section');
    const heading = h('h2', 'How a value is read');
    heading.id = RULES_ID;
    rules.append(heading);
    for (const rule of DISPLAY_RULES) {
      const sub = h('h3', rule.title);
      sub.id = rule.id;
      rules.append(sub, markdown(rule.prose));
      if (rule.example) rules.append(codeBlock(doc, compactJson(rule.example), 'json'));
    }
    el.append(rules);
  }

  formatReference(el);
}

function typesTable(
  h: <K extends keyof HTMLElementTagNameMap>(
    name: K,
    text?: string,
    cls?: string
  ) => HTMLElementTagNameMap[K]
): HTMLTableElement {
  const table = h('table', undefined, 'lang-table');
  const head = h('tr');
  for (const x of ['Value', 'Example', 'Drawn as, the default first']) head.append(h('th', x));
  table.append(head);
  const cell = (md: string) => {
    const td = h('td');
    td.innerHTML = renderInline(md);
    return td;
  };
  for (const m of displayTypeRows()) {
    const tr = h('tr');
    tr.append(
      h('td', m.label),
      cell(`\`${m.example}\``),
      cell(
        (m.default === null ? 'nothing by default (a warning); ' : '') +
          m.types.map(x => `\`${x}\``).join(', ') +
          // Ticket 2660: a set has no order to join its points in.
          (m.type === 'points' ? ' (a list only)' : '')
      )
    );
    table.append(tr);
  }
  for (const m of UNDRAWN_VALUES) {
    const tr = h('tr');
    tr.append(h('td', m.label), cell(`\`${m.example}\``), cell(m.drawn));
    table.append(tr);
  }
  return table;
}
