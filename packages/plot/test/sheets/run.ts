/**
 * The plot's test sheets (D23 A4 T1, T4, T5, T7; ticket 2425). A sheet
 * (`<name>.json` in this directory, format in `sheet.ts`, how to write one
 * in `README.md`) is drawn as a grid of small plots, each under its
 * caption, and kept as one picture, `images/<name>.png`.
 *
 *   npm run test:sheets -- lines        sheets whose name contains a word
 *   npm run test:sheets -- --changed    the sheets covering files changed against main
 *   npm run test:sheets                 every sheet
 *   npm run test:sheets -- --update     rewrite the baselines that moved
 *   npm run test:sheets -- --phases     each sheet's phase times, when each tile went idle, and what it compiled
 *   npm run test:sheets -- --jobs 2     browsers (default: half the CPUs, at most 6)
 *   npm run test:sheets -- --serve lines   serve the sheet page and print its URL, for a person
 *
 * No docs site and no build of the plot: esbuild bundles `page.ts` with the
 * plot's source (`@versiera/core` and the extended math library from their
 * `dist/`, `npm run build:libs` once), and a small server serves it. Then:
 *
 * 1. the sheet page draws every tile (`initSharedDevice`: one shared device);
 * 2. each tile's moves are made one tile at a time, and the tile fails if
 *    they built a shader module or a pipeline (T4);
 * 3. a tile fails on an error diagnostic, and a tile or the sheet on a
 *    console error, as the docs image cases do;
 * 4. one screenshot of the page, each tile's canvas read back exactly and
 *    put in its place. Captions are the page's text, which differs between
 *    machines, so only the plots are compared, tile by tile, and a failure
 *    names the tile and what it pins. The actual and diff pictures go to
 *    `test-output/sheets/`.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { CHROMIUM_ARGS, changedFiles, collectErrors, defineName, servePages } from '../browser.js';
import { initSharedDevice } from './shared-device.js';
import {
  MAX_DIFF_PIXELS,
  THRESHOLD,
  baselineName,
  isSheetFile,
  parseSheet,
  sheetLayout,
  sheetThemes,
  selectSheets,
  splitTiles,
  type MoveValue,
  type Rect,
  type Sheet,
  type SheetTheme,
} from './sheet.js';

const here = dirname(fileURLToPath(import.meta.url));
const plotDir = join(here, '..', '..');
const baselineDir = join(here, 'images');
const outDir = join(plotDir, 'test-output', 'sheets');
const TIMEOUT_MS = 120_000;

/** Every sheet in this directory, by name. Throws on one that does not parse. */
export function loadSheets(): Sheet[] {
  return readdirSync(here)
    .filter(isSheetFile)
    .sort()
    .map(f => parseSheet(f.slice(0, -5), JSON.parse(readFileSync(join(here, f), 'utf8'))));
}

// ── In the page ────────────────────────────────────────────────────────

/**
 * Runs before the page's scripts: a stopped clock. `initSharedDevice` runs
 * after it: one GPU device for every tile, which hands back the object it
 * already made for an identical shader module, layout or pipeline, and
 * counters on the GPU objects a move must not build.
 */
function initSheetPage(): void {
  const t0 = performance.now();
  performance.now = () => t0;
}

interface PagePlot {
  setValue(name: string, v: MoveValue): void;
  getValue(name: string): MoveValue | undefined;
  whenIdle(): Promise<void>;
  diagnostics(): { severity: string; phase: string; message: string; cellId?: string }[];
  pick(x: number, y: number, options?: { radius?: number }): Promise<unknown>;
  select(cellId: string | null, member?: number): void;
  view: {
    viewport: { xRange: [number, number]; yRange: [number, number] };
    plotRect: { x: number; y: number; width: number; height: number };
  };
}
type PageWindow = {
  versieraSheet?: { name: string; plots: Promise<(PagePlot | null | undefined)[]> };
  __gpuCreates: { shaderModules: number; pipelines: number };
  __gpuCompiled: { shaderModules: number; pipelines: number };
};

