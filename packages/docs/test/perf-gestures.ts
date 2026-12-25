/**
 * Frame times, GPU time, WebGPU counters and planning under pan, zoom and
 * slider drags: the harness for optimizing on a real GPU (tickets 0791,
 * 2251; method and every number in `docs/performance.md`).
 *
 * Builds the docs site unminified, serves it, opens examples in Chromium
 * (SwiftShader by default, `--gpu` for the machine's GPU) at pixel ratio
 * 2, installs a definition (an example's, or one of the scenario's own),
 * then drives gestures the way a person does: a mouse drag (pan), wheel
 * ticks (zoom), a slider moved one step per animation frame, an animated
 * plot watched (`time`) and the page resized. The scenarios are in
 * `images/perf-scenarios.json` (ticket 2252). Everything is measured
 * from outside the library (epic 2250): the plot instance's methods and
 * WebGPU's prototypes are wrapped in the page (`perf/probe.ts`).
 *
 * Per gesture:
 * - **frames**: the deltas between animation frames;
 * - **long tasks**: main-thread tasks over 50 ms;
 * - **render**: the plot's synchronous frame (`render()`);
 * - **stages**: time inside `evaluator.run`, by stage kind, and each run in
 *   the plot's worker, as the worker measured it, under `<kind> (worker)`;
 * - **input**: synchronous time of each `setValue`;
 * - **worker**: frames drawn while a request to the evaluation worker is
 *   out, and the time from the gesture's last input to the plot's idle,
 *   when the picture is the resting view's;
 * - **GPU**: GPU time per frame from timestamp queries, or submit →
 *   `onSubmittedWorkDone` without them; and that delay always;
 * - **counters** per frame and per gesture: passes, draws, vertices,
 *   instances, buffers, bytes written, bind groups, textures, shader
 *   modules and pipelines, with their compile times.
 * Per example, **plot.set**: its synchronous time, to the first frame
 * drawn and to idle, the WebGPU objects it creates, and compile times.
 *
 *   npm run perf:gestures --workspace=packages/docs              every scenario, 3 runs
 *   npm run perf:gestures --workspace=packages/docs -- implicit  scenarios and plans whose name has a word
 *     --quick                  the quick subset: one gesture of a few scenarios, 1 run, no warm-up
 *     --runs 5 --warmup 1      measured runs, and unrecorded runs first (default 3 and 1)
 *     --scenarios file.json    other scenarios than the harness's own, in the same format
 *     --dpr 1                  the page's pixel ratio (default 2)
 *     --json out.json          save the result; `npm run perf:compare -- a.json b.json`
 *     --cpu-profile <dir>      a .cpuprofile per scenario (its last run), with the top functions
 *     --gpu --headed           the machine's GPU on a real display
 *     --channel chrome         an installed Chrome instead of Playwright's Chromium
 *     --no-timestamps          GPU time from onSubmittedWorkDone even when timestamps exist
 *     --no-build               reuse the last build
 *
 * Runs are interleaved: each run goes through every scenario and plan
 * before the next. Compare medians over several runs on the same machine.
 * On SwiftShader, frame deltas include rasterizing on the CPU, in
 * Chromium's GPU process, on cores the page shares. Needs the libraries
 * built (`npm run build:libs`) and Chromium (`npx playwright install
 * chromium`, once).
 */
import { writeFileSync } from 'node:fs';
import { type Page } from 'playwright';
import { serve } from './site.js';
import {
  PERF_SITE_DIR,
  VIEWPORT,
  browserOptions,
  describeEnvironment,
  ensureSite,
  launch,
  pageEnvironment,
  startProfile,
  stopProfile,
  timerLine,
  type PageEnvironment,
} from './perf/harness.js';
import type { GpuCounters, ProbeInfo, ProbeTake, Probe, CompileRecord } from './perf/probe.js';
import { MetricTable, bytes, fmt as ms, median, pct, sum, type ResultFile } from './perf/stats.js';
import {
  gestureLabel,
  loadScenarios,
  quickSubset,
  type Gesture,
  type Scenario,
  type ScenariosFile,
} from './perf/scenarios.js';

/** Between driver events: one per frame at 60 Hz. */
const EVENT_GAP_MS = 16;

// ── Scenarios ──────────────────────────────────────────────────────────
// In `test/images/perf-scenarios.json` (ticket 2252), listed with what
// each stresses in `docs/performance.md`.

