/**
 * `/api`, the `Plot` API reference (ticket 2123): the members of the
 * `Plot` class, the other exports of `@versiera/plot`, and the shapes its
 * members return. It was the viewer section of `/definition`.
 *
 * Written in `reference/api.md` (ticket 2747), read by
 * `loadApiReference`; the docs test keeps it honest: every member
 * named here exists on `Plot`, and every runtime export of
 * `@versiera/plot` is named by an entry's `exports`.
 */
import { renderMarkdown, typeset } from '../markdown.js';
import { codeBlock } from '../code-block.js';
import { formatReference } from './reference-format.js';
import { parseReference, ReferenceFormatError } from './reference-markdown.js';
import {
  compactJson,
  renderEntry,
  renderOverview,
  type OverviewRow,
  type ReferenceEntry,
} from './reference-entry.js';
import { apiHref } from './routes.js';

export type ApiGroup = 'plot' | 'exports' | 'types';

export interface ApiEntry extends ReferenceEntry {
  group: ApiGroup;
  /** The `Plot` member the entry documents; the test checks it exists. */
  member?: { name: string; static?: boolean; getter?: boolean };
  /** The runtime exports of `@versiera/plot` the entry documents. */
  exports?: readonly string[];
}

export interface ApiGroupInfo {
  group: ApiGroup;
  id: string;
  title: string;
  prose: string;
}

/** The page, as `reference/api.md` writes it. */
export interface ApiReference {
  title: string;
  /** Markdown: the paragraph under the title. */
  lede: string;
  intro?: { code: string; lang: string };
  groups: ApiGroupInfo[];
  entries: ApiEntry[];
}

const GROUPS: readonly ApiGroup[] = ['plot', 'exports', 'types'];

/**
 * Reads `reference/api.md` (ticket 2747): `## Title {#id}` opens a
 * group (`#plot`, `#exports`, `#types`), and each `###` entry under it
 * names its id, and the `Plot` member (`member=name`, `static`,
 * `getter`) or the exports (`exports=a,b`) it documents, in braces.
 */
export function loadApiReference(file: string, text: string): ApiReference {
  const page = parseReference(file, text);
  const groups: ApiGroupInfo[] = [];
  const entries: ApiEntry[] = [];
  for (const item of page.items) {
    if (item.kind === 'group') {
      const g = item.group;
      const group = GROUPS.find(x => x === g.id);
      if (!group) {
        throw new ReferenceFormatError(
          file,
          `group "${g.title}": its id is one of ${GROUPS.join(', ')}`
        );
      }
      groups.push({ group, id: g.id!, title: g.title, prose: g.prose });
      continue;
    }
    const e = item.entry;
    const group = groups[groups.length - 1];
    if (!group) throw new ReferenceFormatError(file, `\`${e.name}\` comes before any group`);
    if (!e.id) throw new ReferenceFormatError(file, `\`${e.name}\` has no {#id}`);
    const { member, exports } = e.attrs;
    entries.push({
      group: group.group,
      id: e.id,
      name: e.name,
      ...(member
        ? {
            member: {
              name: member,
              ...(e.attrs.static ? { static: true } : {}),
              ...(e.attrs.getter ? { getter: true } : {}),
            },
          }
        : {}),
      ...(exports ? { exports: exports.split(',') } : {}),
      ...(e.signature !== undefined ? { signature: e.signature } : {}),
      summary: e.summary,
      ...(e.sample ? { sample: e.sample } : {}),
      ...(e.detail ? { detail: e.detail } : {}),
      ...(e.seeAlso ? { seeAlso: e.seeAlso } : {}),
    });
  }
  return {
    title: page.title,
    lede: page.lede,
    ...(page.intro ? { intro: page.intro } : {}),
    groups,
    entries,
  };
}

/** Renders the reference into `el`. */
export function renderApiReference(el: HTMLElement, page: ApiReference): void {
  const doc = el.ownerDocument;
  const make = <K extends keyof HTMLElementTagNameMap>(name: K, cls?: string, html?: string) => {
    const node = doc.createElement(name);
    if (cls) node.className = cls;
    if (html !== undefined) node.innerHTML = html;
    return node;
  };
  el.replaceChildren(
    make('h1', undefined, page.title),
    make('div', 'prose lede', renderMarkdown(page.lede))
  );
  if (page.intro) el.append(codeBlock(doc, page.intro.code, page.intro.lang));
  const overview = make('h2', undefined, 'Overview');
  overview.id = 'overview';
  el.append(overview);
  for (const group of page.groups) {
    const rows: OverviewRow[] = page.entries
      .filter(e => e.group === group.group)
      .map(e => ({
        id: e.id,
        name: e.name,
        summary: e.summary,
      }));
    el.append(renderOverview(doc, apiHref(), [group.title, 'Description'], rows));
  }
  for (const group of page.groups) {
    const heading = make('h2', undefined, group.title);
    heading.id = group.id;
    el.append(heading, make('div', 'prose', renderMarkdown(group.prose)));
    for (const entry of page.entries.filter(e => e.group === group.group)) {
      // A JSON sample is written on one line and shown as a person writes it.
      const sample =
        entry.sample?.lang === 'json'
          ? { ...entry.sample, code: compactJson(JSON.parse(entry.sample.code)) }
          : entry.sample;
      el.append(renderEntry(doc, { ...entry, ...(sample ? { sample } : {}) }));
    }
  }
  formatReference(el);
  void typeset(el);
}
