/**
 * A reference page written in markdown (ticket 2747): `reference/*.md`.
 * Pure, so the docs test reads the files the way the site does.
 *
 * A page is a `# title`, its lede (the first paragraph) and whatever
 * else comes before the first `##` (a sample), then its entries. An
 * entry is a `##` or `###` heading whose text is the entry's name in
 * backticks, optionally followed by attributes in braces, then, in this
 * order:
 *
 * ```md
 * ### `view.x-range` {#x-range member=create static}
 *
 * - **Type:** `[number, number]`
 * - **Default:** `[-5, 5]`
 *
 * ```ts signature
 * plot.set(definition: unknown): void
 * ```
 *
 * One sentence: the summary.
 *
 * ```json
 * { "view": { "x-range": [-4, 4] } }
 * ```
 *
 * The detail: any markdown.
 *
 * See also: [The editor](/guide/editor), [`setStyle`](/api?s=setstyle).
 * ```
 *
 * The facts list, the signature, the sample, the detail and "See also"
 * are each optional. A `##` heading whose text is not in backticks is a
 * group: its paragraphs before the first entry are its prose.
 */
import { Lexer, type Token, type Tokens } from 'marked';
import { siteLink } from '../markdown.js';
import type { ReferenceLink } from './reference-entry.js';

export class ReferenceFormatError extends Error {
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = 'ReferenceFormatError';
  }
}

export interface ParsedEntry {
  /** 2 or 3, as written. */
  level: number;
  /** The heading's text inside its backticks. */
  name: string;
  /** `{#id}`, when written. */
  id?: string;
  /** The heading's other attributes: `key=value`, or a bare `key` as `'true'`. */
  attrs: Readonly<Record<string, string>>;
  facts: (readonly [string, string])[];
  signature?: string;
  summary: string;
  sample?: { code: string; lang: string };
  /** Markdown, trimmed; empty when none. */
  detail: string;
  seeAlso?: ReferenceLink[];
}

export interface ParsedGroup {
  id?: string;
  title: string;
  attrs: Readonly<Record<string, string>>;
  /** Markdown before the group's first entry. */
  prose: string;
}

export interface ParsedReference {
  title: string;
  /** Markdown: the lede paragraph. */
  lede: string;
  /** What follows the lede before the first `##`: its sample. */
  intro?: { code: string; lang: string };
  /** Groups and entries, in order. */
  items: ({ kind: 'group'; group: ParsedGroup } | { kind: 'entry'; entry: ParsedEntry })[];
}

const HEADING = /^`([^`]+)`(?:\s+\{([^}]*)\})?$|^([^`{][^{]*?)(?:\s+\{([^}]*)\})?$/;
const FACT = /^\*\*([^*]+):\*\*\s+([\s\S]+)$/;
const SEE_ALSO = /^See also:\s+/;
const LINK = /\[((?:[^\]`]|`[^`]*`)+)\]\(([^)\s]+)\)/g;

function readAttrs(
  file: string,
  text: string | undefined
): { id?: string; attrs: Record<string, string> } {
  const attrs: Record<string, string> = {};
  let id: string | undefined;
  for (const part of (text ?? '').trim().split(/\s+/).filter(Boolean)) {
    if (part.startsWith('#')) id = part.slice(1);
    else {
      const eq = part.indexOf('=');
      if (eq === 0) throw new ReferenceFormatError(file, `attribute "${part}" has no name`);
      if (eq < 0) attrs[part] = 'true';
      else attrs[part.slice(0, eq)] = part.slice(eq + 1).replace(/^"|"$/g, '');
    }
  }
  return id === undefined ? { attrs } : { id, attrs };
}

/** The text of a paragraph or list item as written (its raw source, trimmed). */
const rawOf = (token: Token): string => token.raw.trim();

function readSeeAlso(file: string, text: string): ReferenceLink[] {
  const body = text.replace(SEE_ALSO, '').replace(/\.$/, '').replace(/\s+/g, ' ');
  const links: ReferenceLink[] = [];
  let rest = body;
  for (const m of body.matchAll(LINK)) {
    links.push({ text: m[1], href: siteLink(m[2]) });
    rest = rest.replace(m[0], '');
  }
  if (rest.replace(/[,\s]/g, '') !== '' || links.length === 0) {
    throw new ReferenceFormatError(file, `"See also" holds only links, comma-separated: ${text}`);
  }
  return links;
}