// ── Arguments ──────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};
const valued = new Set(['--runs', '--json', '--warmup', '--scenarios']);
// Sized for a hardware GPU (ticket 2252): the canvas at pixel ratio 2.
const options = browserOptions(argv, valued, 2);
const QUICK = argv.includes('--quick');
const RUNS = Math.max(1, Number(flag('--runs') ?? (QUICK ? 1 : 3)) || 1);
const WARMUP = Math.max(0, Number(flag('--warmup') ?? (QUICK ? 0 : 1)) || 0);
const JSON_OUT = flag('--json');
const filters = argv.filter((a, i) => !a.startsWith('--') && !valued.has(argv[i - 1]));
const matches = (name: string) => filters.length === 0 || filters.some(f => name.includes(f));
const LOADED = loadScenarios(flag('--scenarios'));
const SET: ScenariosFile = QUICK ? quickSubset(LOADED) : LOADED;

// ── In the page ────────────────────────────────────────────────────────

interface Recording {
  frames: number[];
  longTasks: number[];
  render: number[];
  input: number[];
  /** Milliseconds inside `evaluator.run`, by stage kind (joined with `+`); `<kind> (worker)` for a worker's run. */
  stages: Record<string, number[]>;
  /** Wall-clock milliseconds from the gesture's start to the plot's next idle. */
  wall: number;
  /**
   * Frames drawn while a request to the evaluation worker was out
   * (`client.waiting()`): the picture is the last result's, which may not
   * cover the view's edges. Inline runs never count.
   */
  waiting: number;
  /** When the gesture's last input was sent; then, milliseconds from it to the plot's next idle. */
  rest: number;
}

/** Wrap the plot's frame, its evaluator's `run` and `setValue`; start the observers. */
function instrument(): void {
  interface Ev {
    plan: { stages: { id: string; kind: string }[] };
    run: (ids: readonly string[], view: unknown) => unknown;
    __timed?: boolean;
  }
  interface Evaluation {
    deliver: (message: { type: string; stage?: string; ms?: number }) => void;
    __timed?: boolean;
  }
  interface P {
    evaluator: Ev | null;
    evaluation?: Evaluation;
    client?: { waiting(): boolean } | null;
    render: () => void;
    setValue: (name: string, v: number) => void;
    __timed?: boolean;
  }
  const w = window as unknown as {
    __perf: { plot: P; rec: Recording; recording: boolean; wrapEvaluator: () => void };
  };
  const perf = w.__perf;
  // `perf.rec` is replaced by each `takeRecording`: read it at each use.
  const plot = perf.plot;
  perf.wrapEvaluator = () => {
    // A run in the worker, timed there: every answer comes through `deliver`.
    const evaluation = plot.evaluation;
    if (evaluation && !evaluation.__timed) {
      evaluation.__timed = true;
      const deliver = evaluation.deliver.bind(evaluation);
      evaluation.deliver = message => {
        if (perf.recording && message.type === 'result' && message.ms !== undefined) {
          const kind = plot.evaluator?.plan.stages.find(s => s.id === message.stage)?.kind ?? '?';
          (perf.rec.stages[`${kind} (worker)`] ??= []).push(message.ms);
        }
        deliver(message);
      };
    }
    const ev = plot.evaluator;
    if (!ev || ev.__timed) return;
    ev.__timed = true;
    const run = ev.run.bind(ev);
    const kinds = new Map(ev.plan.stages.map(s => [s.id, s.kind]));
    ev.run = (ids, view) => {
      const t0 = performance.now();
      const out = run(ids, view);
      if (perf.recording) {
        const key = [...new Set(ids.map(id => kinds.get(id) ?? '?'))].sort().join('+');
        (perf.rec.stages[key] ??= []).push(performance.now() - t0);
      }
      return out;
    };
  };
  if (!plot.__timed) {
    plot.__timed = true;
    const render = plot.render.bind(plot);
    plot.render = () => {
      perf.wrapEvaluator();
      const t0 = performance.now();
      render();
      if (perf.recording) perf.rec.render.push(performance.now() - t0);
    };
    const setValue = plot.setValue.bind(plot);
    plot.setValue = (name, v) => {
      perf.wrapEvaluator();
      const t0 = performance.now();
      setValue(name, v);
      if (perf.recording) perf.rec.input.push(performance.now() - t0);
    };
    new PerformanceObserver(list => {
      if (!perf.recording) return;
      for (const e of list.getEntries()) perf.rec.longTasks.push(e.duration);
    }).observe({ entryTypes: ['longtask'] });
    let last = 0;
    const tick = (t: number) => {
      if (perf.recording && last > 0) perf.rec.frames.push(t - last);
      if (perf.recording && plot.client?.waiting()) perf.rec.waiting++;
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  perf.wrapEvaluator();
}

/** Open the scenario's example in a fresh page and install its definition. */
async function openExample(page: Page, base: string, slug: string): Promise<void> {
  // A fresh page per run: the same hash twice would keep the last plot.
  await page.goto('about:blank');
  await page.goto(`${base}examples/${slug}`);
  await page.waitForFunction(
    s => (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug === s,
    slug
  );
}

/** Open the scenario; returns the plot's error diagnostics (a scenario must have none). */
async function openScenario(page: Page, base: string, s: Scenario): Promise<string[]> {
  await openExample(page, base, s.slug);
  const errors = await page.evaluate(async definition => {
    interface P {
      set(d: unknown): void;
      whenIdle(): Promise<void>;
      diagnostics(): { severity: string; message: string; cellId?: string }[];
    }
    const w = window as unknown as {
      versieraExample: { plot: Promise<P | null> };
      __perf?: unknown;
    };
    const plot = await w.versieraExample.plot;
    if (!plot) throw new Error('no plot');
    if (definition !== undefined) plot.set(definition);
    await plot.whenIdle();
    w.__perf = {
      plot,
      recording: false,
      rec: {
        frames: [],
        longTasks: [],
        render: [],
        input: [],
        stages: {},
        wall: 0,
        waiting: 0,
        rest: 0,
      },
      wrapEvaluator: () => {},
    };
    return plot
      .diagnostics()
      .filter(d => d.severity === 'error')
      .map(d => `${d.cellId ?? 'definition'}: ${d.message}`);
  }, s.definition);
  await page.evaluate(instrument);
  return errors;
}

async function setRecording(page: Page, on: boolean): Promise<void> {
  await page.evaluate(v => {
    const w = window as unknown as {
      __perf: { recording: boolean; rec: Recording };
      __probe: Probe;
    };
    const perf = w.__perf;
    perf.recording = v;
    if (v) w.__probe.start();
    else w.__probe.stop();
    // `wall` holds the start until the gesture ends, and `rest` its last input.
    perf.rec.wall = v ? performance.now() : performance.now() - perf.rec.wall;
    if (!v) perf.rec.rest = perf.rec.rest > 0 ? performance.now() - perf.rec.rest : 0;
  }, on);
}

/** The gesture's last input has been sent: from here to idle is its `rest`. */
async function markDriven(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __perf: { rec: Recording } };
    w.__perf.rec.rest = performance.now();
  });
}

