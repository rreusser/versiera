/* global URL, console */
// Builds the server into dist/ (ticket 2876): the page it draws on (Vite),
// the server and its check worker (esbuild), and the docs as one JSON file.
// Run after `npm run build:libs` in the repository's root.
import { build as vite } from 'vite';
import { build } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('./', import.meta.url));
const docs = join(here, '../packages/docs');

await vite({ configFile: join(here, 'page/vite.config.ts') });
await build({
  entryPoints: {
    main: join(here, 'src/main.ts'),
    'check-worker': join(here, 'src/check-worker.ts'),
  },
  outdir: join(here, 'dist'),
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  external: ['playwright-core'],
  // Bundled CommonJS dependencies call require.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'warning',
});

/** The markdown files of a docs folder, as topics: their path on the site, title, summary and text. */
function topics(dir, prefix) {
  return readdirSync(join(docs, dir))
    .filter(f => f.endsWith('.md') && f !== 'README.md')
    .flatMap(f => {
      const raw = readFileSync(join(docs, dir, f), 'utf8');
      const [, front = '', body] = /^(?:---\n([\s\S]*?)\n---\n)?([\s\S]*)$/.exec(raw);
      if (/^(draft|unlisted): true$/m.test(front)) return [];
      const text = body.replace(/^```samples hidden\n[\s\S]*?^```\n/gm, '').trim();
      const title =
        /^title: *"?(.*?)"?$/m.exec(front)?.[1] ??
        /(?:^|"text": ")# (.*?)(?:\\n|"|$)/m.exec(text)?.[1] ??
        f.slice(0, -3);
      const summary = /^summary: *"?(.*?)"?$/m.exec(front)?.[1];
      const tags = /^tags: *\[(.*)\]$/m.exec(front)?.[1];
      return [{ topic: prefix + f.slice(0, -3), title, summary: summary ?? tags ?? '', text }];
    });
}
const pages = [
  ...topics('reference', '').filter(t => t.topic !== 'api'),
  ...topics('reference/language', 'language/'),
  ...topics('guide', 'guide/'),
  // The adversarial examples are the compiler's hard cases, not models to copy.
  ...topics('examples', 'examples/').filter(t => !t.topic.startsWith('examples/adversarial')),
];
mkdirSync(join(here, 'dist'), { recursive: true });
writeFileSync(join(here, 'dist/docs.json'), JSON.stringify(pages));
console.log(`mcp: built dist/, with ${pages.length} pages of docs`);