/** In the page: wait for every tile to draw (and pick once each). Returns the tiles with no plot. */
async function paintInPage(pick: boolean): Promise<{ missing: number[]; ms: number[] }> {
  const w = window as unknown as PageWindow;
  const t0 = Date.now();
  while (!w.versieraSheet) await new Promise(r => setTimeout(r, 10));
  const plots = await w.versieraSheet.plots;
  // When each tile went idle, from the start (wall clock: `performance.now` is stopped).
  const ms = plots.map(() => 0);
  await Promise.all(plots.map((p, i) => p?.whenIdle().then(() => (ms[i] = Date.now() - t0))));
  if (pick) {
    const boxes = Array.from(document.querySelectorAll('.sheet .tile'));
    for (let i = 0; i < plots.length; i++) {
      const box = boxes[i]!.getBoundingClientRect();
      await plots[i]?.pick(box.width / 2, box.height / 2, { radius: 4 });
    }
  }
  // `undefined`: a tile this page does not draw (`splitTiles`).
  return { missing: plots.flatMap((p, i) => (p === null ? [i] : [])), ms };
}

/** In the page: make tile `i`'s moves in `steps` equal steps, as a drag would. */
async function moveInPage(args: {
  i: number;
  moves: Record<string, unknown>;
  steps: number;
  select?: { cell: string; member?: number };
  pointer?: [number, number];
}): Promise<{ problem?: string; created: number }> {
  const w = window as unknown as PageWindow;
  const plot = (await w.versieraSheet!.plots)[args.i];
  if (!plot) return { problem: 'no plot', created: 0 };
  const before = w.__gpuCreates.shaderModules + w.__gpuCreates.pipelines;
  const moves = args.moves as Record<string, MoveValue>;
  const from: Record<string, MoveValue> = {};
  for (const name of Object.keys(moves)) {
    const v = plot.getValue(name);
    if (v === undefined) return { problem: `no value named "${name}" to move`, created: 0 };
    from[name] = v;
  }
  const between = (a: MoveValue, to: MoveValue, f: number): MoveValue =>
    typeof a === 'number' && typeof to === 'number'
      ? a + (to - a) * f
      : Array.isArray(a) && Array.isArray(to) && a.length === to.length
        ? to.map((v, k) => between(a[k]!, v, f))
        : to;
  for (let s = 1; s <= args.steps; s++) {
    for (const [name, to] of Object.entries(moves)) {
      const last = s === args.steps;
      if (typeof to === 'boolean') {
        if (last) plot.setValue(name, to);
      } else plot.setValue(name, last ? to : between(from[name]!, to, s / args.steps));
    }
    await plot.whenIdle();
  }
  if (args.select) {
    try {
      plot.select(args.select.cell, args.select.member ?? 0);
    } catch (e) {
      return { problem: `select: ${e instanceof Error ? e.message : String(e)}`, created: 0 };
    }
    await plot.whenIdle();
  }
  const created = w.__gpuCreates.shaderModules + w.__gpuCreates.pipelines - before;
  if (args.pointer) {
    const canvas = document.querySelectorAll('.sheet .tile')[args.i]?.querySelector('canvas');
    if (!canvas) return { problem: 'pointer: no canvas', created };
    const { viewport, plotRect: r } = plot.view;
    const [x0, x1] = viewport.xRange;
    const [y0, y1] = viewport.yRange;
    const box = canvas.getBoundingClientRect();
    canvas.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerType: 'mouse',
        clientX: box.left + r.x + ((args.pointer[0] - x0) / (x1 - x0)) * r.width,
        clientY: box.top + r.y + ((y1 - args.pointer[1]) / (y1 - y0)) * r.height,
      })
    );
    await plot.whenIdle();
  }
  return { created };
}

