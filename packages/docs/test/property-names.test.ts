/**
 * D47 (ticket 1092): every display property is `<type>-<what>`, and the
 * types are `line`, `scalar-field` and `complex-field`. No name from
 * before D47 is left in the docs: not in a definition (every display of
 * every corpus file and image state), and not in the prose that teaches
 * the names (the guide, the gallery's notes, the fixtures, the reference
 * pages). The old names come from the plot package's own table, so a
 * name added there is checked here too.
 *
 * A one-word old name (`color`, `fill`, `part`) is also an ordinary word,
 * a function (`color('red')`) or a style key, so prose is checked for the
 * forms a property is written in: `"color":` and `display.color`. A
 * camelCase one (`lineWidth`) is checked wherever it is in backticks. A
 * line that says what the names were before D47 is the one exception; it
 * says so as "before D47" in a comment or "from an earlier version" in
 * reader copy, which cites no ADR.
 *
 * Ticket 1106 adds the rest of the definition: no view key from before
 * D47 (`xRange`), and every `style` one flat object of the plot's own
 * keys, nothing nested, in every definition and state; in prose, no
 * old style key (`textScale`, `grid.minor.visible`, `style.axisLabels`).
 *
 * Ticket 2102 removes the cell key `hidden` for `display.visible`: no
 * cell of the corpus has it, and no prose writes it as a key.
 *
 * Ticket 2278 closes D58: no file under `packages/docs/`, `docs/` (but
 * `docs/decisions/` and its index, which record the old names) or a package README
 * writes a name D58 removed (a key of `D58_RENAMES`), `arrow(` or
 * `"type": "arrow"`, in any form, prose or code. This file is the one
 * exception, and a line that says "from an earlier version" another.
 */
import test from 'tape';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  D47_RENAMES,
  D47_STYLE_RENAMES,
  D47_TYPE_RENAMES,
  D47_VIEW_RENAMES,
  D58_RENAMES,
  D58_TYPE_REMOVALS,
  STYLE_SCHEMA,
  flattenCells,
} from '@versiera/plot/internals';
import { REMOVED_MAP_FUNCTIONS } from '@versiera/core/color';
import { corpusFiles } from './corpus-files.js';

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..');
// D47's old names, and the names D58 removed (ticket 2265), which its tickets fill.
const OLD = new Set([
  ...Object.values(D47_RENAMES).flatMap(m => Object.keys(m)),
  ...Object.keys(D58_RENAMES),
]);
const OLD_TYPES = Object.keys(D47_TYPE_RENAMES);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = [...OLD]
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join('|');
const camel = [...OLD]
  .filter(n => /[A-Z]/.test(n))
  .sort((a, b) => b.length - a.length)
  .join('|');
const types = OLD_TYPES.map(escape).join('|');
// `curve` is also a value type (`DISPLAY_TYPES`), written `type: 'curve'` in code.
const codeTypes = OLD_TYPES.filter(n => n !== 'curve')
  .map(escape)
  .join('|');

/** View and style keys from before D47 (ticket 1106): camelCase ones and dotted style paths. */
const OLD_KEYS = [
  ...Object.keys(D47_VIEW_RENAMES),
  ...Object.keys(D47_STYLE_RENAMES),
  // The nested style's groups, which a camelCase key named alone.
  'axisLabels',
]
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join('|');

