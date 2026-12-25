/**
 * Example file loader (ticket 0021, ADR D23 amendment).
 *
 * An example is one markdown file:
 *
 *     ---
 *     tags: [explicit, 2d]
 *     order: 10
 *     ---
 *
 *     Prose, in markdown.
 *
 *     ```json
 *     { "cells": [{ "value": "y = sin(x)" }] }
 *     ```
 *
 * An example may also carry one fenced `js` block (ticket 0069): code
 * the example page runs once the plot exists, for what JSON cannot say
 * (`plot.attachLayer` takes callbacks). See `script.ts`.
 *
 * `loadExample(file, text)` turns the file text into
 * `{ slug, meta, prose, definition, definitionText, script? }`. A gallery
 * example writes its prose as note cells in the definition (ticket 1421):
 * `loadExample(file, text, { prose: false })` rejects prose outside the
 * blocks. Its title is there too, the first heading of the first note
 * (ticket 2538), so it writes no `title:`. Fixtures have both. It is pure — string in, object
 * out, no filesystem or DOM — so the docs site (via Vite `?raw`
 * imports) and the headless example test (ticket 0026, via `fs`)
 * share it. The format itself is documented in `examples/README.md`.
 */

import { writtenList } from '@versiera/editor';

/** What an example file says of itself: its frontmatter, and its title. */
export interface ExampleMeta {
  /**
   * Never empty. A fixture or a guide page writes it in its frontmatter;
   * a gallery example's is read from its first note (`titleOf`).
   */
  title: string;
  /** Defaults to `[]` when absent. */
  tags: string[];
  /** Optional sort key for the gallery; lower comes first. */
  order?: number;
  /**
   * The gallery section the example is listed under (ticket 2140): an id
   * from `GALLERY_SECTIONS` in `pages/gallery.ts`. The loader keeps the
   * word as written; the gallery lint test checks it against the list.
   */
  section?: string;
  /**
   * The guide pages a reader of the example would want next (ticket
   * 2125): their slugs, as written (`see: [points, drawings]`). The
   * example page lists them under "Read next", and each page lists
   * the examples that name it under "Seen in". The corpus test checks
   * that each names a guide page.
   */
  see?: string[];
  /**
   * The example demonstrates an error: the headless corpus test
   * (ticket 0026) expects at least one cell to fail to parse or plan.
   * Defaults to `false`.
   */
  expectError?: boolean;
  /**
   * A gallery example kept out of the built site (ticket 2808): the dev
   * server shows it, with a badge. See `drafts.ts`. Defaults to `false`.
   */
  draft?: boolean;
}

/** Options for `loadExample`. */
export interface LoadExampleOptions {
  /**
   * Whether markdown outside the `json` and `js` blocks is allowed.
   * Default `true`. The gallery passes `false` (ticket 1421): its prose is
   * note cells (`{ "text": … }`) in the definition, beside the cells, and
   * its title the first heading of the first one, not a `title:` key.
   */
  prose?: boolean;
}

/** A parsed example file. */
export interface Example {
  /** File name without directories or the `.md` extension. */
  slug: string;
  meta: ExampleMeta;
  /** The body as markdown, with the frontmatter and `json` block removed. */
  prose: string;
  /** The parsed contents of the `json` block — the plot definition (D24). */
  definition: unknown;
  /**
   * The `json` block's contents exactly as written (minus the fences,
   * with line endings normalized to `\n`), so the editor can show the
   * author's layout rather than a re-stringified object (ticket 0100).
   */
  definitionText: string;
  /** The `js` block, when the example has one (ticket 0069). */
  script?: ExampleScript;
}

/**
 * An example's `js` block (ticket 0069). It starts with zero or more
 * named imports from `versiera`, the only module it may import;
 * the rest is the body the page runs with `plot` and `ui` in scope.
 */
export interface ExampleScript {
  /** The block exactly as written (minus fences), for display. */
  text: string;
  /** `[imported, local]` pairs from the `import { a, b as c } from 'versiera'` lines. */
  imports: Array<[string, string]>;
  /** The code after the imports. */
  body: string;
  /** 1-based file line of the block's first line, for error messages. */
  line: number;
}

