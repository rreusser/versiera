/**
 * What every browser test shares: how Chromium is launched, how a page of
 * the repository's own code is bundled and served, which messages from a
 * page fail a run, and which files a branch changed. The plot's sheets, its
 * device-loss test and `examples/viewer-steps`, the editor's `test/embed`
 * and the docs site's tests (through `packages/docs/test/site.ts`) use it.
 * What each of them draws and compares is its own.
 */
import { execFileSync } from 'node:child_process';
import { createServer, type RequestListener, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Metafile } from 'esbuild';
import type { BrowserContext, Page } from 'playwright';

const plotDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(plotDir, '..', '..');

// ── Launching ──────────────────────────────────────────────────────────

/**
 * Chromium flags: WebGPU on SwiftShader, Chrome's CPU Vulkan
 * implementation, on every OS (D-0525 in the ticket's Notes). One list
 * serves macOS and Linux (ticket 0531). Linux needs the last four: without
 * `--use-vulkan=swiftshader` Chrome's own Vulkan finds no driver, the
 * compositor has no shared-image backing for a WebGPU swap chain, and every
 * page fails with "A valid external Instance reference no longer exists".
 * macOS draws the same pixels with or without them.
 */
export const DEFAULT_CHROMIUM_ARGS = [
  '--enable-unsafe-webgpu',
  '--use-webgpu-adapter=swiftshader',
  '--enable-features=Vulkan',
  '--use-angle=swiftshader',
  '--use-vulkan=swiftshader',
  '--disable-vulkan-surface',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];
/** `VERSIERA_CHROMIUM_ARGS` (space-separated) replaces the flags, for experiments. */
export const CHROMIUM_ARGS = process.env.VERSIERA_CHROMIUM_ARGS
  ? process.env.VERSIERA_CHROMIUM_ARGS.split(/\s+/).filter(Boolean)
  : DEFAULT_CHROMIUM_ARGS;

/**
 * Whether a test that compares no saved picture draws on this machine's
 * GPU (ticket 2553): on a Mac, which always has one, it takes half the
 * time or less. CI and a cloud container have none. `CI=1` before a command
 * gives SwiftShader back, to reproduce a failure CI reports.
 */
export const LOCAL_GPU =
  platform() === 'darwin' && !process.env.CI && !process.env.VERSIERA_CHROMIUM_ARGS;

/**
 * Launch options for a browser test that compares no saved picture. The
 * channel is needed for the GPU: Playwright's default headless shell falls
 * back to SwiftShader without saying so. A test with baselines launches
 * with `CHROMIUM_ARGS` instead, on every machine.
 */
export const UNPINNED_LAUNCH: { channel?: string; args: string[] } = LOCAL_GPU
  ? { channel: 'chromium', args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] }
  : { args: CHROMIUM_ARGS };

/**
 * Define `__name` in every page: tsx compiles the tests with esbuild's
 * `keepNames`, which wraps the nested functions of what a test evaluates in
 * a page in `__name(fn, name)`. Sent as text, since a function would itself
 * be wrapped.
 */
export async function defineName(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript({ content: 'globalThis.__name = f => f;' });
}

// ── What a page says ───────────────────────────────────────────────────

/**
 * Chromium reports a WebGPU validation error once, as an uncaptured error,
 * and says only this, as a warning, of each later use of the object it
 * spoiled: a frame that was not drawn.
 */
const INVALID_OBJECT = /is invalid due to a previous error/;

/**
 * Add to `errors` everything the page says that must fail a test: a
 * console error, the warning above (`everyWarning`: any warning), an
 * uncaught exception, a crash.
 */
export function collectErrors(
  page: Page,
  errors: string[] = [],
  { everyWarning = false } = {}
): string[] {
  page.on('console', m => {
    const fails = m.type() === 'warning' && (everyWarning || INVALID_OBJECT.test(m.text()));
    if (m.type() === 'error' || fails) errors.push(m.text());
  });
  page.on('pageerror', e => errors.push(`uncaught: ${e.message}`));
  page.on('crash', () => errors.push('the page crashed'));
  return errors;
}

// ── Serving ────────────────────────────────────────────────────────────

/** Listen on 127.0.0.1 at a free port; `base` ends in `/`. */
export function listen(handler: RequestListener): Promise<{ server: Server; base: string }> {
  const server = createServer(handler);
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}/` });
    })
  );
}

export interface ServedPages {
  /** The scripts to bundle, by name: `page` is served as `/js/page.js`. */
  scripts: Record<string, string>;
  /** Each page's path, the script it runs and what it holds before it. */
  pages: Record<string, { script: string; html: string }>;
  /** Other files: the type and the file to send for a path, or null. */
  file?: (path: string) => { type: string; path: string } | null;
  /** Where the plot's label font is; by default the source's. */
  fontDir?: string;
}

/**
 * Bundle `scripts` with the sources they import and serve `pages`, with no
 * docs site and no build. The bundle finds the plot's label font at
 * `../font/` from itself, as `dist/` does, so it is at `/font/`.
 */
export async function servePages(
  options: ServedPages
): Promise<{ server: Server; base: string; metafile: Metafile }> {
  const { pages, file, fontDir = join(plotDir, 'src', 'vendor', 'webgpu-text') } = options;
  const { outputFiles, metafile } = await build({
    entryPoints: options.scripts,
    bundle: true,
    splitting: true,
    format: 'esm',
    target: 'es2022',
    outdir: '/js',
    write: false,
    metafile: true,
    logLevel: 'warning',
  });
  const scripts = new Map(outputFiles.map(f => [f.path, f.contents]));
  const served = await listen((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const send = (type: string, body: string | Uint8Array) =>
      res.writeHead(200, { 'content-type': type }).end(body);
    const page = Object.hasOwn(pages, path) ? pages[path] : undefined;
    const script = scripts.get(path);
    const font = /^\/font\/([\w.-]+\.(png|json))$/.exec(path);
    const other = file?.(path);
    if (page) {
      // The empty icon: full Chromium asks for one, and a 404 is a console error.
      send(
        'text/html',
        '<!doctype html><html lang="en"><meta charset="utf-8"><link rel="icon" href="data:,">' +
          `${page.html}<script type="module" src="/js/${page.script}.js"></script></html>`
      );
    } else if (script) send('text/javascript', script);
    else if (font && existsSync(join(fontDir, font[1]!))) {
      send(
        font[2] === 'png' ? 'image/png' : 'application/json',
        readFileSync(join(fontDir, font[1]!))
      );
    } else if (other && existsSync(other.path)) send(other.type, readFileSync(other.path));
    else res.writeHead(404).end();
  });
  return { ...served, metafile };
}

// ── What a branch changed ──────────────────────────────────────────────

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean);

/** Where this branch left `main` (else `origin/main`). */
export function branchPoint(): string {
  for (const ref of ['main', 'origin/main']) {
    try {
      const base = git('merge-base', 'HEAD', ref)[0];
      if (base) return base;
    } catch {
      // try the next
    }
  }
  throw new Error('--changed: no branch "main" or "origin/main" to compare with');
}

/**
 * Files changed since `base`, from the repository root: committed since
 * the branch left it, staged, unstaged and untracked.
 */
export function changedFiles(base = branchPoint()): string[] {
  return [
    ...new Set([
      ...git('diff', '--name-only', base),
      ...git('ls-files', '--others', '--exclude-standard'),
    ]),
  ];
}
