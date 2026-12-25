/**
 * Guide page loader (D23 amendment A2 G1, ticket 0833).
 *
 * A guide page is one markdown file in `guide/`:
 *
 *     ---
 *     title: When a cell is wrong
 *     kind: explanation
 *     summary: Why one wrong cell never blanks a plot, and how a problem is reported
 *     order: 20
 *     ---
 *
 *     Prose, in markdown.
 *
 *     ```json id=sine-wave expectError
 *     { "cells": [{ "value": "y = cos(xx)" }] }
 *     ```
 *
 *     More prose, more figures.
 *
 * Each `json` block is a *figure*: a live plot on the page. Its info
 * string names it, `id=<slug>`, in the one namespace of slugs the
 * examples and fixtures share (G2), and may add `expectError` for a
 * figure that shows an error, `size=small|medium|large` for its plot
 * (`medium` by default) and `show=cells|json` for the editor's face it
 * opens on (`cells` by default; ticket 2111). A page has no `js` block.
 * `%LIBRARY_URL%` and `%LIBRARY_VERSION%` anywhere on a page are where a
 * reader's page loads the library from (`withLibraryUrl`).
 *
 * `loadGuidePage(file, text)` returns the page's prose split around its
 * figures, and each figure as an `Example`, so everything that reads an
 * example (the headless corpus test, the image test, the example page at
 * `/examples/<id>`) reads a figure the same way. Pure, like
 * `loadExample`; the format is documented in `guide/README.md`.
 */
import {
  ExampleFormatError,
  findBlocks,
  parseFrontmatter,
  parseJson,
  slugFromFile,
  splitLines,
  trimBlankLines,
  type Example,
  type FrontmatterString,
} from './load.js';
import { withLibraryUrl } from '../guides/library-url.js';

/**
 * The four kinds of page (D23 G8), in the order the index shows them.
 * A page is one of them and says only what its kind says.
 */
export const GUIDE_KINDS = ['tutorial', 'how-to', 'explanation', 'reference'] as const;
export type GuideKind = (typeof GUIDE_KINDS)[number];

/**
 * What a page is about, in the order the sidebar and the index show
 * them (ticket 2740). A reader looks for a subject, not a kind of page,
 * so the pages are grouped by topic; `kind` still says what a page may
 * say (D23 G8).
 */
export const GUIDE_TOPICS = [
  'start',
  'drawing',
  'color',
  'motion',
  'sharing',
  'reference',
] as const;
export type GuideTopic = (typeof GUIDE_TOPICS)[number];

/** The longest `label`, in characters: one line of the sidebar. */
export const LABEL_MAX = 18;

/** The longest `summary`, in characters: one line of the index. */
export const SUMMARY_MAX = 140;

/** Frontmatter of a guide page. */
export interface GuideMeta {
  /** Required, non-empty. */
  title: string;
  /** Required: which of the four kinds the page is. */
  kind: GuideKind;
  /** Required: the group of the sidebar and the index the page is in. */
  topic: GuideTopic;
  /**
   * Required: the page's name in the sidebar, a word or two, at most
   * `LABEL_MAX` characters ("Points", not "Plot points and make them
   * draggable").
   */
  label: string;
  /**
   * Required: one sentence of plain text, at most `SUMMARY_MAX`
   * characters, saying what the reader gets from the page.
   */
  summary: string;
  /** Sort key within the page's topic; lower comes first. */
  order?: number;
  /**
   * `unlisted: true`: the page is kept and its address still opens, but
   * the sidebar and the index leave it out, for a page about something
   * that is not ready.
   */
  unlisted?: true;
}

/**
 * How big a figure's plot is (ticket 2111): `small` and `medium` beside
 * the editor, `large` under it at the column's width, and `tall` a fixed
 * height at any width, for a figure that is a list (ticket 2810).
 */
export const FIGURE_SIZES = ['small', 'medium', 'large', 'tall'] as const;
export type FigureSize = (typeof FIGURE_SIZES)[number];

/** Which face of the editor a figure opens on (D23 G9, ticket 2111). */
export const FIGURE_FACES = ['cells', 'json'] as const;
export type FigureFace = (typeof FIGURE_FACES)[number];

/** One figure of a guide page: an example whose slug is the figure's `id`. */
export interface GuideFigure extends Example {
  /** The slug of the page it is on. */
  page: string;
  /** 1-based position on the page. */
  number: number;
  /** `size=`, `medium` when not written. */
  size: FigureSize;
  /** `show=`, `cells` when not written. */
  show: FigureFace;
}

