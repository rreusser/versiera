/**
 * The KaTeX overlay battery (ticket 0624; ticket 0616's `run.mjs coverage`).
 *
 * `@versiera/tex` lays out KaTeX's internal tree with its own walker, so a
 * KaTeX upgrade can change what the walker reads without any type error.
 * This puts every command and environment KaTeX defines (scraped from its
 * source, in the first form KaTeX accepts) through `@versiera/tex` and
 * overlays each outline on KaTeX's own rendering in headless Chromium, at
 * 40 px/em. For each form it measures "near": the share of each layer's
 * ink within 1 px of the other's, the smaller of the two directions.
 *
 * It fails when
 *   - a form that draws ink has near < 0.99 and is not listed in
 *     `katex-battery.json`'s `below` (or falls further than listed);
 *   - a form is a walker error not listed in `errors`, or with another
 *     message, or a listed error now lays out (re-record);
 *   - the KaTeX version is not the recorded one.
 *
 *   npm run test:katex                       the battery
 *   npm run test:katex -- --update           re-record katex-battery.json
 *   npm run test:katex -- '\boxed{x}' …      overlay just these forms, and
 *                                            write their pictures
 *   npm run test:katex -- --extra            the same for the EXTRA forms
 *
 * Run it on every KaTeX upgrade (with `npm run glyphs` and `npm run golden`
 * in packages/tex). Needs `npm run build:libs` and Chromium
 * (`npx playwright install chromium`). Failing forms are drawn, the walker
 * in red over KaTeX in blue, to `test-output/katex-battery/`.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import katex from 'katex';
import { chromium, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { createTexTypesetter, isTexError, type Outline } from '@versiera/tex';
import { CHROMIUM_ARGS, collectErrors, defineName, serve } from './site.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'test-output', 'katex-battery');
const siteDir = join(outDir, 'site');
const expectFile = join(here, 'katex-battery.json');
const require = createRequire(import.meta.url);
const katexDir = dirname(require.resolve('katex/package.json'));
const PX = 40;
const NEAR = 0.99;
const BATCH = 60;

/** Constructs the scrape misses, because they need context or arguments (ticket 0623). */
const EXTRA = [
  String.raw`\boxed{\frac{a}{b}}`,
  String.raw`x + \fbox{text} + y`,
  String.raw`\fcolorbox{red}{yellow}{x} + \fcolorbox{blue}{white}{text}`,
  String.raw`\colorbox{yellow}{a+b}`,
  String.raw`\cancel{x+y} + \bcancel{5} + \xcancel{\frac{a}{b}}`,
  String.raw`\sout{abc}\,\angl{n}`,
  String.raw`a_{\cancel{xy}}`,
  String.raw`\begin{array}{c:c|c} a & b & c \\ \hdashline d & e & f \\ \hline g & h & i \end{array}`,
  String.raw`x^2 + y^2 = 1 \tag{1}`,
  String.raw`\begin{align} a &= b + c \\ d &= \frac{e}{f} \end{align}`,
  String.raw`\begin{gather} a = b \\ c = d \nonumber \\ e = f \end{gather}`,
  String.raw`\frac{a}{b} \newline x \newline \sum_{k=1}^n k`,
  String.raw`a + b \\ c`,
  String.raw`\pmb{\alpha + x}`,
];

interface Expect {
  katex: string;
  /** Walker errors, by form label: the message. */
  errors: Record<string, string>;
  /** Forms that draw below NEAR today, by label: their near. */
  below: Record<string, number>;
}

const args = process.argv.slice(2);
const update = args.includes('--update');
const only = args.includes('--extra') ? ['--extra'] : args.filter(a => !a.startsWith('--'));

