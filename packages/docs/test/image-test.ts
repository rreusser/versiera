/**
 * The docs' image cases (ticket 0525): the integration cases of the pixel
 * suite, and the smoke run. `npm run test:images` (the root's
 * `scripts/test-images.mjs`) runs these with the plot's test sheets.
 *
 * Builds the docs site, serves it, and opens every integration case of
 * `images/cases.json` (D23 A4, tickets 2424, 2429; and their light-theme
 * and state cases) in headless
 * Chromium on its software WebGPU adapter, SwiftShader, so every
 * machine draws the same pixels. Each case waits for the plot to be
 * idle (`plot.whenIdle()`), reads the canvas, and compares it with
 * `images/<case>.png` using pixelmatch. It also fails a case on a
 * console error, WebGPU "invalid due to a previous error" warning or
 * uncaught exception, on an error diagnostic in an
 * example without `expectError` (or none in one with it), and on a state
 * whose slider change created a shader module or pipeline (ticket 0248).
 * A state with `face: "json"` captures the example page's JSON text box
 * instead of the canvas, so its highlighting is pinned (ticket 2128).
 *
 *   npm run test:integration                 check every integration case
 *   npm run test:integration -- julia sine   only cases whose name contains a word
 *   npm run test:integration -- --changed    every case when source they draw changed against
 *                                            main, else the cases whose file changed
 *   npm run test:smoke                       (`--smoke`) draw every gallery example, guide
 *                                            figure and fixture and make its moves
 *                                            (`smoke` and `states`), comparing no picture;
 *                                            on a Mac, on its GPU (`UNPINNED_LAUNCH`)
 *   npm run test:smoke -- --changed          the entries a change against main can move
 *                                            (`smokeForChanges`): every entry when source
 *                                            they draw through changed, else those whose
 *                                            file, moves or renderer changed
 *   npm run test:integration -- --update     rewrite failing and missing baselines,
 *                                            delete ones no case names
 *   npm run test:integration -- --jobs 2     pages in parallel (default: half the CPUs, at most 6)
 *   npm run test:integration -- --fresh-pages  a new page per case, not one kept per worker
 *   npm run test:integration -- --phases     print each case's phase times (the totals always print)
 *   npm run thumbnails                       (`--thumbnails`) write the gallery's missing and
 *                                            stale thumbnails and link-preview cards
 *                                            (`previews/`, ticket 2700; on a Mac, on its GPU),
 *                                            delete left-over ones (ticket 0571)
 *   npm run thumbnails -- --all              redraw every thumbnail, keep the files whose
 *                                            picture did not move (ticket 2556)
 *
 * Needs the libraries built (`npm run build:libs`) and Chromium
 * installed (`npx playwright install chromium`, once). Failures write
 * `<case>.actual.png` and `<case>.diff.png` to `test-output/images/`.
 */
import { execFileSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { Example } from '../src/examples/load.js';
import { corpusFiles } from './corpus-files.js';
import { PREVIEW, THUMBNAIL } from '../src/examples/thumbnails.js';
import { PREVIEWS_DIR, THUMBNAILS_DIR, previewStatus, thumbnailStatus } from './thumbnails.js';
import {
  CHROMIUM_ARGS,
  LOCAL_GPU,
  UNPINNED_LAUNCH,
  branchPoint,
  buildSite,
  changedFiles,
  collectErrors,
  defineName,
  serve,
} from './site.js';
import { initSharedDevice } from '../../plot/test/sheets/shared-device.js';
import {
  CASES_PATH,
  casesForChanges,
  createBudget,
  expandCases,
  mergePatch,
  smokeCases,
  smokeForChanges,
  type CaseEntry,
  type CasesFile,
  type ImageCase,
  type StateValue,
  type Theme,
} from './image-cases.js';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = join(here, '..');
const baselineDir = join(here, 'images');
const outDir = join(docsDir, 'test-output', 'images');
const siteDir = join(docsDir, 'test-output', 'site');
const repoRoot = join(docsDir, '..', '..');

/** The page size. The plot's own size is `PLOT_BOX`. */
const VIEWPORT = { width: 1280, height: 900 };
/** Stop after this many cases in a row fail without a picture: the renderer is stuck. */
const MAX_CONSECUTIVE_STUCK = 4;
/** Rejects after `ms`, so a hung page cannot hang the run. */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out ${what}`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// ── Arguments ──────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const UPDATE = argv.includes('--update');
/** Write gallery thumbnails instead of comparing baselines (ticket 0571). */
const THUMBNAILS = argv.includes('--thumbnails');
/**
 * The smoke run (D23 A4 T6, ticket 2424): every corpus entry drawn and its
 * moves made, failing as a case does, with no picture read or compared.
 */
const SMOKE = argv.includes('--smoke');
interface PlotBox {
  width: number;
  height: number;
}
/**
 * The plot's size in CSS px, pinned by `initPage`. Keep the full size as it
 * is: changing it changes every baseline and thumbnail. The smoke run
 * compares no picture, so it draws at half that size (ticket 2759): a field
 * runs its whole formula at every pixel, on a CPU here, and one made of Airy
 * or Hankel functions took so long a frame that its case timed out.
 */
const PLOT_BOX: PlotBox = SMOKE
  ? { width: 350, height: 262.5 }
  : { width: 700.8125, height: 525.609375 };
/**
 * How long a case may take before it counts as hung. The smoke run draws
 * every entry, and the largest shaders take most of a minute to compile on a
 * software adapter (once to draw, once to pick), whatever the plot's size.
 */
const CASE_TIMEOUT_MS = SMOKE ? 120_000 : 60_000;
const ALL = argv.includes('--all');
/** A new page per case, as before ticket 0548: for telling a leak between cases from a bug. */
const FRESH_PAGES = argv.includes('--fresh-pages');
/** Print each case's phase times, not only the totals. */
const PHASES = argv.includes('--phases');
/** The cases a change against `main` can move (`casesForChanges`); not with `--smoke`. */
const CHANGED = argv.includes('--changed');
const jobsAt = argv.indexOf('--jobs');
const JOBS =
  jobsAt >= 0
    ? Math.max(1, Number(argv[jobsAt + 1]) || 1)
    : Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
const filters = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--jobs');

// ── Cases ──────────────────────────────────────────────────────────────

/** Every corpus entry by slug: examples, guide figures and fixtures alike (D23 A2 G3). */
function loadExamples(): Map<string, Example> {
  const out = new Map<string, Example>();
  for (const { slug, load } of corpusFiles()) out.set(slug, load());
  return out;
}

/**
 * The smoke entries whose moves differ between the cases file at `base`
 * and now, or null when the old one cannot be read or expanded.
 */
function movedEntries(base: string, file: CasesFile, corpus: CaseEntry[]): Set<string> | null {
  let old: CasesFile;
  try {
    old = JSON.parse(
      execFileSync('git', ['show', `${base}:${CASES_PATH}`], { cwd: repoRoot, encoding: 'utf8' })
    ) as CasesFile;
  } catch {
    return null;
  }
  const moves = (f: CasesFile) => {
    try {
      return new Map(smokeCases(f, corpus).map(c => [c.example, JSON.stringify(c.moves)]));
    } catch {
      return null;
    }
  };
  const [then, now] = [moves(old), moves(file)];
  if (!then || !now) return null;
  return new Set([...now].filter(([slug, m]) => then.get(slug) !== m).map(([slug]) => slug));
}

// ── Site ───────────────────────────────────────────────────────────────

// The site is built and served by `site.ts`, shared with the editor layout test.

// ── Browser ────────────────────────────────────────────────────────────

/**
 * Runs before the page's own scripts: the theme and text size the site
 * reads from storage, and a frozen clock (an animated plot draws `time = 0`;
 * a state pauses it too, `PageArgs.pause`). `initSharedDevice` runs after
 * it: one GPU device for every example the page shows, which compiles an
 * identical shader or pipeline once (ticket 2470), and counters on the GPU
 * objects a slider must not create.
 */
function initPage({ theme, box }: { theme: Theme; box: PlotBox }): void {
  localStorage.setItem('versiera-docs-theme', theme);
  localStorage.removeItem('versiera-docs-text-size');
  // The plot's size is pinned (ticket 1408): the plot sizes its canvas
  // from its container's box, and the example page's layout should not
  // move a baseline. This is the box the page gave the plot at this
  // viewport before it went full-bleed (4:3 in a 3/5 column), in CSS px,
  // so the baselines made then still hold (`PLOT_BOX`).
  const pin = new CSSStyleSheet();
  pin.replaceSync(
    '.workspace .viewer { flex: none !important; box-sizing: border-box !important;' +
      ` width: ${box.width}px !important; height: ${box.height}px !important; }`
  );
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, pin];
  // No time dependence: an animated plot draws `time = 0`.
  const t0 = performance.now();
  performance.now = () => t0;
}

interface Capture {
  png?: string;
  problem?: string;
  errors: string[];
  created?: { shaderModules: number; pipelines: number };
}

interface PageMove {
  /** `Record<string, StateValue>`; written loosely, as Playwright's types do not take a recursive one. */
  values: Record<string, unknown> | null;
  steps: number;
  /** A selection to make (`StateSpec.select`, ticket 2314). */
  select: { cell: string; member?: number } | null;
}

interface PageArgs {
  slug: string;
  definition: unknown;
  /**
   * Pause the plot before the moves (tickets 0994, 2241). The page's clock
   * is frozen, so the picture is the same, but a plot that is not paused
   * still draws every animation frame, and each `whenIdle` between steps
   * waits for one: on a software adapter, a large part of a second.
   */
  pause: boolean;
  /**
   * Slider moves and selections, made in order (a state is one; the smoke
   * run makes an entry's every move, each from the values it started with).
   */
  moves: PageMove[];
  /** Read the canvas back; the smoke run does not (ticket 2424). */
  readback: boolean;
  /** Return the canvas scaled to this size as WebP, not as PNG (a gallery thumbnail). */
  thumbnail: { width: number; height: number; quality: number } | null;
  /**
   * Return a link-preview card (ticket 2700) as JPEG instead: the plot
   * scaled to `plotWidth` × `height` on the left, `title` and the site's
   * name on the right.
   */
  card: {
    width: number;
    height: number;
    plotWidth: number;
    quality: number;
    title: string;
  } | null;
}

/** In the page: wait for the example, apply the state, wait for idle, read the canvas. */
async function capture(
  args: PageArgs
): Promise<Omit<Capture, 'png'> & { url?: string; phases: Record<string, number> }> {
  interface P {
    set(d: unknown): void;
    setValue(name: string, v: StateValue): void;
    getValue(name: string): StateValue | undefined;
    pause(): void;
    whenIdle(): Promise<void>;
    diagnostics(): { severity: string; phase: string; message: string; cellId?: string }[];
    pick(x: number, y: number, options?: { radius?: number }): Promise<unknown>;
    select(cellId: string | null, member?: number): void;
  }
  type Counts = { shaderModules: number; pipelines: number };
  const w = window as unknown as {
    versieraExample: { plot: Promise<P | null>; script: Promise<void> };
    __gpuCreates: Counts;
  };
  // Wall-clock phase times; `performance.now` is frozen in the page.
  const phases: Record<string, number> = {};
  let mark = Date.now();
  const lap = (name: string) => {
    const now = Date.now();
    phases[name] = (phases[name] ?? 0) + now - mark;
    mark = now;
  };
  const plot = await w.versieraExample.plot;
  if (!plot) return { problem: 'the plot was not created', errors: [], phases };
  await w.versieraExample.script;
  if (args.pause) plot.pause();
  lap('plot');
  await plot.whenIdle();
  lap('idle');
  // Picking in use (ticket 2312): every renderer's pick variant is built
  // and drawn here, so an invalid one is a console error, and a state
  // below moves its sliders with the variants built, under the same rule
  // (no shader or pipeline). The pick pass draws into a target of its
  // own: the picture does not change.
  const viewer = document.querySelector('.viewer canvas');
  const pickAt = async () => {
    if (!(viewer instanceof HTMLCanvasElement)) return;
    const box = viewer.getBoundingClientRect();
    await plot.pick(box.width / 2, box.height / 2, { radius: 4 });
  };
  await pickAt();
  lap('pick');
  let created: Counts | undefined;
  if (args.definition !== null || args.moves.length > 0) {
    const before = { ...w.__gpuCreates };
    if (args.definition !== null) {
      plot.set(args.definition);
      await plot.whenIdle();
    }
    // The values before any move: each move after the first starts from them.
    const initial: Record<string, StateValue> = {};
    let last: PageMove | null = null;
    for (const move of args.moves) {
      if (last) {
        for (const name of Object.keys(last.values ?? {})) plot.setValue(name, initial[name]!);
        if (last.select) plot.select(null);
        await plot.whenIdle();
      }
      last = move;
      const values = (move.values ?? {}) as Record<string, StateValue>;
      const from: Record<string, StateValue> = {};
      for (const name of Object.keys(values)) {
        const v = plot.getValue(name);
        if (v === undefined) return { problem: `no value named "${name}"`, errors: [], phases };
        from[name] = v;
        if (!(name in initial)) initial[name] = v;
      }
      // Each number moves in equal steps; an editable point or list (ticket
      // 2377) moves each of its numbers so, as a drag would.
      const between = (a: StateValue, to: StateValue, f: number): StateValue =>
        typeof a === 'number' && typeof to === 'number'
          ? a + (to - a) * f
          : Array.isArray(a) && Array.isArray(to) && a.length === to.length
            ? to.map((v, k) => between(a[k], v, f))
            : to;
      for (let i = 1; move.values !== null && i <= move.steps; i++) {
        for (const [name, to] of Object.entries(values)) {
          const a = from[name] ?? to;
          // A checkbox (ticket 2261) is set on the last step.
          if (typeof to === 'boolean' || typeof a === 'boolean') {
            if (i === move.steps) plot.setValue(name, to);
            continue;
          }
          plot.setValue(name, i === move.steps ? to : between(a, to, i / move.steps));
        }
        await plot.whenIdle();
      }
      if (move.select) {
        plot.select(move.select.cell, move.select.member ?? 0);
        await plot.whenIdle();
      }
    }
    created = {
      shaderModules: w.__gpuCreates.shaderModules - before.shaderModules,
      pipelines: w.__gpuCreates.pipelines - before.pipelines,
    };
    lap('state');
    // A patch builds new renderers: pick again to build their variants. A
    // move builds nothing (checked above), so after moves alone the
    // variants are the ones the first pick built (ticket 2470).
    if (args.definition !== null) {
      await pickAt();
      lap('pick');
    }
  }
  const errors = plot
    .diagnostics()
    .filter(d => d.severity === 'error')
    .map(d => `${d.cellId ?? 'definition'} (${d.phase}): ${d.message}`);
  const canvas = document.querySelector('.viewer canvas');
  if (!(canvas instanceof HTMLCanvasElement)) return { problem: 'no canvas', errors, phases };
  if (!args.readback) return { errors, created, phases };
  const png = canvas.toDataURL('image/png');
  lap('readback');
  if (args.card) {
    const { width, height, plotWidth, quality, title } = args.card;
    const full = new Image();
    full.src = png;
    await full.decode();
    const card = document.createElement('canvas');
    card.width = width;
    card.height = height;
    const g = card.getContext('2d');
    if (!g) return { problem: 'no 2D context for the card', errors, phases };
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue(name).trim();
    const font = getComputedStyle(document.body).fontFamily;
    g.fillStyle = color('--bg');
    g.fillRect(0, 0, width, height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(full, 0, 0, plotWidth, height);
    // The panel: a rule, the title from the top, the site's name at the foot.
    g.fillStyle = color('--border') || color('--text-faint');
    g.fillRect(plotWidth, 0, 1, height);
    const pad = 44;
    const panel = width - plotWidth - 2 * pad;
    const lines = (size: number): string[] => {
      g.font = `700 ${size}px ${font}`;
      const out: string[] = [];
      for (const word of title.split(/\s+/)) {
        const last = out[out.length - 1];
        if (last !== undefined && g.measureText(`${last} ${word}`).width <= panel) {
          out[out.length - 1] = `${last} ${word}`;
        } else {
          out.push(word);
        }
      }
      return out;
    };
    let size = 46;
    let wrapped = lines(size);
    while (size > 26 && (wrapped.length > 6 || wrapped.some(l => g.measureText(l).width > panel))) {
      size -= 2;
      wrapped = lines(size);
    }
    g.fillStyle = color('--text');
    g.textBaseline = 'top';
    wrapped.forEach((line, i) => g.fillText(line, plotWidth + pad, pad + i * size * 1.18));
    g.font = `600 28px ${font}`;
    g.fillStyle = color('--accent');
    g.textBaseline = 'alphabetic';
    g.fillText('Versiera', plotWidth + pad, height - pad);
    const url = card.toDataURL('image/jpeg', quality);
    if (!url.startsWith('data:image/jpeg')) return { problem: 'no JPEG encoder', errors, phases };
    return { url, errors, created, phases };
  }
  if (args.thumbnail) {
    // From the PNG, not the canvas: drawing a WebGPU canvas onto a 2D one
    // after its frame was presented copies nothing.
    const { width, height, quality } = args.thumbnail;
    const full = new Image();
    full.src = png;
    await full.decode();
    const small = document.createElement('canvas');
    small.width = width;
    small.height = height;
    const g = small.getContext('2d');
    if (!g) return { problem: 'no 2D context for the thumbnail', errors, phases };
    g.imageSmoothingQuality = 'high';
    g.drawImage(full, 0, 0, width, height);
    const url = small.toDataURL('image/webp', quality);
    if (!url.startsWith('data:image/webp')) return { problem: 'no WebP encoder', errors, phases };
    return { url, errors, created, phases };
  }
  return { url: png, errors, created, phases };
}

/**
 * A redrawn thumbnail replaces its file only when more pixels than this
 * changed by more than `level` in some channel (ticket 2556). Another
 * machine's WebP encoder moves at most about ten; a curve that changed
 * color, over a thousand.
 */
const THUMBNAIL_MOVED = { pixels: 20, level: 24 } as const;

/** In the page: how many pixels of two pictures of one size differ by more than `level`. */
async function pixelsMoved(args: { a: string; b: string; level: number }): Promise<number> {
  const data: Uint8ClampedArray[] = [];
  for (const url of [args.a, args.b]) {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext('2d');
    if (!g) return Infinity;
    g.drawImage(image, 0, 0);
    data.push(g.getImageData(0, 0, image.width, image.height).data);
  }
  const [a, b] = data as [Uint8ClampedArray, Uint8ClampedArray];
  if (a.length !== b.length) return Infinity;
  let moved = 0;
  for (let i = 0; i < a.length; i += 4) {
    let most = 0;
    for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(a[i + k]! - b[i + k]!));
    if (most > args.level) moved++;
  }
  return moved;
}

// ── Comparing ──────────────────────────────────────────────────────────

interface Result {
  name: string;
  ok: boolean;
  ms: number;
  lines: string[];
  /** Pixels over the threshold, when compared. */
  diff?: number;
  updated?: boolean;
  /** Failed without reading the canvas (a timeout or a crash). */
  stuck?: boolean;
  /** Milliseconds per phase (ticket 0548): page, load, plot, idle, state, readback, transfer, compare, close, failed. */
  phases: Record<string, number>;
}

function writeOutputs(name: string, actual: PNG, diff?: PNG): void {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${name}.actual.png`), PNG.sync.write(actual));
  if (diff) writeFileSync(join(outDir, `${name}.diff.png`), PNG.sync.write(diff));
}