/**
 * Any problem with an example file. `message` always starts with the
 * file name, and with `:line` when the problem has a location, so the
 * error reads well on its own in a test log or the browser console.
 */
export class ExampleFormatError extends Error {
  readonly file: string;
  /** 1-based line within the file, when the problem has one. */
  readonly line?: number;
  /** The message without the `file:line:` prefix. */
  readonly reason: string;

  constructor(file: string, reason: string, line?: number) {
    super(`${file}${line === undefined ? '' : `:${line}`}: ${reason}`);
    this.name = 'ExampleFormatError';
    this.file = file;
    this.line = line;
    this.reason = reason;
  }
}

/** `examples/sine-wave.md` → `sine-wave`. */
export function slugFromFile(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file;
  return base.replace(/\.md$/i, '');
}

/**
 * Parse an example file.
 *
 * @param file - the file's path or name; used for the slug and in
 *   error messages.
 * @param text - the file's contents.
 * @param options - `prose: false` makes prose outside the blocks an error.
 * @throws ExampleFormatError on any format problem.
 */
export function loadExample(file: string, text: string, options: LoadExampleOptions = {}): Example {
  const lines = splitLines(text);
  const inNotes = options.prose === false;
  const { meta, bodyStart } = parseFrontmatter(file, lines, inNotes ? GALLERY_KEYS : KNOWN_KEYS);
  const blocks = findBlocks(file, lines, bodyStart);
  const block = single(file, blocks.json, 'json', true)!;
  const { definition, definitionText } = parseJson(file, lines, block);
  const jsBlock = single(file, blocks.js, 'js', false);

  // Prose is the body with the `json` and `js` blocks cut out.
  const cut = [block, ...(jsBlock ? [jsBlock] : [])].sort((a, b) => a.open - b.open);
  const pieces: string[] = [];
  let from = bodyStart;
  for (const b of cut) {
    pieces.push(trimBlankLines(lines.slice(from, b.open)));
    from = b.close + 1;
  }
  pieces.push(trimBlankLines(lines.slice(from)));
  const prose = pieces.filter(s => s.length > 0).join('\n\n');
  if (inNotes && prose !== '') {
    const cuts = cut.map(b => [b.open, b.close] as const);
    let line = bodyStart;
    while (lines[line].trim() === '' || cuts.some(([o, c]) => line >= o && line <= c)) line++;
    throw new ExampleFormatError(
      file,
      'prose outside the definition: write it as note cells (`{ "text": "…" }`) beside the cells it describes',
      line + 1
    );
  }

  if (inNotes) meta.title = titleOf(definition) ?? titleFromSlug(slugFromFile(file));
  const example: Example = { slug: slugFromFile(file), meta, prose, definition, definitionText };
  if (jsBlock) example.script = parseScript(file, lines, jsBlock);
  return example;
}

/** The text of a definition's first note cell, in a folder or not. */
export function firstNote(definition: unknown): string | undefined {
  const cells = (definition as { cells?: unknown } | null)?.cells;
  if (!Array.isArray(cells)) return undefined;
  return writtenList(cells).cells.find(
    (c): c is { text: string } =>
      typeof c === 'object' && c !== null && typeof (c as { text?: unknown }).text === 'string'
  )?.text;
}

/**
 * A definition's title, as best it can be told (ticket 2538): the first
 * heading of its first note. A definition has no title of its own.
 */
