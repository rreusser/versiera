/**
 * `/definition`, the definition format (tickets 0086, 2123): every key
 * of a plot definition, for whoever writes one. The `Plot` class is
 * `/api` (`api.ts`).
 *
 * The page opens on a table of every key, one line each, linking to the
 * key's entry; the entries follow, grouped under `view`, `cells`,
 * `interactions`, `style`, `display` and `version`. The display and style
 * properties themselves are `/display` (`display.ts`).
 *
 * The keys are written in `reference/definition.md` (ticket 2747),
 * read by `loadDefinitionReference`, and the docs test keeps them
 * honest: every field's example must parse with `parsePlotSpec` without
 * a problem, and the documented keys must be exactly the keys the schema
 * accepts.
 */
import { renderMarkdown, typeset } from '../markdown.js';
import { codeBlock } from '../code-block.js';
import { formatReference } from './reference-format.js';
import { compactJson, renderEntry, renderOverview, type ReferenceLink } from './reference-entry.js';
import { parseReference, ReferenceFormatError } from './reference-markdown.js';
import { definitionHref } from './routes.js';

export interface DefinitionField {
  /** Where the field sits, e.g. `view.x-range` or `cells[].slider.min`. */
  path: string;
  /** The type as a reader writes it. */
  type: string;
  /** What applies when the field is omitted (`required` when it cannot be). */
  default: string;
  /**
   * One sentence, inline markdown, at most 120 characters as text: the
   * key's line in the overview and its entry.
   */
  summary: string;
  /** Markdown: the entry's detail. */
  description: string;
  /** A complete definition that uses the field; the docs test parses it. */
  example: Record<string, unknown>;
  seeAlso?: readonly ReferenceLink[];
}

export interface DefinitionSection {
  id: string;
  title: string;
  /** Markdown before the section's property table, when it has one. */
  prose: string;
  fields: DefinitionField[];
}

/** The section id of a key's entry: `cells[].slider.min` is `cells-slider-min`. */
export function keyId(path: string): string {
  return path
    .replace(/\[\]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

/** The page, as `reference/definition.md` writes it. */
export interface DefinitionReference {
  title: string;
  /** Markdown: the paragraph under the title. */
  lede: string;
  intro?: { code: string; lang: string };
  sections: DefinitionSection[];
}

/**
 * Reads `reference/definition.md` (ticket 2747): each `##` entry starts
 * a section, a top-level key; the `###` entries after it are its keys.
 * An entry gives its Type and Default and a complete definition as its
 * `json` sample.
 */
export function loadDefinitionReference(file: string, text: string): DefinitionReference {
  const page = parseReference(file, text);
  const sections: DefinitionSection[] = [];
  for (const item of page.items) {
    if (item.kind !== 'entry') {
      throw new ReferenceFormatError(
        file,
        `"${item.group.title}": every heading is a key in backticks`
      );
    }
    const e = item.entry;
    const fact = (label: string): string => {
      const found = e.facts.find(([l]) => l === label);
      if (!found) throw new ReferenceFormatError(file, `\`${e.name}\` has no **${label}:**`);
      return found[1];
    };
    if (e.sample?.lang !== 'json') {
      throw new ReferenceFormatError(file, `\`${e.name}\`: its sample is a \`json\` definition`);
    }
    let example: Record<string, unknown>;
    try {
      example = JSON.parse(e.sample.code) as Record<string, unknown>;
    } catch (err) {
      throw new ReferenceFormatError(
        file,
        `\`${e.name}\`: its sample is not JSON (${String(err)})`
      );
    }
    const field: DefinitionField = {
      path: e.name,
      type: fact('Type'),
      default: fact('Default'),
      summary: e.summary,
      description: e.detail,
      example,
      ...(e.seeAlso ? { seeAlso: e.seeAlso } : {}),
    };
    if (e.level === 2)
      sections.push({ id: keyId(e.name), title: e.name, prose: '', fields: [field] });
    else if (sections.length === 0) {
      throw new ReferenceFormatError(file, `\`${e.name}\` comes before any top-level key`);
    } else sections[sections.length - 1].fields.push(field);
  }
  return {
    title: page.title,
    lede: page.lede,
    ...(page.intro ? { intro: page.intro } : {}),
    sections,
  };
}

/** Render the reference into `el`. */
export function renderDefinitionReference(el: HTMLElement, page: DefinitionReference): void {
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
  const entryOf = (f: DefinitionField) => ({
    id: keyId(f.path),
    name: f.path,
    facts: [
      ['Type', f.type],
      ['Default', f.default],
    ] as const,
    summary: f.summary,
    sample: { code: compactJson(f.example), lang: 'json' },
    ...(f.description.trim() ? { detail: f.description } : {}),
    ...(f.seeAlso ? { seeAlso: f.seeAlso } : {}),
  });

  el.replaceChildren(h('h1', page.title), markdown(page.lede, 'prose lede'));
  if (page.intro) el.append(codeBlock(doc, page.intro.code, page.intro.lang));

  const keys = h('h2', 'Keys');
  keys.id = 'keys';
  el.append(
    keys,
    renderOverview(
      doc,
      definitionHref(),
      ['Key', 'Description'],
      page.sections
        .flatMap(s => s.fields)
        .map(f => ({
          id: keyId(f.path),
          name: f.path,
          summary: f.summary,
        }))
    )
  );

  for (const section of page.sections) {
    const entries = section.fields;
    entries.forEach((f, i) => el.append(renderEntry(doc, entryOf(f), i === 0 ? 'h2' : 'h3')));
  }

  formatReference(el);
  void typeset(el);
}