function compare(c: ImageCase, actual: PNG, result: Result): void {
  const path = join(baselineDir, `${c.name}.png`);
  const save = (why: string) => {
    writeFileSync(path, PNG.sync.write(actual));
    result.updated = true;
    result.lines.push(`baseline written (${why})`);
  };
  if (!existsSync(path)) {
    if (UPDATE) return save('new');
    result.ok = false;
    result.lines.push('no baseline: run `npm run test:images -- --update`');
    writeOutputs(c.name, actual);
    return;
  }
  const expected = PNG.sync.read(readFileSync(path));
  if (expected.width !== actual.width || expected.height !== actual.height) {
    if (UPDATE) return save('size changed');
    result.ok = false;
    result.lines.push(
      `size ${actual.width}×${actual.height}, baseline ${expected.width}×${expected.height}`
    );
    writeOutputs(c.name, actual);
    return;
  }
  const diff = new PNG({ width: actual.width, height: actual.height });
  const n = pixelmatch(expected.data, actual.data, diff.data, actual.width, actual.height, {
    threshold: c.tolerance.threshold,
  });
  result.diff = n;
  if (n <= c.tolerance.maxDiffPixels) return;
  if (UPDATE) return save(`${n} pixels differed`);
  result.ok = false;
  result.lines.push(
    `${n} pixels differ (allowed ${c.tolerance.maxDiffPixels}); see test-output/images/${c.name}.diff.png`
  );
  writeOutputs(c.name, actual, diff);
}

