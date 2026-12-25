#!/usr/bin/env node
// Checks that what Versiera ships carries the notices of the third-party
// code, data and fonts in it (ticket 1231; `npm test` runs it after
// check:pack). Needs the built `dist/` (`npm run build:libs`).
//
// 1. Sources (each package's src/, the docs site's src/): a notice is a
//    `/*!` block with an SPDX-License-Identifier line, first in its file
//    (tsc keeps only a file's first comment when the statement after it
//    is elided); a copyright line anywhere else in a comment is an
//    unmarked notice, unless it is the owner's (Versiera's own license).
// 2. Each published package ships LICENSE (the repository's) and, when
//    it holds third-party material, dist/THIRD_PARTY_NOTICES.txt; both
//    are in its pack. A tsc package's notices file is current, and every
//    notice in src/ is still in the compiled file.
// 3. The mathlib-extended bundle starts with its banner and keeps every
//    Versiera notice of the code it bundles; its notices file holds the
//    license files of every npm package its source map lists, and each
//    stdlib `## Notice` section of those sources.
// 4. The docs site build (made here, into a temporary directory): its
//    notices file covers every npm package, font, own notice and the
//    Roboto atlas in the bundle, each such chunk carries the banner, so
//    does the evaluation worker's file, and the page links the file.
//
// Usage: node scripts/notices-check.mjs [--no-site]

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  NOTICES_FILE,
  extractNotices,
  fontNotice,
  licenseFiles,
  normalize,
  npmPackageOf,
  packageNotices,
  repoRoot,
  sourceFiles,
  stdlibNotices,
} from './third-party-notices.mjs';

const PUBLISHED = ['mathlib', 'core', 'mathlib-extended', 'plot', 'tex', 'editor'];
const OWNER = /Ricky Reusser/;
const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);
const rel = p => relative(repoRoot, p).split(sep).join('/');
const has = (haystack, needle) => normalize(haystack).includes(normalize(needle));

// ── 1. Sources ─────────────────────────────────────────────────────────

const COMMENT_RE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const COPYRIGHT_RE = /\bcopyright\b\s*(\(c\)|©|\d{4})/i;

