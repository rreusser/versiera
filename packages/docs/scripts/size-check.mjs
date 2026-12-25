#!/usr/bin/env node
/* global process, Buffer, console */
/**
 * Bundle size check (ticket 0084).
 *
 * Measures, from the built `dist/` of the libraries (run `npm run
 * build:libs` first):
 *
 *   1. each published package's JavaScript, the `.js` files `npm pack`
 *      would publish (ticket 0485: tests and fixtures are left out), raw
 *      and gzip, file by file, plus its other packed files (not `.d.ts`,
 *      maps or `package.json`);
 *   2. the minimal page, `size/minimal-curve.ts`: one curve through
 *      `Plot.create`, bundled with Vite as an application would be;
 *   3. the docs site's core: the entry chunk and every chunk it imports
 *      statically, with the CSS they load. Lazily loaded chunks (dynamic
 *      `import()`: KaTeX, `@versiera/tex`'s typesetter) are reported apart;
 *   4. the gallery thumbnails (ticket 0571): the WebP files the docs
 *      build ships from `thumbnails/`, all but the drafts', both themes. A reader
 *      downloads only the ones scrolled into view, in one theme; the
 *      budget is on the total so that the repository and the deploy do
 *      not grow unnoticed;
 *   5. the TeX page, `size/tex-typesetter.ts` (ticket 0471): its core
 *      (`tex-core`, `@versiera/tex`'s entry, which must hold no KaTeX),
 *      its lazy chunk (`tex-lazy`: KaTeX and the layout walker, loaded on
 *      the first `typeset`) and its glyph tables (`tex-fonts`: one module
 *      per KaTeX font, each loaded the first time a formula uses it; the
 *      budget is on all of them, D35 A1, ticket 0622);
 *   6. the evaluation workers (D42 W4, ticket 0856): the plot's default,
 *      `size/evaluation-worker.ts` (`evaluation-worker`, the core
 *      libraries), and the docs site's, `src/evaluation-worker.ts`
 *      (`docs-evaluation-worker`, with the extended math library). A page
 *      loads one as a file of its own when a costly stage first runs; the
 *      serving side (`lazyOnly`) must never be in a page's first load.
 *
 * It fails when a budgeted size grows past the recorded size by more
 * than the tolerance (10%), or when a module that must stay lazy (the
 * `lazyOnly` list) is found in the core or the minimal page. The
 * recorded sizes are in `size-budget.json` beside this script.
 *
 *   node scripts/size-check.mjs            check (CI)
 *   node scripts/size-check.mjs --update   record the current sizes
 *   node scripts/size-check.mjs --report   also write docs/bundle-size.md
 *
 * Sizes are bytes; gzip is zlib level 9, per file. Budgets are on gzip
 * (what a reader downloads) and raw (what the browser parses).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, runnerImport } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = join(here, '..');
const repoDir = join(docsDir, '..', '..');
const budgetPath = join(here, 'size-budget.json');
const reportPath = join(repoDir, 'docs', 'bundle-size.md');

const args = new Set(process.argv.slice(2));
const UPDATE = args.has('--update');
const REPORT = args.has('--report') || UPDATE;

const PACKAGES = ['mathlib', 'core', 'mathlib-extended', 'plot', 'tex', 'editor'];

const gz = buf => gzipSync(buf, { level: 9 }).length;
const kB = n => `${(n / 1000).toFixed(1)} kB`;

// ── 1. Packages ────────────────────────────────────────────────────────

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** The files `npm pack` would publish (ticket 0485: the package's `files`). */
function packedFiles(dir) {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out)[0].files.map(f => join(dir, f.path));
}

function measurePackage(name) {
  const dir = join(repoDir, 'packages', name);
  try {
    walk(join(dir, 'dist'));
  } catch {
    throw new Error(`packages/${name}/dist is missing: run \`npm run build:libs\` first`);
  }
  const files = packedFiles(dir);
  let js = 0;
  let gzip = 0;
  let other = 0;
  for (const f of files) {
    const buf = readFileSync(f);
    if (f.endsWith('.js')) {
      js += buf.length;
      gzip += gz(buf);
    } else if (!f.endsWith('.d.ts') && !f.endsWith('.map') && !f.endsWith('package.json')) {
      other += buf.length;
    }
  }
  return { js, gzip, other };
}