async function idle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const w = window as unknown as { __perf: { plot: { whenIdle(): Promise<void> } } };
    await w.__perf.plot.whenIdle();
  });
}

async function drive(page: Page, g: Gesture): Promise<void> {
  if (g.kind === 'time') {
    await page.waitForTimeout(g.ms);
    return;
  }
  if (g.kind === 'resize') {
    // One size per animation frame, as a window dragged larger or smaller.
    const sizes: { width: number; height: number }[] = [];
    for (let i = 1; i <= g.steps; i++) sizes.push(grown(g, i / g.steps));
    for (let i = g.steps - 1; i >= 0; i--) sizes.push(grown(g, i / g.steps));
    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    }
    return;
  }
  // In view first: a long example's plot is below the fold, out of the mouse's reach.
  const canvas = page.locator('.viewer canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('no canvas');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (g.kind === 'pan') {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= g.steps; i++) {
      await page.mouse.move(cx + (g.dx * i) / g.steps, cy + (g.dy * i) / g.steps);
      await page.waitForTimeout(EVENT_GAP_MS);
    }
    await page.mouse.up();
  } else if (g.kind === 'wheel') {
    await page.mouse.move(cx, cy);
    for (let i = 0; i < g.ticks; i++) {
      await page.mouse.wheel(0, g.deltaY);
      await page.waitForTimeout(EVENT_GAP_MS);
    }
  } else if (g.kind === 'slider') {
    // One step per animation frame, as a dragged range input delivers them.
    await page.evaluate(async ({ name, from, to, steps, im }) => {
      const w = window as unknown as {
        __perf: { plot: { setValue(n: string, v: number | number[]): void } };
      };
      for (let i = 1; i <= steps; i++) {
        const re = from + ((to - from) * i) / steps;
        w.__perf.plot.setValue(name, im === undefined ? re : [re, im]);
        await new Promise(r => requestAnimationFrame(r));
      }
    }, g);
  }
}

