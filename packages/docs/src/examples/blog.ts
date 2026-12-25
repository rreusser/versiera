/**
 * Blog posts (ticket 2804): `blog/<date>-<slug>.md`, a `# title` and then
 * markdown. Pure, so the docs test reads the files the way the site does.
 * The format is documented in `blog/README.md`.
 */
import {
  ExampleFormatError,
  findFenced,
  parseJson,
  slugFromFile,
  splitLines,
  trimBlankLines,
} from './load.js';
import { lastParagraph, parseAttributes, type GuideFigure, type GuidePart } from './guide.js';
import { clip, plainText } from './page-meta.js';

export interface BlogPost {
  /** The file's name and the post's address: `2026-12-23-drawing-a-field`. */
  slug: string;
  /** `2026-12-23`. */
  date: string;
  title: string;
  /** The first paragraph as plain text, for the index and a link preview. */
  summary: string;
  /** Markdown: everything after the title. */
  body: string;
  /** The body in order: prose, and a figure for each `plot` block (ticket 2865). */
  parts: GuidePart[];
  /** The figures, in order (the same objects as in `parts`). */
  figures: GuideFigure[];
}

/** The language of a fenced block that is a live plot. */
export const FIGURE_LANGUAGE = 'plot';

/** A post's body as prose and figures. */
function postParts(
  file: string,
  slug: string,
  title: string,
  lines: string[]
): { parts: GuidePart[]; figures: GuideFigure[] } {
  const parts: GuidePart[] = [];
  const figures: GuideFigure[] = [];
  const seen = new Set<string>();
  let from = 0;
  for (const block of findFenced(file, lines, 0, FIGURE_LANGUAGE)) {
    const line = block.open + 1;
    const number = figures.length + 1;
    const { id, expectError, size, show } = parseAttributes(
      file,
      block.attributes,
      line,
      `${slug}-${number}`
    );
    if (seen.has(id)) throw new ExampleFormatError(file, `figure id \`${id}\` is used twice`, line);
    seen.add(id);
    const before = trimBlankLines(lines.slice(from, block.open));
    if (before !== '') parts.push({ kind: 'prose', markdown: before });
    const figure: GuideFigure = {
      slug: id,
      meta: { title: `${title}, figure ${number}`, tags: [] },
      prose: lastParagraph(before),
      ...parseJson(file, lines, block, FIGURE_LANGUAGE),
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
  return { parts, figures };
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2026-12-23` → `December 23, 2026`: the date as written, in no time zone. */
export function longDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** Whether `date` is a day of the calendar: not `2026-02-30`. */
function isDay(date: string): boolean {
  const at = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date);
}

/** Read a post; throws `ExampleFormatError` naming the file. */
export function loadBlogPost(file: string, text: string): BlogPost {
  const slug = slugFromFile(file);
  const name = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(slug);
  if (!name || !isDay(name[1])) {
    throw new ExampleFormatError(
      file,
      "a post's file is named by its date and slug: `2026-12-23-my-post.md`"
    );
  }
  const lines = splitLines(text);
  const first = lines.findIndex(l => l.trim() !== '');
  const heading = /^#\s+(.+?)\s*$/.exec(lines[first] ?? '');
  if (!heading) {
    throw new ExampleFormatError(
      file,
      'a post starts with its title, `# …`',
      Math.max(first, 0) + 1
    );
  }
  const bodyLines = lines.slice(first + 1);
  const body = bodyLines.join('\n').trim();
  const paragraph = body.split(/\n\s*\n/)[0];
  if (paragraph === '' || /^(#{1,6}\s|```|~~~|\$\$|\||<|!\[|[-*+]\s|\d+\.\s)/.test(paragraph)) {
    throw new ExampleFormatError(
      file,
      'a post opens with a paragraph under its title: it is the summary on /blog'
    );
  }
  const title = plainText(heading[1]);
  // Line numbers in a figure's error count from the title's line.
  const padded = [...lines.slice(0, first + 1).map(() => ''), ...bodyLines];
  return {
    slug,
    date: name[1],
    title,
    summary: clip(plainText(paragraph)),
    body,
    ...postParts(file, slug, title, padded),
  };
}

/** Newest first; two of one day by slug. */
export function sortPosts(posts: readonly BlogPost[]): BlogPost[] {
  return [...posts].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}