// ── Running ────────────────────────────────────────────────────────────

/**
 * A page kept for the next case (ticket 0548): opening one per case
 * reloads the site and its WebGPU adapter every time. `errors` collects
 * its console errors and uncaught exceptions; each case empties it.
 */
interface KeptPage {
  page: Page;
  errors: string[];
}

async function openPage(context: BrowserContext): Promise<KeptPage> {
  const page = await context.newPage();
  page.setDefaultTimeout(CASE_TIMEOUT_MS);
  return { page, errors: collectErrors(page) };
}

/**
 * Where an integration case's plot computes (D42, ticket 0854): every run
 * that may go to the worker goes, so these cases draw the worker's path.
 * `performance.now` is frozen in the page, so placement by cost would
 * keep everything on the main thread. The sheets draw the main thread's.
 */
const ON_THE_WORKER = '?evaluation=worker';

/**
 * Show example `slug`: load the site in a new page, else move a loaded
 * one there by its address. The site routes on `popstate`, which tears
 * the last example's plot down; the same address again is routed by hand.
 */
async function showExample(kept: KeptPage, base: string, slug: string, fresh: boolean) {
  if (fresh) {
    await kept.page.goto(`${base}examples/${slug}${ON_THE_WORKER}`);
  } else {
    await kept.page.evaluate(target => {
      const w = window as unknown as { versieraExample?: unknown };
      delete w.versieraExample;
      // The site tears the last example's plot down, and the plot its
      // device (ticket 0760).
      history.replaceState(null, '', target);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, `/examples/${slug}${ON_THE_WORKER}`);
  }
  await kept.page.waitForFunction(
    s => (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug === s,
    slug
  );
}

/**
 * Run one case in `pages`' page for its theme, opened on first use and
 * closed when a case of the other theme comes. A case that fails without
 * a picture closes its page, so the next case starts from a fresh one;
 * `--fresh-pages` opens a new page every case.
 */
async function runCase(
  pages: Map<string, KeptPage>,
  context: BrowserContext,
  base: string,
  c: ImageCase,
  example: Example,
  thumbnailFile?: string
): Promise<Result> {
  const started = Date.now();
  const result: Result = { name: c.name, ok: true, ms: 0, lines: [], phases: {} };
  let mark = started;
  const lap = (name: string) => {
    const now = Date.now();
    result.phases[name] = (result.phases[name] ?? 0) + now - mark;
    mark = now;
  };
  const fail = (line: string) => {
    result.ok = false;
    result.lines.push(line);
  };
  // One live page per worker: a page left open draws on (an animated
  // example never stops), slowing the one in use. Cases come grouped by
  // theme, so this reloads the site a few times a run.
  const key = contextKey(c.theme, c.dpr);
  for (const [other, otherPage] of pages) {
    if (other === key) continue;
    pages.delete(other);
    await otherPage.page.close().catch(() => {});
  }
  let kept = pages.get(key);
  const fresh = !kept;
  // A link-preview card (ticket 2700) is named `<slug>.<key>.jpg`.
  const preview = thumbnailFile?.endsWith('.jpg') ?? false;
  const fileDir = preview ? PREVIEWS_DIR : THUMBNAILS_DIR;
  const mime = preview ? 'image/jpeg' : 'image/webp';
  if (!kept) {
    kept = await openPage(context);
    pages.set(key, kept);
  }
  const { page } = kept;
  kept.errors.length = 0;
  const consoleErrors = kept.errors;
  lap('page');
  try {
    await showExample(kept, base, c.example, fresh);
    lap('load');
    const state = c.state;
    const patched = state?.patch ? mergePatch(example.definition, state.patch) : null;
    const moves = c.moves ?? (state?.values || state?.select ? [state] : []);
    const args: PageArgs = {
      slug: c.example,
      definition: patched,
      pause: state !== undefined || moves.length > 0,
      moves: moves.map(m => ({
        values: m.values ?? null,
        steps: m.steps ?? 1,
        select: m.select ?? null,
      })),
      readback: c.moves === undefined,
      thumbnail: thumbnailFile && !preview ? THUMBNAIL : null,
      card: preview ? { ...PREVIEW, title: example.meta.title } : null,
    };
    const got = await withTimeout(
      page.evaluate(capture, args),
      CASE_TIMEOUT_MS,
      'waiting for the plot'
    );
    // The page's own phases; what is left of the call is moving the picture out.
    const inPage = Object.values(got.phases).reduce((a, b) => a + b, 0);
    lap('evaluate');
    result.phases.transfer = result.phases.evaluate! - inPage;
    delete result.phases.evaluate;
    Object.assign(result.phases, got.phases);
    if (got.problem) fail(got.problem);
    for (const e of consoleErrors) fail(`console: ${e}`);
    if (example.meta.expectError) {
      if (got.errors.length === 0) fail('expectError, but the plot reports no error');
    } else {
      for (const e of got.errors) fail(`diagnostic: ${e}`);
    }
    const budget = c.moves
      ? c.moves.reduce((sum, m) => sum + (createBudget(m) ?? 0), 0)
      : createBudget(state);
    if (got.created) {
      const { shaderModules, pipelines } = got.created;
      result.lines.push(`created ${shaderModules} shader modules, ${pipelines} pipelines`);
      if (budget !== undefined && shaderModules + pipelines > budget) {
        fail(
          `the ${c.moves ? 'moves' : 'state'} created ${shaderModules + pipelines} GPU objects (allowed ${budget})`
        );
      }
    }
    if (got.url && thumbnailFile) {
      if (result.ok) {
        const path = join(fileDir, thumbnailFile);
        const old = existsSync(path)
          ? `data:${mime};base64,${readFileSync(path).toString('base64')}`
          : null;
        const moved = old
          ? await page.evaluate(pixelsMoved, { a: old, b: got.url, level: THUMBNAIL_MOVED.level })
          : Infinity;
        if (moved > THUMBNAIL_MOVED.pixels) {
          const bytes = Buffer.from(got.url.slice(got.url.indexOf(',') + 1), 'base64');
          mkdirSync(fileDir, { recursive: true });
          writeFileSync(path, bytes);
          result.updated = true;
          const change = old ? `, ${moved} px moved` : '';
          result.lines.push(
            `${preview ? 'previews' : 'thumbnails'}/${thumbnailFile} (${(bytes.length / 1000).toFixed(1)} kB${change})`
          );
        }
      }
    } else if (got.url) {
      const actual =
        state?.face === 'json'
          ? await jsonFace(page)
          : PNG.sync.read(Buffer.from(got.url.slice(got.url.indexOf(',') + 1), 'base64'));
      if (result.ok) compare(c, actual, result);
      else writeOutputs(c.name, actual);
    }
    lap('compare');
  } catch (e) {
    lap('failed');
    result.stuck = true;
    fail(e instanceof Error ? e.message.split('\n')[0]! : String(e));
    for (const err of consoleErrors) result.lines.push(`console: ${err}`);
  } finally {
    if (result.stuck || FRESH_PAGES) {
      pages.delete(key);
      await page.close().catch(() => {});
      lap('close');
    }
  }
  result.ms = Date.now() - started;
  return result;
}

/**
 * The example page's JSON face, as a picture of its text box (ticket
 * 2128): switched to in the ⋯ menu, the highlighted layer drawn, and the
 * pointer moved off so nothing is hovered.
 */
async function jsonFace(page: Page): Promise<PNG> {
  await page.locator('.mode-bar .more-button').click();
  await page.locator('.mode-bar .mode-item').click();
  const box = page.locator('.json-pane .editor').first();
  await box.waitFor({ state: 'visible' });
  await page.mouse.move(0, 0);
  await page.evaluate(
    () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(null))))
  );
  return PNG.sync.read(await box.screenshot({ animations: 'disabled', caret: 'hide' }));
}