// ── 2, 3. Bundles ──────────────────────────────────────────────────────

/** Which package (or node_modules dependency) a bundled module came from. */
function ownerOf(id) {
  const path = id.replace(/\?.*$/, '').split(sep).join('/');
  const nm = path.lastIndexOf('/node_modules/');
  if (nm >= 0) {
    const rest = path.slice(nm + '/node_modules/'.length).split('/');
    return rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
  }
  const m = path.match(/\/packages\/([^/]+)\//);
  if (m) return `@versiera/${m[1]}`;
  return path.startsWith('\0') ? '(virtual)' : '(other)';
}

/** A short, machine-independent name for a module id. */
function shortId(id) {
  const path = id.replace(/\?.*$/, '').split(sep).join('/');
  const nm = path.lastIndexOf('/node_modules/');
  if (nm >= 0) return path.slice(nm + '/node_modules/'.length);
  const rel = relative(repoDir, path).split(sep).join('/');
  return rel.startsWith('..') ? path : rel;
}

// What the site ships, so no drafts (ticket 2808).
const { module: draftsModule } = await runnerImport(join(docsDir, 'src/examples/drafts.ts'));
const noDrafts = draftsModule.withoutDrafts(docsDir, draftsModule.draftSlugs(docsDir));

async function bundle(config) {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    root: docsDir,
    base: './',
    plugins: [noDrafts],
    ...config,
    build: {
      write: false,
      target: 'es2022',
      reportCompressedSize: false,
      chunkSizeWarningLimit: Infinity,
      ...config.build,
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs.flatMap(o => o.output);
}

/**
 * Split an output into the chunks a page loads up front (entries and
 * their static imports, with their CSS) and the lazily loaded rest.
 */
function splitCore(output) {
  const byName = new Map(output.map(o => [o.fileName, o]));
  const core = new Set();
  const visit = name => {
    if (core.has(name)) return;
    const chunk = byName.get(name);
    if (!chunk || chunk.type !== 'chunk') return;
    core.add(name);
    for (const css of chunk.viteMetadata?.importedCss ?? []) core.add(css);
    for (const imp of chunk.imports) visit(imp);
  };
  for (const o of output) if (o.type === 'chunk' && o.isEntry) visit(o.fileName);
  const isCode = o => o.fileName.endsWith('.js') || o.fileName.endsWith('.css');
  const content = o => Buffer.from(o.type === 'chunk' ? o.code : o.source);
  const sized = o => {
    const buf = content(o);
    return { file: o.fileName, raw: buf.length, gzip: gz(buf), chunk: o };
  };
  return {
    core: output.filter(o => core.has(o.fileName) && isCode(o)).map(sized),
    lazy: output.filter(o => !core.has(o.fileName) && isCode(o)).map(sized),
  };
}

const total = parts =>
  parts.reduce((t, p) => ({ raw: t.raw + p.raw, gzip: t.gzip + p.gzip }), { raw: 0, gzip: 0 });

/** Rendered (tree-shaken, pre-minification) bytes by package and by module. */
function modulesOf(parts) {
  const byOwner = new Map();
  const byModule = [];
  for (const { chunk } of parts) {
    if (chunk.type !== 'chunk') continue;
    for (const [id, m] of Object.entries(chunk.modules)) {
      if (!m.renderedLength) continue;
      const owner = ownerOf(id);
      byOwner.set(owner, (byOwner.get(owner) ?? 0) + m.renderedLength);
      byModule.push({ id: shortId(id), owner, bytes: m.renderedLength });
    }
  }
  byModule.sort((a, b) => b.bytes - a.bytes);
  return { byOwner: [...byOwner].sort((a, b) => b[1] - a[1]), byModule };
}

/** The `lazyOnly` patterns found among the modules of `parts`, one line each. */
function leaks(parts, patterns) {
  const found = new Map();
  for (const { chunk } of parts) {
    if (chunk.type !== 'chunk') continue;
    for (const id of Object.keys(chunk.modules)) {
      const s = shortId(id);
      for (const p of patterns) if (s.includes(p)) found.set(p, [...(found.get(p) ?? []), s]);
    }
  }
  return [...found].map(([p, ids]) => `${p} (${ids.length} modules, e.g. ${ids[0]})`);
}

// ── Run ────────────────────────────────────────────────────────────────

const budget = JSON.parse(readFileSync(budgetPath, 'utf8'));
const tolerance = budget.tolerance;

const packages = Object.fromEntries(
  PACKAGES.map(name => [`@versiera/${name}`, measurePackage(name)])
);

const minimalOut = await bundle({
  build: { rollupOptions: { input: join(docsDir, 'size', 'minimal-curve.ts') } },
});
const minimal = splitCore(minimalOut);

const docsOut = await bundle({
  build: { rollupOptions: { input: join(docsDir, 'index.html') } },
});
const docs = splitCore(docsOut);
const thumbs = docsOut
  .filter(o => o.type === 'asset' && o.fileName.endsWith('.webp'))
  .map(o => Buffer.from(o.source));
if (thumbs.length === 0) throw new Error('the docs build ships no thumbnails: see ticket 0571');

const texOut = await bundle({
  build: { rollupOptions: { input: join(docsDir, 'size', 'tex-typesetter.ts') } },
});
const tex = splitCore(texOut);
/** A font's glyph table (`@versiera/tex`'s `dist/glyphs/<font>.js`), or undefined. */
const fontOf = p => {
  const m = /packages\/tex\/dist\/glyphs\/(.+)\.js$/.exec(shortId(p.chunk.facadeModuleId ?? ''));
  return m && m[1] !== 'fonts' ? m[1] : undefined;
};
const texJs = tex.lazy.filter(p => p.file.endsWith('.js'));
const texLazy = texJs.filter(p => !fontOf(p));
const texFonts = texJs.filter(p => fontOf(p));
// The fonts of a typical label formula with a large operator (`\sum_{k=1}^{N}` in `fourier-gibbs`).
const TEX_LABEL_FONTS = ['Main-Regular', 'Math-Italic', 'Size2-Regular'];
// KaTeX must be somewhere in the output (in the lazy chunk; the
// `lazyOnly` check below reports it if it leaked into the core).
const holdsKatex = p => Object.keys(p.chunk.modules ?? {}).some(id => id.includes('katex'));
if (![...tex.core, ...texLazy].some(holdsKatex)) {
  throw new Error('size/tex-typesetter.ts bundles no KaTeX: is @versiera/tex built?');
}
if (texFonts.length !== 18) {
  throw new Error(`size/tex-typesetter.ts: ${texFonts.length} font chunks, expected 18`);
}

/** A worker's module bundled as a page would load it: one file, all of it. */
const workerSize = async entry => {
  const out = splitCore(await bundle({ build: { rollupOptions: { input: entry } } }));
  if (out.lazy.length > 0)
    throw new Error(`${entry}: a worker must be one file, not ${1 + out.lazy.length}`);
  return total(out.core);
};
const workers = {
  'evaluation-worker': await workerSize(join(docsDir, 'size', 'evaluation-worker.ts')),
  'docs-evaluation-worker': await workerSize(join(docsDir, 'src', 'evaluation-worker.ts')),
};

const measured = {
  packages: Object.fromEntries(
    Object.entries(packages).map(([k, v]) => [k, { raw: v.js, gzip: v.gzip }])
  ),
  'minimal-curve': total(minimal.core),
  'docs-core': total(docs.core),
  'docs-thumbnails': {
    raw: thumbs.reduce((n, b) => n + b.length, 0),
    gzip: thumbs.reduce((n, b) => n + gz(b), 0),
  },
  'tex-core': total(tex.core),
  'tex-lazy': total(texLazy),
  'tex-fonts': total(texFonts),
  ...workers,
};

// Compare.
const failures = [];
const notes = [];
const rows = [];
const compare = (label, now, was) => {
  for (const key of ['raw', 'gzip']) {
    const limit = was ? Math.round(was[key] * (1 + tolerance)) : undefined;
    const status = !was
      ? 'new'
      : now[key] > limit
        ? 'OVER'
        : now[key] < was[key] * (1 - tolerance)
          ? 'shrank'
          : 'ok';
    rows.push({ label, key, now: now[key], was: was?.[key], limit, status });
    if (status === 'OVER') {
      failures.push(
        `${label} ${key}: ${kB(now[key])} is over its budget ${kB(limit)} ` +
          `(recorded ${kB(was[key])} + ${tolerance * 100}%)`
      );
    }
    if (status === 'shrank') notes.push(`${label} ${key} shrank by more than ${tolerance * 100}%`);
    if (status === 'new') failures.push(`${label} has no recorded size: run with --update`);
  }
};
for (const [k, v] of Object.entries(measured.packages))
  compare(k, v, budget.measured.packages?.[k]);
compare('minimal-curve', measured['minimal-curve'], budget.measured['minimal-curve']);
compare('docs-core', measured['docs-core'], budget.measured['docs-core']);
compare('docs-thumbnails', measured['docs-thumbnails'], budget.measured['docs-thumbnails']);
compare('tex-core', measured['tex-core'], budget.measured['tex-core']);
compare('tex-lazy', measured['tex-lazy'], budget.measured['tex-lazy']);
compare('tex-fonts', measured['tex-fonts'], budget.measured['tex-fonts']);
for (const k of Object.keys(workers)) compare(k, measured[k], budget.measured[k]);

for (const [label, parts] of [
  ['docs-core', docs.core],
  ['minimal-curve', minimal.core],
  ['tex-core', tex.core],
]) {
  for (const leak of leaks(parts, budget.lazyOnly)) {
    failures.push(`${label} loads ${leak} up front; it must stay behind a dynamic import()`);
  }
}

// Print.
const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);
console.log('Bundle size check (ticket 0084)\n');
console.log(
  `${pad('', 24)}${pad('', 6)}${padL('now', 12)}${padL('recorded', 12)}${padL('budget', 12)}`
);
for (const r of rows) {
  console.log(
    `${pad(r.label, 24)}${pad(r.key, 6)}${padL(kB(r.now), 12)}${padL(r.was === undefined ? '—' : kB(r.was), 12)}${padL(r.limit === undefined ? '—' : kB(r.limit), 12)}  ${r.status}`
  );
}
console.log(
  `\nGallery thumbnails: ${thumbs.length} files, ${kB(measured['docs-thumbnails'].raw)}, ` +
    `${kB(measured['docs-thumbnails'].raw / thumbs.length)} each on average, ` +
    `largest ${kB(Math.max(...thumbs.map(b => b.length)))}`
);
console.log('\nLazily loaded chunks of the docs site (not budgeted):');
for (const l of docs.lazy.filter(p => p.file.endsWith('.js'))) {
  const from = l.chunk.facadeModuleId ? shortId(l.chunk.facadeModuleId) : '';
  console.log(`  ${pad(l.file, 34)}${padL(kB(l.raw), 11)}${padL(kB(l.gzip), 11)} gzip  ${from}`);
}
if (minimal.lazy.length) {
  console.log('\nLazily loaded chunks of the minimal page:');
  for (const l of minimal.lazy)
    console.log(`  ${pad(l.file, 34)}${padL(kB(l.raw), 11)}${padL(kB(l.gzip), 11)} gzip`);
}
console.log('\nThe TeX page (size/tex-typesetter.ts), lazily loaded:');
for (const l of texJs) {
  const font = fontOf(l) ? `  font ${fontOf(l)}` : '';
  console.log(`  ${pad(l.file, 34)}${padL(kB(l.raw), 11)}${padL(kB(l.gzip), 11)} gzip${font}`);
}
const labelFonts = total(texFonts.filter(p => TEX_LABEL_FONTS.includes(fontOf(p))));
console.log(
  `  first formula (a label with a large operator: ${TEX_LABEL_FONTS.join(', ')}): ` +
    `${kB(measured['tex-lazy'].gzip + labelFonts.gzip)} gzip ` +
    `(${kB(measured['tex-lazy'].gzip)} + fonts ${kB(labelFonts.gzip)})`
);
for (const n of notes) console.log(`\nnote: ${n}; run with --update to lower the budget`);

// Record.
if (UPDATE) {
  budget.measured = measured;
  writeFileSync(budgetPath, `${JSON.stringify(budget, null, 2)}\n`);
  console.log(`\nRecorded the current sizes in ${relative(repoDir, budgetPath)}`);
}

// The public mirror has no docs/ to write it in.
if (REPORT && existsSync(dirname(reportPath))) {
  // Formatted as the repo's Prettier would, so a rewrite diffs only in numbers.
  let text = renderReport();
  try {
    const prettier = await import('prettier');
    const options = (await prettier.resolveConfig(reportPath)) ?? {};
    text = await prettier.format(text, { ...options, parser: 'markdown' });
  } catch {
    // Prettier missing: write it unformatted.
  }
  writeFileSync(reportPath, text);
  console.log(`Wrote ${relative(repoDir, reportPath)}`);
}

if (failures.length && !UPDATE) {
  console.error(`\nFAILED:\n${failures.map(f => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(UPDATE ? '' : '\nOK');

function renderReport() {
  const mm = modulesOf(minimal.core);
  const dm = modulesOf(docs.core);
  const table = (head, body) =>
    [
      `| ${head.join(' | ')} |`,
      `|${head.map(() => '---').join('|')}|`,
      ...body.map(r => `| ${r.join(' | ')} |`),
    ].join('\n');
  const pkgRows = Object.entries(packages).map(([k, v]) => [
    `\`${k}\``,
    kB(v.js),
    kB(v.gzip),
    kB(v.other),
  ]);
  const top = (list, n) => list.slice(0, n).map(m => [`\`${m.id}\``, m.owner, kB(m.bytes)]);
  const owners = list => list.map(([o, b]) => [o, kB(b)]);
  const lazyRows = docs.lazy
    .filter(p => p.file.endsWith('.js'))
    .map(l => [
      l.chunk.facadeModuleId ? `\`${shortId(l.chunk.facadeModuleId)}\`` : '(shared)',
      kB(l.raw),
      kB(l.gzip),
    ]);
  const complexModules = mm.byModule.filter(m =>
    /complex-field|builtin-complex|complex-wgsl|domain-color/i.test(m.id)
  );
  return `# Bundle size

Generated by \`npm run size -- --report\` (\`packages/docs/scripts/size-check.mjs\`,
ticket 0084). CI runs \`npm run size\`, which fails when a budgeted size grows
more than ${tolerance * 100}% past the size recorded in
\`packages/docs/scripts/size-budget.json\`, or when a module in its
\`lazyOnly\` list (${budget.lazyOnly.map(p => `\`${p}\``).join(', ')}) is loaded
up front. After an intended change, \`npm run size -- --update\` records the new
sizes and rewrites this report.

Sizes are minified bytes; gzip is level 9, per file. Module sizes are
Rollup's rendered length: after tree-shaking, before minification, so they
rank modules but do not add up to the minified size.

## Packages (what \`npm pack\` publishes)

${table(['package', 'JS', 'JS gzip', 'other files (font, …)'], pkgRows)}

## The minimal page: one curve

\`packages/docs/size/minimal-curve.ts\`: \`Plot.create\` and one cell,
\`y = sin(x)\`, bundled by Vite for the browser.

**${kB(measured['minimal-curve'].raw)}, ${kB(measured['minimal-curve'].gzip)} gzip.**

By package:

${table(['package', 'rendered'], owners(mm.byOwner))}

Largest modules:

${table(['module', 'package', 'rendered'], top(mm.byModule, 15))}

Every renderer but the curve's is a dynamic \`import()\` (ticket 0484), loaded
the first time a cell draws its kind; the implicit-curve renderer loads the
evaluator's contour code (\`contour.js\`) with it (ticket 0517):
${
  minimal.lazy
    .filter(l => l.file.endsWith('.js'))
    .map(
      l =>
        `\`${l.chunk.facadeModuleId ? shortId(l.chunk.facadeModuleId).split('/').pop() : '(shared)'}\` ${kB(l.raw)}`
    )
    .join(', ') || 'none'
}.
A curve-only page still carries the complex library
(${complexModules.length ? complexModules.map(m => `\`${m.id.split('/').pop()}\` ${kB(m.bytes)}`).join(', ') : 'none found'}):
the plot is a complex-domain consumer (\`view.complex\`), so D12 composes
\`builtin-complex\` into its one registry, and \`plot.set\` plans synchronously,
so the registry cannot wait for a module. It is not only for complex cells:
the pipeline computes over ℂ (D30), so a real curve such as
\`y = abs((-1)^x)\` calls a complex overload, and whether one does is known
only once the cell is typed against the registry (ticket 0517).

## TeX: \`@versiera/tex\` (opt-in)

\`packages/docs/size/tex-typesetter.ts\`: \`createTexTypesetter()\` and one
\`typeset\` call (ticket 0471, D35 X2). Importing the package loads its entry
only, **${kB(measured['tex-core'].raw)}, ${kB(measured['tex-core'].gzip)} gzip**,
with no KaTeX (checked: \`katex\` is in \`lazyOnly\`). The first
\`typeset\` loads KaTeX and the layout walker as one chunk (D35 A1, ticket 0622):
**${kB(measured['tex-lazy'].raw)}, ${kB(measured['tex-lazy'].gzip)} gzip**, budgeted as
\`tex-lazy\`. The glyph outlines are one module per KaTeX font, each loaded
the first time a formula uses it: all ${texFonts.length} are
**${kB(measured['tex-fonts'].raw)}, ${kB(measured['tex-fonts'].gzip)} gzip**, budgeted as
\`tex-fonts\`. A typical docs label with a large operator needs ${TEX_LABEL_FONTS.map(f => `\`${f}\``).join(', ')}:
${kB(labelFonts.gzip)} gzip, so its first formula costs
${kB(measured['tex-lazy'].gzip + labelFonts.gzip)} gzip. A page that already loads
KaTeX (the docs site does) shares it.

