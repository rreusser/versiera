/**
 * The overview table and the entries of a reference page (ticket 2123),
 * shared by `/definition` and `/api`: a table that names every entry
 * in one line and links to it (D23 G10), then one entry each, its parts
 * always in the same order: name, facts (type and default, or the
 * signature), one sentence, one small sample, the detail, "See also".
 */
import { codeBlock } from '../code-block.js';
import { renderInline, renderMarkdown } from '../markdown.js';
import { sectionHref } from './routes.js';

/** An overview row's or an entry's description is at most this long. */
export const SUMMARY_MAX = 120;

export interface ReferenceLink {
  text: string;
  href: string;
}

export interface ReferenceEntry {
  /** The element id of the entry's heading: its `?s=` section. */
  id: string;
  /** The name, shown as code: a key's path or a member's call. */
  name: string;
  /** Short facts in order, each a label and inline markdown ("Type", "Default"). */
  facts?: readonly (readonly [string, string])[];
  /** A signature, highlighted as TypeScript, above the sentence. */
  signature?: string;
  /** One sentence, inline markdown, at most `SUMMARY_MAX` characters as text. */
  summary: string;
  /** One minimal sample. */
  sample?: { code: string; lang: string };
  /** Markdown: what is longer than the sentence. */
  detail?: string;
  seeAlso?: readonly ReferenceLink[];
}

/** One row of an overview table. */
export interface OverviewRow {
  /** The entry's section id on the page at `href`. */
  id: string;
  name: string;
  /** Inline markdown cells between the name and the summary ("Type"). */
  cells?: readonly string[];
  summary: string;
}

/** `summary` as a reader sees it: code spans and links reduced to their text. */
export function summaryText(summary: string): string {
  return summary.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');
}

/**
 * `value` as JSON, an object or array on one line when that line is at
 * most `width` characters, else one entry a line: a sample reads like
 * the JSON a person writes.
 */
export function compactJson(value: unknown, width = 76, indent = ''): string {
  const flat = flatJson(value);
  if (flat.length + indent.length <= width || value === null || typeof value !== 'object') {
    return flat;
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map(v => inner + compactJson(v, width, inner));
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const items = Object.entries(value as Record<string, unknown>).map(
    ([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, width, inner)}`
  );
  return `{\n${items.join(',\n')}\n${indent}}`;
}

function flatJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(flatJson).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const items = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}: ${flatJson(v)}`
    );
    return items.length === 0 ? '{}' : `{ ${items.join(', ')} }`;
  }
  return JSON.stringify(value);
}

type Make = <K extends keyof HTMLElementTagNameMap>(
  name: K,
  cls?: string,
  html?: string
) => HTMLElementTagNameMap[K];

function maker(doc: Document): Make {
  return (name, cls, html) => {
    const node = doc.createElement(name);
    if (cls) node.className = cls;
    if (html !== undefined) node.innerHTML = html;
    return node;
  };
}

/**
 * The overview table: a heading row of `headings`, then a row per entry
 * whose name links to the entry's section of `page`.
 */
export function renderOverview(
  doc: Document,
  page: string,
  headings: readonly string[],
  rows: readonly OverviewRow[]
): HTMLTableElement {
  const make = maker(doc);
  const table = make('table', 'lang-table ref-overview');
  const head = make('tr');
  for (const heading of headings) head.append(Object.assign(make('th'), { textContent: heading }));
  table.append(head);
  for (const row of rows) {
    const tr = make('tr');
    const name = make('td');
    const a = make('a');
    a.href = sectionHref(page, row.id);
    a.append(Object.assign(make('code'), { textContent: row.name }));
    name.append(a);
    tr.append(name);
    for (const cell of row.cells ?? []) tr.append(make('td', undefined, renderInline(cell)));
    tr.append(make('td', undefined, renderInline(row.summary)));
    table.append(tr);
  }
  return table;
}

/** One entry, under a heading of `level`. */
export function renderEntry(
  doc: Document,
  entry: ReferenceEntry,
  level: 'h2' | 'h3' | 'h4' = 'h3'
): HTMLElement {
  const make = maker(doc);
  const box = make('section', 'ref-entry');
  const heading = make(level, 'ref-entry-name');
  heading.id = entry.id;
  heading.append(Object.assign(make('code'), { textContent: entry.name }));
  box.append(heading);
  if (entry.signature) {
    const signature = codeBlock(doc, entry.signature, 'ts');
    signature.classList.add('ref-signature');
    box.append(signature);
  }
  if (entry.facts && entry.facts.length > 0) {
    const facts = make('p', 'ref-facts');
    for (const [label, value] of entry.facts) {
      const fact = make('span', 'ref-fact');
      fact.append(
        Object.assign(make('span', 'ref-label'), { textContent: label }),
        make('span', undefined, renderInline(value))
      );
      facts.append(fact);
    }
    box.append(facts);
  }
  box.append(make('p', 'ref-summary', renderInline(entry.summary)));
  if (entry.sample) {
    const sample = codeBlock(doc, entry.sample.code, entry.sample.lang);
    sample.classList.add('ref-sample');
    box.append(sample);
  }
  if (entry.detail)
    box.append(make('div', 'prose ref-detail', renderMarkdown(entry.detail.trim())));
  if (entry.seeAlso && entry.seeAlso.length > 0) {
    const see = make('p', 'ref-see');
    see.append(Object.assign(make('span', 'ref-label'), { textContent: 'See also' }));
    entry.seeAlso.forEach((link, i) => {
      if (i > 0) see.append(doc.createTextNode(' · '));
      const a = make('a');
      a.href = link.href;
      a.innerHTML = renderInline(link.text);
      see.append(a);
    });
    box.append(see);
  }
  return box;
}
