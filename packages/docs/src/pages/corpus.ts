/**
 * The example corpus, bundled by Vite (ticket 0024). Files that fail to
 * load are reported, not fatal, so one bad example can't blank the site.
 *
 * `examples` is the gallery (`examples/`), loaded with the page; a
 * production build leaves out the ones marked `draft` (ticket 2808,
 * `examples/drafts.ts`), at the `drafts` mark in the glob. The
 * guide's pages (`guide/`, ticket 0833) and the test fixtures
 * (`fixtures/`, ticket 0832) share the namespace of slugs (D23 A2 G2)
 * but load lazily, each as a chunk of its own: the guide when a guide
 * page or the functions page needs it (`loadGuide`), either when
 * `/examples/<slug>` names one of theirs (`findCorpusEntry`).
 */
import { loadExample, type Example } from '../examples/load.js';
import type { BlogPost } from '../examples/blog.js';
import type { GuidePage } from '../examples/guide.js';

const files = import.meta.glob(['../../examples/*.md', '!../../examples/README.md' /* drafts */], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const examples: Example[] = [];
export const loadErrors: Error[] = [];

for (const [path, text] of Object.entries(files)) {
  try {
    // A gallery example's prose is note cells in its definition (ticket 1421).
    examples.push(loadExample(path.replace(/^(\.\.\/)+/, ''), text, { prose: false }));
  } catch (e) {
    loadErrors.push(e instanceof Error ? e : new Error(String(e)));
  }
}

/** Where a corpus entry lives (D23 A2 G1). */
export type CorpusHome = 'examples' | 'guide' | 'fixtures';

export interface CorpusEntry {
  example: Example;
  home: CorpusHome;
  /** For a guide figure, the page it is on. */
  page?: GuidePage;
}

/**
 * The entry named `slug`: a gallery example first, then a guide figure,
 * then a fixture (loading those chunks on first use). `null` when no
 * home has it. Pages and fixtures that fail to load are logged once, as
 * examples' are.
 */
export async function findCorpusEntry(slug: string): Promise<CorpusEntry | null> {
  const example = examples.find(e => e.slug === slug);
  if (example) return { example, home: 'examples' };
  for (const page of await loadGuide()) {
    const figure = page.figures.find(f => f.slug === slug);
    if (figure) return { example: figure, home: 'guide', page };
  }
  const { fixtures } = await loadFixtures();
  const fixture = fixtures.find(e => e.slug === slug);
  return fixture ? { example: fixture, home: 'fixtures' } : null;
}

let fixturesModule: Promise<typeof import('./fixtures.js')> | null = null;
function loadFixtures(): Promise<typeof import('./fixtures.js')> {
  fixturesModule ??= import('./fixtures.js').then(m => {
    for (const e of m.fixtureErrors) console.error(e);
    return m;
  });
  return fixturesModule;
}

let blogModule: Promise<readonly BlogPost[]> | null = null;
/** The blog's posts, newest first, from their chunk (loaded on first use). */
export function loadBlog(): Promise<readonly BlogPost[]> {
  blogModule ??= import('./blog-posts.js').then(m => {
    for (const e of m.blogErrors) console.error(e);
    return m.blogPosts;
  });
  return blogModule;
}

let guideModule: Promise<GuidePage[]> | null = null;
/** The guide's pages, from their chunk (loaded on first use). */
export function loadGuide(): Promise<GuidePage[]> {
  guideModule ??= import('./guide-pages.js').then(m => {
    for (const e of m.guideErrors) console.error(e);
    return m.guidePages;
  });
  return guideModule;
}