/** The page's body, in order: prose and figures. */
export type GuidePart =
  | { kind: 'prose'; markdown: string }
  | { kind: 'figure'; figure: GuideFigure };

/** A parsed guide page. */
export interface GuidePage {
  /** File name without directories or the `.md` extension. */
  slug: string;
  meta: GuideMeta;
  parts: GuidePart[];
  /** The figures, in page order (the same objects as in `parts`). */
  figures: GuideFigure[];
}

const GUIDE_KEYS = {
  title: true,
  kind: true,
  topic: true,
  label: true,
  summary: true,
  order: true,
  unlisted: true,
} as const;

/** A figure id: a slug, as a file name would give one. */
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Parse a guide page.
 *
 * @param file - the file's path or name; used for the slug and in
 *   error messages.
 * @param text - the file's contents.
 * @throws ExampleFormatError on any format problem, with the line.
 */
export function loadGuidePage(file: string, text: string): GuidePage {
  const lines = splitLines(withLibraryUrl(text));
  const { meta: raw, bodyStart, strings } = parseFrontmatter(file, lines, GUIDE_KEYS);
  const meta: GuideMeta = {
    title: raw.title,
    kind: readKind(file, strings.kind),
    topic: readTopic(file, strings.topic),
    label: readLabel(file, strings.label),
    summary: readSummary(file, strings.summary),
  };
  if (raw.order !== undefined) meta.order = raw.order;
  if (strings.unlisted !== undefined) {
    if (strings.unlisted.value !== 'true') {
      throw new ExampleFormatError(file, '`unlisted` is `true` or left out', strings.unlisted.line);
    }
    meta.unlisted = true;
  }
  const slug = slugFromFile(file);

  const blocks = findBlocks(file, lines, bodyStart);
  if (blocks.js.length > 0) {
    throw new ExampleFormatError(
      file,
      'a guide page has no `js` block (a figure is a definition only)',
      blocks.js[0].open + 1
    );
  }

  const parts: GuidePart[] = [];
  const figures: GuideFigure[] = [];
  const seen = new Map<string, number>();
  let from = bodyStart;
  for (const block of blocks.json) {
    const line = block.open + 1;
    const { id, expectError, size, show } = parseAttributes(file, block.attributes, line);
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      throw new ExampleFormatError(
        file,
        `figure id \`${id}\` is used twice (first at line ${earlier})`,
        line
      );
    }
    seen.set(id, line);

    const before = trimBlankLines(lines.slice(from, block.open));
    if (before !== '') parts.push({ kind: 'prose', markdown: before });
    const { definition, definitionText } = parseJson(file, lines, block);
    const number = figures.length + 1;
    const figure: GuideFigure = {
      slug: id,
      meta: { title: `${meta.title}, figure ${number}`, tags: [] },
      prose: lastParagraph(before),
      definition,
      definitionText,
      page: slug,
      number,
      size,
      show,
    };
    if (expectError) figure.meta.expectError = true;
    figures.push(figure);
    parts.push({ kind: 'figure', figure });
    from = block.close + 1;
  }
  const after = trimBlankLines(lines.slice(from));
  if (after !== '') parts.push({ kind: 'prose', markdown: after });

  return { slug, meta, parts, figures };
}

/** `kind`: required, one of the four. */
function readKind(file: string, written: FrontmatterString | undefined): GuideKind {
  const kinds = GUIDE_KINDS.map(k => `\`${k}\``).join(', ');
  if (written === undefined) {
    throw new ExampleFormatError(
      file,
      `frontmatter is missing \`kind\`: add \`kind: <kind>\`, one of ${kinds}`,
      1
    );
  }
  const kind = GUIDE_KINDS.find(k => k === written.value);
  if (kind === undefined) {
    throw new ExampleFormatError(
      file,
      `\`kind\` is \`${written.value}\`: it must be one of ${kinds}`,
      written.line
    );
  }
  return kind;
}

/** `summary`: required, one line of at most `SUMMARY_MAX` characters. */
function readTopic(file: string, written: FrontmatterString | undefined): GuideTopic {
  const topics = GUIDE_TOPICS.map(k => `\`${k}\``).join(', ');
  if (written === undefined) {
    throw new ExampleFormatError(
      file,
      `frontmatter is missing \`topic\`: add \`topic: <topic>\`, one of ${topics}`,
      1
    );
  }
  const topic = GUIDE_TOPICS.find(k => k === written.value);
  if (topic === undefined) {
    throw new ExampleFormatError(
      file,
      `\`topic\` is \`${written.value}\`: it must be one of ${topics}`,
      written.line
    );
  }
  return topic;
}