/** In the page: each tile's error diagnostics and its canvas as a PNG data URL. */
async function readInPage(): Promise<{ errors: string[]; png: string | null }[]> {
  const w = window as unknown as PageWindow;
  const plots = await w.versieraSheet!.plots;
  const canvases = Array.from(document.querySelectorAll('.sheet .tile')).map(t =>
    t.querySelector('canvas')
  );
  return plots.map((plot, i) => ({
    errors: (plot?.diagnostics() ?? [])
      .filter(d => d.severity === 'error')
      .map(d => `${d.cellId ?? 'definition'} (${d.phase}): ${d.message}`),
    png: plot && canvases[i] ? canvases[i]!.toDataURL('image/png') : null,
  }));
}

// ── Pictures ───────────────────────────────────────────────────────────

function crop(png: PNG, r: Rect): PNG {
  const out = new PNG({ width: r.width, height: r.height });
  for (let y = 0; y < r.height; y++) {
    const from = ((r.y + y) * png.width + r.x) * 4;
    png.data.copy(out.data, y * r.width * 4, from, from + r.width * 4);
  }
  return out;
}

function blit(target: PNG, source: PNG, at: { x: number; y: number }): void {
  for (let y = 0; y < source.height; y++) {
    const to = ((at.y + y) * target.width + at.x) * 4;
    source.data.copy(target.data, to, y * source.width * 4, (y + 1) * source.width * 4);
  }
}

