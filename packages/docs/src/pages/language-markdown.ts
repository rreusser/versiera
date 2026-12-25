/**
 * The language reference written in markdown (ticket 2789):
 * `reference/language.md`, the overview, and `reference/language/<id>.md`,
 * a file per section page. Pure, so the docs test reads the files the
 * way the site does. The format is in `reference/README.md`.
 */
import type {
  EntryLimit,
  LanguageEntry,
  LanguageSample,
  LanguageSection,
  LimitId,
  LiveExample,
  SampleStatus,
} from './language.js';
import { siteLink } from '../markdown.js';
import { ReferenceFormatError } from './reference-markdown.js';

export interface LanguageReference {
  title: string;
  /** Markdown: the overview's lede. */
  lede: string;
  sections: LanguageSection[];
}

/** Where a section file prints the `@` names table, which math's list fills. */
export const SYSTEM_NAMES_PLACEHOLDER = '<!-- the system names, from math -->';

const STATUSES: readonly SampleStatus[] = ['draws', 'defines', 'not-drawn', 'error'];
const LIMIT_LINK = /\s*\(\[Limits today\]\(\/language\/limits\?s=limit-([\w-]+)\)\)$/;
const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** The paragraphs and fenced blocks of a markdown text, each with its raw text. */
interface Block {
  text: string;
  /** A fenced block's info string, when the block is one. */
  fence?: string;
  /** A fenced block's body. */
  body?: string;
}

function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  const end = () => {
    if (para.length) out.push({ text: para.join('\n') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const open = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      end();
      const [, mark, info] = open;
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j]!.startsWith(mark!)) body.push(lines[j++]!);
      out.push({
        text: lines.slice(i, j + 1).join('\n'),
        fence: info!.trim(),
        body: body.join('\n'),
      });
      i = j;
    } else if (line.trim() === '') end();
    else if (/^#{1,6} /.test(line)) {
      end();
      out.push({ text: line });
    } else para.push(line);
  }
  end();
  return out;
}

function parseSamples(file: string, body: string): LanguageSample[] {
  return body
    .split(/\n\s*\n/)
    .filter(b => b.trim() !== '')
    .map(b => {
      const s: Partial<LanguageSample> & { with?: string[] } = {};
      for (const line of b.split('\n')) {
        const m = /^(source|with|reads as|status|error|note): (.*)$/.exec(line);
        if (!m) throw new ReferenceFormatError(file, `a sample's line is "key: value": ${line}`);
        const [, key, value] = m as unknown as [string, string, string];
        if (key === 'with') (s.with ??= []).push(value);
        else if (key === 'reads as') s.readsAs = value;
        else if (key === 'status') {
          if (!STATUSES.includes(value as SampleStatus)) {
            throw new ReferenceFormatError(
              file,
              `a sample's status is one of ${STATUSES.join(', ')}: ${value}`
            );
          }
          s.status = value as SampleStatus;
        } else s[key as 'source' | 'error' | 'note'] = value;
      }
      if (s.source === undefined || s.status === undefined) {
        throw new ReferenceFormatError(
          file,
          `a sample needs a source and a status: ${b.split('\n')[0]}`
        );
      }
      // The order of the type, so a sample reads the same however it was written.
      const { source, with: w, readsAs, status, error, note } = s as LanguageSample;
      return {
        source,
        ...(w ? { with: w } : {}),
        ...(readsAs !== undefined ? { readsAs } : {}),
        status,
        ...(error !== undefined ? { error } : {}),
        ...(note !== undefined ? { note } : {}),
      };
    });
}

function parseLinks(file: string, text: string): { href: string; title: string }[] {
  const links = [...text.matchAll(LINK)].map(m => ({ title: m[1]!, href: siteLink(m[2]!) }));
  if (links.length === 0) throw new ReferenceFormatError(file, `"See also:" lists links: ${text}`);
  return links;
}

