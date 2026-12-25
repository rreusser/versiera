/**
 * The expression language reference: `/language`, an overview with a
 * quick reference, and `/language/<section>`, a page per section of
 * the grammar.
 *
 * The words are markdown, `reference/language.md` and a file per
 * section in `reference/language/`, read by `loadLanguageReference`
 * (`language-markdown.ts`; ticket 2789); the site reads them through
 * `reference-pages.ts`. A section holds entries; an entry is one form of
 * the language: the form, one sentence that states its rule, two or
 * three samples that show it, its limits and where to read more. Every
 * sample carries what it reads as (the parser's normalized form, via
 * `serialize`) and what happens to it in a plot (`draws`, `defines`,
 * `not-drawn`, `error`). The docs test parses and plans every sample,
 * shown or `hidden`, and checks both, so the page cannot drift from the
 * parser. A hidden sample is a test: it pins a combination the rule
 * already implies. An error sample shows the message the pipeline gives
 * today (`planSample`), never a copy of it.
 */
import { DEFAULT_STYLE, programTheme } from '@versiera/plot/internals';
import { renderMarkdown, typeset } from '../markdown.js';
import { highlightExpression } from '../highlight.js';
import { formatReference } from './reference-format.js';
import type { LanguageReference } from './language-markdown.js';
import { sampleList } from './sample-list.js';
import { compileProgram, composeRegistry } from '@versiera/core';
import {
  HOST_NAMES,
  LIMITS,
  SYSTEM_NAMES,
  SYSTEM_NAME_GROUPS,
  SYSTEM_NAME_SCOPES,
  type Limit,
} from '@versiera/core/analysis';
import { docsLibraries } from '../libraries.js';
import { mountViewer, type Viewer } from '../viewer.js';
import {
  languageHref,
  languageSectionHref,
  parseRoute,
  parseSection,
  sectionHref,
} from './routes.js';

/** What a sample does when it is a cell in a plot with the default view. */
export type SampleStatus =
  /** Draws something today. */
  | 'draws'
  /** A definition other cells use; it draws nothing by design. */
  | 'defines'
  /** Accepted by the parser and the pipeline, but nothing draws it yet. */
  | 'not-drawn'
  /** Rejected, by the parser or by the pipeline. */
  | 'error';

export interface LanguageSample {
  /** The cell value, exactly as typed. */
  source: string;
  /** Other cells in the same plot, when the sample needs them. */
  with?: string[];
  /** The parser's normalized form (`serialize(parse(source))`). Omitted when parsing fails. */
  readsAs?: string;
  status: SampleStatus;
  /**
   * For `error`: a substring of the error message, which the docs test
   * checks. The page shows the pipeline's own message (`planSample`).
   */
  error?: string;
  /** One line on what to notice. */
  note?: string;
}

export interface LiveExample {
  title: string;
  /** A complete plot definition, planned by the docs test. */
  definition: {
    view?: Record<string, unknown>;
    cells: { id: string; value: string; type?: unknown }[];
  };
}

/** The id of a row of "Limits today" (the engine's `LIMITS`). */
export type LimitId = keyof typeof LIMITS;

/** A limit of an entry: one line, and the row of "Limits today" it is. */
export interface EntryLimit {
  /** What does not work yet, and what to write instead. Inline markdown. */
  text: string;
  /** Its row of "Limits today", when it has one. */
  limit?: LimitId;
}

/** One form of the language, as a section page shows it. */
export interface LanguageEntry {
  /** The heading's element id on the section page. */
  id: string;
  /** The name of the form. */
  title: string;
  /** The form as written, as the quick reference shows it. */
  form: string;
  /** What it is, in about six words (the quick reference). */
  short: string;
  /** One sentence: the rule. Inline markdown. */
  rule: string;
  /** What the rule needs besides: a short paragraph, a table or a grammar. Markdown. */
  detail?: string;
  /** The samples shown: the plainest use, the contrast, the mistake, a limit. At most five. */
  samples?: LanguageSample[];
  /** Further samples the docs test checks and the page does not show. */
  hidden?: LanguageSample[];
  limits?: EntryLimit[];
  /** The pages that explain the form or use it. */
  seeAlso?: { href: string; title: string }[];
}

