/**
 * Every entry of the docs corpus, from every home (D23 A2 G3, tickets
 * 0832, 0833). Node only.
 *
 * The corpus has three homes that share one namespace of slugs (G2):
 * the gallery (`examples/`), the guide's figures (`guide/`, many per
 * page) and the test fixtures (`fixtures/`). Every test that reads the
 * corpus reads it through `corpusFiles()`, so moving a definition
 * between homes never drops it from a test. Only the gallery's own
 * concerns (thumbnails, ticket 0571) read `examples/` alone.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExample, slugFromFile, type Example } from '../src/examples/load.js';
import { loadGuidePage, type GuidePage } from '../src/examples/guide.js';

const DOCS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Where a corpus entry lives. */
export type CorpusHome = 'examples' | 'guide' | 'fixtures';

/** Each home's directory, in the order slugs are resolved (examples first). */
export const CORPUS_HOMES: Readonly<Record<CorpusHome, string>> = {
  examples: join(DOCS_DIR, 'examples'),
  guide: join(DOCS_DIR, 'guide'),
  fixtures: join(DOCS_DIR, 'fixtures'),
};

export interface CorpusFile {
  /** The definition's slug: an example's or fixture's file name, a figure's `id`. */
  slug: string;
  home: CorpusHome;
  /** The file name, `sine-wave.md`; for a figure, its page's, `diagnostics.md`. */
  file: string;
  /** The absolute path. */
  path: string;
  /** The file's contents; for a figure, its whole page. */
  text: string;
  /** For test names and messages: `examples/sine-wave.md`, `guide/iterate.md#orbit-spiral`. */
  label: string;
  /** The definition as an `Example`. Throws `ExampleFormatError` for a malformed file. */
  load(): Example;
}

/** The markdown files of one directory, README excluded, sorted by name. */
function markdownFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .sort();
}

/**
 * One guide page's entries: one per figure. A page that does not load
 * is one entry, slugged `guide/<page>` (no definition's slug has a `/`),
 * whose `load()` throws the page's error, so the tests that load it fail
 * with its `file:line:` and the others still run.
 */
function guideEntries(dir: string, file: string): CorpusFile[] {
  const path = join(dir, file);
  const text = readFileSync(path, 'utf8');
  const named = `guide/${file}`;
  let page: GuidePage;
  try {
    page = loadGuidePage(named, text);
  } catch (e) {
    const slug = `guide/${slugFromFile(file)}`;
    const load = (): Example => {
      throw e;
    };
    return [{ slug, home: 'guide', file, path, text, label: named, load }];
  }
  return page.figures.map(figure => ({
    slug: figure.slug,
    home: 'guide' as const,
    file,
    path,
    text,
    label: `${named}#${figure.slug}`,
    load: () => figure,
  }));
}

/** `a.md` before `a-b.md`, as the file names sort, for a figure as if it were a file. */
const sortKey = (f: CorpusFile) => `${f.slug}.md`;

/**
 * Every corpus entry, sorted by slug as file names sort, across homes,
 * so a test's case order does not change when a definition moves.
 * Throws when two homes hold the same slug: a slug names one definition
 * everywhere (`/examples/<slug>`, `cases.json`, the baselines). `homes`
 * maps each home to its directory; tests pass others.
 */
export function corpusFiles(
  homes: Partial<Record<CorpusHome, string>> = CORPUS_HOMES
): CorpusFile[] {
  const out: CorpusFile[] = [];
  const seen = new Map<string, string>();
  for (const [home, dir] of Object.entries(homes) as Array<[CorpusHome, string]>) {
    for (const file of markdownFiles(dir)) {
      const entries: CorpusFile[] =
        home === 'guide' ? guideEntries(dir, file) : [plainEntry(home, dir, file)];
      for (const entry of entries) {
        const other = seen.get(entry.slug);
        if (other) {
          throw new Error(`corpus: "${entry.slug}" is in both ${other} and ${entry.label}`);
        }
        seen.set(entry.slug, entry.label);
        out.push(entry);
      }
    }
  }
  return out.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
}

/** An example or a fixture: one file, one definition. */
function plainEntry(home: CorpusHome, dir: string, file: string): CorpusFile {
  const path = join(dir, file);
  const text = readFileSync(path, 'utf8');
  const label = `${home}/${file}`;
  return {
    slug: slugFromFile(file),
    home,
    file,
    path,
    text,
    label,
    // A gallery example's prose is note cells (ticket 1421); a fixture keeps its prose.
    load: () => loadExample(label, text, { prose: home !== 'examples' }),
  };
}

/** The corpus entry named `slug`, from whichever home holds it. */
export function corpusFile(slug: string): CorpusFile {
  const found = corpusFiles().find(f => f.slug === slug);
  if (!found) throw new Error(`corpus: no file named "${slug}" in any home`);
  return found;
}

/** Each guide page that loads, with its label (`guide/diagnostics.md`), sorted by file name. */
export function guidePageFiles(
  dir: string = CORPUS_HOMES.guide
): Array<{ file: string; path: string; label: string; page: GuidePage }> {
  return markdownFiles(dir).flatMap(file => {
    const path = join(dir, file);
    const label = `guide/${file}`;
    try {
      return [{ file, path, label, page: loadGuidePage(label, readFileSync(path, 'utf8')) }];
    } catch {
      return []; // a malformed page fails the corpus test, under its own name
    }
  });
}
