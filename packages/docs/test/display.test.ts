/**
 * `/display`, the display properties (ticket 2123), cannot drift from
 * the plot package's property specification: every specified property
 * has an entry and every entry a specified property, every sample
 * parses, every index line is short, no two entries share a paragraph,
 * and the table of what each value draws is the pipeline's.
 */
import test from 'tape';
import { parsePlotSpecParts } from '@versiera/plot';
import { PROPERTY_SPEC, partPropertyNames } from '@versiera/plot/properties';
// The drawing table is internal to the plot package (ticket 0037); read it
// from its internals, as the language test does.
import {
  chooseDrawingFor,
  planDefinition,
  plotColorEvaluator,
  plotDisplayEvaluator,
  rendererFor,
  resolvePlotDisplay,
  DISPLAY_PROPERTIES,
  identifyCells,
  stylePaths,
} from '@versiera/plot/internals';
import { DRAWINGS, DRAWING_NAMES, type DrawableKind } from '@versiera/core/analysis';
import { compileProgram, composeRegistry } from '@versiera/core';
import {
  BARE_ID,
  COMPLEX_GRID_ID,
  NAMING_ID,
  NAMING_PROSE,
  SCALAR_GRID_ID,
  partSections,
  DISPLAY_RULES,
  DISPLAY_SECTIONS,
  STYLE_ID,
  displayTypeRows,
  entryDetails,
  entryOf,
  sampleOf,
} from '../src/pages/display.js';
import { SUMMARY_MAX, summaryText } from '../src/pages/reference-entry.js';
import { renderInline, renderMarkdown } from '../src/markdown.js';
import { displayHref, parseRoute, sectionHref } from '../src/pages/routes.js';

const entries = DISPLAY_SECTIONS.flatMap(s => s.properties);
const details = entryDetails();

/** Rendered HTML without its code, so a backtick left is one that shows. */
const stripCode = (html: string): string => html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, '');
/** Rendered HTML as text. */
const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

test('display reference: the route, and its filter (ticket 2123)', t => {
  t.deepEqual(parseRoute(displayHref()), { page: 'display', drawing: null });
  t.deepEqual(parseRoute(displayHref('line')), { page: 'display', drawing: 'line' });
  t.deepEqual(parseRoute(sectionHref(displayHref('line'), 'line-width')), {
    page: 'display',
    drawing: 'line',
  });
  t.end();
});

test('display reference: every specified property has an entry, and every entry a property', t => {
  t.deepEqual(
    entries.map(p => p.name).sort(),
    PROPERTY_SPEC.properties.map(p => p.name).sort(),
    'one entry per property of PROPERTY_SPEC'
  );
  t.equal(new Set(entries).size, entries.length, 'each property in one section');
  const declared = new Set(DISPLAY_PROPERTIES.flatMap(d => d.properties.map(p => p.name)));
  for (const name of declared)
    t.ok(
      entries.some(p => p.name === name),
      `${name}: an entry`
    );
  t.deepEqual(
    DISPLAY_SECTIONS.find(s => s.id === STYLE_ID)?.properties.map(p => p.name),
    stylePaths().map(([p]) => p),
    'every style key, in schema order'
  );
  t.deepEqual(
    DISPLAY_SECTIONS.find(s => s.id === BARE_ID)?.properties.map(p => p.name),
    ['type', 'axes', 'omit', 'visible', 'readout'],
    'the bare names have one section, first'
  );
  t.equal(DISPLAY_SECTIONS[0].id, BARE_ID);
  for (const s of DISPLAY_SECTIONS.slice(1, -1)) {
    t.ok(
      PROPERTY_SPEC.drawings.some(d => d.type === s.id),
      `${s.id}: a section per drawing type`
    );
    t.ok(s.properties.length > 0, `${s.id}: has properties`);
  }
  t.deepEqual(
    [...new Set(PROPERTY_SPEC.drawings.map(d => d.type))].sort(),
    DISPLAY_SECTIONS.slice(1, -1)
      .map(s => s.id)
      .sort(),
    'every drawing type has a section'
  );
  const ids = [
    ...DISPLAY_SECTIONS.flatMap(s => [s.id, ...s.properties.map(p => p.name)]),
    ...DISPLAY_RULES.map(r => r.id),
    COMPLEX_GRID_ID,
    SCALAR_GRID_ID,
    NAMING_ID,
    ...DISPLAY_SECTIONS.flatMap(s => partSections(s).map(p => p.id)),
  ];
  t.equal(new Set(ids).size, ids.length, 'every heading and entry has its own id');
  t.end();
});

