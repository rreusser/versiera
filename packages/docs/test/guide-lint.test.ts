/**
 * The guide's writing rules that a machine can check (D23 G8–G12,
 * ticket 2114). The rules themselves, and the ones only a reader can
 * check, are in `guide/README.md`, "Writing a page".
 *
 * For every guide page:
 *
 * - `citation`: prose names no ADR or ticket (`ADR D23`, `(D23)`,
 *   `D23 §2`, `D23 G8`, `ticket 0833`, `#0833`). Fenced blocks, code
 *   spans and HTML comments (`<!-- moves to values: ticket 2120 -->`,
 *   which the reader never sees) are exempt.
 * - `adjacent-figures`: no figure follows another with only blank lines
 *   between them.
 * - `title`: a how-to's title is an imperative (its first word is not
 *   "How" and does not end in "ing"; it does not start with "A " or
 *   "The "); a tutorial's starts with "Your first".
 * - `empty-section`: in a how-to or a tutorial, every `##` section has a
 *   figure or a code block.
 * - `words` and `figures`: the length budget per kind (`BUDGET`).
 * - `icon`: a paragraph that names one of the editor's buttons or its style
 *   panel shows its icon (`:icon-style:`), and every icon written exists.
 * - `link`: every internal link (`/guide/<slug>`, `/language`,
 *   `/examples/<slug>`, …) opens a page, and a section link
 *   (`?s=<id>`) names a section of it.
 *
 * Each problem reads `guide/<file>:<line>: <rule>: <detail>`. A page
 * that breaks a rule today is in `ALLOWED`, with the content ticket that
 * removes it; an entry that is no longer needed fails, so the ticket
 * that fixes the page also deletes its entry.
 *
 * The citation rule also runs over the prose of the reference pages'
 * sources (`REFERENCE_SOURCES`), keyed by section id, with today's
 * offenders in `ALLOWED_REFERENCE`.
 */
import test from 'tape';
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGuidePage, type GuideKind } from '../src/examples/guide.js';
import { splitLines } from '../src/examples/load.js';
import { movedGuideSections, movedHref, parseRoute } from '../src/pages/routes.js';
import { headingId as shellHeadingId } from '../src/pages/shell.js';
import { LANGUAGE_SECTIONS } from './reference-files.js';
import { keyId } from '../src/pages/definition.js';
import { DEFINITION_SECTIONS } from './reference-files.js';
import {
  COMPLEX_GRID_ID,
  DISPLAY_RULES,
  DISPLAY_SECTIONS,
  DISPLAY_TYPES_ID,
  NAMING_ID,
  RULES_ID,
  SCALAR_GRID_ID,
  THEMES_ID,
  partSections,
} from '../src/pages/display.js';
import { API_ENTRIES, API_GROUPS } from './reference-files.js';
import { CATALOG_PLACES } from '@versiera/core';
import { DOC_ICONS } from '@versiera/editor';
import { CORPUS_HOMES, corpusFiles } from './corpus-files.js';
import { PROPERTY_SPEC } from '@versiera/plot/properties';

const DOCS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

export type Rule =
  | 'citation'
  | 'adjacent-figures'
  | 'title'
  | 'empty-section'
  | 'words'
  | 'figures'
  | 'link'
  | 'icon';

/** The length budget of a page, by kind (the epic's rule 10). A reference page has none. */
export const BUDGET: Readonly<Record<GuideKind, { words: number; figures: number } | null>> = {
  tutorial: { words: 1200, figures: 8 },
  'how-to': { words: 1200, figures: 8 },
  explanation: { words: 1500, figures: 6 },
  reference: null,
};

/**
 * Pages that break a rule today, by page and rule, each with the
 * content ticket of epic 2108 that removes it. A page is matched by a
 * pattern on its slug, so an entry survives a rename the ticket already
 * expects.
 */
const ALLOWED: ReadonlyArray<{ page: RegExp; rules: Partial<Record<Rule, string>> }> = [];

/**
 * Reference sections whose prose cites an ADR or a ticket today, as a
 * pattern on `<page>:<section id>` (or the function the string is in),
 * each with the ticket that empties it.
 */