export function titleOf(definition: unknown): string | undefined {
  let fence = false;
  for (const line of (firstNote(definition) ?? '').split('\n')) {
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? null : /^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) return heading[1].replace(/[`*]/g, '');
  }
  return undefined;
}

/** `sine-wave` → `Sine wave`. */
function titleFromSlug(slug: string): string {
  const words = slug.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The file's lines: a BOM dropped, line endings normalized. Shared with `guide.ts`. */
export function splitLines(text: string): string[] {
  return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n').split('\n');
}

// --- frontmatter ---------------------------------------------------------

/**
 * A deliberately small YAML subset: `key: value` lines, where a value
 * is a bare or quoted string, a number, a `[a, b]` flow list, or a
 * block list of `- item` lines. Unknown keys are errors so that typos
 * (`tittle:`) fail loudly instead of reading as a missing title.
 *
 * `known` is the set of keys the caller allows. `meta` holds the keys
 * every format shares; `strings` holds every key written as one string,
 * so a caller validates the keys that are its own.
 */
export function parseFrontmatter(
  file: string,
  lines: string[],
  known: Readonly<Record<string, true>> = KNOWN_KEYS
): {
  meta: ExampleMeta;
  bodyStart: number;
  strings: Record<string, FrontmatterString>;
  lists: Record<string, string[]>;
} {
  if (lines[0]?.trim() !== '---') {
    throw new ExampleFormatError(
      file,
      'missing frontmatter: the file must start with a `---` line',
      1
    );
  }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) {
    throw new ExampleFormatError(file, 'frontmatter is not closed by a `---` line', 1);
  }

  const raw: Record<string, { value: string | string[]; line: number }> = {};
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    if (/^\s*(#.*)?$/.test(line)) continue;
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      throw new ExampleFormatError(file, `cannot read frontmatter line \`${line.trim()}\``, i + 1);
    }
    const { 1: key } = m;
    let rest = m[2];
    // A flow list may go on over indented lines, as Prettier wraps a long one.
    if (rest.trim() === '' && /^\s+\[/.test(lines[i + 1])) rest = lines[++i].trim();
    while (/^\[[^\]]*$/.test(rest) && /^\s+\S/.test(lines[i + 1])) rest += ` ${lines[++i].trim()}`;
    if (key in raw)
      throw new ExampleFormatError(file, `duplicate frontmatter key \`${key}\``, i + 1);
    if (rest.trim() === '') {
      // Block list: following `- item` lines.
      const items: string[] = [];
      while (i + 1 < end && /^\s*-\s/.test(lines[i + 1])) {
        i++;
        items.push(unquote(lines[i].replace(/^\s*-\s/, '').trim()));
      }
      raw[key] = { value: items, line: i + 1 };
    } else {
      raw[key] = { value: rest.trim(), line: i + 1 };
    }
  }

  for (const key of Object.keys(raw)) {
    if (key === 'title' && !(key in known)) {
      throw new ExampleFormatError(
        file,
        "an example has no `title`: write it as the first note's heading, `# …`",
        raw[key].line
      );
    }
    if (!(key in known)) {
      throw new ExampleFormatError(
        file,
        `unknown frontmatter key \`${key}\` (expected one of: ${Object.keys(known).join(', ')})`,
        raw[key].line
      );
    }
  }

  const title = raw.title;
  const titleText = title === undefined || Array.isArray(title.value) ? '' : unquote(title.value);
  if (titleText === '' && 'title' in known) {
    throw new ExampleFormatError(
      file,
      'frontmatter is missing a non-empty `title`',
      title?.line ?? 1
    );
  }

  const meta: ExampleMeta = { title: titleText, tags: [] };

  if (raw.tags) {
    meta.tags = readList(file, raw.tags, '`tags` must be a list, e.g. `tags: [explicit, 2d]`');
  }

  if (raw.see) {
    meta.see = readList(
      file,
      raw.see,
      '`see` must be a list of guide pages, e.g. `see: [points, drawings]`'
    );
  }

  if (raw.order) {
    const { value, line } = raw.order;
    const n = Array.isArray(value) ? NaN : Number(value);
    if (!Number.isFinite(n) || (typeof value === 'string' && value.trim() === '')) {
      throw new ExampleFormatError(file, '`order` must be a number', line);
    }
    meta.order = n;
  }

  if (raw.section) {
    const { value, line } = raw.section;
    const word = Array.isArray(value) ? '' : unquote(value);
    if (!/^[a-z][a-z0-9-]*$/.test(word)) {
      throw new ExampleFormatError(
        file,
        '`section` must be one word in kebab-case, e.g. `section: waves`',
        line
      );
    }
    meta.section = word;
  }

  if (raw.expectError) {
    const { value, line } = raw.expectError;
    if (value !== 'true' && value !== 'false') {
      throw new ExampleFormatError(file, '`expectError` must be `true` or `false`', line);
    }
    if (value === 'true') meta.expectError = true;
  }

  if (raw.draft) {
    const { value, line } = raw.draft;
    if (value !== 'true' && value !== 'false') {
      throw new ExampleFormatError(file, '`draft` must be `true` or `false`', line);
    }
    if (value === 'true') meta.draft = true;
  }

  // Every key written as one string, unquoted, for a caller with keys of
  // its own (a guide page's `kind` and `summary`).
  const strings: Record<string, FrontmatterString> = {};
  for (const [key, { value, line }] of Object.entries(raw)) {
    if (!Array.isArray(value)) strings[key] = { value: unquote(value), line };
  }
  // And every key written as a block list of `- item` lines.
  const lists: Record<string, string[]> = {};
  for (const [key, { value }] of Object.entries(raw)) if (Array.isArray(value)) lists[key] = value;

  return { meta, bodyStart: end + 1, strings, lists };
}