/** The forms an old name is written in, in prose or code. */
const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [new RegExp(`\`(?:view\\.|style\\.)?(${OLD_KEYS})(?![\\w-])`), 'an old view or style key'],
  [new RegExp(`\\\\?"(${OLD_KEYS})\\\\?"\\s*:`), 'an old view or style key'],
  [new RegExp(`\\\\?"(${names})\\\\?"\\s*:`), 'an old name as a key'],
  [new RegExp(`'(${names})'\\s*:`), 'an old name as a key'],
  [new RegExp(`display\\.(${names})\\b(?!-)`), 'an old name as display.<name>'],
  [new RegExp(`\`(${camel})\``), 'an old name in backticks'],
  [new RegExp(`\\\\?"type\\\\?"\\s*:\\s*\\\\?"(${types})\\\\?"`), 'an old type'],
  [new RegExp(`type:\\s*'(${codeTypes})'`), 'an old type'],
  // D65 F2: `normalize(v, 0, 'auto')` is `normalize(v, 0, @max(v))`.
  [/\bnormalize\([^`"\n]*['"]auto['"]/, "an 'auto' end, now @min(v) or @max(v)"],
  [/\\?"hidden\\?"\s*:|\bhidden:\s*(?:true|false)\b/, 'the cell key `hidden`'],
];

/** `file:line: what: text` for each line that writes an old name. */
function oldNames(label: string, text: string): string[] {
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (/before D47|from an earlier version/.test(line)) return;
    for (const [re, what] of PATTERNS) {
      const m = re.exec(line);
      if (m) out.push(`${label}:${i + 1}: ${what}: ${m[0]}`);
    }
  });
  return out;
}

/**
 * A markdown file with its `json` blocks blanked, line for line: a
 * definition is checked whole above, and its `style` has keys of its own.
 */
function prose(text: string): string {
  return text.replace(/```json[^\n]*\n[\s\S]*?\n```/g, m => m.replace(/[^\n]/g, ''));
}

/** Every key of a display object that is a name from before D47. */
function oldKeys(display: unknown): string[] {
  if (typeof display !== 'object' || display === null) return [];
  return Object.keys(display).filter(k => OLD.has(k));
}

test('D47: the corpus writes no display name from before D47 (ticket 1092)', t => {
  const problems: string[] = [];
  for (const file of corpusFiles()) {
    const def = file.load().definition as {
      display?: unknown;
      cells?: { display?: { type?: unknown } }[];
    };
    for (const k of oldKeys(def.display)) problems.push(`${file.label}: display.${k}`);
    flattenCells(def.cells ?? []).forEach((c, i) => {
      for (const k of oldKeys(c.display)) problems.push(`${file.label}: cells[${i}].display.${k}`);
      const type = c.display?.type;
      if (typeof type === 'string' && OLD_TYPES.includes(type)) {
        problems.push(`${file.label}: cells[${i}].display.type ${type}`);
      }
    });
  }
  const cases = JSON.parse(readFileSync(join(DOCS, 'test/images/cases.json'), 'utf8')) as {
    states: { name: string; patch?: { cells?: Record<string, { display?: unknown }> } }[];
  };
  for (const s of cases.states) {
    for (const [i, c] of Object.entries(s.patch?.cells ?? {})) {
      for (const k of oldKeys(c.display))
        problems.push(`cases.json ${s.name}: cells.${i}.display.${k}`);
    }
  }
  t.deepEqual(problems, [], 'every display is written in D47’s names');
  t.end();
});

/** The problems of a definition's `view` and `style` (ticket 1106). */
function oldViewAndStyle(label: string, view: unknown, style: unknown): string[] {
  const out: string[] = [];
  if (typeof view === 'object' && view !== null) {
    for (const k of Object.keys(view)) {
      if (Object.hasOwn(D47_VIEW_RENAMES, k)) out.push(`${label}: view.${k}`);
    }
  }
  const layer = (s: unknown, at: string) => {
    if (typeof s !== 'object' || s === null) return;
    for (const [k, v] of Object.entries(s)) {
      if (at === 'style' && (k === 'light' || k === 'dark')) layer(v, `style.${k}`);
      else if (!Object.hasOwn(STYLE_SCHEMA, k)) out.push(`${label}: ${at}.${k}`);
    }
  };
  layer(style, 'style');
  return out;
}

test('D47: every view and style in the corpus is in kebab-case, the style flat (ticket 1106)', t => {
  const problems: string[] = [];
  for (const file of corpusFiles()) {
    const def = file.load().definition as { view?: unknown; style?: unknown };
    problems.push(...oldViewAndStyle(file.label, def.view, def.style));
  }
  const cases = JSON.parse(readFileSync(join(DOCS, 'test/images/cases.json'), 'utf8')) as {
    states: { name: string; patch?: { view?: unknown; style?: unknown } }[];
  };
  for (const s of cases.states) {
    problems.push(...oldViewAndStyle(`cases.json ${s.name}`, s.patch?.view, s.patch?.style));
  }
  t.deepEqual(problems, [], 'every key is one the plot reads');
  t.end();
});

test('D47: no cell of the corpus has the key `hidden` (ticket 2102)', t => {
  const problems: string[] = [];
  for (const file of corpusFiles()) {
    const def = file.load().definition as { cells?: object[] };
    flattenCells(def.cells ?? []).forEach((c, i) => {
      if (Object.hasOwn(c, 'hidden')) problems.push(`${file.label}: cells[${i}].hidden`);
    });
  }
  const cases = JSON.parse(readFileSync(join(DOCS, 'test/images/cases.json'), 'utf8')) as {
    states: { name: string; patch?: { cells?: Record<string, object> } }[];
  };
  for (const s of cases.states) {
    for (const [i, c] of Object.entries(s.patch?.cells ?? {})) {
      if (Object.hasOwn(c, 'hidden')) problems.push(`cases.json ${s.name}: cells.${i}.hidden`);
    }
  }
  t.deepEqual(problems, [], 'a drawing is hidden with `display.visible`');
  t.end();
});

test('D47: the prose and the reference pages name no property from before D47 (ticket 1092)', t => {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const file of corpusFiles()) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    problems.push(...oldNames(`${file.home}/${file.file}`, prose(file.text)));
  }
  for (const dir of ['guide', 'examples', 'fixtures']) {
    const readme = join(DOCS, dir, 'README.md');
    problems.push(...oldNames(`${dir}/README.md`, prose(readFileSync(readme, 'utf8'))));
  }
  const pages = join(DOCS, 'src/pages');
  for (const f of readdirSync(pages).filter(f => f.endsWith('.ts'))) {
    problems.push(...oldNames(`src/pages/${f}`, readFileSync(join(pages, f), 'utf8')));
  }
  // The reference pages' words (ticket 2747).
  const reference = join(DOCS, 'reference');
  for (const f of readdirSync(reference).filter(f => f.endsWith('.md'))) {
    problems.push(...oldNames(`reference/${f}`, readFileSync(join(reference, f), 'utf8')));
  }
  t.deepEqual(problems, [], 'no old name or old type is taught');
  t.end();
});

test('D47: the check finds an old name in each form it looks for', t => {
  const lines = [
    '{ "display": { "lineWidth": 2 } }',
    "display: { color: 'red' }".replace('color', "'color'"),
    'the property `display.fill` sets',
    'its `pointSize` grows',
    '"type": "heatmap"',
    "{ type: 'domain-coloring' }",
    '{ "view": { "xRange": [0, 1] } }',
    'the style key `grid.minor.visible`',
    'set `style.axisLabels` to',
    'its `textScale` grows',
    '{ "value": "y = x", "hidden": true }',
    "{ value: 'y = x', hidden: true }",
  ];
  t.deepEqual(
    lines.map(l => oldNames('x', l).length),
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    'each line is caught'
  );
  t.deepEqual(
    oldNames(
      'x',
      '`"line-width": 2`, `display.line-color`, `color(\'red\')`, "type": "line", `x-range`, `grid-minor-visible`, `text-scale`'
    ),
    [],
    'and the new names are not'
  );
  t.end();
});