const grown = (g: Extract<Gesture, { kind: 'resize' }>, f: number) => ({
  width: Math.round(VIEWPORT.width + g.dw * f),
  height: Math.round(VIEWPORT.height + g.dh * f),
});

interface GestureRun {
  rec: Recording;
  gpu: Omit<ProbeTake, 'submits'>;
}

/** The gesture's recording, once the GPU work it submitted is read back. */
async function takeRecording(page: Page): Promise<{ run: GestureRun; info: ProbeInfo }> {
  return page.evaluate(async () => {
    const w = window as unknown as { __perf: { rec: Recording }; __probe: Probe };
    await w.__probe.settle();
    const rec = w.__perf.rec;
    w.__perf.rec = {
      frames: [],
      longTasks: [],
      render: [],
      input: [],
      stages: {},
      wall: 0,
      waiting: 0,
      rest: 0,
    };
    const { submits: _submits, ...gpu } = w.__probe.take();
    return { run: { rec, gpu }, info: { ...w.__probe.info } };
  });
}

/** One `plot.set`, measured. */
interface PlanCall {
  /** `plot.set` itself (synchronous). */
  set: number;
  /** To the first submit that draws into the canvas, and to the GPU finishing it. */
  firstFrame: number;
  firstFrameDone: number;
  /** To `whenIdle`. */
  idle: number;
  created: GpuCounters;
  compile: CompileRecord[];
}

/** The example's first plot, as the page loaded it: everything made from nothing. */
interface PlanLoad {
  created: GpuCounters;
  compile: CompileRecord[];
}

/** `plot.set` of the example's definition, then of a one-character edit, so each call replans. */
async function timePlanning(
  page: Page,
  base: string,
  slug: string
): Promise<{ load: PlanLoad | null; calls: PlanCall[]; info: ProbeInfo }> {
  await openExample(page, base, slug);
  return page.evaluate(async () => {
    interface P {
      set(d: unknown): void;
      snapshot(): { cells: { value?: string }[] };
      whenIdle(): Promise<void>;
    }
    const w = window as unknown as {
      versieraExample: { plot: Promise<P | null> };
      __probe: Probe;
    };
    const probe = w.__probe;
    const plot = await w.versieraExample.plot;
    if (!plot) return { load: null, calls: [], info: { ...probe.info } };
    await plot.whenIdle();
    await probe.settle();
    const load = { created: { ...probe.total }, compile: probe.compile };
    const def = plot.snapshot();
    const edited = JSON.parse(JSON.stringify(def)) as typeof def;
    const cell = edited.cells.find(c => typeof c.value === 'string');
    if (cell) cell.value = `${cell.value} `;
    const calls: PlanCall[] = [];
    for (const d of [edited, def]) {
      const before = { ...probe.total };
      probe.start();
      const t0 = performance.now();
      plot.set(d);
      const set = performance.now() - t0;
      await plot.whenIdle();
      const idleMs = performance.now() - t0;
      probe.stop();
      await probe.settle();
      const take = probe.take();
      const first = take.submits.find(s => s.presents && s.at >= t0);
      const created = { ...take.total };
      for (const k of Object.keys(created) as (keyof GpuCounters)[]) created[k] -= before[k];
      calls.push({
        set,
        firstFrame: first ? first.at - t0 : NaN,
        firstFrameDone: first && first.doneMs !== null ? first.at + first.doneMs - t0 : NaN,
        idle: idleMs,
        created,
        compile: take.compile,
      });
    }
    return { load, calls, info: { ...probe.info } };
  });
}

// ── Summaries ──────────────────────────────────────────────────────────

const COUNTERS_PER_FRAME: (keyof GpuCounters)[] = [
  'submits',
  'renderPasses',
  'computePasses',
  'draws',
  'vertices',
  'instances',
  'writeBuffer',
  'writeBufferBytes',
];
const COUNTERS_CREATED: (keyof GpuCounters)[] = [
  'shaderModules',
  'pipelines',
  'buffers',
  'bufferBytes',
  'bindGroups',
  'textures',
  'textureBytes',
  'writeBuffer',
  'writeBufferBytes',
  'writeTexture',
  'writeTextureBytes',
  'draws',
  'dispatches',
];
/** A count, with one decimal when it is a mean. */
const num = (v: number) => ms(v, Number.isInteger(v) ? 0 : 1);
const isBytes = (k: string) => k.endsWith('Bytes');
const shown = (k: string, v: number) => (isBytes(k) ? bytes(v) : num(v));