/** Every command and environment KaTeX defines, each in the first form it accepts. */
function forms(): { tried: number; rejected: string[]; list: [string, string][] } {
  const src = (f: string) => readFileSync(join(katexDir, 'src', f), 'utf8');
  const names = new Set<string>();
  const grab = (text: string, re: RegExp) => {
    for (const m of text.matchAll(re)) names.add(m[1].replace(/\\\\/g, '\\'));
  };
  grab(src('symbols.ts'), /defineSymbol\([^)]*?"(\\\\[A-Za-z]+)"/g);
  grab(src('macros.ts'), /defineMacro\("(\\\\[A-Za-z]+)"/g);
  for (const f of readdirSync(join(katexDir, 'src', 'functions')).filter(f => f.endsWith('.ts'))) {
    grab(src(`functions/${f}`), /"(\\\\[A-Za-z]+)"/g);
  }
  const envs = new Set<string>();
  for (const f of readdirSync(join(katexDir, 'src', 'environments'))) {
    if (!f.endsWith('.ts')) continue;
    for (const m of src(`environments/${f}`).matchAll(/names: \[([^\]]*)\]/g)) {
      for (const n of m[1].matchAll(/"([A-Za-z*]+)"/g)) envs.add(n[1]);
    }
  }
  const ok = (s: string) => {
    try {
      katex.renderToString(s, { throwOnError: true, strict: 'ignore', displayMode: true });
      return true;
    } catch {
      return false;
    }
  };
  const list: [string, string][] = [];
  const rejected: string[] = [];
  const tryOne = (label: string, candidates: string[]) => {
    const f = candidates.find(ok);
    if (f) list.push([label, f]);
    else rejected.push(label);
  };
  const skip = ['\\show', '\\message', '\\errmessage'];
  for (const n of [...names].filter(n => !skip.includes(n)).sort()) {
    tryOne(n, [n, `${n}{x}`, `${n}{x}{y}`, `${n}{x}{y}{z}`, `${n}{2}{x}`, `${n}[x]{y}`, `${n} x`]);
  }
  for (const e of [...envs].sort()) {
    tryOne(`{${e}}`, [
      `\\begin{${e}} a & b \\\\ c & d \\end{${e}}`,
      `\\begin{${e}}{cc} a & b \\\\ c & d \\end{${e}}`,
      `\\begin{${e}}{2} a & b \\\\ c & d \\end{${e}}`,
    ]);
  }
  return { tried: names.size - skip.length + envs.size, rejected, list };
}