function checkSource(file) {
  const text = readFileSync(file, 'utf8');
  const notices = extractNotices(text);
  for (const block of text.match(/^\/\*![\s\S]*?\*\//gm) ?? []) {
    if (!notices.some(n => n.raw === block))
      fail(rel(file), 'a `/*!` block without an SPDX-License-Identifier line');
  }
  if (notices.length && !text.startsWith('/*!')) {
    fail(rel(file), 'its notice is not the first comment in the file (tsc can drop it)');
  }
  let rest = text;
  for (const n of notices) rest = rest.replace(n.raw, '');
  for (const comment of rest.match(COMMENT_RE) ?? []) {
    for (const line of comment.split('\n')) {
      if (COPYRIGHT_RE.test(line) && !OWNER.test(line)) {
        fail(rel(file), `a copyright line outside a \`/*!\` notice: ${line.trim().slice(0, 80)}`);
      }
    }
  }
}

for (const p of [...PUBLISHED, 'docs']) {
  for (const file of sourceFiles(join(repoRoot, 'packages', p))) checkSource(file);
}

// ── 2. Published packages ──────────────────────────────────────────────

const rootLicense = readFileSync(join(repoRoot, 'LICENSE'), 'utf8');

function packed(dir) {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Set(JSON.parse(out)[0].files.map(f => f.path));
}

for (const p of PUBLISHED) {
  const dir = join(repoRoot, 'packages', p);
  const where = `packages/${p}`;
  const files = packed(dir);
  const license = join(dir, 'LICENSE');
  if (!existsSync(license) || readFileSync(license, 'utf8') !== rootLicense) {
    fail(where, 'LICENSE is missing or differs from the repository LICENSE');
  } else if (!files.has('LICENSE')) fail(where, 'LICENSE is not in the pack');

  const noticesPath = join(dir, 'dist', NOTICES_FILE);
  const notices = existsSync(noticesPath) ? readFileSync(noticesPath, 'utf8') : undefined;
  const own = sourceFiles(dir).flatMap(f =>
    extractNotices(readFileSync(f, 'utf8')).map(n => ({ ...n, file: f }))
  );
  const bundle = p === 'mathlib-extended';
  if (!own.length && !bundle) continue;
  if (!notices) {
    fail(where, `dist/${NOTICES_FILE} is missing (run the package's build)`);
    continue;
  }
  if (!files.has(`dist/${NOTICES_FILE}`))
    fail(where, `dist/${NOTICES_FILE} is not in the pack (package.json "files")`);
  for (const n of own) {
    if (!has(notices, n.text))
      fail(where, `dist/${NOTICES_FILE} lacks the notice of ${rel(n.file)}`);
  }
  if (bundle) continue;
  if (packageNotices(dir).text !== notices)
    fail(where, `dist/${NOTICES_FILE} is stale (run the package's build)`);
  for (const n of own) {
    const out = n.file.replace(`${sep}src${sep}`, `${sep}dist${sep}`).replace(/\.ts$/, '.js');
    if (!existsSync(out) || !readFileSync(out, 'utf8').includes(n.raw)) {
      fail(where, `${rel(out)} lost the notice of ${rel(n.file)}`);
    }
  }
}

// ── 3. The mathlib-extended bundle ───────────────────────────────────────

{
  const dir = join(repoRoot, 'packages', 'mathlib-extended', 'dist');
  const where = 'packages/mathlib-extended/dist/main.js';
  const code = readFileSync(join(dir, 'main.js'), 'utf8');
  const notices = existsSync(join(dir, NOTICES_FILE))
    ? readFileSync(join(dir, NOTICES_FILE), 'utf8')
    : '';
  if (!/^\/\*![^\n]*THIRD_PARTY_NOTICES\.txt[^\n]*\*\//.test(code)) {
    fail(where, `does not start with a \`/*!\` banner that names ${NOTICES_FILE}`);
  }
  const map = JSON.parse(readFileSync(join(dir, 'main.js.map'), 'utf8'));
  const sources = map.sources.map(s => resolve(dir, s)).filter(existsSync);
  const packages = new Map();
  for (const file of sources) {
    const npm = npmPackageOf(file);
    if (!npm) {
      for (const n of extractNotices(readFileSync(file, 'utf8'))) {
        if (!code.includes(n.raw))
          fail(where, `lost the notice of ${rel(file)} (${n.title.split('\n')[0]})`);
      }
      continue;
    }
    packages.set(npm.root, npm);
    for (const text of stdlibNotices(readFileSync(file, 'utf8'))) {
      if (!has(notices, text)) fail(where, `${NOTICES_FILE} lacks the notice in ${rel(file)}`);
    }
  }
  for (const npm of packages.values()) {
    const texts = licenseFiles(npm.root);
    if (!texts.length) fail(where, `${npm.name} is bundled but ships no license file to copy`);
    for (const f of texts) {
      if (!has(notices, f.text)) fail(where, `${NOTICES_FILE} lacks ${npm.name}'s ${f.file}`);
    }
  }
}

// ── 4. The docs site ───────────────────────────────────────────────────

async function checkSite() {
  const docs = join(repoRoot, 'packages', 'docs');
  const where = 'docs site build';
  const require = createRequire(join(docs, 'package.json'));
  const { build } = await import(pathToFileURL(require.resolve('vite')).href);
  const outDir = mkdtempSync(join(tmpdir(), 'versiera-notices-'));
  const modules = new Map();
  const assets = new Set();
  const chunks = [];
  const workerFiles = new Set();
  try {
    await build({
      root: docs,
      configFile: join(docs, 'vite.config.ts'),
      // A relative base, whatever the site is deployed under (ticket 2513
      // made it `/versiera/`), so the link checked below is `./`.
      base: './',
      logLevel: 'error',
      build: { outDir, emptyOutDir: true },
      plugins: [
        {
          name: 'notices-check-recorder',
          enforce: 'post',
          writeBundle(_options, bundle) {
            for (const out of Object.values(bundle)) {
              if (out.type === 'chunk') {
                const ids = Object.entries(out.modules)
                  .filter(([id, m]) => !id.startsWith('\0') && m.renderedLength > 0)
                  .map(([id]) => id.replace(/[?#].*$/, ''));
                chunks.push({ fileName: out.fileName, ids });
                ids.forEach(id => modules.set(id, true));
              } else {
                for (const f of out.originalFileNames ?? []) assets.add(resolve(docs, f));
                if (out.fileName.endsWith('.js')) workerFiles.add(out.fileName);
              }
            }
          },
        },
      ],
    });
    const noticesPath = join(outDir, NOTICES_FILE);
    if (!existsSync(noticesPath)) {
      fail(where, `no ${NOTICES_FILE} in the output`);
      return;
    }
    const notices = readFileSync(noticesPath, 'utf8');
    const npmSeen = new Map();
    for (const id of modules.keys()) {
      if (!existsSync(id)) continue;
      const npm = npmPackageOf(id);
      if (npm) npmSeen.set(npm.root, npm);
      else if (!readFileSync(id, 'utf8').slice(0, 1000).includes(NOTICES_FILE)) {
        for (const n of extractNotices(readFileSync(id, 'utf8'))) {
          if (!has(notices, n.text)) fail(where, `${NOTICES_FILE} lacks the notice of ${rel(id)}`);
        }
      }
    }
    for (const npm of npmSeen.values()) {
      for (const f of licenseFiles(npm.root)) {
        if (!has(notices, f.text)) fail(where, `${NOTICES_FILE} lacks ${npm.name}'s ${f.file}`);
      }
    }
    const stdlib = readFileSync(
      join(repoRoot, 'packages', 'mathlib-extended', 'dist', NOTICES_FILE),
      'utf8'
    );
    if (!has(notices, stdlib.split('\nLicense texts\n')[0].replace(/=+\s*$/, ''))) {
      fail(where, `${NOTICES_FILE} does not include @versiera/mathlib-extended's notices`);
    }
    for (const file of assets) {
      if (/\.(ttf|otf|woff2?)$/.test(file)) {
        const n = fontNotice(file);
        if (!n) fail(where, `no notice found in the font ${basename(file)}`);
        else if (!has(notices, n.text))
          fail(where, `${NOTICES_FILE} lacks the notice of the font ${basename(file)}`);
      }
      if (/roboto-regular\.(png|json)$/.test(file) && !has(notices, 'Copyright 2011 Google Inc.')) {
        fail(where, `${NOTICES_FILE} lacks Roboto's notice (${basename(file)} is in the site)`);
      }
    }
    for (const id of ['Apache-2.0', 'OFL-1.1']) {
      if (!notices.includes(`\n${id}\n`))
        fail(where, `${NOTICES_FILE} lacks the ${id} license text`);
    }
    for (const c of chunks) {
      const third = c.ids.some(
        id =>
          existsSync(id) && (npmPackageOf(id) || extractNotices(readFileSync(id, 'utf8')).length)
      );
      const head = readFileSync(join(outDir, c.fileName), 'utf8').slice(0, 300);
      if (third && !/^\/\*![^\n]*THIRD_PARTY_NOTICES\.txt/.test(head)) {
        fail(
          where,
          `${c.fileName} holds third-party code but has no banner naming ${NOTICES_FILE}`
        );
      }
    }
    // A worker is an asset of the site's build, built apart (ticket 0854):
    // the evaluation worker holds the extended math library, so its file
    // carries the banner.
    const workers = [...workerFiles].filter(f => /evaluation-worker/.test(f));
    if (workers.length === 0) fail(where, 'no evaluation worker in the output');
    for (const f of workers) {
      const head = readFileSync(join(outDir, f), 'utf8').slice(0, 300);
      if (!/^\/\*![^\n]*THIRD_PARTY_NOTICES\.txt/.test(head)) {
        fail(where, `${f}, a worker, has no banner naming ${NOTICES_FILE}`);
      }
    }
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    if (!html.includes(`href="./${NOTICES_FILE}"`))
      fail(where, `index.html does not link ${NOTICES_FILE}`);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

if (!process.argv.includes('--no-site')) await checkSite();

// ── Report ─────────────────────────────────────────────────────────────

if (problems.length) {
  console.log('✗ third-party notices:');
  for (const p of problems) console.log(`    ${p}`);
  console.log(
    '\nSee docs/conventions.md, "Third-party code and licenses" (scripts/notices-check.mjs).'
  );
  process.exit(1);
}
const sourceCount = [...PUBLISHED, 'docs'].reduce(
  (n, p) => n + sourceFiles(join(repoRoot, 'packages', p)).length,
  0
);
console.log(
  `✓ third-party notices: ${sourceCount} source files, ${PUBLISHED.length} packages, the mathlib-extended bundle and the docs site`
);