export interface LanguageSection {
  id: string;
  title: string;
  /** What the section holds, in one line (the overview). */
  summary: string;
  /** The section's forms, in the order the grammar builds them. */
  entries?: LanguageEntry[];
  /**
   * Markdown: a section written as prose, shown as it is (Display
   * properties, a line that links `/display`).
   */
  prose?: string;
  /** Samples of a prose section. */
  samples?: LanguageSample[];
  live?: LiveExample;
}

/**
 * Binary operators, loosest-binding first, as `getOperatorPrecedence`
 * ranks them. The test checks the ranks against the parser.
 */
export const OPERATOR_TABLE: readonly {
  operators: string[];
  meaning: string;
  associativity: string;
}[] = [
  { operators: ['||'], meaning: 'logical or', associativity: 'left' },
  { operators: ['&&'], meaning: 'logical and', associativity: 'left' },
  { operators: ['=', '==', '!='], meaning: 'equation; equal; not equal', associativity: 'left' },
  { operators: ['<', '<=', '>', '>='], meaning: 'comparison', associativity: 'left' },
  { operators: ['..'], meaning: 'range (`a..b`, `a..b..step`)', associativity: '—' },
  { operators: ['+', '-'], meaning: 'add, subtract', associativity: 'left' },
  { operators: ['*', '/', '%'], meaning: 'multiply, divide, remainder', associativity: 'left' },
  { operators: ['**', '^'], meaning: 'power (`^` is the same operator)', associativity: 'right' },
];

/**
 * The `@` names, by group, each with where it is in scope: printed from
 * math's one list, so the page cannot fall behind it.
 */
export function systemNamesTable(): string {
  const rows = SYSTEM_NAMES.map(
    n =>
      `| ${SYSTEM_NAME_GROUPS[n.group]} | \`${n.name}${n.call ? '(v)' : ''}\` | ${n.description} | ${SYSTEM_NAME_SCOPES[n.scope]} |`
  );
  return ['| | Name | Value | In scope |', '|---|---|---|---|', ...rows].join('\n');
}

/** The section a page shows, by id. */
export function languageSection(
  reference: LanguageReference,
  id: string
): LanguageSection | undefined {
  return reference.sections.find(s => s.id === id);
}

/** Every sample of a section, shown and hidden: what the docs test checks. */
export function sectionSamples(section: LanguageSection): LanguageSample[] {
  return [
    ...(section.samples ?? []),
    ...(section.entries ?? []).flatMap(e => [...(e.samples ?? []), ...(e.hidden ?? [])]),
  ];
}

/** The link to an entry: its section's page, at its heading. */
export function entryHref(section: LanguageSection, entry: LanguageEntry): string {
  return sectionHref(languageSectionHref(section.id), entry.id);
}

/** The element id of a limit's row on "Limits today". */
export function limitRowId(id: string): string {
  return `limit-${id}`;
}

/**
 * Where an old address of the one-page reference goes: `/language?s=lang-<id>`
 * opens the section's page. `null` when `hash` is not such an address.
 */
export function languageRedirect(reference: LanguageReference, hash: string): string | null {
  const route = parseRoute(hash);
  if (route.page !== 'language' || route.section !== undefined) return null;
  const section = parseSection(hash);
  const id = section?.startsWith('lang-') ? section.slice('lang-'.length) : null;
  return id !== null && languageSection(reference, id) ? languageSectionHref(id) : null;
}

/** One row of "Limits today", from the engine's table. */
export function limitRows(): Array<{ id: string } & Limit> {
  return Object.entries(LIMITS).map(([id, limit]) => ({ id, ...(limit as Limit) }));
}

// ---- the pages ----

type Make = <K extends keyof HTMLElementTagNameMap>(
  name: K,
  text?: string,
  cls?: string
) => HTMLElementTagNameMap[K];