/** An outline as one SVG path, em units, y up. */
function pathD(o: Outline): string {
  let d = '';
  for (const p of o.parts) {
    const s = p.segments;
    let px = NaN;
    let py = NaN;
    for (let k = 0; k < s.length; k += 4) {
      if (s[k] !== px || s[k + 1] !== py) d += `M${s[k].toFixed(4)} ${s[k + 1].toFixed(4)}`;
      d += `L${s[k + 2].toFixed(4)} ${s[k + 3].toFixed(4)}`;
      px = s[k + 2];
      py = s[k + 3];
    }
  }
  return d;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="katex/katex.css">
<style>
body { margin: 8px; font: 12px sans-serif; background: #fff; }
.row { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 6px; border-top: 1px solid #ddd; padding-top: 4px; }
.label { width: 300px; flex: none; word-break: break-all; }
.label code { color: #555; }
.panel { position: relative; flex: none; border: 1px solid #eee; overflow: hidden; }
.layer { position: absolute; overflow: visible; }
.panel .katex-display { margin: 0; text-align: left; display: inline-block; }
.panel .katex-display > .katex { display: inline-block; }
.panel .katex { font-size: ${PX}px; }
.dom { color: rgb(0, 90, 255); opacity: 0.55; }
/* The canvas draws no backgrounds (\\colorbox, ticket 0623), and numbers
   each formula's equations from (1), where a page counts on. */
.dom .colorbox, .dom .fcolorbox { background: none !important; }
.row { counter-reset: katexEqnNo; }
.kw path { fill: rgb(255, 0, 0); fill-opacity: 0.55; }
body.solo .layer, body.solo .label { visibility: hidden; }
body.solo .label, body.solo .panel, body.solo .row { border-color: #fff; }
body.solo.show-dom .dom, body.solo.show-kw .kw { visibility: visible; opacity: 1; color: #000; }
body.solo path { fill: #000; fill-opacity: 1; }
/* The outline has one color: KaTeX's colored text is ink too (\\blueA's
   light blue has no channel below the threshold), \\phantom's transparent is not. */
body.solo .dom [style*="color"]:not([style*="transparent"]) { color: #000 !important; }
</style><body></body>`;

interface Row {
  label: string;
  src: string;
  outline: Outline;
}

/** Overlay `rows` on KaTeX's rendering; returns each row's near, and draws the failures. */
async function overlay(page: Page, rows: Row[], shots: Set<number>, shotName: string) {
  const body = rows
    .map((r, i) => {
      const o = r.outline;
      // Room for ink beyond the struts (`\\cancel`'s lines reach below).
      const top = Math.max(o.ascent, ...o.parts.map(p => p.bbox[3]));
      const bottom = Math.max(o.descent, ...o.parts.map(p => -p.bbox[1]));
      // KaTeX's line box reaches at least 0.9 em up and 0.35 em down.
      const H = Math.ceil((Math.max(top, 0.9) + Math.max(bottom, 0.35) + 0.6) * PX);
      const W = Math.ceil((o.width + 0.6) * PX);
      const html = katex.renderToString(r.src, {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        output: 'html',
      });
      return `<div class="row" data-i="${i}" data-w="${o.width}">
  <div class="label">${escapeHtml(r.label)} <code>${escapeHtml(r.src)}</code></div>
  <div class="panel" style="width:${W}px;height:${H}px">
    <div class="layer dom" style="left:${0.3 * PX}px;top:${Math.round((0.3 + Math.max(0, top - Math.max(o.ascent, 0.9))) * PX)}px">${html}</div>
    <svg class="layer kw" width="1" height="1"><path transform="scale(${PX},${-PX})" d="${pathD(o)}"/></svg>
  </div>
</div>`;
    })
    .join('\n');
  const geo = await page.evaluate(
    async ({ body, PX }) => {
      document.body.className = '';
      document.body.innerHTML = body;
      await document.fonts.ready;
      // The walker's outline on KaTeX's own baseline-left origin.
      return [...document.querySelectorAll<HTMLElement>('.row')].map(row => {
        const p = row.querySelector<HTMLElement>('.panel')!;
        const k = p.querySelector<HTMLElement>('.katex-html')!;
        const kw = p.querySelector<SVGElement>('.kw')!;
        // KaTeX puts a tag at the page's right edge; the walker a quad
        // after the formula (ticket 0623): give the page that width.
        const tag = k.querySelector<HTMLElement>(':scope > .katex-tag');
        if (tag) {
          const tw = tag.getBoundingClientRect().width;
          k.style.width = `${Number(row.dataset.w) * PX - tw - PX}px`;
          k.style.paddingRight = `${tw + PX}px`;
        }
        const pr = p.getBoundingClientRect();
        const strut = k.querySelector<HTMLElement>('.katex-strut')!;
        const D = -(parseFloat(strut.style.verticalAlign) || 0) * PX;
        const sr = strut.getBoundingClientRect();
        const kr = k.getBoundingClientRect();
        kw.style.left = `${kr.left - pr.left - p.clientLeft}px`;
        kw.style.top = `${sr.bottom - D - pr.top - p.clientTop}px`;
        const g = (e: Element) => {
          const b = e.getBoundingClientRect();
          return [b.left + scrollX, b.top + scrollY, b.width, b.height].map(Math.round);
        };
        return { panel: g(p), row: g(row) };
      });
    },
    { body, PX }
  );
  const solo: Record<string, PNG> = {};
  for (const layer of ['dom', 'kw']) {
    await page.evaluate(l => (document.body.className = `solo show-${l}`), layer);
    solo[layer] = PNG.sync.read(await page.screenshot({ fullPage: true }));
  }
  if (shots.size) {
    await page.evaluate(() => (document.body.className = ''));
    const all = PNG.sync.read(await page.screenshot({ fullPage: true }));
    for (const i of shots) {
      const [x, y, w, h] = geo[i].row;
      const png = new PNG({
        width: Math.min(w, all.width - x),
        height: Math.min(h, all.height - y),
      });
      PNG.bitblt(all, png, x, y, png.width, png.height, 0, 0);
      const name = `${shotName}-${i}-${rows[i].label.replace(/[^A-Za-z0-9]+/g, '_')}.png`;
      writeFileSync(join(outDir, name), PNG.sync.write(png));
    }
  }
  return geo.map(g => near(solo.dom, solo.kw, g.panel));
}

/** Within 1 px of the other layer's ink, the smaller share of the two directions. */
function near(a: PNG, b: PNG, [x0, y0, w, h]: number[]): number {
  const ink = (img: PNG) => {
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = 4 * ((y0 + y) * img.width + x0 + x);
        m[y * w + x] = Math.min(img.data[k], img.data[k + 1], img.data[k + 2]) < 128 ? 1 : 0;
      }
    }
    return m;
  };
  const ma = ink(a);
  const mb = ink(b);
  const touches = (m: Uint8Array, x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx;
        const Y = y + dy;
        if (X >= 0 && Y >= 0 && X < w && Y < h && m[Y * w + X]) return true;
      }
    }
    return false;
  };
  let na = 0;
  let ca = 0;
  let nb = 0;
  let cb = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (ma[k]) {
        ca++;
        if (touches(mb, x, y)) na++;
      }
      if (mb[k]) {
        cb++;
        if (touches(ma, x, y)) nb++;
      }
    }
  }
  return ca && cb ? Math.min(na / ca, nb / cb) : ca || cb ? 0 : NaN;
}

async function main() {
  const t0 = Date.now();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(siteDir, { recursive: true });
  symlinkSync(join(katexDir, 'dist'), join(siteDir, 'katex'));
  writeFileSync(join(siteDir, 'index.html'), PAGE);

  const scraped = only.length ? null : forms();
  const list: [string, string][] = scraped
    ? [...scraped.list, ...EXTRA.map((s): [string, string] => [s, s])]
    : (args.includes('--extra') ? EXTRA : only).map(s => [s, s]);
  const tex = createTexTypesetter();
  const errors: Record<string, string> = {};
  const rows: Row[] = [];
  for (const [label, src] of list) {
    const r = await tex.typeset(src);
    if (isTexError(r)) errors[label] = r.error;
    else if (r.parts.length) rows.push({ label, src, outline: r });
  }

  const { server, base } = await serve(siteDir);
  const browser = await chromium.launch({ args: CHROMIUM_ARGS });
  const nearBy: Record<string, number> = {};
  const said: string[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await defineName(context);
    const page = await context.newPage();
    collectErrors(page, said);
    await page.goto(`${base}index.html`);
    for (let b = 0; b < rows.length; b += BATCH) {
      const batch = rows.slice(b, b + BATCH);
      const values = await overlay(page, batch, new Set(), '');
      const bad = new Set(values.flatMap((v, i) => (v < NEAR || only.length ? [i] : [])));
      if (bad.size) await overlay(page, batch, bad, `batch${b / BATCH}`);
      batch.forEach((r, i) => (nearBy[r.label] = values[i]));
    }
  } finally {
    await browser.close();
    server.close();
  }

  const values = Object.values(nearBy);
  const below = Object.fromEntries(
    Object.entries(nearBy)
      .filter(([, v]) => v < NEAR)
      .map(([k, v]) => [k, Math.round(v * 1000) / 1000])
  );
  if (scraped) {
    console.log(
      `${scraped.tried} commands and environments: ${scraped.list.length} accepted by KaTeX ` +
        `(${scraped.rejected.length} rejected in every trial form), and ${EXTRA.length} forms in context`
    );
  }
  console.log(
    `${list.length - Object.keys(errors).length} laid out, ${rows.length} with ink, ` +
      `${Object.keys(errors).length} walker errors`
  );
  console.log(
    `near ≥ ${NEAR}: ${values.filter(v => v >= NEAR).length} of ${values.length} ` +
      `(${((Date.now() - t0) / 1000).toFixed(0)} s)`
  );
  for (const [k, v] of Object.entries(below)) console.log(`  below ${NEAR}: ${k} ${v}`);
  for (const [k, v] of Object.entries(errors)) console.log(`  error: ${k}: ${v}`);

  if (only.length) {
    for (const [k, v] of Object.entries(nearBy)) console.log(`${k}\tnear ${v.toFixed(3)}`);
    console.log(`pictures: ${outDir}`);
    return;
  }
  const actual: Expect = { katex: katex.version, errors, below };
  if (update) {
    writeFileSync(expectFile, JSON.stringify(actual, null, 2) + '\n');
    console.log(`wrote ${expectFile}`);
    return;
  }
  const expected = JSON.parse(readFileSync(expectFile, 'utf8')) as Expect;
  const failures = said.map(e => `the page: ${e}`);
  if (expected.katex !== katex.version) {
    failures.push(`KaTeX ${katex.version}, recorded with ${expected.katex}`);
  }
  for (const [k, v] of Object.entries(errors)) {
    if (expected.errors[k] === undefined) failures.push(`new walker error: ${k}: ${v}`);
    else if (expected.errors[k] !== v) failures.push(`${k}: error now "${v}"`);
  }
  for (const k of Object.keys(expected.errors)) {
    if (errors[k] === undefined && list.some(([l]) => l === k)) {
      failures.push(`${k} is no longer an error (re-record with --update)`);
    }
  }
  for (const [k, v] of Object.entries(below)) {
    const was = expected.below[k];
    if (was === undefined) failures.push(`${k}: near ${v} < ${NEAR}`);
    else if (v < was - 0.05) failures.push(`${k}: near ${v}, recorded ${was}`);
  }
  if (failures.length) {
    for (const f of failures) console.log(`FAIL  ${f}`);
    console.log(`${failures.length} failures; pictures of the forms below ${NEAR}: ${outDir}`);
    process.exitCode = 1;
  } else {
    console.log('ok');
  }
}

await main();
