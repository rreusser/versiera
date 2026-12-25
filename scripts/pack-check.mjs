#!/usr/bin/env node
// Checks what each publishable workspace package would publish (ticket
// 0485): `npm pack --dry-run` must hold exactly the files that the
// package's entry points (`exports`, `main`, `module`, `types`, `bin`)
// need, and nothing else.
//
// "Needed" is the closure of the entry points over relative imports
// (`import`/`export … from`, `import()`, in `.js` and `.d.ts`) and
// worker URLs (`new URL('./x.js', import.meta.url)`), with
// each file's `sourceMappingURL` (source and declaration maps), and the
// other half of each tsc module pair (`x.js` with `x.d.ts`).
// A wildcard export (`./dist/*`) needs at least one match and makes
// every match needed. `package.json`, README, LICENSE and CHANGELOG are
// always allowed, and so is `dist/THIRD_PARTY_NOTICES.txt` (ticket 1231,
// checked by scripts/notices-check.mjs).
//
// Fails when an entry point or an import it reaches is missing from the
// pack, or when the pack holds a file nothing reaches (tests, fixtures,
// sources). Needs the built `dist/` (`npm run build:libs`).
//
// Usage: node scripts/pack-check.mjs [--verbose]

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const verbose = process.argv.includes('--verbose');

const ALWAYS_ALLOWED =
  /^(package\.json|README(\..*)?|LICENSE(\..*)?|LICENCE(\..*)?|CHANGELOG(\..*)?|dist\/THIRD_PARTY_NOTICES\.txt)$/i;

/** String leaves of an `exports` value, conditions and subpaths alike. */
function exportTargets(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(v => exportTargets(v, out));
  else if (value && typeof value === 'object')
    Object.values(value).forEach(v => exportTargets(v, out));
  return out;
}

function entryPoints(pkg) {
  const targets = [];
  if (pkg.exports) exportTargets(pkg.exports, targets);
  for (const field of ['main', 'module', 'types', 'typings']) {
    if (typeof pkg[field] === 'string') targets.push(pkg[field]);
  }
  if (typeof pkg.bin === 'string') targets.push(pkg.bin);
  else if (pkg.bin && typeof pkg.bin === 'object') targets.push(...Object.values(pkg.bin));
  return [...new Set(targets.map(t => posix.normalize(t.replace(/^\.\//, ''))))];
}

function packedFiles(dir) {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out)[0].files.map(f => f.path);
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g;
const URL_RE = /\bnew URL\(\s*(['"])(\.{1,2}\/[^'"]+\.m?js)\1,\s*import\.meta\.url\)/g;
const MAP_RE = /\/\/# sourceMappingURL=([^\s]+)\s*$/m;

/** Files a packed file needs: relative imports, workers and its source map. */
function references(file, text) {
  const refs = [];
  const base = posix.dirname(file);
  const isDts = /\.d\.[cm]?ts$/.test(file);
  for (const m of text.matchAll(IMPORT_RE)) {
    let target = posix.normalize(posix.join(base, m[2]));
    // A declaration's `./x.js` specifier names `./x.d.ts`.
    if (isDts) target = target.replace(/\.([cm]?)js$/, '.d.$1ts');
    refs.push(target);
  }
  for (const m of text.matchAll(URL_RE)) refs.push(posix.normalize(posix.join(base, m[2])));
  const map = text.match(MAP_RE);
  if (map && !map[1].startsWith('data:')) refs.push(posix.normalize(posix.join(base, map[1])));
  return refs;
}

function wildcardRegExp(pattern) {
  const escaped = pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.+')}$`);
}

function checkPackage(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const problems = [];
  const files = packedFiles(dir);
  const packed = new Set(files);
  const needed = new Set();
  const queue = [];
  const need = (file, from) => {
    if (needed.has(file)) return;
    if (!packed.has(file)) {
      problems.push(`missing ${file} (${from})`);
      return;
    }
    needed.add(file);
    queue.push(file);
  };

  for (const target of entryPoints(pkg)) {
    if (target.includes('*')) {
      const re = wildcardRegExp(target);
      const matches = files.filter(f => re.test(f));
      if (matches.length === 0) problems.push(`export pattern ./${target} matches no packed file`);
      matches.forEach(f => need(f, `export ./${target}`));
    } else {
      need(target, 'entry point');
    }
  }
  while (queue.length) {
    const file = queue.shift();
    if (!/\.(m?js|cjs|d\.[cm]?ts)$/.test(file)) continue;
    const text = readFileSync(join(dir, file), 'utf8');
    for (const ref of references(file, text)) need(ref, `imported by ${file}`);
    // tsc emits each module as a pair, `x.js` and `x.d.ts`: a module
    // needed for its code or its types brings its other half (a
    // types-only module's empty `.js`, an internal module's `.d.ts`).
    const twin = /\.d\.[cm]?ts$/.test(file)
      ? file.replace(/\.d\.([cm]?)ts$/, '.$1js')
      : file.replace(/\.([cm]?)js$/, '.d.$1ts');
    if (twin !== file && packed.has(twin)) need(twin, `other half of ${file}`);
  }

  const extra = files.filter(f => !needed.has(f) && !ALWAYS_ALLOWED.test(f));
  if (extra.length) {
    const shown = extra.slice(0, 10).join(', ');
    problems.push(
      `${extra.length} packed file(s) no entry point needs: ${shown}${extra.length > 10 ? ', …' : ''}`
    );
  }
  return { name: pkg.name, files: files.length, needed: needed.size, problems };
}

const packagesDir = join(root, 'packages');
let failed = false;
for (const name of readdirSync(packagesDir).sort()) {
  const dir = join(packagesDir, name);
  if (!existsSync(join(dir, 'package.json'))) continue;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  if (pkg.private) {
    if (verbose) console.log(`- ${pkg.name}: private, skipped`);
    continue;
  }
  const result = checkPackage(dir);
  if (result.problems.length) {
    failed = true;
    console.log(`✗ ${result.name}: ${result.files} packed files`);
    for (const p of result.problems) console.log(`    ${p}`);
  } else {
    console.log(`✓ ${result.name}: ${result.files} packed files, all needed by its entry points`);
  }
}
if (failed) {
  console.log(
    '\nnpm pack would publish the wrong files. Fix the package\'s "files" or "exports" (scripts/pack-check.mjs).'
  );
  process.exit(1);
}