const ALLOWED_REFERENCE: ReadonlyArray<{ key: RegExp; ticket: string }> = [];

// --- prose ---------------------------------------------------------------

const CITATIONS: ReadonlyArray<RegExp> = [
  /\bADRs?\s+D\d+/,
  /\(D\d+\b/,
  /\bD\d+\s*(?:§|G\d|C\d|A\d)/,
  // A bare ADR number in prose: "(ℝ and ℂ only, D21)", "from before D47".
  /\bD\d{2}\b/,
  /\btickets?\s+#?\d+/i,
  /(?<![\w&/])#\d{3,4}(?!\w)/,
];

/** Code spans out: `D23` in backticks is code. */
function stripCodeSpans(line: string): string {
  return line.replace(/(`+)[^`]*?\1/g, ' ');
}

/** The first citation in a line of prose, or null. A one-line HTML comment is not shown, so it is out. */
export function citation(prose: string): string | null {
  const text = stripCodeSpans(prose).replace(/<!--.*?-->/g, ' ');
  for (const re of CITATIONS) {
    const m = re.exec(text);
    if (m) return m[0];
  }
  return null;
}

/** The editor's controls as prose names them, each with the icons that show it. */
const CONTROLS: ReadonlyArray<{ name: RegExp; icons: readonly (keyof typeof DOC_ICONS)[] }> = [
  { name: /\bstyle (?:button|icon|panel)\b/i, icons: ['style'] },
  { name: /\bslider (?:button|icon)\b/i, icons: ['slider'] },
  { name: /\bcheckbox (?:button|icon)\b/i, icons: ['checkbox'] },
  { name: /\bfolder (?:button|icon)\b/i, icons: ['add-folder', 'folder'] },
  { name: /\*\*Plot settings\*\*/, icons: ['plot-settings'] },
];

/** What is wrong with the editor icons of one paragraph: a control named without its icon, an icon that does not exist. */
export function iconProblems(paragraph: string): string[] {
  const text = stripCodeSpans(paragraph);
  const shown = [...text.matchAll(/:icon-([\w-]*):?/g)];
  const out = shown.filter(m => !(m[1] in DOC_ICONS)).map(m => `no icon is named "${m[0]}"`);
  // A control's name may be cut by the line's end.
  const flat = text.replace(/\s+/g, ' ');
  for (const { name, icons } of CONTROLS) {
    const said = name.exec(flat);
    if (said && !shown.some(m => (icons as readonly string[]).includes(m[1])))
      out.push(`"${said[0]}" without its icon: write \`:icon-${icons[0]}:\` beside it`);
  }
  return out;
}

/** Words of a line of prose: link targets, markup and icons out, code spans in. */
function words(line: string): number {
  const text = line.replace(/\]\([^)]*\)/g, ']').replace(/<[^>]+>|:icon-[\w-]+:/g, ' ');
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) ?? []).length;
}

// --- one page ------------------------------------------------------------

interface Line {
  /** 1-based. */
  n: number;
  text: string;
}

type Piece =
  | { kind: 'prose'; line: Line }
  | { kind: 'block'; figure: boolean; open: number; close: number };

/** The body after the frontmatter, as prose lines and fenced blocks (figures are top-level `json` fences). */
function pieces(lines: string[]): Piece[] {
  let i = 0;
  if (lines[0]?.trim() === '---') {
    i = 1;
    while (i < lines.length && lines[i].trim() !== '---') i++;
    i++;
  }
  const out: Piece[] = [];
  while (i < lines.length) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]);
    if (!open) {
      out.push({ kind: 'prose', line: { n: i + 1, text: lines[i] } });
      i++;
      continue;
    }
    const fence = open[1];
    const closeRe = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !closeRe.test(lines[j])) j++;
    out.push({
      kind: 'block',
      figure: open[2].toLowerCase() === 'json',
      open: i + 1,
      close: j + 1,
    });
    i = j + 1;
  }
  return out;
}

/**
 * The ids the site's shell gives a page's headings, in page order, as
 * `shell.ts`' `headingId` does: the heading's text as the reader sees it
 * (a link's text, no markdown), each unique on the page.
 */