/** Parses `text` (the file `file`) as a reference page. */
export function parseReference(file: string, text: string): ParsedReference {
  // Blank lines are kept, so a detail's blocks keep their separation;
  // the structure is read past them.
  const tokens = new Lexer().lex(text.replace(/\r\n/g, '\n'));
  const skip = (k: number): number => {
    while (tokens[k]?.type === 'space') k++;
    return k;
  };
  let i = skip(0);
  const title = tokens[i];
  if (title?.type !== 'heading' || (title as Tokens.Heading).depth !== 1) {
    throw new ReferenceFormatError(file, 'the page starts with its "# title"');
  }
  i = skip(i + 1);
  const lede = tokens[i];
  if (lede?.type !== 'paragraph')
    throw new ReferenceFormatError(file, 'a lede paragraph follows the title');
  i = skip(i + 1);
  const out: ParsedReference = {
    title: (title as Tokens.Heading).text,
    lede: rawOf(lede),
    items: [],
  };
  if (tokens[i]?.type === 'code') {
    const code = tokens[i] as Tokens.Code;
    out.intro = { code: code.text, lang: code.lang ?? '' };
    i = skip(i + 1);
  }

  while (i < tokens.length) {
    const head = tokens[i];
    if (head.type !== 'heading' || ![2, 3].includes((head as Tokens.Heading).depth)) {
      throw new ReferenceFormatError(
        file,
        `expected a "##" or "###" heading, found: ${rawOf(head).slice(0, 60)}`
      );
    }
    const heading = head as Tokens.Heading;
    const m = HEADING.exec(heading.text.trim());
    if (!m)
      throw new ReferenceFormatError(
        file,
        `a heading that is neither an entry nor a group: ${heading.text}`
      );
    i++;
    // The tokens up to the next heading of level 2 or 3.
    const body: Token[] = [];
    while (
      i < tokens.length &&
      !(tokens[i].type === 'heading' && (tokens[i] as Tokens.Heading).depth <= 3)
    ) {
      body.push(tokens[i++]);
    }
    i = skip(i);
    if (m[1] === undefined) {
      const { id, attrs } = readAttrs(file, m[4]);
      out.items.push({
        kind: 'group',
        group: {
          ...(id ? { id } : {}),
          title: m[3].trim(),
          attrs,
          prose: body
            .map(t => t.raw)
            .join('')
            .trim(),
        },
      });
      continue;
    }
    out.items.push({ kind: 'entry', entry: readEntry(file, heading.depth, m[1], m[2], body) });
  }
  return out;
}

function readEntry(
  file: string,
  level: number,
  name: string,
  attrText: string | undefined,
  body: Token[]
): ParsedEntry {
  const where = `entry \`${name}\``;
  const { id, attrs } = readAttrs(file, attrText);
  const skip = (k: number): number => {
    while (body[k]?.type === 'space') k++;
    return k;
  };
  let j = skip(0);
  const facts: (readonly [string, string])[] = [];
  if (body[j]?.type === 'list') {
    const list = body[j] as Tokens.List;
    const read = list.items.map(item => FACT.exec(item.text.trim()));
    if (read.every(Boolean)) {
      for (const f of read) facts.push([f![1].trim(), f![2].trim()] as const);
      j = skip(j + 1);
    }
  }
  let signature: string | undefined;
  const sig = body[j];
  if (sig?.type === 'code' && /\bsignature\b/.test((sig as Tokens.Code).lang ?? '')) {
    signature = (sig as Tokens.Code).text;
    j = skip(j + 1);
  }
  const summary = body[j];
  if (summary?.type !== 'paragraph')
    throw new ReferenceFormatError(file, `${where}: its summary paragraph is missing`);
  j = skip(j + 1);
  let sample: ParsedEntry['sample'];
  if (body[j]?.type === 'code') {
    const code = body[j] as Tokens.Code;
    sample = { code: code.text, lang: code.lang ?? '' };
    j = skip(j + 1);
  }
  let seeAlso: ReferenceLink[] | undefined;
  let end = body.length;
  while (end > j && body[end - 1].type === 'space') end--;
  const last = body[end - 1];
  if (end > j && last.type === 'paragraph' && SEE_ALSO.test(rawOf(last))) {
    seeAlso = readSeeAlso(file, rawOf(last));
    end--;
  }
  const detail = body
    .slice(j, end)
    .map(t => t.raw)
    .join('')
    .trim();
  return {
    level,
    name,
    ...(id ? { id } : {}),
    attrs,
    facts,
    ...(signature !== undefined ? { signature } : {}),
    summary: rawOf(summary).replace(/\s*\n\s*/g, ' '),
    ...(sample ? { sample } : {}),
    detail,
    ...(seeAlso ? { seeAlso } : {}),
  };
}
