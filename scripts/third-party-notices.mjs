#!/usr/bin/env node
// Third-party notices for what Versiera ships (ticket 1231). No dependencies.
//
// A notice is a block comment that starts a line with `/*!` and holds an
// `SPDX-License-Identifier:` line (docs/conventions.md, "Third-party code
// and licenses"). Compilers and minifiers keep `/*!` comments, so the
// notice stays beside the code it covers, and every built package also
// ships `dist/THIRD_PARTY_NOTICES.txt`, which gathers them with the full
// text of the licenses they name and, for a bundle, the license files of
// the npm packages bundled into it.
//
//   node scripts/third-party-notices.mjs <package dir>
//       write <package dir>/dist/THIRD_PARTY_NOTICES.txt from the notices
//       in its src/ (tsc packages: math, plot, tex; their build runs it)
//
// `noticesPlugin()` is the Rollup/Vite plugin that does the same for a
// bundle, from the modules and assets that went into it
// (mathlib-extended's rollup.config.mjs, the docs site's vite.config.ts).
// `scripts/notices-check.mjs` checks the results (`npm test`).

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const NOTICES_FILE = 'THIRD_PARTY_NOTICES.txt';
const LICENSES_DIR = join(repoRoot, 'scripts', 'licenses');

/** `/*!` blocks at the start of a line. */
const NOTICE_RE = /^\/\*![\s\S]*?\*\//gm;
const SPDX_RE = /SPDX-License-Identifier:\s*(.+)/;

/** A comment's lines without the leading ` * `. */
function destar(comment) {
  const body = comment.replace(/^\/\*!?/, '').replace(/\*\/$/, '');
  return body
    .split('\n')
    .map(l => l.replace(/^\s*\* ?/, '').replace(/\s+$/, ''))
    .join('\n')
    .replace(/^\s*\n/, '')
    .replace(/\n\s*$/, '');
}

/**
 * The notices in a source text: `{ title, spdx, ids, text, raw }`, where
 * `title` is the block's first paragraph, `spdx` the expression on its
 * SPDX line, `ids` the license ids in it and `text` the rest.
 * `/*!` blocks without an SPDX line (a banner) are not notices.
 */
export function extractNotices(code) {
  const out = [];
  for (const m of code.matchAll(NOTICE_RE)) {
    const lines = destar(m[0]).split('\n');
    const spdxAt = lines.findIndex(l => SPDX_RE.test(l));
    if (spdxAt < 0) continue;
    const spdx = lines[spdxAt].match(SPDX_RE)[1].trim();
    const title = lines.slice(0, spdxAt).join('\n').trim();
    const text = lines
      .slice(spdxAt + 1)
      .join('\n')
      .replace(/^\s*\n/, '')
      .trim();
    out.push({ title, spdx, ids: spdxIds(spdx), text, raw: m[0] });
  }
  return out;
}

/** The license ids of an SPDX expression (`ISC AND Apache-2.0` → both). */
export function spdxIds(expr) {
  return expr
    .replace(/[()]/g, ' ')
    .split(/\s+/)
    .filter(t => t && !/^(AND|OR|WITH)$/.test(t));
}

/** The full text of a license that `scripts/licenses/` holds, else undefined. */
export function licenseText(id) {
  const file = join(LICENSES_DIR, `${id}.txt`);
  return existsSync(file) ? readFileSync(file, 'utf8').trimEnd() : undefined;
}

/** A comment with whitespace collapsed, to find a notice in minified or re-indented code. */
export const normalize = s =>
  s
    .replace(/^\s*\*\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

// ── Source files ───────────────────────────────────────────────────────

/** Every file under `dir` (recursively) whose name passes `keep`. */
export function walk(dir, keep = () => true) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, keep));
    else if (keep(p)) out.push(p);
  }
  return out;
}

/** A package's shipped sources: `src/**.ts`, not tests or declarations. */
export function sourceFiles(pkgDir) {
  return walk(join(pkgDir, 'src'), p => /\.ts$/.test(p) && !/\.(test|d)\.ts$/.test(p));
}

// ── npm packages ───────────────────────────────────────────────────────