// ---- D58: no removed name anywhere (ticket 2278) ----

const ROOT = join(DOCS, '../..');
const SELF = fileURLToPath(import.meta.url);
/** Directories never read: installed, built or written by a test. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'test-output', '.vite', 'thumbnails']);
/** The files read: text a person or the site reads. */
const TEXT = /\.(md|ts|js|mjs|json|html|css|txt|ya?ml)$/;

/** Every text file under `dir`, but `skip` (absolute paths) and the directories above. */
function textFiles(dir: string, skip: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (skip.includes(path)) continue;
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name) && !name.startsWith('.')) out.push(...textFiles(path, skip));
    } else if (TEXT.test(name)) out.push(path);
  }
  return out;
}

/** The files the check reads: the docs package, `docs/` but the ADRs, every README of a package. */
function d58Corpus(): string[] {
  const packages = join(ROOT, 'packages');
  const readmes = [
    join(ROOT, 'README.md'),
    ...readdirSync(packages)
      .map(p => join(packages, p, 'README.md'))
      .filter(f => existsSync(f)),
  ];
  return [
    // The cases of `removed-name`, which write a removed function to get its message.
    ...textFiles(DOCS, [join(DOCS, 'messages/names.json')]),
    // The ADRs, and their index, which repeats each one's title as written.
    // The public mirror has no docs/.
    ...(existsSync(join(ROOT, 'docs'))
      ? textFiles(join(ROOT, 'docs'), [
          join(ROOT, 'docs/decisions'),
          join(ROOT, 'docs/decisions.md'),
        ])
      : []),
    ...readmes,
  ].filter(f => f !== SELF);
}

