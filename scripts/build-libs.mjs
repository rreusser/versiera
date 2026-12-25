#!/usr/bin/env node
/**
 * Builds the libraries the docs consume (mathlib, math, mathlib-extended, plot, tex),
 * skipping each one whose `dist/` is newer than its sources and than every
 * library it depends on (ticket 2450). `npm run build:libs`, and the docs'
 * `pretest`, `predev` and `prebuild`, run it; building all took about
 * 20 s on every `npm test --workspace=packages/docs`, changed or not.
 *
 *   node scripts/build-libs.mjs           build what is stale
 *   node scripts/build-libs.mjs --force   build all
 *
 * A package is stale when any file under it (outside `dist/`, `test/`,
 * `node_modules/`, and not a `*.test.ts`) is newer than its
 * `dist/main.js` or its notices or styles, or when a library it depends on was built after it.
 * `npm run build --workspace=packages/<name>` always builds.
 *
 * A tsc package's build strips the comments from its `.js`
 * (`scripts/strip-comments.mjs`, ticket 2559); a `tsc -w` (the docs'
 * `npm run dev`) writes them back. So a package whose sources are older
 * than its `dist/`, but which has a `.js` newer than its last strip, is
 * only stripped again.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsFiles, stampPath, stripPackage } from './strip-comments.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');

/** In build order, each with the libraries its build reads. */
const LIBS = [
  ['mathlib', []],
  ['core', ['mathlib']],
  ['mathlib-extended', ['mathlib']],
  ['plot', ['mathlib', 'core', 'mathlib-extended']],
  ['tex', ['plot']],
  ['editor', []],
];
/** The packages whose build strips comments (tsc builds). */
const STRIPPED = new Set(['mathlib', 'core', 'plot', 'tex', 'editor']);
const SKIP_DIRS = new Set(['dist', 'test', 'node_modules', 'bench', 'examples']);

/** The newest modification time of a package's build inputs. */
function newestInput(dir) {
  let newest = 0;
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p);
      } else if (!e.name.endsWith('.test.ts')) {
        newest = Math.max(newest, statSync(p).mtimeMs);
      }
    }
  };
  walk(dir);
  // The build's shared scripts (third-party notices, comment stripping).
  for (const script of ['third-party-notices.mjs', 'strip-comments.mjs'])
    newest = Math.max(newest, statSync(join(root, 'scripts', script)).mtimeMs);
  return newest;
}

/** Whether a `.js` in `dist/` was written after the last strip. */
function needsStrip(dir) {
  const stamp = stampPath(dir);
  if (!existsSync(stamp)) return true;
  const at = statSync(stamp).mtimeMs;
  return jsFiles(join(dir, 'dist')).some(f => statSync(f).mtimeMs > at);
}

/**
 * When `dist/` was last built whole. A watcher (`tsc -w`) writes `main.js`
 * again but not what the rest of a build does, the notices and the copied
 * files, so the oldest of them says (ticket 2878).
 */
function builtAt(dir) {
  const at = name => {
    const p = join(dir, 'dist', name);
    return existsSync(p) ? statSync(p).mtimeMs : undefined;
  };
  const main = at('main.js');
  if (main === undefined) return -1;
  return Math.min(main, at('THIRD_PARTY_NOTICES.txt') ?? main, at('style.css') ?? main);
}

const built = new Set();
for (const [name, deps] of LIBS) {
  const dir = join(root, 'packages', name);
  const at = builtAt(dir);
  const stale =
    force ||
    deps.some(d => built.has(d) || builtAt(join(root, 'packages', d)) > at) ||
    at < newestInput(dir);
  if (!stale && STRIPPED.has(name) && needsStrip(dir)) {
    const { changed } = stripPackage(dir);
    console.log(`build:libs: ${name} is up to date; stripped the comments of ${changed} file(s)`);
    if (changed) built.add(name);
    continue;
  }
  if (!stale) {
    console.log(`build:libs: ${name} is up to date`);
    continue;
  }
  console.log(`build:libs: building ${name}`);
  const r = spawnSync('npm', ['run', 'build'], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  built.add(name);
}
