/**
 * Gallery index (ticket 0024): every example as its picture and title, in
 * sections (ticket 2140). The picture is a thumbnail of the plot in the
 * site's theme (ticket 0571). A tag in the URL (`/?tag=2d`) still filters
 * the list, though the page no longer offers the tags. Above them, one line on
 * what Versiera does and three ways into the documentation (ticket 2125).
 */
import { firstNote, type Example } from '../examples/load.js';
import { THUMBNAIL, THUMBNAIL_THEMES, type ThumbnailUrls } from '../examples/thumbnails.js';
import { exampleHref } from './routes.js';
import { typeset } from '../markdown.js';

/** By `order` (examples without one last), then title. */
export function sortExamples(examples: readonly Example[]): Example[] {
  return [...examples].sort(
    (a, b) =>
      (a.meta.order ?? Infinity) - (b.meta.order ?? Infinity) ||
      a.meta.title.localeCompare(b.meta.title)
  );
}

/** Math symbols, kept as written in a title: Jacobi's `sn`, the `j`-invariant. */
const SYMBOL_WORDS = new Map([
  ['sn', 'sn'],
  ['j-invariant', 'j-Invariant'],
]);

/** Lowercase in a title unless first, last or after a colon. */
const MINOR_WORDS = new Set(
  'a an the and but or nor for as at by in of on to via vs from into with van der von'.split(' ')
);

/**
 * A sentence-case title in title case, for the gallery's cards: each word
 * capitalized (each part of a hyphenated one too) but the minor words and
 * name particles (`van der Pol`). Nothing is lowercased: `WGSL` stays.
 */