/** A case's context: its theme and device pixel ratio (ticket 1026). */
function contextKey(theme: Theme, dpr: number): string {
  return `${theme}@${dpr}`;
}

/** A browser's contexts by theme and pixel ratio, each opened on first use. */
type Contexts = (theme: Theme, dpr: number) => Promise<BrowserContext>;

/**
 * Contexts of a fixed viewport, one per theme and device pixel ratio
 * (`StateSpec.dpr`, ticket 1026; 1 for every case but a few), with the
 * page's init script.
 */
function themedContexts(browser: Browser, share = true): Contexts {
  const contexts = new Map<string, Promise<BrowserContext>>();
  const open = async (theme: Theme, dpr: number): Promise<BrowserContext> => {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: dpr,
      colorScheme: theme,
      reducedMotion: 'reduce',
    });
    await defineName(context);
    await context.addInitScript(initPage, { theme, box: PLOT_BOX });
    await context.addInitScript(initSharedDevice, share);
    return context;
  };
  return (theme, dpr) => {
    const key = contextKey(theme, dpr);
    let context = contexts.get(key);
    if (!context) {
      context = open(theme, dpr);
      contexts.set(key, context);
    }
    return context;
  };
}

async function adapterInfo(context: BrowserContext, base: string): Promise<string> {
  const page = await context.newPage();
  await page.goto(`${base}render-alone.html`);
  try {
    return await withTimeout(
      page.evaluate(async () => {
        const adapter = await navigator.gpu?.requestAdapter();
        return adapter ? `${adapter.info.vendor} ${adapter.info.architecture}` : 'none';
      }),
      CASE_TIMEOUT_MS,
      'requesting a WebGPU adapter'
    );
  } finally {
    await page.close();
  }
}