/** The npm package that holds `file` (its root under the last node_modules), or undefined. */
export function npmPackageOf(file) {
  const parts = file.split(sep);
  const at = parts.lastIndexOf('node_modules');
  if (at < 0) return undefined;
  const n = parts[at + 1]?.startsWith('@') ? 2 : 1;
  const root = parts.slice(0, at + 1 + n).join(sep);
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) return undefined;
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return { root, name: pkg.name, version: pkg.version, license: pkg.license };
}

/** The workspace package (`packages/<name>`) that holds `file`, or undefined. */
export function workspacePackageOf(file) {
  const rel = relative(join(repoRoot, 'packages'), file);
  if (rel.startsWith('..') || rel.includes(`node_modules${sep}`)) return undefined;
  const root = join(repoRoot, 'packages', rel.split(sep)[0]);
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) return undefined;
  return { root, name: JSON.parse(readFileSync(pkgPath, 'utf8')).name };
}

/** An npm package's license and notice files, as `{ file, text }`. */
export function licenseFiles(root) {
  return readdirSync(root)
    .filter(f => /^(LICEN[CS]E|COPYING|NOTICE)(\.(md|txt))?$/i.test(f))
    .sort()
    .map(f => ({ file: f, text: readFileSync(join(root, f), 'utf8').trimEnd() }));
}

/**
 * stdlib-js keeps the notice of code it took from Cephes, FreeBSD,
 * Boost and others in a `## Notice` section of a file's comment: the
 * sections in `code`.
 */