function maker(doc: Document): Make {
  return (name, text, cls) => {
    const node = doc.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
}

function markdownBlock(h: Make, text: string, cls = 'prose'): HTMLDivElement {
  const div = h('div', undefined, cls);
  div.innerHTML = renderMarkdown(text.trim());
  return div;
}

function inlineMarkdown(h: Make, tag: 'p' | 'span' | 'li', text: string, cls?: string) {
  const node = h(tag, undefined, cls);
  // One paragraph's inline content: the markdown's own `<p>` comes off.
  node.innerHTML = renderMarkdown(text.trim()).replace(/^<p>|<\/p>\s*$/g, '');
  return node;
}

/** A form as code, highlighted as the language. */
function formCode(h: Make, form: string): HTMLElement {
  const code = h('code', undefined, 'lang-form');
  code.innerHTML = highlightExpression(form);
  return code;
}

/** The pages under `/language`, in order, for the sidebar and previous and next. */
export function languagePages(reference: LanguageReference): { href: string; title: string }[] {
  return reference.sections.map(s => ({ href: languageSectionHref(s.id), title: s.title }));
}

/**
 * `/language`: what the language is, then the quick reference, a row
 * per form under its section, each linking to its entry.
 */
export function renderLanguageOverview(el: HTMLElement, reference: LanguageReference): () => void {
  const h = maker(el.ownerDocument);
  const quick = h('div', undefined, 'lang-quick');
  for (const section of reference.sections) {
    const group = h('section', undefined, 'lang-quick-group');
    const heading = h('h2');
    heading.id = `quick-${section.id}`;
    const a = h('a', section.title);
    a.href = languageSectionHref(section.id);
    heading.append(a);
    group.append(heading, inlineMarkdown(h, 'p', section.summary, 'lang-quick-summary'));
    const entries = section.entries ?? [];
    if (entries.length > 0) {
      const table = h('table', undefined, 'lang-quick-table');
      for (const entry of entries) {
        const tr = h('tr');
        const form = h('td', undefined, 'lang-quick-form');
        const link = h('a');
        link.href = entryHref(section, entry);
        link.append(formCode(h, entry.form));
        form.append(link);
        const what = h('td', undefined, 'lang-quick-what');
        what.innerHTML = inlineMarkdown(h, 'span', entry.short).innerHTML;
        tr.append(form, what);
        table.append(tr);
      }
      group.append(table);
    }
    quick.append(group);
  }
  el.replaceChildren(
    h('h1', reference.title),
    inlineMarkdown(h, 'p', reference.lede, 'lede'),
    quick
  );
  void typeset(el);
  return () => {};
}

/** `/language/<id>`: one section, entry by entry. Returns a teardown for its live viewers. */
export function renderLanguageSection(
  el: HTMLElement,
  section: LanguageSection,
  { live = true }: { live?: boolean } = {}
): () => void {
  const doc = el.ownerDocument;
  const h = maker(doc);
  const viewers: Viewer[] = [];
  el.replaceChildren(h('h1', section.title), inlineMarkdown(h, 'p', section.summary, 'lede'));

  if (section.prose !== undefined) el.append(markdownBlock(h, section.prose));
  if (section.id === 'limits') el.append(limitsTable(h));
  if (section.samples) el.append(samplesOf(doc, section.samples));

  for (const entry of section.entries ?? []) {
    const box = h('section', undefined, 'lang-entry');
    const heading = h('h2');
    heading.innerHTML = renderMarkdown(entry.title).replace(/^<p>|<\/p>\s*$/g, '');
    heading.id = entry.id;
    const form = h('p', undefined, 'lang-entry-form');
    form.append(formCode(h, entry.form));
    box.append(heading, form, inlineMarkdown(h, 'p', entry.rule, 'lang-entry-rule'));
    if (entry.id === 'arithmetic') box.append(operatorTable(h));
    if (entry.detail) box.append(markdownBlock(h, entry.detail, 'prose lang-entry-detail'));
    if (entry.samples?.length) box.append(samplesOf(doc, entry.samples));
    if (entry.limits?.length) {
      const list = h('ul', undefined, 'lang-entry-limits');
      for (const limit of entry.limits) {
        const item = inlineMarkdown(h, 'li', limit.text);
        if (limit.limit) {
          const a = h('a', 'Limits today');
          a.href = sectionHref(languageSectionHref('limits'), limitRowId(limit.limit));
          item.append(' (', a, ')');
        }
        list.append(item);
      }
      const label = h('p', 'Limits', 'lang-entry-label');
      box.append(label, list);
    }
    if (entry.seeAlso?.length) {
      const line = h('p', undefined, 'lang-entry-see');
      line.append(h('span', 'See also', 'lang-entry-label'), ' ');
      entry.seeAlso.forEach((s, i) => {
        if (i > 0) line.append(' · ');
        const a = h('a', s.title);
        a.href = s.href;
        line.append(a);
      });
      box.append(line);
    }
    el.append(box);
  }

  if (section.live) {
    const figure = h('figure', undefined, 'live');
    figure.append(h('figcaption', section.live.title));
    const cells = h('pre', undefined, 'live-cells');
    cells.textContent = section.live.definition.cells.map(c => `${c.id}: ${c.value}`).join('\n');
    const host = h('div', undefined, 'viewer');
    figure.append(cells, host);
    el.append(figure);
    // Not live: the build's static page (ticket 2747), the plot's empty box.
    if (live) {
      const viewer = mountViewer(host);
      viewer.set(section.live.definition);
      viewers.push(viewer);
    }
  }
  const back = h('p', undefined, 'lang-overview-link');
  const a = h('a', 'All forms of the language');
  a.href = languageHref();
  back.append(a);
  el.append(back);

  formatReference(el, [['.live-cells, .lang-table td > code', 'versiera']]);
  void typeset(el);
  return () => viewers.forEach(v => v.destroy());
}

function samplesOf(doc: Document, samples: readonly LanguageSample[]): HTMLUListElement {
  return sampleList(doc, samples, x => planSample(x.source, x.with).errors[0] ?? x.error);
}

function operatorTable(h: Make): HTMLTableElement {
  const table = h('table', undefined, 'lang-table');
  const head = h('tr');
  for (const t of ['Operators', 'Meaning', 'Associativity']) head.append(h('th', t));
  table.append(head);
  for (const row of OPERATOR_TABLE) {
    const tr = h('tr');
    const ops = h('td');
    row.operators.forEach((op, i) => {
      if (i > 0) ops.append(' ');
      ops.append(h('code', op));
    });
    tr.append(ops, h('td', row.meaning.replace(/`/g, '')), h('td', row.associativity));
    table.append(tr);
  }
  return table;
}

/** "Limits today": what does not work yet and what to write instead, a row per limit. */
function limitsTable(h: Make): HTMLTableElement {
  const table = h('table', undefined, 'lang-table');
  const head = h('tr');
  for (const t of ['What does not work yet', 'Write instead']) head.append(h('th', t));
  table.append(head);
  for (const row of limitRows()) {
    const tr = h('tr');
    tr.id = limitRowId(row.id);
    const what = `${row.what[0].toUpperCase()}${row.what.slice(1).replace(/,$/, '')}.`;
    const instead = row.instead ? `${row.instead[0].toUpperCase()}${row.instead.slice(1)}.` : '—';
    tr.append(h('td', what), h('td', instead));
    table.append(tr);
  }
  return table;
}

/**
 * A sample as cell `sample` of a plot with the default view, its `with`
 * cells beside it, run through `compileProgram` with the site's
 * libraries and the host values, as `Plot` runs a definition: the
 * sample's error messages, and what the pipeline says it draws.
 */
export function planSample(
  source: string,
  others: readonly string[] = []
): { errors: string[]; drawable?: string } {
  const cells = [
    { id: 'sample', source },
    ...others.map((value, i) => ({ id: `with${i}`, source: value })),
  ];
  const { value, diagnostics } = compileProgram(
    {
      cells,
      axes: ['x', 'y'],
      complex: 'z',
      host: HOST_NAMES,
      ...programTheme(DEFAULT_STYLE.light),
    },
    { registry: composeRegistry(docsLibraries()) }
  );
  return {
    errors: diagnostics
      .filter(d => d.severity === 'error' && d.cellId === 'sample')
      .map(d => d.message),
    drawable: value.plan.cells.sample?.drawing.drawable.kind,
  };
}
