/**
 * Draft examples (ticket 2808): a gallery example whose frontmatter says
 * `draft: true` is kept, tested and shown by the dev server, and left out
 * of a production build. Node only, but for `isDraft` and `unlinkDrafts`.
 *
 * Leaving one out is a build step, not a filter in the page: Vite bundles
 * every file a glob names, so a draft filtered in the page would still
 * ship its text and its thumbnails.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Whether an example's source has `draft: true` in its frontmatter. */
export function isDraft(source: string): boolean {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? '';
  return /^draft\s*:\s*true\s*$/m.test(head);
}

/** The slugs of the drafts in `docsDir`'s `examples/`. */
export function draftSlugs(docsDir: string): Set<string> {
  const dir = join(docsDir, 'examples');
  return new Set(
    readdirSync(dir)
      .filter(f => f.endsWith('.md') && f !== 'README.md')
      .filter(f => isDraft(readFileSync(join(dir, f), 'utf8')))
      .map(f => f.slice(0, -'.md'.length))
  );
}

/** A markdown link to an example: its text (which may hold one level of brackets) and its slug. */
const EXAMPLE_LINK =
  /(?<!!)\[((?:[^[\]\\]|\\[\s\S]|\[[^[\]]*\])*)\]\(#?\/examples\/([\w-]+)\/?(?:[?#][^\s)]*)?\)/g;

/** `markdown` with each link to a draft replaced by the link's text. */
export function unlinkDrafts(markdown: string, drafts: ReadonlySet<string>): string {
  return markdown.replace(EXAMPLE_LINK, (link: string, text: string, slug: string) =>
    drafts.has(slug) ? text : link
  );
}

/** Where a module's glob takes the drafts' exclusions: written in its list of patterns. */
const MARK = '/* drafts */';

/** The modules that glob the gallery's files, and the pattern of one example's. */
const GLOBS: Readonly<Record<string, (slug: string) => string>> = {
  'src/pages/corpus.ts': slug => `../../examples/${slug}.md`,
  'src/pages/thumbnail-urls.ts': slug => `../../thumbnails/${slug}.*.webp`,
};

/** Whether this run leaves drafts out: a build does, the dev server does not, and `DOCS_DRAFTS` says otherwise. */
export function hidesDrafts(command: 'build' | 'serve'): boolean {
  const asked = process.env.DOCS_DRAFTS;
  if (asked === undefined || asked === '') return command === 'build';
  if (asked !== 'show' && asked !== 'hide') {
    throw new Error(`DOCS_DRAFTS is \`show\` or \`hide\`, not \`${asked}\``);
  }
  return asked === 'hide';
}

/**
 * The Vite plugin that leaves `drafts` out: the gallery's globs skip
 * their files, and the site's markdown loses its links to them.
 */
export function withoutDrafts(docsDir: string, drafts: ReadonlySet<string>): Plugin {
  const root = docsDir.replace(/\\/g, '/').replace(/\/?$/, '/');
  return {
    name: 'versiera-without-drafts',
    enforce: 'pre',
    load(id) {
      if (drafts.size === 0 || !id.startsWith(root) || !id.endsWith('.md?raw')) return null;
      const file = id.slice(0, -'?raw'.length);
      const text = unlinkDrafts(readFileSync(file, 'utf8'), drafts);
      return `export default ${JSON.stringify(text)}`;
    },
    transform(code, id) {
      const pattern = id.startsWith(root) ? GLOBS[id.slice(root.length)] : undefined;
      if (!pattern) return null;
      if (!code.includes(MARK)) this.error(`no \`${MARK}\` in its glob: drafts would ship`);
      const skipped = [...drafts].map(slug => `, '!${pattern(slug)}'`).join('');
      return { code: code.replace(MARK, () => skipped), map: null };
    },
  };
}