export function headingIds(headings: readonly string[]): Set<string> {
  const taken = new Set<string>();
  for (const heading of headings) {
    shellHeadingId(heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, ''), taken);
  }
  return taken;
}

/** What the link checker knows of the site. */
export interface Site {
  /** Guide slug → the ids of its `##` and `###` headings. */
  guide: ReadonlyMap<string, ReadonlySet<string>>;
  /** Every slug `/examples/<slug>` opens. */
  examples: ReadonlySet<string>;
  /** Reference page (a route's `page`) → its section ids. */
  sections: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Why an internal link does not resolve, or null when it does. */
export function brokenLink(href: string, site: Site): string | null {
  const [path, query = ''] = href.replace(/^#/, '').split('?', 2);
  const section = new URLSearchParams(query).get('s');
  const route = parseRoute(href);
  const hasSection = (ids: ReadonlySet<string> | undefined, what: string): string | null =>
    section === null || ids?.has(section) ? null : `${what} has no section \`${section}\``;
  switch (route.page) {
    case 'gallery':
      return /^\/?(examples\/?)?$/.test(path) ? null : 'no page has this address';
    case 'example':
      return site.examples.has(route.slug) ? null : `no example or figure \`${route.slug}\``;
    case 'guide': {
      if (route.slug === null) return null;
      const ids = site.guide.get(route.slug);
      if (!ids) return `no guide page \`${route.slug}\``;
      return hasSection(ids, `guide page \`${route.slug}\``);
    }
    case 'language': {
      if (route.section === undefined)
        return hasSection(site.sections.get('language'), '`/language`');
      const page = `language/${route.section}`;
      const ids = site.sections.get(page);
      if (!ids) return `no section page \`/${page}\``;
      return hasSection(ids, `\`/${page}\``);
    }
    default:
      return hasSection(site.sections.get(route.page), `\`/${route.page}\``);
  }
}

export interface Problem {
  line: number;
  rule: Rule;
  detail: string;
}

/** Every rule a guide page breaks, in line order within each rule. */
export function pageProblems(file: string, text: string, site: Site): Problem[] {
  const page = loadGuidePage(file, text);
  const { kind, title } = page.meta;
  const lines = splitLines(text);
  const body = pieces(lines);
  const out: Problem[] = [];
  const titleLine = lines.findIndex(l => /^title:/.test(l)) + 1;

  // Prose: citations, links, words.
  let wordCount = 0;
  const paragraph: Line[] = [];
  const endParagraph = () => {
    const [first] = paragraph;
    if (first && !first.text.startsWith('|'))
      for (const detail of iconProblems(paragraph.map(l => l.text).join('\n')))
        out.push({ line: first.n, rule: 'icon', detail });
    paragraph.length = 0;
  };
  for (const p of body) {
    if (p.kind !== 'prose') {
      endParagraph();
      continue;
    }
    const { n, text: line } = p.line;
    if (line.trim() === '') endParagraph();
    else paragraph.push(p.line);
    const cited = citation(line);
    if (cited) out.push({ line: n, rule: 'citation', detail: `"${cited}"` });
    for (const m of stripCodeSpans(line).matchAll(/\]\((#?\/(?!\/)[^)\s]*)\)/g)) {
      // The site's addresses are paths (ticket 2513).
      const why = m[1].startsWith('#')
        ? 'write the address as a path, without `#`'
        : brokenLink(m[1], site);
      if (why) out.push({ line: n, rule: 'link', detail: `${m[1]}: ${why}` });
    }
    wordCount += words(line);
  }
  endParagraph();

  // Figures with nothing between them.
  let last: Piece | null = null;
  for (const p of body) {
    if (p.kind === 'prose' && p.line.text.trim() === '') continue;
    if (last?.kind === 'block' && last.figure && p.kind === 'block' && p.figure) {
      out.push({
        line: p.open,
        rule: 'adjacent-figures',
        detail: `this figure follows the one at line ${last.open} with no text between`,
      });
    }
    last = p;
  }

  // Titles by kind.
  if (kind === 'how-to') {
    const first = title.split(/\s+/)[0] ?? '';
    if (/^how$/i.test(first) || /^(a|the)$/i.test(first) || /ing$/i.test(first)) {
      out.push({
        line: titleLine,
        rule: 'title',
        detail: `a how-to's title names the goal as an imperative ("Leave part of a drawing out"), not "${title}"`,
      });
    }
  } else if (kind === 'tutorial' && !/^Your first\b/.test(title)) {
    out.push({
      line: titleLine,
      rule: 'title',
      detail: `a tutorial's title starts "Your first", not "${title}"`,
    });
  }

  // How-to and tutorial sections show something.
  if (kind === 'how-to' || kind === 'tutorial') {
    let heading: Line | null = null;
    let shown = false;
    const close = () => {
      if (heading && !shown) {
        out.push({
          line: heading.n,
          rule: 'empty-section',
          detail: `section "${heading.text.replace(/^##\s+/, '')}" has no figure and no code block`,
        });
      }
    };
    for (const p of body) {
      if (p.kind === 'block') shown = true;
      else if (/^##\s/.test(p.line.text)) {
        close();
        heading = p.line;
        shown = false;
      }
    }
    close();
  }

  // Length budget.
  const budget = BUDGET[kind];
  if (budget) {
    if (wordCount > budget.words) {
      out.push({
        line: 1,
        rule: 'words',
        detail: `${wordCount} words of prose; a ${kind} page has at most ${budget.words}`,
      });
    }
    if (page.figures.length > budget.figures) {
      out.push({
        line: 1,
        rule: 'figures',
        detail: `${page.figures.length} figures; a ${kind} page has at most ${budget.figures}`,
      });
    }
  }
  return out;
}

/** `guide/<file>:<line>: <rule>: <detail>`. */
export function format(file: string, p: Problem): string {
  return `guide/${file}:${p.line}: ${p.rule}: ${p.detail}`;
}

// --- the site ------------------------------------------------------------

function guideFiles(): string[] {
  return readdirSync(CORPUS_HOMES.guide)
    .filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .sort();
}

function buildSite(): Site {
  const guide = new Map<string, Set<string>>();
  for (const file of guideFiles()) {
    const headings: string[] = [];
    for (const p of pieces(splitLines(readFileSync(join(CORPUS_HOMES.guide, file), 'utf8')))) {
      const h = p.kind === 'prose' ? /^#{2,3}\s+(.*)$/.exec(p.line.text) : null;
      if (h) headings.push(h[1]);
    }
    guide.set(file.replace(/\.md$/, ''), headingIds(headings));
  }
  return {
    guide,
    examples: new Set(corpusFiles().map(f => f.slug)),
    sections: new Map([
      // The language page's headings carry `lang-<id>`; the definition
      // and API pages' entries carry their own. `/language?s=lang-<id>`
      // redirects to the section's page (ticket 2122); a section page's
      // sections are its entries.
      ['language', new Set(LANGUAGE_SECTIONS.map(s => `lang-${s.id}`))],
      ...LANGUAGE_SECTIONS.map(
        s =>
          [`language/${s.id}`, new Set((s.entries ?? []).map(e => e.id))] as [string, Set<string>]
      ),
      [
        'definition',
        new Set(['keys', ...DEFINITION_SECTIONS.flatMap(s => s.fields.map(f => keyId(f.path)))]),
      ],
      [
        'display',
        new Set([
          DISPLAY_TYPES_ID,
          NAMING_ID,
          COMPLEX_GRID_ID,
          SCALAR_GRID_ID,
          RULES_ID,
          THEMES_ID,
          ...DISPLAY_SECTIONS.flatMap(s => [s.id, ...s.properties.map(p => p.name)]),
          ...DISPLAY_SECTIONS.flatMap(s => partSections(s).map(p => p.id)),
          ...DISPLAY_RULES.map(r => r.id),
        ]),
      ],
      ['api', new Set(['overview', ...API_GROUPS.map(g => g.id), ...API_ENTRIES.map(e => e.id)])],
      // A function's entry is `fn-<name>`.
      ['functions', new Set(Object.keys(CATALOG_PLACES).map(n => `fn-${n}`))],
    ]),
  };
}

// --- reference sources ---------------------------------------------------

/** The sources of the reference pages, whose strings are reader copy. */
export const REFERENCE_SOURCES = ['language', 'definition', 'display', 'api', 'functions'] as const;

/**
 * Every string and template literal of a source file (comments are not
 * literals, so they are out), keyed by the section it belongs to: the
 * `id` or `name` of the nearest object literal that has one, else the
 * top-level declaration it is in. A template's `${…}` reads as `0000`,
 * so "ticket ${n}" is a citation.
 */
export function sourceStrings(
  page: string,
  source: string
): Array<{ key: string; line: number; text: string }> {
  const file = ts.createSourceFile(`${page}.ts`, source, ts.ScriptTarget.Latest, true);
  const out: Array<{ key: string; line: number; text: string }> = [];
  const keyOf = (node: ts.Node): string => {
    for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
      if (ts.isObjectLiteralExpression(n)) {
        for (const prop of n.properties) {
          if (
            ts.isPropertyAssignment(prop) &&
            ts.isIdentifier(prop.name) &&
            (prop.name.text === 'id' || prop.name.text === 'name') &&
            ts.isStringLiteralLike(prop.initializer)
          ) {
            return `${page}:${prop.initializer.text}`;
          }
        }
      }
      if (n.parent === file) {
        if (ts.isFunctionDeclaration(n) && n.name) return `${page}:${n.name.text}`;
        if (ts.isVariableStatement(n)) {
          const d = n.declarationList.declarations[0];
          if (d && ts.isIdentifier(d.name)) return `${page}:${d.name.text}`;
        }
        return `${page}:line-${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      }
    }
    return page;
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    let text: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) {
      // `#${id}` is an anchor, not a ticket number.
      let joined = node.head.text;
      for (const span of node.templateSpans) {
        joined += (joined.endsWith('#') ? 'id' : '0000') + span.literal.text;
      }
      text = joined;
    }
    if (text !== null) {
      const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      out.push({ key: keyOf(node), line, text });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** The citations in a source's prose, as `{ key, line, cited }`, fenced code out. */
export function sourceCitations(
  page: string,
  source: string
): Array<{ key: string; line: number; cited: string }> {
  const out: Array<{ key: string; line: number; cited: string }> = [];
  for (const s of sourceStrings(page, source)) {
    let fence: string | null = null;
    splitLines(s.text).forEach((l, i) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(l);
      if (f) {
        if (fence === null) fence = f[1];
        else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        return;
      }
      if (fence !== null) return;
      const cited = citation(l);
      if (cited) out.push({ key: s.key, line: s.line + i, cited });
    });
  }
  return out;
}

// --- tests ---------------------------------------------------------------

const SITE: Site = {
  guide: new Map([
    ['view', new Set(['dragging-a-point'])],
    ['scratch', new Set<string>()],
  ]),
  examples: new Set(['sine-wave']),
  sections: new Map([['language', new Set(['lang-tuples'])]]),
};

/** A scratch page of `kind` titled `title` with `body`. */
const scratch = (kind: string, title: string, body: string): string =>
  [
    '---',
    `title: ${title}`,
    `kind: ${kind}`,
    'topic: drawing',
    'label: Scratch',
    'summary: A scratch page',
    '---',
    '',
    body,
    '',
  ].join('\n');

const fig = (id: string): string =>
  ['```json id=' + id, '{ "cells": [{ "value": "y = x" }] }', '```'].join('\n');

const rules = (text: string): string[] =>
  pageProblems('scratch.md', text, SITE).map(p => format('scratch.md', p));

test('guide lint: each rule names the file, the line and the rule', t => {
  t.deepEqual(
    rules(
      scratch(
        'explanation',
        'Ideas',
        'As ADR D23 says.\n\nCode `D23 §1` is fine.\n\nSee (D54) and ticket 0833, #0833.'
      )
    ),
    ['guide/scratch.md:9: citation: "ADR D23"', 'guide/scratch.md:13: citation: "(D54"'],
    'citation: one per line, code spans exempt'
  );
  t.deepEqual(rules(scratch('explanation', 'Ideas', 'Since ticket 0833.')), [
    'guide/scratch.md:9: citation: "ticket 0833"',
  ]);
  t.deepEqual(rules(scratch('explanation', 'Ideas', 'Pinned by #0833; D23 G8 says so.')), [
    'guide/scratch.md:9: citation: "D23 G8"',
  ]);
  t.deepEqual(
    rules(scratch('explanation', 'Ideas', 'Numbers are real or complex only, D21.')),
    ['guide/scratch.md:9: citation: "D21"'],
    'citation: a bare ADR number'
  );
  t.deepEqual(
    rules(scratch('explanation', 'Ideas', '<!-- moves to values: ticket 2120 -->')),
    [],
    'an HTML comment is exempt'
  );
  t.deepEqual(rules(scratch('explanation', 'Ideas', 'The color #0833 is gray.')), [
    'guide/scratch.md:9: citation: "#0833"',
  ]);
  t.deepEqual(
    rules(scratch('explanation', 'Ideas', '```json id=a\n{}\n```\n\n```text\nADR D23\n```')),
    [],
    'fenced blocks are exempt'
  );
  t.deepEqual(
    rules(scratch('explanation', 'Ideas', `Look.\n\n${fig('a')}\n\n${fig('b')}\n\nSo.`)),
    [
      'guide/scratch.md:15: adjacent-figures: this figure follows the one at line 11 with no text between',
    ]
  );
  for (const bad of ['How to drag a point', 'The view', 'A point', 'Styling a drawing']) {
    t.deepEqual(
      rules(scratch('how-to', bad, `Do it.\n\n${fig('a')}`)),
      [
        `guide/scratch.md:2: title: a how-to's title names the goal as an imperative ("Leave part of a drawing out"), not "${bad}"`,
      ],
      `how-to title "${bad}"`
    );
  }
  t.deepEqual(rules(scratch('how-to', 'Leave part of a drawing out', `Do it.\n\n${fig('a')}`)), []);
  t.deepEqual(rules(scratch('tutorial', 'Getting started', `Do it.\n\n${fig('a')}`)), [
    `guide/scratch.md:2: title: a tutorial's title starts "Your first", not "Getting started"`,
  ]);
  t.deepEqual(rules(scratch('tutorial', 'Your first plot', `Do it.\n\n${fig('a')}`)), []);
  t.deepEqual(
    rules(
      scratch(
        'how-to',
        'Drag a point',
        `## Shown\n\n${fig('a')}\n\n## Talk\n\nOnly words.\n\n## Code\n\n\`\`\`ts\nx\n\`\`\``
      )
    ),
    ['guide/scratch.md:15: empty-section: section "Talk" has no figure and no code block'],
    'empty-section'
  );
  t.deepEqual(
    rules(
      scratch(
        'explanation',
        'Ideas',
        'Click its style\nbutton.\n\nClick its style button :icon-style:.\n\nSee :icon-nope: and `:icon-x:`.'
      )
    ),
    [
      'guide/scratch.md:9: icon: "style button" without its icon: write `:icon-style:` beside it',
      'guide/scratch.md:14: icon: no icon is named ":icon-nope:"',
    ],
    'icon'
  );
  t.deepEqual(
    rules(scratch('explanation', 'Ideas', '## Talk\n\nOnly words.')),
    [],
    'an explanation may have a section of words'
  );
  t.deepEqual(rules(scratch('how-to', 'Drag a point', `${'word '.repeat(1201)}\n\n${fig('a')}`)), [
    'guide/scratch.md:1: words: 1201 words of prose; a how-to page has at most 1200',
  ]);
  const seven = Array.from({ length: 7 }, (_, i) => `Look.\n\n${fig(`f${i}`)}`).join('\n\n');
  t.deepEqual(rules(scratch('explanation', 'Ideas', seven)), [
    'guide/scratch.md:1: figures: 7 figures; a explanation page has at most 6',
  ]);
  t.deepEqual(
    rules(
      scratch(
        'explanation',
        'Ideas',
        [
          'Fine: [a](/guide/view), [b](/guide/view?s=dragging-a-point), [c](/language?s=lang-tuples),',
          '[d](/examples/sine-wave), [e](/functions), [f](/), [g](/guide).',
          'Broken: [h](/guide/nope), [i](/guide/view?s=nope), [j](/examples/nope),',
          '[k](/language?s=nope), [l](/nowhere), [m](#/guide/view).',
        ].join('\n')
      )
    ),
    [
      'guide/scratch.md:11: link: /guide/nope: no guide page `nope`',
      'guide/scratch.md:11: link: /guide/view?s=nope: guide page `view` has no section `nope`',
      'guide/scratch.md:11: link: /examples/nope: no example or figure `nope`',
      'guide/scratch.md:12: link: /language?s=nope: `/language` has no section `nope`',
      'guide/scratch.md:12: link: /nowhere: no page has this address',
      'guide/scratch.md:12: link: #/guide/view: write the address as a path, without `#`',
    ],
    'links'
  );
  t.end();
});

test('guide lint: a reference source cites nothing in its strings, code and comments exempt', t => {
  const source = [
    '/** ADR D23: a comment is for contributors. */',
    "export const S = [{ id: 'one', prose: `",
    'Fine.',
    '\\`\\`\\`ts',
    '// ticket 0833',
    '\\`\\`\\`',
    'See (D18).` }];',
    'export function render(n: number) { return `Ticket ${n}.`; }',
    'export function anchor(id: string) { return `#${id}`; }',
  ].join('\n');
  t.deepEqual(sourceCitations('language', source), [
    { key: 'language:one', line: 7, cited: '(D18' },
    { key: 'language:render', line: 8, cited: 'Ticket 0000' },
  ]);
  t.end();
});

test('guide lint: every guide page keeps the writing rules', t => {
  const site = buildSite();
  const files = guideFiles();
  t.ok(files.length > 0, 'the guide has pages');
  const used = new Set<string>();
  for (const file of files) {
    const slug = file.replace(/\.md$/, '');
    const allowed: Partial<Record<Rule, string>> = {};
    ALLOWED.forEach((entry, i) => {
      if (!entry.page.test(slug)) return;
      for (const [rule, ticket] of Object.entries(entry.rules)) {
        allowed[rule as Rule] = ticket;
        used.add(`${i}:${rule}`);
      }
    });
    const problems = pageProblems(file, readFileSync(join(CORPUS_HOMES.guide, file), 'utf8'), site);
    const broken = new Set(problems.map(p => p.rule));
    t.deepEqual(
      problems.filter(p => !(p.rule in allowed)).map(p => format(file, p)),
      [],
      `guide/${file}`
    );
    for (const rule of Object.keys(allowed) as Rule[]) {
      t.ok(
        broken.has(rule),
        `guide/${file}: allowed to break \`${rule}\` until ticket ${allowed[rule]}; it no longer does, so delete the entry`
      );
    }
  }
  ALLOWED.forEach((entry, i) => {
    for (const rule of Object.keys(entry.rules)) {
      t.ok(used.has(`${i}:${rule}`), `ALLOWED entry ${entry.page} matches a page`);
    }
  });
  t.end();
});

test('guide lint: the display properties cite no ADR and no ticket', t => {
  // Their text is the plugin's specification, shown whole on `/display`.
  const cites = PROPERTY_SPEC.properties.flatMap(p =>
    [p.summary, p.description, ...Object.values(p.kinds ?? {}).map(k => k.description)]
      .filter((text): text is string => typeof text === 'string')
      .map(text => citation(text))
      .filter((c): c is string => c !== null)
      .map(c => `${p.name}: "${c}"`)
  );
  t.deepEqual(cites, [], 'every property summary and description');
  t.end();
});

test('guide lint: the reference pages cite no ADR and no ticket', t => {
  const found = new Map<string, string[]>();
  for (const page of REFERENCE_SOURCES) {
    const source = readFileSync(join(DOCS_DIR, 'src', 'pages', `${page}.ts`), 'utf8');
    for (const c of sourceCitations(page, source)) {
      const list = found.get(c.key) ?? [];
      list.push(`src/pages/${page}.ts:${c.line}: citation: "${c.cited}"`);
      found.set(c.key, list);
    }
  }
  const used = new Set<number>();
  for (const [key, list] of [...found].sort()) {
    const i = ALLOWED_REFERENCE.findIndex(a => a.key.test(key));
    if (i < 0) t.deepEqual(list, [], `${key} cites nothing`);
    else used.add(i);
  }
  ALLOWED_REFERENCE.forEach(({ key, ticket }, i) => {
    t.ok(
      used.has(i),
      `${key}: allowed to cite until ticket ${ticket}; nothing matches it, so delete the entry`
    );
  });
  const sections = [...found.keys()].filter(k => ALLOWED_REFERENCE.some(a => a.key.test(k)));
  for (const { key, ticket } of ALLOWED_REFERENCE) {
    const left = sections.filter(k => key.test(k));
    t.comment(`ticket ${ticket} still has ${left.length} sections that cite: ${left.join(', ')}`);
  }
  t.end();
});

test('guide lint: the reference markdown cites no ADR and no ticket (ticket 2789)', t => {
  // The words of `/definition`, `/api` and `/language` (tickets 2747, 2789).
  const dir = join(DOCS_DIR, 'reference');
  const files = [
    ...readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'README.md'),
    ...readdirSync(join(dir, 'language')).map(f => `language/${f}`),
  ];
  t.ok(files.includes('language/statements.md'), 'the section files are read');
  const found: string[] = [];
  for (const file of files) {
    let fence: string | null = null;
    splitLines(readFileSync(join(dir, file), 'utf8')).forEach((l, i) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(l);
      if (f) {
        if (fence === null) fence = f[1]!;
        else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
        return;
      }
      if (fence !== null) return;
      const cited = citation(l);
      if (cited) found.push(`reference/${file}:${i + 1}: citation: "${cited}"`);
    });
  }
  t.deepEqual(found, [], 'every reference file');
  t.end();
});

test('guide lint: section ids are the ones the shell gives the headings', t => {
  t.deepEqual(
    [...headingIds(['Equal scales', 'Equal scales', 'The `view`', '[A link](/x) here', 'Café'])],
    ['equal-scales', 'equal-scales-2', 'the-view', 'a-link-here', 'cafe']
  );
  t.end();
});

test('guide lint: a link to a section page of the language reference (ticket 2122)', t => {
  const site: Site = {
    ...SITE,
    sections: new Map([
      ['language', new Set(['lang-tuples'])],
      ['language/tuples', new Set(['component'])],
    ]),
  };
  t.equal(brokenLink('#/language/tuples', site), null);
  t.equal(brokenLink('#/language/tuples?s=component', site), null);
  t.equal(brokenLink('#/language?s=lang-tuples', site), null, 'an old address redirects');
  t.equal(brokenLink('#/language/nope', site), 'no section page `/language/nope`');
  t.equal(brokenLink('#/language/tuples?s=nope', site), '`/language/tuples` has no section `nope`');
  t.end();
});

test('guide lint: an old guide address lands where its matter went (tickets 2118, 2740)', t => {
  const site = buildSite();
  const moved = Object.keys(movedGuideSections());
  t.ok(moved.length > 0, 'some guide sections moved');
  for (const old of moved) {
    const to = movedHref(`#${old}`);
    t.ok(to !== null, `${old} redirects`);
    t.equal(brokenLink(to ?? '', site), null, `${old} → ${to} resolves`);
    t.ok(
      brokenLink(`#${old}`, site) !== null,
      `${old} is no longer a section, so the redirect is needed`
    );
  }
  t.equal(
    movedHref('#/guide/view?s=dragging-a-point'),
    '/guide/points?s=make-a-point-draggable-or-keep-it-fixed',
    'dragging a point is on the points page'
  );
  t.equal(movedHref('#/guide/view'), null, 'the page itself did not move');
  t.equal(movedHref('#/guide/points?s=plot-a-point'), null, 'a section that stayed does not move');
  t.end();
});