## The evaluation workers

A plot computes a costly drawing in a worker (D42 W4): a file of its own,
which a page fetches when such a drawing first runs, never in its first load
(checked: \`packages/plot/dist/evaluation-worker\` and
\`packages/core/dist/worker/serve\` are in \`lazyOnly\`). The client that
talks to it, \`packages/core/dist/worker/client.js\`, is in the plot's
first load.

${table(
  ['worker', 'size', 'gzip'],
  [
    ["`evaluation-worker`: the plot's own (core libraries)", 'evaluation-worker'],
    ["`docs-evaluation-worker`: the docs site's (standard library)", 'docs-evaluation-worker'],
  ].map(([label, k]) => [label, kB(measured[k].raw), kB(measured[k].gzip)])
)}

## The docs site

Core (the entry and its static imports, with their CSS):
**${kB(measured['docs-core'].raw)}, ${kB(measured['docs-core'].gzip)} gzip.**

${table(['package', 'rendered'], owners(dm.byOwner.slice(0, 12)))}

Gallery thumbnails (ticket 0571), budgeted as \`docs-thumbnails\`:
${thumbs.length} WebP files (one per example and theme; identical pictures share a file), **${kB(measured['docs-thumbnails'].raw)}**
in all (WebP does not gzip). A reader loads only those scrolled into view, in one
theme. \`npm run thumbnails\` writes them; see \`docs/conventions.md\`.

Lazily loaded (not budgeted; loaded on first use):

${table(['chunk', 'size', 'gzip'], lazyRows)}
`;
}