test('display reference: every index line is one line, and nothing rendered shows a backtick', t => {
  for (const p of entries) {
    const entry = entryOf(p, details);
    const line = summaryText(entry.summary);
    t.ok(line.length <= SUMMARY_MAX, `${p.name}: its line is ${line.length} characters`);
    t.notOk(/`/.test(stripCode(renderInline(entry.summary))), `${p.name}: the line shows none`);
    if (entry.detail) {
      t.notOk(/`/.test(stripCode(renderMarkdown(entry.detail))), `${p.name}: the detail none`);
    }
    for (const [label, value] of entry.facts) {
      t.notOk(/`/.test(stripCode(renderInline(value))), `${p.name}: ${label} shows none`);
    }
  }
  for (const rule of DISPLAY_RULES) {
    t.notOk(/`/.test(stripCode(renderMarkdown(rule.prose))), `${rule.id}: no backtick shows`);
  }
  t.end();
});

test('display reference: no ADR or ticket is cited in what the page renders', t => {
  const cites = /\bADRs?\s+D\d+|\(D\d+\b|\bD\d+\s*(?:§|G\d|C\d|A\d)|\btickets?\s+#?\d+/i;
  for (const p of entries) {
    const entry = entryOf(p, details);
    for (const text of [entry.summary, entry.detail ?? '', ...entry.facts.map(f => f[1])]) {
      t.notOk(cites.test(stripCode(renderMarkdown(text))), `${p.name}: cites nothing`);
    }
  }
  t.end();
});

test('display reference: no two entries share a paragraph (ticket 2123)', t => {
  const seen = new Map<string, string>();
  for (const p of entries) {
    const entry = entryOf(p, details);
    const paragraphs = [
      entry.summary,
      ...(entry.detail ?? '').split(/\n\s*\n/).filter(x => x.trim() !== ''),
    ].map(x => textOf(renderInline(x)));
    for (const paragraph of paragraphs) {
      const other = seen.get(paragraph);
      t.ok(other === undefined || other === p.name, `${p.name}: "${paragraph.slice(0, 50)}…" once`);
      if (other !== undefined && other !== p.name) t.comment(`also in ${other}`);
      seen.set(paragraph, p.name);
    }
  }
  t.ok(seen.size > entries.length, 'the entries have detail');
  // Sentences a stem shares are said once, by the first entry of the stem.
  const same = (name: string) =>
    entryOf(entries.find(p => p.name === name)!, details).seeAlso.map(l => l.text);
  t.equal(
    details.get('polygon-line-color')?.detail,
    '',
    'polygon-line-color says nothing circle-line-color does'
  );
  t.ok(
    same('polygon-line-color').includes('the same on a circle: `circle-line-color`'),
    'and links it'
  );
  t.ok(
    same('polygon-opacity').some(x => x.includes('circle-opacity')),
    'a shared sentence is linked'
  );
  t.end();
});

test('display reference: every sample is a definition that parses without a problem', t => {
  for (const p of entries) {
    const sample = sampleOf(p);
    t.deepEqual(parsePlotSpecParts(sample).problems, [], `${p.name}: its sample`);
    const display = (sample.cells as { display?: Record<string, unknown> }[]).find(
      c => c.display
    )?.display;
    const set = p.scope === 'style' ? (sample.style as Record<string, unknown>) : display;
    t.ok(set && p.name in set, `${p.name}: the sample sets it`);
  }
  for (const rule of DISPLAY_RULES) {
    if (rule.example)
      t.deepEqual(parsePlotSpecParts(rule.example).problems, [], `${rule.id}: its example`);
  }
  t.end();
});

test('display reference: a part a drawing declares has its own heading, its body does not', t => {
  for (const section of DISPLAY_SECTIONS) {
    const declared = PROPERTY_SPEC.drawings
      .filter(d => d.type === section.id)
      .flatMap(d => (d.parts ?? []).filter(p => p.prefix !== d.type));
    const shown = partSections(section);
    t.deepEqual(
      [...new Set(declared.map(p => `${p.prefix}-part`))],
      shown.map(p => p.id),
      `${section.id}: a heading per declared part`
    );
    for (const part of shown) {
      const decl = declared.find(d => `${d.prefix}-part` === part.id)!;
      t.deepEqual(
        part.properties.map(p => p.name),
        partPropertyNames(decl),
        `${part.id}: its properties`
      );
    }
  }
  const text = partSections(DISPLAY_SECTIONS.find(s => s.id === 'text')!);
  t.deepEqual(
    text.map(p => [p.title, p.properties.map(x => x.name)]),
    [['Halo', ['text-halo-width', 'text-halo-color']]],
    "a label's halo is a part"
  );
  t.end();
});

test('display reference: the page opens on the naming rule, every part with its attributes (ticket 2278)', t => {
  const html = renderMarkdown(NAMING_PROSE.trim());
  t.notOk(/`/.test(stripCode(html)), 'no backtick shows');
  for (const part of ['line', 'fill', 'contour', 'halo', 'head']) {
    t.ok(
      new RegExp(`data-label="Part"><code[^>]*>${part}</code>`).test(html),
      `${part}: a row of the table`
    );
  }
  const text = textOf(html);
  t.ok(/body is named bare/.test(text), 'the body is named bare');
  t.ok(/same attributes everywhere/.test(text), 'a part has the same attributes everywhere');
  t.ok(/Zero turns a part off/.test(text), 'zero turns a part off');
  const scalar = DISPLAY_SECTIONS.find(s => s.id === 'scalar-field')!;
  t.ok(
    scalar.properties.some(p => p.name === 'scalar-field-contour-step' && p.group === 'Contours'),
    'a scalar field groups where its contours fall'
  );
  t.end();
});

test('display reference: a complex field keeps its shading, contours and fades under one heading', t => {
  const complex = DISPLAY_SECTIONS.find(s => s.id === 'complex-field')!;
  const grid = complex.properties.filter(p => ['Shading', 'Contours', 'Fades'].includes(p.group));
  t.ok(grid.length >= 12, `${grid.length} of ${complex.properties.length} grouped`);
  t.ok(
    grid.some(p => p.name === 'complex-field-mag-contour-spacing'),
    "a family's spacing is among them"
  );
  t.ok(
    grid.some(p => p.name === 'complex-field-octave-count'),
    'and the octaves'
  );
  t.ok(
    ['complex-field-zero-fade-strength', 'complex-field-pole-fade-strength'].every(n =>
      grid.some(p => p.name === n && p.group === 'Fades')
    ),
    'and the two fade strengths (ticket 2275)'
  );
  t.end();
});

/** Every drawable kind the renderer table knows. */
const KINDS: Exclude<DrawableKind, 'none'>[] = [
  'explicit-curve',
  'implicit-curve',
  'complex-field',
  'scalar-field',
  'shader',
  'point',
  'point-set',
  'parametric-curve',
  'parametric-region',
  'condition-region',
  'trajectory',
  'text',
  'circle',
  'polygon',
  'segment',
  'tex',
];

test('display reference: what each value draws is the drawing table (D54 §1–§2)', t => {
  const rows = displayTypeRows();
  t.deepEqual(rows.map(m => m.type).sort(), Object.keys(DRAWINGS).sort(), 'one row per value type');
  const names = new Set(DRAWING_NAMES);
  for (const m of rows) {
    t.ok(m.example !== '', `${m.type}: an example`);
    if (m.default !== null)
      t.equal(m.types[0], m.default, `${m.type}: the default is listed first`);
    t.notOk(/\(D\d+\)/.test(m.label), `${m.type}: its label cites nothing`);
    for (const type of m.types) {
      t.ok(names.has(type), `${m.type}: ${type} is a public name`);
      const chosen = KINDS.flatMap(k => {
        const { drawing, error } = chooseDrawingFor(k, type);
        return !error && drawing.displayType === type ? [drawing.kind] : [];
      });
      t.ok(
        chosen.some(k => rendererFor(k) !== undefined),
        `${m.type}: ${type} has a renderer`
      );
    }
  }
  for (const d of DISPLAY_PROPERTIES) t.ok(rendererFor(d.kind), `${d.label}: a renderer kind`);
  t.end();
});

const rule = (id: string) => DISPLAY_RULES.find(r => r.id === id);

test('display reference: a display expression is planned as documented (ticket 0063)', t => {
  const example = rule('a-number-as-an-expression')?.example;
  t.ok(example, 'the rule has an example');
  // Numbered as a new viewer numbers the id-less cells (ticket 0419).
  const cells = identifyCells(
    (example as { cells: { value: string; display?: object; slider?: object }[] }).cells
  );
  const curve = cells.find(c => c.display !== undefined)?.id ?? '';
  const compiled = compileProgram(
    {
      axes: ['x', 'y'],
      complex: 'z',
      cells: cells.map(c => ({
        id: c.id,
        source: c.value,
        ...(c.slider ? { slider: { min: 0, max: 4 } } : {}),
        ...(c.display ? { display: c.display as Record<string, string> } : {}),
      })),
    },
    { registry: composeRegistry([]) }
  );
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'the example has no problems'
  );
  t.equal(
    compiled.value.plan.display[curve]?.['line-width']?.kind,
    'slot',
    'its line-width is a uniform slot'
  );
  t.end();
});

test('display reference: a plot-level display expression folds or is inherited as documented (tickets 0431, 2277)', t => {
  const example = rule('expressions-at-plot-level')?.example as {
    display: Record<string, string>;
  };
  const context = { registry: composeRegistry([]) };
  const evaluate = plotDisplayEvaluator(context);
  const evaluateColor = plotColorEvaluator(context);
  t.deepEqual(
    resolvePlotDisplay(example.display, evaluate, evaluateColor),
    {
      display: { 'line-width': Math.SQRT2 },
      problems: [],
      inherited: { 'line-opacity': 'a' },
    },
    'the constant folds to a number; the one that reads a slider is written on each cell'
  );
  const read = resolvePlotDisplay(
    { 'line-color': "colormap(normalize(y), 'viridis')" },
    evaluate,
    evaluateColor
  );
  t.deepEqual(
    read,
    { display: {}, problems: [], inherited: { 'line-color': "colormap(normalize(y), 'viridis')" } },
    'a color that reads the curve is written on each cell, as the prose says'
  );
  const color = resolvePlotDisplay(
    { 'line-color': "colormap(0.3, 'viridis')" },
    evaluate,
    evaluateColor
  );
  t.deepEqual(color.problems, [], 'a color expression of constants folds');
  t.match(String(color.display?.['line-color']), /^color\(srgb /, 'to one color');
  t.end();
});

test('display reference: a per-sample display expression is planned as documented (ticket 0065)', t => {
  const example = rule('varying-along-a-drawing')?.example;
  const context = { registry: composeRegistry() };
  const { input } = planDefinition(example, context);
  const compiled = compileProgram(input, context);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'the example has no problems'
  );
  const display = compiled.value.plan.display[input.cells[0].id] ?? {};
  t.deepEqual(
    Object.entries(display).map(([k, v]) => [k, v.kind === 'color' ? v.rate : v.kind]),
    [
      ['line-width', 'sample'],
      ['line-color', 'sample'],
    ],
    'its width and color are computed per sample'
  );
  t.end();
});

test('display reference: an unknown style key is reported at its path (ticket 0312)', t => {
  const [problem] = parsePlotSpecParts({ style: { 'gird-fade': true } }).problems;
  t.deepEqual(problem?.path, ['style', 'gird-fade'], 'at its path');
  t.match(problem?.message ?? '', /did you mean `grid-fade`/, 'with a suggestion');
  t.end();
});