export function titleCase(title: string): string {
  const words = title.split(' ');
  return words
    .map((word, i) => {
      const edge = i === 0 || i === words.length - 1 || /:$/.test(words[i - 1] ?? '');
      if (!edge && MINOR_WORDS.has(word)) return word;
      const symbol = SYMBOL_WORDS.get(word);
      if (symbol) return symbol;
      return word.replace(/(^|-)(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
    })
    .join(' ');
}

/**
 * The gallery's sections (ticket 2140), in page order. An example names
 * one by `id` in its frontmatter (`section: waves`).
 */
export const GALLERY_SECTIONS = [
  { id: 'covers', title: 'Cover art' },
  { id: 'geometry', title: 'Curves and geometry' },
  { id: 'waves', title: 'Waves' },
  { id: 'physics', title: 'Motion and fields' },
  { id: 'complex', title: 'The complex plane' },
  { id: 'mad-science', title: 'Mad science' },
  { id: 'adversarial', title: 'Adversarial' },
] as const;

/** The heading for examples whose section is missing or not in the list. */
export const OTHER_SECTION = { id: 'more', title: 'More' } as const;

/** One section of the gallery and the examples it shows, sorted. */
export interface GallerySection {
  id: string;
  title: string;
  examples: Example[];
}

/**
 * `examples` by section, in `GALLERY_SECTIONS` order, each sorted by
 * `sortExamples`. A section with no example is left out. An example
 * with no section, or one not in the list, goes under `OTHER_SECTION`,
 * last, so the page never hides it.
 */
export function groupBySection(examples: readonly Example[]): GallerySection[] {
  const known = new Set<string>(GALLERY_SECTIONS.map(s => s.id));
  const sorted = sortExamples(examples);
  const groups: GallerySection[] = GALLERY_SECTIONS.map(s => ({
    ...s,
    examples: sorted.filter(e => e.meta.section === s.id),
  }));
  groups.push({
    ...OTHER_SECTION,
    examples: sorted.filter(e => e.meta.section === undefined || !known.has(e.meta.section)),
  });
  return groups.filter(g => g.examples.length > 0);
}

/** The most examples a guide page lists under "Seen in" (ticket 2125). */
export const SEEN_IN_MAX = 3;

/** The most guide pages an example's `see` names (ticket 2125). */
export const SEE_MAX = 3;

/**
 * The gallery examples whose `see` names the guide page `slug`, by
 * `order`, at most `SEEN_IN_MAX`: a page's "Seen in" (ticket 2125).
 */
export function seenIn(slug: string, examples: readonly Example[]): Example[] {
  return sortExamples(examples.filter(e => e.meta.see?.includes(slug))).slice(0, SEEN_IN_MAX);
}

/**
 * What is wrong with an example's `see` (ticket 2125), one message each,
 * naming the file and the slug: a slug that is not a guide page, one
 * named twice, or more than `SEE_MAX`.
 */
export function seeProblems(
  file: string,
  example: Example,
  guidePages: ReadonlySet<string>
): string[] {
  const see = example.meta.see ?? [];
  const out: string[] = [];
  see.forEach((slug, i) => {
    if (!guidePages.has(slug))
      out.push(`${file}: \`see\` names \`${slug}\`, which is not a guide page`);
    else if (see.indexOf(slug) !== i) out.push(`${file}: \`see\` names \`${slug}\` twice`);
  });
  if (see.length > SEE_MAX) {
    out.push(`${file}: \`see\` names ${see.length} pages; an example names at most ${SEE_MAX}`);
  }
  return out;
}

/** Every tag used, alphabetically. */
export function allTags(examples: readonly Example[]): string[] {
  return [...new Set(examples.flatMap(e => e.meta.tags))].sort();
}

export function filterByTag(examples: readonly Example[], tag: string | null): Example[] {
  return tag === null ? [...examples] : examples.filter(e => e.meta.tags.includes(tag));
}

/**
 * The first paragraph of markdown, for a gallery card: the text up to
 * the first blank line, skipping headings and code.
 */
export function excerpt(prose: string): string {
  for (const block of prose.split(/\n\s*\n/)) {
    const text = block.trim();
    if (text && !/^(#|```|\||<|>|[-*] )/.test(text)) return text.replace(/\s*\n\s*/g, ' ');
  }
  return '';
}

/**
 * What a gallery card says under the title: the first paragraph of the
 * example's first note cell (ticket 1421: an example's prose is note
 * cells in its definition), or of its prose if it has any.
 */
export function summary(ex: Example): string {
  if (ex.prose) return excerpt(ex.prose);
  return excerpt(firstNote(ex.definition) ?? '');
}

export function renderGallery(
  el: HTMLElement,
  examples: readonly Example[],
  tag: string | null,
  loadErrors: readonly Error[] = [],
  thumbnails: ThumbnailUrls = new Map()
): void {
  const doc = el.ownerDocument;
  const h = <K extends keyof HTMLElementTagNameMap>(name: K, text?: string, cls?: string) => {
    const node = doc.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const link = (href: string, text: string, cls?: string) => {
    const a = h('a', text, cls);
    a.href = href;
    return a;
  };

  // The pictures are the page: no heading or line above them.
  el.replaceChildren();

  const shown = filterByTag(examples, tag);
  const lists: HTMLElement[] = [];
  for (const group of groupBySection(shown)) {
    const section = h('section', undefined, 'gallery-section');
    const heading = h('h2', group.title);
    heading.id = `section-${group.id}`;
    section.setAttribute('aria-labelledby', heading.id);
    const list = h('ul', undefined, 'gallery');
    for (const ex of group.examples) list.append(cardItem(ex));
    section.append(heading, list);
    el.append(section);
    lists.push(list);
  }

  // A picture and its title, nothing else: the picture is what a reader
  // scans for, and the whole figure is the link.
  function cardItem(ex: Example): HTMLElement {
    const item = h('li');
    const a = link(exampleHref(ex.slug), '', 'card');
    a.append(thumbnailFrame(doc, ex, thumbnails), h('span', titleCase(ex.meta.title), 'title'));
    item.append(a);
    return item;
  }
  if (shown.length === 0) el.append(h('p', `No examples tagged “${tag}”.`));
  for (const list of lists) void typeset(list);

  for (const e of loadErrors) el.append(h('p', e.message, 'diagnostic'));
}

/**
 * An example's thumbnail: one image per theme; the stylesheet shows the
 * one for the site's theme, and a lazy image that is not shown is never
 * fetched. Without a thumbnail (a new example before `npm run
 * thumbnails`) the frame stays empty, the same size, so a grid keeps its
 * rows. The gallery's cards and a guide page's "Seen in" (ticket 2125)
 * share it.
 */
export function thumbnailFrame(doc: Document, ex: Example, thumbnails: ThumbnailUrls): HTMLElement {
  const frame = doc.createElement('div');
  frame.className = 'thumb';
  const urls = thumbnails.get(ex.slug);
  for (const theme of THUMBNAIL_THEMES) {
    const src = urls?.[theme];
    if (!src) continue;
    const img = doc.createElement('img');
    img.className = `thumb-${theme}`;
    img.src = src;
    img.alt = `Plot: ${ex.meta.title}`;
    img.width = THUMBNAIL.width;
    img.height = THUMBNAIL.height;
    img.loading = 'lazy';
    img.decoding = 'async';
    frame.append(img);
  }
  // Only where drafts are shown (ticket 2808): a built site has none.
  if (ex.meta.draft) {
    const badge = doc.createElement('span');
    badge.className = 'draft-badge';
    badge.textContent = 'Draft';
    frame.append(badge);
  }
  return frame;
}
