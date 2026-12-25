/**
 * Docs site dev server and build (ticket 0020, ADR D23).
 *
 * Plain Vite, no UI framework. The site consumes `@versiera/core` and
 * `@versiera/plot` through their built `dist/` (workspace symlinks), the
 * way a downstream user would; `npm run dev` keeps those dists fresh
 * with `tsc -w` watchers.
 */
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, defineConfig, type Plugin } from 'vite';
import { draftSlugs, hidesDrafts, unlinkDrafts, withoutDrafts } from './src/examples/drafts.js';
import { definitionFile, formatDefinition, replaceDefinitionBlock } from './src/dev-save.js';
import { loadExample } from './src/examples/load.js';
import { loadBlogPost } from './src/examples/blog.js';
import { loadGuidePage } from './src/examples/guide.js';
import { parseHome } from './src/pages/home.js';
import {
  descriptionOf,
  previewTitle,
  siteUrl,
  withPageMeta,
  withTags,
  type PageMeta,
} from './src/examples/page-meta.js';
import { PREVIEW, parsePreviewFile } from './src/examples/thumbnails.js';
import { noticesPlugin } from '../../scripts/third-party-notices.mjs';

/** The docs package's folder, ending in `/`. */
const ROOT = fileURLToPath(new URL('./', import.meta.url));

/** Ticket 1231: the site's third-party notices, for its build and its worker's. */
const SITE_NOTICES = {
  name: 'the Versiera documentation site',
  banner: '/*! Versiera docs | MIT | third-party notices: THIRD_PARTY_NOTICES.txt */',
  intro: [
    'Versiera and this site are MIT-licensed (Copyright 2025 Ricky Reusser).',
    'The site includes the third-party code, data and fonts below, each',
    'under its own license; their notices are reproduced here as those',
    'licenses require.',
  ],
};

/**
 * The dev server's **Save to file** (ticket 2257): `POST
 * /__dev/save-definition` with `{ home, slug, page?, definition }` writes
 * the definition into the `json` block of the corpus file it came from.
 * `apply: 'serve'`: the build has no such route.
 */
function devSave(): Plugin {
  const root = fileURLToPath(new URL('./', import.meta.url));
  return {
    name: 'versiera-dev-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/save-definition', (req, res) => {
        const reply = (status: number, message: string) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(message);
        };
        if (req.method !== 'POST') return reply(405, 'POST only');
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => (body += chunk));
        req.on('end', () => {
          void (async () => {
            const { definition, ...source } = JSON.parse(body);
            const target = definitionFile(source);
            if (!target) return reply(400, `no corpus file for ${JSON.stringify(source)}`);
            const path = root + target.file;
            const before = await readFile(path, 'utf8');
            const after = replaceDefinitionBlock(before, target.id, formatDefinition(definition));
            if (after !== before) await writeFile(path, after);
            reply(200, after === before ? `${target.file} unchanged` : `Saved ${target.file}`);
          })().catch((e: unknown) => reply(500, e instanceof Error ? e.message : String(e)));
        });
      });
    },
  };
}

/**
 * Ticket 2513: the site's addresses are paths, and GitHub Pages serves a
 * path only where a file is. After the build, every route the corpus
 * names gets a copy of `index.html` at its path (`examples/<slug>/index.html`,
 * `guide/<page>/index.html`, the references), and `404.html` is one too,
 * so an address no file has (a language section, a page's query) still
 * loads the site, which reads the address and shows the page.
 */