/** A frontmatter key's value as written (unquoted), and its 1-based line. */
export interface FrontmatterString {
  value: string;
  line: number;
}

/** A key written as a `[a, b]` flow list or a block list of `- item` lines. */
function readList(
  file: string,
  written: { value: string | string[]; line: number },
  message: string
): string[] {
  const { value, line } = written;
  if (Array.isArray(value)) return value;
  if (/^\[.*\]$/.test(value)) {
    return value
      .slice(1, -1)
      .split(',')
      .map(s => unquote(s.trim()))
      .filter(s => s !== '');
  }
  throw new ExampleFormatError(file, message, line);
}

const KNOWN_KEYS = {
  title: true,
  tags: true,
  order: true,
  section: true,
  see: true,
  expectError: true,
} as const;

/** A gallery example's keys: its title is in its first note. */
const GALLERY_KEYS = {
  tags: true,
  order: true,
  section: true,
  see: true,
  expectError: true,
  draft: true,
} as const;

function unquote(s: string): string {
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  return s;
}

// --- the json block ------------------------------------------------------

export interface Block {
  /** Index of the opening fence line. */
  open: number;
  /** Index of the closing fence line. */
  close: number;
  /** The info string after the language word, trimmed: `id=sine-wave expectError`. */
  attributes: string;
}

/**
 * Find the fenced blocks whose info string is `json` or `js`. Only
 * `js` runs: a block marked `javascript` (or anything else) is prose,
 * which is how an example shows code it does not run. Fences are tracked CommonMark-style (``` or ~~~,
 * closed by the same character at least as long), so a fence shown
 * *inside* another fenced block — say, a markdown snippet in the
 * prose — is not counted.
 */
export function findBlocks(
  file: string,
  lines: string[],
  start: number
): { json: Block[]; js: Block[] } {
  const found = { json: [] as Block[], js: [] as Block[] };
  let i = start;
  while (i < lines.length) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]);
    if (!open) {
      i++;
      continue;
    }
    const fence = open[1];
    const info = open[2].toLowerCase();
    const kind = info === 'json' ? 'json' : info === 'js' ? 'js' : null;
    const closeRe = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !closeRe.test(lines[j])) j++;
    if (kind) {
      if (j >= lines.length) {
        throw new ExampleFormatError(file, `the \`${kind}\` block is never closed`, i + 1);
      }
      found[kind].push({ open: i, close: j, attributes: lines[i].slice(open[0].length).trim() });
    }
    i = j + 1;
  }
  return found;
}

/**
 * The fenced blocks whose language is `language`, in order (ticket 2865):
 * a blog post's `plot` figures. A fence inside another block is that
 * block's text, as in `findBlocks`.
 */
export function findFenced(
  file: string,
  lines: string[],
  start: number,
  language: string
): Block[] {
  const found: Block[] = [];
  let i = start;
  while (i < lines.length) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]);
    if (!open) {
      i++;
      continue;
    }
    const fence = open[1];
    const closeRe = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !closeRe.test(lines[j])) j++;
    if (open[2].toLowerCase() === language) {
      if (j >= lines.length) {
        throw new ExampleFormatError(file, `the \`${language}\` block is never closed`, i + 1);
      }
      found.push({ open: i, close: j, attributes: lines[i].slice(open[0].length).trim() });
    }
    i = j + 1;
  }
  return found;
}