/** A frame `px` wide round `r`, in red: a failed tile on the diff picture. */
function outline(png: PNG, r: Rect, px = 3): void {
  for (let y = r.y - px; y < r.y + r.height + px; y++) {
    for (let x = r.x - px; x < r.x + r.width + px; x++) {
      const inside = x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
      if (inside || x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
      png.data.set([255, 0, 0, 255], (y * png.width + x) * 4);
    }
  }
}

/** The page's text and layout, faded: the ground of the diff picture. */
function faded(png: PNG): PNG {
  const out = new PNG({ width: png.width, height: png.height });
  for (let i = 0; i < png.data.length; i += 4) {
    const v = 255 - 0.1 * (255 - (png.data[i]! + png.data[i + 1]! + png.data[i + 2]!) / 3);
    out.data.set([v, v, v, 255], i);
  }
  return out;
}

// ── Running ────────────────────────────────────────────────────────────

export interface SheetResult {
  name: string;
  ok: boolean;
  ms: number;
  lines: string[];
  updated?: boolean;
  /** Milliseconds per phase: page, paint, moves, read, screenshot, compare. */
  phases: Record<string, number>;
  /** Milliseconds until each tile first went idle (`--phases` prints them). */
  tileMs?: Map<number, number>;
  /** Shader modules and pipelines the sheet's pages compiled, summed (`--phases`). */
  compiled?: { shaderModules: number; pipelines: number };
}

/** A pool of browsers: a part of a sheet takes one, draws, and gives it back. */
class BrowserPool {
  private free: Browser[];
  private waiting: ((b: Browser) => void)[] = [];
  constructor(browsers: Browser[]) {
    this.free = [...browsers];
  }
  async use<T>(f: (b: Browser) => Promise<T>): Promise<T> {
    const browser = this.free.pop() ?? (await new Promise<Browser>(r => this.waiting.push(r)));
    try {
      return await f(browser);
    } finally {
      const next = this.waiting.shift();
      if (next) next(browser);
      else this.free.push(browser);
    }
  }
}

/** What one page drew of a sheet: its tiles' canvases, its failures, and the screenshot if it took it. */
interface Part {
  canvases: Map<number, PNG>;
  /** Milliseconds from the page's start until each of its tiles first went idle. */
  tileMs: Map<number, number>;
  failures: string[];
  shot?: PNG;
  phases: Record<string, number>;
  compiled?: { shaderModules: number; pipelines: number };
}

/**
 * Draw tiles `only` of a sheet in a page of `browser`: every caption, these
 * tiles' plots. Moves them, reads them back, and with `shoot` screenshots
 * the page. Failures name the tile; a console error while several tiles
 * drew at once names them all.
 */
async function drawPart(
  browser: Browser,
  base: string,
  sheet: Sheet,
  theme: SheetTheme,
  only: number[],
  shoot: boolean,
  dpr: 1 | 2 = 1
): Promise<Part> {
  const part: Part = { canvases: new Map(), tileMs: new Map(), failures: [], phases: {} };
  let mark = Date.now();
  const lap = (phase: string) => {
    const now = Date.now();
    part.phases[phase] = now - mark;
    mark = now;
  };
  const fail = (line: string) => part.failures.push(line);
  const title = (i: number) => `tile ${i + 1} "${sheet.tiles[i]!.caption}"`;
  const layout = sheetLayout(sheet);
  const context = await browser.newContext({
    viewport: { width: layout.width, height: layout.height },
    deviceScaleFactor: dpr,
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  await defineName(context);
  await context.addInitScript(initSheetPage);
  await context.addInitScript(initSharedDevice);
  const page: Page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  const errors = collectErrors(page);
  const these = `tiles ${only.map(i => i + 1).join(', ')}`;
  try {
    await page.goto(`${base}#${sheet.name}/${theme}/${only.join(',')}`);
    lap('page');
    const painted = await withTimeout(page.evaluate(paintInPage, sheet.pick), `drawing ${these}`);
    for (const i of painted.missing) fail(`${title(i)}: the plot was not created`);
    for (const i of only) part.tileMs.set(i, painted.ms[i]!);
    lap('paint');
    // An error while the tiles drew at once belongs to one of them.
    for (const e of errors.splice(0)) fail(`console, while ${these} drew: ${e}`);
    part.compiled = await page.evaluate(() => ({
      ...(window as unknown as PageWindow).__gpuCompiled,
    }));
    for (const i of only) {
      const tile = sheet.tiles[i]!;
      if (!tile.moves && !tile.select && !tile.pointer) continue;
      const moved = await withTimeout(
        page.evaluate(moveInPage, {
          i,
          // Written loosely: Playwright's types do not take a recursive one.
          moves: (tile.moves ?? {}) as Record<string, unknown>,
          steps: tile.steps ?? 2,
          ...(tile.select ? { select: tile.select } : {}),
          ...(tile.pointer ? { pointer: tile.pointer } : {}),
        }),
        `moving ${title(i)}`
      );
      if (moved.problem) fail(`${title(i)}: ${moved.problem}`);
      const budget = tile.maxCreates ?? 0;
      if (moved.created > budget) {
        fail(
          `${title(i)}: its moves built ${moved.created} shader modules and pipelines (allowed ${budget})`
        );
      }
      for (const e of errors.splice(0)) fail(`${title(i)}, moving: console: ${e}`);
    }
    lap('moves');
    const tiles = await page.evaluate(readInPage);
    lap('read');
    for (const [i, t] of tiles.entries()) {
      for (const e of t.errors) fail(`${title(i)}: diagnostic: ${e}`);
      if (!t.png) continue;
      const canvas = PNG.sync.read(Buffer.from(t.png.slice(t.png.indexOf(',') + 1), 'base64'));
      const r = layout.tiles[i]!.plot;
      if (canvas.width !== r.width || canvas.height !== r.height) {
        fail(`${title(i)}: canvas ${canvas.width}×${canvas.height}, tile ${r.width}×${r.height}`);
      } else part.canvases.set(i, canvas);
    }
    for (const e of errors.splice(0)) fail(`console, ${these}: ${e}`);
    if (shoot) {
      part.shot = PNG.sync.read(
        await page.screenshot({
          clip: { x: 0, y: 0, width: layout.width, height: layout.height },
          animations: 'disabled',
          caret: 'hide',
        })
      );
      lap('screenshot');
    }
  } catch (e) {
    fail(`${these}: ${e instanceof Error ? e.message.split('\n')[0]! : String(e)}`);
    for (const err of errors) fail(`console, ${these}: ${err}`);
  } finally {
    await context.close().catch(() => {});
  }
  return part;
}

/** Rejects after the timeout, so a hung page cannot hang the run. */
function withTimeout<T>(p: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out ${what}`)), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Draw one sheet in one theme, its tiles split across the pool's browsers,
 * put the pieces together and compare the picture with the baseline.
 */
async function runSheet(
  pool: BrowserPool,
  pages: number,
  base: string,
  sheet: Sheet,
  theme: SheetTheme,
  update: boolean
): Promise<SheetResult> {
  const name = baselineName(sheet, theme);
  const started = Date.now();
  const result: SheetResult = { name: `sheet ${name}`, ok: true, ms: 0, lines: [], phases: {} };
  // Tiles at device pixel ratio 2 draw in a page of their own at that ratio; the first page shoots.
  const plain = sheet.tiles.flatMap((t, i) => ((t.dpr ?? 1) === 1 ? [i] : []));
  const sharp = sheet.tiles.flatMap((t, i) => (t.dpr === 2 ? [i] : []));
  const parts = await Promise.all([
    ...splitTiles(plain.length, pages).map((only, k) =>
      pool.use(b =>
        drawPart(
          b,
          base,
          sheet,
          theme,
          only.map(j => plain[j]!),
          k === 0
        )
      )
    ),
    ...(sharp.length ? [pool.use(b => drawPart(b, base, sheet, theme, sharp, false, 2))] : []),
  ]);
  // A phase's time is the slowest part's: the parts run at once.
  for (const part of parts) {
    for (const [phase, ms] of Object.entries(part.phases)) {
      result.phases[phase] = Math.max(result.phases[phase] ?? 0, ms);
    }
    for (const line of part.failures) {
      result.ok = false;
      result.lines.push(line);
    }
  }
  result.tileMs = new Map(parts.flatMap(p => [...p.tileMs]));
  result.compiled = { shaderModules: 0, pipelines: 0 };
  for (const p of parts) {
    result.compiled.shaderModules += p.compiled?.shaderModules ?? 0;
    result.compiled.pipelines += p.compiled?.pipelines ?? 0;
  }
  const shot = parts[0]!.shot;
  if (shot) {
    const t0 = Date.now();
    const layout = sheetLayout(sheet);
    for (const part of parts) {
      for (const [i, canvas] of part.canvases) blit(shot, canvas, layout.tiles[i]!.plot);
    }
    compareSheet(sheet, name, layout, shot, result, update);
    result.phases.compare = Date.now() - t0;
  }
  result.ms = Date.now() - started;
  return result;
}

function compareSheet(
  sheet: Sheet,
  name: string,
  layout: ReturnType<typeof sheetLayout>,
  actual: PNG,
  result: SheetResult,
  update: boolean
): void {
  const path = join(baselineDir, `${name}.png`);
  const write = (file: string, png: PNG) => {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, file), PNG.sync.write(png));
  };
  // A sheet that failed otherwise is still compared, but never saved.
  const clean = result.ok;
  const save = (why: string) => {
    if (!clean) {
      result.lines.push(`baseline not written: the sheet failed (${why})`);
      write(`${name}.actual.png`, actual);
      return;
    }
    mkdirSync(baselineDir, { recursive: true });
    writeFileSync(path, PNG.sync.write(actual));
    result.updated = true;
    result.lines.push(`baseline written (${why})`);
  };
  if (!existsSync(path)) {
    if (update) return save('new');
    result.ok = false;
    result.lines.push('no baseline: run `npm run test:sheets -- --update <sheet>`');
    write(`${name}.actual.png`, actual);
    return;
  }
  const expected = PNG.sync.read(readFileSync(path));
  if (expected.width !== actual.width || expected.height !== actual.height) {
    if (update) return save('size changed');
    result.ok = false;
    result.lines.push(
      `size ${actual.width}×${actual.height}, baseline ${expected.width}×${expected.height}: tiles were added, removed or resized`
    );
    write(`${name}.actual.png`, actual);
    return;
  }
  const diff = faded(actual);
  const failed: string[] = [];
  for (const [i, { plot }] of layout.tiles.entries()) {
    const tileDiff = new PNG({ width: plot.width, height: plot.height });
    const n = pixelmatch(
      crop(expected, plot).data,
      crop(actual, plot).data,
      tileDiff.data,
      plot.width,
      plot.height,
      { threshold: THRESHOLD }
    );
    blit(diff, tileDiff, plot);
    const allowed = sheet.tiles[i]!.maxDiffPixels ?? MAX_DIFF_PIXELS;
    if (n > allowed) {
      outline(diff, plot);
      const { caption, pins, guard } = sheet.tiles[i]!;
      failed.push(`tile ${i + 1} "${caption}": ${n} pixels differ (allowed ${allowed})`);
      if (pins) failed.push(`  it pins: ${pins}`);
      if (guard) failed.push(`  a guarded regression (ticket ${guard}, guards.json)`);
    }
  }
  if (failed.length === 0) return;
  if (update && clean)
    return save(`${failed.filter(l => l.startsWith('tile')).length} tiles moved`);
  result.ok = false;
  result.lines.push(...failed);
  result.lines.push(`see test-output/sheets/${name}.diff.png (failed tiles framed in red)`);
  write(`${name}.actual.png`, actual);
  write(`${name}.diff.png`, diff);
}

/**
 * Draw `sheets` in each of their themes, each split across the browsers
 * (`splitTiles`), and print a line each. Also reports baselines no sheet names, when every
 * sheet runs (`all`), and deletes them with `update`.
 */
export async function runSheets(
  browsers: Browser[],
  base: string,
  sheets: readonly Sheet[],
  options: { update: boolean; all: boolean; phases: boolean }
): Promise<SheetResult[]> {
  rmSync(outDir, { recursive: true, force: true });
  const pool = new BrowserPool(browsers);
  const jobs = sheets.flatMap(sheet => sheetThemes(sheet).map(theme => ({ sheet, theme })));
  const results: SheetResult[] = [];
  const pages = Math.max(1, Math.floor(browsers.length / Math.max(1, jobs.length)));
  await Promise.all(
    jobs.map(async job => {
      const r = await runSheet(pool, pages, base, job.sheet, job.theme, options.update);
      results.push(r);
      const status = r.ok ? (r.updated ? 'updated' : 'ok') : 'FAIL';
      console.log(
        `${status.padEnd(7)} ${r.name} (${(r.ms / 1000).toFixed(1)} s, ${job.sheet.tiles.length} tiles)`
      );
      if (options.phases) {
        const times = Object.entries(r.phases).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)}`);
        console.log(`        ${times.join(', ')}`);
        const tiles = [...(r.tileMs ?? [])].map(([i, ms]) => `${i + 1}: ${(ms / 1000).toFixed(1)}`);
        console.log(`        tiles idle at (s): ${tiles.join(', ')}`);
        if (r.compiled) {
          const { shaderModules, pipelines } = r.compiled;
          console.log(`        compiled ${shaderModules} shader modules, ${pipelines} pipelines`);
        }
      }
      for (const line of r.ok ? r.lines.filter(() => r.updated) : r.lines) {
        console.log(`        ${line}`);
      }
    })
  );
  if (options.all && existsSync(baselineDir)) {
    const names = new Set(
      sheets.flatMap(s => sheetThemes(s).map(t => `${baselineName(s, t)}.png`))
    );
    for (const f of readdirSync(baselineDir).filter(f => f.endsWith('.png') && !names.has(f))) {
      if (options.update) rmSync(join(baselineDir, f));
      console.log(`${options.update ? 'deleted' : 'STALE  '} images/${f}: no sheet draws it`);
      if (!options.update)
        results.push({ name: `stale ${f}`, ok: false, ms: 0, lines: [], phases: {} });
    }
  }
  return results;
}