/** One section's file. `systemNames` is the markdown the placeholder stands for. */
export function parseLanguageSection(
  file: string,
  id: string,
  text: string,
  systemNames: string
): LanguageSection {
  const all = blocks(text);
  const title = /^# (.+)$/.exec(all[0]?.text ?? '')?.[1];
  const summary = all[1]?.text;
  if (!title || summary === undefined || summary.startsWith('#')) {
    throw new ReferenceFormatError(
      file,
      'a section starts with its `# title` and a one-line summary'
    );
  }
  const section: LanguageSection = { id, title, summary };
  let i = 2;
  const prose: string[] = [];
  while (i < all.length && !all[i]!.text.startsWith('## ') && all[i]!.fence === undefined) {
    prose.push(all[i++]!.text);
  }
  if (prose.length) section.prose = prose.join('\n\n');
  if (all[i]?.fence === 'samples') section.samples = parseSamples(file, all[i++]!.body!);

  const entries: LanguageEntry[] = [];
  while (i < all.length) {
    const block = all[i]!;
    if (block.fence === 'json live') {
      try {
        section.live = JSON.parse(block.body!) as LiveExample;
      } catch (e) {
        throw new ReferenceFormatError(file, `the live example is JSON: ${(e as Error).message}`);
      }
      i++;
      continue;
    }
    const head = /^## (.+?) \{#([\w-]+)\}$/.exec(block.text);
    if (!head)
      throw new ReferenceFormatError(
        file,
        `expected an entry, \`## Title {#id}\`: ${block.text.split('\n')[0]}`
      );
    const facts = /^- \*\*Form:\*\* `(.+)`\n- \*\*In short:\*\* (.+)$/.exec(all[i + 1]?.text ?? '');
    const rule = all[i + 2];
    if (!facts || !rule || rule.fence !== undefined || rule.text.startsWith('#')) {
      throw new ReferenceFormatError(
        file,
        `entry #${head[2]}: its Form and In short, then its rule`
      );
    }
    const entry: LanguageEntry = {
      id: head[2]!,
      title: head[1]!,
      form: facts[1]!,
      short: facts[2]!,
      rule: rule.text,
    };
    i += 3;
    const detail: string[] = [];
    const next = () => all[i];
    const ends = (b: Block) =>
      b.text.startsWith('## ') ||
      b.fence === 'samples' ||
      b.fence === 'samples hidden' ||
      b.fence === 'json live' ||
      b.text === 'Limits:' ||
      b.text.startsWith('See also: ');
    while (next() && !ends(next()!)) detail.push(all[i++]!.text);
    if (detail.length)
      entry.detail = detail.join('\n\n').replace(SYSTEM_NAMES_PLACEHOLDER, systemNames);
    if (next()?.fence === 'samples') entry.samples = parseSamples(file, all[i++]!.body!);
    if (next()?.fence === 'samples hidden') entry.hidden = parseSamples(file, all[i++]!.body!);
    if (next()?.text === 'Limits:') {
      const list = all[i + 1]?.text ?? '';
      if (!list.startsWith('- '))
        throw new ReferenceFormatError(file, `entry #${entry.id}: "Limits:" is followed by a list`);
      entry.limits = list.split(/\n(?=- )/).map((item): EntryLimit => {
        const text = item.slice(2).replace(/\n\s*/g, ' ');
        const m = LIMIT_LINK.exec(text);
        return m ? { text: text.slice(0, m.index), limit: m[1] as LimitId } : { text };
      });
      i += 2;
    }
    if (next()?.text.startsWith('See also: ')) {
      entry.seeAlso = parseLinks(file, all[i++]!.text.slice('See also: '.length));
    }
    if (next() && !next()!.text.startsWith('## ') && next()!.fence !== 'json live') {
      throw new ReferenceFormatError(
        file,
        `entry #${entry.id}: unexpected after its see-also: ${next()!.text.split('\n')[0]}`
      );
    }
    if (entries.some(e => e.id === entry.id))
      throw new ReferenceFormatError(file, `two entries are #${entry.id}`);
    entries.push(entry);
  }
  if (entries.length) section.entries = entries;
  return section;
}

/**
 * The overview and every section file, by id (the file's name). The
 * overview's numbered list orders the sections; a file it does not list,
 * or a listed one that is missing, is an error.
 */
export function loadLanguageReference(
  overview: { file: string; text: string },
  files: Readonly<Record<string, string>>,
  systemNames: string
): LanguageReference {
  const all = blocks(overview.text);
  const title = /^# (.+)$/.exec(all[0]?.text ?? '')?.[1];
  const lede = all[1]?.text;
  const list = all[2]?.text ?? '';
  if (!title || !lede || !list.startsWith('1. ')) {
    throw new ReferenceFormatError(
      overview.file,
      'the overview is a `# title`, a lede and the numbered list of sections'
    );
  }
  const ids = list.split('\n').map(line => {
    const m = /^\d+\. \[(.+)\]\(\/language\/([\w-]+)\)$/.exec(line);
    if (!m)
      throw new ReferenceFormatError(
        overview.file,
        `a section is \`1. [Title](/language/id)\`: ${line}`
      );
    return { title: m[1]!, id: m[2]! };
  });
  for (const id of Object.keys(files)) {
    if (!ids.some(s => s.id === id))
      throw new ReferenceFormatError(overview.file, `reference/language/${id}.md is not listed`);
  }
  const sections = ids.map(({ id, title: listed }) => {
    const file = `reference/language/${id}.md`;
    const text = files[id];
    if (text === undefined)
      throw new ReferenceFormatError(overview.file, `${file} is listed and missing`);
    const section = parseLanguageSection(file, id, text, systemNames);
    if (section.title !== listed) {
      throw new ReferenceFormatError(
        overview.file,
        `${file} is titled "${section.title}", listed as "${listed}"`
      );
    }
    return section;
  });
  return { title, lede, sections };
}