function readLabel(file: string, written: FrontmatterString | undefined): string {
  if (written === undefined || written.value === '') {
    throw new ExampleFormatError(
      file,
      'frontmatter is missing a non-empty `label`: add `label: <the page in a word or two>`',
      written?.line ?? 1
    );
  }
  const length = [...written.value].length;
  if (length > LABEL_MAX) {
    throw new ExampleFormatError(
      file,
      `\`label\` is ${length} characters: shorten it to ${LABEL_MAX} or fewer`,
      written.line
    );
  }
  return written.value;
}

function readSummary(file: string, written: FrontmatterString | undefined): string {
  if (written === undefined || written.value === '') {
    throw new ExampleFormatError(
      file,
      'frontmatter is missing a non-empty `summary`: add `summary: <one sentence saying what the reader gets>`',
      written?.line ?? 1
    );
  }
  const length = [...written.value].length;
  if (length > SUMMARY_MAX) {
    throw new ExampleFormatError(
      file,
      `\`summary\` is ${length} characters: shorten it to ${SUMMARY_MAX} or fewer`,
      written.line
    );
  }
  return written.value;
}

/**
 * `id=<slug>` (required), `expectError`, `size=` and `show=` (optional),
 * nothing else, each at most once.
 */
export function parseAttributes(
  file: string,
  attributes: string,
  line: number,
  /** The id of a figure that writes none; without it a figure needs one. */
  defaultId?: string
): { id: string; expectError: boolean; size: FigureSize; show: FigureFace } {
  if (defaultId !== undefined && !/(^|\s)id=/.test(attributes)) {
    attributes = `${attributes} id=${defaultId}`;
  }
  let id: string | null = null;
  let expectError = false;
  let size: FigureSize | null = null;
  let show: FigureFace | null = null;
  for (const word of attributes.split(/\s+/).filter(w => w !== '')) {
    const m = /^(id|size|show)=(.*)$/.exec(word);
    if (m?.[1] === 'id') {
      if (id !== null) throw new ExampleFormatError(file, 'a figure has one `id`', line);
      if (!ID.test(m[2])) {
        throw new ExampleFormatError(
          file,
          `figure id \`${m[2]}\` is not a slug (lowercase letters, digits and single hyphens)`,
          line
        );
      }
      id = m[2];
    } else if (m?.[1] === 'size') {
      if (size !== null) throw new ExampleFormatError(file, 'a figure has one `size`', line);
      size = oneOf(file, line, 'size', m[2], FIGURE_SIZES);
    } else if (m?.[1] === 'show') {
      if (show !== null) throw new ExampleFormatError(file, 'a figure has one `show`', line);
      show = oneOf(file, line, 'show', m[2], FIGURE_FACES);
    } else if (word === 'expectError') {
      expectError = true;
    } else {
      throw new ExampleFormatError(
        file,
        `unknown figure attribute \`${word}\` (expected \`id=<slug>\` and optionally \`expectError\`, \`size=<size>\` and \`show=<face>\`)`,
        line
      );
    }
  }
  if (id === null) {
    throw new ExampleFormatError(
      file,
      'a figure needs an id: write the fence as ```json id=<slug>',
      line
    );
  }
  return { id, expectError, size: size ?? 'medium', show: show ?? 'cells' };
}

/** `value` if it is one of `allowed`, else a load error that lists them. */
function oneOf<T extends string>(
  file: string,
  line: number,
  key: string,
  value: string,
  allowed: readonly T[]
): T {
  const found = allowed.find(a => a === value);
  if (found !== undefined) return found;
  const list = allowed.map(a => `\`${a}\``).join(', ');
  throw new ExampleFormatError(
    file,
    `figure \`${key}=${value}\`: \`${key}\` must be one of ${list}`,
    line
  );
}

/** The last paragraph of `markdown` that is not a heading, or `''`. */
export function lastParagraph(markdown: string): string {
  const paragraphs = markdown
    .split(/\n[ \t]*\n/)
    .map(p => p.trim())
    .filter(p => p !== '' && !p.startsWith('#'));
  return paragraphs.at(-1) ?? '';
}
