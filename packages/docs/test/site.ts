/**
 * The built docs site for the browser tests (the image test, ticket 0525,
 * and the editor layout test, ticket 0618): build it with Vite, serve it on
 * a free port, and the Chromium flags that give it SwiftShader's WebGPU.
 */
import type { Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { listen } from '../../plot/test/browser.js';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');

// Shared with the browser tests that need no docs site.
export {
  CHROMIUM_ARGS,
  DEFAULT_CHROMIUM_ARGS,
  LOCAL_GPU,
  UNPINNED_LAUNCH,
  branchPoint,
  changedFiles,
  collectErrors,
  defineName,
} from '../../plot/test/browser.js';

const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

/**
 * Build the site into `siteDir` (emptied first). `readable` keeps names
 * and writes source maps, for a CPU profile (the perf harness, ticket 2251).
 */
export async function buildSite(
  siteDir: string,
  options: { readable?: boolean } = {}
): Promise<void> {
  // Drafts too (ticket 2808): the browser tests cover them like any example.
  process.env.DOCS_DRAFTS = 'show';
  await build({
    root: docsDir,
    configFile: join(docsDir, 'vite.config.ts'),
    // Served at the root, whatever `DOCS_BASE` is (ticket 2513).
    base: '/',
    logLevel: 'warn',
    build: {
      outDir: siteDir,
      emptyOutDir: true,
      ...(options.readable ? { minify: false, sourcemap: true } : {}),
    },
  });
}

/**
 * Serve `siteDir` on 127.0.0.1 at a free port; `base` ends in `/`.
 * `isolated` sends the headers that make the page cross-origin isolated,
 * which refines `performance.now()` from 100 µs to 5 µs in Chromium (the
 * perf harness, ticket 2251).
 */
export function serve(
  siteDir: string,
  options: { isolated?: boolean } = {}
): Promise<{ server: Server; base: string }> {
  const isolation = options.isolated
    ? {
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-embedder-policy': 'require-corp',
      }
    : {};
  return listen((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    // Full Chromium asks for it and the headless shell does not; the site has
    // none, and a 404 is a console error, which fails a case.
    if (path === '/favicon.ico') {
      res.writeHead(204).end();
      return;
    }
    let file = normalize(join(siteDir, path));
    // As GitHub Pages does (ticket 2513): a folder serves its index.html,
    // and an address no file has gets 404.html, which is the site.
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    let status = 200;
    if (!existsSync(file) && extname(path) === '') {
      file = join(siteDir, '404.html');
      status = 404;
    }
    if (!file.startsWith(siteDir + sep) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(status, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      ...isolation,
    });
    res.end(readFileSync(file));
  });
}