const d58Names = Object.keys(D58_RENAMES)
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join('|');
const d58Types = Object.keys(D58_TYPE_REMOVALS).map(escape).join('|');
/** The map functions `colormap(t, name)` replaced (D64 M5): `interpolateViridis`. */
const removedMaps = REMOVED_MAP_FUNCTIONS.map(m => m.fn)
  .sort((a, b) => b.length - a.length)
  .join('|');
/** The forms a name D58 removed is written in: anywhere, as a whole name. */
const D58_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [new RegExp(`(?<![\\w-])(${d58Names})(?![\\w-])`), 'a name D58 removed'],
  [/(?<![\w.$])arrow\(/, 'arrow( (now segment with line-head)'],
  [new RegExp(`\\\\?["']type\\\\?["']\\s*:\\s*\\\\?["'](${d58Types})\\\\?["']`), 'a removed type'],
  [new RegExp(`\\btype:\\s*["'](${d58Types})["']`), 'a removed type'],
  [new RegExp(`(?<![\\w$])(${removedMaps})(?![\\w$])`), 'a map function colormap replaced'],
];

/** `file:line: what: text` for each line that writes a name D58 removed. */
function removedNames(label: string, text: string): string[] {
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (/from an earlier version/.test(line)) return;
    for (const [re, what] of D58_PATTERNS) {
      const m = re.exec(line);
      if (m) out.push(`${label}:${i + 1}: ${what}: ${m[0]}`);
    }
  });
  return out;
}

test('D58: no file of the docs, the docs package or a README writes a removed name (ticket 2278)', t => {
  const files = d58Corpus();
  t.ok(files.length > 300, `${files.length} files read`);
  t.ok(
    (!existsSync(join(ROOT, 'docs')) || files.some(f => f.endsWith('docs/compiler.md'))) &&
      files.some(f => f.endsWith('guide/display.md')) &&
      files.some(f => f.endsWith('src/pages/display.ts')) &&
      files.some(f => f.endsWith('test/images/cases.json')),
    'the docs, the guide, the reference pages and the image states among them'
  );
  t.notOk(
    files.some(f => f.includes('/docs/decisions/')),
    'the ADRs, which record the old names, are not'
  );
  const problems = files.flatMap(f => removedNames(relative(ROOT, f), readFileSync(f, 'utf8')));
  t.deepEqual(problems, [], 'no name D58 removed is written');
  t.end();
});

test('D58: the check finds a removed name in each form, and not the names that replaced them', t => {
  const lines = [
    '"scalar-field-levels": 10',
    'set `complex-field-grid-intensity` to',
    "{ 'circle-color': 'red' }",
    'the `arrow-head` of a segment',
    '{ "value": "arrow((0, 0), (1, 1))" }',
    '"type": "arrow"',
    '{ \\"type\\": \\"arrow\\" }',
    "{ type: 'arrow' }",
    "colormap's ancestor interpolateViridis(t)",
  ];
  t.deepEqual(
    lines.map(l => removedNames('x', l).length),
    lines.map(() => 1),
    'each line is caught'
  );
  t.deepEqual(
    removedNames(
      'x',
      '`scalar-field-contour-levels`, `complex-field-shading-strength`, `circle-line-color`, `line-head`, segment((0, 0), (1, 1)), drawArrow(p), "type": "line", colormap(t, "viridis"), interpolateOklab(a, b, t), `complex-field-mag-contour-opacity`, an arrow'
    ),
    [],
    'and the new names are not'
  );
  t.end();
});