function routePages(drafts: ReadonlySet<string>): Plugin {
  const root = ROOT;
  const slugs = async (dir: string): Promise<string[]> =>
    (await readdir(root + dir))
      .filter(f => f.endsWith('.md') && f !== 'README.md')
      .map(f => f.slice(0, -'.md'.length));
  let dist = root + 'dist/';
  let base = '/';
  return {
    name: 'versiera-route-pages',
    apply: 'build',
    configResolved(config) {
      dist = resolve(config.root, config.build.outDir) + '/';
      base = config.base;
    },
    async closeBundle() {
      const html = await readFile(dist + 'index.html', 'utf8');
      const guide = await slugs('guide/');
      const gallery = (await slugs('examples/')).filter(slug => !drafts.has(slug));
      // A guide figure opens at /examples/<id> too (`json id=<id>` blocks).
      const figures: string[] = [];
      for (const page of guide) {
        const text = await readFile(`${root}guide/${page}.md`, 'utf8');
        for (const m of text.matchAll(/^```json id=([\w-]+)/gm)) figures.push(m[1]);
      }
      const routes = [
        ...['functions', 'language', 'definition', 'api', 'display', 'guide'],
        // `editor`, `libraries` and `analysis` left the site (ticket 2740);
        // their copies of the page take an old link to where its matter went.
        ...['editor', 'libraries', 'analysis', 'gpu-check'],
        ...['examples', 'saved', 'privacy'],
        ...guide.map(p => `guide/${p}`),
        ...[...gallery, ...(await slugs('fixtures/')), ...figures].map(s => `examples/${s}`),
      ];
      for (const route of new Set(routes)) {
        await mkdir(`${dist}${route}`, { recursive: true });
        await writeFile(`${dist}${route}/index.html`, html);
      }
      await writeFile(dist + '404.html', html);

      // Ticket 2743: the front page and the guide as static HTML, drawn
      // by the site's own renderers (src/prerender.ts) through Vite's
      // SSR loader, so a reader sees the words before the script runs.
      const ssr = await createServer({
        configFile: false,
        root,
        base,
        // A dev server, so it would show drafts: it leaves out what the build does.
        plugins: [withoutDrafts(root, drafts)],
        logLevel: 'warn',
        appType: 'custom',
        server: { middlewareMode: true, hmr: false, ws: false },
        optimizeDeps: { noDiscovery: true, include: [] },
      });
      let drawnRoutes: string[] = [];
      try {
        const { prerender, prerenderRoutes } = (await ssr.ssrLoadModule(
          '/src/prerender.ts'
        )) as typeof import('./src/prerender.js');
        // The gallery's thumbnails as built: `<name>-<hash>.webp` in the assets.
        const thumbnailFiles: Record<string, string> = {};
        for (const file of await readdir(dist + 'assets/')) {
          const m = /^(.+\.(?:light|dark))-[\w-]{8}\.webp$/.exec(file);
          if (m) thumbnailFiles[`${m[1]}.webp`] = `${base}assets/${file}`;
        }
        drawnRoutes = prerenderRoutes();
        for (const route of drawnRoutes) {
          const page = await prerender(route, html, thumbnailFiles);
          if (page === null) throw new Error(`prerender: nothing drawn at ${route}`);
          const dir = route === '/' ? dist : `${dist}${route.slice(1)}/`;
          await mkdir(dir, { recursive: true });
          await writeFile(`${dir}index.html`, page);
        }
      } finally {
        await ssr.close();
      }

      // Ticket 2699: a gallery example's page names itself to a link
      // preview, which runs no script: its title, its first note's first
      // paragraph, and its preview card (ticket 2700, `previews/`), copied
      // beside it. Absolute URLs need the site's address, `DOCS_SITE_URL`
      // (CI sets it for GitHub Pages); without it the image and URL tags
      // are left out.
      const site = process.env.DOCS_SITE_URL || null;
      const cards = new Map<string, string>();
      for (const file of await readdir(root + 'previews/')) {
        const name = parsePreviewFile(file);
        if (name) cards.set(name.slug, file);
      }
      for (const slug of gallery) {
        const file = `examples/${slug}.md`;
        const text = unlinkDrafts(await readFile(root + file, 'utf8'), drafts);
        const example = loadExample(file, text, { prose: false });
        const card = cards.get(slug);
        if (card) await copyFile(`${root}previews/${card}`, `${dist}examples/${slug}/preview.jpg`);
        // The page as drawn above, with its notes and cells (ticket 2771).
        const drawn = await readFile(`${dist}examples/${slug}/index.html`, 'utf8');
        const page = withPageMeta(drawn, {
          title: example.meta.title,
          description: descriptionOf(example.definition),
          // With the slash: GitHub Pages redirects the address without it.
          url: site && siteUrl(site, `examples/${slug}/`),
          image:
            site && card
              ? {
                  url: siteUrl(site, `examples/${slug}/preview.jpg`),
                  width: PREVIEW.width,
                  height: PREVIEW.height,
                  type: 'image/jpeg',
                  alt: example.meta.title,
                }
              : null,
        });
        await writeFile(`${dist}examples/${slug}/index.html`, page);
      }
      // A post names itself to a link preview too (ticket 2804).
      for (const slug of await slugs('blog/')) {
        const file = `blog/${slug}.md`;
        const post = loadBlogPost(file, await readFile(root + file, 'utf8'));
        const path = `${dist}${file.slice(0, -'.md'.length)}/index.html`;
        const page = withPageMeta(await readFile(path, 'utf8'), {
          title: post.title,
          description: post.summary,
          url: site && siteUrl(site, `blog/${slug}/`),
          image: null,
        });
        await writeFile(path, page);
      }
      // The site's own pages (ticket 2871): the front page, the gallery,
      // the guide, the references and the editor, with one card for all
      // (`npm run site-card`).
      // `404.html` gets none: a share page (`infra/api/share.ts`) is made
      // from it, and adds its own.
      await copyFile(`${root}pages/preview.jpg`, `${dist}preview.jpg`);
      const { tagline } = parseHome(await readFile(root + 'pages/home.md', 'utf8'));
      const own = drawnRoutes.filter(r => !/^\/(examples|blog)\/|^\/privacy$/.test(r));
      for (const route of [...own, '/editor']) {
        const path = `${dist}${route === '/' ? '' : `${route.slice(1)}/`}`;
        const drawn = await readFile(`${path}index.html`, 'utf8');
        const slug = /^\/guide\/(.+)$/.exec(route)?.[1];
        const file = `guide/${slug}.md`;
        const meta: PageMeta = {
          title: route === '/editor' ? 'Editor' : previewTitle(route, drawn),
          description: slug
            ? loadGuidePage(file, await readFile(root + file, 'utf8')).meta.summary
            : tagline,
          url: site && siteUrl(site, route === '/' ? '' : `${route}/`),
          image: site
            ? {
                url: siteUrl(site, 'preview.jpg'),
                width: PREVIEW.width,
                height: PREVIEW.height,
                type: 'image/jpeg',
                alt: 'Versiera, a graphing calculator, beside a drawing of the witch of Agnesi',
              }
            : null,
        };
        // The editor's page is not drawn above, so its title is the site's until here.
        const page = (route === '/editor' ? withPageMeta : withTags)(drawn, meta);
        await writeFile(`${path}index.html`, page);
      }
    },
  };
}

export default defineConfig(({ command }) => {
  // Ticket 2808: the examples marked `draft`, unless this run shows them.
  const hides = hidesDrafts(command);
  const drafts: ReadonlySet<string> = hides ? draftSlugs(ROOT) : new Set();
  return {
    root: '.',
    // `npm run dev:public` runs beside the dev server, so its cache is its own.
    ...(command === 'serve' && hides ? { cacheDir: 'node_modules/.vite-public' } : {}),
    // Ticket 2513: the site's addresses are paths under this base, so it is
    // absolute: `DOCS_BASE`, by default /; GitHub Pages' is the
    // repository's name (ticket 0029, ci.yml). See docs/conventions.md.
    base: command === 'build' ? (process.env.DOCS_BASE ?? '/') : '/',
    plugins: [
      devSave(),
      withoutDrafts(ROOT, drafts),
      routePages(drafts),
      // Ticket 1231: the site bundles KaTeX, marked, stdlib-js (through
      // @versiera/mathlib-extended), KaTeX's fonts and the Roboto atlas. The
      // build writes their notices to dist/THIRD_PARTY_NOTICES.txt, which
      // the page footer links, and names it in a banner on each chunk that
      // holds third-party code. scripts/notices-check.mjs checks it.
      noticesPlugin(SITE_NOTICES),
    ],
    // Ticket 0854: Vite builds a worker with these plugins alone. The site's
    // evaluation worker holds the extended math library, so its file gets the
    // banner too; the notices file is the site's, which bundles the same
    // code. Its format stays Vite's default, `iife`: the worker is one chunk
    // (the engine keeps `import()` out of the worker's graph).
    worker: { plugins: () => [noticesPlugin({ ...SITE_NOTICES, file: false })] },
    server: {
      // Fixed port. 5174 is packages/plot's vite.
      port: 5176,
      strictPort: true,
    },
    preview: {
      port: 5176,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
      // Two pages: the site, and the renderer alone (ticket 0083), which
      // imports only `@versiera/plot/render` (test/render-alone.test.ts).
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL('./index.html', import.meta.url)),
          'render-alone': fileURLToPath(new URL('./render-alone.html', import.meta.url)),
        },
      },
    },
    // The dev server reads the editor's stylesheet from its source, which the
    // tsc watcher does not copy to dist/.
    resolve:
      command === 'serve'
        ? {
            alias: {
              '@versiera/editor/style.css': fileURLToPath(
                new URL('../editor/src/style.css', import.meta.url)
              ),
            },
          }
        : {},
    optimizeDeps: {
      // Don't pre-bundle the workspace packages, so Vite picks up their
      // dist/ rebuilds from the tsc watchers.
      exclude: [
        '@versiera/mathlib',
        '@versiera/core',
        '@versiera/editor',
        '@versiera/plot',
        '@versiera/tex',
      ],
      // `@versiera/tex` imports `katex`, an ES module the site itself
      // imports (src/markdown.ts), so it needs no `include` entry here.
    },
  };
});