const compileMs = (cs: readonly CompileRecord[], kind: 'shader' | 'pipeline') =>
  cs.filter(c => (kind === 'shader' ? c.kind === 'shader' : c.kind !== 'shader')).map(c => c.ms);

/** Each per-run number of one gesture, into the table. */
function gestureMetrics(
  t: MetricTable,
  key: string,
  run: number,
  g: GestureRun,
  refreshMs: number
): void {
  const { rec, gpu } = g;
  t.set(`${key} / wall`, run, rec.wall);
  t.set(`${key} / busy (render + input)`, run, sum(rec.render) + sum(rec.input));
  t.set(`${key} / frames`, run, rec.frames.length, 'count');
  t.set(`${key} / frame median`, run, median(rec.frames));
  t.set(`${key} / frame p95`, run, pct(rec.frames, 0.95));
  t.set(`${key} / frames late`, run, rec.frames.filter(f => f > 1.5 * refreshMs).length, 'count');
  t.set(`${key} / render median`, run, median(rec.render));
  t.set(`${key} / render total`, run, sum(rec.render));
  if (rec.input.length > 0) {
    t.set(`${key} / input median`, run, median(rec.input));
    t.set(`${key} / input total`, run, sum(rec.input));
  }
  t.set(`${key} / long tasks`, run, rec.longTasks.length, 'count');
  t.set(`${key} / long tasks total`, run, sum(rec.longTasks));
  t.set(`${key} / frames waiting on the worker`, run, rec.waiting, 'count');
  t.set(`${key} / gesture end to idle`, run, rec.rest);
  for (const [kind, xs] of Object.entries(rec.stages))
    t.set(`${key} / stage ${kind}`, run, sum(xs));
  const gpuMs = gpu.frames.map(f => f.gpuMs ?? NaN);
  if (gpuMs.some(Number.isFinite)) {
    t.set(`${key} / gpu per frame median`, run, median(gpuMs));
    t.set(`${key} / gpu per frame p95`, run, pct(gpuMs, 0.95));
    t.set(`${key} / gpu total`, run, sum(gpuMs.filter(Number.isFinite)));
  }
  t.set(`${key} / submit to done median`, run, median(gpu.frames.map(f => f.doneMs ?? NaN)));
  for (const k of COUNTERS_PER_FRAME) {
    t.set(
      `${key} / per frame ${k}`,
      run,
      median(gpu.frames.map(f => f.counters[k])),
      isBytes(k) ? 'B' : 'count'
    );
  }
  const total = gpu.frames.reduce(
    (acc, f) => {
      for (const k of COUNTERS_CREATED) acc[k] += f.counters[k];
      return acc;
    },
    { ...gpu.outside }
  );
  for (const k of COUNTERS_CREATED)
    t.set(`${key} / gesture ${k}`, run, total[k], isBytes(k) ? 'B' : 'count');
  t.set(
    `${key} / shader compile total`,
    run,
    sum(compileMs(gpu.compile, 'shader').filter(Number.isFinite))
  );
  t.set(
    `${key} / pipeline compile total`,
    run,
    sum(compileMs(gpu.compile, 'pipeline').filter(Number.isFinite))
  );
}

interface PlanRun {
  load: PlanLoad | null;
  calls: PlanCall[];
}

function planMetrics(t: MetricTable, key: string, run: number, { load, calls }: PlanRun): void {
  if (load) {
    for (const k of ['shaderModules', 'pipelines', 'buffers', 'bufferBytes'] as const) {
      t.set(`${key} / on load ${k}`, run, load.created[k], isBytes(k) ? 'B' : 'count');
    }
    t.set(`${key} / on load shader compile total`, run, sum(compileMs(load.compile, 'shader')));
    t.set(`${key} / on load pipeline compile total`, run, sum(compileMs(load.compile, 'pipeline')));
  }
  t.set(`${key} / set`, run, median(calls.map(c => c.set)));
  t.set(`${key} / set to first frame`, run, median(calls.map(c => c.firstFrame)));
  t.set(`${key} / set to first frame done`, run, median(calls.map(c => c.firstFrameDone)));
  t.set(`${key} / set to idle`, run, median(calls.map(c => c.idle)));
  for (const k of COUNTERS_CREATED) {
    t.set(
      `${key} / created ${k}`,
      run,
      median(calls.map(c => c.created[k])),
      isBytes(k) ? 'B' : 'count'
    );
  }
  t.set(
    `${key} / shader compile total`,
    run,
    median(calls.map(c => sum(compileMs(c.compile, 'shader'))))
  );
  t.set(
    `${key} / pipeline compile total`,
    run,
    median(calls.map(c => sum(compileMs(c.compile, 'pipeline'))))
  );
}