// ── The page and the run ───────────────────────────────────────────────

/** Serve the page at `/` and the sheets at `/sheets/<name>.json`. */
function servePage() {
  return servePages({
    scripts: { page: join(here, 'page.ts') },
    pages: {
      '/': {
        script: 'page',
        html:
          '<title>Versiera sheet</title>' +
          '<style>html, body { margin: 0; padding: 0; }</style><div id="app"></div>',
      },
    },
    file: path => {
      const sheet = /^\/sheets\/([a-z0-9-]+)\.json$/.exec(path);
      return sheet && { type: 'application/json', path: join(here, `${sheet[1]}.json`) };
    },
  });
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const argv = process.argv.slice(2);
  const jobsAt = argv.indexOf('--jobs');
  const jobs =
    jobsAt >= 0
      ? Math.max(1, Number(argv[jobsAt + 1]) || 1)
      : Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
  const words = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--jobs');
  const changed = argv.includes('--changed') ? changedFiles() : null;
  const all = loadSheets();
  const { sheets, said } = selectSheets(all, words, changed);
  for (const line of said) console.log(line);
  if (argv.includes('--serve')) {
    const { base } = await servePage();
    for (const s of sheets) console.log(`${s.title}: ${base}#${s.name}`);
    console.log('Serving; Ctrl-C to stop.');
    return new Promise<number>(() => {});
  }
  if (sheets.length === 0) {
    console.log(changed ? 'Nothing to draw.' : `No sheet matches ${words.join(', ')}.`);
    return 0;
  }
  const { server, base } = await servePage();
  const bundled = Date.now();
  const parts = sheets.reduce(
    (n, s) => n + sheetThemes(s).length * Math.ceil(s.tiles.length / 2),
    0
  );
  const browsers = await Promise.all(
    Array.from({ length: Math.min(jobs, parts) }, () => chromium.launch({ args: CHROMIUM_ARGS }))
  );
  try {
    const page = await browsers[0]!.newPage();
    await page.goto(`${base}js/page.js`);
    const adapter = await page.evaluate(async () => {
      const a = await navigator.gpu?.requestAdapter();
      return a ? `${a.info.vendor} ${a.info.architecture}` : 'none';
    });
    await page.close();
    if (!/swiftshader/i.test(adapter)) {
      console.error(
        `The WebGPU adapter is "${adapter}", not SwiftShader: baselines would not match.`
      );
      return 1;
    }
    console.log(
      `${sheets.length} sheets, ${browsers.length} browsers, page bundled in ${((bundled - t0) / 1000).toFixed(1)} s`
    );
    const results = await runSheets(browsers, base, sheets, {
      update: argv.includes('--update'),
      all: words.length === 0 && !changed,
      phases: argv.includes('--phases'),
    });
    const failed = results.filter(r => !r.ok);
    const updated = results.filter(r => r.updated).length;
    console.log(
      `\n${results.length - failed.length}/${results.length} passed` +
        (updated ? `, ${updated} baselines written` : '') +
        ` in ${((Date.now() - t0) / 1000).toFixed(1)} s`
    );
    if (failed.length)
      console.log(
        `failed: ${failed.map(r => r.name).join(', ')}\nactual and diff images: ${outDir}`
      );
    return failed.length ? 1 : 0;
  } finally {
    await Promise.all(browsers.map(b => b.close()));
    server.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    code => process.exit(code),
    e => {
      console.error(e);
      process.exit(1);
    }
  );
}