/** The one block of `kind`; zero is an error only when `required`. */
function single(file: string, blocks: Block[], kind: string, required: boolean): Block | null {
  if (blocks.length === 0) {
    if (!required) return null;
    throw new ExampleFormatError(
      file,
      'no ```json block: an example needs exactly one, holding the plot definition'
    );
  }
  if (blocks.length > 1) {
    const at = blocks.map(b => b.open + 1).join(', ');
    throw new ExampleFormatError(
      file,
      `${blocks.length} \`${kind}\` blocks (at lines ${at}); an example ${
        required ? 'needs exactly one' : 'may have at most one'
      }`,
      blocks[1].open + 1
    );
  }
  return blocks[0];
}

// --- the js block --------------------------------------------------------

/** The module a `js` block imports from: the plot, by the name readers load it (ticket 2873). */
export const SCRIPT_MODULE = 'versiera';

/**
 * Split a `js` block into its leading imports and its body. Only
 * single-line named imports from `versiera` are allowed — the page
 * binds them from that module, so anything else could not run.
 */
function parseScript(file: string, lines: string[], block: Block): ExampleScript {
  const content = lines.slice(block.open + 1, block.close);
  const text = content.join('\n');
  if (text.trim() === '') {
    throw new ExampleFormatError(file, 'the `js` block is empty', block.open + 1);
  }
  const imports: ExampleScript['imports'] = [];
  let k = 0;
  for (; k < content.length; k++) {
    const line = content[k];
    if (/^\s*(\/\/.*)?$/.test(line)) continue;
    if (!/^\s*import\b/.test(line)) break;
    const lineNo = block.open + 2 + k;
    const m = /^\s*import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2\s*;?\s*$/.exec(line);
    if (!m) {
      throw new ExampleFormatError(
        file,
        `a \`js\` block may only use single-line named imports, \`import { a, b } from '${SCRIPT_MODULE}'\``,
        lineNo
      );
    }
    if (m[3] !== SCRIPT_MODULE) {
      throw new ExampleFormatError(
        file,
        `a \`js\` block may only import from \`${SCRIPT_MODULE}\`, not \`${m[3]}\``,
        lineNo
      );
    }
    for (const spec of m[1].split(',')) {
      const s = spec.trim();
      if (s === '') continue;
      const named = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(s);
      if (!named) {
        throw new ExampleFormatError(file, `cannot read import \`${s}\``, lineNo);
      }
      const local = named[2] ?? named[1];
      imports.push([named[1], local]);
    }
  }
  if (content.slice(k).some(l => /^\s*import\s*[{*\w'"]/.test(l))) {
    throw new ExampleFormatError(
      file,
      'imports must come first in a `js` block',
      block.open + 2 + k + content.slice(k).findIndex(l => /^\s*import\s*[{*\w'"]/.test(l))
    );
  }
  return { text, imports, body: content.slice(k).join('\n'), line: block.open + 2 };
}

/**
 * Parse the block's contents, mapping a JSON syntax error back to a
 * line of the file. Engines differ in what they report: recent V8
 * gives `(line L column C)`, older V8 only `at position N`, others
 * nothing — in which case the error points at the block's first line.
 */
export function parseJson(
  file: string,
  lines: string[],
  block: Block,
  /** The block's language, for the message about an empty one. */
  language = 'json'
): { definition: unknown; definitionText: string } {
  const firstContentLine = block.open + 2; // 1-based file line of the block's first line
  const json = lines.slice(block.open + 1, block.close).join('\n');
  if (json.trim() === '') {
    throw new ExampleFormatError(file, `the \`${language}\` block is empty`, block.open + 1);
  }
  try {
    return { definition: JSON.parse(json), definitionText: json };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    let offset = 0;
    const lc = /line (\d+) column \d+/.exec(message);
    const pos = /position (\d+)/.exec(message);
    if (lc) {
      offset = Number(lc[1]) - 1;
    } else if (pos) {
      offset = json.slice(0, Number(pos[1])).split('\n').length - 1;
    } else if (/end of (JSON )?input|unexpected end/i.test(message)) {
      offset = Math.max(0, block.close - block.open - 2);
    }
    throw new ExampleFormatError(file, `invalid JSON: ${message}`, firstContentLine + offset);
  }
}

export function trimBlankLines(lines: string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') a++;
  while (b > a && lines[b - 1].trim() === '') b--;
  return lines.slice(a, b).join('\n');
}