function summarize(label: string, runs: GestureRun[], refreshMs: number): string[] {
  const recs = runs.map(r => r.rec);
  const all = (pick: (r: Recording) => number[]) => recs.flatMap(pick);
  const frames = all(r => r.frames);
  const render = all(r => r.render);
  const input = all(r => r.input);
  const longTasks = all(r => r.longTasks);
  const wall = sum(recs.map(r => r.wall)) / recs.length;
  const busy = (sum(render) + sum(input)) / recs.length;
  const late = 1.5 * refreshMs;
  const lines = [
    `  ${label}: ${ms(wall)} ms wall per run, ${ms(busy)} ms of it in frames and slider input (${Math.round((100 * busy) / wall)}%)`,
    `    frames  n=${frames.length} median ${ms(median(frames))} p95 ${ms(pct(frames, 0.95))} max ${ms(pct(frames, 1))} ms, >${ms(late)} ms: ${frames.filter(f => f > late).length}`,
    `    render  n=${render.length} median ${ms(median(render))} p95 ${ms(pct(render, 0.95))} max ${ms(pct(render, 1))} ms`,
  ];
  if (input.length > 0) {
    lines.push(
      `    input   n=${input.length} median ${ms(median(input))} p95 ${ms(pct(input, 0.95))} max ${ms(pct(input, 1))} ms`
    );
  }
  lines.push(
    `    long tasks ${num(longTasks.length / recs.length)} per run, ${ms(sum(longTasks) / recs.length)} ms per run, max ${ms(pct(longTasks, 1))} ms`
  );
  const rests = recs.map(r => r.rest);
  lines.push(
    `    worker  frames waiting on a request ${num(sum(recs.map(r => r.waiting)) / recs.length)} per run; ` +
      `gesture end to idle median ${ms(median(rests))} max ${ms(pct(rests, 1))} ms`
  );
  const kinds = new Set(recs.flatMap(r => Object.keys(r.stages)));
  for (const kind of [...kinds].sort()) {
    const xs = all(r => r.stages[kind] ?? []);
    lines.push(
      `    stage ${kind}: n=${num(xs.length / recs.length)} per run, ${ms(sum(xs) / recs.length)} ms per run, median ${ms(median(xs))} max ${ms(pct(xs, 1))} ms`
    );
  }
  const gpuFrames = runs.flatMap(r => r.gpu.frames);
  const gpuMs = gpuFrames.map(f => f.gpuMs ?? NaN).filter(Number.isFinite);
  const done = gpuFrames.map(f => f.doneMs ?? NaN).filter(Number.isFinite);
  lines.push(
    `    gpu     frames with GPU work ${num(gpuFrames.length / runs.length)} per run; ` +
      (gpuMs.length > 0
        ? `GPU time per frame median ${ms(median(gpuMs), 3)} p95 ${ms(pct(gpuMs, 0.95), 3)} max ${ms(pct(gpuMs, 1), 3)} ms; `
        : 'no GPU timestamps; ') +
      `submit → done median ${ms(median(done))} p95 ${ms(pct(done, 0.95))} ms`
  );
  lines.push(
    `    per frame (median): ${COUNTERS_PER_FRAME.map(k => `${k} ${shown(k, median(gpuFrames.map(f => f.counters[k])))}`).join(', ')}`
  );
  const perRun = (k: keyof GpuCounters) =>
    sum(runs.map(r => r.gpu.outside[k] + sum(r.gpu.frames.map(f => f.counters[k])))) / runs.length;
  lines.push(
    `    per gesture (mean of runs): ${COUNTERS_CREATED.map(k => `${k} ${shown(k, perRun(k))}`).join(', ')}`
  );
  const compile = runs.flatMap(r => r.gpu.compile);
  const sh = compileMs(compile, 'shader');
  const pl = compileMs(compile, 'pipeline');
  if (sh.length + pl.length > 0) {
    lines.push(
      `    compile: ${num(sh.length / runs.length)} shader modules per run, median ${ms(median(sh))} ms; ` +
        `${num(pl.length / runs.length)} pipelines per run, median ${ms(median(pl))} ms`
    );
  }
  return lines;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** The probe's record over every page the run opened. */
function mergeInfo(into: ProbeInfo | null, info: ProbeInfo): ProbeInfo {
  if (!into) return { ...info };
  const steps = [into.timestampStepNs, info.timestampStepNs].filter((x): x is number => x !== null);
  return {
    ...info,
    timestampCount: into.timestampCount + info.timestampCount,
    timestampStepNs: steps.length > 0 ? Math.min(...steps) : null,
    timestampUnitNs:
      into.timestampUnitNs === null || info.timestampUnitNs === null
        ? (into.timestampUnitNs ?? info.timestampUnitNs)
        : gcd(into.timestampUnitNs, info.timestampUnitNs),
    timestampsQuantized:
      into.timestampsQuantized === null
        ? info.timestampsQuantized
        : info.timestampsQuantized === null
          ? into.timestampsQuantized
          : into.timestampsQuantized && info.timestampsQuantized,
  };
}

// ── Main ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  await ensureSite(options);
  const { server, base } = await serve(PERF_SITE_DIR, { isolated: true });
  const { browser, context } = await launch(options);
  const table = new MetricTable(RUNS);
  const raw: Record<string, unknown> = {};
  let env: PageEnvironment | null = null;
  let info: ProbeInfo | null = null;
  const profiles: Record<string, string[]> = {};
  const scenarios: Scenario[] = SET.scenarios.filter(s => matches(s.name));
  const plans = SET.plans
    .map(p => p.slug)
    .filter(slug => filters.includes('plan') || matches(slug));
  const gestureRuns = new Map(
    scenarios.map(s => [s.name, s.gestures.map(() => [] as GestureRun[])])
  );
  const problems = new Map<string, string[]>();
  const planRuns = new Map(plans.map(slug => [slug, [] as PlanRun[]]));
  try {
    const page = await context.newPage();
    page.on('pageerror', e => console.log(`page error: ${e.message}`));
    for (let run = -WARMUP; run < RUNS; run++) {
      const measured = run >= 0;
      console.log(
        measured ? `run ${run + 1} of ${RUNS}` : `warm-up ${run + WARMUP + 1} of ${WARMUP}`
      );
      for (const s of scenarios) {
        // Progress: a full run on SwiftShader takes a long time.
        const started = performance.now();
        const errors = await openScenario(page, base, s);
        if (errors.length > 0 && !problems.has(s.name)) {
          problems.set(s.name, errors);
          console.log(`${s.name}: the definition has errors: ${errors.join('; ')}`);
        }
        env ??= await pageEnvironment(page);
        const refreshMs = 1000 / env.refreshHz;
        for (const [k, g] of s.gestures.entries()) {
          await setRecording(page, true);
          await drive(page, g);
          await markDriven(page);
          await idle(page);
          await setRecording(page, false);
          const taken = await takeRecording(page);
          info = mergeInfo(info, taken.info);
          if (!measured) continue;
          gestureRuns.get(s.name)![k].push(taken.run);
          gestureMetrics(table, `${s.name} / ${gestureLabel(g)}`, run, taken.run, refreshMs);
        }
        console.log(`  ${s.name}: ${ms((performance.now() - started) / 1000)} s`);
      }
      for (const slug of plans) {
        const started = performance.now();
        const taken = await timePlanning(page, base, slug);
        console.log(`  plot.set ${slug}: ${ms((performance.now() - started) / 1000)} s`);
        info = mergeInfo(info, taken.info);
        if (!measured) continue;
        const planRun = { load: taken.load, calls: taken.calls };
        planRuns.get(slug)!.push(planRun);
        planMetrics(table, `plan ${slug}`, run, planRun);
      }
    }
    // Profiles come from one more run, after the measured ones: sampling
    // slows the page, so it must not move the numbers above.
    if (options.cpuProfileDir !== undefined) {
      console.log('profiling');
      for (const s of scenarios) {
        await openScenario(page, base, s);
        const session = await startProfile(page);
        for (const g of s.gestures) {
          await drive(page, g);
          await idle(page);
        }
        profiles[s.name] = await stopProfile(session, options.cpuProfileDir, s.name);
      }
      for (const slug of plans) {
        await openExample(page, base, slug);
        const session = await startProfile(page);
        await profilePlanning(page);
        profiles[`plan ${slug}`] = await stopProfile(
          session,
          options.cpuProfileDir,
          `plan-${slug}`
        );
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  const merged: PageEnvironment | null = env && info ? { ...env, probe: info } : env;
  const { meta, lines } = describeEnvironment(browser, options, merged, {
    runs: RUNS,
    warmup: WARMUP,
    quick: QUICK,
    dpr: options.dpr,
    filters,
  });
  for (const line of lines) console.log(line);
  if (info) console.log(timerLine(info));
  const refreshMs = env ? 1000 / env.refreshHz : 1000 / 60;
  for (const s of scenarios) {
    console.log(`${s.name} (${s.slug}, ${RUNS} runs)`);
    for (const e of problems.get(s.name) ?? []) console.log(`  ERROR in the definition: ${e}`);
    for (const [k, g] of s.gestures.entries()) {
      for (const line of summarize(gestureLabel(g), gestureRuns.get(s.name)![k], refreshMs))
        console.log(line);
    }
    for (const line of profiles[s.name] ?? []) console.log(line);
    raw[s.name] = gestureRuns.get(s.name);
  }
  if (plans.length > 0) {
    console.log(`plot.set (planning on an edit, ${RUNS * 2} calls each)`);
    const planRaw: Record<string, PlanRun[]> = {};
    for (const slug of plans) {
      const calls = planRuns.get(slug)!.flatMap(r => r.calls);
      const loads = planRuns.get(slug)!.flatMap(r => (r.load ? [r.load] : []));
      const m = (pick: (c: PlanCall) => number) => ms(median(calls.map(pick)));
      const sh = calls.flatMap(c => compileMs(c.compile, 'shader'));
      const pl = calls.flatMap(c => compileMs(c.compile, 'pipeline'));
      console.log(
        `  ${slug.padEnd(24)} set median ${m(c => c.set)} max ${ms(
          pct(
            calls.map(c => c.set),
            1
          )
        )} ms; ` +
          `to first frame ${m(c => c.firstFrame)} ms (GPU done ${m(c => c.firstFrameDone)} ms); to idle ${m(c => c.idle)} ms`
      );
      console.log(
        `    creates (median): ${COUNTERS_CREATED.map(k => `${k} ${shown(k, median(calls.map(c => c.created[k])))}`).join(', ')}`
      );
      console.log(
        sh.length + pl.length === 0
          ? '    compile: nothing (every shader module and pipeline was reused)'
          : `    compile: ${num(sh.length / calls.length)} shader modules per call, median ${ms(median(sh))} max ${ms(pct(sh, 1))} ms; ` +
              `${num(pl.length / calls.length)} pipelines per call, median ${ms(median(pl))} max ${ms(pct(pl, 1))} ms`
      );
      const lsh = loads.flatMap(l => compileMs(l.compile, 'shader'));
      const lpl = loads.flatMap(l => compileMs(l.compile, 'pipeline'));
      const onLoad = (k: keyof GpuCounters) => shown(k, median(loads.map(l => l.created[k])));
      console.log(
        `    on load (the page's first plot, median): shader modules ${onLoad('shaderModules')} (each ${ms(median(lsh))}, max ${ms(pct(lsh, 1))} ms), ` +
          `pipelines ${onLoad('pipelines')} (each ${ms(median(lpl))}, max ${ms(pct(lpl, 1))} ms), buffers ${onLoad('buffers')} (${onLoad('bufferBytes')}), textures ${onLoad('textures')}`
      );
      for (const line of profiles[`plan ${slug}`] ?? []) console.log(line);
      planRaw[slug] = planRuns.get(slug)!;
    }
    raw.plan = planRaw;
  }
  if (JSON_OUT) {
    const result: ResultFile = { version: 1, meta, metrics: table.metrics, raw };
    writeFileSync(JSON_OUT, JSON.stringify(result, null, 1));
    console.log(`wrote ${JSON_OUT}`);
  }
}

/** For a profile: `plot.set` of the example's definition and an edit, four times each. */
async function profilePlanning(page: Page): Promise<void> {
  await page.evaluate(async () => {
    interface P {
      set(d: unknown): void;
      snapshot(): { cells: { value?: string }[] };
      whenIdle(): Promise<void>;
    }
    const w = window as unknown as { versieraExample: { plot: Promise<P | null> } };
    const plot = await w.versieraExample.plot;
    if (!plot) return;
    await plot.whenIdle();
    const def = plot.snapshot();
    const edited = JSON.parse(JSON.stringify(def)) as typeof def;
    const cell = edited.cells.find(c => typeof c.value === 'string');
    if (cell) cell.value = `${cell.value} `;
    for (let i = 0; i < 8; i++) {
      plot.set(i % 2 === 0 ? edited : def);
      await plot.whenIdle();
    }
  });
}

await main();