/**
 * Ticket 0760: a destroyed plot destroys its GPU device. In a page of its
 * own that keeps every device requested: `plot.destroy()` on example `a`
 * must lose `a`'s device with reason `destroyed`, and so must leaving
 * example `b` for `a` (the site's routing). Returns the problems found.
 */
async function checkDeviceRelease(
  context: BrowserContext,
  base: string,
  a: string,
  b: string
): Promise<string[]> {
  const kept = await openPage(context);
  const { page } = kept;
  try {
    await page.addInitScript(() => {
      const devices: GPUDevice[] = [];
      (window as unknown as { __devices: GPUDevice[] }).__devices = devices;
      const proto = GPUAdapter.prototype;
      const requestDevice = proto.requestDevice;
      proto.requestDevice = async function (this: GPUAdapter, ...args) {
        const device = await requestDevice.apply(this, args);
        devices.push(device);
        return device;
      };
    });
    await showExample(kept, base, a, true);
    const problems = await withTimeout(
      page.evaluate(
        async ({ a, b }) => {
          interface P {
            whenIdle(): Promise<void>;
            destroy(): void;
          }
          const w = window as unknown as {
            versieraExample?: { slug: string; plot: Promise<P | null> };
            __devices: GPUDevice[];
          };
          const out: string[] = [];
          const lost = async (device: GPUDevice | undefined, what: string) => {
            if (!device) return out.push(`${what}: no device was requested`);
            const info = await Promise.race([
              device.lost,
              new Promise<null>(r => setTimeout(() => r(null), 5000)),
            ]);
            if (!info) out.push(`${what}: the device was not lost within 5 s`);
            else if (info.reason !== 'destroyed') out.push(`${what}: lost with "${info.reason}"`);
          };
          const shown = async (slug: string): Promise<P | null> => {
            delete w.versieraExample;
            history.replaceState(null, '', `/examples/${slug}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
            const example = () => w.versieraExample;
            while (example()?.slug !== slug) await new Promise(r => setTimeout(r, 10));
            const plot = await example()!.plot;
            await plot?.whenIdle();
            return plot;
          };
          const first = await w.versieraExample!.plot;
          if (!first) return ['the plot was not created'];
          await first.whenIdle();
          const firstDevice = w.__devices.at(-1);
          first.destroy();
          await lost(firstDevice, 'plot.destroy()');
          await shown(b);
          const bDevice = w.__devices.at(-1);
          await shown(a);
          await lost(bDevice, `leaving /examples/${b}`);
          return out;
        },
        { a, b }
      ),
      CASE_TIMEOUT_MS,
      'checking that a destroyed plot loses its device'
    );
    return [...problems, ...kept.errors.map(e => `console: ${e}`)];
  } catch (e) {
    return [e instanceof Error ? e.message.split('\n')[0]! : String(e)];
  } finally {
    await page.close().catch(() => {});
  }
}

/** Seconds per phase over all cases, summed and at the median (ticket 0548). */
function printPhases(results: Result[]): void {
  const names = [...new Set(results.flatMap(r => Object.keys(r.phases)))];
  const cells = names.map(name => {
    const ms = results.map(r => r.phases[name]).filter((v): v is number => v !== undefined);
    ms.sort((a, b) => a - b);
    const sum = ms.reduce((a, b) => a + b, 0) / 1000;
    const median = (ms[Math.floor(ms.length / 2)] ?? 0) / 1000;
    return `${name} ${sum.toFixed(1)} s (median ${median.toFixed(2)})`;
  });
  console.log(`\nphases: ${cells.join(', ')}`);
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const examples = loadExamples();
  const file = JSON.parse(readFileSync(join(baselineDir, 'cases.json'), 'utf8')) as CasesFile;
  const corpus = corpusFiles();
  const all = SMOKE ? smokeCases(file, corpus) : expandCases(file, corpus);
  // In thumbnail mode a case is one thumbnail, named by its file.
  // The link-preview cards (ticket 2700) are made with them.
  const thumbs = THUMBNAILS ? thumbnailStatus() : null;
  const previews = THUMBNAILS ? previewStatus() : null;
  const tolerance = file.defaults;
  const pool: ImageCase[] = thumbs
    ? [thumbs, previews!].flatMap(status =>
        (ALL ? status.wanted : status.missing).map(w => ({
          name: w.file,
          example: w.slug,
          theme: w.theme,
          dpr: w.preview ? PREVIEW.dpr : 1,
          tolerance,
        }))
      )
    : all;
  let cases = filters.length ? pool.filter(c => filters.some(f => c.name.includes(f))) : pool;
  if (CHANGED && SMOKE) {
    const base = branchPoint();
    // Loaded here only: it plans with the math and the plot.
    const { RENDERERS, plannedKinds } = await import('./perf/plan-kinds.js');
    const planned = new Map<string, ReadonlySet<string> | null>();
    const picked = smokeForChanges(cases, changedFiles(base), {
      files: new Map(corpus.map(f => [f.slug, relative(repoRoot, f.path)])),
      renderers: RENDERERS,
      // Planned only when a renderer changed, and once per entry.
      drawables: slug => {
        if (!planned.has(slug)) {
          let kinds: ReadonlySet<string> | null = null;
          try {
            kinds = plannedKinds(examples.get(slug)!.definition).drawables;
          } catch {
            // unplanned: drawn
          }
          planned.set(slug, kinds);
        }
        return planned.get(slug)!;
      },
      movedEntries: () => movedEntries(base, file, corpus),
    });
    cases = picked.cases;
    console.log(
      picked.because.length
        ? `${cases.length} smoke entries: ${picked.because.join(', ')} changed`
        : 'no change against main moves a smoke entry'
    );
  } else if (CHANGED && !THUMBNAILS) {
    const paths = new Map(corpus.map(f => [f.slug, relative(repoRoot, f.path)]));
    const picked = casesForChanges(cases, changedFiles(), paths);
    cases = picked.cases;
    console.log(
      picked.because
        ? `${cases.length} integration cases: ${picked.because} changed`
        : 'no change against main moves an integration case'
    );
  }
  if (SMOKE) {
    // The longest definitions first (ticket 2470): they are the slow
    // entries (fields of many terms compile for seconds on SwiftShader),
    // and one left for last keeps a worker busy after the others are done.
    const size = new Map(
      cases.map(c => [c.example, JSON.stringify(examples.get(c.example)?.definition).length])
    );
    cases = [...cases].sort((a, b) => size.get(b.example)! - size.get(a.example)!);
  }
  rmSync(outDir, { recursive: true, force: true });
  if (thumbs && filters.length === 0) {
    for (const f of thumbs.stale) {
      rmSync(join(THUMBNAILS_DIR, f));
      console.log(`deleted thumbnails/${f}: no example wants it`);
    }
    for (const f of previews!.stale) {
      rmSync(join(PREVIEWS_DIR, f));
      console.log(`deleted previews/${f}: no example wants it`);
    }
  }
  if (cases.length === 0) {
    console.log(
      THUMBNAILS ? 'Every thumbnail is current.' : CHANGED ? 'Nothing to draw.' : 'No case matches.'
    );
    return 0;
  }

  await buildSite(siteDir);
  const built = Date.now();
  const { server, base } = await serve(siteDir);
  const browsers: Browser[] = [];
  try {
    // A browser per worker: a browser's pages share one GPU process, so
    // SwiftShader in one browser is the bottleneck, not the pages.
    const workers = Math.min(JOBS, Math.max(1, cases.length));
    const contexts = await Promise.all(
      Array.from({ length: workers }, async () => {
        const browser = await chromium.launch(SMOKE ? UNPINNED_LAUNCH : { args: CHROMIUM_ARGS });
        browsers.push(browser);
        return themedContexts(browser);
      })
    );
    const dark = await contexts[0]!('dark', 1);
    const adapter = await adapterInfo(dark, base);
    const software = /swiftshader/i.test(adapter);
    if (SMOKE && LOCAL_GPU ? software || adapter === 'none' : !software) {
      console.error(
        SMOKE && LOCAL_GPU
          ? `The WebGPU adapter is "${adapter}", not this machine's GPU.`
          : `The WebGPU adapter is "${adapter}", not SwiftShader: baselines would not match.`
      );
      return 1;
    }
    console.log(
      `${cases.length} cases, ${workers} at a time, adapter ${adapter}, site built in ${((built - t0) / 1000).toFixed(1)} s`
    );

    // No test compares a link-preview card, and some fields take
    // SwiftShader over a minute at its size: on a Mac its GPU draws them
    // (ticket 2714), all in one browser, opened for the first.
    const cards = new Set(previews?.wanted.map(w => w.file));
    let gpu: Promise<Contexts> | undefined;
    const openGpu = async (): Promise<Contexts> => {
      const browser = await chromium.launch(UNPINNED_LAUNCH);
      browsers.push(browser);
      const themed = themedContexts(browser);
      const name = await adapterInfo(await themed('dark', 1), base);
      if (name === 'none' || /swiftshader/i.test(name)) {
        throw new Error(`The WebGPU adapter is "${name}", not this machine's GPU.`);
      }
      console.log(`link-preview cards on ${name}`);
      return themed;
    };

    // Ticket 0760, on the first two examples; not when writing thumbnails.
    let released: string[] = [];
    if (!THUMBNAILS) {
      const [a, b] = [...examples.keys()];
      // In a context of its own: the shared device outlives every plot.
      const unshared = await themedContexts(browsers[0]!, false)('dark', 1);
      released = await checkDeviceRelease(unshared, base, a!, b!);
      await unshared.close();
      console.log(`${released.length ? 'FAIL   ' : 'ok     '} destroyed plots lose their devices`);
      for (const line of released) console.log(`        ${line}`);
    }

    const results: Result[] = [];
    const queue = [...cases];
    let stuckInARow = 0;
    let abandoned = 0;
    const worker = async (mine: Contexts) => {
      const pages = new Map<string, KeptPage>();
      const cardPages = new Map<string, KeptPage>();
      for (let c = queue.shift(); c; c = queue.shift()) {
        const onGpu = LOCAL_GPU && cards.has(c.name);
        const contexts = onGpu ? await (gpu ??= openGpu()) : mine;
        const r = await runCase(
          onGpu ? cardPages : pages,
          await contexts(c.theme, c.dpr),
          base,
          c,
          examples.get(c.example)!,
          THUMBNAILS ? c.name : undefined
        );
        results.push(r);
        stuckInARow = r.stuck ? stuckInARow + 1 : 0;
        if (stuckInARow >= MAX_CONSECUTIVE_STUCK && queue.length) {
          abandoned += queue.length;
          queue.length = 0;
          console.log(
            `${MAX_CONSECUTIVE_STUCK} cases in a row drew nothing: stopping, ${abandoned} cases not run`
          );
        }
        const status = r.ok ? (r.updated ? 'updated' : 'ok') : 'FAIL';
        const diff = r.diff !== undefined && r.diff > 0 ? `, ${r.diff} px differ` : '';
        console.log(`${status.padEnd(7)} ${r.name} (${(r.ms / 1000).toFixed(1)} s${diff})`);
        if (PHASES) {
          const times = Object.entries(r.phases).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)}`);
          console.log(`        ${times.join(', ')}`);
        }
        for (const line of r.ok ? r.lines.filter(() => r.updated) : r.lines) {
          console.log(`        ${line}`);
        }
      }
      for (const kept of [...pages.values(), ...cardPages.values()])
        await kept.page.close().catch(() => {});
    };
    await Promise.all(contexts.map(worker));

    // Baselines no case names: stale after an example was renamed or removed.
    let stale: string[] = [];
    if (filters.length === 0 && !CHANGED && !THUMBNAILS && !SMOKE) {
      const names = new Set(all.map(c => `${c.name}.png`));
      stale = readdirSync(baselineDir).filter(f => f.endsWith('.png') && !names.has(f));
      for (const f of stale) {
        if (UPDATE) rmSync(join(baselineDir, f));
        console.log(`${UPDATE ? 'deleted' : 'STALE  '} images/${f}: no case draws it`);
      }
    }

    printPhases(results);
    const failed = results.filter(r => !r.ok);
    const updated = results.filter(r => r.updated).length;
    console.log(
      `\n${results.length - failed.length}/${results.length} passed` +
        (updated ? `, ${updated} ${THUMBNAILS ? 'thumbnails' : 'baselines'} written` : '') +
        (abandoned ? `, ${abandoned} not run` : '') +
        ` in ${((Date.now() - t0) / 1000).toFixed(1)} s`
    );
    if (failed.length) {
      console.log(`failed: ${failed.map(r => r.name).join(', ')}`);
      if (!SMOKE) console.log(`actual and diff images: ${outDir}`);
    }
    return failed.length > 0 ||
      released.length > 0 ||
      abandoned > 0 ||
      (stale.length > 0 && !UPDATE)
      ? 1
      : 0;
  } finally {
    await Promise.all(browsers.map(b => b.close()));
    server.close();
  }
}

main().then(
  code => process.exit(code),
  e => {
    console.error(e);
    process.exit(1);
  }
);