export function stdlibNotices(code) {
  const out = [];
  for (const m of code.matchAll(/^\* ## Notice\n([\s\S]*?)^\*\//gm)) {
    out.push(
      m[1]
        .split('\n')
        .map(l => l.replace(/^\* ?/, '').replace(/\s+$/, ''))
        .join('\n')
        .trim()
    );
  }
  return out;
}

// ── Fonts ──────────────────────────────────────────────────────────────

/** A TrueType or WOFF font's name table (Windows strings) as id → text. */
export function fontNames(bytes) {
  const woff = bytes.toString('latin1', 0, 4) === 'wOFF';
  let table;
  if (woff) {
    for (let i = 0; i < bytes.readUInt16BE(12); i++) {
      const r = 44 + 20 * i;
      if (bytes.toString('latin1', r, r + 4) !== 'name') continue;
      const off = bytes.readUInt32BE(r + 4);
      const comp = bytes.readUInt32BE(r + 8);
      const orig = bytes.readUInt32BE(r + 12);
      table = bytes.subarray(off, off + comp);
      if (comp < orig) table = inflateSync(table);
    }
  } else {
    for (let i = 0; i < bytes.readUInt16BE(4); i++) {
      const r = 12 + 16 * i;
      if (bytes.toString('latin1', r, r + 4) === 'name') {
        const off = bytes.readUInt32BE(r + 8);
        table = bytes.subarray(off, off + bytes.readUInt32BE(r + 12));
      }
    }
  }
  const names = new Map();
  if (!table) return names;
  const strings = table.readUInt16BE(4);
  for (let i = 0; i < table.readUInt16BE(2); i++) {
    const r = 6 + 12 * i;
    const id = table.readUInt16BE(r + 6);
    if (table.readUInt16BE(r) !== 3 || names.has(id)) continue;
    const len = table.readUInt16BE(r + 8);
    const start = strings + table.readUInt16BE(r + 10);
    let s = '';
    for (let k = 0; k < len; k += 2) s += String.fromCharCode(table.readUInt16BE(start + k));
    names.set(id, s);
  }
  return names;
}

/**
 * The notice of a font file, from its name table (a `.woff2` reads its
 * `.ttf` or `.woff` sibling): `{ title, spdx, ids, text }`, or undefined.
 */
export function fontNotice(file) {
  const base = file.replace(/\.(ttf|otf|woff2?)$/, '');
  const source = ['.ttf', '.otf', '.woff'].map(e => base + e).find(existsSync);
  if (!source) return undefined;
  const names = fontNames(readFileSync(source));
  const license = names.get(13);
  if (!license) return undefined;
  const ids = /SIL Open Font License, Version 1\.1/.test(license)
    ? ['OFL-1.1']
    : /Apache License, Version 2\.0/.test(license)
      ? ['Apache-2.0']
      : [];
  const copyright = names.get(0);
  const text = /copyright/i.test(license) || !copyright ? license : `${copyright}\n\n${license}`;
  return {
    title: `The font files of ${basename(base)} (notice from their name table)`,
    spdx: ids.join(' AND ') || 'see the text',
    ids,
    text: text.replace(/\r\n?/g, '\n'),
  };
}

// ── The notices file ───────────────────────────────────────────────────

/** `In: a, b, …` wrapped at 72 columns. */
function inLine(items) {
  const lines = [];
  let line = '   In:';
  for (const [i, item] of items.entries()) {
    const word = ` ${item}${i < items.length - 1 ? ',' : ''}`;
    if (line.length + word.length > 72 && line.trim() !== 'In:') {
      lines.push(line);
      line = '      ';
    }
    line += word;
  }
  return [...lines, line];
}

const RULE = '='.repeat(72);
const THIN = '-'.repeat(72);

/**
 * Notices of code and fonts that Versiera ships from others (`code`:
 * notices from `extractNotices` or `fontNotice`, each with `where`), of
 * npm packages bundled in (`packages`: `{ name, version, license,
 * modules, files, notices }`) and of other packages' notice files
 * (`included`: `{ name, text }`), as the text of THIRD_PARTY_NOTICES.txt.
 */
export function renderNotices({ name, intro, code = [], packages = [], included = [] }) {
  const out = [];
  const ids = new Set();
  out.push(`Third-party notices: ${name}`, '', ...intro, '');
  let n = 0;
  const section = (title, meta, text) => {
    n += 1;
    out.push(RULE, `${n}. ${title.replace(/\n/g, '\n   ')}`, ...meta, THIN, text, '');
  };

  // Code: one section per distinct notice text.
  const byText = new Map();
  for (const c of code) {
    const key = normalize(c.text);
    const seen = byText.get(key);
    if (seen) {
      seen.titles.add(c.title);
      seen.where.add(c.where);
    } else byText.set(key, { ...c, titles: new Set([c.title]), where: new Set([c.where]) });
  }
  for (const c of byText.values()) {
    c.ids.forEach(id => ids.add(id));
    section(
      [...c.titles].join('\n'),
      [`   SPDX-License-Identifier: ${c.spdx}`, ...inLine([...c.where].sort())],
      c.text
    );
  }

  // npm packages: group the ones whose license files are identical.
  const groups = new Map();
  for (const p of [...packages].sort((a, b) => a.name.localeCompare(b.name))) {
    const key = p.files.map(f => `${f.file}\n${f.text}`).join('\n\n');
    const g = groups.get(key) ?? { packages: [], files: p.files };
    g.packages.push(p);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const names = g.packages.map(
      p => `${p.name}@${p.version} (${p.license ?? 'no license field'})`
    );
    const text = g.files.length
      ? g.files.map(f => (g.files.length > 1 ? `[${f.file}]\n\n${f.text}` : f.text)).join('\n\n')
      : '(The package ships no license file; its package.json names the license above.)';
    for (const p of g.packages) for (const id of spdxIds(p.license ?? '')) ids.add(id);
    section(`npm: ${names.join(',\n')}`, [], text);
    const notices = new Map();
    for (const p of g.packages) {
      for (const [text, modules] of p.notices ?? []) {
        if (!notices.has(text)) notices.set(text, new Set());
        modules.forEach(m => notices.get(text).add(m));
      }
    }
    for (const [text, modules] of notices) {
      section(
        `Notice kept from ${g.packages.length === 1 ? g.packages[0].name : 'these packages'}' sources`,
        inLine([...modules].sort()),
        text
      );
    }
  }

  for (const inc of included) {
    // Its license texts join this file's appendix, so each is here once.
    const [body, appendixText = ''] = inc.text.split(`${RULE}\nLicense texts\n${RULE}`);
    for (const m of appendixText.matchAll(/^-{72}\n(\S+)\n-{72}$/gm)) ids.add(m[1]);
    out.push(
      RULE,
      `Notices shipped with ${inc.name} (its ${NOTICES_FILE}, included whole)`,
      RULE,
      '',
      body.trim(),
      ''
    );
  }

  // License texts that the notices name but do not quote in full.
  const appendix = [...ids].sort().filter(id => licenseText(id));
  if (appendix.length) {
    out.push(RULE, 'License texts', RULE, '');
    for (const id of appendix) out.push(THIN, id, THIN, licenseText(id), '');
  }
  return (
    out
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
}

const INTRO = name => [
  `${name} is MIT-licensed (its LICENSE file). It includes the third-party`,
  'code, data and fonts below, each under its own license; their notices are',
  'reproduced here as those licenses require. The same notices are kept in',
  'the shipped code as `/*!` comments beside what they cover.',
];

/** The notices file of a tsc-built package, from the notices in its sources. */
export function packageNotices(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const code = [];
  for (const file of sourceFiles(pkgDir)) {
    for (const n of extractNotices(readFileSync(file, 'utf8'))) {
      code.push({ ...n, where: relative(pkgDir, file).split(sep).join('/') });
    }
  }
  return {
    name: pkg.name,
    text: code.length ? renderNotices({ name: pkg.name, intro: INTRO(pkg.name), code }) : undefined,
  };
}

// ── The bundler plugin ─────────────────────────────────────────────────

/** A Rollup module id or asset path → a file on disk, or undefined (virtual). */
function fileOf(id) {
  if (!id || id.startsWith('\0')) return undefined;
  const path = id.replace(/[?#].*$/, '');
  return existsSync(path) && statSync(path).isFile() ? path : undefined;
}

/**
 * The notices of what a bundle holds. `modules`: the files of its
 * modules and `rendered`: whether any of a module's code is in the
 * output; `assets`: the source files of its assets. A Versiera module
 * brings its `/*!` notices, or, when it is itself a bundle whose banner
 * names a notices file (mathlib-extended's dist/main.js), that file whole;
 * a rendered npm module brings its package's license files and, for
 * stdlib-js, its `## Notice` sections; a font brings the notice in its
 * name table; another asset of a workspace package brings the notices
 * whose title names it.
 */
export function bundleNotices({ name, intro, modules, assets, self }) {
  const code = [];
  const packages = new Map();
  const included = new Map();
  const where = file => relative(repoRoot, file).split(sep).join('/');
  const addPackage = (npm, file, rendered, isAsset) => {
    // A module tree-shaken to nothing ships none of the package's code.
    if (!rendered && !isAsset) return;
    const p = packages.get(npm.root) ?? {
      ...npm,
      files: licenseFiles(npm.root),
      notices: new Map(),
      modules: [],
    };
    packages.set(npm.root, p);
    if (isAsset || !/\.[cm]?js$/.test(file)) return;
    p.modules.push(file);
    for (const text of stdlibNotices(readFileSync(file, 'utf8'))) {
      if (!p.notices.has(text)) p.notices.set(text, []);
      p.notices.get(text).push(relative(npm.root, file).split(sep).join('/'));
    }
  };
  const visit = (file, rendered, isAsset) => {
    const npm = npmPackageOf(file);
    if (npm) {
      addPackage(npm, file, rendered, isAsset);
    } else if (!isAsset && /\.([cm]?[jt]sx?)$/.test(file)) {
      const text = readFileSync(file, 'utf8');
      // A bundle (mathlib-extended's dist/main.js) names its notices file in
      // its banner; that file lists everything in it, npm packages too.
      const ws = workspacePackageOf(file);
      const shipped = ws && ws.root !== self && join(dirname(file), NOTICES_FILE);
      if (shipped && text.slice(0, 1000).includes(NOTICES_FILE) && existsSync(shipped)) {
        included.set(ws.name, readFileSync(shipped, 'utf8').trimEnd());
      } else {
        for (const n of extractNotices(text)) code.push({ ...n, where: where(file) });
      }
    }
    // An asset of a workspace package (the Roboto atlas) brings the
    // notices in that package's sources whose title names the file.
    const ws = isAsset && !npm && workspacePackageOf(file);
    if (ws) {
      for (const src of sourceFiles(ws.root)) {
        for (const n of extractNotices(readFileSync(src, 'utf8'))) {
          if (n.title.includes(basename(file))) code.push({ ...n, where: where(file) });
        }
      }
    }
    if (isAsset && /\.(ttf|otf|woff2?)$/.test(file)) {
      const notice = fontNotice(file);
      if (notice) code.push({ ...notice, where: basename(file) });
    }
  };
  for (const [file, rendered] of modules) visit(file, rendered, false);
  for (const file of assets) visit(file, true, true);
  return renderNotices({
    name,
    intro: intro ?? INTRO(name),
    code,
    packages: [...packages.values()],
    included: [...included].map(([n, text]) => ({ name: n, text })),
  });
}

/** The `/*!` notices in the sources of these modules (npm packages left out), deduplicated. */
function ownNotices(ids) {
  const seen = new Map();
  for (const id of ids) {
    const file = fileOf(id);
    if (!file || npmPackageOf(file) || !/\.([cm]?[jt]sx?)$/.test(file)) continue;
    for (const n of extractNotices(readFileSync(file, 'utf8'))) {
      const key = normalize(n.raw);
      if (!seen.has(key)) seen.set(key, n.raw);
    }
  }
  return [...seen.values()];
}

/**
 * Rollup/Vite plugin: emits THIRD_PARTY_NOTICES.txt for the bundle, and
 * puts `banner` (a `/*!` comment that names it) at the top of every
 * chunk that holds third-party code.
 *
 * - `inline: true` (a library bundle, with a source map): the banner and
 *   the `/*!` notices of the bundled Versiera sources go in through
 *   Rollup's `banner` hook, before minification; the minifier must keep
 *   `/*!` comments (terser: `comments: /^!/`). Collected at the top, the
 *   notices cannot be lost with the statement they were attached to.
 * - otherwise (the docs site, no source maps): the banner is added after
 *   minification, and the notices are in the notices file only.
 */
export function noticesPlugin({ name, intro, banner, self, inline = false, file = true } = {}) {
  const thirdParty = ids =>
    ids.some(id => {
      const file = fileOf(id);
      return file && (npmPackageOf(file) || extractNotices(readFileSync(file, 'utf8')).length);
    });
  let root = process.cwd();
  return {
    name: 'versiera-third-party-notices',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
    },
    // The dev server has no bundle to list: say where the notices are.
    configureServer(server) {
      server.middlewares.use(`/${NOTICES_FILE}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(`${NOTICES_FILE} is written by the production build (vite build).\n`);
      });
    },
    // With `inline`, a module's own `/*!` notices become plain comments
    // (same length, so its source map holds) and the banner hook puts
    // them at the top of the chunk instead, once each.
    transform(code, id) {
      if (!inline || !code.includes('/*!')) return null;
      const file = fileOf(id);
      if (!file || npmPackageOf(file)) return null;
      const out = code.replace(NOTICE_RE, m => (SPDX_RE.test(m) ? `/* ${m.slice(3)}` : m));
      return out === code ? null : { code: out, map: null };
    },
    banner(chunk) {
      const ids = Object.entries(chunk.modules)
        .filter(([, m]) => m.renderedLength > 0)
        .map(([id]) => id);
      if (!inline || !thirdParty(ids)) return '';
      return [banner, ...ownNotices(ids)].filter(Boolean).join('\n');
    },
    // Last, after Vite's own generateBundle work (its preload helper is
    // put at the top of the entry chunk there).
    generateBundle: { order: 'post', handler: generateBundle },
  };

  function generateBundle(_options, bundle) {
    const modules = new Map();
    const assets = new Set();
    for (const out of Object.values(bundle)) {
      if (out.type === 'chunk') {
        for (const [id, info] of Object.entries(out.modules)) {
          const file = fileOf(id);
          if (file) modules.set(file, (modules.get(file) ?? false) || info.renderedLength > 0);
        }
      } else {
        for (const f of out.originalFileNames ?? []) {
          const file = fileOf(f.startsWith('/') ? f : join(root, f));
          if (file) assets.add(file);
        }
      }
    }
    // `file: false`, for a worker's build (ticket 0854): its chunks get the
    // banner, and the site's own build writes the one notices file.
    if (file) {
      const text = bundleNotices({ name, intro, modules, assets, self });
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: text });
    }
    if (inline || !banner) return;
    for (const out of Object.values(bundle)) {
      if (out.type !== 'chunk' || out.map || out.code.startsWith(banner)) continue;
      if (thirdParty(Object.keys(out.modules))) out.code = `${banner}\n${out.code}`;
    }
  }
}

// ── CLI ────────────────────────────────────────────────────────────────

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node scripts/third-party-notices.mjs <package dir>');
    process.exit(2);
  }
  const { name, text } = packageNotices(dir);
  const out = join(dir, 'dist', NOTICES_FILE);
  if (text) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(`${name}: wrote dist/${NOTICES_FILE}`);
  } else {
    console.log(`${name}: no third-party notices in src/`);
  }
}
